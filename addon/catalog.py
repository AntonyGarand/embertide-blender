"""The list of everything in the game's files that can be imported."""

import json
import tempfile
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from typing import NamedTuple

from . import exporter

CATALOG_VERSION = 1
NO_SKELETON = -1
KINDS = (
    ("npc", "NPCs", "People, monsters and animals", "ARMATURE_DATA"),
    ("scenery", "Scenery", "Objects on the map, like trees and doors", "MESH_CUBE"),
    ("item", "Items", "As they look on the ground", "MESH_CIRCLE"),
    ("effect", "Effects", "Spells, projectiles and the like", "SHADERFX"),
    ("interface", "Interfaces", "Windows, as a new player sees them", "WINDOW"),
    ("sprite", "Sprites", "Pictures that interfaces are made of", "IMAGE_DATA"),
    ("texture", "Textures", "What the surface of models is covered with", "TEXTURE"),
    ("sound", "Sound Effects", "Added to the sequencer", "SOUND"),
    ("music", "Music", "Added to the sequencer", "PLAY_SOUND"),
    ("jingle", "Jingles", "Short music, like for a new level", "PLAY_SOUND"),
)
SINGULAR = {
    "npc": "NPC",
    "scenery": "Object",
    "item": "Item",
    "effect": "Effect",
    "interface": "Interface",
    "sprite": "Sprite",
    "texture": "Texture",
    "sound": "Sound",
    "music": "Music",
    "jingle": "Jingle",
}


class Entry(NamedTuple):
    kind: str
    id: int
    # What players call it, and what the makers of the game do. Either can be empty.
    name: str
    internal_name: str
    # Those it has by itself; the first is what it does most.
    animations: tuple[int, ...] = ()

    @property
    def label(self) -> str:
        return self.name or self.internal_name or f"{SINGULAR[self.kind]} {self.id}"

    @property
    def search_text(self) -> str:
        return f"{self.name} {self.internal_name} {self.id}".lower()


class Animation(NamedTuple):
    id: int
    name: str
    # Animations with the same one fit the same models.
    skeleton: int

    @property
    def label(self) -> str:
        return self.name or f"Animation {self.id}"


class Catalog:
    def __init__(self, content: dict):
        self._entries = {
            kind: [
                Entry(kind, number, name, internal_name, *map(tuple, animations))
                for number, name, internal_name, *animations in content[kind]
            ]
            for kind, *_ in KINDS
        }
        self._texts = {}
        self._animations = {item[0]: Animation(*item) for item in content["animations"]}

    def search(self, kind: str, query: str) -> list[Entry]:
        """What has every word of the query, with names that start with it first."""
        entries = self._entries[kind]
        if kind not in self._texts:
            self._texts[kind] = [entry.search_text for entry in entries]
        query = query.lower().strip()
        words = query.split()
        found = [
            entry
            for entry, text in zip(entries, self._texts[kind], strict=True)
            if all(word in text for word in words)
        ]
        if words:
            found.sort(key=lambda entry: _rank(entry, query))
        return found

    def get(self, kind: str, number: int) -> Entry | None:
        return next((entry for entry in self._entries[kind] if entry.id == number), None)

    def own_animations(self, entry: Entry) -> list[Animation]:
        return [self._animations[i] for i in entry.animations if i in self._animations]

    def fitting_animations(self, entry: Entry) -> list[Animation]:
        """Others that were made for the same skeleton, by name."""
        own = self.own_animations(entry)
        skeletons = {animation.skeleton for animation in own} - {NO_SKELETON}
        fitting = [
            animation
            for animation in self._animations.values()
            if animation.skeleton in skeletons and animation not in own
        ]
        return sorted(fitting, key=lambda animation: animation.name)


def _rank(entry: Entry, query: str) -> int:
    name = entry.label.lower()
    if query in (name, str(entry.id)):
        return 0
    if name.startswith(query):
        return 1
    return 2 if query in name else 3


# Reads one list at a time, and keeps the last.
_reader = ThreadPoolExecutor(max_workers=1, thread_name_prefix="embertide-catalog")
_request: tuple[tuple, Future] | None = None


def request(cache: Path, node: str, directory: Path) -> Future:
    """
    The catalogue of a game cache, once it is read. That takes some seconds after the
    game was updated; the list is kept in a directory for the next time.
    """
    global _request
    data = cache / "main_file_cache.dat2"
    changed = data.stat().st_mtime if data.is_file() else None
    key = (str(cache), changed, node)
    if _request is None or _request[0] != key:
        _request = (key, _reader.submit(_read, cache, changed, node, directory))
    return _request[1]


def loaded() -> Catalog | None:
    """The catalogue if it has been read."""
    if _request and _request[1].done() and not _request[1].exception():
        return _request[1].result()
    return None


def is_reading() -> bool:
    return _request is not None and not _request[1].done()


def forget() -> None:
    global _request
    _request = None


def _read(cache: Path, changed: float | None, node: str, directory: Path) -> Catalog:
    stamp = [CATALOG_VERSION, str(cache), changed]
    kept = directory / "catalog.json"
    stamp_file = directory / "catalog-source.json"
    try:
        if json.loads(stamp_file.read_text(encoding="utf-8")) == stamp:
            return Catalog(json.loads(kept.read_text(encoding="utf-8")))
    except (OSError, ValueError, KeyError):
        pass
    with tempfile.TemporaryDirectory(prefix="embertide-") as temporary:
        output = Path(temporary) / "catalog.json"
        exporter.write_catalog(cache, output, node)
        text = output.read_text(encoding="utf-8")
    catalog = Catalog(json.loads(text))
    stamp_file.unlink(missing_ok=True)
    kept.write_text(text, encoding="utf-8")
    stamp_file.write_text(json.dumps(stamp), encoding="utf-8")
    return catalog
