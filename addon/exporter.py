"""Runs the exporter, which reads recordings and the game's own files."""

import json
import os
import shutil
import subprocess
from pathlib import Path

DEFAULT_CACHE = Path.home() / ".runelite" / "jagexcache" / "oldschool" / "LIVE"

SCRIPT = Path(__file__).with_name("exporter.mjs")
TIMEOUT_SECONDS = 600
# Blender is often started without the PATH of a shell.
NODE_LOCATIONS = (
    "C:/Program Files/nodejs/node.exe",
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
    "/usr/bin/node",
)


class ExportError(Exception):
    """Something the user can act on."""


def find_node(chosen: str) -> str:
    if chosen:
        if not Path(chosen).is_file():
            raise ExportError(f"Node.js isn't at {chosen}. Check the add-on's preferences")
        return chosen
    found = shutil.which("node") or next(
        (path for path in NODE_LOCATIONS if Path(path).is_file()), None
    )
    if not found:
        raise ExportError(
            "Node.js wasn't found. Install it from nodejs.org, "
            "or set where it is in the add-on's preferences"
        )
    return found


def export_recording(
    recording: Path, cache: Path, output: Path, node: str = "", area: int = 0
) -> None:
    """Writes what SceneData loads."""
    options = ["--area", str(area)] if area else []
    _call(node, "recording", recording, *_locations(cache, output), *options)


def export_asset(
    kind: str, number: int, animations: list[int], cache: Path, output: Path, node: str = ""
) -> None:
    """Writes what AssetData loads: one thing from the catalogue."""
    options = ["--animations", ",".join(map(str, animations))] if animations else []
    _call(node, "asset", kind, number, *_locations(cache, output), *options)


def export_place(
    title: str, x: int, y: int, size: int, is_flat: bool, cache: Path, output: Path, node: str = ""
) -> None:
    """Writes what SceneData loads: the map around a tile, without anyone in it."""
    options = ["--size", size, "--title", title, *(["--flat"] if is_flat else [])]
    _call(node, "place", x, y, *_locations(cache, output), *options)


def export_scenario(scenario: dict, cache: Path, output: Path, node: str = "") -> None:
    """Writes what SceneData loads: what someone made up, played by the rules of the game."""
    source = output.with_suffix(".scenario.json")
    source.write_text(json.dumps(scenario), encoding="utf-8")
    _call(node, "scenario", source, *_locations(cache, output))


def write_catalog(cache: Path, output: Path, node: str = "") -> None:
    """Writes a list of everything that can be imported. Takes some seconds."""
    _call(node, "catalog", *_locations(cache, output))


def list_areas(recording: Path, node: str = "") -> list[dict]:
    """When each area is, and who was fought there. Quick, as it skips the game's files."""
    return json.loads(_call(node, "areas", recording))


def _locations(cache: Path, output: Path) -> list:
    return ["--cache", cache, "--output", output]


def _call(node: str, *arguments) -> str:
    """What the exporter prints."""
    if not SCRIPT.is_file():
        raise ExportError("The add-on is incomplete: exporter.mjs is missing. Run npm run build")
    command = [find_node(node), str(SCRIPT), *map(str, arguments)]
    # Keeps a console window from popping up on Windows.
    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            encoding="utf-8",
            errors="replace",
            timeout=TIMEOUT_SECONDS,
            creationflags=flags,
        )
    except subprocess.TimeoutExpired:
        raise ExportError("Reading the files took too long") from None
    except OSError as error:
        raise ExportError(f"Node.js couldn't be started: {error}") from None
    if result.returncode != 0:
        lines = result.stderr.strip().splitlines()
        raise ExportError(lines[-1] if lines else "Reading the files failed")
    if result.stderr:
        # Models it had to skip.
        print(result.stderr)
    return result.stdout
