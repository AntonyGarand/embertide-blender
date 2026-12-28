"""Cameras, light and sky."""

import math

import bpy
import numpy as np
from mathutils import Vector

from .area_scene import AreaScene
from .keyframes import LINEAR, add_curve, add_slot, assign, new_action
from .nodes import NodeBuilder

COLLECTION = "Cameras and lights"
SENSOR_HEIGHT = 24
VIEW_DISTANCE = 400
FOLLOW_DISTANCE = 13
FOLLOW_ANGLE = math.radians(-32)
# Where the game's light comes from: the south-west.
LIGHT_DIRECTION = Vector((30, 30, -50))
# The sky of a dungeon is black, which would leave its shadows without any light.
MIN_AMBIENT = 0.25


def add_recorded_camera(scene: AreaScene, keys: np.ndarray):
    """What the player saw, zoom included."""
    ticks, x, y, z, tilt, turn, zoom = keys.T
    frames = scene.frame(ticks)
    camera = _add_camera(scene, scene.labelled("Player's view"))
    action, slot, curves = new_action(camera.name)
    assign(camera, action, slot)
    for index, values in enumerate((x, y, z)):
        add_curve(curves, "location", index, frames, values, LINEAR)
    add_curve(curves, "rotation_euler", 0, frames, tilt, LINEAR)
    add_curve(curves, "rotation_euler", 2, frames, np.unwrap(turn), LINEAR)
    lens_slot, curves = add_slot(action, "CAMERA", "Lens")
    assign(camera.data, action, lens_slot)
    add_curve(curves, "lens", 0, frames, zoom * SENSOR_HEIGHT, LINEAR)
    return camera


def add_follow_camera(scene: AreaScene, target):
    """Circles around the target when its pivot is turned."""
    pivot = scene.add(COLLECTION, scene.labelled("Follow camera pivot"))
    pivot.rotation_euler = (FOLLOW_ANGLE, 0, 0)
    pivot.constraints.new("COPY_LOCATION").target = target
    camera = _add_camera(scene, scene.labelled("Follow camera"))
    camera.parent = pivot
    camera.location = (0, -FOLLOW_DISTANCE, 1)
    camera.rotation_euler = (math.radians(88), 0, 0)
    return camera


def _add_camera(scene: AreaScene, name: str):
    lens = bpy.data.cameras.new(name)
    lens.sensor_fit = "VERTICAL"
    lens.sensor_height = SENSOR_HEIGHT
    lens.clip_start = 0.05
    lens.clip_end = VIEW_DISTANCE
    return scene.add(COLLECTION, name, lens)


def hide_helpers(scene: bpy.types.Scene, things) -> None:
    """
    Closes the eyes of what only moves something else: skeletons, and empties that hold
    several parts. They still do that, and the eyes in the outliner show them again.
    """
    [layer, *_] = scene.view_layers
    layer.update()
    for thing in things:
        if thing.type in ("ARMATURE", "EMPTY") and thing.visible_get(view_layer=layer):
            thing.hide_set(True, view_layer=layer)


def add_sun(scene: AreaScene, strength: float) -> None:
    light = bpy.data.lights.new(scene.labelled("Sun"), "SUN")
    light.energy = strength
    light.angle = 0.02
    sun = scene.add(COLLECTION, light.name, light)
    sun.rotation_euler = LIGHT_DIRECTION.to_track_quat("-Z", "Y").to_euler()


def add_sky(scene: AreaScene, rgb: int) -> None:
    """Shows the recorded colour, and lights with one that is never quite dark."""
    color = [((rgb >> shift & 255) / 255) ** 2.2 for shift in (16, 8, 0)]
    light = [max(MIN_AMBIENT, channel) for channel in color]
    world = scene.scene.world = bpy.data.worlds.new(scene.labelled("Sky"))
    world.node_tree.nodes.clear()
    nodes = NodeBuilder(world.node_tree)
    ambient = nodes.add("ShaderNodeBackground", {"Color": (*light, 1), "Strength": 0.7})
    backdrop = nodes.add("ShaderNodeBackground", {"Color": (*color, 1)})
    is_seen = nodes.add("ShaderNodeLightPath").outputs["Is Camera Ray"]
    sky = nodes.mix_shaders(is_seen, ambient.outputs[0], backdrop.outputs[0])
    nodes.add("ShaderNodeOutputWorld", {"Surface": sky})
