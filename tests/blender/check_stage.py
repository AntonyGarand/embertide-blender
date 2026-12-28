"""
Makes scenarios with the operators of the add-on, and checks what comes of them. Run by
scripts/test-stage.mjs, with the name of one of the checks.
"""

import math
import sys
import tempfile
import traceback
from pathlib import Path

import bpy
from mathutils import Vector

repository, cache, name, blend = sys.argv[sys.argv.index("--") + 1 :]
sys.path.insert(0, repository)
bpy.ops.preferences.addon_enable(module="addon")
bpy.context.preferences.addons["addon"].preferences.cache_directory = cache

from addon import catalog  # noqa: E402
from addon.stage import bake, characters, colors, pieces, scenario  # noqa: E402
from addon.stage.stage_map import LOC_SIZE, LOCS, map_of  # noqa: E402

FRAMES_PER_TICK = 30
GOBLIN, COW = 3029, 2790
DEAD_TREE, OAK = 1286, 10820
ops = bpy.ops.runescape


def new_map(x: int, y: int, size: int, is_flat: bool = False):
    assert ops.new_map(name="Test", x=x, y=y, size=size, is_flat=is_flat) == {"FINISHED"}
    return bpy.context.scene


def flat_map():
    """With south-west tile 3200, 3200."""
    return new_map(3216, 3216, 32, is_flat=True)


def add(kind: str, x: int, y: int, npc: int = 0, wears: tuple = ()):
    ops.add_character(kind=kind, npc=npc, tile=(x, y, 0))
    handle = bpy.context.object
    for item in wears:
        ops.wear(number=item)
    return handle


def add_step(handle, kind: str, tile=(-1, -1, 0), **values):
    choose(handle)
    ops.add_step(kind=kind, tile=tile)
    stage = bpy.context.scene.osrs_stage
    step = stage.steps[stage.active_step]
    for field, value in values.items():
        setattr(step, field, value)
    return step


def choose(thing) -> None:
    bpy.context.view_layer.objects.active = thing


def update() -> None:
    assert ops.update_scenario() == {"FINISHED"}


def body_at(handle, frame: int) -> Vector:
    scene = bpy.context.scene
    scene.frame_set(frame)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    body = characters.body_of(handle, scene)
    return body.evaluated_get(depsgraph).matrix_world.translation.copy()


def is_at(location: Vector, x: float, y: float, tolerance: float = 0.02) -> bool:
    return abs(location.x - x) < tolerance and abs(location.y - y) < tolerance


def counts() -> dict:
    return {kind: len(getattr(bpy.data, kind)) for kind in bake.DATA}


def names_of(handle) -> list[str]:
    return [thing.name for thing in handle.children_recursive]


def check_walking():
    scene = flat_map()
    hero = add("player", 3203, 3203)
    steps = scene.osrs_stage.steps
    add_step(hero, "walk", (3208, 3203, 0), run=False)
    add_step(hero, "walk", (3208, 3213, 0), run=True)
    update()
    # A tile a tick when walking and two when running, starting one tick after it's asked.
    assert steps[0].last_frame - steps[0].first_frame <= 6 * FRAMES_PER_TICK
    assert steps[1].last_frame - steps[1].first_frame <= 6 * FRAMES_PER_TICK
    assert is_at(body_at(hero, 1), 3.5, 3.5)
    assert is_at(body_at(hero, scene.frame_end), 8.5, 13.5)

    before = counts()
    update()
    assert counts() == before, (before, counts())

    # Whatever its handle does, the character does too.
    hero.osrs_character.is_free = True
    hero.location += Vector((0.25, 0, 0))
    update()
    assert is_at(body_at(hero, scene.frame_end), 8.75, 13.5)
    hero.osrs_character.is_free = False
    update()
    assert is_at(hero.location, 3.5, 3.5), "goes back to its tile"

    # A handle with keyframes isn't put back.
    hero.keyframe_insert("location", frame=1)
    hero.location.z += 2
    hero.keyframe_insert("location", frame=scene.frame_end)
    update()
    assert abs(body_at(hero, 1).z) < 0.02 and abs(body_at(hero, scene.frame_end).z - 2) < 0.02

    # A file that is opened again can be gone on with.
    with tempfile.TemporaryDirectory() as directory:
        path = str(Path(directory) / "walking.blend")
        bpy.ops.wm.save_as_mainfile(filepath=path)
        bpy.ops.wm.open_mainfile(filepath=path)
        scene = bpy.context.scene
        [hero] = characters.characters_of(scene)
        hero.animation_data_clear()
        hero.location = (5.5, 3.5, 0)
        update()
        assert is_at(body_at(hero, scene.frame_end), 8.5, 13.5)
        bpy.ops.wm.read_homefile(use_empty=True)


