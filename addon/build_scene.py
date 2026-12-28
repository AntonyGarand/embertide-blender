"""Builds a Blender scene for every area of a recording."""

from dataclasses import dataclass

import bpy

from . import view
from .area_scene import AreaScene
from .materials import Materials
from .meshes import Meshes
from .movers import Movers
from .overlays import Overlays
from .rigs import Rig, create_rigs
from .scene_data import SceneData
from .sounds import Sounds
from .soundtrack import SoundOptions, add_soundtrack

# How far along it is once the rigs are there.
RIGS_DONE = 0.4


@dataclass
class Shared:
    """What the areas have in common."""

    data: SceneData
    meshes: Meshes
    rigs: list[Rig]
    overlays: Overlays
    sounds: Sounds
    sound_options: SoundOptions
    sun_strength: float


def build_scenes(
    context,
    data: SceneData,
    game_shading: bool = False,
    sun_strength: float = 3.2,
    sound_options: SoundOptions | None = None,
    progress=lambda done: None,
) -> list[bpy.types.Scene]:
    """Leaves what is open as it is, and shows the first new scene."""
    meshes = Meshes(data, Materials(data, game_shading))
    rigs = create_rigs(context, data, meshes)
    shared = Shared(
        data,
        meshes,
        rigs,
        Overlays(data),
        Sounds(data),
        sound_options or SoundOptions(),
        sun_strength,
    )
    progress(RIGS_DONE)
    scenes = []
    for number, area in enumerate(data.areas, start=1):
        scenes.append(_build_area(shared, area, number))
        progress(RIGS_DONE + (1 - RIGS_DONE) * number / len(data.areas))
    if scenes:
        context.window.scene = scenes[0]
    return scenes


def _build_area(shared: Shared, area: dict, number: int) -> bpy.types.Scene:
    data = shared.data
    is_only = len(data.areas) == 1
    name = data.title if is_only else f"{area['name']} {data.title}"
    label = "" if is_only else f"Area {number}"
    scene = AreaScene(area, name, label, data.ticks_per_second)

    for item in area["still"]:
        thing = scene.add(item["collection"], item["name"], shared.meshes.get(item["mesh"]))
        thing.location = item["location"]
        if item["visible"]:
            scene.show_during(thing, item["visible"])

    movers = Movers(data, scene, shared.rigs, shared.overlays)
    player = None
    for mover in area["movers"]:
        place = movers.add(mover)
        if mover["isLocalPlayer"]:
            player = place
    for overlay in area["screenOverlays"]:
        movers.add_screen_overlay(overlay)

    view.add_sun(scene, shared.sun_strength)
    view.add_sky(scene, area["sky"])
    recorded = area["camera"] and view.add_recorded_camera(scene, data.array(area["camera"], -1, 7))
    follow = player and view.add_follow_camera(scene, player)
    scene.scene.camera = recorded or follow
    add_soundtrack(
        scene.scene, area["soundtrack"], shared.sounds, scene.frame, shared.sound_options
    )
    scene.finish()
    return scene.scene
