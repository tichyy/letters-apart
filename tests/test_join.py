"""Joining, leaving, and what a connection sends, as the game referees them."""

import pytest

from conftest import connect, disconnect
from server.closes import REPLACED
from server.game import MAX_MESSAGE_SIZE, Game, Peer
from server.store import Store


@pytest.fixture
def game(tmp_path):
    store = Store(tmp_path / "join.sqlite3")
    yield Game(store)
    store.close()


def test_joining_greets_with_the_world_then_the_chat(game):
    sent = []
    connect(game, "left", send=sent.append)
    assert [message["type"] for message in sent] == ["welcome", "chat"]
    assert sent[0]["side"] == "left"
    assert game.snapshot()["players"][0]["connected"]


def test_another_tab_cannot_take_an_occupied_home(game):
    first = connect(game, "left")
    assert not game.join("left", Peer(socket=None, token="other-tab-token-12"))
    assert game.peers["left"] is first and first.closing is None


def test_its_signed_in_owner_may_move_the_home_to_a_new_window(game):
    first = connect(game, "left")
    second = Peer(socket=None, token="other-tab-token-12")
    assert game.join("left", second, may_replace=True)
    assert first.closing == REPLACED
    assert game.authorised("left", second.token)
    assert not game.authorised("left", first.token)


def test_the_same_tab_reconnecting_takes_over_its_old_connection(game):
    first = connect(game, "left")
    connect(game, "left")
    assert first.closing == (1000, "Reconnected.")


def test_an_old_connection_ending_late_leaves_the_new_one_alone(game):
    first = connect(game, "left")
    second = connect(game, "left")
    game.leave("left", first)
    assert game.peers["left"] is second
    assert not game.receive("left", first, '{"type": "read", "id": 1}')
    disconnect(game, "left")
    assert not game.snapshot()["players"][0]["connected"]


def test_what_a_connection_sends_is_answered_on_it(game):
    sent = []
    peer = connect(game, "left", send=sent.append)
    sent.clear()
    assert game.receive("left", peer, "not json")
    assert game.receive("left", peer, "[]")
    assert game.receive("left", peer, '{"type": "teleport", "requestId": "r"}')
    assert sent == [
        {"type": "error", "message": "Invalid message."},
        {"type": "error", "message": "Invalid message."},
        {"type": "error", "message": "Unknown action.", "requestId": "r"},
    ]


def test_a_message_too_large_ends_the_connection(game):
    peer = connect(game, "left")
    assert not game.receive("left", peer, " " * (MAX_MESSAGE_SIZE + 1))
    assert peer.closing == (1009, "Message too large.")
