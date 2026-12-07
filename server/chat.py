"""Speech bubbles: short-lived chat lines and live drafts, kept in memory only.

Lines outlive a reload (the server re-sends the ones still showing) but not a
restart. Drafts are only what a player is typing right now.
"""

import json
import time
import unicodedata
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

CHAT = json.loads(
    (Path(__file__).resolve().parent.parent / "chat.json").read_text(encoding="utf-8")
)
# Each character the pixel font can draw, and its width in the font's pixels;
# tests/test_chat.py keeps these in step with the font.
WIDTHS = {
    character: int(width)
    for width, characters in CHAT["widths"].items()
    for character in characters
}
# Longer than any line a client sends (it cleans as you type), so a raw message
# this long is not from the game.
MAX_RAW_LENGTH = 4 * CHAT["maxWidth"] // min(WIDTHS.values())
# Every character either side takes for whitespace, shared with client/src/chat.ts.
SPACES = {ord(character): " " for character in CHAT["whitespace"]}


def clean(text: str) -> str:
    """Keep what the font can draw, with any whitespace as a plain space, up to the
    width limit. client/src/chat.ts cleans the same way while the player types."""
    text = unicodedata.normalize("NFC", text).translate(SPACES)
    kept, used = [], 0
    for character in text:
        width = WIDTHS.get(character)
        if width is None:
            continue
        if used + width > CHAT["maxWidth"]:
            break
        kept.append(character)
        used += width
    return "".join(kept)


def lifetime(text: str) -> float:
    """Seconds a line stays up: longer lines get longer to read."""
    limits = CHAT["lifetime"]
    return min(limits["max"], limits["base"] + limits["perCharacter"] * len(text)) / 1000


@dataclass
class Line:
    side: str
    id: str
    text: str
    expires: float


class Chat:
    def __init__(self, sides: tuple[str, ...], clock: Callable[[], float] = time.monotonic):
        self.clock = clock
        self.lines = {side: deque(maxlen=CHAT["lines"]) for side in sides}
        self.drafts = {side: "" for side in sides}

    def say(self, side: str, line_id: str, text: str) -> dict:
        """Commit a line; it replaces its speaker's draft."""
        lines = self.lines[side]
        expires = self.clock() + lifetime(text)
        # Lines leave in the order they were said: a short line stays up at least as
        # long as the longer one before it. client/src/chat.ts does the same.
        if lines:
            expires = max(expires, lines[-1].expires)
        line = Line(side, line_id, text, expires)
        lines.append(line)
        self.drafts[side] = ""
        return self.describe(line)

    def set_draft(self, side: str, text: str) -> bool:
        """What `side` is typing now. Returns whether it changed."""
        changed = text != self.drafts[side]
        self.drafts[side] = text
        return changed

    def sync(self) -> dict:
        """Everything still showing, for a player who just (re)connected."""
        now = self.clock()
        for lines in self.lines.values():
            while lines and lines[0].expires <= now:
                lines.popleft()
        return {
            "type": "chat",
            "lines": [self.describe(line) for lines in self.lines.values() for line in lines],
            "drafts": dict(self.drafts),
        }

    def describe(self, line: Line) -> dict:
        # Time left rather than a timestamp: the two clocks don't agree.
        remaining = max(0, round((line.expires - self.clock()) * 1000))
        return {"side": line.side, "id": line.id, "text": line.text, "remaining": remaining}
