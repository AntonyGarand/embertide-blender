"""Objects of the map that can be moved: taken out of it, or put on it from the catalogue."""

import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

from ..meshes import LOC
from .stage_map import StageMap, Tile, loc_at, locs_of, map_of, remove_loc

QUARTER = math.pi / 2
# Shape of a straight wall, which doors have too.
WALL = 0


def pieces_of(scene: bpy.types.Scene) -> list[bpy.types.Object]:
    return [thing for thing in scene.objects if thing.osrs_piece.is_piece]


def find_piece(thing) -> bpy.types.Object | None:
    """The one that an object is, or belongs to."""
    while thing and not thing.osrs_piece.is_piece:
        thing = thing.parent
    return thing


def make_piece(thing, number: int, shape: int, turns: int, width: int, depth: int) -> None:
    """`turns` and what it measures are of how it looks without being turned in Blender."""
    piece = thing.osrs_piece
    piece.is_piece = True
    piece.number, piece.shape, piece.turns = number, shape, turns
    piece.width, piece.depth = width, depth


def loc_of(stage_map: StageMap, thing) -> list[int]:
    """What the game would call it: ID, shape, quarter turns, x, y and plane."""
    piece = thing.osrs_piece
    tile = stage_map.tile_at(thing.matrix_world.translation, *_footprint(thing))
    # The game turns the other way.
    turns = (piece.turns - _turns_of(thing)) % 4
    return [piece.number, piece.shape, turns, *tile]


def snap_piece(stage_map: StageMap, thing) -> None:
    """Puts it right on its tile, in one of the four directions that the game has."""
    thing.rotation_euler.z = _turns_of(thing) * QUARTER
    footprint = _footprint(thing)
    tile = stage_map.tile_at(thing.location, *footprint)
    thing.location = stage_map.location(tile, *footprint)


def put_piece(stage_map: StageMap, thing, tile: Tile) -> None:
    """Its south-west corner goes on the tile."""
    thing.location = stage_map.location(tile, *_footprint(thing))


def _turns_of(thing) -> int:
    return round(thing.rotation_euler.z / QUARTER)


def _footprint(thing) -> tuple[int, int]:
    piece = thing.osrs_piece
    size = (piece.width, piece.depth)
    return size[::-1] if _turns_of(thing) % 2 else size


def take_out(scene: bpy.types.Scene, index: int) -> bpy.types.Object | None:
    """Makes something of the map an object of its own, unless it was already."""
    parts = []
    for thing in list(scene.objects):
        if thing.get(LOC) == index:
            # It has an object of its own, as it moves.
            del thing[LOC]
            parts.append(thing)
        elif thing.type == "MESH" and LOC in thing.data.attributes:
            part = _split(scene, thing, index)
            if part:
                parts.append(part)
    if not parts:
        return None

    number, shape, turns, x, y, plane, width, depth = loc_at(scene, index)
    remove_loc(scene, [number, shape, turns, x, y, plane])
    root, *others = parts
    middle = map_of(scene).location(Tile(x, y, plane), width, depth)
    for part in parts:
        if part.type == "MESH":
            _move_origin(part, middle)
    for part in others:
        part.parent = root
        part.matrix_parent_inverse = Matrix.Translation(-root.location)
    # What plays an animation is turned in Blender already.
    turned = _turns_of(root)
    size = (depth, width) if turned % 2 else (width, depth)
    make_piece(root, number, shape, (turns + turned) % 4, *size)
    return root


def find_partner(
    scene: bpy.types.Scene, piece, fits, is_open: bool = False
) -> bpy.types.Object | None:
    """
    The other half of a double door or a gate, taken out of the map if it is still in it.
    `fits` tells whether something with an ID can be that. Those of an open double door are
    turned away from each other.
    """
    number, shape, turns, x, y, plane = loc_of(map_of(scene), piece)
    if shape != WALL:
        return None
    # Walls are at the west, north, east and south of their tile.
    along = (0, 1) if turns % 2 == 0 else (1, 0)
    places = [(turns, x + side * along[0], y + side * along[1]) for side in (-1, 1)]
    if is_open:
        to_x, to_y = ((1, 0), (0, -1), (-1, 0), (0, 1))[turns]
        places.append(((turns + 2) % 4, x + to_x, y + to_y))

    def is_half(loc) -> bool:
        other, other_shape, *place, other_plane = loc[:6]
        return (
            other_shape == shape
            and tuple(place) in places
            and other_plane == plane
            and other != number
            and fits(other)
        )

    for other in pieces_of(scene):
        if is_half(loc_of(map_of(scene), other)):
            return other
    halves = (index for index, loc in enumerate(locs_of(scene)) if is_half(loc))
    return next(filter(None, (take_out(scene, index) for index in halves)), None)


def _split(scene, thing, index: int) -> bpy.types.Object | None:
    """Moves the faces of something on the map to a new object."""
    mesh = thing.data
    owners = np.empty(len(mesh.polygons), "i4")
    mesh.attributes[LOC].data.foreach_get("value", owners)
    is_part = owners == index
    if not is_part.any():
        return None
    part = thing.copy()
    part.data = mesh.copy()
    _delete_faces(part.data, ~is_part)
    _delete_faces(mesh, is_part)
    part.data.attributes.remove(part.data.attributes[LOC])
    for collection in thing.users_collection:
        collection.objects.link(part)
    if not mesh.polygons:
        bpy.data.meshes.remove(mesh)
    return part


def _delete_faces(mesh, chosen: np.ndarray) -> None:
    content = bmesh.new()
    content.from_mesh(mesh)
    content.faces.ensure_lookup_table()
    faces = [content.faces[i] for i in np.flatnonzero(chosen)]
    bmesh.ops.delete(content, geom=faces, context="FACES")
    content.to_mesh(mesh)
    content.free()


def _move_origin(thing, location: Vector) -> None:
    thing.data.transform(Matrix.Translation(thing.location - location))
    thing.location = location
