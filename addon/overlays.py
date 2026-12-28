"""Hitsplats, health bars and other flat pictures that the game draws over the scene."""

import bpy
import numpy as np

from .scene_data import SceneData

LOOK_NAME = "OSRS Overlay"
SIZE_NODE = "Overlay Size"
UV_MAP = "UVMap"
COLOR = "Color"
# Numbers per part of a picture.
PART_SIZE = 9
# In pixels, between what is in front and behind in a picture.
LAYER_GAP = 0.25
# How close to the camera pictures on the screen are.
SCREEN_DISTANCE = 1.0


class Overlays:
    """
    Makes objects that turn to the active camera, whichever that is, and stay as big on
    the screen as in the game. A group of geometry nodes does that.
    """

    def __init__(self, data: SceneData):
        self._data = data
        self._pictures = {}
        self._look = None
        self._material = None

    def add(self, overlay: dict, view_height: int, reach: float = 0):
        """An object that isn't in a scene yet."""
        if self._look is None:
            self._look = _create_look()
            self._material = _create_material(self._data)
        thing = bpy.data.objects.new(overlay["name"], self._picture(overlay["picture"]))
        thing.location = (0, 0, overlay["above"])
        for ray in ("diffuse", "glossy", "transmission", "volume_scatter", "shadow"):
            setattr(thing, f"visible_{ray}", False)
        modifier = thing.modifiers.new("Overlay", "NODES")
        modifier.node_group = self._look
        values = {
            "Offset": (*overlay["offset"], 0),
            "Reach": reach,
            "View Height": view_height,
            "On Screen": overlay["at"] == "screen",
        }
        for item in self._look.interface.items_tree:
            if item.name in values:
                _set_input(modifier, item.identifier, values[item.name])
        return thing

    def _picture(self, index: int):
        if index not in self._pictures:
            self._pictures[index] = self._create_picture(index)
        return self._pictures[index]

    def _create_picture(self, index: int):
        """A rectangle for each part, a unit a pixel."""
        source, atlas = self._data.pictures[index], self._data.atlas
        parts = self._data.array(source["parts"], -1, PART_SIZE)
        colors = self._data.array(source["colors"], -1, 3).astype("f4") / 255
        count = len(parts)
        left, top, right, bottom, u0, v0, u1, v1, layer = parts.T
        z = layer * LAYER_GAP
        corners = [(left, bottom, z), (right, bottom, z), (right, top, z), (left, top, z)]
        vertices = np.stack([np.stack(corner, axis=1) for corner in corners], axis=1)
        uvs = np.stack(
            [np.stack(uv, axis=1) for uv in ((u0, v1), (u1, v1), (u1, v0), (u0, v0))], axis=1
        )
        uvs = uvs / (atlas["width"], atlas["height"])
        uvs[..., 1] = 1 - uvs[..., 1]

        mesh = bpy.data.meshes.new(f"Picture {index}")
        mesh.vertices.add(count * 4)
        mesh.vertices.foreach_set("co", vertices.astype("f4").ravel())
        mesh.loops.add(count * 4)
        mesh.loops.foreach_set("vertex_index", np.arange(count * 4, dtype="i4"))
        mesh.polygons.add(count)
        mesh.polygons.foreach_set("loop_start", np.arange(count, dtype="i4") * 4)
        mesh.uv_layers.new(name=UV_MAP).uv.foreach_set("vector", uvs.astype("f4").ravel())
        rgba = np.ones((count, 4, 4), "f4")
        rgba[..., :3] = colors[:, None]
        attribute = mesh.color_attributes.new(COLOR, "BYTE_COLOR", "CORNER")
        attribute.data.foreach_set("color_srgb", rgba.ravel())
        mesh.materials.append(self._material)
        mesh.update(calc_edges=True)
        return mesh


def _set_input(modifier, identifier: str, value) -> None:
    if hasattr(modifier, "properties"):
        getattr(modifier.properties.inputs, identifier).value = value
    else:
        # Before Blender 5.2.
        modifier[identifier] = value


def _create_material(data: SceneData):
    """Shows the pixels as they are, whatever the light."""
    atlas = data.atlas
    size = (atlas["width"], atlas["height"])
    image = bpy.data.images.new("OSRS overlays", *size, alpha=True)
    image.alpha_mode = "CHANNEL_PACKED"
    image.pixels.foreach_set(data.array(atlas["pixels"]).astype("f4") / 255)
    image.update()
    image.pack()

    material = bpy.data.materials.new("OSRS overlay")
    material.surface_render_method = "DITHERED"
    nodes, link = material.node_tree.nodes, material.node_tree.links.new
    nodes.clear()
    texture = nodes.new("ShaderNodeTexImage")
    texture.image = image
    texture.interpolation = "Closest"
    color = nodes.new("ShaderNodeVertexColor")
    color.layer_name = COLOR
    tint = nodes.new("ShaderNodeMix")
    tint.data_type = "RGBA"
    tint.blend_type = "MULTIPLY"
    # Sockets by position: the ones for other types have the same names.
    tint.inputs[0].default_value = 1
    link(texture.outputs["Color"], tint.inputs[6])
    link(color.outputs["Color"], tint.inputs[7])
    glow = nodes.new("ShaderNodeEmission")
    link(tint.outputs[2], glow.inputs["Color"])
    visible = nodes.new("ShaderNodeMixShader")
    link(texture.outputs["Alpha"], visible.inputs[0])
    link(nodes.new("ShaderNodeBsdfTransparent").outputs[0], visible.inputs[1])
    link(glow.outputs[0], visible.inputs[2])
    link(visible.outputs[0], nodes.new("ShaderNodeOutputMaterial").inputs["Surface"])
    return material


