"""What the user can set: of a scene, its characters, their steps and pieces of the map."""

import bpy
from bpy.props import (
    BoolProperty,
    CollectionProperty,
    EnumProperty,
    FloatProperty,
    FloatVectorProperty,
    IntProperty,
    IntVectorProperty,
    PointerProperty,
    StringProperty,
)

from .. import catalog
from . import updates
from .characters import find_character
from .refs import ANIMATION, NOTHING, describe, number_of, reference
from .steps import HITS, ICONS_PRAYER, ICONS_SKULL, KINDS, OUTCOMES, SPELLS, STARTS

# An hour of the game.
MAX_TICKS = 6000
# How someone stands and moves, by its name in the exporter.
STANCE = {
    "idle": "Stand",
    "walk": "Walk",
    "run": "Run",
    "walk_back": "Walk Back",
    "walk_left": "Walk Left",
    "walk_right": "Walk Right",
    "turn_left": "Turn Left",
    "turn_right": "Turn Right",
}
# Of a character, by what `Catalog.fight_of` calls them.
FIGHT = {
    "attack": (ANIMATION, "Attack"),
    "block": (ANIMATION, "Block"),
    "death": (ANIMATION, "Die"),
    "attack_sound": ("sound", "Attack Sound"),
    "hit_sound": ("sound", "Hit Sound"),
    "death_sound": ("sound", "Death Sound"),
}


def _changed(owner, context):
    updates.request(context.scene)


def _npc_changed(character, context):
    """Another one fights in another way, which is likely known from its name."""
    content = catalog.loaded()
    entry = content and content.get("npc", number_of(character.npc))
    if entry:
        with updates.paused():
            found = content.fight_of(entry)
            for part, (kind, _) in FIGHT.items():
                setattr(character, part, describe(kind, found.get(part, NOTHING)))
            character.swaps.clear()
            handle = character.id_data
            handle.name = entry.label
    _changed(character, context)


def _is_character(self, thing) -> bool:
    return thing.osrs_character.is_character


def _is_piece(self, thing) -> bool:
    return thing.osrs_piece.is_piece


class WornItem(bpy.types.PropertyGroup):
    item: reference("item", "item", "Item", "Something to wear or hold", _changed)


class ColorSwap(bpy.types.PropertyGroup):
    """A colour of a model, and what is shown in place of it."""

    number: IntProperty()
    color: FloatVectorProperty(
        name="Color", subtype="COLOR_GAMMA", min=0, max=1, default=(1, 1, 1), update=_changed
    )
    is_changed: BoolProperty(
        name="Replace", description="Show the other colour", default=False, update=_changed
    )


def _references() -> dict:
    fields = {
        name: reference(ANIMATION, name, label, f"Animation to {label.lower()} with", _changed)
        for name, label in STANCE.items()
    }
    for name, (kind, label) in FIGHT.items():
        fields[name] = reference(kind, name, label, "", _changed)
    return fields


# The fields for how someone moves and fights.
Motions = type("Motions", (), {"__annotations__": _references()})


class Character(Motions, bpy.types.PropertyGroup):
    """Of a handle: who it is."""

    is_character: BoolProperty()
    # Where they started when the scenario was last played: x, y, plane and direction.
    start: IntVectorProperty(size=4)

    kind: EnumProperty(
        name="Kind",
        items=(
            ("player", "Player", "Someone with things to wear and hold", "USER", 0),
            ("npc", "NPC", "Someone or something from the game", "ARMATURE_DATA", 1),
        ),
        update=_changed,
    )
    npc: reference("npc", "npc", "NPC", "Who to look like", _npc_changed)
    is_female: BoolProperty(name="Female", update=_changed)
    worn: CollectionProperty(type=WornItem)
    active_worn: IntProperty()
    hair: IntProperty(
        name="Hair",
        description="Number of a hair style; -1 for the one of new players",
        default=-1,
        min=-1,
        max=1000,
        update=_changed,
    )
    beard: IntProperty(
        name="Beard",
        description="Number of a beard; -1 for the one of new players",
        default=-1,
        min=-1,
        max=1000,
        update=_changed,
    )
    body_colors: IntVectorProperty(
        name="Colors",
        description="Of hair, top, legs, feet and skin: a number of the choices the game has",
        size=5,
        min=0,
        max=15,
        update=_changed,
    )
    swaps: CollectionProperty(type=ColorSwap)

    hitpoints: IntProperty(
        name="Hitpoints",
        description="0 for as many as in the game",
        default=0,
        min=0,
        max=100_000,
        update=_changed,
    )
    level: IntProperty(
        name="Level",
        description="Of all combat skills",
        default=99,
        min=1,
        max=126,
        update=_changed,
    )
    fights_back: BoolProperty(
        name="Fights Back",
        description="Attack whoever attacks them, if they have nothing else to do",
        default=True,
        update=_changed,
    )
    wanders: IntProperty(
        name="Wanders",
        description="How many tiles they walk away while they have nothing else to do. "
        "0 to stay where they are",
        default=0,
        min=0,
        max=50,
        update=_changed,
    )
    is_out_of_step: BoolProperty(
        name="Out of Step",
        description="Start somewhere in the animation, so that a crowd doesn't move as one",
        update=_changed,
    )
    medium: EnumProperty(
        name="Moves",
        items=(
            ("land", "On Land", "Goes around what is in the way"),
            ("water", "On Water", "Can only be on water"),
            ("ghost", "Through Everything", "Isn't stopped by anything"),
        ),
        update=_changed,
    )
    is_free: BoolProperty(
        name="Stand Anywhere",
        description="Leave the handle as it is, even if that isn't on a tile. "
        "It can be moved, turned, resized and animated with everything they do",
        update=_changed,
    )

    @property
    def is_player(self) -> bool:
        return self.kind == "player"

    def get_skeleton(self, content: catalog.Catalog) -> int:
        """What an animation has to be made for."""
        idle = [content.animation(PLAYER_IDLE)]
        if not self.is_player:
            entry = content.get("npc", number_of(self.npc))
            idle = content.own_animations(entry) if entry else []
        return idle[0].skeleton if idle and idle[0] else catalog.NO_SKELETON


