"""What the buttons of the panels do."""

import bpy
from bpy.props import BoolProperty, EnumProperty, IntProperty, StringProperty

from .. import catalog, view
from ..area_scene import AreaScene
from ..build_asset import import_asset
from ..exporter import ExportError
from . import updates
from .bake import release
from .characters import BODY, body_of, characters_of, create_character, find_character
from .make_map import make_map
from .picking import LocOperator, TileOperator
from .pieces import find_piece, make_piece, put_piece, snap_piece, take_out
from .refs import describe
from .stage_map import Tile, has_map, map_of
from .steps import DEFAULTS, KINDS, NEED_TARGET, NEED_TILE, floor_of, remove_steps_of

UNDO = {"REGISTER", "UNDO"}
PLAYER_NAME = "Player"
# The most usual NPC there is.
MAN = 3106
# As much as the game shows at once, and more than anyone needs.
USUAL_SIZE, LARGEST_SIZE = 104, 256


def select_only(context, thing) -> None:
    for other in context.selected_objects:
        other.select_set(False)
    thing.select_set(True)
    context.view_layer.objects.active = thing


class StageOperator:
    """One for a scene with a map."""

    @classmethod
    def poll(cls, context):
        return has_map(context.scene) and context.mode == "OBJECT"


class CharacterOperator(StageOperator):
    """One for the character that is selected."""

    @classmethod
    def poll(cls, context):
        return super().poll(context) and find_character(context.object) is not None


# --- The map -------------------------------------------------------------------------------


class RUNESCAPE_OT_new_map(bpy.types.Operator):
    """Make a scene of a part of the world, or of an empty floor"""

    bl_idname = "runescape.new_map"
    bl_label = "New Map"
    bl_options = UNDO

    name: StringProperty(name="Name", default="Map")
    x: IntProperty(name="X", description="Of the tile in the middle", default=3222, min=0)
    y: IntProperty(name="Y", description="Of the tile in the middle", default=3218, min=0)
    size: IntProperty(
        name="Size",
        description="Tiles along each side",
        default=USUAL_SIZE,
        min=8,
        max=LARGEST_SIZE,
    )
    is_flat: BoolProperty(name="Empty Floor", description="Without the ground and scenery")

    def invoke(self, context, event):
        return context.window_manager.invoke_props_dialog(self)

    def execute(self, context):
        try:
            make_map(context, self.name, self.x, self.y, self.size, self.is_flat)
        except ExportError as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        self.report({"INFO"}, f"Made {self.name}")
        return {"FINISHED"}


class RUNESCAPE_OT_take_out(LocOperator, bpy.types.Operator):
    """Click something on the map to make it an object, to move, change or delete it"""

    bl_idname = "runescape.take_out"
    bl_label = "Take Out of the Map"
    bl_options = UNDO
    hint = "Click an object of the map"

    def execute(self, context):
        piece = take_out(context.scene, self.loc)
        if not piece:
            self.report({"WARNING"}, "That isn't part of the map any more")
            return {"CANCELLED"}
        select_only(context, piece)
        updates.request(context.scene)
        return {"FINISHED"}


class RUNESCAPE_OT_place_object(TileOperator, bpy.types.Operator):
    """Put this on the map; click the tile for its south-west corner"""

    bl_idname = "runescape.place_object"
    bl_label = "Place on the Map"
    bl_options = UNDO
    hint = "Click where to put it"

    number: IntProperty(name="ID", min=0)
    name: StringProperty(name="Name", default="Object")
    animations: StringProperty(name="Animations", description="IDs with commas between them")

    def execute(self, context):
        animations = [int(number) for number in self.animations.split(",") if number.strip()]
        try:
            data, [thing, *_] = import_asset(context, "scenery", self.number, animations, self.name)
        except ExportError as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        loc = data.loc
        make_piece(thing, self.number, loc["type"], 0, loc["width"], loc["depth"])
        put_piece(map_of(context.scene), thing, Tile(*self.tile))
        context.view_layer.update()
        updates.request(context.scene)
        return {"FINISHED"}


class RUNESCAPE_OT_snap(StageOperator, bpy.types.Operator):
    """Put the selected objects of the map right on their tiles, as the game would"""

    bl_idname = "runescape.snap"
    bl_label = "Snap to Tiles"
    bl_options = UNDO

    def execute(self, context):
        stage_map = map_of(context.scene)
        for piece in {find_piece(thing) for thing in context.selected_objects} - {None}:
            snap_piece(stage_map, piece)
        return {"FINISHED"}


# --- Characters ----------------------------------------------------------------------------


