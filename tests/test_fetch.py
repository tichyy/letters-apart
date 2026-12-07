"""Playing fetch: the dog runs to the thrown toy, brings it back, drops it and waits."""

from types import SimpleNamespace

import pytest

from server.dog import DROP_DISTANCE, FETCH_SPEED, MOUTH, WAIT
from server.game import WORLD, Game
from server.store import Store
from server.toy import HELD_FRAME, Toy

DT = 1 / 60


@pytest.fixture
def game(tmp_path):
    store = Store(tmp_path / "postcards.sqlite3")
    game = Game(store)
    connect(game, "left")
    connect(game, "right")
    game.players["left"].x = 400
    game.players["right"].x = 600
    # Let the dog settle behind its owner, greeting done.
    run(game, 240)
    yield game
    store.close()


def connect(game, side):
    game.peers[side] = SimpleNamespace(send=lambda message: None)


def run(game, frames):
    for _ in range(frames):
        game.step(DT)


def run_until(game, done, limit=60 * 60):
    for frame in range(limit):
        if done():
            return frame
        game.step(DT)
    raise AssertionError("never happened")


def throw(game, side, x, y=-30, vx=0, vy=0):
    assert game.handle(side, {"type": "grab"})["ok"]
    game.handle(side, {"type": "throw", "x": x, "y": y, "vx": vx, "vy": vy})


def test_fetches_a_throw_and_brings_it_back_to_the_throwers_feet(game):
    left = game.players["left"]
    throw(game, "left", left.x + 20, vx=500, vy=-400)
    assert game.dog.fetching and game.snapshot()["dog"]["fetching"]
    # It hesitates, then runs faster than a player can.
    start = game.dog.x
    run(game, 9)
    assert game.dog.x == start
    top = 0.0
    while game.toy.holder != "dog":
        before = game.dog.x
        game.step(DT)
        top = max(top, abs(game.dog.x - before) / DT)
        # Only off the ground.
        assert game.toy.holder != "dog" or game.toy.vy == 0
    assert top == pytest.approx(WORLD["speed"] * FETCH_SPEED, rel=0.02)
    assert top > WORLD["speed"]
    assert game.snapshot()["toy"]["holder"] == "dog"
    run_until(game, lambda: game.toy.holder is None)
    # Dropped from its mouth at the thrower's feet; it sits and waits.
    run_until(game, lambda: game.toy.resting)
    assert abs(game.toy.x - left.x) == pytest.approx(DROP_DISTANCE - MOUTH, abs=2)
    run(game, 30)
    assert game.dog.sitting and game.dog.fetching
    assert game.dog.flip_x == (left.x < game.dog.x)  # Looking at them.


def test_waits_on_the_ground_until_the_toy_lands(game):
    # The same throw on its own: steps until it first touches down.
    alone = Toy(WORLD, 500, y=-200, vy=-600)
    falling = 0
    while alone.y < 0:
        alone.update(DT)
        falling += 1
    throw(game, "left", 500, y=-200, vx=0, vy=-600)
    assert run_until(game, lambda: game.toy.holder == "dog") >= falling


def test_fetches_for_the_other_player_too_and_brings_it_to_them(game):
    right = game.players["right"]
    throw(game, "right", right.x - 20, vx=-500, vy=-300)
    run_until(game, lambda: game.toy.holder == "dog")
    run_until(game, lambda: game.toy.holder is None)
    run_until(game, lambda: game.toy.resting)
    assert abs(game.toy.x - right.x) < DROP_DISTANCE
    assert game.dog.fetching_for == "right"


def test_fetches_for_the_other_player_while_its_owner_is_away(game):
    del game.peers["left"]
    game.stop("left")
    right = game.players["right"]
    throw(game, "right", right.x - 20, vx=-400, vy=-300)
    assert game.snapshot()["dog"]["fetching"]  # Shown at full strength.
    run_until(game, lambda: game.toy.holder == "dog")
    run_until(game, lambda: game.toy.resting and game.toy.holder is None)
    assert abs(game.toy.x - right.x) < DROP_DISTANCE