PLAYER_IDLE = 808


class Piece(bpy.types.PropertyGroup):
    """Of an object that is part of the map as far as the game's rules go."""

    is_piece: BoolProperty()
    number: IntProperty(name="ID")
    shape: IntProperty(name="Shape")
    turns: IntProperty()
    width: IntProperty(default=1)
    depth: IntProperty(default=1)


def _find_actions(step, context, text) -> list[str]:
    """Those of the menu of what is used."""
    content = catalog.loaded()
    if not content:
        return []
    if step.piece:
        entry = content.get("scenery", step.piece.osrs_piece.number)
    else:
        entry = step.target and content.get("npc", number_of(step.target.osrs_character.npc))
    return [action for action, _ in entry.actions] if entry else []


class Step(bpy.types.PropertyGroup):
    """Something that a character does. Which of these count depends on its kind."""

    kind: EnumProperty(name="Kind", items=KINDS, update=_changed)
    actor: PointerProperty(
        name="Character", type=bpy.types.Object, poll=_is_character, update=_changed
    )
    start: EnumProperty(
        name="Start",
        description="When it starts, before the delay",
        items=STARTS,
        default="next",
        update=_changed,
    )
    at: FloatProperty(
        name="Tick",
        description="Game ticks from the start, of 0.6 seconds",
        min=0,
        precision=1,
        step=100,
        update=_changed,
    )
    delay: FloatProperty(
        name="Delay",
        description="Game ticks to wait before it starts",
        min=0,
        precision=1,
        step=100,
        update=_changed,
    )
    is_free: BoolProperty(
        name="Ignore the Rules",
        description="Start between ticks if asked to, and go straight through everything",
        update=_changed,
    )

    tile: IntVectorProperty(name="Tile", description="Its x, y and plane in the world", size=3)
    at_tile: BoolProperty(
        name="On a Tile", description="Instead of on the character", update=_changed
    )
    target: PointerProperty(
        name="Target", type=bpy.types.Object, poll=_is_character, update=_changed
    )
    facing: IntProperty(
        name="Direction",
        description="Clockwise from the south; 512 is a quarter turn",
        min=0,
        max=2047,
        step=512,
        update=_changed,
    )
    run: BoolProperty(name="Run", default=True, update=_changed)
    speed: FloatProperty(
        name="Speed",
        description="Tiles a tick; 0 for the usual speed",
        min=0,
        max=50,
        update=_changed,
    )
    radius: IntProperty(name="Distance", default=5, min=1, max=50, update=_changed)
    ticks: IntProperty(
        name="Ticks",
        description="How many game ticks it lasts; 0 for as long as it takes",
        min=0,
        max=1000,
        update=_changed,
    )
    times: IntProperty(name="Times", default=1, min=0, max=1000, update=_changed)
    from_frame: IntProperty(
        name="From Frame",
        description="Of the animation; 0 is the first",
        min=0,
        max=1000,
        update=_changed,
    )
    is_frozen: BoolProperty(
        name="Freeze",
        description="Stay in that frame, for as many ticks as below; 0 for good",
        update=_changed,
    )
    text: StringProperty(name="Text", default="Hello!", update=_changed)
    spell: EnumProperty(name="Spell", items=SPELLS, update=_changed)
    damage: StringProperty(
        name="Damage",
        description="Of each hit, over and over, like 5 0 12. Empty to leave it to chance",
        update=_changed,
    )
    max_hit: IntProperty(
        name="Max Hit",
        description="-1 for that of the weapon or spell",
        default=-1,
        min=-1,
        max=100_000,
        update=_changed,
    )
    amount: IntProperty(name="Amount", default=10, min=0, max=100_000, update=_changed)
    hit: EnumProperty(name="Type", items=HITS, update=_changed)
    height: IntProperty(
        name="Height", description="Over the ground; 128 is a tile", step=16, update=_changed
    )
    prayer: EnumProperty(name="Prayer", items=ICONS_PRAYER, update=_changed)
    skull: EnumProperty(name="Skull", items=ICONS_SKULL, update=_changed)
    quantity: IntProperty(name="Quantity", default=1, min=1, update=_changed)
    animation: reference(ANIMATION, "animation", "Animation", "", _changed)
    effect: reference("effect", "effect", "Effect", "", _changed)
    sound: reference("sound", "sound", "Sound", "", _changed)
    npc: reference("npc", "npc", "NPC", "Who to turn into; empty for themselves", _changed)
    item: reference("item", "item", "Item", "", _changed)
    piece: PointerProperty(
        name="Object",
        description="What changes. 'Take Out' makes something of the map an object",
        type=bpy.types.Object,
        poll=_is_piece,
        update=_changed,
    )
    into: reference("scenery", "into", "Into", "What to put in its place", _changed)
    turns: IntProperty(
        name="Turns", description="Quarter turns, clockwise", min=0, max=3, update=_changed
    )

    action: StringProperty(
        name="Action",
        description="What the menu of the game calls it, like Open",
        search=_find_actions,
        search_options={"SUGGESTION"},
        update=_changed,
    )
    partner: PointerProperty(
        name="Other Half",
        description="Of a double door or a gate, which changes with it",
        type=bpy.types.Object,
        poll=_is_piece,
        update=_changed,
    )
    outcome: EnumProperty(name="Then It", items=OUTCOMES, update=_changed)
    partner_into: reference(
        "scenery", "partner_into", "Half Into", "What the other half turns into", _changed
    )
    returns: IntProperty(
        name="Back After",
        description="Game ticks until it is as it was again; 0 for never",
        min=0,
        max=1000,
        update=_changed,
    )

    # When it was, in frames, as the scenario was last played. 0 for never.
    first_frame: IntProperty()
    last_frame: IntProperty()

    def get_skeleton(self, content: catalog.Catalog) -> int:
        actor = self.actor and find_character(self.actor)
        return actor.osrs_character.get_skeleton(content) if actor else catalog.NO_SKELETON


