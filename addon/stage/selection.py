"""Clicking a part of a character selects its handle, as that is what can be moved."""

import bpy

from .bake import BAKED
from .characters import BODY, find_character

_owner = object()


def _on_active() -> None:
    context = bpy.context
    thing = context.object
    if not thing or not context.scene.osrs_stage.selects_whole:
        return
    handle = find_character(thing)
    if not handle or handle == thing or not (thing.get(BAKED) or thing.get(BODY)):
        return
    thing.select_set(False)
    handle.select_set(True)
    context.view_layer.objects.active = handle


@bpy.app.handlers.persistent
def _subscribe(*_) -> None:
    """Opening a file ends it."""
    bpy.msgbus.clear_by_owner(_owner)
    bpy.msgbus.subscribe_rna(
        key=(bpy.types.LayerObjects, "active"), owner=_owner, args=(), notify=_on_active
    )


def register():
    _subscribe()
    bpy.app.handlers.load_post.append(_subscribe)


def unregister():
    bpy.app.handlers.load_post.remove(_subscribe)
    bpy.msgbus.clear_by_owner(_owner)
