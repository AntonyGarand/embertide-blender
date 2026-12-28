"""Meshes with the game's vertex colours and textures."""

import bpy
import numpy as np

from .materials import ALBEDO, FADE_GROUP, SHADED, UV_MAP, Materials
from .scene_data import LibraryData

# Of the faces of a map, or an object: which of the map's objects it is of, or -1.
LOC = "osrs_loc"


class Meshes:
    """Makes each mesh when it is first used."""

    def __init__(self, data: LibraryData, materials: Materials):
        self._data = data
        self._materials = materials
        self._fades = {rig["mesh"]: rig["fades"] for rig in data.rigs}
        self._meshes = {}

    def get(self, index: int):
        if index not in self._meshes:
            self._meshes[index] = self._create(self._data.meshes[index], self._fades.get(index, []))
        return self._meshes[index]

    def _create(self, source: dict, fades: list[dict]):
        array = self._data.array
        mesh = new_mesh(source["name"], array(source["vertices"]), array(source["faces"]), 3)
        mesh.polygons.foreach_set("use_smooth", np.ones(len(mesh.polygons), bool))
        for name, colors in ((ALBEDO, source["albedo"]), (SHADED, source["shaded"])):
            set_corner_colors(mesh, name, array(colors).astype("f4") / 255)
        if source["uvs"]:
            mesh.uv_layers.new(name=UV_MAP).uv.foreach_set("vector", array(source["uvs"]))

        if source["locs"]:
            mesh.attributes.new(LOC, "INT", "FACE").data.foreach_set("value", array(source["locs"]))

        fade_groups = np.zeros(len(mesh.polygons), "f4")
        for number, fade in enumerate(fades, start=1):
            fade_groups[array(fade["faces"])] = number
        if fades:
            attribute = mesh.attributes.new(FADE_GROUP, "FLOAT", "FACE")
            attribute.data.foreach_set("value", fade_groups)

        self._set_materials(mesh, source, fade_groups > 0, len(fades))
        mesh.update(calc_edges=True)
        return mesh

    def _set_materials(self, mesh, source: dict, is_fading: np.ndarray, fade_count: int) -> None:
        """A material for every combination of a texture and how it is see-through."""
        array = self._data.array
        is_see_through = array(source["albedo"], -1, 4)[::3, 3] < 255
        kinds = np.stack([array(source["textures"]), is_see_through, is_fading], axis=1)
        distinct, slots = np.unique(kinds.astype("i4"), axis=0, return_inverse=True)
        for texture, see_through, fading in distinct.tolist():
            material = self._materials.get(texture, bool(see_through), fade_count if fading else 0)
            mesh.materials.append(material)
        mesh.polygons.foreach_set("material_index", slots.ravel().astype("i4"))


def new_mesh(name: str, vertices: np.ndarray, corners: np.ndarray, corners_per_face: int):
    """A mesh of triangles or rectangles; it still needs an update."""
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(vertices.size // 3)
    mesh.vertices.foreach_set("co", vertices.ravel())
    mesh.loops.add(len(corners))
    mesh.loops.foreach_set("vertex_index", corners)
    face_count = len(corners) // corners_per_face
    mesh.polygons.add(face_count)
    starts = np.arange(face_count, dtype="i4") * corners_per_face
    mesh.polygons.foreach_set("loop_start", starts)
    return mesh


def set_corner_colors(mesh, name: str, rgba: np.ndarray) -> None:
    attribute = mesh.color_attributes.new(name, "BYTE_COLOR", "CORNER")
    attribute.data.foreach_set("color_srgb", rgba.ravel())
