"""Where the add-on finds what it needs."""

import tempfile
from pathlib import Path

import bpy
from bpy.props import StringProperty

from . import exporter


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

    @property
    def cache_path(self) -> Path:
        return Path(bpy.path.abspath(self.cache_directory))

    @property
    def has_cache(self) -> bool:
        return (self.cache_path / "main_file_cache.dat2").is_file()

    @property
    def data_path(self) -> Path:
        """For what the add-on keeps."""
        try:
            return Path(bpy.utils.extension_path_user(__package__, create=True))
        except ValueError:
            # It isn't installed as an extension.
            directory = Path(tempfile.gettempdir()) / "osrs-blender-toolkit"
            directory.mkdir(exist_ok=True)
            return directory


def get_preferences(context) -> EmbertidePreferences:
    return context.preferences.addons[__package__].preferences
