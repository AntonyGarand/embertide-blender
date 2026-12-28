"""Materials for the game's vertex colours and textures."""

import bpy
import numpy as np

from .nodes import NodeBuilder
from .scene_data import LibraryData

LOOK_NAME = "OSRS Look"
SHADING_NODE = "Game Shading"

# Layers of a mesh.
ALBEDO = "Albedo"
SHADED = "Game Shading"
FADE_GROUP = "fade_group"
UV_MAP = "UVMap"

NO_TEXTURE = -1
# An object's custom property holds up to four numbers a shader can read.
FADES_PER_PROPERTY = 4
# The game counts how far a texture slides in 1/128 of its size.
TEXTURE_UNITS = 128


def fade_property(index: int) -> str:
    """The property of an object that says how much a group of its faces has faded."""
    return f"fade{index // FADES_PER_PROPERTY}"


class Materials:
    """Makes each material when it is first used."""

    def __init__(self, data: LibraryData, game_shading: bool | None = None):
        """Without `game_shading` it looks the same as what was imported before."""
        look = bpy.data.node_groups.get(LOOK_NAME) if game_shading is None else None
        self._look = look or _create_look(bool(game_shading))
        self._ticks_per_second = data.ticks_per_second
        self._textures = {texture["id"]: texture for texture in data.textures}
        self._images = {
            texture["id"]: new_image(
                f"OSRS texture {texture['id']}",
                (texture["size"], texture["size"]),
                data.array(texture["pixels"]),
            )
            for texture in data.textures
        }
        self._materials = {}

    def get(self, texture: int, see_through: bool, fade_count: int = 0):
        """`fade_count` is how many groups of faces the mesh has that fade by themselves."""
        if texture != NO_TEXTURE:
            see_through = see_through or self._textures[texture]["transparent"]
        key = (texture, see_through, fade_count)
        if key not in self._materials:
            self._materials[key] = self._create(*key)
        return self._materials[key]

    def _create(self, texture: int, see_through: bool, fade_count: int):
        name = "OSRS colors" if texture == NO_TEXTURE else f"OSRS texture {texture}"
        if fade_count:
            name += " fading"
        elif see_through:
            name += " see-through"
        material = bpy.data.materials.new(name)
        material.surface_render_method = "BLENDED" if see_through or fade_count else "DITHERED"

        material.node_tree.nodes.clear()
        nodes = NodeBuilder(material.node_tree)
        inputs = {}
        if texture != NO_TEXTURE:
            image = self._add_texture(nodes, texture)
            inputs |= {"Texture": image.outputs["Color"], "Alpha": image.outputs["Alpha"]}
        if fade_count:
            inputs["Fade"] = _add_fades(nodes, fade_count)
        look = nodes.add("ShaderNodeGroup", node_tree=self._look)
        for socket, value in inputs.items():
            nodes.set(look.inputs[socket], value)
        nodes.add("ShaderNodeOutputMaterial", {"Surface": look.outputs["Shader"]})
        return material

    def _add_texture(self, nodes: NodeBuilder, texture: int):
        speeds = self._textures[texture]["speed"]
        if not any(speeds):
            return nodes.add("ShaderNodeTexImage", image=self._images[texture])
        uv = nodes.add("ShaderNodeUVMap", uv_map=UV_MAP)
        slide = nodes.add("ShaderNodeMapping", {"Vector": uv.outputs["UV"]})
        for axis, speed in enumerate(speeds):
            if speed:
                driver = slide.inputs["Location"].driver_add("default_value", axis).driver
                # Of whichever scene it is shown in.
                for name, path in (("rate", "render.fps"), ("base", "render.fps_base")):
                    variable = driver.variables.new()
                    variable.name = name
                    variable.type = "CONTEXT_PROP"
                    variable.targets[0].data_path = path
                shift = speed * self._ticks_per_second / TEXTURE_UNITS
                driver.expression = f"(frame * {shift:.9g} * base / rate) % 1"
        vector = {"Vector": slide.outputs["Vector"]}
        return nodes.add("ShaderNodeTexImage", vector, image=self._images[texture])


def new_image(name: str, size: tuple[int, int], rgba: np.ndarray):
    """An image that is kept in the .blend file."""
    image = bpy.data.images.new(name, *size, alpha=True)
    image.pixels.foreach_set(rgba.astype("f4") / 255)
    image.update()
    image.pack()
    return image


def _create_look(game_shading: bool):
    """The group every material uses, so that one value changes how all of them look."""
    tree = bpy.data.node_groups.new(LOOK_NAME, "ShaderNodeTree")
    for name, kind, default in (
        ("Texture", "NodeSocketColor", (1, 1, 1, 1)),
        ("Alpha", "NodeSocketFloat", 1),
        ("Fade", "NodeSocketFloat", 0),
    ):
        socket = tree.interface.new_socket(name, in_out="INPUT", socket_type=kind)
        socket.default_value = default
    tree.interface.new_socket("Shader", in_out="OUTPUT", socket_type="NodeSocketShader")

    nodes = NodeBuilder(tree)
    inputs = nodes.add("NodeGroupInput").outputs
    albedo = nodes.add("ShaderNodeVertexColor", layer_name=ALBEDO)
    shaded = nodes.add("ShaderNodeVertexColor", layer_name=SHADED)
    lit = nodes.add(
        "ShaderNodeBsdfPrincipled",
        {
            "Base Color": nodes.multiply_colors(inputs["Texture"], albedo.outputs["Color"]),
            "Roughness": 0.9,
            "Specular IOR Level": 0.15,
        },
    )
    flat = nodes.add(
        "ShaderNodeEmission",
        {"Color": nodes.multiply_colors(inputs["Texture"], shaded.outputs["Color"])},
    )
    choice = nodes.add(
        "ShaderNodeValue",
        name=SHADING_NODE,
        label="Game shading: 0 is lit by Blender, 1 as in the game",
    )
    choice.outputs[0].default_value = float(game_shading)
    look = nodes.mix_shaders(choice.outputs[0], lit.outputs[0], flat.outputs[0])

    alpha = nodes.math("MULTIPLY", albedo.outputs["Alpha"], inputs["Alpha"])
    alpha = nodes.math("SUBTRACT", alpha, inputs["Fade"], use_clamp=True)
    clear = nodes.add("ShaderNodeBsdfTransparent").outputs[0]
    nodes.add("NodeGroupOutput", {"Shader": nodes.mix_shaders(alpha, clear, look)})
    return tree


def _add_fades(nodes: NodeBuilder, count: int):
    """How much a face has faded: what its object says for the group the face is in."""
    group = nodes.add("ShaderNodeAttribute", attribute_name=FADE_GROUP).outputs["Fac"]
    total = 0.0
    for first in range(0, count, FADES_PER_PROPERTY):
        amounts = nodes.add(
            "ShaderNodeAttribute", attribute_type="OBJECT", attribute_name=fade_property(first)
        ).outputs
        split = nodes.add("ShaderNodeSeparateColor", {0: amounts["Color"]})
        channels = [*split.outputs[:3], amounts["Alpha"]]
        for number, amount in enumerate(channels[: count - first], start=first + 1):
            # Group 0 is of faces that don't fade.
            is_in_group = nodes.math("COMPARE", group, number, 0.1)
            total = nodes.math("ADD", total, nodes.math("MULTIPLY", is_in_group, amount))
    return total
