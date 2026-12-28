"""
Builds what groundTruth.ts exported and compares it with where the game's own
code puts the vertices. Run by scripts/test-blender.mjs.
"""

import json
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

repository, output, blend = sys.argv[sys.argv.index("--") + 1 :]
sys.path.insert(0, repository)

from addon import build_scene, rigs  # noqa: E402
from addon.scene_data import SceneData  # noqa: E402

# In tiles. The game rounds to 1/128 of a tile after every step of an animation, which
# adds up; run on a model 64 times as big, its code differs by less than 0.006 on average.
MAX_AVERAGE = 0.05
MAX_ANY = 0.2
# In pixels of the game's view.
MAX_PIXELS = 0.1


def main() -> list[str]:
    instances = watch_builder()
    data = SceneData.load(Path(output))
    truth = json.loads(Path(f"{output}.truth.json").read_text(encoding="utf-8"))
    scenes = build_scene.build_scenes(bpy.context, data)
    if blend:
        bpy.ops.wm.save_as_mainfile(filepath=blend)

    failures = check_moments(data, truth["moments"], scenes, instances["movers"])
    failures += check_overlays(data, scenes, instances["overlays"])
    failures += check_rigs(truth["poses"], instances["rigs"])
    return failures


def watch_builder() -> dict:
    """Remembers which objects were made for what."""
    made = {"movers": [], "rigs": [], "overlays": []}
    add_mover, instantiate = build_scene._AreaBuilder.add_mover, rigs.Rig.instantiate
    create_rigs, add_overlay = build_scene.create_rigs, build_scene.Overlays.add

    def watched_add_mover(self, mover):
        made["movers"].append((self.scene, mover, []))
        before = len(self.collections[mover["collection"]].objects)
        add_mover(self, mover)
        if mover["mesh"] is not None:
            made["movers"][-1][2].append(
                self.collections[mover["collection"]].objects[before]
            )

    def watched_instantiate(self, name, collection):
        skeleton, model = instantiate(self, name, collection)
        if made["movers"]:
            made["movers"][-1][2].append(model)
        return skeleton, model

    def watched_add_overlay(self, overlay, *args):
        thing = add_overlay(self, overlay, *args)
        made["overlays"].append((overlay, thing))
        return thing

    def watched_create_rigs(*args):
        made["rigs"] = create_rigs(*args)
        return made["rigs"]

    build_scene._AreaBuilder.add_mover = watched_add_mover
    rigs.Rig.instantiate = watched_instantiate
    build_scene.create_rigs = watched_create_rigs
    build_scene.Overlays.add = watched_add_overlay
    return made


def vertices_of(model, depsgraph, matrix=None) -> np.ndarray:
    evaluated = model.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    vertices = np.empty(len(mesh.vertices) * 3, "f4")
    mesh.vertices.foreach_get("co", vertices)
    evaluated.to_mesh_clear()
    matrix = np.array(evaluated.matrix_world if matrix is None else matrix)
    return vertices.reshape(-1, 3) @ matrix[:3, :3].T + matrix[:3, 3]


class Differences:
    def __init__(self, what: str):
        self.what = what
        self.averages, self.worst, self.failures = [], (0.0, ""), []

    def add(self, label: str, found: np.ndarray, expected: np.ndarray) -> None:
        if found.shape != expected.shape:
            self.failures.append(f"{label}: {len(found)} vertices, not {len(expected)}")
            return
        distances = np.linalg.norm(found - expected, axis=1)
        average, most = float(distances.mean()), float(distances.max())
        self.averages.append(average)
        self.worst = max(self.worst, (most, label))
        if not (average <= MAX_AVERAGE and most <= MAX_ANY):
            self.failures.append(f"{label}: off by {average:.3f} on average, {most:.3f} at most")

    def report(self) -> list[str]:
        average = np.mean(self.averages) if self.averages else 0
        print(
            f"CHECK {self.what}: {len(self.averages)} compared, off by {average:.4f} tiles "
            f"on average, {self.worst[0]:.3f} at most ({self.worst[1]})"
        )
        return self.failures


