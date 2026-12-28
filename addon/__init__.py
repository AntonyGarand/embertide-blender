"""Imports recordings made by the 3D Replay Recorder (Embertide) RuneLite plugin."""

import tempfile
from pathlib import Path

import bpy
from bpy.props import BoolProperty, FloatProperty, IntProperty, StringProperty
from bpy_extras.io_utils import ImportHelper

from . import exporter
from .build_scene import build_scenes
from .scene_data import SceneData


class EmbertidePreferences(bpy.types.AddonPreferences):
    bl_idname = __package__

    cache_directory: StringProperty(
        name="Game Cache",
        description="Folder with the game's main_file_cache files. RuneLite keeps it up to date",
        subtype="DIR_PATH",
        default=str(exporter.DEFAULT_CACHE),
    )
    node_path: StringProperty(
        name="Node.js",
        description="Node.js program, version 20 or newer. Leave empty to look for it",
        subtype="FILE_PATH",
    )

    def draw(self, context):
        self.layout.prop(self, "cache_directory")
        self.layout.prop(self, "node_path")


class IMPORT_SCENE_OT_embertide(bpy.types.Operator, ImportHelper):
    """Import a recording of Old School RuneScape made by the 3D Replay Recorder plugin"""

    bl_idname = "import_scene.embertide"
    bl_label = "Import Recording"
    bl_options = {"UNDO", "PRESET"}

    filename_ext = ".e4d"
    filter_glob: StringProperty(default="*.e4d;*.embertide;*.partial", options={"HIDDEN"})

    area: IntProperty(
        name="Area",
        description="Import only this part of the recording. 0 imports all, each as its own scene",
        default=0,
        min=0,
    )
    game_shading: BoolProperty(
        name="Game Shading",
        description="Look as in the game, instead of being lit by Blender. "
        "Can be changed later in the 'OSRS Look' node group",
        default=False,
    )
    sun_strength: FloatProperty(name="Sun Strength", default=3.2, min=0)

    def execute(self, context):
        preferences = context.preferences.addons[__package__].preferences
        window = context.window_manager
        window.progress_begin(0, 1)
        try:
            with tempfile.TemporaryDirectory(prefix="embertide-") as directory:
                output = Path(directory) / "scene"
                exporter.run(
                    recording=Path(self.filepath),
                    cache=Path(bpy.path.abspath(preferences.cache_directory)),
                    output=output,
                    node=preferences.node_path,
                    area=self.area,
                )
                data = SceneData.load(output)
                window.progress_update(0.3)
                build_scenes(
                    context,
                    data,
                    game_shading=self.game_shading,
                    sun_strength=self.sun_strength,
                    progress=lambda done: window.progress_update(0.3 + 0.7 * done),
                )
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


def draw_menu_item(self, context):
    self.layout.operator(IMPORT_SCENE_OT_embertide.bl_idname, text="Embertide Recording (.e4d)")


CLASSES = (EmbertidePreferences, IMPORT_SCENE_OT_embertide)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.TOPBAR_MT_file_import.append(draw_menu_item)


def unregister():
    bpy.types.TOPBAR_MT_file_import.remove(draw_menu_item)
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
