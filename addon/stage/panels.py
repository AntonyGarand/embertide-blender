"""The sidebar panels to make scenarios with."""

import bpy

from . import updates
from .characters import characters_of, find_character
from .pieces import find_piece
from .properties import FIGHT, STANCE
from .stage_map import has_map
from .steps import KINDS, STEP_ICONS, describe_step, fields_of
from .timing import SECONDS_PER_TICK

# Next to the tab of the catalogue.
CATEGORY = "RS Scenario"
LARGE = 1.3
# Buttons for the steps that are used most; the others are in a menu.
COMMON_STEPS = ("walk", "attack", "say", "animate", "wait")


class StagePanel:
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = CATEGORY


class StageOnlyPanel(StagePanel):
    @classmethod
    def poll(cls, context):
        return has_map(context.scene)


class CharacterPanel(StagePanel):
    """One about the character that is selected."""

    bl_parent_id = "RUNESCAPE_PT_characters"
    bl_options = {"DEFAULT_CLOSED"}

    @classmethod
    def poll(cls, context):
        return find_character(context.object) is not None


class RUNESCAPE_PT_map(StagePanel, bpy.types.Panel):
    bl_label = "Map"

    def draw(self, context):
        layout = self.layout
        if not has_map(context.scene):
            column = layout.column(align=True)
            column.label(text="Open a place from the")
            column.label(text="catalogue in the RuneScape tab, or")
            column.operator("runescape.new_map", icon="ADD")
            return
        stage = context.scene.osrs_stage
        layout.prop(stage, "visible_floor")
        row = layout.row(align=True)
        row.prop(stage, "shows_routes", toggle=True)
        row.prop(stage, "shows_obstacles", toggle=True)
        column = layout.column(align=True)
        column.operator("runescape.take_out", icon="UNLINKED")
        column.operator("runescape.snap", icon="SNAP_ON")
        piece = find_piece(context.object)
        if piece:
            details = piece.osrs_piece
            layout.label(text=f"{piece.name}: object {details.number}", icon="MESH_CUBE")


class RUNESCAPE_PT_characters(StageOnlyPanel, bpy.types.Panel):
    bl_label = "Characters"

    def draw(self, context):
        layout = self.layout
        row = layout.row(align=True)
        operator = row.operator("runescape.add_character", text="Player", icon="ADD")
        operator.kind = "player"
        operator = row.operator("runescape.add_character", text="NPC", icon="ADD")
        operator.kind = "npc"
        layout.operator("runescape.fill", icon="COMMUNITY")
        handle = find_character(context.object)
        if not handle:
            is_empty = not characters_of(context.scene)
            layout.label(text="Nobody is here yet" if is_empty else "Click one to change it")
            return
        character = handle.osrs_character
        row = layout.row(align=True)
        row.prop(handle, "name", text="", icon="USER" if character.is_player else "ARMATURE_DATA")
        row.operator("runescape.follow", text="", icon="CAMERA_DATA")
        row.operator("runescape.remove_character", text="", icon="TRASH")
        layout.row().prop(character, "kind", expand=True)
        if character.is_player:
            self._draw_player(layout, character)
        else:
            layout.prop(character, "npc", text="", icon="ARMATURE_DATA")

    def _draw_player(self, layout, character) -> None:
        column = layout.column(align=True)
        column.label(text="Wears and holds")
        for index, worn in enumerate(character.worn):
            row = column.row(align=True)
            row.prop(worn, "item", text="")
            row.operator("runescape.take_off", text="", icon="REMOVE").index = index
        # A button that uses the last number again would add the same item.
        column.operator("runescape.wear", text="Add Item", icon="ADD").number = 0


class RUNESCAPE_PT_look(CharacterPanel, bpy.types.Panel):
    bl_label = "Look"

    def draw(self, context):
        layout = self.layout
        layout.use_property_split = True
        layout.use_property_decorate = False
        character = find_character(context.object).osrs_character
        if character.is_player:
            layout.prop(character, "is_female")
            layout.prop(character, "hair")
            if not character.is_female:
                layout.prop(character, "beard")
            column = layout.column(align=True)
            for index, part in enumerate(("Hair Color", "Top", "Legs", "Feet", "Skin")):
                column.prop(character, "body_colors", index=index, text=part)
        if character.swaps:
            layout.label(text="Replace colors")
            grid = layout.grid_flow(columns=2, even_columns=True, align=False)
            for swap in character.swaps:
                row = grid.row(align=True)
                row.use_property_split = False
                row.prop(swap, "is_changed", text="")
                color = row.row(align=True)
                color.enabled = swap.is_changed
                color.prop(swap, "color", text="")


class RUNESCAPE_PT_fighting(CharacterPanel, bpy.types.Panel):
    bl_label = "Fighting"

    def draw(self, context):
        layout = self.layout
        layout.use_property_split = True
        layout.use_property_decorate = False
        character = find_character(context.object).osrs_character
        layout.prop(character, "hitpoints")
        if character.is_player:
            layout.prop(character, "level")
        layout.prop(character, "fights_back")
        column = layout.column(align=True)
        for name in FIGHT:
            column.prop(character, name)


