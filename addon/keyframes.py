"""Writes animation curves in bulk, which is far faster than one key at a time."""

import bpy
import numpy as np

# Values of Keyframe.interpolation.
CONSTANT = 0
LINEAR = 1

BEFORE_EVERYTHING = -10000.0


def new_action(name: str, id_type: str = "OBJECT", slot_name: str = "Slot"):
    """An action with a slot for an object or the like, and where its curves go."""
    action = bpy.data.actions.new(name)
    action.layers.new("Layer").strips.new(type="KEYFRAME")
    slot, curves = add_slot(action, id_type, slot_name)
    return action, slot, curves


def add_slot(action, id_type: str, name: str = "Slot"):
    slot = action.slots.new(id_type, name)
    return slot, action.layers[0].strips[0].channelbag(slot, ensure=True)


def assign(owner, action, slot) -> None:
    animation = owner.animation_data_create()
    animation.action = action
    animation.action_slot = slot


def add_curve(curves, path: str, index: int, times, values, interpolation: int) -> None:
    curve = curves.fcurves.new(path, index=index)
    points = np.empty((len(times), 2), "f4")
    points[:, 0] = times
    points[:, 1] = values
    curve.keyframe_points.add(len(times))
    curve.keyframe_points.foreach_set("co", points.ravel())
    curve.keyframe_points.foreach_set("interpolation", np.full(len(times), interpolation, "i4"))
    curve.update()


def add_stepped_curve(curves, path: str, index: int, times, values) -> None:
    """Leaves out keys that don't change anything."""
    keep = np.r_[True, np.abs(np.diff(values)) > 1e-6]
    add_curve(curves, path, index, times[keep], values[keep], CONSTANT)


def key_visibility(owner, spans) -> None:
    """Shows something only during spans of frames."""
    action, slot, curves = new_action(f"{owner.name} visibility")
    assign(owner, action, slot)
    times = [BEFORE_EVERYTHING]
    hidden = [1.0]
    for start, end in spans:
        times += [start, end]
        hidden += [0.0, 1.0]
    for path in ("hide_viewport", "hide_render"):
        add_curve(curves, path, 0, np.array(times), np.array(hidden), CONSTANT)
