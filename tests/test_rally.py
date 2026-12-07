"""Playing catch: which grabs count as catches, and when a rally ends."""

import pytest

from conftest import connect, disconnect
from server.game import WORLD, Game
from server.rally import MIN_FLIGHT
from server.store import Store

DT = 1 / 60
X = 1600
# Long enough to count, short enough to still be in the air after a lob.
FLIGHT = int(MIN_FLIGHT / DT) + 2


@pytest.fixture
def store(tmp_path):
    store = Store(tmp_path / "postcards.sqlite3")
    yield store
    store.close()


@pytest.fixture
def game(store):
    game = Game(store)
    for side in ("left", "right"):
        connect(game, side)
    return game


def grab(game, side):
    return game.handle(side, {"type": "grab"})["ok"]


def lob(game, side, steps=FLIGHT):
    """`side` takes the toy and tosses it high, then it flies for `steps` steps."""
    assert grab(game, side)
    game.handle(side, {"type": "throw", "x": X, "y": -200, "vx": 0, "vy": -300})
    fly(game, steps)


def fly(game, steps):
    for _ in range(steps):
        game.step_world(DT)


def land(game):
    for _ in range(600):
        if not game.toy.in_flight:
            return
        game.step_world(DT)
    raise AssertionError("The toy never landed")


def rally(game):
    return game.snapshot()["rally"]


def test_catching_a_partners_throw_in_the_air_starts_a_streak(game):
    lob(game, "left")
    assert grab(game, "right")
    assert rally(game)["streak"] == 1
    lob(game, "right")
    assert grab(game, "left")
    assert rally(game)["streak"] == 2


def test_the_rally_ends_when_the_toy_touches_the_ground(game):
    for side, partner in (("left", "right"), ("right", "left"), ("left", "right")):
        lob(game, side)
        grab(game, partner)
    lob(game, "right")
    land(game)
    game.step_world(DT)
    assert rally(game)["streak"] == 0
    end = rally(game)["end"]
    assert end["serial"] == 1 and end["streak"] == 3
    assert end["x"] == pytest.approx(game.toy.x)


def test_a_toy_that_bounced_is_picked_up_not_caught(game):
    grab(game, "left")
    game.handle("left", {"type": "throw", "x": X, "y": -200, "vx": 0, "vy": 600})
    for _ in range(600):
        game.step_world(DT)
        if not game.toy.in_flight and game.toy.y < 0:
            break
    assert game.toy.y < 0, "It should be bouncing back up"
    grab(game, "right")
    assert rally(game)["streak"] == 0


def test_catching_your_own_throw_ends_the_rally(game):
    lob(game, "left")
    grab(game, "right")
    lob(game, "right")
    grab(game, "right")
    assert rally(game)["streak"] == 0
    assert rally(game)["end"]["streak"] == 1


def test_a_quick_hand_off_neither_scores_nor_ends_the_rally(game):
    lob(game, "left")
    grab(game, "right")
    lob(game, "right", steps=int(MIN_FLIGHT / DT) - 2)
    assert grab(game, "left")
    assert rally(game)["streak"] == 1
    lob(game, "left", steps=int(MIN_FLIGHT / DT) - 2)
    assert grab(game, "left")
    assert rally(game)["streak"] == 1


def test_letting_go_without_a_throw_is_a_pass(game):
    grab(game, "left")
    game.handle("left", {"type": "hold", "x": X, "y": -300})
    game.toy.let_go("left")
    fly(game, FLIGHT)
    grab(game, "right")
    assert rally(game)["streak"] == 1


def test_a_throw_still_counts_when_its_thrower_has_gone(game):
    lob(game, "left", steps=0)
    disconnect(game, "left")
    fly(game, FLIGHT)
    grab(game, "right")
    assert rally(game)["streak"] == 1


def test_a_holder_who_disconnects_mid_air_drops_a_catchable_pass(game):
    lob(game, "left")
    grab(game, "right")
    game.handle("right", {"type": "hold", "x": X, "y": -300})
    disconnect(game, "right")
    fly(game, FLIGHT)
    grab(game, "left")
    assert rally(game)["streak"] == 2


def test_setting_the_toy_down_ends_the_rally(game):
    lob(game, "left")
    grab(game, "right")
    game.handle("right", {"type": "hold", "x": X, "y": 0})
    game.toy.let_go("right")
    game.step_world(DT)
    assert rally(game)["streak"] == 0


def test_holding_the_toy_for_a_long_time_keeps_the_rally(game):
    lob(game, "left")
    grab(game, "right")
    for _ in range(5 * 60):
        game.handle("right", {"type": "hold", "x": X, "y": -100})
        game.step_world(DT)
    assert rally(game)["streak"] == 1


def test_whatever_the_dog_drops_is_no_pass(game):
    game.toy.grab("dog")
    game.toy.hold("dog", X, -300)
    game.toy.let_go("dog")
    fly(game, FLIGHT)
    grab(game, "right")
    assert rally(game)["streak"] == 0


def test_the_best_streak_is_kept_across_restarts(game, store):
    for side, partner in (("left", "right"), ("right", "left")):
        lob(game, side)
        grab(game, partner)
    lob(game, "left")
    land(game)
    game.step_world(DT)
    assert rally(game)["end"]["newBest"] is True
    assert rally(game)["best"] == 2

    again = Game(store)
    for side in ("left", "right"):
        connect(again, side)
    assert rally(again)["best"] == 2
    lob(again, "left")
    grab(again, "right")
    lob(again, "right")
    land(again)
    again.step_world(DT)
    end = rally(again)["end"]
    assert end == {**end, "streak": 1, "best": 2, "newBest": False}


def test_a_rally_nobody_caught_leaves_no_end(game):
    lob(game, "left")
    land(game)
    game.step_world(DT)
    assert rally(game)["end"]["serial"] == 0
