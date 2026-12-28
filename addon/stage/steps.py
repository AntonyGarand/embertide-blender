"""The kinds of steps there are, and what each needs to be told."""

import re

import bpy

from .pieces import loc_of
from .refs import number_of
from .stage_map import StageMap

KINDS = tuple(
    (*kind, number)
    for number, kind in enumerate(
        (
            ("walk", "Walk", "Go to a tile, around what is in the way", "TRACKING"),
            ("attack", "Attack", "Fight someone, with what they hold or a spell", "SHARPCURVE"),
            ("say", "Say", "Show text over their head", "OUTLINER_OB_FONT"),
            ("animate", "Animate", "Play an animation", "ACTION"),
            ("wait", "Wait", "Do nothing for some ticks", "TIME"),
            ("follow", "Follow", "Stay behind someone", "CON_FOLLOWTRACK"),
            ("wander", "Wander", "Walk around at random, like most NPCs", "FORCE_TURBULENCE"),
            ("face", "Face", "Look at someone, or in a direction", "HIDE_OFF"),
            ("teleport", "Teleport", "Be somewhere else at once", "FF"),
            ("effect", "Effect", "Show an effect on them, or on a tile", "SHADERFX"),
            ("projectile", "Shoot", "Send something flying to someone", "FORCE_WIND"),
            ("hit", "Take a Hit", "Show a hitsplat, and lose or gain hitpoints", "FORCE_FORCE"),
            ("die", "Die", "Fall, and be gone", "GHOST_DISABLED"),
            ("hide", "Leave", "Not be there any more", "HIDE_ON"),
            ("show", "Appear", "Be there again, alive", "GHOST_ENABLED"),
            ("become", "Turn Into", "Look like something else", "SHAPEKEY_DATA"),
            ("icons", "Overhead Icons", "Show a prayer or a skull", "LIGHT"),
            ("drop", "Drop", "Put an item on the ground", "TRIA_DOWN"),
            ("take", "Take", "Pick up an item that was dropped", "TRIA_UP"),
            ("sound", "Sound", "Play a sound", "SOUND"),
            ("scenery", "Change Object", "Put something else in its place", "MESH_CUBE"),
            ("use", "Use", "Open, chop, climb or talk to something or someone", "HAND"),
            ("talk", "Talk", "Say something in the chat box", "WORDWRAP_ON"),
        )
    )
)
LABELS = {kind: label for kind, label, *_ in KINDS}
STEP_ICONS = {kind: icon for kind, _, _, icon, _ in KINDS}
STARTS = (
    ("next", "After Their Last Step", "Once this character is done with the step before this"),
    ("after", "After the Step Above", "Once the step above is done, whoever does it"),
    ("with", "With the Step Above", "At the same time as the step above"),
    ("at", "At a Tick", "At a set time, whatever else happens"),
)

# As the exporter calls them, with how they are shown.
SPELLS = (
    ("NONE", "None: What They Hold", "Use the weapon"),
    *(
        (f"{element.lower()}{level}", f"{element} {level}", "")
        for level in ("Strike", "Bolt", "Blast", "Wave", "Surge")
        for element in ("Wind", "Water", "Earth", "Fire")
    ),
    *(
        (f"{element.lower()}Barrage", f"{element} Barrage", "")
        for element in ("Smoke", "Shadow", "Blood", "Ice")
    ),
)
# With the numbers that the game has for them. Blender wants names that aren't numbers.
HITS = tuple(
    (name.upper(), name, "", number)
    for name, number in (
        ("Damage", 16),
        ("Block", 12),
        ("Max Hit", 43),
        ("Heal", 6),
        ("Poison", 65),
        ("Venom", 5),
        ("Disease", 4),
        ("Bleed", 67),
        ("Burn", 74),
        ("Corruption", 0),
        ("Prayer", 60),
    )
)
# These start at 1, as those of the game start at 0.
ICONS_PRAYER = tuple(
    (name.upper(), name, "", number)
    for number, name in enumerate(
        (
            "None",
            "Protect from Melee",
            "Protect from Missiles",
            "Protect from Magic",
            "Retribution",
            "Smite",
            "Redemption",
        )
    )
)
# What becomes of an object that was used.
OUTCOMES = (
    ("STAYS", "Stays", "As it is. A door still opens"),
    ("CHANGES", "Turns Into", "Something else is in its place"),
    ("GOES", "Is Gone", "Nothing is in its place"),
)
ICONS_SKULL = (("NONE", "None", "", 0), ("WHITE", "White", "", 1), ("RED", "Red", "", 2))

