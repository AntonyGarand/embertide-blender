"""
Plays the scenario of a scene again after it was changed. The exporter does that while
Blender goes on, and what it wrote is put in the scene once it is done.
"""

import tempfile
import time
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import NamedTuple

import bpy

from .. import exporter
from ..preferences import get_preferences
from ..scene_data import SceneData
from .bake import bake
from .characters import characters_of, is_animated, start_of
from .copies import separate
from .pieces import loc_of, pieces_of
from .scenario import Part, cast_of, describe_scenario
from .stage_map import has_map, map_of
from .timing import frame_rate_of, retime_map

# After the last change, as more often follow.
WAIT_SECONDS = 0.4
POLL_SECONDS = 0.1


@dataclass
class Play:
    """A scenario that the exporter is busy with."""

    # What can get another name in the meantime is known by its `session_uid`.
    scene: int
    cast: dict[int, Part]
    directory: tempfile.TemporaryDirectory
    result: Future

    @property
    def output(self) -> Path:
        return Path(self.directory.name) / "scenario"


class Known(NamedTuple):
    """Of a scene when it was last played, to notice changes."""

    characters: int
    # Where the pieces of the map were.
    pieces: list
    frame_rate: float


_player = ThreadPoolExecutor(max_workers=1, thread_name_prefix="osrs-blender-scenario")
_play: Play | None = None
# The scenes to play, and when.
_due: dict[int, float] = {}
_pauses = 0
_known: dict[int, Known] = {}


@contextmanager
def paused():
    """For changes that aren't the user's."""
    global _pauses
    _pauses += 1
    try:
        yield
    finally:
        _pauses -= 1


def request(scene: bpy.types.Scene) -> None:
    """Notes that something changed. Without a window, it is up to the script to update."""
    if _pauses or not has_map(scene):
        return
    stage = scene.osrs_stage
    if not stage.is_outdated:
        stage.is_outdated = True
    if stage.is_automatic and not bpy.app.background:
        _due[scene.session_uid] = time.monotonic() + WAIT_SECONDS
        if not bpy.app.timers.is_registered(_poll):
            bpy.app.timers.register(_poll, first_interval=POLL_SECONDS)


def is_playing(scene: bpy.types.Scene) -> bool:
    return scene.session_uid in _due or _is_of(_play, scene)


def _is_of(play: Play | None, scene: bpy.types.Scene) -> bool:
    return play is not None and play.scene == scene.session_uid


def _find_scene(uid: int) -> bpy.types.Scene | None:
    return next((scene for scene in bpy.data.scenes if scene.session_uid == uid), None)


def update_now(context) -> None:
    """Raises an ExportError if it can't be played."""
    scene = context.scene
    _due.pop(scene.session_uid, None)
    if _is_of(_play, scene):
        _drop_play()
    play = _start(context, scene)
    try:
        play.result.result()
        _put_in_scene(context, scene, play)
    finally:
        play.directory.cleanup()


def _drop_play() -> None:
    """Its files can only go once the exporter is done with them."""
    global _play
    play, _play = _play, None
    if play:
        play.result.cancel()
        play.result.add_done_callback(lambda _: play.directory.cleanup())


def finish(context) -> None:
    """Puts what the exporter is done with in its scene."""
    global _play
    play, _play = _play, None
    if not play:
        return
    scene = _find_scene(play.scene)
    try:
        play.result.result()
        if scene:
            _put_in_scene(context, scene, play)
    except exporter.ExportError as error:
        if scene:
            scene.osrs_stage.messages = str(error)
    finally:
        play.directory.cleanup()


def _start(context, scene) -> Play:
    preferences = get_preferences(context)
    separate(scene)
    retime_map(scene)
    if any(is_animated(handle) for handle in characters_of(scene)):
        frame = scene.frame_current
        scene.frame_set(scene.frame_start)
        cast = cast_of(scene)
        scene.frame_set(frame)
    else:
        context.view_layer.update()
        cast = cast_of(scene)
    scenario = describe_scenario(scene, cast)
    placed = scenario["map"]["placed"]
    _known[scene.session_uid] = Known(len(cast), placed, frame_rate_of(scene))
    scene.osrs_stage.is_outdated = False
    directory = tempfile.TemporaryDirectory(prefix="osrs-blender-", ignore_cleanup_errors=True)
    result = _player.submit(
        exporter.export_scenario,
        scenario,
        preferences.cache_path,
        Path(directory.name) / "scenario",
        preferences.node_path,
    )
    parts = {handle.session_uid: part for handle, part in cast.items()}
    return Play(scene.session_uid, parts, directory, result)