def test_carries_it_all_the_way_however_long_the_walk(game):
    # From the far left to the far right of the world: longer than the 10 s a
    # silent player may hold the toy before it drops.
    game.players["right"].x = WORLD["maxX"] - 50
    throw(game, "right", 300, vx=-200, vy=-100)
    run_until(game, lambda: game.toy.holder == "dog")
    frames = run_until(game, lambda: game.toy.holder is None)
    assert frames > 10 * 60
    assert abs(game.toy.x - game.players["right"].x) < DROP_DISTANCE + 5


def test_brings_it_to_its_owner_if_the_thrower_leaves(game):
    right = game.players["right"]
    throw(game, "right", right.x - 20, vx=-500, vy=-300)
    run_until(game, lambda: game.toy.holder == "dog")
    del game.peers["right"]
    game.stop("right")
    run_until(game, lambda: game.toy.holder is None)
    run_until(game, lambda: game.toy.resting)
    assert abs(game.toy.x - game.players["left"].x) < DROP_DISTANCE


def test_drops_it_where_it_stands_if_everyone_leaves(game):
    throw(game, "right", 650, vx=300, vy=-300)
    run_until(game, lambda: game.toy.holder == "dog")
    for side in ("left", "right"):
        del game.peers[side]
        game.stop(side)
    game.step(DT)
    assert game.toy.holder is None and not game.dog.fetching
    run_until(game, lambda: game.toy.resting)


def test_the_toy_in_its_mouth_cannot_be_grabbed(game):
    throw(game, "left", 450, vx=300)
    run_until(game, lambda: game.toy.holder == "dog")
    assert game.handle("right", {"type": "grab"}) == {"type": "grabbed", "ok": False}
    game.handle("right", {"type": "hold", "x": 900, "y": -10})
    assert game.toy.holder == "dog"


def test_snatched_back_before_it_gets_there_it_gives_up_and_follows(game):
    throw(game, "left", 450, vx=400, vy=-400)
    run(game, 20)
    assert game.handle("right", {"type": "grab"})["ok"]
    game.step(DT)
    assert not game.dog.fetching
    # Back to following its owner, once they set off.
    left = game.players["left"]
    for _ in range(240):
        game.receive_inputs("left", {"inputs": [{"seq": left.received + 1, "direction": 1}]}, None)
        game.step(DT)
    run(game, 120)
    assert left.x - game.dog.x == pytest.approx(52, abs=1)


def test_waits_20_seconds_then_goes_back_to_its_owner(game):
    left = game.players["left"]
    throw(game, "left", left.x + 20, vx=300)
    run_until(game, lambda: game.dog.mode == "wait")
    run(game, int((WAIT - 1) * 60))
    assert game.dog.fetching and game.dog.sitting
    run(game, 2 * 60)
    assert not game.dog.fetching


def test_picking_the_toy_up_keeps_it_waiting_and_another_throw_starts_again(game):
    left = game.players["left"]
    throw(game, "left", left.x + 20, vx=300)
    run_until(game, lambda: game.dog.mode == "wait")
    assert game.handle("left", {"type": "grab"})["ok"]
    for _ in range(int(WAIT + 5)):  # Held all this time: it keeps watching.
        game.handle("left", {"type": "hold", "x": left.x, "y": -30})
        run(game, 60)
    assert game.dog.mode == "wait"
    game.handle("left", {"type": "throw", "x": left.x, "y": -30, "vx": -400, "vy": -300})
    assert game.dog.mode == "chase"
    run_until(game, lambda: game.toy.holder == "dog")


def test_a_drop_right_by_it_is_still_fetched_and_brought_back(game):
    dog = game.dog
    throw(game, "left", dog.x + MOUTH, y=-5)
    run_until(game, lambda: game.toy.holder == "dog", limit=120)
    run_until(game, lambda: game.dog.mode == "wait")


def test_endless_snatching_never_leaves_it_stuck(game):
    for attempt in range(40):
        throw(game, "left", 450 + attempt % 7 * 30, vx=300, vy=-200)
        run(game, 5 + attempt % 30)
        if game.toy.holder == "dog":
            run_until(game, lambda: game.toy.holder is None)
        assert game.handle("right", {"type": "grab"})["ok"], attempt
        game.handle("right", {"type": "throw", "x": 600, "y": -10, "vx": 0, "vy": 0})
        if attempt % 3 == 0:
            game.handle("right", {"type": "grab"})
            game.handle("right", {"type": "throw", "x": 600, "y": -10, "vx": 0, "vy": 0})
    # Left alone, the last throw is fetched and brought back as usual.
    run_until(game, lambda: game.dog.mode == "wait")
    run_until(game, lambda: not game.dog.fetching)


