"""What the catalogue offers for scenarios, besides importing something."""

from .. import catalog

LARGE = 1.5


def draw_actions(layout, entry: catalog.Entry, animations: str) -> None:
    """Buttons for what can be done with an entry."""
    column = layout.column()
    column.scale_y = LARGE
    if entry.kind == "place":
        operator = column.operator("runescape.new_map", text=f"Open {entry.label}", icon="WORLD")
        operator.name = entry.label
        operator.x, operator.y = entry.tile
    elif entry.kind == "npc":
        operator = column.operator(
            "runescape.add_character", text="Add to the Scenario", icon="USER"
        )
        operator.kind, operator.npc = "npc", entry.id
    elif entry.kind == "scenery":
        operator = column.operator("runescape.place_object", icon="MESH_CUBE")
        operator.number, operator.name, operator.animations = entry.id, entry.label, animations
    elif entry.kind == "item" and catalog.loaded().is_wearable(entry.id):
        operator = column.operator("runescape.wear", icon="MOD_CLOTH")
        operator.number = entry.id
