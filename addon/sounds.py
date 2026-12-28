"""The sounds of the game, and strips in the sequencer that play them."""

from pathlib import Path

import aud
import bpy

from .scene_data import LibraryData

MUSIC_CHANNEL = 1
FIRST_EFFECT_CHANNEL = 2
MAX_CHANNEL = 128
# Anything longer is music.
MUSIC_SECONDS = 15
# Effects are as loud as a file can be, which is too much for several together.
MASTER_VOLUME = 0.5
# Longer sounds are compressed, as minutes of music would make a .blend file huge.
MAX_PLAIN_BYTES = 2**21
MUSIC_BITS_PER_SECOND = 160_000


class Sounds:
    """Loads each sound when it is first used, and keeps it in the .blend file."""

    def __init__(self, data: LibraryData):
        self._data = data
        self._sounds = {}

    def get(self, index: int) -> bpy.types.Sound:
        if index not in self._sounds:
            source = self._data.sounds[index]
            path = self._data.sound_directory / source["file"]
            if path.stat().st_size > MAX_PLAIN_BYTES:
                path = _compress(path)
            sound = self._sounds[index] = bpy.data.sounds.load(str(path))
            sound.name = source["name"]
            sound.pack()
        return self._sounds[index]


def add_strip(scene, sound: bpy.types.Sound, channel: int, frame: int):
    # Blender recognizes the path, and shares the sound.
    return get_editor(scene).strips.new_sound(
        name=sound.name,
        filepath=bpy.path.abspath(sound.filepath),
        channel=channel,
        frame_start=frame,
    )


def get_editor(scene):
    """The sequencer of a scene. A new one is set up for sound."""
    if not scene.sequence_editor:
        scene.sequence_editor_create()
        # Rather skips frames than falls behind what is heard.
        scene.sync_mode = "AUDIO_SYNC"
        scene.audio_volume = MASTER_VOLUME
        scene.render.ffmpeg.audio_codec = "AAC"
    return scene.sequence_editor


def add_to_free_channel(scene, sound: bpy.types.Sound, frame: int):
    """In the first channel where nothing else plays; the one for music is only for that."""
    # How long it is only shows once it is there.
    strip = add_strip(scene, sound, MAX_CHANNEL, frame)
    end = strip_end(strip)
    used = {
        other.channel
        for other in get_editor(scene).strips
        if other != strip and strip_start(other) < end and strip_end(other) > frame
    }
    is_music = end - frame > MUSIC_SECONDS * scene.render.fps
    first = MUSIC_CHANNEL if is_music else FIRST_EFFECT_CHANNEL
    free = (channel for channel in range(first, MAX_CHANNEL) if channel not in used)
    strip.channel = next(free, MAX_CHANNEL)
    return strip


# Before Blender 5.1 the ends of strips had other names.


def strip_start(strip) -> int:
    return strip.left_handle if hasattr(strip, "left_handle") else strip.frame_final_start


def strip_end(strip) -> int:
    """The frame after its last."""
    return strip.right_handle if hasattr(strip, "right_handle") else strip.frame_final_end


def set_strip_end(strip, frame: int) -> None:
    name = "right_handle" if hasattr(strip, "right_handle") else "frame_final_end"
    setattr(strip, name, frame)


def _compress(path: Path) -> Path:
    compressed = path.with_suffix(".ogg")
    sound = aud.Sound.file(str(path))
    rate, channels = sound.specs
    sound.write(
        str(compressed),
        int(rate),
        channels,
        aud.FORMAT_S16,
        aud.CONTAINER_OGG,
        aud.CODEC_VORBIS,
        MUSIC_BITS_PER_SECOND,
    )
    return compressed
