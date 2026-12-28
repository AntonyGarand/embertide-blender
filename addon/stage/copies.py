"""Scenes that were made as a full copy of another."""

import secrets

import bpy

from .bake import BAKED, DATA


def separate(scene: bpy.types.Scene) -> None:
    """
    Tells what a copy shows apart from what the scene it was made from does. Otherwise
    playing one of them would take away what is in the other.
    """
    stage = scene.osrs_stage
    others = [
        other
        for other in bpy.data.scenes
        if other != scene and other.osrs_stage.token == stage.token
    ]
    # One that has the same objects can't be told apart.
    if not others or any(set(scene.objects) & set(other.objects) for other in others):
        return
    copied, stage.token = stage.token, secrets.token_hex(8)
    for block in _parts_of(scene):
        if block.get(BAKED) == copied:
            block[BAKED] = stage.token


def _parts_of(scene: bpy.types.Scene) -> list:
    """All that only this scene has."""
    users = bpy.data.user_map()
    own = {scene, *scene.objects, *scene.collection.children_recursive}
    candidates = {block for kind in DATA for block in getattr(bpy.data, kind)} - own
    is_growing = True
    while is_growing:
        found = {block for block in candidates if users[block] and users[block] <= own}
        own |= found
        candidates -= found
        is_growing = bool(found)
    strips = scene.sequence_editor.strips if scene.sequence_editor else ()
    return [*(own - {scene}), *strips]
