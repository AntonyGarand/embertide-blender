"""Adds one thing from the catalogue to a scene."""

import math
import tempfile
from pathlib import Path

import bpy

from . import exporter
from .animation_list import play
from .materials import Materials
from .meshes import Meshes
from .pictures import LAYER_GAP, Pictures
from .preferences import get_preferences
from .rigs import Rig, create_rigs
from .scene_data import AssetData
from .sounds import Sounds, add_to_free_channel

# The game has 128 units to a tile, which is a metre here. Pictures get the same scale.
PIXELS_PER_METRE = 128


def import_asset(
    context, kind: str, number: int, animations: list[int], name: str
) -> tuple[AssetData, list[bpy.types.Object]]:
    """Reads it from the game's files, and selects it. Raises an ExportError if it can't."""
    preferences = get_preferences(context)
    with tempfile.TemporaryDirectory(prefix="embertide-") as directory:
        output = Path(directory) / "asset"
        exporter.export_asset(
            kind,
            number,
            animations,
            cache=preferences.cache_path,
            output=output,
            node=preferences.node_path,
        )
        data = AssetData.load(output)
        things = add_asset(context, data, name)
    if things:
        for thing in context.selected_objects:
            thing.select_set(False)
        for thing in things:
            thing.select_set(True)
        context.view_layer.objects.active = things[0]
    return data, things


def add_asset(context, data: AssetData, name: str) -> list[bpy.types.Object]:
    """Puts it at the 3D cursor, and what is only heard at the current frame."""
    scene = context.scene
    sounds = Sounds(data)
    materials = Materials(data, frame_rate=scene.render.fps / scene.render.fps_base)
    meshes = Meshes(data, materials)
    rigs = create_rigs(context, data, meshes)
    pictures = Pictures(data)

    if not data.parts:
        for index in range(len(data.sounds)):
            add_to_free_channel(scene, sounds.get(index), scene.frame_current)
        return []

    things = []
    root = None
    if len(data.parts) > 1:
        root = _add(context, bpy.data.objects.new(name, None), things)
        root.empty_display_size = 0.3
    for part in data.parts:
        if "rig" in part:
            thing = _add_rig(context, data, rigs[part["rig"]], sounds, things)
        elif "mesh" in part:
            thing = bpy.data.objects.new(part["name"], meshes.get(part["mesh"]))
            _add(context, thing, things)
        else:
            thing = bpy.data.objects.new(part["name"], pictures.get(part["picture"]))
            _add(context, thing, things)
            right, down, front = part["offset"]
            thing.location = (right, -down, front * LAYER_GAP)
        if root:
            thing.parent = root
    top = root or things[0]
    if "picture" in data.parts[0]:
        # Upright, facing the front view.
        top.rotation_euler = (math.pi / 2, 0, 0)
        top.scale = (1 / PIXELS_PER_METRE,) * 3
    top.location = scene.cursor.location
    return things


def _add_rig(context, data: AssetData, rig: Rig, sounds: Sounds, things: list):
    skeleton, model = rig.instantiate(rig.name)
    for thing in dict.fromkeys((skeleton, model)):
        _add(context, thing, things)
    if rig.armature:
        choices = rig.armature.osrs
        choices.ticks_per_second = data.ticks_per_second
        for source in data.animations:
            if source["seqId"] in rig.actions:
                item = choices.items.add()
                item.name = source["name"]
                item.action = rig.actions[source["seqId"]].action
                item.action.name = f"{rig.name} {source['name']}"
                for cue in source["sounds"]:
                    entry = item.sounds.add()
                    entry.sound = sounds.get(cue["sound"])
                    entry.tick = cue["tick"]
        play(context.scene, skeleton, choices.items[0])
    return skeleton


def _add(context, thing, things: list):
    context.collection.objects.link(thing)
    things.append(thing)
    return thing
