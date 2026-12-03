"""Grabbing, holding and throwing the toy, as the server referees it."""

import math
from types import SimpleNamespace

import pytest

from server.game import GRAB_SLACK, HOLD_SLACK, WORLD, Game, Peer
from server.store import Store
from server.toy import HELD_FRAME, HELD_SILENCE, START_OFFSET

DT = 1 / 60
START = WORLD["desks"]["left"] + START_OFFSET


@pytest.fixture
def game(tmp_path):
    store = Store(tmp_path / "postcards.sqlite3")
    game = Game(store)
    for side in ("left", "right"):
        game.peers[side] = SimpleNamespace(send=lambda message: None)
    game.players["left"].x = START - 30
    game.players["right"].x = START + 30
    yield game
    store.close()


def grab(game, side):
    return game.handle(side, {"type": "grab"})


def center(game, side):
    player = game.players[side]
    return player.x, player.y - WORLD["reachHeight"] + WORLD["toyLift"]


def test_grabbing_in_reach_holds_the_toy_for_everyone_to_see(game):
    assert grab(game, "left") == {"type": "grabbed", "ok": True}
    assert game.toy.holder == "left"
    assert game.snapshot()["toy"]["holder"] == "left"
    assert game.snapshot()["toy"]["frame"] == HELD_FRAME
    assert grab(game, "left") == {"type": "grabbed", "ok": True}  # Asking again is fine.


def test_the_toy_out_of_reach_cannot_be_grabbed(game):
    game.players["left"].x = START - WORLD["toyReach"] - GRAB_SLACK - 10
    assert grab(game, "left") == {"type": "grabbed", "ok": False}
    assert game.toy.holder is None


def test_reach_is_from_the_body_so_a_jump_can_take_it_out_of_reach(game):
    game.players["left"].x = START
    game.players["left"].y = -150
    assert grab(game, "left")["ok"] is False
    game.players["left"].y = 0
    assert grab(game, "left")["ok"] is True


def test_the_first_grab_wins_until_the_toy_is_let_go(game):
    assert grab(game, "left")["ok"]
    assert grab(game, "right") == {"type": "grabbed", "ok": False}
    game.handle("left", {"type": "throw", "x": START, "y": -10, "vx": 0, "vy": 0})
    assert game.toy.holder is None
    assert grab(game, "right")["ok"]


def test_holding_moves_the_toy_within_reach_and_only_for_the_holder(game):
    grab(game, "left")
    game.handle("left", {"type": "hold", "x": START - 20, "y": -30})
    assert (game.toy.x, game.toy.y) == (START - 20, -30)
    game.handle("right", {"type": "hold", "x": START + 20, "y": -5})
    assert (game.toy.x, game.toy.y) == (START - 20, -30)
    # Far away: kept to the edge of reach, in that direction.
    game.handle("left", {"type": "hold", "x": START + 1000, "y": -30})
    cx, cy = center(game, "left")
    assert math.hypot(game.toy.x - cx, game.toy.y - cy) == pytest.approx(
        WORLD["toyReach"] + HOLD_SLACK
    )
    assert game.toy.x > cx
    # Never under the ground.
    game.handle("left", {"type": "hold", "x": START - 20, "y": 30})
    assert game.toy.y == 0


def test_holding_while_walking_keeps_up_and_the_toy_does_not_fall(game):
    grab(game, "left")
    for _ in range(120):
        game.players["left"].x += WORLD["speed"] * DT
        cx, _ = center(game, "left")
        game.handle("left", {"type": "hold", "x": cx + 30, "y": -40})
        game.step(DT)
    assert game.toy.x == pytest.approx(game.players["left"].x + 30)
    assert game.toy.y == -40 and game.toy.holder == "left"


def test_a_throw_flies_capped_to_the_maximum_speed(game):
    grab(game, "left")
    game.handle("left", {"type": "throw", "x": START, "y": -30, "vx": 3000, "vy": -4000})
    assert game.toy.holder is None
    assert math.hypot(game.toy.vx, game.toy.vy) == pytest.approx(WORLD["maxThrow"])
    assert game.toy.vx / game.toy.vy == pytest.approx(3000 / -4000)
    game.step(DT)
    assert game.toy.y < -30 and game.toy.x > START


