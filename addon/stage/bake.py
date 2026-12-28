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
from .pieces import find_piece, loc_of, pieces_of
from .scenario import Part
from .stage_map import map_of
from .steps import remove_steps_of
from .timing import frame_rate_of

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
    context, scene: bpy.types.Scene, data: SceneData, cast: dict[bpy.types.Object, Part]
) -> None:
    """`cast` is of when the scenario was played."""
    clear(scene)
    bodies = {part.actor: body_of(handle, scene) for handle, part in cast.items()}
    known = {kind: set(getattr(bpy.data, kind)) for kind in DATA}
    known_strips = _strips_of(scene)

    [area] = data.areas
    if scene.osrs_stage.is_recording:
        # For hitsplats and the like to be as big as those that are there.
        area["viewHeight"] = scene.osrs_stage.view_height
    target = AreaScene(area, scene, LABEL, frame_rate_of(scene) / data.ticks_per_second)
    meshes = Meshes(data, Materials(data))
    rigs = create_rigs(context, data, meshes)
    target.add_still(meshes)
    movers = StageMovers(bodies, data, target, rigs, Overlays(data))
    for mover in area["movers"]:
        movers.add(mover)
    for overlay in area["screenOverlays"]:
        movers.add_screen_overlay(overlay)
    options = SoundOptions(scene.osrs_stage.has_sounds, scene.osrs_stage.has_music)
    add_soundtrack(scene, area["soundtrack"], Sounds(data), target.whole_frame, options)
    target.finish()

    if not scene.osrs_stage.is_recording:
        target.set_range()
    _note_results(scene, data, target, cast)
    _hide_absent_pieces(scene, data.scenario["absences"], target)
    for handle, part in cast.items():
        _place(scene, handle, part.start)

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
        keys = thing.animation_data
        if keys and keys.action and keys.action.get(BAKED) == token and find_piece(thing):
            keys.action = None
            if not keys.nla_tracks:
                thing.animation_data_clear()
            thing.hide_viewport = thing.hide_render = False
    if scene.sequence_editor:
        for strip in _strips_of(scene):
            if strip.get(BAKED) == token:
                scene.sequence_editor.strips.remove(strip)
    # Bodies of characters that were deleted.
    baked += [thing for thing in scene.objects if thing.get(BODY) and not find_character(thing)]
    bpy.data.batch_remove(_without_shared(scene, baked))


def _without_shared(scene, baked: list[bpy.types.ID]) -> set[bpy.types.ID]:
    """Leaves out what something else uses as well, like a copy of the scene."""
    removed = set(baked)
    users = bpy.data.user_map(subset=baked)
    own = {scene, *(thing for thing in scene.objects if thing.get(BODY))}
    is_shrinking = True
    while is_shrinking:
        shared = {
            block
            for block in removed
            if not isinstance(block, bpy.types.Object | bpy.types.Collection)
            and not users[block] <= removed | own
        }
        removed -= shared
        is_shrinking = bool(shared)
    return removed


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


def _note_results(
    scene, data: SceneData, target: AreaScene, cast: dict[bpy.types.Object, Part]
) -> None:
    """Shows how it went where the user made it."""
    stage = scene.osrs_stage
    report = data.scenario
    stage.messages = "\n".join(report["messages"])
    for step, times in zip(stage.steps, report["steps"], strict=False):
        start, end = times["start"], times["end"]
        step.first_frame = 0 if start is None else target.whole_frame(start)
        step.last_frame = 0 if end is None else target.whole_frame(end)
    for handle, part in cast.items():
        result = report["characters"][part.actor]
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


def _hide_absent_pieces(scene, absences: list[dict], target: AreaScene) -> None:
    """Of the map: from when something else is in their place."""
    stage_map = map_of(scene)
    spans = {tuple(absence["loc"]): absence["spans"] for absence in absences}
    for piece in pieces_of(scene):
        gone = spans.get(tuple(loc_of(stage_map, piece)))
        if not gone:
            continue
        shown = []
        start = target.area["firstTick"]
        end = target.area["lastTick"] + 1
        for first, last in gone:
            shown.append((start, first))
            start = end if last is None else last
        shown.append((start, end))
        frames = [(target.frame(a), target.frame(b)) for a, b in shown if a < b]
        for thing in (piece, *piece.children_recursive):
            key_visibility(thing, frames)
