"""Armatures, and the game's animations as actions that move them."""

from dataclasses import dataclass, field

import bpy
import numpy as np

from .keyframes import add_slot, add_stepped_curve, new_action
from .materials import FADES_PER_PROPERTY, fade_property
from .meshes import Meshes
from .scene_data import LibraryData

# Of an action: what moves the armature, and what fades the model it is of.
BONES_SLOT = "Bones"
FADES_SLOT = "Fading"
# In place of an animation: the model as it was made.
STILL = -1
BONE_LENGTH = 0.12
# Of a channel, for it to be worth keying.
SMALLEST_CHANGE = 1e-5
# Of a bone's location, rotation and scale; what the exporter writes for each pose.
CHANNELS = (
    *(("location", i, 0.0) for i in range(3)),
    *(("rotation_quaternion", i, 1.0 if i == 0 else 0.0) for i in range(4)),
    *(("scale", i, 1.0) for i in range(3)),
)


@dataclass
class RigAction:
    name: str
    action: bpy.types.Action
    bones_slot: bpy.types.ActionSlot
    fades_slot: bpy.types.ActionSlot | None
    length: int


@dataclass
class Rig:
    name: str
    mesh: bpy.types.Mesh
    armature: bpy.types.Armature | None
    scale: list
    fade_count: int
    actions: dict[int, RigAction]
    bone_names: list[str]
    _weights: list = field(repr=False)

    def instantiate(self, name: str):
        """
        An object that poses and one that shows; the same one if nothing can pose. They
        aren't in a scene yet.
        """
        model = bpy.data.objects.new(name, self.mesh)
        for first in range(0, self.fade_count, FADES_PER_PROPERTY):
            model[fade_property(first)] = [0.0] * FADES_PER_PROPERTY
        if not self.armature:
            model.scale = self.scale
            return model, model
        skeleton = bpy.data.objects.new(f"{name} rig", self.armature)
        skeleton.scale = self.scale
        model.parent = skeleton
        model.modifiers.new("Armature", "ARMATURE").object = skeleton
        # The mesh keeps them for every object that uses it.
        if not model.vertex_groups:
            self._weigh(model)
        return skeleton, model

    def _weigh(self, model) -> None:
        for name, (vertices, weights) in zip(self.bone_names, self._weights, strict=True):
            group = model.vertex_groups.new(name=name)
            for weight in np.unique(weights):
                group.add(vertices[weights == weight].tolist(), float(weight), "REPLACE")


def create_rigs(context, data: LibraryData, meshes: Meshes) -> list[Rig]:
    """
    Bones can only be made in edit mode, and going there updates the whole scene.
    That takes a while with a map in it, so this happens in an empty one.
    """
    window = context.window
    previous = window.scene
    workshop = bpy.data.scenes.new("Rigs")
    window.scene = workshop
    try:
        return [_create_rig(context, workshop, data, meshes, rig) for rig in data.rigs]
    finally:
        window.scene = previous
        bpy.data.scenes.remove(workshop)


def _create_rig(context, workshop, data: LibraryData, meshes: Meshes, source: dict) -> Rig:
    bones = source["bones"]
    names = [f"Group {bone['id']}" for bone in bones]
    return Rig(
        name=source["name"],
        mesh=meshes.get(source["mesh"]),
        armature=_create_armature(context, workshop, source["name"], names, bones)
        if bones
        else None,
        scale=source["scale"],
        fade_count=len(source["fades"]),
        actions=_create_actions(data, source, names),
        bone_names=names,
        _weights=[(data.array(b["vertices"]), data.array(b["weights"])) for b in bones],
    )


def _skew_name(name: str) -> str:
    return f"{name} skew"


def _create_armature(context, workshop, name: str, names: list[str], bones: list[dict]):
    armature = bpy.data.armatures.new(name)
    armature.display_type = "STICK"
    skeleton = bpy.data.objects.new(name, armature)
    workshop.collection.objects.link(skeleton)
    context.view_layer.objects.active = skeleton
    bpy.ops.object.mode_set(mode="EDIT")

    def add_bone(bone_name, center):
        bone = armature.edit_bones.new(bone_name)
        bone.head = center
        bone.tail = (center[0], center[1] + BONE_LENGTH, center[2])
        bone.roll = 0
        return bone

    for bone_name, source in zip(names, bones, strict=True):
        bone = add_bone(bone_name, source["center"])
        if source["skewed"]:
            # Stretching what is already turned skews it, which takes a second bone.
            parent = add_bone(_skew_name(bone_name), source["center"])
            parent.use_deform = False
            bone.parent = parent
            bone.inherit_scale = "FULL"
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.data.objects.remove(skeleton)
    return armature


def _create_actions(data: LibraryData, source: dict, names: list[str]) -> dict[int, RigAction]:
    channels = _get_channels(data, source, names)
    fades = [data.array(fade["amounts"]) for fade in source["fades"]]
    actions = {}
    for item in source["actions"]:
        seq_id, length = item["seqId"], item["length"]
        starts = np.array(item["starts"], "f4")
        rows = slice(item["firstPose"], item["firstPose"] + len(starts))
        action, bones_slot, curves = new_action(
            f"{source['name']} {item['name'].lower()}", slot_name=BONES_SLOT
        )
        for path, index, values in channels:
            add_stepped_curve(curves, path, index, starts, values[rows])
        fades_slot = None
        if fades:
            fades_slot, curves = add_slot(action, "OBJECT", FADES_SLOT)
            for i, amounts in enumerate(fades):
                path = f'["{fade_property(i)}"]'
                add_stepped_curve(curves, path, i % FADES_PER_PROPERTY, starts, amounts[rows])
        action.use_frame_range = True
        action.frame_start = 0
        action.frame_end = length
        action.use_fake_user = True
        actions[seq_id] = RigAction(item["name"], action, bones_slot, fades_slot, length)
    return actions


def _get_channels(data: LibraryData, source: dict, names: list[str]) -> list[tuple]:
    """
    What the animations change: data path, index and the value in every pose. All of them
    key the same channels, so that none is left as another animation put it.
    """
    bones = source["bones"]
    shape = (-1, len(bones), len(CHANNELS))
    poses = data.array(source["poses"], *shape) if source["poses"] else None
    child_poses = data.array(source["childPoses"], *shape) if source["childPoses"] else None

    channels = []
    for b, (name, bone) in enumerate(zip(names, bones, strict=True)):
        parts = [(name, poses)]
        if bone["skewed"]:
            parts = [(_skew_name(name), poses), (name, child_poses)]
        for bone_name, values in parts:
            for c, (path, index, default) in enumerate(CHANNELS):
                if np.abs(values[:, b, c] - default).max() > SMALLEST_CHANGE:
                    channels.append((f'pose.bones["{bone_name}"].{path}', index, values[:, b, c]))
    return channels
