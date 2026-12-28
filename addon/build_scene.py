"""Builds a Blender scene for every area of a recording."""

import math

import bpy
import numpy as np
from mathutils import Vector

from .keyframes import LINEAR, add_curve, add_slot, assign, key_visibility, new_action
from .materials import Materials, Meshes
from .overlays import Overlays
from .rigs import Rig, create_rigs
from .scene_data import SceneData

SENSOR_HEIGHT = 24
VIEW_DISTANCE = 400
# Where the game's light comes from: the south-west.
LIGHT_DIRECTION = Vector((30, 30, -50))
FOLLOW_DISTANCE = 13
FOLLOW_ANGLE = math.radians(-32)
# The sky of a dungeon is black, which would leave its shadows without any light.
MIN_AMBIENT = 0.25

COLLECTIONS = (
    "Ground",
    "Scenery",
    "Animated scenery",
    "Changing scenery",
    "Players",
    "NPCs",
    "Projectiles",
    "Effects",
    "Ground items",
    "Overlays",
    "Cameras and lights",
)


def build_scenes(
    context,
    data: SceneData,
    game_shading: bool = False,
    sun_strength: float = 3.2,
    progress=lambda done: None,
) -> list[bpy.types.Scene]:
    """Leaves what is open as it is, and shows the first new scene."""
    meshes = Meshes(data, Materials(data, game_shading))
    rigs = create_rigs(context, data, meshes)
    overlays = Overlays(data)
    progress(0.4)
    scenes = []
    for number, area in enumerate(data.areas, start=1):
        scenes.append(_AreaBuilder(data, area, meshes, rigs, overlays, sun_strength).build())
        progress(0.4 + 0.6 * number / len(data.areas))
    if scenes:
        context.window.scene = scenes[0]
    return scenes


