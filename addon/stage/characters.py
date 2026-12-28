"""
Characters of a scenario. Each has a handle: a ring on the ground where they start, that
belongs to the user. Below it hangs their body, which goes where the scenario says.
"""

import math
from typing import NamedTuple

import bpy
from mathutils import Euler, Matrix, Vector

from .stage_map import StageMap, Tile

COLLECTION = "Characters"
HANDLE_NAME = "Character handle"
BODY = "osrs_body"
# How the game counts turns: clockwise, from the south.
UNITS_PER_TURN = 2048
RING_CORNERS = 24
RING_RADIUS = 0.45


class Start(NamedTuple):
    tile: Tile
    facing: int


def characters_of(scene: bpy.types.Scene) -> list[bpy.types.Object]:
    return sorted(
        (thing for thing in scene.objects if thing.osrs_character.is_character),
        key=lambda thing: thing.name,
    )


def find_character(thing) -> bpy.types.Object | None:
    """The handle of the one that an object belongs to."""
    while thing and not thing.osrs_character.is_character:
        thing = thing.parent
    return thing


def find_actor(context) -> bpy.types.Object:
    """The character that is selected, or else the one who did something last."""
    steps = context.scene.osrs_stage.steps
    return find_character(context.object) or next(
        (step.actor for step in reversed(steps) if step.actor), characters_of(context.scene)[0]
    )


def create_character(scene, stage_map: StageMap, name: str, tile: Tile) -> bpy.types.Object:
    handle = bpy.data.objects.new(name, _handle_mesh())
    handle.location = stage_map.location(tile)
    handle.osrs_character.is_character = True
    get_collection(scene).objects.link(handle)
    return handle


def get_collection(scene):
    """The one for what the user made. Another scene may have one of the same name."""
    for collection in scene.collection.children:
        if collection.name.startswith(COLLECTION):
            return collection
    collection = bpy.data.collections.new(COLLECTION)
    collection.color_tag = "COLOR_05"
    scene.collection.children.link(collection)
    return collection


def body_of(handle, scene) -> bpy.types.Object:
    """Stays the same when the scenario is played again, so that others can follow it."""
    for child in handle.children:
        if child.get(BODY):
            return child
    body = bpy.data.objects.new(f"{handle.name} body", None)
    body[BODY] = True
    body.empty_display_size = 0.3
    body.parent = handle
    get_collection(scene).objects.link(body)
    return body


def start_of(stage_map: StageMap, handle) -> Start:
    """Where the rules put someone whose handle is there."""
    matrix = handle.matrix_world
    turn = matrix.to_euler().z / (2 * math.pi)
    return Start(stage_map.tile_at(matrix.translation), round(-turn * UNITS_PER_TURN) % 2048)


def start_matrix(stage_map: StageMap, start: Start) -> Matrix:
    turn = Euler((0, 0, -start.facing / UNITS_PER_TURN * 2 * math.pi))
    return Matrix.Translation(stage_map.location(start.tile)) @ turn.to_matrix().to_4x4()


def is_animated(handle) -> bool:
    data = handle.animation_data
    return bool(handle.constraints or (data and (data.action or data.nla_tracks)))


def _handle_mesh():
    """A ring with an arrow to the south, which is where someone who isn't turned looks."""
    mesh = bpy.data.meshes.get(HANDLE_NAME)
    if mesh:
        return mesh
    mesh = bpy.data.meshes.new(HANDLE_NAME)
    corners = [
        Vector((math.sin(angle), -math.cos(angle), 0)) * RING_RADIUS
        for angle in (2 * math.pi * i / RING_CORNERS for i in range(RING_CORNERS))
    ]
    ring = [(i, (i + 1) % RING_CORNERS) for i in range(RING_CORNERS)]
    tip = len(corners)
    corners.append(Vector((0, -RING_RADIUS * 1.5, 0)))
    # Without faces, it doesn't show in renders.
    mesh.from_pydata(corners, [*ring, (2, tip), (RING_CORNERS - 2, tip)], [])
    return mesh
