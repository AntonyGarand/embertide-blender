"""Shows the colours of a model, and changes them."""

import bpy
import numpy as np
from bpy.props import CollectionProperty, FloatVectorProperty

from .animation_list import find_skeleton
from .materials import ALBEDO, SHADED
from .stage.bake import BAKED

CATEGORY = "RuneScape"
# Of a face: which of the colours in the list it has. They can become the same.
COLOR_OF_FACE = "osrs_color"
# Of a corner: how the game shows it with its own colour.
SHADED_BEFORE = "osrs_shaded"
# The game's models have a few; what has more is a part of the map.
MAX_COLORS = 40


def _color_changed(color, context) -> None:
    mesh = color.id_data
    index = next(i for i, other in enumerate(mesh.osrs_colors) if other == color)
    paint(mesh, index)


class ModelColor(bpy.types.PropertyGroup):
    color: FloatVectorProperty(
        name="Color", subtype="COLOR_GAMMA", min=0, max=1, update=_color_changed
    )
    original: FloatVectorProperty(subtype="COLOR_GAMMA")


def list_colors(mesh: bpy.types.Mesh) -> None:
    """Notes which faces have each of its colours, with what is seen most first."""
    starts = np.empty(len(mesh.polygons), "i4")
    mesh.polygons.foreach_get("loop_start", starts)
    colors, owners, counts = np.unique(
        _read(mesh, ALBEDO)[starts, :3], axis=0, return_inverse=True, return_counts=True
    )
    order = np.argsort(-counts)[:MAX_COLORS]
    places = np.full(len(colors), -1, "i4")
    places[order] = np.arange(len(order))
    faces = mesh.attributes.get(COLOR_OF_FACE) or mesh.attributes.new(COLOR_OF_FACE, "INT", "FACE")
    faces.data.foreach_set("value", places[owners.ravel()])
    if SHADED_BEFORE not in mesh.color_attributes:
        mesh.color_attributes.new(SHADED_BEFORE, "BYTE_COLOR", "CORNER")
    _write(mesh, SHADED_BEFORE, _read(mesh, SHADED))

    mesh.osrs_colors.clear()
    for color in colors[order]:
        item = mesh.osrs_colors.add()
        item.original = item.color = color


def paint(mesh: bpy.types.Mesh, index: int) -> None:
    """Shows one of the listed colours as it is now, as light as the game would."""
    item = mesh.osrs_colors[index]
    color, original = np.array(item.color), np.array(item.original)
    faces = np.empty(len(mesh.polygons), "i4")
    mesh.attributes[COLOR_OF_FACE].data.foreach_get("value", faces)
    sizes = np.empty(len(mesh.polygons), "i4")
    mesh.polygons.foreach_get("loop_total", sizes)
    corners = np.repeat(faces == index, sizes)

    shaded = _read(mesh, SHADED_BEFORE)[corners, :3]
    if not np.allclose(color, original, atol=1e-4):
        light = shaded.sum(axis=1) / max(original.sum(), 1e-3)
        shaded = np.clip(np.outer(light, color), 0, 1)
    for name, values in ((ALBEDO, color), (SHADED, shaded)):
        content = _read(mesh, name)
        content[corners, :3] = values
        _write(mesh, name, content)
    mesh.update()


def _read(mesh, name: str) -> np.ndarray:
    """RGBA of every corner, as sRGB."""
    content = np.empty(len(mesh.loops) * 4, "f4")
    mesh.color_attributes[name].data.foreach_get("color_srgb", content)
    return content.reshape(-1, 4)


def _write(mesh, name: str, content: np.ndarray) -> None:
    mesh.color_attributes[name].data.foreach_set("color_srgb", content.ravel())


def find_model(context) -> bpy.types.Mesh | None:
    """That of the active object, or that its skeleton moves."""
    thing = context.object
    skeleton = find_skeleton(thing)
    candidates = [thing, *(skeleton.children_recursive if skeleton else ())]
    for candidate in candidates:
        if candidate and candidate.type == "MESH" and _has_colors(candidate.data):
            return candidate.data
    return None


def _has_colors(mesh) -> bool:
    """A character is made anew all the time, and has colours of its own in its panel."""
    return ALBEDO in mesh.color_attributes and BAKED not in mesh


class RUNESCAPE_OT_list_colors(bpy.types.Operator):
    """List the colors of this model, to change them"""

    bl_idname = "runescape.list_colors"
    bl_label = "Show Colors"
    bl_options = {"REGISTER", "UNDO"}

    @classmethod
    def poll(cls, context):
        return context.mode == "OBJECT" and find_model(context) is not None

    def execute(self, context):
        list_colors(find_model(context))
        return {"FINISHED"}


class RUNESCAPE_OT_reset_colors(bpy.types.Operator):
    """Go back to the colors that this model has in the game"""

    bl_idname = "runescape.reset_colors"
    bl_label = "Reset Colors"
    bl_options = {"REGISTER", "UNDO"}

    @classmethod
    def poll(cls, context):
        return context.mode == "OBJECT" and find_model(context) is not None

    def execute(self, context):
        for color in find_model(context).osrs_colors:
            color.color = color.original
        return {"FINISHED"}


class RUNESCAPE_PT_colors(bpy.types.Panel):
    bl_label = "Colors"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = CATEGORY

    @classmethod
    def poll(cls, context):
        return find_model(context) is not None

    def draw(self, context):
        layout = self.layout
        # The attributes can't be reached in the other modes.
        layout.enabled = context.mode == "OBJECT"
        colors = find_model(context).osrs_colors
        if not colors:
            layout.operator(RUNESCAPE_OT_list_colors.bl_idname, icon="COLOR")
            return
        grid = layout.grid_flow(columns=4, even_columns=True, align=True)
        for color in colors:
            grid.prop(color, "color", text="")
        layout.operator(RUNESCAPE_OT_reset_colors.bl_idname, icon="LOOP_BACK")


CLASSES = (
    ModelColor,
    RUNESCAPE_OT_list_colors,
    RUNESCAPE_OT_reset_colors,
    RUNESCAPE_PT_colors,
)


def register():
    for cls in CLASSES:
        bpy.utils.register_class(cls)
    bpy.types.Mesh.osrs_colors = CollectionProperty(type=ModelColor)


def unregister():
    del bpy.types.Mesh.osrs_colors
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