def test_a_still_release_drops_the_toy_straight_down(game):
    grab(game, "left")
    game.handle("left", {"type": "throw", "x": START - 10, "y": -40, "vx": 0, "vy": 0})
    for _ in range(120):
        game.step(DT)
    assert game.toy.resting and game.toy.x == START - 10


def test_only_the_holder_can_throw(game):
    grab(game, "left")
    game.handle("right", {"type": "throw", "x": START, "y": -30, "vx": 500, "vy": -500})
    assert game.toy.holder == "left" and game.toy.vx == 0


@pytest.mark.parametrize(
    "message",
    [
        {"type": "hold", "x": "1", "y": 0},
        {"type": "hold", "x": float("nan"), "y": 0},
        {"type": "hold", "x": True, "y": 0},
        {"type": "hold", "x": 1},
        {"type": "throw", "x": 100, "y": 0, "vx": float("inf"), "vy": 0},
        {"type": "throw", "x": 100, "y": 0, "vx": 1e9, "vy": 0},
    ],
)
def test_invalid_positions_are_refused_and_change_nothing(game, message):
    grab(game, "left")
    before = (game.toy.x, game.toy.y, game.toy.holder)
    assert game.respond("left", message)["type"] == "error"
    assert (game.toy.x, game.toy.y, game.toy.holder) == before


def test_a_grab_waits_for_the_steps_taken_before_it(game):
    player = game.players["left"]
    player.x = START - WORLD["toyReach"] - GRAB_SLACK - 40
    for seq in range(1, 31):
        game.receive_inputs("left", {"inputs": [{"seq": seq, "direction": 1}]}, None)
    assert game.handle("left", {"type": "grab", "after": 30}) is None  # Queued.
    replies = []
    game.peers["left"] = SimpleNamespace(send=replies.append)
    for _ in range(40):
        game.step(DT)
    assert {"type": "grabbed", "ok": True} in replies


def test_a_holder_who_goes_silent_drops_it_but_a_still_hand_that_keeps_saying_so_does_not(game):
    grab(game, "left")
    game.handle("left", {"type": "hold", "x": START, "y": -30})
    for second in range(30):
        for _ in range(60):
            game.step(DT)
        game.handle("left", {"type": "hold", "x": START, "y": -30})
    assert game.toy.holder == "left"
    for _ in range(HELD_SILENCE * 60 + 1):
        game.step(DT)
    assert game.toy.holder is None
    for _ in range(60):
        game.step(DT)
    assert game.toy.resting  # It fell.


def test_disconnecting_drops_it_every_time_however_often_it_happens(game):
    for attempt in range(50):
        assert grab(game, "left")["ok"], attempt
        game.handle("left", {"type": "hold", "x": START, "y": -20 - attempt % 10})
        del game.peers["left"]
        game.stop("left")
        assert game.toy.holder is None, attempt
        assert grab(game, "right")["ok"], attempt  # Free for the other player at once.
        game.handle("right", {"type": "throw", "x": START, "y": -10, "vx": 0, "vy": 0})
        game.peers["left"] = SimpleNamespace(send=lambda message: None)
        for _ in range(30):
            game.step(DT)
    assert game.toy.holder is None


def test_holds_have_a_budget_of_their_own_and_go_quietly_over_it(game):
    peer = Peer(socket=None, token="t")
    taken = sum(peer.allow("hold") for _ in range(200))
    assert 30 <= taken <= 60
    assert peer.allow("grab")  # The general budget is untouched.
    from server.game import QUIET

    assert "hold" in QUIET


def test_a_player_at_home_can_reach_the_toy_where_it_starts(tmp_path):
    store = Store(tmp_path / "home.sqlite3")
    game = Game(store)
    # Without the server's slack: the client offers the grab only within strict reach.
    assert game.reach("left", game.toy.x, game.toy.y, 0) == (game.toy.x, game.toy.y)
    assert game.handle("left", {"type": "grab"}) == {"type": "grabbed", "ok": True}
    store.close()
