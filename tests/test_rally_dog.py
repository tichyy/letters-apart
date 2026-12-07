"""The dog while the players play catch: never left out, never quite catching it."""

import pytest

from conftest import connect, disconnect
from server.dog import CHASE, FOLLOW, PROWL, PROWL_DISTANCE
from server.game import Game
from server.rally import MIN_FLIGHT
from server.store import Store

DT = 1 / 60
FLIGHT = int(MIN_FLIGHT / DT) + 3


@pytest.fixture
def game(tmp_path):
    store = Store(tmp_path / "postcards.sqlite3")
    game = Game(store)
    connect(game, "left")
    connect(game, "right")
    game.players["left"].x = 400
    game.players["right"].x = 600
    run(game, 240)  # The dog settles behind its owner, greeting done.
    yield game
    store.close()


def run(game, frames, each=None):
    for _ in range(frames):
        game.step(DT)
        if each:
            each()


def grab(game, side):
    assert game.handle(side, {"type": "grab"})["ok"]


def toss(game, side):
    """`side` passes it towards the other player."""
    toward = 1 if side == "left" else -1
    grab(game, side)
    x = game.players[side].x
    game.handle(side, {"type": "throw", "x": x, "y": -30, "vx": 300 * toward, "vy": -400})


def pass_to(game, side, partner, frames=FLIGHT):
    toss(game, side)
    run(game, frames)
    grab(game, partner)


def jumps(game, frames):
    """How many times the dog leaves the ground in the next `frames` steps."""
    count = 0
    for _ in range(frames):
        grounded = game.dog.y == 0 and game.dog.vy == 0
        game.step(DT)
        if grounded and game.dog.vy < 0:
            count += 1
    return count


def test_a_catch_keeps_it_in_the_game_beside_whoever_has_the_toy(game):
    pass_to(game, "left", "right")
    run(game, 3 * 60)
    assert game.dog.mode == PROWL and game.snapshot()["dog"]["fetching"]
    assert abs(game.dog.x - game.players["right"].x) == pytest.approx(PROWL_DISTANCE, abs=1)
    assert not game.dog.sitting


def test_it_follows_the_holder_about(game):
    pass_to(game, "left", "right")
    game.players["right"].x = 900
    run(game, 4 * 60)
    assert abs(game.dog.x - 900) == pytest.approx(PROWL_DISTANCE, abs=1)


def test_it_bounces_while_it_waits_for_the_next_pass(game):
    pass_to(game, "left", "right")
    run(game, 60)
    assert jumps(game, 6 * 60) >= 3


def test_each_pass_sets_it_chasing_again_and_it_leaps_once_and_falls_short(game):
    pass_to(game, "left", "right")
    run(game, 3 * 60)
    # Standing ready, not mid-bounce: then it can't miss its chance.
    for _ in range(10 * 60):
        if game.dog.grounded and game.dog.hop_in > 1:
            break
        # Its holder's hand stays on it, as a real one does (silent, it would be dropped).
        game.handle("right", {"type": "hold", "x": 600, "y": -30})
        game.step(DT)
    toss(game, "right")
    # Each leap made while chasing: the toy's height as it left the ground, and its top.
    leaps = []
    for frame in range(3 * 60):
        if frame == FLIGHT:
            grab(game, "left")
            assert game.rally.streak == 2
        chasing = game.dog.mode == CHASE
        grounded = game.dog.y == 0 and game.dog.vy == 0
        game.step(DT)
        if frame < FLIGHT:
            assert game.dog.mode == CHASE and game.toy.holder is None
        if chasing and grounded and game.dog.vy < 0:
            leaps.append({"toy": -game.toy.y, "top": 0.0, "up": True})
        if leaps and leaps[-1]["up"]:
            leaps[-1]["top"] = max(leaps[-1]["top"], -game.dog.y)
            leaps[-1]["up"] = game.dog.y < 0
    assert len(leaps) == 1
    # Never up to where the toy was when it leapt.
    assert 0 < leaps[0]["top"] < leaps[0]["toy"]
    assert game.dog.mode == PROWL


def test_a_dropped_pass_is_its_own(game):
    pass_to(game, "left", "right")
    run(game, 60)
    toss(game, "right")
    run(game, 10 * 60)
    assert game.rally.streak == 0
    assert game.dog.mode == "wait"
    assert abs(game.toy.x - game.players["right"].x) < 60


def test_catching_your_own_throw_sends_it_back_to_its_owner(game):
    pass_to(game, "left", "right")
    run(game, 60)
    pass_to(game, "right", "right")
    game.step(DT)
    assert game.rally.streak == 0
    assert game.dog.mode == FOLLOW


def test_a_holder_who_leaves_drops_the_toy_and_it_goes_after_it(game):
    pass_to(game, "left", "right")
    run(game, 60)
    game.handle("right", {"type": "hold", "x": 600, "y": -80})
    disconnect(game, "right")
    run(game, 30)
    assert game.dog.mode == CHASE


def test_with_no_rally_it_fetches_without_leaping(game):
    toss(game, "left")
    assert jumps(game, 2 * 60) == 0
