"""
Builds what groundTruth.ts exported and compares it with where the game's own code puts
the vertices. Run by scripts/test-blender.mjs.
"""

import json
import sys
import time
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

repository, output, blend = sys.argv[sys.argv.index("--") + 1 :]
sys.path.insert(0, repository)

from addon import build_scene, movers, overlays  # noqa: E402
from addon.scene_data import SceneData  # noqa: E402

# In tiles. The game rounds to 1/128 of a tile after every step of an animation, which
# adds up; run on a model 64 times as big, its code differs by less than 0.006 on average.
MAX_AVERAGE = 0.05
MAX_ANY = 0.2
# In tiles, of the average place of many vertices.
MAX_STILL = 0.001
# In pixels of the game's view.
MAX_PIXELS = 0.1


class Made:
    """Remembers which objects were made for what."""

    def __init__(self):
        self.models = {}
        self.overlays = []
        self.rigs = []
        self._watch(movers.Movers, "add", self._on_mover)
        self._watch(overlays.Overlays, "add", self._on_overlay)
        self._watch(build_scene, "create_rigs", self._on_rigs)

    @staticmethod
    def _watch(owner, name: str, after) -> None:
        original = getattr(owner, name)

        def watched(*args):
            result = original(*args)
            after(args, result)
            return result

        setattr(owner, name, watched)

    def _on_mover(self, args, place):
        self.models[id(args[1])] = [
            thing
            for child in place.children
            for thing in (child, *child.children)
            if thing.type == "MESH" and not thing.modifiers.get("Overlay")
        ]

    def _on_overlay(self, args, thing):
        self.overlays.append((args[1], thing))

    def _on_rigs(self, _, rigs):
        self.rigs = rigs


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


def main() -> list[str]:
    made = Made()
    data = SceneData.load(Path(output))
    truth = json.loads(Path(f"{output}.truth.json").read_text(encoding="utf-8"))
    start = time.perf_counter()
    scenes = build_scene.build_scenes(bpy.context, data)
    seconds = time.perf_counter() - start
    objects = sum(len(scene.objects) for scene in scenes)
    print(f"CHECK built {objects} objects in {seconds:.1f} seconds")
    if blend:
        bpy.ops.wm.save_as_mainfile(filepath=blend)

    return [
        *check_movers(data, truth["moments"], scenes, made),
        *check_still(data, truth["moments"], scenes),
        *check_overlays(data, scenes, made),
        *check_rigs(truth["poses"], made),
    ]


def show(scene, area: dict, tick: int):
    bpy.context.window.scene = scene
    scene.frame_set(tick - area["firstTick"] + 1)
    return scene.view_layers[0].depsgraph


def is_shown(thing, depsgraph) -> bool:
    return not thing.evaluated_get(depsgraph).hide_render


def vertices_of(model, depsgraph, matrix=None) -> np.ndarray:
    evaluated = model.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    vertices = np.empty(len(mesh.vertices) * 3, "f4")
    mesh.vertices.foreach_get("co", vertices)
    evaluated.to_mesh_clear()
    matrix = np.array(evaluated.matrix_world if matrix is None else matrix)
    return vertices.reshape(-1, 3) @ matrix[:3, :3].T + matrix[:3, 3]


def check_movers(data, moments, scenes, made) -> list[str]:
    """Which are there, where, and in which pose."""
    differences = Differences("movers")
    hidden = 0
    for moment in moments:
        area = data.areas[moment["area"]]
        depsgraph = show(scenes[moment["area"]], area, moment["tick"])
        for mover, expected in zip(area["movers"], moment["movers"], strict=True):
            label = f"{mover['name']} at tick {moment['tick']}"
            shown = [m for m in made.models[id(mover)] if is_shown(m, depsgraph)]
            if len(shown) != (expected is not None):
                differences.failures.append(f"{label}: {len(shown)} models are shown")
            elif shown:
                found = vertices_of(shown[0], depsgraph)
                differences.add(label, found, np.reshape(expected, (-1, 3)))
            else:
                hidden += 1
    print(f"CHECK movers: {hidden} rightly hidden")
    return differences.report()


