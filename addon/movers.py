"""Players, NPCs and everything else that moves or plays animations."""

import math

import numpy as np

from .area_scene import AreaScene
from .keyframes import LINEAR, add_curve, assign, new_action
from .meshes import LOC
from .overlays import Overlays
from .rigs import STILL, Rig
from .scene_data import SceneData

# Of an animation, in ticks: less than a frame of it lasts.
MOMENT = 0.5


class Movers:
    """Adds the movers of one area to its scene."""

    def __init__(self, data: SceneData, scene: AreaScene, rigs: list[Rig], overlays: Overlays):
        self._data = data
        self._scene = scene
        self._rigs = rigs
        self._overlays = overlays

    def add(self, mover: dict):
        """An empty that follows the path of the mover, with what it shows as children."""
        scene, name, collection = self._scene, mover["name"], mover["collection"]
        place = self._create_place(mover)
        self._add_path(place, self._data.array(mover["path"], -1, 6))

        # It has several rigs if it looks different at times, like after changing gear.
        strips_by_rig = {}
        for rig_id, *strip in mover["strips"]:
            strips_by_rig.setdefault(rig_id, []).append(strip)
        for rig_id, strips in strips_by_rig.items():
            rig = self._rigs[rig_id]
            skeleton, model = rig.instantiate(name)
            for thing in dict.fromkeys((skeleton, model)):
                scene.link(collection, thing)
            skeleton.parent = place
            scene.show_during(model, [(start, end) for _, start, end, *_ in strips])
            if rig.armature:
                self._add_strips(skeleton, rig, strips, "bones_slot")
            if rig.fade_count:
                self._add_strips(model, rig, strips, "fades_slot")
        if mover["overlays"]:
            self._add_overlays(place, mover["overlays"])
        return place

    def _create_place(self, mover: dict):
        place = self._scene.add(mover["collection"], mover["name"])
        place.empty_display_size = 0.3
        if "loc" in mover:
            place[LOC] = mover["loc"]
        return place

    def add_screen_overlay(self, overlay: dict) -> None:
        self._add_overlay(overlay)

    def _add_path(self, place, keys: np.ndarray) -> None:
        ticks, x, y, z, yaw, pitch = keys.T
        place.location = (x[0], y[0], z[0])
        # Tips forward first, then turns.
        place.rotation_euler = (pitch[0], 0, yaw[0])
        moving = [
            (path, index, values)
            for path, index, values in (
                ("location", 0, x),
                ("location", 1, y),
                ("location", 2, z),
                ("rotation_euler", 0, pitch),
                ("rotation_euler", 2, yaw),
            )
            if np.ptp(values) > 0
        ]
        if moving:
            action, slot, curves = new_action(f"{place.name} path")
            assign(place, action, slot)
            for path, index, values in moving:
                add_curve(curves, path, index, self._scene.frame(ticks), values, LINEAR)

    def _add_strips(self, owner, rig: Rig, strips: list, slot_name: str) -> None:
        track = owner.animation_data_create().nla_tracks.new()
        track.name = "Animations"
        frame = self._scene.frame
        for seq_id, start, end, offset, *is_held in strips:
            source = rig.actions[seq_id]
            duration = end - start
            # It can only be made at a whole frame, where nothing else is.
            strip = track.strips.new(source.name, math.ceil(frame(start)), source.action)
            strip.action_slot = getattr(source, slot_name)
            strip.extrapolation = "NOTHING"
            if is_held:
                # As poses don't blend, a stretched moment of one is only that.
                strip.action_frame_start = offset
                strip.action_frame_end = offset + MOMENT
            elif offset + duration <= source.length or seq_id == STILL:
                # An offset of -1 holds the first pose a tick longer.
                strip.action_frame_start = offset
                strip.action_frame_end = offset + duration
            else:
                strip.action_frame_start = 0
                strip.action_frame_end = source.length
                strip.repeat = duration / source.length
            strip.frame_start = frame(start)
            strip.frame_end = frame(end)

    def _add_overlays(self, place, source: dict) -> None:
        """They hang from two empties that move with the height of what they are over."""
        ticks, heights = self._data.array(source["heights"], -1, 2).T
        anchors = {}
        for overlay in source["overlays"]:
            at = overlay["at"]
            if at not in anchors:
                part = heights if at == "head" else heights / 2
                anchors[at] = self._add_anchor(place, at, ticks, part)
            self._add_overlay(overlay, anchors[at], source["reach"])

    def _add_anchor(self, place, name: str, ticks: np.ndarray, heights: np.ndarray):
        anchor = self._scene.add("Overlays", f"{place.name} {name}")
        anchor.empty_display_size = 0.1
        anchor.parent = place
        anchor.location = (0, 0, heights[0])
        if len(ticks) > 1:
            action, slot, curves = new_action(anchor.name)
            assign(anchor, action, slot)
            add_curve(curves, "location", 2, self._scene.frame(ticks), heights, LINEAR)
        return anchor

    def _add_overlay(self, overlay: dict, anchor=None, reach: float = 0) -> None:
        view_height = overlay.get("viewHeight") or self._scene.area["viewHeight"]
        thing = self._overlays.add(overlay, view_height, reach)
        thing.parent = anchor
        self._scene.link("Overlays", thing)
        self._scene.show_during(thing, overlay["visible"])
