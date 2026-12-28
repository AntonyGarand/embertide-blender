"""Keeps everything as fast as in the game, whatever the frame rate of the scene."""

import bpy

from ..meshes import LOC
from .pieces import find_piece

SECONDS_PER_TICK = 0.6


def frame_rate_of(scene: bpy.types.Scene) -> float:
    """That everything is timed for."""
    stage = scene.osrs_stage
    if stage.is_recording:
        # What was recorded stays as it is, and all has to keep in step with that.
        return stage.frame_rate
    return scene.render.fps / scene.render.fps_base


def retime_map(scene: bpy.types.Scene) -> None:
    """What moves on the map by itself, like a fire, was timed for what the rate was then."""
    stage = scene.osrs_stage
    rate = frame_rate_of(scene)
    if abs(rate - stage.frame_rate) < 1e-3:
        return
    for thing in scene.objects:
        if thing.animation_data and _is_of_map(thing):
            for track in thing.animation_data.nla_tracks:
                for strip in track.strips:
                    strip.scale *= rate / stage.frame_rate
    stage.frame_rate = rate


def _is_of_map(thing) -> bool:
    if find_piece(thing):
        return True
    while thing.parent:
        thing = thing.parent
    return LOC in thing
