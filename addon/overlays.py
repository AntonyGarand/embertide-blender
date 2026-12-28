"""Hitsplats, health bars and other flat pictures that the game draws over the scene."""

import bpy

from .nodes import NodeBuilder
from .pictures import Pictures
from .scene_data import SceneData

LOOK_NAME = "OSRS Overlay"
SIZE_NODE = "Overlay Size"
# How close to the camera pictures on the screen are.
SCREEN_DISTANCE = 1.0
# Where an overlay is, and what the group calls that.
BOTTOM = "bottom"
AT_BOTTOM = "At Bottom"


class Overlays:
    """
    Makes objects that turn to the active camera, whichever that is, and stay as big on
    the screen as in the game. A group of geometry nodes does that.
    """

    def __init__(self, data: SceneData):
        self._pictures = Pictures(data)
        self._look = data.pictures and _get_look()

    def add(self, overlay: dict, view_height: int, reach: float = 0):
        """An object that isn't in a scene yet."""
        thing = bpy.data.objects.new(overlay["name"], self._pictures.get(overlay["picture"]))
        thing.location = (0, 0, overlay["above"])
        for ray in ("diffuse", "glossy", "transmission", "volume_scatter", "shadow"):
            setattr(thing, f"visible_{ray}", False)
        modifier = thing.modifiers.new("Overlay", "NODES")
        modifier.node_group = self._look
        values = {
            "Offset": (*overlay["offset"], 0),
            "Reach": reach,
            "View Height": view_height,
            "On Screen": overlay["at"] in ("screen", BOTTOM),
            AT_BOTTOM: overlay["at"] == BOTTOM,
        }
        for item in self._look.interface.items_tree:
            if item.name in values:
                _set_input(modifier, item.identifier, values[item.name])
        return thing


def _set_input(modifier, identifier: str, value) -> None:
    if hasattr(modifier, "properties"):
        getattr(modifier.properties.inputs, identifier).value = value
    else:
        # Before Blender 5.2.
        modifier[identifier] = value


def _get_look():
    """The one that is there, unless it is from before it had all of this."""
    look = bpy.data.node_groups.get(LOOK_NAME)
    if look and AT_BOTTOM not in look.interface.items_tree:
        look.name = f"{LOOK_NAME} (old)"
        look = None
    return look or _create_look()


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
        (AT_BOTTOM, "Bool", "And at its bottom instead"),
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
    side = nodes.math("SUBTRACT", 1.0, nodes.math("MULTIPLY", inputs[AT_BOTTOM], 2.0))
    edge = nodes.add(
        "ShaderNodeCombineXYZ",
        {
            "Y": nodes.math("MULTIPLY", nodes.math("MULTIPLY", half_view, side), SCREEN_DISTANCE),
            "Z": -SCREEN_DISTANCE,
        },
    )
    place = nodes.add(
        "GeometryNodeSwitch",
        {
            "Switch": inputs["On Screen"],
            "False": scaled(location, part),
            "True": vector_math("ADD", location, as_camera(edge.outputs[0])),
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
