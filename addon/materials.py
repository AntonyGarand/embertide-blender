"""Materials for the game's vertex colours and textures."""

import bpy
import numpy as np

from .scene_data import SceneData

LOOK_NAME = "OSRS Look"
SHADING_NODE = "Game Shading"
ALBEDO = "Albedo"
SHADED = "Game Shading"
FADE_GROUP = "fade_group"
UV_MAP = "UVMap"
# An object's custom property holds up to four numbers a shader can read.
FADES_PER_PROPERTY = 4
# The game counts how far a texture slides in 1/128 of its size.
TEXTURE_UNITS = 128


def fade_property(index: int) -> str:
    return f"fade{index // FADES_PER_PROPERTY}"


class Materials:
    def __init__(self, data: SceneData, game_shading: bool):
        self._look = _create_look(game_shading)
        self._images = {
            texture["id"]: (_create_image(data, texture), texture) for texture in data.textures
        }
        self._materials = {}

    def get(self, texture: int, see_through: bool, fade_count: int = 0):
        """`fade_count` is how many groups of faces the mesh has that fade by themselves."""
        if texture in self._images:
            see_through = see_through or self._images[texture][1]["transparent"]
        key = (texture, see_through, fade_count)
        if key not in self._materials:
            self._materials[key] = self._create(*key)
        return self._materials[key]

    def _create(self, texture: int, see_through: bool, fade_count: int):
        name = "OSRS colors" if texture == -1 else f"OSRS texture {texture}"
        if fade_count:
            name += " fading"
        elif see_through:
            name += " see-through"
        material = bpy.data.materials.new(name)
        material.surface_render_method = "BLENDED" if see_through or fade_count else "DITHERED"
        tree = material.node_tree
        tree.nodes.clear()
        output = tree.nodes.new("ShaderNodeOutputMaterial")
        look = tree.nodes.new("ShaderNodeGroup")
        look.node_tree = self._look
        tree.links.new(look.outputs["Shader"], output.inputs["Surface"])
        if texture in self._images:
            self._add_texture(tree, look, texture)
        if fade_count:
            _add_fades(tree, look, fade_count)
        return material

    def _add_texture(self, tree, look, texture: int) -> None:
        image, info = self._images[texture]
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = image
        tree.links.new(node.outputs["Color"], look.inputs["Texture"])
        tree.links.new(node.outputs["Alpha"], look.inputs["Alpha"])
        if not any(info["speed"]):
            return
        uv = tree.nodes.new("ShaderNodeUVMap")
        uv.uv_map = UV_MAP
        mapping = tree.nodes.new("ShaderNodeMapping")
        tree.links.new(uv.outputs["UV"], mapping.inputs["Vector"])
        tree.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
        for axis, speed in enumerate(info["speed"]):
            if speed:
                driver = mapping.inputs["Location"].driver_add("default_value", axis).driver
                driver.expression = f"(frame * {speed} / {TEXTURE_UNITS}) % 1"


def _create_image(data: SceneData, texture: dict):
    size = texture["size"]
    image = bpy.data.images.new(f"OSRS texture {texture['id']}", size, size, alpha=True)
    image.pixels.foreach_set(data.array(texture["pixels"]).astype("f4") / 255)
    image.update()
    image.pack()
    return image


def _create_look(game_shading: bool):
    """The group every material uses, so that one value changes how all of them look."""
    tree = bpy.data.node_groups.new(LOOK_NAME, "ShaderNodeTree")
    socket = tree.interface.new_socket
    socket("Texture", in_out="INPUT", socket_type="NodeSocketColor").default_value = (1, 1, 1, 1)
    socket("Alpha", in_out="INPUT", socket_type="NodeSocketFloat").default_value = 1
    socket("Fade", in_out="INPUT", socket_type="NodeSocketFloat").default_value = 0
    socket("Shader", in_out="OUTPUT", socket_type="NodeSocketShader")
    nodes, link = tree.nodes, tree.links.new
    inputs = nodes.new("NodeGroupInput")

    def tinted(layer):
        color = nodes.new("ShaderNodeVertexColor")
        color.layer_name = layer
        mix = nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        # Sockets by position: the ones for other types have the same names.
        mix.inputs[0].default_value = 1
        link(inputs.outputs["Texture"], mix.inputs[6])
        link(color.outputs["Color"], mix.inputs[7])
        return color, mix.outputs[2]

    albedo, albedo_color = tinted(ALBEDO)
    _, shaded_color = tinted(SHADED)

    surface = nodes.new("ShaderNodeBsdfPrincipled")
    surface.inputs["Roughness"].default_value = 0.9
    surface.inputs["Specular IOR Level"].default_value = 0.15
    link(albedo_color, surface.inputs["Base Color"])
    flat = nodes.new("ShaderNodeEmission")
    link(shaded_color, flat.inputs["Color"])

    choice = nodes.new("ShaderNodeValue")
    choice.name = SHADING_NODE
    choice.label = "Game shading: 0 is lit by Blender, 1 as in the game"
    choice.outputs[0].default_value = float(game_shading)
    look = nodes.new("ShaderNodeMixShader")
    link(choice.outputs[0], look.inputs[0])
    link(surface.outputs[0], look.inputs[1])
    link(flat.outputs[0], look.inputs[2])

    alpha = _math(tree, "MULTIPLY", albedo.outputs["Alpha"], inputs.outputs["Alpha"])
    alpha = _math(tree, "SUBTRACT", alpha, inputs.outputs["Fade"], clamp=True)
    clear = nodes.new("ShaderNodeBsdfTransparent")
    visible = nodes.new("ShaderNodeMixShader")
    link(alpha, visible.inputs[0])
    link(clear.outputs[0], visible.inputs[1])
    link(look.outputs[0], visible.inputs[2])
    link(visible.outputs[0], nodes.new("NodeGroupOutput").inputs["Shader"])
    return tree


