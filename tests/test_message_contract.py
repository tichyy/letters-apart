"""What the server sends the client: one real example of every kind of message.

tests/fixtures/messages.json is the contract: this test checks that the server still
sends messages of the shapes in it, and client/tests/message-contract.test.mjs checks
them against protocol.ts. After an intended protocol change, regenerate it with:

    uv run python -m tests.test_message_contract
"""

import json
import tempfile
from pathlib import Path
from types import SimpleNamespace

from server import closes
from server.game import WORLD, Game
from server.store import Store

FIXTURE = Path(__file__).parent / "fixtures" / "messages.json"
REQUEST_ID = "0123456789abcdef0123456789abcdef"


def examples() -> dict:
    """Play a short game and keep the first message of each kind sent or answered."""
    with tempfile.TemporaryDirectory() as folder:
        store = Store(Path(folder) / "postcards.sqlite3")
        game = Game(store)
        sent: dict[str, dict] = {}

        def keep(message: dict | None) -> None:
            if message is not None:
                sent.setdefault(message["type"], message)

        for side in ("left", "right"):
            game.peers[side] = SimpleNamespace(send=keep, token="token")
        keep(game.welcome("left"))
        game.step(1 / WORLD["tickRate"])
        keep(game.snapshot())

        def act(side: str, message: dict, x: float | None = None) -> None:
            if x is not None:
                game.players[side].x = x
            keep(game.respond(side, message, "token"))

        act("left", {"type": "interact"}, WORLD["desks"]["left"])
        act("left", {"type": "write", "body": "Ahoj!", "requestId": REQUEST_ID})
        act("left", {"type": "interact"}, WORLD["mailboxes"]["right"])
        act("right", {"type": "interact"}, WORLD["mailboxes"]["right"])
        act("right", {"type": "gallery", "page": 0}, WORLD["desks"]["right"])
        act("left", {"type": "write", "body": "Zase."}, WORLD["desks"]["left"])
        act("left", {"type": "drop"})
        act("left", {"type": "say", "text": "Ahoj!", "requestId": REQUEST_ID})
        act("left", {"type": "draft", "text": "Ah"})
        keep(game.chat.sync())  # Sent by app.py on joining: here, with a line in it.
        act("left", {"type": "grab", "requestId": "1"})
        act("left", {"type": "teleport", "requestId": REQUEST_ID})
        keep({"type": "occupied"})  # Sent by app.py, before it closes the socket.
        store.close()
    return {
        "messages": sorted(sent.values(), key=lambda message: message["type"]),
        "closes": {name: list(getattr(closes, name)) for name in ("SIGN_IN", "RESYNC", "REPLACED")},
    }


def shape(value):
    """What the client can rely on: the keys and kinds of value, not the values."""
    if isinstance(value, dict):
        return {key: shape(item) for key, item in value.items()}
    if isinstance(value, list):
        return [shape(value[0])] if value else []
    return "number" if type(value) in (int, float) else type(value).__name__


def test_the_server_sends_messages_shaped_as_in_the_shared_fixture():
    fixture = json.loads(FIXTURE.read_text())
    actual = examples()
    assert shape(actual["messages"]) == shape(fixture["messages"])
    assert actual["closes"] == fixture["closes"]


def test_the_fixture_has_every_kind_of_message_the_client_handles():
    kinds = {message["type"] for message in examples()["messages"]}
    assert kinds == {
        "welcome", "state", "chat", "said", "draft", "compose", "written", "dropped",
        "mailbox", "gallery", "mailbox_used", "delivered", "grabbed", "error", "occupied",
    }


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(examples(), indent=2, ensure_ascii=False) + "\n")