# What to show for each kind, in this order.
FIELDS = {
    "walk": ("tile", "run", "speed"),
    "attack": ("target", "spell", "times", "damage", "max_hit", "run", "animation", "effect"),
    "say": ("text", "ticks"),
    "animate": ("animation", "times", "from_frame", "is_frozen", "ticks"),
    "wait": ("ticks",),
    "follow": ("target", "run", "ticks"),
    "wander": ("radius", "ticks"),
    "face": ("target", "facing"),
    "teleport": ("tile",),
    "effect": ("effect", "height", "at_tile", "tile"),
    "projectile": ("effect", "target", "ticks"),
    "hit": ("amount", "hit"),
    "die": (),
    "hide": (),
    "show": (),
    "become": ("npc",),
    "icons": ("prayer", "skull"),
    "drop": ("item", "quantity"),
    "take": ("item",),
    "sound": ("sound",),
    "scenery": ("piece", "into", "turns", "ticks"),
    "use": (
        *("action", "target", "piece", "partner", "outcome", "into", "partner_into", "returns"),
        *("run", "animation", "ticks"),
    ),
    "talk": ("text", "target", "ticks"),
}
# What a new one starts with, where that isn't the usual.
DEFAULTS = {
    "attack": {"times": 0},
    "say": {"ticks": 5},
    "wait": {"ticks": 2},
    "follow": {"ticks": 10},
    "wander": {"ticks": 0},
    "talk": {"ticks": 5},
}
NEED_TILE = ("walk", "teleport")
NEED_TARGET = ("attack", "follow", "face", "projectile")


def fields_of(step) -> list[str]:
    """What there is to set, given what was chosen so far."""
    hidden = set()
    if not step.is_free:
        hidden.add("speed")
    if step.kind == "face" and step.target:
        hidden.add("facing")
    if step.kind == "effect" and not step.at_tile:
        hidden.add("tile")
    if step.kind == "use":
        if step.piece:
            hidden.add("target")
        else:
            hidden |= {"partner", "outcome", "returns"}
        if not step.piece or step.outcome != "CHANGES":
            hidden |= {"into", "partner_into"}
        if not step.partner:
            hidden.add("partner_into")
    return [name for name in FIELDS[step.kind] if name not in hidden]


def describe_step(step) -> str:
    """What it does, in a few words."""
    label = LABELS[step.kind]
    target = step.target.name if step.target else ""
    match step.kind:
        case "walk":
            return f"{'Run' if step.run else 'Walk'} to {step.tile[0]}, {step.tile[1]}"
        case "teleport":
            return f"Teleport to {step.tile[0]}, {step.tile[1]}"
        case "attack" | "follow" | "face":
            return f"{label} {target}" if target else label
        case "say" | "talk":
            return f'"{step.text}"'
        case "use":
            thing = step.piece.name if step.piece else target
            return f"{step.action or label} {thing}"
        case "wait":
            return f"Wait {step.ticks}"
        case "hit":
            return f"Hit of {step.amount}"
        case "projectile":
            return f"Shoot at {target}"
        case "scenery":
            return f"Change {step.piece.name}" if step.piece else label
        case "animate":
            return f"Play {step.animation or 'an animation'}"
        case "effect" | "sound" | "drop" | "take":
            detail = getattr(step, "item" if step.kind in ("drop", "take") else step.kind)
            return f"{label} {detail}" if detail else label
    return label


def floor_of(stage, handle) -> int:
    """The one that a character is on by the step that is selected."""
    floor = handle.osrs_character.start[2]
    for step in stage.steps[: stage.active_step + 1]:
        if step.actor == handle and step.kind == "teleport":
            floor = step.tile[2]
    return floor


def add_step(scene: bpy.types.Scene, kind: str, actor, **values):
    """A new one, after the step that is selected."""
    stage = scene.osrs_stage
    step = stage.steps.add()
    step.kind = kind
    step.actor = actor
    for name, value in (DEFAULTS.get(kind, {}) | values).items():
        setattr(step, name, value)
    index = len(stage.steps) - 1
    if index > 0:
        place = min(stage.active_step + 1, index)
        stage.steps.move(index, place)
        index = place
    stage.active_step = index
    return stage.steps[index]