def test_heads_for_where_a_toy_in_the_air_will_come_down(game):
    from server.dog import landing_x

    throw(game, "left", 420, y=-60, vx=100, vy=-700)
    landing = landing_x(game.toy)
    # High and slow: it gets there first and waits underneath, mouth at the spot.
    run_until(game, lambda: game.toy.y == 0 or not game.dog.moving and game.dog.x > 420)
    assert game.toy.y < 0
    assert abs(game.dog.x + MOUTH - landing) < 2


def test_scoops_up_a_toy_on_the_ground_without_stopping(game):
    throw(game, "left", 700, y=-5)
    run_until(game, lambda: game.toy.y == 0)
    run_until(game, lambda: game.toy.holder == "dog")
    assert abs(game.dog.velocity) > WORLD["speed"]


def test_a_throw_while_it_runs_brakes_it_rather_than_freezing_it(game):
    left = game.players["left"]
    for _ in range(90):
        game.receive_inputs("left", {"inputs": [{"seq": left.received + 1, "direction": 1}]}, None)
        game.step(DT)
    assert game.dog.moving
    throw(game, "left", left.x - 200, vx=-300)
    before = game.dog.x
    game.step(DT)
    assert game.dog.x > before  # Still carried forward a little, slowing.


@pytest.mark.parametrize("offset", [-30, -10, -3, 0, 3, 10, 15])
def test_a_toy_dropped_at_its_feet_is_picked_up_without_running_off(game, offset):
    # Between its body and its mouth, ahead or behind: no strip its mouth sweeps
    # running at it covers the toy, so it ran back and forth past it.
    dog = game.dog
    start = dog.x
    throw(game, "left", start + offset, y=0)
    run_until(game, lambda: game.toy.holder == "dog", limit=60)
    assert abs(dog.x - start) < 2 * MOUTH


def test_a_toy_dropped_by_the_dog_at_the_edge_of_the_world_is_picked_up(game):
    from server.dog import EDGE

    game.dog.x = EDGE
    game.dog.flip_x = True
    throw(game, "left", EDGE + 6, y=0)
    run_until(game, lambda: game.toy.holder == "dog", limit=60)


def test_the_dog_holds_the_toy_dangling_like_a_player_does(game):
    throw(game, "left", game.dog.x + 60, y=-30)  # It lands and settles flat first.
    run_until(game, lambda: game.toy.holder == "dog")
    assert game.snapshot()["toy"]["frame"] == HELD_FRAME


def test_the_dog_carries_the_toy_inside_the_world_at_its_far_edge(game):
    from server.dog import EDGE

    game.dog.x = WORLD["width"] - EDGE
    game.dog.flip_x = False
    throw(game, "left", WORLD["maxX"], y=0)
    run_until(game, lambda: game.toy.holder == "dog", limit=60)
    while game.toy.holder == "dog":
        assert game.toy.x <= WORLD["maxX"]
        game.step(DT)


def test_the_toy_is_always_carried_in_the_mouth_it_faces_with(game):
    throw(game, "left", game.dog.x + 10, y=0)
    right = game.players["right"]
    right.x = 200  # Far behind it: it turns back with the toy.
    game.dog.fetching_for = "right"
    run_until(game, lambda: game.toy.holder == "dog", limit=60)
    while game.toy.holder == "dog":
        facing = -1 if game.dog.flip_x else 1
        assert game.toy.x == pytest.approx(game.dog.x + facing * MOUTH)
        game.step(DT)


def test_a_greeting_due_when_a_fetch_starts_is_not_saved_for_later(game):
    del game.peers["left"]
    game.stop("left")
    game.step(DT)
    connect(game, "left")
    game.step(DT)  # Back: the greeting is a beat away...
    throw(game, "right", 650, vx=300, vy=-300)  # ...when a throw comes first.
    run_until(game, lambda: game.dog.mode == "wait")
    game.dog.wait_left = 0
    game.step(DT)
    assert not game.dog.fetching
    for _ in range(60):
        game.step(DT)
        assert game.dog.jump_frame == 0