def check_fighting():
    scene = flat_map()
    stage = scene.osrs_stage
    hero = add("player", 3203, 3203, wears=(1333, 1127))
    goblin = add("npc", 3212, 3203, npc=GOBLIN)
    assert goblin.name == "Goblin" and "(469)" in goblin.osrs_character.attack_sound
    goblin.osrs_character.hitpoints = 12
    attack = add_step(hero, "attack", damage="7 0")
    assert attack.target == goblin
    add_step(hero, "say", text="Done")
    update()
    attack, say = stage.steps
    assert attack.last_frame > attack.first_frame
    assert 0 <= say.first_frame - attack.last_frame <= FRAMES_PER_TICK, "at the next tick"
    texts = names_of(goblin)
    assert sum(text.startswith("Hitsplat 7") for text in texts) == 1, texts
    assert any(text.startswith("Speech") for text in names_of(hero))
    sounds = {strip.sound.name for strip in scene.sequence_editor.strips}
    assert len(sounds) >= 4, sounds

    # The fight has other pictures when a spell is used.
    attack.spell = "fireWave"
    ops.follow()
    camera = scene.camera
    update()
    assert any(thing.name.startswith("Projectiles") for thing in scene.collection.children)
    target = camera.parent.constraints[0].target
    assert target == characters.body_of(goblin if target.parent == goblin else hero, scene)

    # Someone else's colours stay as they are.
    swap = goblin.osrs_character.swaps[0]
    swap.is_changed, swap.color = True, (1, 0, 0)
    update()
    assert goblin.osrs_character.swaps[0].is_changed

    choose(goblin)
    ops.remove_character()
    update()
    assert all(step.target is None for step in stage.steps)
    assert "Goblin" not in {thing.name.partition(".")[0] for thing in scene.objects}
    assert stage.messages, "an attack without a target is told about"


def check_colors():
    """Of all but black and white, which have no hue."""
    for number in range(0, 1 << 16, 7):
        if 0 < number & 127 < 127:
            assert colors.from_rgb(colors.to_rgb(number)) == number, number


def check_acting():
    """Every kind of step, one after the other."""
    check_colors()
    scene = flat_map()
    stage = scene.osrs_stage
    hero = add("player", 3203, 3203)
    cow = add("npc", 3210, 3210, npc=COW)
    for kind, values in (
        ("face", {}),
        ("animate", {"animation": "866", "times": 2}),
        ("follow", {"ticks": 6}),
        ("wander", {"ticks": 6, "radius": 3}),
        ("wait", {"ticks": 2}),
        ("effect", {"effect": "199"}),
        ("projectile", {"effect": "130"}),
        ("sound", {"sound": "2500"}),
        ("icons", {"prayer": "PROTECT FROM MAGIC", "skull": "WHITE"}),
        ("drop", {"item": "995", "quantity": 100}),
        ("wait", {"ticks": 3}),
        ("take", {"item": "995"}),
        ("hit", {"amount": 5, "hit": "POISON"}),
        ("become", {"npc": str(COW)}),
        ("wait", {"ticks": 2}),
        ("become", {"npc": ""}),
        ("hide", {}),
        ("wait", {"ticks": 2}),
        ("show", {}),
        ("die", {}),
    ):
        add_step(hero, kind, **values)
    add_step(hero, "teleport", (3220, 3220, 0), delay=1)
    ops.move_step(offset=-1)
    ops.copy_step()
    update()
    assert not stage.messages, stage.messages
    never = [step.kind for step in stage.steps if not step.first_frame]
    assert not never, never
    collections = {thing.name for thing in scene.collection.children}
    assert {"Effects (Scenario)", "Ground items (Scenario)"} <= collections, collections
    assert any(text.startswith(("Prayer", "Skull")) for text in names_of(hero)), names_of(hero)

    # Once released, it isn't touched by the scenario.
    choose(cow)
    ops.release_character()
    kept = set(cow.children_recursive)
    update()
    assert kept == set(cow.children_recursive) and len(kept) > 2
    assert characters.characters_of(scene) == [hero]


