"""Grabbing, holding and throwing the toy, as the server referees it."""

import math
from types import SimpleNamespace

import pytest

from server.game import WORLD, Game, Peer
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


def test_grabbing_in_reach_holds_the_toy_for_everyone_to_see(game):
    assert grab(game, "left") == {"type": "grabbed", "ok": True}
    assert game.toy.holder == "left"
    assert game.snapshot()["toy"]["holder"] == "left"
    assert game.snapshot()["toy"]["frame"] == HELD_FRAME
    assert grab(game, "left") == {"type": "grabbed", "ok": True}  # Asking again is fine.


def test_the_toy_can_be_grabbed_from_anywhere(game):
    game.players["left"].x = WORLD["maxX"]
    game.players["left"].y = -150
    assert grab(game, "left") == {"type": "grabbed", "ok": True}


def test_the_first_grab_wins_until_the_toy_is_let_go(game):
    assert grab(game, "left")["ok"]
    assert grab(game, "right") == {"type": "grabbed", "ok": False}
    game.handle("left", {"type": "throw", "x": START, "y": -10, "vx": 0, "vy": 0})
    assert game.toy.holder is None
    assert grab(game, "right")["ok"]


def test_holding_moves_the_toy_anywhere_in_the_world_but_only_for_the_holder(game):
    grab(game, "left")
    game.handle("left", {"type": "hold", "x": START - 20, "y": -30})
    assert (game.toy.x, game.toy.y) == (START - 20, -30)
    game.handle("right", {"type": "hold", "x": START + 20, "y": -5})
    assert (game.toy.x, game.toy.y) == (START - 20, -30)
    game.handle("left", {"type": "hold", "x": START + 1000, "y": -300})
    assert (game.toy.x, game.toy.y) == (START + 1000, -300)
    # Kept inside the world.
    game.handle("left", {"type": "hold", "x": -500, "y": -30})
    assert game.toy.x == WORLD["minX"]
    # Never under the ground.
    game.handle("left", {"type": "hold", "x": START - 20, "y": 30})
    assert game.toy.y == 0


def test_holding_while_walking_keeps_up_and_the_toy_does_not_fall(game):
    grab(game, "left")
    for _ in range(120):
        game.players["left"].x += WORLD["speed"] * DT
        game.handle("left", {"type": "hold", "x": game.players["left"].x + 30, "y": -40})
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
    landed = False
    while game.toy.holder is None:  # Until the dog fetches it.
        game.step(DT)
        assert game.toy.x == START - 10 or game.toy.holder == "dog"
        landed = landed or game.toy.y == 0
    assert landed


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


def test_grabs_and_throws_apply_at_once_without_waiting_for_movement(game):
    for seq in range(1, 31):
        game.receive_inputs("left", {"inputs": [{"seq": seq, "direction": 1}]}, None)
    assert grab(game, "left") == {"type": "grabbed", "ok": True}
    game.handle("left", {"type": "throw", "x": START, "y": -30, "vx": 300, "vy": -300})
    assert game.toy.holder is None and game.toy.vx == 300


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
        # Let go by leaving too, which (unlike a throw) sends no dog after it.
        del game.peers["right"]
        game.stop("right")
        assert game.toy.holder is None, attempt
        game.peers["left"] = SimpleNamespace(send=lambda message: None)
        game.peers["right"] = SimpleNamespace(send=lambda message: None)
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


def test_a_new_game_starts_with_the_toy_free_to_grab(tmp_path):
    store = Store(tmp_path / "home.sqlite3")
    game = Game(store)
    assert game.handle("left", {"type": "grab"}) == {"type": "grabbed", "ok": True}
    store.close()


def test_the_answer_to_a_grab_names_the_grab_it_answers(game):
    assert game.handle("left", {"type": "grab", "id": 7}) == {
        "type": "grabbed", "ok": True, "id": 7,
    }
    assert game.handle("right", {"type": "grab", "id": "x"}) == {
        "type": "grabbed", "ok": False,
    }


def test_toy_clicks_have_a_budget_of_their_own(game):
    peer = Peer(socket=None, token="t")
    taken = sum(peer.allow(kind) for _ in range(100) for kind in ("grab", "throw"))
    assert 15 <= taken <= 30
    # Clicking away at the toy never stops postcards and the rest getting through.
    assert sum(peer.allow("interact") for _ in range(30)) == 20


def test_grabs_over_budget_are_refused_so_the_hand_lets_go(game):
    for attempt in range(5):  # However long the clicking goes on.
        assert game.refuse("left", {"type": "grab", "id": attempt}) == {
            "type": "grabbed", "ok": False, "id": attempt,
        }
        assert game.toy.holder is None


def test_a_throw_over_budget_still_lets_go_of_the_toy(game):
    assert grab(game, "left")["ok"]
    assert game.refuse("left", {"type": "throw", "x": 1, "y": 0, "vx": 0, "vy": 0}) is None
    assert game.toy.holder is None
    # Someone else's stray throw over budget leaves the toy where it is.
    assert grab(game, "right")["ok"]
    game.refuse("left", {"type": "throw"})
    assert game.toy.holder == "right"


def test_other_messages_over_budget_ask_to_slow_down(game):
    assert game.refuse("left", {"type": "hold"}) is None
    assert game.refuse("left", {"type": "write", "requestId": "r"}) == {
        "type": "error", "message": "Slow down a little.", "requestId": "r",
    }
