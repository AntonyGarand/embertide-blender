"""The animations of an armature from the catalogue, to switch between them."""

import math

import bpy
from bpy.props import CollectionProperty, IntProperty, PointerProperty

from .rigs import BONES_SLOT, FADES_SLOT
from .sounds import add_to_free_channel, get_editor

TRACK_NAME = "Animations"
# Of a sound strip: the armature it belongs to.
OWNER = "osrs_armature"
# For an animation that lasts a moment in a scene that lasts long.
MAX_REPEATS = 100


class RigSound(bpy.types.PropertyGroup):
    sound: PointerProperty(type=bpy.types.Sound)
    tick: IntProperty()


class RigAnimation(bpy.types.PropertyGroup):
    action: PointerProperty(type=bpy.types.Action)
    sounds: CollectionProperty(type=RigSound)


def _play_active(self, context):
    skeleton = find_skeleton(context.object)
    if skeleton and skeleton.data == self.id_data:
        play(context.scene, skeleton, self.items[self.active])


class RigAnimations(bpy.types.PropertyGroup):
    items: CollectionProperty(type=RigAnimation)
    active: IntProperty(name="Animation", options=set(), update=_play_active)
    ticks_per_second: IntProperty(default=50)


def find_skeleton(thing):
    """The armature with animations that an object is, or belongs to."""
    while thing:
        if thing.type == "ARMATURE" and thing.data.osrs.items:
            return thing
        thing = thing.parent
    return None


def play(scene, skeleton, animation: RigAnimation) -> None:
    """Repeats an animation from the first to the last frame of the scene."""
    frames_per_tick = scene.render.fps / scene.render.fps_base / skeleton.data.osrs.ticks_per_second
    length = animation.action.frame_end * frames_per_tick
    repeats = math.ceil((scene.frame_end + 1 - scene.frame_start) / length)
    repeats = max(1, min(repeats, MAX_REPEATS))
    for owner in (skeleton, *skeleton.children):
        slot_name = BONES_SLOT if owner == skeleton else FADES_SLOT
        slot = next(
            (slot for slot in animation.action.slots if slot.name_display == slot_name), None
        )
        _clear_strips(owner)
        if slot:
            strip = _get_track(owner).strips.new(
                animation.name, scene.frame_start, animation.action
            )
            strip.action_slot = slot
            strip.action_frame_start = 0
            strip.action_frame_end = animation.action.frame_end
            strip.scale = frames_per_tick
            strip.repeat = repeats
    _play_sounds(scene, skeleton, animation, frames_per_tick, repeats)


def _play_sounds(scene, skeleton, animation, frames_per_tick: float, repeats: int) -> None:
    owner = skeleton.name
    if scene.sequence_editor:
        strips = get_editor(scene).strips
        for strip in [strip for strip in strips if strip.get(OWNER) == owner]:
            strips.remove(strip)
    for repeat in range(repeats):
        for item in animation.sounds:
            tick = repeat * animation.action.frame_end + item.tick
            frame = scene.frame_start + round(tick * frames_per_tick)
            if frame <= scene.frame_end:
                add_to_free_channel(scene, item.sound, frame)[OWNER] = owner


def _get_track(owner):
    tracks = owner.animation_data_create().nla_tracks
    track = tracks.get(TRACK_NAME)
    if not track:
        track = tracks.new()
        track.name = TRACK_NAME
    return track


def _clear_strips(owner) -> None:
    track = owner.animation_data and owner.animation_data.nla_tracks.get(TRACK_NAME)
    if track:
        for strip in list(track.strips):
            track.strips.remove(strip)


CLASSES = (RigSound, RigAnimation, RigAnimations)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.Armature.osrs = PointerProperty(type=RigAnimations)


def unregister():
    del bpy.types.Armature.osrs
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
