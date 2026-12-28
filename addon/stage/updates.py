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

import bpy

from .. import exporter
from ..preferences import get_preferences
from ..scene_data import SceneData
from .bake import bake
from .characters import Start, characters_of, is_animated, start_of
from .pieces import loc_of, pieces_of
from .scenario import describe_scenario, find_starts
from .stage_map import has_map, map_of

# After the last change, as more often follow.
WAIT_SECONDS = 0.4
POLL_SECONDS = 0.1


@dataclass
class Play:
    """A scenario that the exporter is busy with."""

    scene_name: str
    starts: dict[str, Start]
    directory: tempfile.TemporaryDirectory
    result: Future

    @property
    def output(self) -> Path:
        return Path(self.directory.name) / "scenario"


_player = ThreadPoolExecutor(max_workers=1, thread_name_prefix="embertide-scenario")
_play: Play | None = None
# Names of the scenes to play, and when.
_due: dict[str, float] = {}
_pauses = 0
# Of each scene: how many characters there were when it was last played, and where the
# pieces of the map.
_known: dict[str, tuple[int, list]] = {}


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
        _due[scene.name] = time.monotonic() + WAIT_SECONDS
        if not bpy.app.timers.is_registered(_poll):
            bpy.app.timers.register(_poll, first_interval=POLL_SECONDS)


def is_playing(scene: bpy.types.Scene) -> bool:
    return scene.name in _due or (_play is not None and _play.scene_name == scene.name)


def update_now(context) -> None:
    """Raises an ExportError if it can't be played."""
    scene = context.scene
    _due.pop(scene.name, None)
    play = _start(context, scene)
    try:
        play.result.result()
        _put_in_scene(context, scene, play)
    finally:
        play.directory.cleanup()


def finish(context) -> None:
    """Puts what the exporter is done with in its scene."""
    global _play
    play, _play = _play, None
    if not play:
        return
    scene = bpy.data.scenes.get(play.scene_name)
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
    if any(is_animated(handle) for handle in characters_of(scene)):
        frame = scene.frame_current
        scene.frame_set(scene.frame_start)
        starts = find_starts(scene)
        scene.frame_set(frame)
    else:
        context.view_layer.update()
        starts = find_starts(scene)
    scenario = describe_scenario(scene, starts)
    _known[scene.name] = (len(starts), scenario["map"]["placed"])
    scene.osrs_stage.is_outdated = False
    directory = tempfile.TemporaryDirectory(prefix="embertide-", ignore_cleanup_errors=True)
    result = _player.submit(
        exporter.export_scenario,
        scenario,
        preferences.cache_path,
        Path(directory.name) / "scenario",
        preferences.node_path,
    )
    names = {handle.name: start for handle, start in starts.items()}
    return Play(scene.name, names, directory, result)


def _put_in_scene(context, scene, play: Play) -> None:
    starts = {
        handle: play.starts[handle.name]
        for handle in characters_of(scene)
        if handle.name in play.starts
    }
    with paused():
        bake(context, scene, SceneData.load(play.output), starts)
        context.view_layer.update()


def _poll() -> float | None:
    """Goes on until there is nothing left to play."""
    global _play
    if _is_busy():
        return POLL_SECONDS
    window = bpy.context.window_manager.windows[0]
    if _play and _play.result.done():
        if _play.scene_name in _due:
            # It is out of date already.
            _play.directory.cleanup()
            _play = None
        else:
            # Without a step to undo, so that undoing goes to before the change itself.
            with bpy.context.temp_override(window=window):
                bpy.ops.runescape.finish_update("EXEC_DEFAULT", False)
    if not _play:
        now = time.monotonic()
        name = next((name for name, due in _due.items() if due <= now), None)
        if name:
            del _due[name]
            scene = bpy.data.scenes.get(name)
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
    if any(_has_moved(scene, thing) for thing in moved) or (
        depsgraph.id_type_updated("COLLECTION") and _has_other_things(scene)
    ):
        request(scene)


@bpy.app.handlers.persistent
def _on_undo(scene, *_) -> None:
    """What is there can be from before the change that is there again."""
    if has_map(scene) and scene.osrs_stage.is_outdated:
        request(scene)


def _has_other_things(scene) -> bool:
    if scene.name not in _known:
        return False
    characters, pieces = _known[scene.name]
    return len(characters_of(scene)) != characters or len(pieces_of(scene)) != len(pieces)


def _has_moved(scene, thing) -> bool:
    stage_map = map_of(scene)
    if thing.osrs_character.is_character and not is_animated(thing):
        start = start_of(stage_map, thing)
        return (*start.tile, start.facing) != tuple(thing.osrs_character.start)
    if thing.osrs_piece.is_piece:
        return loc_of(stage_map, thing) not in _known.get(scene.name, (0, []))[1]
    return False


@bpy.app.handlers.persistent
def _on_load(*_) -> None:
    _due.clear()
    _known.clear()


def register():
    bpy.app.handlers.depsgraph_update_post.append(_on_change)
    bpy.app.handlers.load_post.append(_on_load)
    bpy.app.handlers.undo_post.append(_on_undo)
    bpy.app.handlers.redo_post.append(_on_undo)


def unregister():
    if bpy.app.timers.is_registered(_poll):
        bpy.app.timers.unregister(_poll)
    bpy.app.handlers.redo_post.remove(_on_undo)
    bpy.app.handlers.undo_post.remove(_on_undo)
    bpy.app.handlers.load_post.remove(_on_load)
    bpy.app.handlers.depsgraph_update_post.remove(_on_change)