class RUNESCAPE_PT_moving(CharacterPanel, bpy.types.Panel):
    bl_label = "Moving"

    def draw(self, context):
        layout = self.layout
        layout.use_property_split = True
        layout.use_property_decorate = False
        character = find_character(context.object).osrs_character
        layout.prop(character, "wanders")
        layout.prop(character, "is_out_of_step")
        layout.prop(character, "medium")
        layout.prop(character, "is_free")
        column = layout.column(align=True)
        for name in STANCE:
            column.prop(character, name)
        layout.operator("runescape.release_character", icon="UNLINKED")


class RUNESCAPE_UL_steps(bpy.types.UIList):
    def draw_item(self, context, layout, data, item, icon, active_data, active_property):
        row = layout.row()
        text = row.row()
        text.active = item.first_frame > 0
        who = f"{item.actor.name}: " if item.actor and item.kind != "scenery" else ""
        text.label(text=who + describe_step(item), icon=STEP_ICONS[item.kind])
        when = row.row()
        when.alignment = "RIGHT"
        when.active = False
        if item.is_free:
            when.label(text="", icon="UNLOCKED")
        fps = context.scene.render.fps
        seconds = (item.first_frame - context.scene.frame_start) / fps
        when.label(text=f"{seconds:.1f} s" if item.first_frame else "never")


class RUNESCAPE_MT_add_step(bpy.types.Menu):
    bl_label = "Add Step"

    def draw(self, context):
        # Without this, a menu runs operators without asking for a tile.
        self.layout.operator_context = "INVOKE_REGION_WIN"
        for kind, label, _, icon, _ in KINDS:
            if kind != "use":
                self.layout.operator("runescape.add_step", text=label, icon=icon).kind = kind


class RUNESCAPE_PT_scenario(StageOnlyPanel, bpy.types.Panel):
    bl_label = "Scenario"

    def draw(self, context):
        layout = self.layout
        stage = context.scene.osrs_stage
        row = layout.row(align=True)
        for kind, _, _, icon, _ in KINDS:
            if kind in COMMON_STEPS:
                row.operator("runescape.add_step", text="", icon=icon).kind = kind
        row.menu("RUNESCAPE_MT_add_step", text="Add")
        row = layout.row()
        row.scale_y = LARGE
        row.operator("runescape.interact", icon="RESTRICT_SELECT_OFF")

        row = layout.row()
        row.template_list("RUNESCAPE_UL_steps", "", stage, "steps", stage, "active_step", rows=6)
        tools = row.column(align=True)
        tools.operator("runescape.remove_step", text="", icon="REMOVE")
        tools.operator("runescape.copy_step", text="", icon="DUPLICATE")
        tools.separator()
        tools.operator("runescape.move_step", text="", icon="TRIA_UP").offset = -1
        tools.operator("runescape.move_step", text="", icon="TRIA_DOWN").offset = 1
        if stage.active_step < len(stage.steps):
            self._draw_step(layout.box(), stage.steps[stage.active_step])

        self._draw_state(layout, context.scene)
        for message in stage.messages.splitlines():
            layout.label(text=message, icon="ERROR")

    def _draw_state(self, layout, scene) -> None:
        stage = scene.osrs_stage
        row = layout.row(align=True)
        row.prop(stage, "is_automatic", text="", icon="FILE_REFRESH")
        update = row.row(align=True)
        if updates.is_playing(scene):
            update.enabled = False
            update.operator("runescape.update_scenario", text="Updating...")
        else:
            update.alert = stage.is_outdated
            update.operator("runescape.update_scenario")

    def _draw_step(self, layout, step) -> None:
        layout.use_property_split = True
        layout.use_property_decorate = False
        layout.prop(step, "kind")
        if step.kind != "scenery":
            layout.prop(step, "actor")
        for name in fields_of(step):
            if name == "tile":
                self._draw_tile(layout, step)
            else:
                layout.prop(step, name)
        layout.separator()
        layout.prop(step, "start")
        if step.start == "at":
            layout.prop(step, "at")
        layout.prop(step, "delay")
        layout.prop(step, "is_free")

    def _draw_tile(self, layout, step) -> None:
        x, y, plane = step.tile
        floor = f", floor {plane}" if plane else ""
        row = layout.split(factor=0.4)
        label = row.row()
        label.alignment = "RIGHT"
        label.label(text="Tile")
        row.operator("runescape.set_tile", text=f"{x}, {y}{floor}", icon="EYEDROPPER")


class RUNESCAPE_PT_options(StageOnlyPanel, bpy.types.Panel):
    bl_label = "Options"
    bl_parent_id = "RUNESCAPE_PT_scenario"
    bl_options = {"DEFAULT_CLOSED"}

    def draw(self, context):
        layout = self.layout
        layout.use_property_split = True
        layout.use_property_decorate = False
        stage = context.scene.osrs_stage
        layout.prop(stage, "ticks")
        layout.label(text=f"{stage.ticks * SECONDS_PER_TICK:.1f} seconds")
        layout.prop(stage, "seed")
        layout.prop(stage, "has_sounds")
        layout.prop(stage, "has_music")
        layout.prop(stage, "selects_whole")


CLASSES = (
    RUNESCAPE_UL_steps,
    RUNESCAPE_MT_add_step,
    RUNESCAPE_PT_map,
    RUNESCAPE_PT_characters,
    RUNESCAPE_PT_look,
    RUNESCAPE_PT_fighting,
    RUNESCAPE_PT_moving,
    RUNESCAPE_PT_scenario,
    RUNESCAPE_PT_options,
)
