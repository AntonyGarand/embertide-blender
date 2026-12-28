"""Hitsplats, health bars and other flat pictures that the game draws over the scene."""

import bpy
import numpy as np

from .materials import new_image
from .meshes import new_mesh, set_corner_colors
from .nodes import NodeBuilder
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
        self._look = _create_look() if data.pictures else None
        self._material = _create_material(data) if data.pictures else None

    def add(self, overlay: dict, view_height: int, reach: float = 0):
        """An object that isn't in a scene yet."""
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
        left, top, right, bottom, u0, v0, u1, v1, layer = parts.T
        z = layer * LAYER_GAP
        vertices = _rectangles((left, right), (bottom, top), z)
        # Images start at the bottom.
        u, v = np.stack((u0, u1)) / atlas["width"], 1 - np.stack((v1, v0)) / atlas["height"]

        corner_count = len(parts) * 4
        mesh = new_mesh(f"Picture {index}", vertices, np.arange(corner_count, dtype="i4"), 4)
        uvs = _rectangles(u, v).astype("f4")
        mesh.uv_layers.new(name=UV_MAP).uv.foreach_set("vector", uvs.ravel())
        colors = np.ones((len(parts), 4), "f4")
        colors[:, :3] = self._data.array(source["colors"], -1, 3) / 255
        set_corner_colors(mesh, COLOR, np.repeat(colors, 4, axis=0))
        mesh.materials.append(self._material)
        mesh.update(calc_edges=True)
        return mesh


def _rectangles(x, y, *others) -> np.ndarray:
    """Corners of rectangles from their ends, counter-clockwise."""
    corners = ((0, 0), (1, 0), (1, 1), (0, 1))
    return np.stack([np.stack((x[i], y[j], *others), axis=1) for i, j in corners], axis=1)


def _set_input(modifier, identifier: str, value) -> None:
    if hasattr(modifier, "properties"):
        getattr(modifier.properties.inputs, identifier).value = value
    else:
        # Before Blender 5.2.
        modifier[identifier] = value


def _create_material(data: SceneData):
    """Shows the pixels as they are, whatever the light."""
    size = (data.atlas["width"], data.atlas["height"])
    image = new_image("OSRS overlays", size, data.array(data.atlas["pixels"]))
    image.alpha_mode = "CHANNEL_PACKED"

    material = bpy.data.materials.new("OSRS overlay")
    material.surface_render_method = "DITHERED"
    material.node_tree.nodes.clear()
    nodes = NodeBuilder(material.node_tree)
    texture = nodes.add("ShaderNodeTexImage", image=image, interpolation="Closest").outputs
    tint = nodes.add("ShaderNodeVertexColor", layer_name=COLOR).outputs["Color"]
    color = nodes.multiply_colors(texture["Color"], tint)
    glow = nodes.add("ShaderNodeEmission", {"Color": color}).outputs[0]
    clear = nodes.add("ShaderNodeBsdfTransparent").outputs[0]
    surface = nodes.mix_shaders(texture["Alpha"], clear, glow)
    nodes.add("ShaderNodeOutputMaterial", {"Surface": surface})
    return material


def _create_look():
    """
    The group every overlay uses. It works in the space of the object, where the origin is
    the place that the overlay is for.
    """
    tree = bpy.data.node_groups.new(LOOK_NAME, "GeometryNodeTree")
    tree.is_modifier = True
    for name, kind, description in (
        ("Geometry", "Geometry", ""),
        ("Offset", "Vector", "Pixels to the right and up"),
        ("Reach", "Float", "How far to bring it to the camera, so that nothing hides it"),
        ("View Height", "Float", "Height of the game's view, in pixels"),
        ("On Screen", "Bool", "Stay at the top of the screen"),
    ):
        socket_type = f"NodeSocket{kind}"
        tree.interface.new_socket(
            name, description=description, in_out="INPUT", socket_type=socket_type
        )
    tree.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")

    nodes = NodeBuilder(tree)
    inputs = nodes.add("NodeGroupInput").outputs
    active = nodes.add("GeometryNodeInputActiveCamera").outputs[0]
    camera = nodes.add("GeometryNodeObjectInfo", {"Object": active}, transform_space="RELATIVE")
    location, rotation = camera.outputs["Location"], camera.outputs["Rotation"]

    def vector_math(operation, *values):
        node = nodes.add("ShaderNodeVectorMath", dict(enumerate(values)), operation=operation)
        return node.outputs["Value" if operation in ("LENGTH", "DOT_PRODUCT") else "Vector"]

    def scaled(vector, factor):
        node = nodes.add("ShaderNodeVectorMath", {0: vector, "Scale": factor}, operation="SCALE")
        return node.outputs["Vector"]

    def as_camera(vector):
        """From the camera's right, up and back."""
        return nodes.add(
            "FunctionNodeRotateVector", {"Vector": vector, "Rotation": rotation}
        ).outputs[0]

    # Half the height of what the camera sees, at a distance of 1.
    lens = nodes.add("GeometryNodeCameraInfo", {0: active})
    projection = nodes.add("FunctionNodeSeparateMatrix", {0: lens.outputs["Projection Matrix"]})
    half_view = nodes.math("DIVIDE", 1.0, projection.outputs["Column 2 Row 2"])

    # Along the line of sight, so that it stays where it is on the screen.
    distance = vector_math("LENGTH", location)
    part = nodes.math("MINIMUM", nodes.math("DIVIDE", inputs["Reach"], distance), 0.8)
    top = nodes.add(
        "ShaderNodeCombineXYZ",
        {"Y": nodes.math("MULTIPLY", half_view, SCREEN_DISTANCE), "Z": -SCREEN_DISTANCE},
    )
    place = nodes.add(
        "GeometryNodeSwitch",
        {
            "Switch": inputs["On Screen"],
            "False": scaled(location, part),
            "True": vector_math("ADD", location, as_camera(top.outputs[0])),
        },
        input_type="VECTOR",
    ).outputs[0]

    depth = vector_math(
        "DOT_PRODUCT", vector_math("SUBTRACT", location, place), as_camera((0, 0, 1))
    )
    size = nodes.add(
        "ShaderNodeValue", name=SIZE_NODE, label="Overlay size: 1 is as in the game"
    ).outputs[0]
    size.default_value = 1
    view = nodes.math("MULTIPLY", nodes.math("MULTIPLY", depth, half_view), 2)
    pixel = nodes.math("DIVIDE", nodes.math("MULTIPLY", view, size), inputs["View Height"])

    shift = as_camera(scaled(inputs["Offset"], pixel))
    moved = nodes.add(
        "GeometryNodeTransform",
        {
            "Geometry": inputs["Geometry"],
            "Translation": vector_math("ADD", place, shift),
            "Rotation": rotation,
            "Scale": nodes.add("ShaderNodeCombineXYZ", dict.fromkeys("XYZ", pixel)).outputs[0],
        },
    )
    nodes.add("NodeGroupOutput", {"Geometry": moved.outputs[0]})
    return tree
