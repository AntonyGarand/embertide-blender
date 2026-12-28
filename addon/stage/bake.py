"""Puts a played scenario in its scene, in place of how it went before."""

import bpy
from mathutils import Matrix

from ..area_scene import AreaScene
from ..keyframes import key_visibility
from ..materials import LOOK_NAME, Materials
from ..meshes import Meshes
from ..movers import Movers
from ..overlays import LOOK_NAME as OVERLAY_LOOK_NAME
from ..overlays import Overlays
from ..rigs import create_rigs
from ..scene_data import SceneData
from ..sounds import Sounds
from ..soundtrack import SoundOptions, add_soundtrack
from ..view import hide_helpers
from .characters import (
    BODY,
    Start,
    body_of,
    find_character,
    get_collection,
    is_animated,
    start_matrix,
)
from .colors import to_rgb
from .scenario import name_actors
from .stage_map import map_of
from .steps import remove_steps_of

LABEL = "Scenario"
# Of everything that is made anew each time: the token of its scene.
BAKED = "osrs_baked"
# Kinds of data that a scenario is made of.
DATA = (
    "objects",
    "collections",
    "meshes",
    "armatures",
    "actions",
    "materials",
    "images",
    "sounds",
    "node_groups",
)
# How these look can be changed, so they are kept.
SHARED_LOOKS = (LOOK_NAME, OVERLAY_LOOK_NAME)


class StageMovers(Movers):
    """Moves the bodies of characters, instead of making places for them."""

    def __init__(self, bodies: dict[str, bpy.types.Object], *args):
        super().__init__(*args)
        self._bodies = bodies

    def _create_place(self, mover: dict):
        return self._bodies.get(mover.get("actor")) or super()._create_place(mover)


def bake(
    context, scene: bpy.types.Scene, data: SceneData, starts: dict[bpy.types.Object, Start]
) -> None:
    """`starts` is where the characters were when the scenario was played."""
    clear(scene)
    actors = name_actors(scene)
    bodies = {actors[handle]: body_of(handle, scene) for handle in starts if handle in actors}
    known = {kind: set(getattr(bpy.data, kind)) for kind in DATA}
    known_strips = _strips_of(scene)

    [area] = data.areas
    target = AreaScene(area, scene, LABEL)
    meshes = Meshes(data, Materials(data))
    rigs = create_rigs(context, data, meshes)
    target.add_still(meshes)
    movers = StageMovers(bodies, data, target, rigs, Overlays(data))
    for mover in area["movers"]:
        movers.add(mover)
    options = SoundOptions(scene.osrs_stage.has_sounds, scene.osrs_stage.has_music)
    add_soundtrack(scene, area["soundtrack"], Sounds(data), target.frame, options)
    target.finish()

    scene.frame_start = target.frame(area["firstTick"])
    scene.frame_end = target.frame(area["lastTick"])
    _note_results(scene, data, target)
    _key_changed_pieces(scene)
    for handle, start in starts.items():
        if handle in actors:
            _place(scene, handle, start)

    new_objects = set(bpy.data.objects) - known["objects"]
    hide_helpers(scene, [*bodies.values(), *new_objects])
    token = scene.osrs_stage.token
    for kind, before in known.items():
        for block in set(getattr(bpy.data, kind)) - before:
            if block.name not in SHARED_LOOKS:
                block[BAKED] = token
    for strip in _strips_of(scene) - known_strips:
        strip[BAKED] = token


def clear(scene: bpy.types.Scene) -> None:
    """Removes what the last time made, and only that."""
    token = scene.osrs_stage.token
    baked = [
        block for kind in DATA for block in getattr(bpy.data, kind) if block.get(BAKED) == token
    ]
    for block in baked:
        if isinstance(block, bpy.types.Collection):
            # Whatever else was put there stays in the scene.
            for thing in block.objects:
                if thing.get(BAKED) != token and len(thing.users_collection) == 1:
                    get_collection(scene).objects.link(thing)
    for thing in scene.objects:
        action = thing.animation_data and thing.animation_data.action
        if thing.osrs_piece.is_piece and action and action.get(BAKED) == token:
            thing.animation_data_clear()
            thing.hide_viewport = thing.hide_render = False
    if scene.sequence_editor:
        for strip in _strips_of(scene):
            if strip.get(BAKED) == token:
                scene.sequence_editor.strips.remove(strip)
    # Bodies of characters that were deleted.
    baked += [thing for thing in scene.objects if thing.get(BODY) and not find_character(thing)]
    bpy.data.batch_remove(baked)


