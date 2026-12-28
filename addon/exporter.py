"""Runs the exporter, which reads the recording and the game's own files."""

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


def run(recording: Path, cache: Path, output: Path, node: str = "", area: int = 0) -> None:
    """Writes output.json and output.bin."""
    options = ["--cache", str(cache), "--output", str(output)]
    if area:
        options += ["--area", str(area)]
    _call(node, recording, *options)


def list_areas(recording: Path, node: str = "") -> list[dict]:
    """When each area is, and who was fought there. Quick, as it skips the game's files."""
    return json.loads(_call(node, recording, "--list"))


def _call(node: str, recording: Path, *options: str) -> str:
    """What the exporter prints."""
    if not SCRIPT.is_file():
        raise ExportError("The add-on is incomplete: exporter.mjs is missing. Run npm run build")
    command = [find_node(node), str(SCRIPT), str(recording), *options]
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
        raise ExportError("Reading the recording took too long") from None
    except OSError as error:
        raise ExportError(f"Node.js couldn't be started: {error}") from None
    if result.returncode != 0:
        lines = result.stderr.strip().splitlines()
        raise ExportError(lines[-1] if lines else "Reading the recording failed")
    if result.stderr:
        # Models it had to skip.
        print(result.stderr)
    return result.stdout