class _AreaBuilder:
    def __init__(
        self,
        data: SceneData,
        area: dict,
        meshes: Meshes,
        rigs: list[Rig],
        overlays: Overlays,
        sun_strength: float,
    ):
        self.data = data
        self.area = area
        self.meshes = meshes
        self.rigs = rigs
        self.overlays = overlays
        self.sun_strength = sun_strength
        self.collections = {}
        self.player = None

    def build(self) -> bpy.types.Scene:
        area = self.area
        name = self.data.title
        if len(self.data.areas) > 1:
            name = f"{area['name']} {name}"
        scene = self.scene = bpy.data.scenes.new(name[:60])
        # A frame is a client tick, so nothing the game showed falls between two.
        scene.render.fps = self.data.ticks_per_second
        scene.frame_start = self.frame(area["firstTick"])
        scene.frame_end = self.frame(area["lastTick"])
        # The colours are made to be seen as they are.
        scene.view_settings.view_transform = "Standard"

        for collection in COLLECTIONS:
            self.collections[collection] = bpy.data.collections.new(collection)
            scene.collection.children.link(self.collections[collection])
        for item in area["objects"]:
            self.add_map_object(item)
        for mover in area["movers"]:
            self.add_mover(mover)
        for overlay in area["screenOverlays"]:
            self.add_overlay(overlay)
        self.add_sun()
        self.add_sky()
        self.add_cameras()
        for event in area["events"]:
            scene.timeline_markers.new(event["text"][:60], frame=self.frame(event["tick"]))
        for collection in self.collections.values():
            if not collection.all_objects:
                bpy.data.collections.remove(collection)
        return scene

    def frame(self, tick):
        return tick - self.area["firstTick"] + 1

    def link(self, collection: str, name: str, content=None):
        thing = bpy.data.objects.new(name, content)
        self.collections[collection].objects.link(thing)
        return thing

    def add_map_object(self, item: dict) -> None:
        level = item["level"]
        collection = "Ground" if level == -1 else "Scenery"
        if level > 0:
            # Its own collection, so that roofs and upper floors are easy to hide.
            collection = f"Scenery, floor {level}"
            if collection not in self.collections:
                child = self.collections[collection] = bpy.data.collections.new(collection)
                self.collections["Scenery"].children.link(child)
        self.link(collection, item["name"], self.meshes.get(item["mesh"])).location = item[
            "location"
        ]

    # ---- What moves

    def add_mover(self, mover: dict) -> None:
        name, collection = mover["name"], mover["collection"]
        if mover["mesh"] is not None:
            model = self.link(collection, name, self.meshes.get(mover["mesh"]))
            # It doesn't move, so it only has a first key.
            _, *location, yaw, _ = self.data.array(mover["path"], -1, 6)[0].tolist()
            model.location = location
            model.rotation_euler = (0, 0, yaw)
            self.show_during(model, mover["visible"])
            return

        place = self.link(collection, name)
        place.empty_display_size = 0.3
        self.add_path(place, self.data.array(mover["path"], -1, 6))
        if mover["isLocalPlayer"]:
            self.player = place

        # It has several rigs if it looks different at times, like after changing gear.
        strips_by_rig = {}
        for strip in mover["strips"]:
            strips_by_rig.setdefault(strip[0], []).append(strip)
        for rig_id, strips in strips_by_rig.items():
            rig = self.rigs[rig_id]
            skeleton, model = rig.instantiate(name, self.collections[collection])
            skeleton.parent = place
            self.show_during(model, [(start, end) for _, _, start, end, _ in strips])
            if rig.armature:
                self.add_strips(skeleton, rig, strips, "bones_slot")
            if rig.fade_count:
                self.add_strips(model, rig, strips, "fades_slot")
        if mover["overlays"]:
            self.add_overlays(place, mover["overlays"])

    def add_overlays(self, place, source: dict) -> None:
        """They hang from two empties that move with the height of what they are over."""
        ticks, heights = self.data.array(source["heights"], -1, 2).T
        anchors = {}
        for overlay in source["overlays"]:
            at = overlay["at"]
            if at not in anchors:
                anchor = anchors[at] = self.link("Overlays", f"{place.name} {at}")
                anchor.empty_display_size = 0.1
                anchor.parent = place
                part = heights if at == "head" else heights / 2
                anchor.location = (0, 0, part[0])
                if len(ticks) > 1:
                    action, slot, curves = new_action(anchor.name)
                    assign(anchor, action, slot)
                    add_curve(curves, "location", 2, self.frame(ticks), part, LINEAR)
            self.add_overlay(overlay, anchors[at], source["reach"])

    def add_overlay(self, overlay: dict, anchor=None, reach: float = 0) -> None:
        thing = self.overlays.add(overlay, self.area["viewHeight"], reach)
        thing.parent = anchor
        self.collections["Overlays"].objects.link(thing)
        self.show_during(thing, overlay["visible"])

    def show_during(self, model, spans) -> None:
        merged = []
        for start, end in spans:
            if merged and merged[-1][1] >= start:
                merged[-1][1] = max(merged[-1][1], end)
            else:
                merged.append([start, end])
        first, last = self.area["firstTick"], self.area["lastTick"]
        if len(merged) == 1 and merged[0][0] <= first and merged[0][1] > last:
            return
        key_visibility(model, [(self.frame(start), self.frame(end)) for start, end in merged])

    def add_path(self, place, keys: np.ndarray) -> None:
        _, x, y, z, yaw, pitch = keys[0].tolist()
        place.location = (x, y, z)
        # Tips forward first, then turns.
        place.rotation_euler = (pitch, 0, yaw)
        if len(keys) == 1:
            return
        action, slot, curves = new_action(f"{place.name} path")
        assign(place, action, slot)
        frames = self.frame(keys[:, 0])
        for path, index, values in (
            ("location", 0, keys[:, 1]),
            ("location", 1, keys[:, 2]),
            ("location", 2, keys[:, 3]),
            ("rotation_euler", 2, keys[:, 4]),
            ("rotation_euler", 0, keys[:, 5]),
        ):
            if np.ptp(values) > 0:
                add_curve(curves, path, index, frames, values, LINEAR)

    def add_strips(self, owner, rig: Rig, strips: list, slot_name: str) -> None:
        track = owner.animation_data_create().nla_tracks.new()
        track.name = "Animations"
        for _, seq_id, start, end, offset in strips:
            source = rig.actions[seq_id]
            duration = end - start
            name = "Still" if seq_id == -1 else f"Animation {seq_id}"
            strip = track.strips.new(name, self.frame(start), source.action)
            strip.action_slot = getattr(source, slot_name)
            strip.extrapolation = "NOTHING"
            if offset + duration <= source.length or seq_id == -1:
                # An offset of -1 holds the first pose a tick longer.
                strip.action_frame_start = offset
                strip.action_frame_end = offset + duration
            else:
                strip.action_frame_start = 0
                strip.action_frame_end = source.length
                strip.repeat = duration / source.length
            strip.frame_start = self.frame(start)
            strip.frame_end = self.frame(end)

    # ---- Cameras and light

    def add_cameras(self) -> None:
        recorded = self.add_recorded_camera() if self.area["camera"] else None
        follow = self.add_follow_camera() if self.player else None
        self.scene.camera = recorded or follow

    def new_camera(self, name: str):
        lens = bpy.data.cameras.new(name)
        lens.sensor_fit = "VERTICAL"
        lens.sensor_height = SENSOR_HEIGHT
        lens.clip_start = 0.05
        lens.clip_end = VIEW_DISTANCE
        return self.link("Cameras and lights", name, lens)

    def add_recorded_camera(self):
        """What the player saw, zoom included."""
        keys = self.data.array(self.area["camera"], -1, 7)
        frames = self.frame(keys[:, 0])
        camera = self.new_camera("Player's view")
        action, slot, curves = new_action("Player's view")
        assign(camera, action, slot)
        for index in range(3):
            add_curve(curves, "location", index, frames, keys[:, 1 + index], LINEAR)
        add_curve(curves, "rotation_euler", 0, frames, keys[:, 4], LINEAR)
        add_curve(curves, "rotation_euler", 2, frames, np.unwrap(keys[:, 5]), LINEAR)
        lens_slot, curves = add_slot(action, "CAMERA", "Lens")
        assign(camera.data, action, lens_slot)
        add_curve(curves, "lens", 0, frames, keys[:, 6] * SENSOR_HEIGHT, LINEAR)
        return camera

    def add_follow_camera(self):
        """Circles around the player when its pivot is turned."""
        pivot = self.link("Cameras and lights", "Follow camera pivot")
        pivot.rotation_euler = (FOLLOW_ANGLE, 0, 0)
        pivot.constraints.new("COPY_LOCATION").target = self.player
        camera = self.new_camera("Follow camera")
        camera.parent = pivot
        camera.location = (0, -FOLLOW_DISTANCE, 1)
        camera.rotation_euler = (math.radians(88), 0, 0)
        return camera

    def add_sun(self) -> None:
        light = bpy.data.lights.new("Sun", "SUN")
        light.energy = self.sun_strength
        light.angle = 0.02
        sun = self.link("Cameras and lights", "Sun", light)
        sun.rotation_euler = LIGHT_DIRECTION.to_track_quat("-Z", "Y").to_euler()

    def add_sky(self) -> None:
        """Shows the recorded colour, and lights with one that is never quite dark."""
        srgb = [(self.area["sky"] >> shift & 255) / 255 for shift in (16, 8, 0)]
        color = [channel**2.2 for channel in srgb]
        world = self.scene.world = bpy.data.worlds.new("Sky")
        nodes, link = world.node_tree.nodes, world.node_tree.links.new
        nodes.clear()
        ambient = nodes.new("ShaderNodeBackground")
        ambient.inputs["Color"].default_value = (*(max(MIN_AMBIENT, c) for c in color), 1)
        ambient.inputs["Strength"].default_value = 0.7
        backdrop = nodes.new("ShaderNodeBackground")
        backdrop.inputs["Color"].default_value = (*color, 1)
        rays = nodes.new("ShaderNodeLightPath")
        mix = nodes.new("ShaderNodeMixShader")
        link(rays.outputs["Is Camera Ray"], mix.inputs[0])
        link(ambient.outputs[0], mix.inputs[1])
        link(backdrop.outputs[0], mix.inputs[2])
        link(mix.outputs[0], nodes.new("ShaderNodeOutputWorld").inputs["Surface"])