def _create_look():
    """
    The group every overlay uses. It works in the space of the object, where the origin is
    the place that the overlay is for.
    """
    tree = bpy.data.node_groups.new(LOOK_NAME, "GeometryNodeTree")
    tree.is_modifier = True
    socket = tree.interface.new_socket
    socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    socket("Offset", in_out="INPUT", socket_type="NodeSocketVector").description = (
        "Pixels to the right and up"
    )
    socket("Reach", in_out="INPUT", socket_type="NodeSocketFloat").description = (
        "How far to bring it to the camera, so that what it is over doesn't hide it"
    )
    socket("View Height", in_out="INPUT", socket_type="NodeSocketFloat").description = (
        "Height of the game's view, in pixels"
    )
    socket("On Screen", in_out="INPUT", socket_type="NodeSocketBool").description = (
        "Stay at the top of the screen"
    )
    socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    nodes, link = tree.nodes, tree.links.new
    inputs = nodes.new("NodeGroupInput").outputs

    def value(content, socket):
        if isinstance(content, bpy.types.NodeSocket):
            link(content, socket)
        else:
            socket.default_value = content

    def math(operation, *values):
        node = nodes.new("ShaderNodeMath")
        node.operation = operation
        for content, socket in zip(values, node.inputs):
            value(content, socket)
        return node.outputs[0]

    def vector(operation, first, second=None, scale=None):
        node = nodes.new("ShaderNodeVectorMath")
        node.operation = operation
        value(first, node.inputs[0])
        if second is not None:
            value(second, node.inputs[1])
        if scale is not None:
            value(scale, node.inputs["Scale"])
        return node.outputs["Value" if operation in ("LENGTH", "DOT_PRODUCT") else "Vector"]

    def switch(kind, condition, off, on):
        node = nodes.new("GeometryNodeSwitch")
        node.input_type = kind
        link(condition, node.inputs[0])
        value(off, node.inputs[1])
        value(on, node.inputs[2])
        return node.outputs[0]

    active = nodes.new("GeometryNodeInputActiveCamera").outputs[0]
    camera = nodes.new("GeometryNodeObjectInfo")
    camera.transform_space = "RELATIVE"
    link(active, camera.inputs["Object"])
    location, rotation = camera.outputs["Location"], camera.outputs["Rotation"]

    def turned(content):
        node = nodes.new("FunctionNodeRotateVector")
        value(content, node.inputs["Vector"])
        link(rotation, node.inputs["Rotation"])
        return node.outputs[0]

    lens = nodes.new("GeometryNodeCameraInfo")
    link(active, lens.inputs[0])
    projection = nodes.new("FunctionNodeSeparateMatrix")
    link(lens.outputs["Projection Matrix"], projection.inputs[0])
    zoom = projection.outputs["Column 2 Row 2"]
    half_view = math("DIVIDE", 1.0, zoom)

    # Along the line of sight, so that it stays where it is on the screen.
    distance = vector("LENGTH", location)
    nearer = math("MINIMUM", math("DIVIDE", inputs["Reach"], distance), 0.8)
    over_actor = vector("SCALE", location, scale=nearer)
    top = nodes.new("ShaderNodeCombineXYZ")
    link(math("MULTIPLY", half_view, SCREEN_DISTANCE), top.inputs["Y"])
    top.inputs["Z"].default_value = -SCREEN_DISTANCE
    on_screen = vector("ADD", location, turned(top.outputs[0]))
    place = switch("VECTOR", inputs["On Screen"], over_actor, on_screen)

    backward = turned((0, 0, 1))
    depth = vector("DOT_PRODUCT", vector("SUBTRACT", location, place), backward)
    size = nodes.new("ShaderNodeValue")
    size.name = SIZE_NODE
    size.label = "Overlay size: 1 is as in the game"
    size.outputs[0].default_value = 1
    pixel = math("DIVIDE", math("MULTIPLY", depth, half_view), inputs["View Height"])
    pixel = math("MULTIPLY", math("MULTIPLY", pixel, 2), size.outputs[0])

    shift = turned(vector("SCALE", inputs["Offset"], scale=pixel))
    move = nodes.new("GeometryNodeTransform")
    link(inputs["Geometry"], move.inputs["Geometry"])
    link(vector("ADD", place, shift), move.inputs["Translation"])
    link(rotation, move.inputs["Rotation"])
    scale = nodes.new("ShaderNodeCombineXYZ")
    for axis in scale.inputs:
        link(pixel, axis)
    link(scale.outputs[0], move.inputs["Scale"])
    link(move.outputs[0], nodes.new("NodeGroupOutput").inputs[0])
    return tree
