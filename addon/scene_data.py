"""What the exporter wrote: JSON, with the big arrays in a binary file next to it."""

import json
from pathlib import Path

import numpy as np

from .exporter import ExportError

FORMAT_VERSION = 4


class SceneData:
    def __init__(self, content: dict, binary: bytes):
        if content["version"] != FORMAT_VERSION:
            raise ExportError("exporter.mjs is from another version of the add-on. Build it again")
        self.title: str = content["title"]
        self.truncated: bool = content["truncated"]
        self.ticks_per_second: int = content["ticksPerSecond"]
        self.areas: list[dict] = content["areas"]
        self.meshes: list[dict] = content["meshes"]
        self.textures: list[dict] = content["textures"]
        self.rigs: list[dict] = content["rigs"]
        self.pictures: list[dict] = content["pictures"]
        self.atlas: dict | None = content["atlas"]
        self._binary = binary

    @classmethod
    def load(cls, path: Path) -> "SceneData":
        content = json.loads(path.with_suffix(".json").read_text(encoding="utf-8"))
        return cls(content, path.with_suffix(".bin").read_bytes())

    def array(self, ref: list, *shape: int) -> np.ndarray:
        """The array a [type, offset, length] in the JSON stands for."""
        kind, offset, length = ref
        array = np.frombuffer(self._binary, dtype="<" + kind, count=length, offset=offset)
        return array.reshape(shape) if shape else array