def _go_to_step(stage, context):
    """Shows the moment that a step starts."""
    if stage.active_step < len(stage.steps):
        step = stage.steps[stage.active_step]
        if step.first_frame:
            context.scene.frame_set(step.first_frame)


def _show_floors(stage, context):
    for collection in context.scene.collection.children_recursive:
        _, _, floor = collection.name.partition(", floor ")
        if floor[:1].isdigit():
            collection.hide_viewport = int(floor[0]) > stage.visible_floor


class Stage(bpy.types.PropertyGroup):
    """Of a scene: its map, and what happens there."""

    # Tells apart what is made for this scene.
    token: StringProperty()
    # South-west tile of the map, and how many there are along each side.
    x: IntProperty()
    y: IntProperty()
    size: IntProperty()
    is_flat: BoolProperty()
    # What happened there was recorded.
    is_recording: BoolProperty()
    # In pixels, of the window it was recorded in.
    view_height: IntProperty()
    # That what moves on the map by itself is timed for.
    frame_rate: FloatProperty(default=50)
    # A list of objects in JSON, each as the game would call it.
    removed: StringProperty(default="[]")
    visible_floor: IntProperty(
        name="Highest Floor",
        description="Hide what is above it, like roofs, while working",
        default=3,
        min=0,
        max=3,
        options=set(),
        update=_show_floors,
    )

    steps: CollectionProperty(type=Step)
    active_step: IntProperty(name="Step", options=set(), update=_go_to_step)
    seed: IntProperty(
        name="Seed",
        description="Another number gives other luck, like for how hard they hit",
        default=1,
        min=0,
        update=_changed,
    )
    ticks: IntProperty(
        name="Shortest",
        description="Game ticks that the scenario lasts at least, of 0.6 seconds",
        default=10,
        min=1,
        max=MAX_TICKS,
        update=_changed,
    )
    has_sounds: BoolProperty(name="Sound Effects", default=True, update=_changed)
    has_music: BoolProperty(name="Music of the Place", default=False, update=_changed)
    is_automatic: BoolProperty(
        name="Update by Itself",
        description="Play the scenario again after every change",
        default=True,
        update=_changed,
    )
    selects_whole: BoolProperty(
        name="Select Whole Characters",
        description="Select the handle of a character when one of its parts is clicked",
        default=True,
    )
    shows_routes: BoolProperty(name="Routes", default=True)
    shows_obstacles: BoolProperty(
        name="Obstacles", description="Mark walls, and tiles that nobody can stand on"
    )

    is_outdated: BoolProperty()
    # What didn't go as it was asked, a line each.
    messages: StringProperty()


CLASSES = (WornItem, ColorSwap, Character, Piece, Step, Stage)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.Object.osrs_character = PointerProperty(type=Character)
    bpy.types.Object.osrs_piece = PointerProperty(type=Piece)
    bpy.types.Scene.osrs_stage = PointerProperty(type=Stage)


def unregister():
    del bpy.types.Scene.osrs_stage
    del bpy.types.Object.osrs_piece
    del bpy.types.Object.osrs_character
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