def check_pieces():
    """On the real map: objects that are taken out, moved, placed and changed."""
    scene = new_map(3216, 3224, 48)
    stage = scene.osrs_stage
    stage_map = map_of(scene)
    rows = list(zip(*[iter(scene[LOCS])] * LOC_SIZE, strict=True))
    content = catalog.get(bpy.context)

    def is_tree(row) -> bool:
        entry = content.get("scenery", row[0])
        return bool(entry) and entry.name == "Tree" and row[1] == 10

    index = next(i for i, row in enumerate(rows) if is_tree(row))
    faces = sum(len(thing.data.polygons) for thing in scene.objects if thing.type == "MESH")
    ops.take_out(loc=index)
    tree = bpy.context.object
    assert pieces.loc_of(stage_map, tree) == list(rows[index][:6])
    assert faces == sum(len(t.data.polygons) for t in scene.objects if t.type == "MESH")
    assert ops.take_out(loc=index) == {"CANCELLED"}, "it is only there once"

    # The way goes around a tree that is put in it, and through where it was.
    x, y, plane = rows[index][3:6]
    tree.location.x += 5.3
    tree.rotation_euler.z = math.pi / 2 + 0.1
    ops.snap()
    bpy.context.view_layer.update()
    moved = pieces.loc_of(stage_map, tree)
    assert moved[3:] == [x + 5, y, plane] and moved[2] == (rows[index][2] - 1) % 4, moved
    described = scenario.describe_scenario(scene, {})["map"]
    assert described["removed"] == [list(rows[index][:6])] and described["placed"] == [moved]

    ops.place_object(number=OAK, name="Oak", tile=(3220, 3225, 0))
    oak = bpy.context.object
    assert pieces.loc_of(stage_map, oak)[3:] == [3220, 3225, 0]

    # It turns into a stump, and grows back.
    hero = add("player", 3222, 3222)
    add_step(hero, "wait", ticks=4)
    add_step(oak, "scenery", into="1341", ticks=5, start="after")
    assert stage.steps[1].piece == oak
    update()
    assert not stage.messages, stage.messages
    start = 4 * FRAMES_PER_TICK + 1
    shown = []
    for frame in (start - 1, start, start + 5 * FRAMES_PER_TICK):
        scene.frame_set(frame)
        shown.append(not oak.hide_render)
    assert shown == [True, False, True], shown
    assert any("changing" in t.name.lower() for t in scene.collection.children)
    stage.steps.remove(1)
    update()
    scene.frame_set(start)
    assert not oak.hide_render and not oak.animation_data

    # Walls and water are in the way, unless asked otherwise.
    ghost = add("player", 3222, 3222)
    add_step(ghost, "walk", (3240, 3222, 0), is_free=True, speed=3)
    update()
    end = stage.steps[stage.active_step].last_frame
    middle = body_at(ghost, 1 + (end - 1) // 2)
    assert is_at(middle, 3231.5 - stage.x, 3222.5 - stage.y, 0.1), middle
    assert stage_map.tile_at(middle).y == 3222


CHECKS = {
    "walking": check_walking,
    "fighting": check_fighting,
    "acting": check_acting,
    "pieces": check_pieces,
}

try:
    catalog.get(bpy.context)
    CHECKS[name]()
    if blend:
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(blend) / f"{name}.blend"))
    print("STAGE PASSED")
except Exception:
    traceback.print_exc(file=sys.stdout)
    print("STAGE FAILED")
