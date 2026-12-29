"""The areas of recordings, to choose from before importing one."""

from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path

import bpy

from . import exporter

POLL_SECONDS = 0.1
# Files on disk, by path and when they last changed.
_lists: dict[tuple[str, float], Future] = {}
_reader = ThreadPoolExecutor(max_workers=1, thread_name_prefix="osrs-blender")
# Blender doesn't keep the texts of a menu alive itself.
_menu: list[tuple[str, str, str, int]] = []


def request(path: str, node: str) -> Future | None:
    """The areas of a recording, once they are read; None if it isn't a file."""
    file = Path(path)
    if not file.is_file():
        return None
    key = (str(file), file.stat().st_mtime)
    if key not in _lists:
        _lists[key] = _reader.submit(exporter.list_areas, file, node)
        if not bpy.app.timers.is_registered(_redraw_when_read):
            bpy.app.timers.register(_redraw_when_read, first_interval=POLL_SECONDS)
    return _lists[key]


def known(path: str) -> list[dict]:
    """The areas of a recording if they have been read, or nothing."""
    file = Path(path)
    areas = _lists.get((str(file), file.stat().st_mtime)) if file.is_file() else None
    return areas.result() if areas and areas.done() and not areas.exception() else []


def menu_items(path: str) -> list[tuple[str, str, str, int]]:
    """For a menu; the number of each is that of the area."""
    _menu[:] = [("ALL", "All", "Import every area, each as its own scene", 0)]
    for number, area in enumerate(known(path), start=1):
        label = f"{number}: {_clock(area['start'])} to {_clock(area['end'])}"
        if area["opponent"]:
            label += f", {area['opponent']}"
        _menu.append((str(number), label, "Import only this area", number))
    return _menu


def forget() -> None:
    """Drops what was read, for when the add-on is turned off."""
    if bpy.app.timers.is_registered(_redraw_when_read):
        bpy.app.timers.unregister(_redraw_when_read)
    _lists.clear()


def _clock(seconds: float) -> str:
    minutes, seconds = divmod(int(seconds), 60)
    return f"{minutes}:{seconds:02}"


def _redraw_when_read() -> float | None:
    if not all(areas.done() for areas in _lists.values()):
        return POLL_SECONDS
    for window in bpy.context.window_manager.windows:
        for area in window.screen.areas:
            if area.type == "FILE_BROWSER":
                area.tag_redraw()
    return None