def remove_steps_of(scene: bpy.types.Scene, handle) -> None:
    """Of someone who is no longer part of the scenario."""
    steps = scene.osrs_stage.steps
    for i in reversed(range(len(steps))):
        if steps[i].actor == handle:
            steps.remove(i)
        elif steps[i].target == handle:
            steps[i].target = None


def step_to_dict(step, stage_map: StageMap, actors: dict[bpy.types.Object, str], look_of) -> dict:
    """As in exporter/src/stage/scenario.ts. `look_of` says what a character looks like."""
    return {
        "kind": step.kind,
        "actor": actors.get(step.actor, ""),
        "start": step.start,
        "at": step.at,
        "delay": step.delay,
        "isFree": step.is_free,
        **_details_of(step, stage_map, actors, look_of),
    }


def _details_of(step, stage_map: StageMap, actors: dict, look_of) -> dict:
    x, y, plane = step.tile
    tile = {"x": x, "y": y, "plane": plane}
    target = actors.get(step.target, "")
    animation, effect = number_of(step.animation), number_of(step.effect)
    match step.kind:
        case "walk":
            return {**tile, "run": step.run, "speed": step.speed}
        case "teleport":
            return tile
        case "attack":
            return {
                "target": target,
                "times": step.times,
                "run": step.run,
                "spell": "" if step.spell == "NONE" else step.spell,
                "damage": [int(part) for part in re.findall(r"\d+", step.damage)],
                "seq": animation,
                "projectile": effect,
                "maxHit": step.max_hit,
            }
        case "say":
            return {"text": step.text, "ticks": step.ticks}
        case "animate":
            return {
                "seq": animation,
                "times": max(1, step.times),
                "ticks": step.ticks,
                "frame": step.from_frame,
                "isFrozen": step.is_frozen,
            }
        case "wait":
            return {"ticks": step.ticks}
        case "follow":
            return {"target": target, "run": step.run, "ticks": step.ticks}
        case "wander":
            return {"radius": step.radius, "ticks": step.ticks}
        case "face":
            return {"target": target or None, "facing": step.facing}
        case "effect":
            place = tile if step.at_tile else None
            return {"effect": effect, "height": step.height, "tile": place}
        case "projectile":
            return {"effect": effect, "target": target, "ticks": step.ticks}
        case "hit":
            return {"amount": step.amount, "type": _number_in(HITS, step.hit)}
        case "become":
            npc = number_of(step.npc)
            return {"look": {"npc": npc} if npc != -1 else look_of(step.actor)}
        case "icons":
            return {
                "prayer": _number_in(ICONS_PRAYER, step.prayer) - 1,
                "skull": _number_in(ICONS_SKULL, step.skull) - 1,
            }
        case "drop":
            return {"item": number_of(step.item), "quantity": step.quantity}
        case "take":
            return {"item": number_of(step.item)}
        case "sound":
            return {"sound": number_of(step.sound)}
        case "scenery":
            return {**_change_of(step, stage_map), "ticks": step.ticks}
        case "talk":
            return {"text": step.text, "target": target, "ticks": step.ticks}
        case "use":
            return {
                "action": step.action,
                "objects": _used_by(step, stage_map),
                "target": target,
                "run": step.run,
                "ticks": step.ticks,
                "returns": step.returns,
                "seq": animation,
            }
    return {}


def _used_by(step, stage_map: StageMap) -> list[dict]:
    """The object, and the other half if it has one."""
    if not step.piece:
        return []
    used = []
    for piece, into in ((step.piece, step.into), (step.partner, step.partner_into)):
        if piece:
            loc = loc_of(stage_map, piece)
            number = number_of(into) if step.outcome == "CHANGES" else -1
            stays = step.outcome != "GOES" and number == -1
            used.append({"loc": loc, "into": loc[0] if stays else number})
    return used


def _change_of(step, stage_map: StageMap) -> dict:
    if not step.piece:
        return {"before": None, "after": None}
    _, shape, turns, *tile = before = loc_of(stage_map, step.piece)
    into = number_of(step.into)
    after = [into, shape, (turns + step.turns) % 4, *tile] if into != -1 else None
    return {"before": before, "after": after}


def _number_in(items: tuple, name: str) -> int:
    return next(number for key, _, _, number in items if key == name)