def release(scene: bpy.types.Scene, handle) -> None:
    """
    Makes a character ordinary objects with animations, which the scenario leaves alone
    from now on.
    """
    things = [handle, *handle.children_recursive]
    collection = get_collection(scene)
    for thing in things:
        thing.hide_set(False)
        if BODY in thing:
            del thing[BODY]
        for block in _data_of(thing):
            if BAKED in block:
                del block[BAKED]
        if collection not in thing.users_collection:
            for other in thing.users_collection:
                other.objects.unlink(thing)
            collection.objects.link(thing)
    handle.osrs_character.is_character = False
    remove_steps_of(scene, handle)


def _data_of(thing) -> list[bpy.types.ID]:
    """An object and all it is made of."""
    found = [thing]
    data = thing.animation_data
    if data:
        found += [data.action, *(s.action for track in data.nla_tracks for s in track.strips)]
    if thing.data:
        found.append(thing.data)
    for material in getattr(thing.data, "materials", None) or ():
        if material:
            found.append(material)
            found += [getattr(node, "image", None) for node in material.node_tree.nodes]
    return [block for block in found if block]


def _strips_of(scene) -> set:
    return set(scene.sequence_editor.strips) if scene.sequence_editor else set()


def _place(scene, handle, start: Start) -> None:
    """Hangs the body from the handle, so that moving that moves everything they do."""
    character = handle.osrs_character
    character.start = (*start.tile, start.facing)
    matrix = start_matrix(map_of(scene), start)
    body_of(handle, scene).matrix_parent_inverse = matrix.inverted()
    if not character.is_free and not is_animated(handle):
        handle.matrix_world = matrix @ Matrix.Diagonal(handle.scale).to_4x4()


def _note_results(scene, data: SceneData, target: AreaScene) -> None:
    """Shows how it went where the user made it."""
    stage = scene.osrs_stage
    report = data.scenario
    stage.messages = "\n".join(report["messages"])
    for step, times in zip(stage.steps, report["steps"], strict=False):
        start, end = times["start"], times["end"]
        step.first_frame = 0 if start is None else target.frame(start)
        step.last_frame = 0 if end is None else target.frame(end)
    for handle, name in name_actors(scene).items():
        result = report["characters"].get(name)
        if result:
            handle["osrs_route"] = [value for tile in result["route"] for value in tile] or [0]
            _offer_colors(handle.osrs_character, result["colors"])


def _offer_colors(character, colors: list[int]) -> None:
    """Lists the colours of someone's model, and keeps those that were replaced."""
    if [swap.number for swap in character.swaps] == colors:
        return
    changed = {swap.number: tuple(swap.color) for swap in character.swaps if swap.is_changed}
    character.swaps.clear()
    for number in colors:
        swap = character.swaps.add()
        swap.number = number
        swap.color = changed.get(number, to_rgb(number))
        swap.is_changed = number in changed


def _key_changed_pieces(scene) -> None:
    """Hides objects of the map from when a step puts something else in their place."""
    pieces = {}
    for step in scene.osrs_stage.steps:
        if step.kind == "scenery" and step.piece and step.first_frame:
            pieces.setdefault(step.piece, []).append(step)
    for piece, steps in pieces.items():
        shown = []
        start = scene.frame_start
        for step in sorted(steps, key=lambda step: step.first_frame):
            shown.append((start, step.first_frame))
            start = step.last_frame if step.ticks else scene.frame_end + 1
        if start <= scene.frame_end:
            shown.append((start, scene.frame_end + 1))
        for thing in (piece, *piece.children_recursive):
            key_visibility(thing, shown)
