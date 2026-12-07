"""The toy's flight, bounces, slide and resting place."""

import pytest

from server.game import WORLD
from server.toy import BOUNCE_ABOVE, DOG, FLAT, START_OFFSET, Toy

DT = 1 / 60


def run(toy, frames):
    path = []
    for _ in range(frames):
        toy.update(DT)
        path.append((toy.x, toy.y))
    return path


def until_resting(toy, limit=60 * 20):
    path = []
    while not toy.resting:
        assert len(path) < limit, "never came to rest"
        toy.update(DT)
        path.append((toy.x, toy.y))
    return path


def test_starts_resting_flat_by_the_left_house():
    toy = Toy.at_start(WORLD)
    assert WORLD["desks"]["left"] < toy.x < WORLD["mailboxes"]["left"]
    assert toy.resting and toy.frame in FLAT
    run(toy, 600)
    assert toy.resting and toy.x == WORLD["desks"]["left"] + START_OFFSET
    assert toy.snapshot() == {"x": toy.x, "y": 0, "frame": toy.frame, "step": 600, "holder": None}


def test_a_throw_flies_in_an_arc_bounces_lower_each_time_and_settles_flat():
    toy = Toy(WORLD, 500, y=-40, vx=600, vy=-500)
    path = until_resting(toy)
    xs = [x for x, _ in path]
    assert all(b >= a for a, b in zip(xs, xs[1:]))  # Never drifts back.
    # Peaks between touchdowns: the first flight, then each lower bounce.
    peaks, top = [], 0
    for _, y in path:
        if y < 0:
            top = min(top, y)
        elif top < 0:
            peaks.append(top)
            top = 0
    assert len(peaks) >= 2
    assert all(later > earlier for earlier, later in zip(peaks, peaks[1:]))
    assert toy.frame in FLAT and toy.y == 0


def test_the_longest_throw_lands_within_a_screen():
    throw = WORLD["maxThrow"] * 0.7071
    toy = Toy(WORLD, 1000, y=-40, vx=throw, vy=-throw)
    toy.update(DT)
    while toy.y < 0:
        toy.update(DT)
    touchdown = toy.x - 1000
    assert 350 < touchdown < 550
    until_resting(toy)
    assert toy.x - 1000 < WORLD["viewWidth"]


def test_a_gentle_drop_does_not_bounce():
    toy = Toy(WORLD, 500, y=-5)
    path = until_resting(toy)
    assert all(y <= 0 for _, y in path)
    heights = [y for _, y in path]
    assert heights == sorted(heights)  # Only ever falls.
    assert toy.vy == 0 and toy.x == 500


def test_slides_along_the_ground_and_stops():
    toy = Toy(WORLD, 500, vx=-300)
    until_resting(toy)
    # v^2 / 2a, give or take a step.
    assert 500 - toy.x == pytest.approx(300**2 / (2 * 900), abs=6)


@pytest.mark.parametrize("vx", [-2000, 2000])
def test_turns_back_at_the_edges_of_the_world(vx):
    toy = Toy(WORLD, WORLD["minX"] + 30 if vx < 0 else WORLD["maxX"] - 30, y=-30, vx=vx, vy=-200)
    for x, _ in until_resting(toy):
        assert WORLD["minX"] <= x <= WORLD["maxX"]
    assert toy.x != WORLD["minX"] and toy.x != WORLD["maxX"]


def test_spins_in_the_air_faster_when_thrown_harder():
    def frames_seen(vx):
        toy = Toy(WORLD, 1000, y=-1, vx=vx, vy=-400)
        run(toy, 30)
        return toy.spin - FLAT[0] if toy.spin >= FLAT[0] else toy.spin + 8 - FLAT[0]

    assert frames_seen(700) > frames_seen(0) > 0


def test_landing_just_too_slow_to_bounce_settles():
    toy = Toy(WORLD, 500, y=-1, vy=BOUNCE_ABOVE - 20)
    until_resting(toy)
    assert toy.y == 0


def test_game_toy_is_in_every_snapshot_on_the_world_clock(tmp_path):
    from server.game import Game
    from server.store import Store

    store = Store(tmp_path / "postcards.sqlite3")
    game = Game(store)
    for _ in range(30):
        game.step(DT)
    toy = game.snapshot()["toy"]
    assert toy == {
        "x": WORLD["desks"]["left"] + START_OFFSET, "y": 0, "frame": game.toy.frame, "step": 30, "holder": None
    }
    assert toy["step"] == game.snapshot()["dog"]["step"]
    game.toy.grab("left")
    game.toy.throw("left", game.toy.x, -10, 300, -300)
    game.step(10)  # A stall catches up only a few steps.
    assert game.toy.steps == 36
    store.close()


def test_only_its_holder_moves_throws_or_lets_go_of_it():
    toy = Toy(WORLD, 500)
    assert toy.grab("left") and not toy.grab("right") and not toy.grab(DOG)
    assert toy.grab("left")  # Taking it again is fine.
    toy.hold("right", 600, -40)
    assert not toy.throw("right", 600, -40, 300, -300)
    toy.let_go("right")
    assert (toy.x, toy.y, toy.holder) == (500, 0, "left")


def test_a_throw_is_no_faster_than_the_fastest_throw():
    toy = Toy(WORLD, 500)
    toy.grab("left")
    assert toy.throw("left", 500, -40, 3000, -4000)
    assert toy.free
    assert (toy.vx, toy.vy) == pytest.approx((WORLD["maxThrow"] * 0.6, -WORLD["maxThrow"] * 0.8))


def test_held_it_stays_inside_the_world():
    toy = Toy(WORLD, 500)
    toy.grab(DOG)
    toy.hold(DOG, WORLD["maxX"] + 15, 10)
    assert (toy.x, toy.y) == (WORLD["maxX"], 0)
