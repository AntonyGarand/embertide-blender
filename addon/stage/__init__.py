"""Scenarios: parts of the world with characters who do things, by the rules of the game."""

import bpy

from . import (
    drawing,
    interact,
    operators,
    panels,
    populate,
    properties,
    selection,
    stage_map,
    updates,
)

MODULES = (properties, updates, drawing, selection)
CLASSES = (*operators.CLASSES, *interact.CLASSES, *populate.CLASSES, *panels.CLASSES)


def register():
    for module in MODULES:
        module.register()
    for cls in CLASSES:
        bpy.utils.register_class(cls)


def unregister():
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
    for module in reversed(MODULES):
        module.unregister()
    stage_map.forget()