def check_still(data, moments, scenes) -> list[str]:
    """Those of a collection together, as many of the game's objects became one."""
    failures, compared = [], 0
    for moment in moments:
        scene, area = scenes[moment["area"]], data.areas[moment["area"]]
        depsgraph = show(scene, area, moment["tick"])
        found = {}
        for collection in scene.collection.children_recursive:
            name = collection.name.split(" (Area")[0]
            # What moves has a parent, and overlays have a check of their own.
            shown = [
                vertices_of(thing, depsgraph)
                for thing in collection.objects
                if thing.type == "MESH"
                and not thing.parent
                and not thing.modifiers
                and is_shown(thing, depsgraph)
            ]
            if shown:
                found[name] = np.concatenate(shown)
        for name in found.keys() | moment["still"].keys():
            label = f"{name} at tick {moment['tick']}"
            count, *middle = moment["still"].get(name, (0, 0, 0, 0))
            vertices = found.get(name, np.empty((0, 3)))
            compared += 1
            if len(vertices) != count:
                failures.append(f"{label}: {len(vertices)} vertices, not {count}")
            elif np.abs(vertices.mean(axis=0, dtype="f8") - middle).max() > MAX_STILL:
                failures.append(f"{label}: is somewhere else")
    print(f"CHECK still: {compared} collections compared")
    return failures


def check_overlays(data, scenes, made) -> list[str]:
    """Each in the middle of its first stretch: its place and size on the screen."""
    failures, worst = [], 0.0
    for scene, area in zip(scenes, data.areas, strict=True):
        by_tick = {}
        for overlay, thing in made.overlays:
            if scene in thing.users_scene:
                start, end = overlay["visible"][0]
                by_tick.setdefault((start + end) // 2, []).append((overlay, thing))
        for tick, shown in by_tick.items():
            depsgraph = show(scene, area, tick)
            screen = Screen(scene, depsgraph, area["viewHeight"])
            for overlay, thing in shown:
                label = f"{overlay['name']} at tick {tick}"
                if not is_shown(thing, depsgraph):
                    failures.append(f"{label} is hidden")
                    continue
                off = screen.error_of(overlay, thing)
                worst = max(worst, off)
                # Parts in front are a little nearer, which makes them that much bigger.
                size = np.abs([v.co[:2] for v in thing.data.vertices]).max()
                if off > MAX_PIXELS + 0.01 * size:
                    failures.append(f"{label} is off by {off:.2f} pixels")
    print(f"CHECK overlays: {len(made.overlays)} compared, off by {worst:.2f} pixels at most")
    return failures


class Screen:
    """What the active camera sees, in pixels of the game's view."""

    def __init__(self, scene, depsgraph, height: int):
        self._depsgraph = depsgraph
        size = {"x": scene.render.resolution_x, "y": scene.render.resolution_y}
        self._size = np.array((height * size["x"] / size["y"], height))
        camera = scene.camera.evaluated_get(depsgraph)
        projection = camera.calc_matrix_camera(depsgraph, **size)
        self._matrix = np.array(projection @ camera.matrix_world.inverted())

    def _project(self, points: np.ndarray):
        """Pixels right and up of the middle, and which are in front of the camera."""
        clip = np.c_[points, np.ones(len(points))] @ self._matrix.T
        return clip[:, :2] / clip[:, 3:] * self._size / 2, clip[:, 3] > 0

    def error_of(self, overlay: dict, thing) -> float:
        """How far off its worst corner is; 0 behind the camera, where nobody sees it."""
        if overlay["at"] == "screen":
            origin = np.array((0, self._size[1] / 2))
        else:
            anchor = thing.parent.evaluated_get(self._depsgraph).matrix_world
            place = anchor @ Vector((0, 0, overlay["above"]))
            [origin], [is_in_front] = self._project(np.array(place)[None])
            if not is_in_front:
                return 0.0
        found, _ = self._project(vertices_of(thing, self._depsgraph))
        corners = np.array([v.co[:2] for v in thing.data.vertices])
        return float(np.abs(found - (origin + overlay["offset"] + corners)).max())


def check_rigs(poses, made) -> list[str]:
    """Every rig in all of its animations, whether or not a moment shows it."""
    scene = bpy.data.scenes.new("Rig check")
    bpy.context.window.scene = scene
    differences = Differences("rigs")
    by_rig = {}
    for pose in poses:
        by_rig.setdefault(pose["rig"], []).append(pose)
    for index, rig_poses in by_rig.items():
        rig = made.rigs[index]
        skeleton, model = rig.instantiate(rig.name)
        things = {skeleton, model}
        for thing in things:
            scene.collection.objects.link(thing)
        for pose in rig_poses:
            if rig.armature:
                action = rig.actions[pose["seqId"]]
                animation = skeleton.animation_data_create()
                animation.action, animation.action_slot = action.action, action.bones_slot
            scene.frame_set(pose["tick"])
            found = vertices_of(model, scene.view_layers[0].depsgraph, np.eye(4))
            label = f"{rig.name}, animation {pose['seqId']}, tick {pose['tick']}"
            differences.add(label, found, np.reshape(pose["vertices"], (-1, 3)))
        for thing in things:
            bpy.data.objects.remove(thing)
    return differences.report()


failures = main()
for failure in failures[:20]:
    print("FAILED", failure)
print(f"{len(failures)} failed" if failures else "ALL POSES MATCH")
