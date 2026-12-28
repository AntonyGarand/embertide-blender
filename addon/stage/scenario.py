"""What the user made, as the exporter reads it: see exporter/src/stage/scenario.ts."""

import bpy

from .characters import Start, characters_of, start_of
from .colors import from_rgb
from .pieces import loc_of, pieces_of
from .refs import number_of
from .stage_map import map_of, removed_locs
from .steps import step_to_dict

# The exporter calls the first player this. Others can't have it, as theirs have a prefix.
PLAYER = "player"
STANCE_NAMES = {
    "idle": "idle",
    "walk": "walk",
    "run": "run",
    "walk_back": "walkBack",
    "walk_left": "walkLeft",
    "walk_right": "walkRight",
    "turn_left": "turnLeft",
    "turn_right": "turnRight",
}


def name_actors(scene: bpy.types.Scene) -> dict[bpy.types.Object, str]:
    """What to call each character. Music and sounds are what the first player hears."""
    handles = characters_of(scene)
    player = next((handle for handle in handles if handle.osrs_character.is_player), None)
    return {
        handle: PLAYER if handle == player else f"character:{handle.name}" for handle in handles
    }


def describe_scenario(scene: bpy.types.Scene, starts: dict[bpy.types.Object, Start]) -> dict:
    stage = scene.osrs_stage
    stage_map = map_of(scene)
    actors = name_actors(scene)
    return {
        "map": {
            "x": stage.x,
            "y": stage.y,
            "size": stage.size,
            "isFlat": stage.is_flat,
            "removed": removed_locs(scene),
            "placed": [loc_of(stage_map, piece) for piece in pieces_of(scene)],
        },
        "seed": stage.seed,
        "ticks": stage.ticks,
        "music": stage.has_music,
        "characters": [
            _describe_character(handle, name, starts[handle]) for handle, name in actors.items()
        ],
        "steps": [step_to_dict(step, stage_map, actors, look_of) for step in stage.steps],
    }


def find_starts(scene: bpy.types.Scene) -> dict[bpy.types.Object, Start]:
    """The tile of everyone. It depends on the frame if a handle is animated."""
    stage_map = map_of(scene)
    return {handle: start_of(stage_map, handle) for handle in characters_of(scene)}


def look_of(handle) -> dict:
    character = handle.osrs_character
    if not character.is_player:
        return {"npc": max(0, number_of(character.npc))}
    items = [number_of(worn.item) for worn in character.worn]
    return {
        "player": {
            "female": character.is_female,
            "items": [item for item in items if item != -1],
            "hair": character.hair,
            "beard": character.beard,
            "colors": list(character.body_colors),
        }
    }


def _describe_character(handle, name: str, start: Start) -> dict:
    character = handle.osrs_character
    x, y, plane = start.tile
    return {
        "id": name,
        "name": handle.name,
        "look": look_of(handle),
        **{"x": x, "y": y, "plane": plane, "facing": start.facing},
        "hitpoints": character.hitpoints,
        "level": character.level,
        "fightsBack": character.fights_back,
        "medium": character.medium,
        "stance": {
            name: number_of(getattr(character, field)) for field, name in STANCE_NAMES.items()
        },
        **{part: number_of(getattr(character, part)) for part in ("attack", "block", "death")},
        "sounds": {
            part: number_of(getattr(character, f"{part}_sound"))
            for part in ("attack", "hit", "death")
        },
        "colors": [
            [swap.number, from_rgb(swap.color)] for swap in character.swaps if swap.is_changed
        ],
    }
