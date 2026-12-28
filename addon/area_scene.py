"""The Blender scene of one area of a recording."""

import math

import bpy

from .keyframes import key_visibility
from .meshes import Meshes

# In the order of the outliner, with the colour of each.
COLLECTIONS = {
    "Ground": "COLOR_04",
    "Scenery": "COLOR_04",
    "Animated scenery": "COLOR_04",
    "Changing scenery": "COLOR_04",
    "Players": "COLOR_05",
    "NPCs": "COLOR_05",
    "Projectiles": "COLOR_01",
    "Effects": "COLOR_01",
    "Ground items": "COLOR_03",
    "Overlays": "COLOR_06",
    "Cameras and lights": "NONE",
}
MAX_NAME_LENGTH = 60


class AreaScene:
    """Collects objects by collection. They are only put in the scene when it is done."""

    def __init__(self, area: dict, scene: bpy.types.Scene, label: str, frames_per_tick: float = 1):
        """`label` tells it apart from what else is in the file; empty if there is nothing."""
        self.area = area
        self.scene = scene
        self._label = label
        self._frames_per_tick = frames_per_tick
        self._collections = {}

    @classmethod
    def create(cls, area: dict, name: str, label: str, ticks_per_second: int):
        """In a scene of its own, which lasts as long as the area."""
        scene = bpy.data.scenes.new(name[:MAX_NAME_LENGTH])
        # A frame is a client tick, so nothing the game showed falls between two.
        scene.render.fps = ticks_per_second
        # The colours are made to be seen as they are.
        scene.view_settings.view_transform = "Standard"
        result = cls(area, scene, label)
        result.set_range()
        for event in area["events"]:
            text = event["text"][:MAX_NAME_LENGTH]
            scene.timeline_markers.new(text, frame=result.whole_frame(event["tick"]))
        return result

    def frame(self, tick):
        """Can be between two, unless a frame is as long as a tick."""
        return (tick - self.area["firstTick"]) * self._frames_per_tick + 1

    def whole_frame(self, tick: int) -> int:
        return round(self.frame(tick))

    def set_range(self) -> None:
        """Makes the scene last as long as the area."""
        self.scene.frame_start = self.whole_frame(self.area["firstTick"])
        self.scene.frame_end = math.floor(self.frame(self.area["lastTick"]))

    def add(self, collection: str, name: str, content=None):
        """A new object; without content it is an empty."""
        thing = bpy.data.objects.new(name, content)
        self.link(collection, thing)
        return thing

    def add_still(self, meshes: Meshes) -> None:
        """Everything of the area that keeps in its place."""
        for item in self.area["still"]:
            thing = self.add(item["collection"], item["name"], meshes.get(item["mesh"]))
            thing.location = item["location"]
            if item["visible"]:
                self.show_during(thing, item["visible"])

    def link(self, collection: str, thing) -> None:
        self._get_collection(collection).objects.link(thing)

    def labelled(self, name: str) -> str:
        """A name for what every area has one of."""
        return f"{name} ({self._label})" if self._label else name

    def _get_collection(self, name: str):
        if name not in self._collections:
            self._collections[name] = bpy.data.collections.new(self.labelled(name))
        return self._collections[name]

    def show_during(self, thing, spans: list) -> None:
        """Hides an object outside of spans of ticks, which are in order."""
        merged = []
        for start, end in spans:
            if merged and merged[-1][1] == start:
                merged[-1][1] = end
            else:
                merged.append([start, end])
        if merged != [[self.area["firstTick"], self.area["lastTick"] + 1]]:
            frames = [(self.frame(start), self.frame(end)) for start, end in merged]
            key_visibility(thing, frames)

    def finish(self) -> None:
        for name, color in COLLECTIONS.items():
            floors = sorted(key for key in self._collections if key.startswith(f"{name}, "))
            if name not in self._collections and not floors:
                continue
            collection = self._get_collection(name)
            collection.color_tag = color
            for floor in floors:
                self._collections[floor].color_tag = color
                collection.children.link(self._collections[floor])
            self.scene.collection.children.link(collection)