def check_moments(data, moments, scenes, movers) -> list[str]:
    """What is there, where, and in which pose."""
    differences = Differences("moments")
    hidden = 0
    for moment in moments:
        scene, area = scenes[moment["area"]], data.areas[moment["area"]]
        bpy.context.window.scene = scene
        scene.frame_set(moment["tick"] - area["firstTick"] + 1)
        depsgraph = scene.view_layers[0].depsgraph
        in_scene = [(mover, models) for s, mover, models in movers if s == scene]
        for (mover, models), expected in zip(in_scene, moment["things"], strict=True):
            label = f"{mover['name']} at tick {moment['tick']}"
            shown = [model for model in models if not model.evaluated_get(depsgraph).hide_render]
            if len(shown) != (expected is not None):
                differences.failures.append(f"{label}: {len(shown)} models are shown")
            elif not shown:
                hidden += 1
            elif mover["mesh"] is not None:
                place = np.array(shown[0].evaluated_get(depsgraph).matrix_world)[:3, 3]
                differences.add(label, place[None], np.array(expected)[None])
            else:
                found = vertices_of(shown[0], depsgraph)
                differences.add(label, found, np.reshape(expected, (-1, 3)))
    print(f"CHECK moments: {hidden} rightly hidden")
    return differences.report()


def check_overlays(data, scenes, made) -> list[str]:
    """Each in the middle of its first stretch: its place and size on the screen."""
    failures, worst = [], 0.0
    for scene, area in zip(scenes, data.areas, strict=True):
        bpy.context.window.scene = scene
        aspect = scene.render.resolution_x / scene.render.resolution_y
        view = np.array((area["viewHeight"] * aspect, area["viewHeight"]))
        by_tick = {}
        for overlay, thing in made:
            if scene in thing.users_scene:
                start, end = overlay["visible"][0]
                by_tick.setdefault((start + end) // 2, []).append((overlay, thing))
        for tick, overlays in by_tick.items():
            scene.frame_set(tick - area["firstTick"] + 1)
            depsgraph = scene.view_layers[0].depsgraph
            camera = scene.camera.evaluated_get(depsgraph)
            projection = np.array(
                camera.calc_matrix_camera(
                    depsgraph, x=scene.render.resolution_x, y=scene.render.resolution_y
                )
                @ camera.matrix_world.inverted()
            )

            def on_screen(points):
                """Pixels right and up of the middle of the screen."""
                clip = np.c_[points, np.ones(len(points))] @ projection.T
                return clip[:, :2] / clip[:, 3:] * view / 2, clip[:, 3].min()

            for overlay, thing in overlays:
                label = f"{overlay['name']} at tick {tick}"
                if thing.evaluated_get(depsgraph).hide_render:
                    failures.append(f"{label} is hidden")
                    continue
                if overlay["at"] == "screen":
                    origin = np.array((0, view[1] / 2))
                else:
                    anchor = thing.parent.evaluated_get(depsgraph).matrix_world
                    place = anchor @ Vector((0, 0, overlay["above"]))
                    points, depth = on_screen(np.array(place)[None])
                    if depth <= 0:
                        continue
                    origin = points[0]
                found, _ = on_screen(vertices_of(thing, depsgraph))
                flat = np.array([v.co[:2] for v in thing.data.vertices])
                # Parts in front are a little nearer, which makes them that much bigger.
                expected = origin + overlay["offset"] + flat
                off = float(np.abs(found - expected).max())
                worst = max(worst, off)
                if off > MAX_PIXELS + 0.01 * np.abs(flat).max():
                    failures.append(f"{label} is off by {off:.2f} pixels")
    print(f"CHECK overlays: {len(made)} compared, off by {worst:.2f} pixels at most")
    return failures


def check_rigs(poses, made) -> list[str]:
    """Every rig in all of its animations, whether or not a moment shows it."""
    scene = bpy.data.scenes.new("Rig check")
    bpy.context.window.scene = scene
    differences = Differences("rigs")
    by_rig = {}
    for pose in poses:
        by_rig.setdefault(pose["rig"], []).append(pose)
    for index, rig_poses in by_rig.items():
        rig = made[index]
        skeleton, model = rig.instantiate(rig.name, scene.collection)
        for pose in rig_poses:
            if rig.armature:
                action = rig.actions[pose["seqId"]]
                animation = skeleton.animation_data_create()
                animation.action, animation.action_slot = action.action, action.bones_slot
            scene.frame_set(pose["tick"])
            found = vertices_of(model, scene.view_layers[0].depsgraph, np.eye(4))
            label = f"{rig.name}, animation {pose['seqId']}, tick {pose['tick']}"
            differences.add(label, found, np.reshape(pose["vertices"], (-1, 3)))
        for thing in {skeleton, model}:
            bpy.data.objects.remove(thing)
    return differences.report()


failures = main()
for failure in failures[:20]:
    print("FAILED", failure)
print(f"{len(failures)} failed" if failures else "ALL POSES MATCH")