def _put_in_scene(context, scene, play: Play) -> None:
    cast = {
        handle: play.cast[handle.session_uid]
        for handle in characters_of(scene)
        if handle.session_uid in play.cast
    }
    with paused():
        bake(context, scene, SceneData.load(play.output), cast)
        context.view_layer.update()


def _poll() -> float | None:
    """Goes on until there is nothing left to play."""
    global _play
    if _is_busy():
        return POLL_SECONDS
    window = bpy.context.window_manager.windows[0]
    if _play and _play.result.done():
        if _play.scene in _due:
            # It is out of date already.
            _drop_play()
        else:
            # Without a step to undo, so that undoing goes to before the change itself.
            with bpy.context.temp_override(window=window):
                bpy.ops.runescape.finish_update("EXEC_DEFAULT", False)
    if not _play:
        now = time.monotonic()
        uid = next((uid for uid, due in _due.items() if due <= now), None)
        if uid is not None:
            del _due[uid]
            scene = _find_scene(uid)
            if scene:
                with bpy.context.temp_override(window=window):
                    _play = _start(bpy.context, scene)
    _redraw()
    return POLL_SECONDS if _play or _due else None


def _is_busy() -> bool:
    """Nothing may vanish while the user moves it, or while it is rendered."""
    windows = bpy.context.window_manager.windows
    return (
        not windows
        or any(len(window.modal_operators) > 0 for window in windows)
        or bpy.app.is_job_running("RENDER")
        or bpy.context.mode != "OBJECT"
    )


def _redraw() -> None:
    for window in bpy.context.window_manager.windows:
        for area in window.screen.areas:
            if area.type == "VIEW_3D":
                area.tag_redraw()


@bpy.app.handlers.persistent
def _on_change(scene, depsgraph) -> None:
    """Moving a handle or a piece of the map changes the scenario as well."""
    if _pauses or not has_map(scene):
        return
    moved = [
        update.id.original
        for update in depsgraph.updates
        if update.is_updated_transform and isinstance(update.id, bpy.types.Object)
    ]
    # Objects that come and go change their collection.
    known = _known.get(scene.session_uid)
    if (
        any(_has_moved(scene, thing) for thing in moved)
        or (known and known.frame_rate != frame_rate_of(scene))
        or (known and depsgraph.id_type_updated("COLLECTION") and _has_others(scene, known))
    ):
        request(scene)


@bpy.app.handlers.persistent
def _on_undo(scene, *_) -> None:
    """What is there can be from before the change that is there again."""
    if has_map(scene) and scene.osrs_stage.is_outdated:
        request(scene)


def _has_others(scene, known: Known) -> bool:
    return len(characters_of(scene)) != known.characters or len(pieces_of(scene)) != len(
        known.pieces
    )


def _has_moved(scene, thing) -> bool:
    stage_map = map_of(scene)
    if thing.osrs_character.is_character and not is_animated(thing):
        start = start_of(stage_map, thing)
        return (*start.tile, start.facing) != tuple(thing.osrs_character.start)
    if thing.osrs_piece.is_piece:
        known = _known.get(scene.session_uid)
        return not known or loc_of(stage_map, thing) not in known.pieces
    return False


@bpy.app.handlers.persistent
def _on_load(*_) -> None:
    _drop_play()
    _due.clear()
    _known.clear()


def register():
    bpy.app.handlers.depsgraph_update_post.append(_on_change)
    bpy.app.handlers.load_post.append(_on_load)
    bpy.app.handlers.undo_post.append(_on_undo)
    bpy.app.handlers.redo_post.append(_on_undo)


def unregister():
    _drop_play()
    if bpy.app.timers.is_registered(_poll):
        bpy.app.timers.unregister(_poll)
    bpy.app.handlers.redo_post.remove(_on_undo)
    bpy.app.handlers.undo_post.remove(_on_undo)
    bpy.app.handlers.load_post.remove(_on_load)
    bpy.app.handlers.depsgraph_update_post.remove(_on_change)
