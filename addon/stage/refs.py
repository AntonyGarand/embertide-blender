"""Fields for things from the catalogue: they hold a name and a number, "Goblin (3029)"."""

import re

from bpy.props import StringProperty

from .. import catalog

ANIMATION = "animation"
NOTHING = -1
# More than anyone looks through while typing.
MAX_SUGGESTIONS = 100
_NUMBER = re.compile(r"^(?:.*\()?(\d+)\)?$")


def number_of(text: str) -> int:
    match = _NUMBER.match(text.strip())
    return int(match[1]) if match else NOTHING


def describe(kind: str, number: int) -> str:
    """What to put in a field for something."""
    if number == NOTHING:
        return ""
    content = catalog.loaded()
    found = content and (
        content.animation(number) if kind == ANIMATION else content.get(kind, number)
    )
    return f"{found.label} ({number})" if found else str(number)


def reference(kind: str, attribute: str, name: str, description: str = "", changed=None):
    """
    A text field that suggests what is in the catalogue. It takes a number or part of a
    name as well, and makes a whole reference of it. `attribute` is what it is called in
    its owner, and `changed` gets called with that once there is something else in it.
    """

    def search(owner, context, text):
        return [
            (f"{entry.label} ({entry.id})", getattr(entry, "internal_name", ""))
            for entry in _find(kind, owner, text)
        ]

    def update(owner, context):
        text = getattr(owner, attribute)
        complete = _complete(kind, owner, text)
        if complete != text:
            # Comes back here with the whole reference.
            setattr(owner, attribute, complete)
        elif changed:
            changed(owner, context)

    return StringProperty(
        name=name,
        description=f"{description or name}. Type a name or an ID; empty for the usual",
        search=search,
        search_options={"SUGGESTION"},
        update=update,
    )


def _find(kind: str, owner, text: str) -> list:
    content = catalog.loaded()
    if not content:
        return []
    if kind == ANIMATION:
        found = content.search_animations(text, owner.get_skeleton(content))
    else:
        found = content.search(kind, text)
    return found[:MAX_SUGGESTIONS]


def _complete(kind: str, owner, text: str) -> str:
    text = text.strip()
    if not text or not catalog.loaded():
        return text
    number = number_of(text)
    if number != NOTHING:
        return describe(kind, number)
    found = _find(kind, owner, text)
    return describe(kind, found[0].id) if found else ""