def _add_fades(tree, look, count: int) -> None:
    """Fades each face by what its object says for the group the face is in."""
    nodes, link = tree.nodes, tree.links.new
    group = nodes.new("ShaderNodeAttribute")
    group.attribute_name = FADE_GROUP
    total = None
    for first in range(0, count, FADES_PER_PROPERTY):
        amounts = nodes.new("ShaderNodeAttribute")
        amounts.attribute_type = "OBJECT"
        amounts.attribute_name = fade_property(first)
        split = nodes.new("ShaderNodeSeparateColor")
        link(amounts.outputs["Color"], split.inputs[0])
        channels = [*split.outputs[:3], amounts.outputs["Alpha"]]
        for offset, amount in enumerate(channels[: count - first]):
            # Group 0 is of faces that don't fade.
            is_in_group = _math(tree, "COMPARE", group.outputs["Fac"], first + offset + 1)
            faded = _math(tree, "MULTIPLY", is_in_group, amount)
            total = faded if total is None else _math(tree, "ADD", total, faded)
    link(total, look.inputs["Fade"])


def _math(tree, operation: str, first, second, clamp: bool = False):
    node = tree.nodes.new("ShaderNodeMath")
    node.operation = operation
    node.use_clamp = clamp
    if operation == "COMPARE":
        node.inputs[2].default_value = 0.1
    for socket, value in zip(node.inputs, (first, second)):
        if isinstance(value, (int, float)):
            socket.default_value = value
        else:
            tree.links.new(value, socket)
    return node.outputs[0]


class Meshes:
    """Makes each mesh when it is first used."""

    def __init__(self, data: SceneData, materials: Materials):
        self._data = data
        self._materials = materials
        self._fades = {rig["mesh"]: rig["fades"] for rig in data.rigs}
        self._meshes = {}

    def get(self, index: int):
        if index not in self._meshes:
            self._meshes[index] = self._create(index)
        return self._meshes[index]

    def _create(self, index: int):
        array = self._data.array
        source = self._data.meshes[index]
        vertices, corners = array(source["vertices"]), array(source["faces"])
        face_count = len(corners) // 3

        mesh = bpy.data.meshes.new(source["name"])
        mesh.vertices.add(len(vertices) // 3)
        mesh.vertices.foreach_set("co", vertices)
        mesh.loops.add(len(corners))
        mesh.loops.foreach_set("vertex_index", corners)
        mesh.polygons.add(face_count)
        mesh.polygons.foreach_set("loop_start", np.arange(face_count, dtype="i4") * 3)
        mesh.polygons.foreach_set("use_smooth", np.ones(face_count, bool))
        for name, colors in ((ALBEDO, source["albedo"]), (SHADED, source["shaded"])):
            attribute = mesh.color_attributes.new(name, "BYTE_COLOR", "CORNER")
            attribute.data.foreach_set("color_srgb", array(colors).astype("f4") / 255)
        if source["uvs"]:
            uvs = mesh.uv_layers.new(name=UV_MAP)
            uvs.uv.foreach_set("vector", array(source["uvs"]))

        fades = self._fades.get(index, [])
        fade_groups = np.zeros(face_count, "f4")
        for number, fade in enumerate(fades, start=1):
            fade_groups[array(fade["faces"])] = number
        if fades:
            attribute = mesh.attributes.new(FADE_GROUP, "FLOAT", "FACE")
            attribute.data.foreach_set("value", fade_groups)

        see_through = array(source["albedo"], -1, 4)[::3, 3] < 255
        kinds = np.stack([array(source["textures"]), see_through, fade_groups > 0], axis=1)
        distinct, slots = np.unique(kinds.astype("i4"), axis=0, return_inverse=True)
        for texture, is_see_through, is_fading in distinct.tolist():
            fade_count = len(fades) if is_fading else 0
            mesh.materials.append(self._materials.get(texture, bool(is_see_through), fade_count))
        mesh.polygons.foreach_set("material_index", slots.ravel().astype("i4"))
        mesh.update(calc_edges=True)
        return mesh
