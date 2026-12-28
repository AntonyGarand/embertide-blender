"""What the exporter wrote: JSON, with the big arrays and the sounds in files next to it."""

import json
from pathlib import Path

import numpy as np

from .exporter import ExportError

FORMAT_VERSION = 6


class LibraryData:
    """Everything that is written once, however often it is used."""

    def __init__(self, content: dict, binary: bytes, sound_directory: Path):
        if content["version"] != FORMAT_VERSION:
            raise ExportError("exporter.mjs is from another version of the add-on. Build it again")
        self.ticks_per_second: int = content["ticksPerSecond"]
        self.meshes: list[dict] = content["meshes"]
        self.textures: list[dict] = content["textures"]
        self.rigs: list[dict] = content["rigs"]
        self.pictures: list[dict] = content["pictures"]
        self.atlas: dict | None = content["atlas"]
        self.sounds: list[dict] = content["sounds"]
        self.sound_directory = sound_directory
        self._binary = binary

    @classmethod
    def load(cls, path: Path):
        content = json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))
        binary = path.with_suffix(".bin").read_bytes()
        return cls(content, binary, path.with_suffix(".sounds"))

    def array(self, ref: list, *shape: int) -> np.ndarray:
        """The array a [type, offset, length] in the JSON stands for."""
        kind, offset, length = ref
        array = np.frombuffer(self._binary, dtype="<" + kind, count=length, offset=offset)
        return array.reshape(shape) if shape else array


class SceneData(LibraryData):
    """A recording."""

    def __init__(self, content: dict, binary: bytes, sound_directory: Path):
        super().__init__(content, binary, sound_directory)
        self.title: str = content["title"]
        self.truncated: bool = content["truncated"]
        self.areas: list[dict] = content["areas"]
        # How it went, if it is a scenario.
        self.scenario: dict | None = content.get("scenario")


class AssetData(LibraryData):
    """One thing from the catalogue."""

    def __init__(self, content: dict, binary: bytes, sound_directory: Path):
        super().__init__(content, binary, sound_directory)
        self.parts: list[dict] = content["parts"]
        self.animations: list[dict] = content["animations"]
        # Of an object of the map: its shape and how many tiles it covers.
        self.loc: dict | None = content["loc"]
