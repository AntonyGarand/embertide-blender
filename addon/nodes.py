"""Shorthand for making node trees."""

import bpy


class NodeBuilder:
    """Adds nodes to a tree. Inputs take a value, or a socket to link to."""

    def __init__(self, tree):
        self.tree = tree

    def add(self, kind: str, inputs: dict | None = None, **properties):
        """`inputs` are by name or position, as sockets can share a name."""
        node = self.tree.nodes.new(kind)
        for name, value in properties.items():
            setattr(node, name, value)
        for key, value in (inputs or {}).items():
            self.set(node.inputs[key], value)
        return node

    def set(self, socket, value) -> None:
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        else:
            socket.default_value = value

    def math(self, operation: str, *values, **properties):
        inputs = dict(enumerate(values))
        return self.add("ShaderNodeMath", inputs, operation=operation, **properties).outputs[0]

    def multiply_colors(self, first, second):
        # By position, as the sockets for every type of data have the same names.
        inputs = {0: 1.0, 6: first, 7: second}
        node = self.add("ShaderNodeMix", inputs, data_type="RGBA", blend_type="MULTIPLY")
        return node.outputs[2]

    def mix_shaders(self, factor, first, second):
        return self.add("ShaderNodeMixShader", {0: factor, 1: first, 2: second}).outputs[0]
