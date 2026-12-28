"""The map of a scene: where its tiles are, and what is in the way."""

import json
import math
from typing import NamedTuple

import bpy
import numpy as np
from mathutils import Vector

from ..scene_data import SceneData

PLANES = 4
# Values of the obstacles: the walls of a tile by their direction, and nobody can stand there.
WALLS = {"north": 0x2, "east": 0x8, "south": 0x20, "west": 0x80}
BLOCKED = 0x100
# Of what is kept in the scene.
HEIGHTS, OBSTACLES, LOCS = "osrs_heights", "osrs_obstacles", "osrs_locs"
# Of an instance: what it is put together from, in JSON.
CHUNKS = "osrs_chunks"
# Numbers for each object of the map: ID, shape, turns, x, y, plane, width and depth.
LOC_SIZE = 8


class Tile(NamedTuple):
    """Its place in the world."""

    x: int
    y: int
    plane: int = 0


class StageMap:
    """A metre is a tile, counted from the south-west corner of the map."""

    def __init__(self, scene: bpy.types.Scene):
        stage = scene.osrs_stage
        self.x, self.y, self.size = stage.x, stage.y, stage.size
        shape = (PLANES, self.size, self.size)
        self._heights = np.array(scene[HEIGHTS], "f4").reshape(shape)
        self.obstacles = np.array(scene[OBSTACLES], "i4").reshape(shape)

    def contains(self, tile: Tile) -> bool:
        return (
            0 <= tile.x - self.x < self.size
            and 0 <= tile.y - self.y < self.size
            and 0 <= tile.plane < PLANES
        )

    def can_stand(self, tile: Tile) -> bool:
        """As the map was made."""
        if not self.contains(tile):
            return False
        return not self.obstacles[tile.plane, tile.x - self.x, tile.y - self.y] & BLOCKED

    def location(self, tile: Tile, width: int = 1, depth: int = 1) -> Vector:
        """The middle of what is on a tile and those to the north and east of it, on the ground."""
        x, y = tile.x - self.x, tile.y - self.y
        last = self.size - 1
        columns = np.clip(np.arange(x, x + width), 0, last)
        rows = np.clip(np.arange(y, y + depth), 0, last)
        height = self._heights[tile.plane][np.ix_(columns, rows)].mean()
        return Vector((x + width / 2, y + depth / 2, float(height)))

    def tile_at(self, location: Vector, width: int = 1, depth: int = 1) -> Tile:
        """The south-west one of what has its middle there, on the nearest floor."""
        x = round(location.x - width / 2) if width > 1 else math.floor(location.x)
        y = round(location.y - depth / 2) if depth > 1 else math.floor(location.y)
        column, row = (max(0, min(self.size - 1, value)) for value in (x, y))
        distances = np.abs(self._heights[:, column, row] - location.z)
        return Tile(x + self.x, y + self.y, int(distances.argmin()))


_maps: dict[tuple, StageMap] = {}


def map_of(scene: bpy.types.Scene) -> StageMap:
    """Read once, as it never changes."""
    stage = scene.osrs_stage
    key = (stage.token, stage.x, stage.y, stage.size)
    if key not in _maps:
        _maps[key] = StageMap(scene)
    return _maps[key]


def forget() -> None:
    _maps.clear()


def has_map(scene: bpy.types.Scene) -> bool:
    return HEIGHTS in scene


def store_map(scene: bpy.types.Scene, data: SceneData, source: dict) -> None:
    """Keeps what the exporter wrote about a map in its scene."""
    stage = scene.osrs_stage
    stage.x, stage.y, stage.size = source["x"], source["y"], source["size"]
    scene[HEIGHTS] = data.array(source["heights"]).tolist()
    scene[OBSTACLES] = data.array(source["obstacles"]).tolist()
    scene[LOCS] = data.array(source["locs"]).tolist() or [0]
    scene[CHUNKS] = json.dumps(source["chunks"])


def loc_at(scene: bpy.types.Scene, index: int) -> list[int]:
    """An object of the map."""
    first = index * LOC_SIZE
    return list(scene[LOCS][first : first + LOC_SIZE])


def locs_of(scene: bpy.types.Scene) -> list[list[int]]:
    """All of them, with those that were taken out."""
    return np.array(scene[LOCS]).reshape(-1, LOC_SIZE).tolist() if len(scene[LOCS]) > 1 else []


def removed_locs(scene: bpy.types.Scene) -> list[list[int]]:
    """Objects of the map that aren't part of it any more."""
    return json.loads(scene.osrs_stage.removed)


def remove_loc(scene: bpy.types.Scene, loc: list[int]) -> None:
    scene.osrs_stage.removed = json.dumps([*removed_locs(scene), loc[:6]])
