"""One click on something, and a choice of what the game lets someone do with it."""

import bpy
from bpy.props import IntProperty, StringProperty

from .. import catalog
from ..exporter import ExportError
from . import updates
from .bake import BAKED
from .characters import characters_of, find_actor, find_character
from .picking import Hit, PickOperator
from .pieces import WALL, find_partner, find_piece, loc_of, pieces_of, take_out
from .refs import describe, number_of
from .stage_map import Tile, has_map, loc_at, map_of
from .steps import add_step

GONE = -1
ATTACK, FOLLOW, OPEN, CLOSE = "Attack", "Follow", "Open", "Close"
TALK = "Talk-to"
# What can be done with players, as those have no menu of their own.
PLAYER_ACTIONS = (ATTACK, FOLLOW, TALK, "Trade with")
GREETING = "Hello there!"


def _menu_of_object(content: catalog.Catalog, number: int, shape: int) -> list[str]:
    """What it offers, and then what it does once it has turned into something else."""
    entry = content.get("scenery", number)
    if not entry:
        return []
    actions = [action for action, _ in entry.actions]
    for _, into in entry.actions:
        other = content.get("scenery", into) if into not in (number, GONE) else None
        actions += [action for action, _ in other.actions] if other else []
    if shape == WALL and OPEN in actions:
        actions.append(CLOSE)
    return list(dict.fromkeys(actions))


def _menu_of_character(content: catalog.Catalog, handle) -> list[str]:
    character = handle.osrs_character
    if character.is_player:
        return list(PLAYER_ACTIONS)
    entry = content.get("npc", number_of(character.npc))
    return [action for action, _ in entry.actions] if entry else []


class RUNESCAPE_OT_interact(PickOperator, bpy.types.Operator):
    """Click an object or a character, and choose what the selected character does with it"""

    bl_idname = "runescape.interact"
    bl_label = "Interact"
    bl_options = {"INTERNAL"}
    hint = "Click something to use, or someone to talk to or fight"
    # Letting go of the button would choose from the menu if that was there already.
    click = "RELEASE"

    @classmethod
    def poll(cls, context):
        return super().poll(context) and len(characters_of(context.scene)) > 0

    def invoke(self, context, event):
        self._found = None
        try:
            catalog.get(context)
        except ExportError as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        return super().invoke(context, event)

    @property
    def is_given(self) -> bool:
        return self._found is not None

    def is_seen(self, context, thing) -> bool:
        return find_character(thing) != find_actor(context)

    def pick(self, context, hit: Hit | None) -> list[Tile]:
        self._found = None
        scene = context.scene
        if not hit:
            return []
        handle = find_character(hit.thing)
        if handle:
            self._found = {"target": handle.name}
            return [map_of(scene).tile_at(hit.location)]
        piece = find_piece(hit.thing) or _find_hidden(scene, hit)
        if piece:
            self._found = {"piece": piece.name}
            number, shape, _, *tile = loc_of(map_of(scene), piece)
            self._look = number, shape
            return [Tile(*tile)]
        if hit.loc >= 0:
            self._found = {"loc": hit.loc}
            number, shape, _, x, y, plane, width, depth = loc_at(scene, hit.loc)
            self._look = number, shape
            return [Tile(x + i, y + j, plane) for i in range(width) for j in range(depth)]
        return []

    def execute(self, context):
        content, found = catalog.get(context), self._found
        if "target" in found:
            title = found["target"]
            actions = _menu_of_character(content, context.scene.objects[title])
        else:
            number, shape = self._look
            entry = content.get("scenery", number)
            title = entry.label if entry else f"Object {number}"
            actions = _menu_of_object(content, number, shape)
        if not actions:
            self.report({"INFO"}, f"There is nothing to do with {title}")
            return {"CANCELLED"}

        def draw(menu, _):
            for action in actions:
                operator = menu.layout.operator("runescape.use", text=action)
                operator.action = action
                for name, value in found.items():
                    setattr(operator, name, value)

        context.window_manager.popup_menu(draw, title=title)
        return {"FINISHED"}


def _find_hidden(scene, hit: Hit) -> bpy.types.Object | None:
    """The object of the map that something the scenario shows is in place of."""
    if not hit.thing or BAKED not in hit.thing:
        return None
    stage_map = map_of(scene)
    x, y, plane = stage_map.tile_at(hit.location)
    near = []
    for piece in pieces_of(scene):
        *_, left, bottom, floor = loc_of(stage_map, piece)
        distance = max(abs(left - x), abs(bottom - y))
        if floor == plane and distance <= 1 and piece.hide_viewport:
            near.append((distance, piece.name))
    return scene.objects[min(near)[1]] if near else None


class RUNESCAPE_OT_use(bpy.types.Operator):
    """Have the selected character do this"""

    bl_idname = "runescape.use"
    bl_label = "Use"
    bl_options = {"REGISTER", "UNDO"}

    action: StringProperty(name="Action", description="As the menu of the game calls it")
    # One of these says with what.
    loc: IntProperty(
        name="Object", description="Its number on the map", default=-1, options={"SKIP_SAVE"}
    )
    piece: StringProperty(
        name="Piece", description="Name of what was taken out of the map", options={"SKIP_SAVE"}
    )
    target: StringProperty(name="Character", description="Name of someone", options={"SKIP_SAVE"})

    @classmethod
    def poll(cls, context):
        return has_map(context.scene) and len(characters_of(context.scene)) > 0

    def execute(self, context):
        scene = context.scene
        actor = find_actor(context)
        with updates.paused():
            if self.target:
                self._use_someone(scene, actor, scene.objects[self.target])
            else:
                piece = scene.objects.get(self.piece) or take_out(scene, self.loc)
                if not piece:
                    self.report({"WARNING"}, "That isn't part of the map any more")
                    return {"CANCELLED"}
                self._use_object(context, actor, piece)
        updates.request(scene)
        return {"FINISHED"}

    def _use_someone(self, scene, actor, target) -> None:
        if self.action == ATTACK:
            add_step(scene, "attack", actor, target=target)
        elif self.action == FOLLOW:
            add_step(scene, "follow", actor, target=target)
        else:
            add_step(scene, "use", actor, action=self.action, target=target)
            if self.action == TALK:
                values = {"target": actor, "text": GREETING, "start": "after"}
                add_step(scene, "talk", target, **values)

    def _use_object(self, context, actor, piece) -> None:
        content = catalog.get(context)

        def into(number: int) -> int:
            entry = content.get("scenery", number)
            return dict(entry.actions).get(self.action, number) if entry else number

        def is_alike(number: int) -> bool:
            entry, own = (
                content.get("scenery", other) for other in (number, piece.osrs_piece.number)
            )
            return bool(entry and own) and (entry.name, *dict(entry.actions)) == (
                own.name,
                *dict(own.actions),
            )

        number = piece.osrs_piece.number
        result = into(number)
        outcome = {number: "STAYS", GONE: "GOES"}.get(result, "CHANGES")
        # What was just taken out isn't in its place before that.
        context.view_layer.update()
        partner = find_partner(context.scene, piece, is_alike, self.action == CLOSE)
        step = add_step(
            context.scene,
            *("use", actor),
            action=self.action,
            piece=piece,
            partner=partner,
            outcome=outcome,
        )
        if outcome == "CHANGES":
            step.into = describe("scenery", result)
            if partner:
                step.partner_into = describe("scenery", into(partner.osrs_piece.number))


CLASSES = (RUNESCAPE_OT_interact, RUNESCAPE_OT_use)
