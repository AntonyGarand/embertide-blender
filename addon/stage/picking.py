"""Operators that wait for a click on the map."""

from bpy.props import IntProperty, IntVectorProperty
from bpy_extras import view3d_utils
from mathutils import Vector

from ..meshes import LOC
from . import drawing
from .characters import find_character
from .stage_map import PLANES, Tile, has_map, loc_at, map_of

NAVIGATION = {"MIDDLEMOUSE", "WHEELUPMOUSE", "WHEELDOWNMOUSE", "TRACKPADPAN", "TRACKPADZOOM"}
NOWHERE = (-1, -1, 0)
# Things in front of what is wanted, like characters, before it gives up.
MAX_HITS = 20
# In metres, to go on behind what was hit.
STEP = 0.001


class PickOperator:
    """
    Lets the user point at something in the 3D view. Scripts give it to `execute` as a
    property instead. The operators have to have one, `is_given` and `pick`.
    """

    hint = "Click on the map"

    @classmethod
    def poll(cls, context):
        return has_map(context.scene) and context.mode == "OBJECT"

    @property
    def is_given(self) -> bool:
        raise NotImplementedError

    def pick(self, context, hit) -> list[Tile]:
        """Notes what was pointed at, and returns the tiles to mark."""
        raise NotImplementedError

    def invoke(self, context, event):
        if self.is_given:
            return self.execute(context)
        if not context.area or context.area.type != "VIEW_3D":
            self.report({"ERROR"}, "Point at the map in a 3D view")
            return {"CANCELLED"}
        # The button is in another part of the same view.
        self._region = next(region for region in context.area.regions if region.type == "WINDOW")
        self._area = context.area
        context.workspace.status_text_set(f"{self.hint}.  Esc or right click: cancel")
        context.window.cursor_modal_set("CROSSHAIR")
        context.window_manager.modal_handler_add(self)
        return {"RUNNING_MODAL"}

    def modal(self, context, event):
        self._area.tag_redraw()
        if event.type in {"ESC", "RIGHTMOUSE"}:
            self._stop(context)
            return {"CANCELLED"}
        if event.type in NAVIGATION or event.alt:
            return {"PASS_THROUGH"}
        if event.type == "MOUSEMOVE":
            drawing.mark(self._point(context, event))
        elif event.type == "LEFTMOUSE" and event.value == "PRESS":
            self._point(context, event)
            if self.is_given:
                self._stop(context)
                return self.execute(context)
        return {"RUNNING_MODAL"}

    def highest(self, context) -> int:
        """Floor above which there is nothing to point at."""
        return PLANES - 1

    def _stop(self, context) -> None:
        drawing.mark([])
        context.workspace.status_text_set(None)
        context.window.cursor_modal_restore()

    def _point(self, context, event) -> list[Tile]:
        region = self._region
        mouse = Vector((event.mouse_x - region.x, event.mouse_y - region.y))
        if not (0 <= mouse.x < region.width and 0 <= mouse.y < region.height):
            return []
        view = self._area.spaces.active.region_3d
        origin = view3d_utils.region_2d_to_origin_3d(region, view, mouse)
        direction = view3d_utils.region_2d_to_vector_3d(region, view, mouse)
        return self.pick(context, find_hit(context, origin, direction, self.highest(context)))


class Hit:
    """A point on the map: where it is, and of what."""

    def __init__(self, location: Vector, thing=None, face: int = -1):
        self.location = location
        self.thing = thing
        self.face = face

    @property
    def loc(self) -> int:
        """Number of the map's object; -1 if it is none."""
        thing = self.thing
        if thing and self.face != -1 and LOC in thing.data.attributes:
            return thing.data.attributes[LOC].data[self.face].value
        while thing:
            if LOC in thing:
                return thing[LOC]
            thing = thing.parent
        return -1


def find_hit(context, origin: Vector, direction: Vector, highest: int) -> Hit | None:
    """What of the map is there, looking through characters and floors that are too high."""
    stage_map = map_of(context.scene)
    depsgraph = context.evaluated_depsgraph_get()
    start = origin
    for _ in range(MAX_HITS):
        is_hit, location, _, face, thing, _ = context.scene.ray_cast(depsgraph, start, direction)
        if not is_hit:
            break
        if not find_character(thing) and stage_map.tile_at(location).plane <= highest:
            return Hit(location, thing.original, face)
        start = location + direction * STEP
    if direction.z >= 0:
        return None
    # Where the ground would be, for a map without any.
    return Hit(origin - direction * (origin.z / direction.z))


class TileOperator(PickOperator):
    """One that needs a tile."""

    tile: IntVectorProperty(
        name="Tile",
        description="Its x, y and plane in the world",
        size=3,
        default=NOWHERE,
        options={"SKIP_SAVE"},
    )

    @property
    def is_given(self) -> bool:
        return self.tile[0] >= 0

    def pick(self, context, hit: Hit | None) -> list[Tile]:
        stage_map = map_of(context.scene)
        self.tile = NOWHERE
        if hit:
            tile = stage_map.tile_at(hit.location)
            if stage_map.contains(tile):
                self.tile = tile
                return [tile]
        return []


class LocOperator(PickOperator):
    """One that needs an object of the map."""

    loc: IntProperty(
        name="Object", description="Its number on the map", default=-1, options={"SKIP_SAVE"}
    )

    @property
    def is_given(self) -> bool:
        return self.loc >= 0

    def pick(self, context, hit: Hit | None) -> list[Tile]:
        self.loc = hit.loc if hit else -1
        if self.loc < 0:
            return []
        *_, x, y, plane, width, depth = loc_at(context.scene, self.loc)
        return [Tile(x + i, y + j, plane) for i in range(width) for j in range(depth)]
