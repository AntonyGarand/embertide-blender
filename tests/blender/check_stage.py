"""
Makes scenarios with the operators of the add-on, and checks what comes of them. Run by
scripts/test-stage.mjs, with the name of one of the checks.
"""

import math
import sys
import tempfile
import traceback
from concurrent.futures import wait
from pathlib import Path

import bpy
from mathutils import Vector

repository, cache, name, blend, recording = sys.argv[sys.argv.index("--") + 1 :]
sys.path.insert(0, repository)
bpy.ops.preferences.addon_enable(module="addon")
bpy.context.preferences.addons["addon"].preferences.cache_directory = cache

from addon import catalog, recolor  # noqa: E402
from addon.materials import ALBEDO, SHADED  # noqa: E402
from addon.meshes import LOC  # noqa: E402
from addon.stage import (  # noqa: E402
    bake,
    characters,
    colors,
    pieces,
    scenario,
    stage_map,
    updates,
)
from addon.stage.stage_map import LOC_SIZE, LOCS, locs_of, map_of  # noqa: E402

FRAMES_PER_TICK = 30
GOBLIN, COW = 3029, 2790
DEAD_TREE, OAK = 1286, 10820
FENCE_GATE = 1558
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


def check_changes():
    """What can happen to a scene around a scenario that is played."""
    scene = flat_map()
    context = bpy.context
    hero = add("player", 3203, 3203)
    goblin = add("npc", 3212, 3203, npc=GOBLIN)
    goblin.osrs_character.hitpoints = 30
    add_step(hero, "attack", damage="7,0, 12", times=3)

    # A character that gets another name in the meantime is still the same one.
    play = updates._start(context, scene)
    hero.name = "Someone Else"
    play.result.result()
    updates._put_in_scene(context, scene, play)
    play.directory.cleanup()
    assert names_of(hero) and names_of(goblin)
    hits = [text.split(" ")[1] for text in names_of(goblin) if text.startswith("Hitsplat")]
    assert sorted(hits) == ["0", "12", "7"], hits

    # An older one doesn't come after a newer one, or into another file.
    updates._play = older = updates._start(context, scene)
    update()
    assert updates._play is None
    wait([older.result])
    updates._play = updates._start(context, scene)
    updates._on_load()
    assert updates._play is None

    # A copy of the scene is on its own.
    before = {thing.name for thing in scene.objects}
    bpy.ops.scene.new(type="FULL_COPY")
    copy = bpy.context.scene
    assert copy != scene and copy.osrs_stage.token == scene.osrs_stage.token
    update()
    assert copy.osrs_stage.token != scene.osrs_stage.token
    assert before == {thing.name for thing in scene.objects}
    assert len(copy.objects) == len(scene.objects)
    materials = {slot.name for thing in scene.objects for slot in thing.material_slots}
    assert "" not in materials and len(scene.sequence_editor.strips) > 0
    copied = {thing.name for thing in copy.objects}
    bpy.context.window.scene = scene
    update()
    assert copied == {thing.name for thing in copy.objects}

    # The speed stays the same at another frame rate.
    scene.osrs_stage.steps.clear()
    hero.location = (3.5, 3.5, 0)
    add_step(hero, "walk", (3213, 3203, 0), run=False)
    update()
    whole = [body_at(hero, frame).x for frame in (1, 101, 201)]
    scene.render.fps = 25
    update()
    half = [body_at(hero, frame).x for frame in (1, 51, 101)]
    assert max(abs(a - b) for a, b in zip(whole, half, strict=True)) < 0.02, (whole, half)
    scene.render.fps, scene.render.fps_base = 30, 1.001
    update()
    step = scene.osrs_stage.steps[0]
    seconds = (step.last_frame - step.first_frame) / 29.97
    assert abs(seconds - 6.6) < 0.7, seconds


