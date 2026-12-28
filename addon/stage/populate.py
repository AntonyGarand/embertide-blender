"""Puts the NPCs of a place where the game has them."""

import re

import bpy
from bpy.props import BoolProperty, IntProperty

from .. import catalog
from ..exporter import ExportError
from . import updates
from .characters import characters_of, create_character, find_character
from .operators import UNDO, StageOperator
from .refs import describe
from .stage_map import StageMap, Tile, map_of

# Of a handle: which NPC of the place it is, so that it isn't added again.
SPAWN = "osrs_spawn"
# As far as most of them walk away.
WANDER_DISTANCE = 5
# These stay where they are.
STANDING = {"Bank", "Exchange", "Net", "Small Net", "Bait", "Lure", "Cage", "Harpoon", "Big Net"}
SWIMMING = re.compile(r"\b(duck|swan|fishing spot|shark|whirlpool)", re.IGNORECASE)
# The wiki is a tile or two off at times.
MAX_SHIFT = 2


class RUNESCAPE_OT_fill(StageOperator, bpy.types.Operator):
    """Add the NPCs that the game has here, from near to far"""

    bl_idname = "runescape.fill"
    bl_label = "Add the NPCs of This Place"
    bl_options = UNDO

    distance: IntProperty(
        name="Distance",
        description="In tiles from the selected character, or else from the 3D cursor",
        default=25,
        min=1,
        max=256,
    )
    most: IntProperty(
        name="At Most", description="More of them take longer to update", default=60, min=1, max=500
    )
    wander: BoolProperty(name="Walk Around", description="Like they do in the game", default=True)

    def invoke(self, context, event):
        return context.window_manager.invoke_props_dialog(self)

    def execute(self, context):
        try:
            content = catalog.get(context)
        except ExportError as error:
            self.report({"ERROR"}, str(error))
            return {"CANCELLED"}
        scene = context.scene
        stage_map = map_of(scene)
        chosen = find_character(context.object)
        middle = chosen.matrix_world.translation if chosen else scene.cursor.location
        center = stage_map.tile_at(middle)
        known = {tuple(handle.get(SPAWN, ())) for handle in characters_of(scene)}
        near = sorted(
            (max(abs(spawn.x - center.x), abs(spawn.y - center.y)), spawn)
            for spawn in content.spawns
            if stage_map.contains(Tile(*spawn[1:])) and spawn not in known
        )
        found = [spawn for distance, spawn in near if distance <= self.distance]
        with updates.paused():
            for spawn in found[: self.most]:
                self._add(scene, stage_map, content, spawn)
        context.view_layer.update()
        updates.request(scene)
        added = min(len(found), self.most)
        left_out = f", and left out {len(found) - added}" if len(found) > added else ""
        self.report({"INFO"}, f"Added {added} NPCs{left_out}")
        return {"FINISHED"}

    def _add(self, scene, stage_map: StageMap, content: catalog.Catalog, spawn) -> None:
        entry = content.get("npc", spawn.npc)
        swims = bool(SWIMMING.search(entry.name))
        wanted = Tile(*spawn[1:])
        tile = wanted if swims else _nearest_free(stage_map, wanted)
        handle = create_character(scene, stage_map, entry.label, tile or wanted)
        handle[SPAWN] = list(spawn)
        character = handle.osrs_character
        character.kind = "npc"
        character.npc = describe("npc", spawn.npc)
        character.is_out_of_step = True
        character.medium = "water" if swims else "land"
        # Without an animation to walk with, it isn't made to.
        can_walk = len(entry.animations) > 1 and (swims or tile is not None)
        stays = STANDING & {action for action, _ in entry.actions}
        character.wanders = WANDER_DISTANCE if self.wander and can_walk and not stays else 0


def _nearest_free(stage_map: StageMap, wanted: Tile) -> Tile | None:
    around = range(-MAX_SHIFT, MAX_SHIFT + 1)
    shifts = sorted(((x, y) for x in around for y in around), key=lambda s: s[0] ** 2 + s[1] ** 2)
    tiles = (Tile(wanted.x + x, wanted.y + y, wanted.plane) for x, y in shifts)
    return next(filter(stage_map.can_stand, tiles), None)


CLASSES = (RUNESCAPE_OT_fill,)
