"""Pictures put together from the sprites and letters of the game's interface."""

import bpy
import numpy as np

from .materials import new_image
from .meshes import new_mesh, set_corner_colors
from .nodes import NodeBuilder
from .scene_data import LibraryData

UV_MAP = "UVMap"
COLOR = "Color"
# Numbers per part of a picture.
PART_SIZE = 9
# In pixels, between what is in front and behind in a picture.
LAYER_GAP = 0.25


class Pictures:
    """Makes a mesh of each picture when it is first used, a unit a pixel."""

    def __init__(self, data: LibraryData):
        self._data = data
        self._pictures = {}
        self._material = _create_material(data) if data.pictures else None

    def get(self, index: int):
        if index not in self._pictures:
            self._pictures[index] = self._create(index)
        return self._pictures[index]

    def _create(self, index: int):
        """A rectangle for each part."""
        source, atlas = self._data.pictures[index], self._data.atlas
        parts = self._data.array(source["parts"], -1, PART_SIZE)
        left, top, right, bottom, u0, v0, u1, v1, layer = parts.T
        z = layer * LAYER_GAP
        vertices = _rectangles((left, right), (bottom, top), z)
        # Images start at the bottom.
        u, v = np.stack((u0, u1)) / atlas["width"], 1 - np.stack((v1, v0)) / atlas["height"]

        corner_count = len(parts) * 4
        mesh = new_mesh(f"Picture {index}", vertices, np.arange(corner_count, dtype="i4"), 4)
        uvs = _rectangles(u, v).astype("f4")
        mesh.uv_layers.new(name=UV_MAP).uv.foreach_set("vector", uvs.ravel())
        colors = self._data.array(source["colors"], -1, 4) / 255
        set_corner_colors(mesh, COLOR, np.repeat(colors, 4, axis=0))
        mesh.materials.append(self._material)
        mesh.update(calc_edges=True)
        return mesh


def _rectangles(x, y, *others) -> np.ndarray:
    """Corners of rectangles from their ends, counter-clockwise."""
    corners = ((0, 0), (1, 0), (1, 1), (0, 1))
    return np.stack([np.stack((x[i], y[j], *others), axis=1) for i, j in corners], axis=1)


def _create_material(data: LibraryData):
    """Shows the pixels as they are, whatever the light."""
    size = (data.atlas["width"], data.atlas["height"])
    image = new_image("OSRS overlays", size, data.array(data.atlas["pixels"]))
    image.alpha_mode = "CHANNEL_PACKED"

    material = bpy.data.materials.new("OSRS overlay")
    material.surface_render_method = "DITHERED"
    material.node_tree.nodes.clear()
    nodes = NodeBuilder(material.node_tree)
    texture = nodes.add("ShaderNodeTexImage", image=image, interpolation="Closest").outputs
    tint = nodes.add("ShaderNodeVertexColor", layer_name=COLOR).outputs
    color = nodes.multiply_colors(texture["Color"], tint["Color"])
    alpha = nodes.math("MULTIPLY", texture["Alpha"], tint["Alpha"])
    glow = nodes.add("ShaderNodeEmission", {"Color": color}).outputs[0]
    clear = nodes.add("ShaderNodeBsdfTransparent").outputs[0]
    surface = nodes.mix_shaders(alpha, clear, glow)
    nodes.add("ShaderNodeOutputMaterial", {"Surface": surface})
    return material
