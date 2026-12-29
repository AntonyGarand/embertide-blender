"""The list of everything in the game's files that can be imported."""

import json
import tempfile
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from typing import NamedTuple

from . import exporter
from .preferences import get_preferences

CATALOG_VERSION = 3
NO_SKELETON = -1
KINDS = (
    ("place", "Places", "Parts of the world, to make scenes in", "WORLD"),
    ("npc", "NPCs", "People, monsters and animals", "ARMATURE_DATA"),
    ("scenery", "Scenery", "Objects on the map, like trees and doors", "MESH_CUBE"),
    ("item", "Items", "As they look on the ground", "MESH_CIRCLE"),
    ("effect", "Effects", "Spells, projectiles and the like", "SHADERFX"),
    ("model", "Models", "Parts that NPCs, items and scenery are made of", "OUTLINER_OB_MESH"),
    ("interface", "Interfaces", "Windows, as a new player sees them", "WINDOW"),
    ("sprite", "Sprites", "Pictures that interfaces are made of", "IMAGE_DATA"),
    ("texture", "Textures", "What the surface of models is covered with", "TEXTURE"),
    ("sound", "Sound Effects", "Added to the sequencer", "SOUND"),
    ("music", "Music", "Added to the sequencer", "PLAY_SOUND"),
    ("jingle", "Jingles", "Short music, like for a new level", "PLAY_SOUND"),
)
SINGULAR = {
    "place": "Place",
    "npc": "NPC",
    "scenery": "Object",
    "item": "Item",
    "effect": "Effect",
    "model": "Model",
    "interface": "Interface",
    "sprite": "Sprite",
    "texture": "Texture",
    "sound": "Sound",
    "music": "Music",
    "jingle": "Jingle",
}


# What someone does in a fight, and what the animations and sounds of that are called.
FIGHT_WORDS = {
    "attack": ("attack",),
    "block": ("block", "defend"),
    "death": ("death",),
    "attack_sound": ("attack",),
    "hit_sound": ("hit",),
    "death_sound": ("death",),
}
# How people fight without a weapon, as their animations are called in another way.
HUMAN_IDLE = "human_ready"
HUMAN_FIGHT = {
    "attack": 422,
    "block": 424,
    "death": 836,
    "attack_sound": 2566,
    "hit_sound": 513,
    "death_sound": 512,
}


class Entry(NamedTuple):
    kind: str
    id: int
    # What players call it, and what the makers of the game do. Either can be empty.
    name: str
    internal_name: str
    # Those it has by itself; the first is what it does most.
    animations: tuple[int, ...] = ()
    # Of its menu, each with the ID of what is there after it: -1 if nothing is.
    actions: tuple[tuple[str, int], ...] = ()

    @property
    def label(self) -> str:
        return self.name or self.internal_name or f"{SINGULAR[self.kind]} {self.id}"

    @property
    def tile(self) -> tuple[int, int]:
        """Of a place: where in the world it is. Its number holds that."""
        return self.id >> 14 & 0x3FFF, self.id & 0x3FFF

    @property
    def number_text(self) -> str:
        """What to call it by, besides its name."""
        return "{}, {}".format(*self.tile) if self.kind == "place" else str(self.id)

    @property
    def search_text(self) -> str:
        return f"{self.name} {self.internal_name} {self.number_text}".lower()


class Spawn(NamedTuple):
    """Where an NPC is."""

    npc: int
    x: int
    y: int
    plane: int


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
        self._by_number = {
            kind: {entry.id: entry for entry in entries} for kind, entries in self._entries.items()
        }
        self._texts = {}
        self._animations = {item[0]: Animation(*item) for item in content["animations"]}
        # By the first word of their names, which says who they are of.
        self._alike = {}
        for animation in self._animations.values():
            words = animation.name.split("_")
            self._alike.setdefault(words[0], []).append((words, animation.id))
        self._sounds = {entry.internal_name: entry.id for entry in self._entries["sound"]}
        self._wearable = frozenset(content["wearable"])
        self.spawns = [Spawn(*spawn) for spawn in content["spawns"]]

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
        return self._by_number[kind].get(number)

    def is_wearable(self, item: int) -> bool:
        return item in self._wearable

    def animation(self, number: int) -> Animation | None:
        return self._animations.get(number)

    def search_animations(self, query: str, skeleton: int = NO_SKELETON) -> list[Animation]:
        """What has every word of the query; those for a skeleton come first."""
        words = query.lower().split()
        found = [
            animation
            for animation in self._animations.values()
            if all(word in f"{animation.label} {animation.id}".lower() for word in words)
        ]
        return sorted(found, key=lambda a: (a.skeleton != skeleton, not a.name, a.name))

    def fight_of(self, entry: Entry) -> dict[str, int]:
        """
        How an NPC likely fights: animations and sounds by what they are for. The game
        keeps that to its servers, but calls them alike: "cow_ready" and "cow_attack".
        """
        own = self.own_animations(entry)
        idle = own[0].name if own else ""
        if idle == HUMAN_IDLE:
            return HUMAN_FIGHT
        found = {}
        for part, words in FIGHT_WORDS.items():
            if part.endswith("sound"):
                number = self._sound_like(f"{idle}_{entry.internal_name}", words[0])
            else:
                number = self._animation_like(idle, words)
            if number is not None:
                found[part] = number
        return found

    def _animation_like(self, idle: str, words: tuple[str, ...]) -> int | None:
        """The one that starts most like the idle one, and says the least besides that."""
        start = idle.split("_")
        best = None
        for name, number in self._alike.get(start[0], ()):
            if not any(word in name for word in words):
                continue
            alike = next(
                (i for i, (a, b) in enumerate(zip(name, start, strict=False)) if a != b),
                min(len(name), len(start)),
            )
            rank = (alike, -len(name))
            if best is None or rank > best[0]:
                best = (rank, number)
        return best and best[1]

    def _sound_like(self, name: str, word: str) -> int | None:
        """One called after a word of a name, like "goblin_hit"."""
        candidates = (f"{part}_{word}" for part in name.split("_") if part)
        return next((self._sounds[sound] for sound in candidates if sound in self._sounds), None)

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
_reader = ThreadPoolExecutor(max_workers=1, thread_name_prefix="osrs-blender-catalog")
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


def get(context) -> Catalog:
    """The catalogue, after waiting for it if need be."""
    preferences = get_preferences(context)
    return request(preferences.cache_path, preferences.node_path, preferences.data_path).result()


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
    with tempfile.TemporaryDirectory(prefix="osrs-blender-") as temporary:
        output = Path(temporary) / "catalog.json"
        exporter.write_catalog(cache, output, node)
        text = output.read_text(encoding="utf-8")
    catalog = Catalog(json.loads(text))
    stamp_file.unlink(missing_ok=True)
    kept.write_text(text, encoding="utf-8")
    stamp_file.write_text(json.dumps(stamp), encoding="utf-8")
    return catalog
