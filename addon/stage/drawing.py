"""What is drawn over the 3D view: where characters go, and where they can't."""

from itertools import pairwise

import bpy
import gpu
import numpy as np
from gpu_extras.batch import batch_for_shader
from mathutils import Vector

from .characters import characters_of, find_character
from .stage_map import BLOCKED, WALLS, Tile, has_map, map_of

# Over the ground, to be seen.
GAP = 0.05
LINE_WIDTH = 3.0
MARK_COLOR = (1.0, 0.85, 0.2, 1.0)
ROUTE_COLOR = (1.0, 1.0, 1.0, 0.35)
ACTIVE_ROUTE_COLOR = (0.3, 0.9, 1.0, 1.0)
WALL_COLOR = (1.0, 0.3, 0.2, 1.0)
BLOCKED_COLOR = (1.0, 0.3, 0.2, 0.25)
# Corners of a tile at the ends of each of its walls.
SIDES = {
    "north": ((0, 1), (1, 1)),
    "east": ((1, 0), (1, 1)),
    "south": ((0, 0), (1, 0)),
    "west": ((0, 0), (0, 1)),
}
CORNERS = ((0, 0), (1, 0), (1, 1), (0, 1))

_marked: list[Tile] = []
_handler = None
# The marks of a map take long to put together, so they are kept: for what, and the shapes.
_obstacles: tuple[tuple, list] | None = None


def mark(tiles: list[Tile]) -> None:
    """Shows what the mouse is at."""
    global _marked
    _marked = tiles


def _draw() -> None:
    context = bpy.context
    scene = context.scene
    if not has_map(scene) or not context.space_data.overlay.show_overlays:
        return
    stage = scene.osrs_stage
    gpu.state.blend_set("ALPHA")
    gpu.state.depth_test_set("LESS_EQUAL")
    if stage.shows_obstacles:
        for shape in _get_obstacles(scene):
            shape()
    if stage.shows_routes:
        active = find_character(context.object)
        for handle in characters_of(scene):
            color = ACTIVE_ROUTE_COLOR if handle == active else ROUTE_COLOR
            _draw_lines(_route_of(scene, handle), color)
    gpu.state.depth_test_set("NONE")
    if _marked:
        stage_map = map_of(scene)
        outlines = []
        for tile in _marked:
            corners = [_corner(stage_map, tile, corner) for corner in CORNERS]
            outlines += _pairs([*corners, corners[0]])
        _draw_lines(outlines, MARK_COLOR)
    gpu.state.blend_set("NONE")


def _corner(stage_map, tile: Tile, corner: tuple[int, int]) -> Vector:
    middle = stage_map.location(tile)
    return middle + Vector((corner[0] - 0.5, corner[1] - 0.5, GAP))


def _route_of(scene, handle) -> list[Vector]:
    """Lines between the tiles someone is on after each tick, without the jumps."""
    route = np.array(handle.get("osrs_route", ()), "i4")
    if len(route) < 6:
        return []
    stage_map = map_of(scene)
    tiles = [Tile(*map(int, tile)) for tile in route.reshape(-1, 3)]
    tiles = [tile for i, tile in enumerate(tiles) if i == 0 or tile != tiles[i - 1]]
    lines = []
    for before, after in pairwise(tiles):
        if max(abs(before.x - after.x), abs(before.y - after.y)) <= 2:
            up = Vector((0, 0, GAP))
            lines += [stage_map.location(before) + up, stage_map.location(after) + up]
    return lines


def _pairs(points: list) -> list:
    return [point for pair in pairwise(points) for point in pair]


def _draw_lines(points: list[Vector], color) -> None:
    if points:
        _lines(points, color)()


def _lines(points: list[Vector], color):
    """Something that draws them."""
    shader = gpu.shader.from_builtin("POLYLINE_UNIFORM_COLOR")
    batch = batch_for_shader(shader, "LINES", {"pos": points})

    def draw() -> None:
        _, _, width, height = gpu.state.viewport_get()
        shader.uniform_float("viewportSize", (width, height))
        shader.uniform_float("lineWidth", LINE_WIDTH)
        shader.uniform_float("color", color)
        batch.draw(shader)

    return draw


def _faces(points: list[Vector], color):
    shader = gpu.shader.from_builtin("UNIFORM_COLOR")
    batch = batch_for_shader(shader, "TRIS", {"pos": points})

    def draw() -> None:
        shader.uniform_float("color", color)
        batch.draw(shader)

    return draw


def _get_obstacles(scene) -> list:
    """Those of the highest floor that is shown, as the map was made."""
    global _obstacles
    stage = scene.osrs_stage
    plane = min(stage.visible_floor, 3) if stage.visible_floor < 3 else 0
    key = (stage.token, plane)
    if _obstacles is None or _obstacles[0] != key:
        _obstacles = (key, _make_obstacles(map_of(scene), plane))
    return _obstacles[1]


def _make_obstacles(stage_map, plane: int) -> list:
    walls, blocked = [], []
    flags = stage_map.obstacles[plane]
    for column, row in np.argwhere(flags != 0).tolist():
        tile = Tile(column + stage_map.x, row + stage_map.y, plane)
        value = int(flags[column, row])
        if value & BLOCKED:
            a, b, c, d = (_corner(stage_map, tile, corner) for corner in CORNERS)
            blocked += [a, b, c, a, c, d]
        for side, (start, end) in SIDES.items():
            if value & WALLS[side]:
                walls += [_corner(stage_map, tile, start), _corner(stage_map, tile, end)]
    shapes = []
    if blocked:
        shapes.append(_faces(blocked, BLOCKED_COLOR))
    if walls:
        shapes.append(_lines(walls, WALL_COLOR))
    return shapes


def register():
    global _handler
    if not bpy.app.background:
        _handler = bpy.types.SpaceView3D.draw_handler_add(_draw, (), "WINDOW", "POST_VIEW")


def unregister():
    global _handler, _obstacles
    if _handler:
        bpy.types.SpaceView3D.draw_handler_remove(_handler, "WINDOW")
        _handler = None
    _obstacles = None