class RUNESCAPE_OT_add_character(TileOperator, bpy.types.Operator):
    """Add someone to the scenario; click the tile where they start"""

    bl_idname = "runescape.add_character"
    bl_label = "Add Character"
    bl_options = UNDO
    hint = "Click where they start"

    kind: EnumProperty(name="Kind", items=(("player", "Player", ""), ("npc", "NPC", "")))
    npc: IntProperty(name="ID", description="Of the NPC to look like", default=MAN, min=0)

    def execute(self, context):
        scene = context.scene
        is_first = not characters_of(scene)
        with updates.paused():
            handle = create_character(scene, map_of(scene), PLAYER_NAME, Tile(*self.tile))
            character = handle.osrs_character
            character.kind = self.kind
            if self.kind == "npc":
                # This names it as well.
                catalog.get(context)
                character.npc = describe("npc", self.npc)
        context.view_layer.update()
        select_only(context, handle)
        if is_first and not scene.camera:
            follow(scene, handle)
        updates.request(scene)
        return {"FINISHED"}


class RUNESCAPE_OT_remove_character(CharacterOperator, bpy.types.Operator):
    """Remove the selected character and their steps"""

    bl_idname = "runescape.remove_character"
    bl_label = "Remove Character"
    bl_options = UNDO

    def execute(self, context):
        handle = find_character(context.object)
        remove_steps_of(context.scene, handle)
        # What they look like goes with the next update.
        bpy.data.batch_remove([handle, *(child for child in handle.children if child.get(BODY))])
        updates.request(context.scene)
        return {"FINISHED"}


class RUNESCAPE_OT_release_character(CharacterOperator, bpy.types.Operator):
    """
    Make the selected character ordinary objects with keyframes, to change them in any
    way. The scenario goes on without them, and their steps are removed
    """

    bl_idname = "runescape.release_character"
    bl_label = "Turn into Ordinary Objects"
    bl_options = UNDO

    def invoke(self, context, event):
        return context.window_manager.invoke_confirm(self, event)

    def execute(self, context):
        release(context.scene, find_character(context.object))
        updates.request(context.scene)
        return {"FINISHED"}


class RUNESCAPE_OT_wear(CharacterOperator, bpy.types.Operator):
    """Have the selected player wear or hold this"""

    bl_idname = "runescape.wear"
    bl_label = "Wear"
    bl_options = UNDO

    number: IntProperty(name="ID", description="Of an item; 0 for a field to fill in", min=0)

    @classmethod
    def poll(cls, context):
        handle = find_character(context.object)
        return super().poll(context) and handle.osrs_character.is_player

    def execute(self, context):
        character = find_character(context.object).osrs_character
        worn = character.worn.add()
        character.active_worn = len(character.worn) - 1
        if self.number:
            worn.item = describe("item", self.number)
        return {"FINISHED"}


class RUNESCAPE_OT_take_off(CharacterOperator, bpy.types.Operator):
    """Take this off"""

    bl_idname = "runescape.take_off"
    bl_label = "Take Off"
    bl_options = UNDO

    index: IntProperty()

    def execute(self, context):
        find_character(context.object).osrs_character.worn.remove(self.index)
        updates.request(context.scene)
        return {"FINISHED"}


def follow(scene, handle) -> None:
    """Adds a camera that goes with a character, and shows what it sees."""
    target = AreaScene({"firstTick": 0}, scene, handle.name)
    scene.camera = view.add_follow_camera(target, body_of(handle, scene))
    target.finish()


class RUNESCAPE_OT_follow(CharacterOperator, bpy.types.Operator):
    """Add a camera that goes with the selected character. Turn its pivot to look from elsewhere"""

    bl_idname = "runescape.follow"
    bl_label = "Follow with a Camera"
    bl_options = UNDO

    def execute(self, context):
        follow(context.scene, find_character(context.object))
        return {"FINISHED"}


# --- Steps ---------------------------------------------------------------------------------


class RUNESCAPE_OT_add_step(TileOperator, bpy.types.Operator):
    """Add something for the selected character to do, after the step that is selected"""

    bl_idname = "runescape.add_step"
    bl_label = "Add Step"
    bl_options = UNDO
    hint = "Click where to go"

    kind: EnumProperty(name="Kind", items=[kind[:3] for kind in KINDS])

    @classmethod
    def description(cls, context, properties):
        return next(text for kind, _, text, *_ in KINDS if kind == properties.kind)

    @classmethod
    def poll(cls, context):
        return super().poll(context) and len(characters_of(context.scene)) > 0

    def invoke(self, context, event):
        if self.kind in NEED_TILE:
            return super().invoke(context, event)
        return self.execute(context)

    def highest(self, context) -> int:
        """Nobody can walk to another floor."""
        if self.kind == "walk":
            return floor_of(context.scene.osrs_stage, _find_actor(context))
        return super().highest(context)

    def execute(self, context):
        scene = context.scene
        stage = scene.osrs_stage
        actor = _find_actor(context)
        with updates.paused():
            step = stage.steps.add()
            step.kind = self.kind
            step.actor = actor
            for name, value in DEFAULTS.get(self.kind, {}).items():
                setattr(step, name, value)
            if self.kind in NEED_TILE:
                step.tile = self.tile
            if self.kind in NEED_TARGET:
                step.target = _nearest_other(scene, actor)
            if self.kind == "scenery":
                step.piece = find_piece(context.object)
            index = len(stage.steps) - 1
            if index > 0:
                place = min(stage.active_step + 1, index)
                stage.steps.move(index, place)
                index = place
            stage.active_step = index
        updates.request(scene)
        return {"FINISHED"}