def check_using():
    """On the real map: doors, trees, people, and those who live there."""
    scene = new_map(3230, 3250, 80)
    stage = scene.osrs_stage
    stage_map = map_of(scene)
    content = catalog.get(bpy.context)
    rows = locs_of(scene)

    def find(name: str, action: str, fits=lambda row: True) -> int:
        def is_it(row) -> bool:
            entry = content.get("scenery", row[0])
            return bool(entry) and entry.name == name and action in dict(entry.actions)

        return next(i for i, row in enumerate(rows) if is_it(row) and row[5] == 0 and fits(row))

    hero = add("player", 3222, 3222)
    assert ops.use(action="Chop down", loc=find("Tree", "Chop down")) == {"FINISHED"}
    assert stage.steps[0].outcome == "CHANGES" and "tump" in stage.steps[0].into
    double = find("Gate", "Open", lambda row: row[0] == FENCE_GATE)
    ops.use(action="Open", loc=double)
    step = stage.steps[1]
    assert step.partner and step.partner != step.piece, "both halves"
    assert step.into and step.partner_into and step.into != step.partner_into
    ops.use(action="Close", piece=step.piece.name)
    man = add("npc", 3223, 3220, npc=3106)
    choose(hero)
    ops.use(action="Talk-to", target=man.name)
    assert [step.kind for step in stage.steps] == ["use", "use", "use", "use", "talk"]
    assert stage.steps[4].actor == man and stage.steps[4].target == hero
    ops.use(action="Attack", target=man.name)
    assert stage.steps[3].kind == "use", [step.kind for step in stage.steps]
    update()
    assert not stage.messages, stage.messages
    never = [step.kind for step in stage.steps if not step.first_frame]
    assert not never, never

    # What someone says is at the bottom of the screen, with their head.
    screen = {thing.name.split(".")[0] for thing in scene.objects if bake.BAKED in thing}
    assert {"Dialogue", "Chathead"} <= screen, screen

    # The door is out of the way between opening and closing it.
    tree, door = stage.steps[0], stage.steps[1]
    shown = []
    for frame in (door.last_frame - 1, door.last_frame + 1, stage.steps[2].last_frame + 1):
        scene.frame_set(frame)
        shown.append(not door.piece.hide_render)
    assert shown == [True, False, True], shown
    scene.frame_set(tree.last_frame + 1)
    assert tree.piece.hide_render

    # What burns or turns on the map keeps its speed at another frame rate.
    strips = [
        strip
        for thing in scene.objects
        if thing.animation_data and thing.parent and LOC in thing.parent
        for track in thing.animation_data.nla_tracks
        for strip in track.strips
    ]
    assert strips and all(abs(strip.scale - 1) < 1e-4 for strip in strips)
    scene.render.fps = 25
    stage.steps.clear()
    choose(hero)
    assert ops.fill(distance=20, most=25) == {"FINISHED"}
    people = characters.characters_of(scene)
    assert len(people) == 27, len(people)
    assert len({tuple(p.osrs_character.start[:3]) for p in people if p.osrs_character.wanders}) >= 1
    choose(hero)
    ops.fill(distance=20, most=10)
    assert len(characters.characters_of(scene)) == 37, "nobody comes twice"
    stage.ticks = 40
    update()
    assert all(abs(strip.scale - 0.5) < 1e-4 for strip in strips)
    moved = [p.name for p in people if len(set(zip(*[iter(p["osrs_route"])] * 3, strict=True))) > 1]
    assert len(moved) > 5, moved
    assert stage_map.tile_at(hero.location)[:2] == (3222, 3222)


def check_models():
    """What the catalogue has of models without a name, and their colours."""
    content = catalog.get(bpy.context)
    [cow] = [entry for entry in content.search("npc", str(COW)) if entry.id == COW]
    body = next(entry for entry in content.search("model", cow.name) if entry.label == cow.name)
    assert ops.import_asset(kind="model", number=body.id) == {"FINISHED"}
    mesh = recolor.find_model(bpy.context)
    before = {name: recolor._read(mesh, name) for name in (ALBEDO, SHADED)}

    assert ops.list_colors() == {"FINISHED"}
    items = mesh.osrs_colors
    assert 1 < len(items) <= recolor.MAX_COLORS, len(items)
    assert all((recolor._read(mesh, name) == colors).all() for name, colors in before.items())
    # Two that become the same are still two.
    items[0].color = items[1].color = (0.1, 0.2, 0.9)
    albedo, shaded = (recolor._read(mesh, name) for name in (ALBEDO, SHADED))
    changed = (abs(albedo[:, :3] - (0.1, 0.2, 0.9)) < 0.01).all(axis=1)
    assert 0 < changed.sum() < len(changed)
    assert (albedo[~changed] == before[ALBEDO][~changed]).all()
    assert (shaded[changed][:, 2] >= shaded[changed][:, 0]).all()
    items[1].color = (0.9, 0.1, 0.1)
    assert ops.reset_colors() == {"FINISHED"}
    assert all((recolor._read(mesh, name) == colors).all() for name, colors in before.items())


def check_recording():
    """Characters and steps in a scene that was recorded."""
    assert bpy.ops.import_scene.embertide(filepath=recording) == {"FINISHED"}
    recorded = [scene for scene in bpy.data.scenes if stage_map.has_map(scene)]
    scene = bpy.context.window.scene = max(recorded, key=lambda scene: scene.frame_end)
    stage = scene.osrs_stage
    recorded, end = {thing.name for thing in scene.objects}, scene.frame_end
    strips = len(scene.sequence_editor.strips)
    place = map_of(scene)
    [players] = [group for group in scene.collection.children if group.name.startswith("Players")]
    middle = place.tile_at(players.objects[0].matrix_world.translation)
    rows = (
        [stage_map.Tile(middle.x + dx + i, middle.y + dy, middle.plane) for i in range(5)]
        for dx in range(-6, 3)
        for dy in range(-6, 7)
    )
    # Without anything in the way.
    first, *_, last = next(
        row
        for row in rows
        if not any(place.obstacles[plane, x - place.x, y - place.y] for x, y, plane in row)
    )
    ops.add_character(kind="player", tile=first)
    hero = bpy.context.object
    add_step(hero, "walk", last)
    update()
    assert not stage.messages, stage.messages
    assert scene.frame_end == end, "it lasts as long as the recording"
    assert recorded <= {thing.name for thing in scene.objects}
    goal = place.location(last)
    assert is_at(body_at(hero, end), goal.x, goal.y)
    body = characters.body_of(hero, scene)
    assert not body.hide_render

    # It keeps in step with the recording.
    scene.render.fps = 25
    update()
    assert is_at(body_at(hero, end), goal.x, goal.y) and scene.frame_end == end
    hero.select_set(True)
    ops.remove_character()
    update()
    assert recorded == {thing.name for thing in scene.objects}
    assert strips == len(scene.sequence_editor.strips)


CHECKS = {
    "walking": check_walking,
    "fighting": check_fighting,
    "acting": check_acting,
    "pieces": check_pieces,
    "changes": check_changes,
    "using": check_using,
    "models": check_models,
    "recording": check_recording,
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
