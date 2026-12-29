"""Makes a scene of a part of the world."""

import secrets
import tempfile
from pathlib import Path

import bpy
from mathutils import Matrix

from .. import exporter
from ..build_scene import build_scenes
from ..preferences import get_preferences
from ..scene_data import SceneData
from ..view import hide_helpers
from .stage_map import Tile, map_of, store_map

FIRST_FRAMES = 250
FLOOR_NAME = "Floor"
FLOOR_COLOR = (0.09, 0.14, 0.04, 1)
VIEW_DISTANCE = 45


def make_map(context, title: str, x: int, y: int, size: int, is_flat: bool) -> bpy.types.Scene:
    """With a tile in the middle; shows it at once. Raises an ExportError if it can't."""
    preferences = get_preferences(context)
    with tempfile.TemporaryDirectory(prefix="osrs-blender-") as directory:
        output = Path(directory) / "place"
        exporter.export_place(
            title, x, y, size, is_flat, preferences.cache_path, output, preferences.node_path
        )
        data = SceneData.load(output)
        [scene] = build_scenes(context, data)
    hide_helpers(scene, scene.objects)
    scene.frame_end = FIRST_FRAMES
    stage = scene.osrs_stage
    stage.token = secrets.token_hex(8)
    stage.is_flat = is_flat
    store_map(scene, data, data.areas[0]["map"])
    if is_flat:
        _add_floor(scene, size)
    _show(context, scene, size)
    return scene


def _add_floor(scene, size: int) -> None:
    mesh = bpy.data.meshes.new(FLOOR_NAME)
    corners = [(0, 0, 0), (size, 0, 0), (size, size, 0), (0, size, 0)]
    mesh.from_pydata(corners, [], [(0, 1, 2, 3)])
    material = bpy.data.materials.new(FLOOR_NAME)
    material.diffuse_color = FLOOR_COLOR
    shader = material.node_tree.nodes["Principled BSDF"].inputs
    shader["Base Color"].default_value = FLOOR_COLOR
    shader["Roughness"].default_value = 1
    mesh.materials.append(material)
    scene.collection.objects.link(bpy.data.objects.new(FLOOR_NAME, mesh))


def _show(context, scene, size: int) -> None:
    """Points the 3D views and the cursor at its middle."""
    stage = scene.osrs_stage
    middle = map_of(scene).location(Tile(stage.x + size // 2, stage.y + size // 2))
    scene.cursor.matrix = Matrix.Translation(middle)
    for area in context.window.screen.areas:
        if area.type == "VIEW_3D":
            space = area.spaces.active
            space.clip_end = max(space.clip_end, 1000)
            space.region_3d.view_location = middle
            space.region_3d.view_distance = min(size, VIEW_DISTANCE)