def _find_actor(context) -> bpy.types.Object:
    """The character that is selected, or else the one who did something last."""
    steps = context.scene.osrs_stage.steps
    return find_character(context.object) or next(
        (step.actor for step in reversed(steps) if step.actor), characters_of(context.scene)[0]
    )


def _nearest_other(scene, actor):
    others = [handle for handle in characters_of(scene) if handle != actor]
    here = actor.matrix_world.translation
    return min(
        others, key=lambda handle: (handle.matrix_world.translation - here).length, default=None
    )


class RUNESCAPE_OT_set_tile(TileOperator, bpy.types.Operator):
    """Click the tile that this step is about"""

    bl_idname = "runescape.set_tile"
    bl_label = "Pick a Tile"
    bl_options = UNDO

    def highest(self, context) -> int:
        stage = context.scene.osrs_stage
        step = stage.steps[stage.active_step]
        is_walk = step.kind == "walk" and step.actor
        return floor_of(stage, step.actor) if is_walk else super().highest(context)

    def execute(self, context):
        stage = context.scene.osrs_stage
        stage.steps[stage.active_step].tile = self.tile
        updates.request(context.scene)
        return {"FINISHED"}


class StepOperator(StageOperator):
    """One for the step that is selected."""

    @classmethod
    def poll(cls, context):
        stage = context.scene.osrs_stage
        return super().poll(context) and stage.active_step < len(stage.steps)


class RUNESCAPE_OT_remove_step(StepOperator, bpy.types.Operator):
    """Remove the selected step"""

    bl_idname = "runescape.remove_step"
    bl_label = "Remove Step"
    bl_options = UNDO

    def execute(self, context):
        stage = context.scene.osrs_stage
        stage.steps.remove(stage.active_step)
        with updates.paused():
            stage.active_step = max(0, min(stage.active_step, len(stage.steps) - 1))
        updates.request(context.scene)
        return {"FINISHED"}


class RUNESCAPE_OT_move_step(StepOperator, bpy.types.Operator):
    """Move the selected step up or down"""

    bl_idname = "runescape.move_step"
    bl_label = "Move Step"
    bl_options = UNDO

    offset: IntProperty()

    def execute(self, context):
        stage = context.scene.osrs_stage
        place = stage.active_step + self.offset
        if 0 <= place < len(stage.steps):
            stage.steps.move(stage.active_step, place)
            stage.active_step = place
            updates.request(context.scene)
        return {"FINISHED"}


class RUNESCAPE_OT_copy_step(StepOperator, bpy.types.Operator):
    """Do the selected step once more"""

    bl_idname = "runescape.copy_step"
    bl_label = "Copy Step"
    bl_options = UNDO

    def execute(self, context):
        stage = context.scene.osrs_stage
        with updates.paused():
            source = stage.steps[stage.active_step]
            # Adding one can move the others in memory, so these are read first.
            values = {
                field.identifier: getattr(source, field.identifier)
                for field in source.bl_rna.properties
                if not field.is_readonly
            }
            values["tile"] = tuple(source.tile)
            copy = stage.steps.add()
            for name, value in values.items():
                setattr(copy, name, value)
            stage.steps.move(len(stage.steps) - 1, stage.active_step + 1)
            stage.active_step += 1
        updates.request(context.scene)
        return {"FINISHED"}


# --- Playing it ----------------------------------------------------------------------------


class RUNESCAPE_OT_update_scenario(StageOperator, bpy.types.Operator):
    """Play the scenario again, with everything that was changed"""

    bl_idname = "runescape.update_scenario"
    bl_label = "Update"
    bl_options = UNDO

    def execute(self, context):
        try:
            updates.update_now(context)
        except ExportError as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        return {"FINISHED"}


class RUNESCAPE_OT_finish_update(bpy.types.Operator):
    """Put the scenario that was played in the scene"""

    bl_idname = "runescape.finish_update"
    bl_label = "Finish Update"
    bl_options = {"INTERNAL"}

    def execute(self, context):
        updates.finish(context)
        return {"FINISHED"}


CLASSES = (
    RUNESCAPE_OT_new_map,
    RUNESCAPE_OT_take_out,
    RUNESCAPE_OT_place_object,
    RUNESCAPE_OT_snap,
    RUNESCAPE_OT_add_character,
    RUNESCAPE_OT_remove_character,
    RUNESCAPE_OT_release_character,
    RUNESCAPE_OT_wear,
    RUNESCAPE_OT_take_off,
    RUNESCAPE_OT_follow,
    RUNESCAPE_OT_add_step,
    RUNESCAPE_OT_set_tile,
    RUNESCAPE_OT_remove_step,
    RUNESCAPE_OT_move_step,
    RUNESCAPE_OT_copy_step,
    RUNESCAPE_OT_update_scenario,
    RUNESCAPE_OT_finish_update,
)
