"""Server and client must clean chat lines alike, or a line shows one way as it is
typed and another once it is said.

tests/fixtures/chat.json is the contract: this test checks server/chat.py against it,
and client/tests/chat.test.mjs checks client/src/chat.ts against it. After an
intended change to cleaning, regenerate it with:

    uv run python -m tests.test_chat_parity
"""

import json
import re
from pathlib import Path

from server.chat import CHAT, clean

FIXTURE = Path(__file__).parent / "fixtures" / "chat.json"


def cases() -> list[str]:
    """Czech, emoji, combining marks, every kind of whitespace, and the width limit."""
    return [
        "Ahoj, jak se máš? Čau 👋\tŽluťoučký\n",
        "č",
        *(f"a{space}b" for space in CHAT["whitespace"]),
        "m" * 120,
        "x" * 200,
        "i" * 400,
        "i" * 299 + "m",
    ]


def test_server_cleaning_matches_the_shared_fixture():
    fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
    assert fixture == [[text, clean(text)] for text in cases()]


def test_every_character_python_takes_for_whitespace_is_shared():
    spaces = {chr(code) for code in range(0x110000) if re.match(r"\s", chr(code))}
    assert spaces <= set(CHAT["whitespace"])


if __name__ == "__main__":
    FIXTURE.write_text(
        json.dumps([[text, clean(text)] for text in cases()], ensure_ascii=False, indent=1) + "\n",
        encoding="utf-8",
    )
