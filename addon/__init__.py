"""
Imports recordings made by the 3D Replay Recorder (Embertide) RuneLite plugin, and models,
sounds and more from the files of Old School RuneScape.
"""

import tempfile
from concurrent.futures import wait
from pathlib import Path

import bpy
from bpy.props import BoolProperty, EnumProperty, FloatProperty, IntProperty, StringProperty
from bpy_extras.io_utils import ImportHelper

from . import animation_list, area_list, catalog_panel, exporter, recolor, stage
from .build_scene import build_scenes
from .preferences import EmbertidePreferences, get_preferences
from .scene_data import SceneData
from .soundtrack import SoundOptions
from .stage.recordings import make_stage


class IMPORT_SCENE_OT_embertide(bpy.types.Operator, ImportHelper):
    """Import a recording of Old School RuneScape made by the 3D Replay Recorder plugin"""

    bl_idname = "import_scene.embertide"
    bl_label = "Import Recording"
    bl_options = {"UNDO", "PRESET"}

    # Forgets the last file, to tell whether one was dropped.
    filepath: StringProperty(subtype="FILE_PATH", options={"SKIP_SAVE"})
    filename_ext = ".e4d"
    filter_glob: StringProperty(default="*.e4d;*.embertide;*.partial", options={"HIDDEN"})

    area: IntProperty(
        name="Area",
        description="Import only this part of the recording. 0 imports all, each as its own scene",
        default=0,
        min=0,
        # Another recording has other areas.
        options={"HIDDEN", "SKIP_SAVE"},
    )
    area_choice: EnumProperty(
        name="Area",
        description="Which part of the recording to import: "
        "a new one starts wherever the player went somewhere far away",
        items=lambda self, context: area_list.menu_items(self.filepath),
        get=lambda self: self.area,
        set=lambda self, number: setattr(self, "area", number),
        options={"HIDDEN", "SKIP_SAVE"},
    )
    game_shading: BoolProperty(
        name="Game Shading",
        description="Look as in the game, instead of being lit by Blender. "
        "Can be changed later in the 'OSRS Look' node group",
        default=False,
    )
    sun_strength: FloatProperty(name="Sun Strength", default=3.2, min=0)
    sound_effects: BoolProperty(
        name="Sound Effects",
        description="Add the sounds that were recorded to the sequencer",
        default=True,
    )
    music: BoolProperty(
        name="Music",
        description="Add the music of the places the player was in to the sequencer. "
        "Recordings don't have it, so it can be another track than what was heard",
        default=True,
    )

    def invoke(self, context, event):
        if self.properties.is_property_set("filepath"):
            # Dropped on the viewport, so only the options are left to ask for. A dialog
            # isn't redrawn by itself, so it has to wait for the areas.
            areas = area_list.request(self.filepath, get_preferences(context).node_path)
            if areas:
                wait([areas])
            return context.window_manager.invoke_props_dialog(self, title=Path(self.filepath).name)
        return super().invoke(context, event)

    def check(self, context):
        """Another file may have fewer areas."""
        if self.area > len(area_list.known(self.filepath)):
            self.area = 0
        return True

    def draw(self, context):
        layout = self.layout
        layout.use_property_split = True
        layout.use_property_decorate = False
        self._draw_areas(layout.column(), get_preferences(context).node_path)
        layout.prop(self, "game_shading")
        layout.prop(self, "sun_strength")
        layout.prop(self, "sound_effects")
        layout.prop(self, "music")

    def _draw_areas(self, layout, node: str) -> None:
        areas = area_list.request(self.filepath, node)
        if areas and not areas.done():
            layout.label(text="Reading the recording...", icon="SORTTIME")
        elif areas and areas.exception():
            layout.label(text=str(areas.exception()), icon="ERROR")
        else:
            layout.enabled = len(area_list.known(self.filepath)) > 1
            layout.prop(self, "area_choice")

    def execute(self, context):
        preferences = get_preferences(context)
        window = context.window_manager
        window.progress_begin(0, 1)
        try:
            with tempfile.TemporaryDirectory(prefix="embertide-") as directory:
                output = Path(directory) / "scene"
                exporter.export_recording(
                    recording=Path(self.filepath),
                    cache=preferences.cache_path,
                    output=output,
                    node=preferences.node_path,
                    area=self.area,
                )
                data = SceneData.load(output)
                window.progress_update(0.3)
                scenes = build_scenes(
                    context,
                    data,
                    game_shading=self.game_shading,
                    sun_strength=self.sun_strength,
                    sound_options=SoundOptions(self.sound_effects, self.music),
                    progress=lambda done: window.progress_update(0.3 + 0.7 * done),
                )
                for scene, area in zip(scenes, data.areas, strict=True):
                    make_stage(scene, data, area)
        except exporter.ExportError as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        finally:
            window.progress_end()

        if data.truncated:
            self.report({"WARNING"}, "The recording ends early: it wasn't finished being written")
        else:
            self.report({"INFO"}, f"Imported {data.title}")
        return {"FINISHED"}


class IO_FH_embertide(bpy.types.FileHandler):
    """Imports recordings that are dropped on the 3D viewport"""

    bl_idname = "IO_FH_embertide"
    bl_label = "Embertide Recording"
    bl_import_operator = IMPORT_SCENE_OT_embertide.bl_idname
    bl_file_extensions = ".e4d"

    @classmethod
    def poll_drop(cls, context):
        return context.area and context.area.type == "VIEW_3D"


def draw_menu_item(self, context):
    self.layout.operator(IMPORT_SCENE_OT_embertide.bl_idname, text="Embertide Recording (.e4d)")


CLASSES = (EmbertidePreferences, IMPORT_SCENE_OT_embertide, IO_FH_embertide)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.TOPBAR_MT_file_import.append(draw_menu_item)
    animation_list.register()
    catalog_panel.register()
    recolor.register()
    stage.register()


def unregister():
    stage.unregister()
    recolor.unregister()
    catalog_panel.unregister()
    animation_list.unregister()
    bpy.types.TOPBAR_MT_file_import.remove(draw_menu_item)
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
    area_list.forget()
