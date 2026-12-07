"""The world both server and client simulate: world.json, shared with the client."""

import json
from pathlib import Path

WORLD = json.loads((Path(__file__).resolve().parent.parent / "world.json").read_text())
