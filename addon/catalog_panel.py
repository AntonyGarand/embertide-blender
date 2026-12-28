"""The sidebar panel to find things in the game's files and import them."""

import tempfile
from pathlib import Path

import bpy
from bpy.props import (
    BoolProperty,
    CollectionProperty,
    EnumProperty,
    IntProperty,
    PointerProperty,
    StringProperty,
)

from . import catalog, exporter
from .animation_list import find_skeleton
from .build_asset import add_asset
from .preferences import get_preferences
from .scene_data import AssetData

# A list this long is quick to make, and nobody scrolls further.
MAX_RESULTS = 200
POLL_SECONDS = 0.2
CATEGORY = "RuneScape"


def _show_results(self, context):
    self.show_results()


def _show_animations(self, context):
    self.show_animations()


class CatalogResult(bpy.types.PropertyGroup):
    number: IntProperty()
    note: StringProperty()


class CatalogAnimation(bpy.types.PropertyGroup):
    number: IntProperty()
    is_own: BoolProperty()


class CatalogSearch(bpy.types.PropertyGroup):
    """What the panel shows."""

    kind: EnumProperty(
        name="Kind",
        items=[(*kind, number) for number, kind in enumerate(catalog.KINDS)],
        update=_show_results,
    )
    query: StringProperty(
        name="Search",
        description="Part of a name, or an ID",
        options={"TEXTEDIT_UPDATE"},
        update=_show_results,
    )
    results: CollectionProperty(type=CatalogResult)
    result_count: IntProperty()
    active_result: IntProperty(name="Result", update=_show_animations)
    animation_query: StringProperty(
        name="Search Animations",
        description="Part of a name, or an ID",
        options={"TEXTEDIT_UPDATE"},
        update=_show_animations,
    )
    animations: CollectionProperty(type=CatalogAnimation)
    animation_count: IntProperty()
    active_animation: IntProperty(name="Animation")
    # Numbers with commas between them, so that they stay chosen while searching.
    chosen: StringProperty()
    chosen_for: StringProperty()

    @property
    def entry(self) -> catalog.Entry | None:
        content = catalog.loaded()
        if content and self.active_result < len(self.results):
            return content.get(self.kind, self.results[self.active_result].number)
        return None

    @property
    def chosen_animations(self) -> list[int]:
        return [int(number) for number in self.chosen.split(",") if number]

    def show_results(self) -> None:
        content = catalog.loaded()
        if not content:
            return
        found = content.search(self.kind, self.query)
        self.results.clear()
        for entry in found[:MAX_RESULTS]:
            item = self.results.add()
            item.name = entry.label
            item.number = entry.id
            item.note = entry.internal_name if entry.name else ""
        self.result_count = len(found)
        self.animation_query = ""
        self.active_result = 0

    def show_animations(self) -> None:
        entry = self.entry
        self.animations.clear()
        self.animation_count = 0
        if not entry:
            return
        content = catalog.loaded()
        own = content.own_animations(entry)
        words = self.animation_query.lower().split()
        found = [
            animation
            for animation in own + content.fitting_animations(entry)
            if all(word in f"{animation.label} {animation.id}".lower() for word in words)
        ]
        for animation in found[:MAX_RESULTS]:
            item = self.animations.add()
            item.name = animation.label
            item.number = animation.id
            item.is_own = animation in own
        self.animation_count = len(found)
        subject = f"{entry.kind} {entry.id}"
        if self.chosen_for != subject:
            self.chosen_for = subject
            self.chosen = ",".join(str(animation.id) for animation in own)


class RUNESCAPE_OT_choose_animation(bpy.types.Operator):
    """Import this animation as well, or leave it out"""

    bl_idname = "runescape.choose_animation"
    bl_label = "Choose Animation"
    bl_options = {"INTERNAL"}

    number: IntProperty()

    def execute(self, context):
        search = context.window_manager.runescape_catalog
        chosen = search.chosen_animations
        if self.number in chosen:
            chosen.remove(self.number)
        else:
            # The last one chosen is what it plays.
            chosen.insert(0, self.number)
        search.chosen = ",".join(map(str, chosen))
        return {"FINISHED"}


class RUNESCAPE_OT_import_asset(bpy.types.Operator):
    """Import this from the game's files, at the 3D cursor or the current frame"""

    bl_idname = "runescape.import_asset"
    bl_label = "Import from RuneScape"
    bl_options = {"REGISTER", "UNDO"}

    kind: EnumProperty(name="Kind", items=[kind[:3] for kind in catalog.KINDS])
    number: IntProperty(name="ID", min=0)
    animations: StringProperty(
        name="Animations", description="IDs with commas between them. It plays the first"
    )
    name: StringProperty(name="Name", options={"HIDDEN"})

    def execute(self, context):
        preferences = get_preferences(context)
        if context.mode != "OBJECT":
            bpy.ops.object.mode_set(mode="OBJECT")
        try:
            with tempfile.TemporaryDirectory(prefix="embertide-") as directory:
                output = Path(directory) / "asset"
                exporter.export_asset(
                    self.kind,
                    self.number,
                    [int(number) for number in self.animations.split(",") if number.strip()],
                    cache=preferences.cache_path,
                    output=output,
                    node=preferences.node_path,
                )
                name = self.name or f"{catalog.SINGULAR[self.kind]} {self.number}"
                things = add_asset(context, AssetData.load(output), name)
        except (exporter.ExportError, ValueError) as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}

        if things:
            for thing in context.selected_objects:
                thing.select_set(False)
            for thing in things:
                thing.select_set(True)
            context.view_layer.objects.active = things[0]
            self.report({"INFO"}, f"Imported {name}")
        else:
            self.report({"INFO"}, f"Added {name} to the sequencer")
        return {"FINISHED"}


