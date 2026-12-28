"""Makes the scene of a recording one that characters and steps can be added to."""

import math
import secrets

import bpy

from ..scene_data import SceneData
from . import updates
from .properties import MAX_TICKS
from .stage_map import store_map
from .timing import SECONDS_PER_TICK


def make_stage(scene: bpy.types.Scene, data: SceneData, area: dict) -> None:
    stage = scene.osrs_stage
    # Who is added has to be there until the end.
    seconds = (area["lastTick"] + 1 - area["firstTick"]) / data.ticks_per_second
    with updates.paused():
        stage.is_recording = True
        stage.view_height = area["viewHeight"]
        stage.token = secrets.token_hex(8)
        stage.frame_rate = data.ticks_per_second
        stage.ticks = min(MAX_TICKS, math.ceil(seconds / SECONDS_PER_TICK))
        store_map(scene, data, area["map"])
