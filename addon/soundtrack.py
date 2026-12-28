"""What is heard in an area of a recording: sound effects and music."""

from dataclasses import dataclass

import numpy as np

from .keyframes import LINEAR, add_curve, assign, new_action
from .sounds import (
    FIRST_EFFECT_CHANNEL,
    MAX_CHANNEL,
    MUSIC_CHANNEL,
    Sounds,
    add_strip,
    get_editor,
    set_strip_end,
    strip_end,
)

FADE_SECONDS = 1


@dataclass
class SoundOptions:
    effects: bool = True
    music: bool = True


def add_soundtrack(scene, soundtrack: dict, sounds: Sounds, frame, options: SoundOptions) -> None:
    """`frame` turns a tick into a frame of the scene."""
    if options.music and soundtrack["music"]:
        _add_music(scene, soundtrack["music"], sounds, frame)
    if options.effects:
        _add_effects(scene, soundtrack["effects"], sounds, frame)


def _add_music(scene, cues: list[dict], sounds: Sounds, frame) -> None:
    get_editor(scene).channels[MUSIC_CHANNEL].name = "Music"
    fades = []
    for cue in cues:
        start, end = frame(cue["start"]), frame(cue["end"])
        strip = add_strip(scene, sounds.get(cue["sound"]), MUSIC_CHANNEL, start)
        set_strip_end(strip, min(end, strip_end(strip)))
        fades.append((strip, max(start, end - FADE_SECONDS * scene.render.fps), end))
    # The last one ends with the scene.
    if len(fades) > 1:
        action, slot, curves = new_action(f"{scene.name} music", "SCENE")
        assign(scene, action, slot)
        for strip, start, end in fades[:-1]:
            path = f"{strip.path_from_id()}.volume"
            add_curve(curves, path, 0, np.array([start, end]), np.array([1.0, 0.0]), LINEAR)


def _add_effects(scene, cues: list[dict], sounds: Sounds, frame) -> None:
    """Each goes in the first channel where nothing else plays."""
    # The frame after the last of each channel.
    ends = []
    for cue in cues:
        start = frame(cue["tick"])
        free = next((i for i, end in enumerate(ends) if end <= start), len(ends))
        channel = FIRST_EFFECT_CHANNEL + free
        # The game itself never plays as many at once.
        if channel <= MAX_CHANNEL:
            strip = add_strip(scene, sounds.get(cue["sound"]), channel, start)
            strip.volume = cue["volume"]
            ends[free : free + 1] = [strip_end(strip)]