class RUNESCAPE_UL_results(bpy.types.UIList):
    def draw_item(self, context, layout, data, item, icon, active_data, active_property):
        row = layout.row()
        row.label(text=item.name)
        note = row.row()
        note.active = False
        note.label(text=item.note)
        number = row.row()
        number.alignment = "RIGHT"
        number.label(text=str(item.number))


class RUNESCAPE_UL_animations(bpy.types.UIList):
    def draw_item(self, context, layout, data, item, icon, active_data, active_property):
        is_chosen = item.number in data.chosen_animations
        row = layout.row()
        operator = row.operator(
            RUNESCAPE_OT_choose_animation.bl_idname,
            text="",
            icon="CHECKBOX_HLT" if is_chosen else "CHECKBOX_DEHLT",
            emboss=False,
        )
        operator.number = item.number
        row.label(text=item.name)
        if item.is_own:
            row.label(text="", icon="SOLO_ON")


class RUNESCAPE_UL_rig_animations(bpy.types.UIList):
    def draw_item(self, context, layout, data, item, icon, active_data, active_property):
        layout.label(text=item.name, icon="ACTION")


class RUNESCAPE_PT_catalog(bpy.types.Panel):
    bl_label = "Catalogue"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = CATEGORY

    def draw(self, context):
        layout = self.layout
        search = context.window_manager.runescape_catalog
        preferences = get_preferences(context)
        if not preferences.has_cache:
            layout.label(text="The game's files weren't found", icon="ERROR")
            layout.prop(preferences, "cache_directory")
            return
        request = catalog.request(
            preferences.cache_path, preferences.node_path, preferences.data_path
        )
        if not request.done():
            _wait_for_catalog()
            layout.label(text="Reading the game's files...", icon="SORTTIME")
            return
        if request.exception():
            layout.label(text=str(request.exception()), icon="ERROR")
            layout.operator(RUNESCAPE_OT_reload_catalog.bl_idname, icon="FILE_REFRESH")
            return

        layout.prop(search, "kind", text="")
        layout.prop(search, "query", text="", icon="VIEWZOOM", placeholder="Search")
        if not search.query and not search.results:
            # Drawing can't change anything.
            _wait_for_catalog()
        layout.template_list(
            "RUNESCAPE_UL_results", "", search, "results", search, "active_result", rows=6
        )
        _draw_count(layout, search.result_count)
        entry = search.entry
        if entry:
            self._draw_entry(layout, search, entry)

    def _draw_entry(self, layout, search: CatalogSearch, entry: catalog.Entry) -> None:
        if entry.animations:
            layout.label(text="Animations to import")
            layout.prop(
                search, "animation_query", text="", icon="VIEWZOOM", placeholder="Search animations"
            )
            layout.template_list(
                "RUNESCAPE_UL_animations",
                "",
                search,
                "animations",
                search,
                "active_animation",
                rows=5,
            )
            _draw_count(layout, search.animation_count)
        button = layout.row()
        button.scale_y = 1.5
        operator = button.operator(
            RUNESCAPE_OT_import_asset.bl_idname, text=f"Import {entry.label}", icon="IMPORT"
        )
        operator.kind = entry.kind
        operator.number = entry.id
        operator.name = entry.label
        operator.animations = search.chosen if entry.animations else ""


class RUNESCAPE_PT_animations(bpy.types.Panel):
    bl_label = "Animations"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = CATEGORY

    @classmethod
    def poll(cls, context):
        return find_skeleton(context.object) is not None

    def draw(self, context):
        choices = find_skeleton(context.object).data.osrs
        self.layout.template_list(
            "RUNESCAPE_UL_rig_animations", "", choices, "items", choices, "active", rows=4
        )


class RUNESCAPE_OT_reload_catalog(bpy.types.Operator):
    """Read the game's files again"""

    bl_idname = "runescape.reload_catalog"
    bl_label = "Try Again"

    def execute(self, context):
        catalog.forget()
        return {"FINISHED"}


def _draw_count(layout, count: int) -> None:
    row = layout.row()
    row.active = False
    more = f", the first {MAX_RESULTS} are shown" if count > MAX_RESULTS else ""
    row.label(text=f"{count:,} found{more}")


def _wait_for_catalog() -> None:
    if not bpy.app.timers.is_registered(_show_when_read):
        bpy.app.timers.register(_show_when_read, first_interval=POLL_SECONDS)


def _show_when_read() -> float | None:
    if catalog.is_reading():
        return POLL_SECONDS
    window_manager = bpy.context.window_manager
    window_manager.runescape_catalog.show_results()
    for window in window_manager.windows:
        for area in window.screen.areas:
            if area.type == "VIEW_3D":
                area.tag_redraw()
    return None


CLASSES = (
    CatalogResult,
    CatalogAnimation,
    CatalogSearch,
    RUNESCAPE_OT_choose_animation,
    RUNESCAPE_OT_import_asset,
    RUNESCAPE_OT_reload_catalog,
    RUNESCAPE_UL_results,
    RUNESCAPE_UL_animations,
    RUNESCAPE_UL_rig_animations,
    RUNESCAPE_PT_catalog,
    RUNESCAPE_PT_animations,
)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.WindowManager.runescape_catalog = PointerProperty(type=CatalogSearch)


def unregister():
    if bpy.app.timers.is_registered(_show_when_read):
        bpy.app.timers.unregister(_show_when_read)
    del bpy.types.WindowManager.runescape_catalog
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
    catalog.forget()
