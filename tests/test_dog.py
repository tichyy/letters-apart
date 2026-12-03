"""The dog's following behaviour, ported from the client's former dog-follower tests."""

from random import Random

import pytest

from server.dog import FALL_GRAVITY, GREET_AFTER_SITTING, GREET_HEIGHT, HOP_EVERY, HOP_HEIGHT, RISE_GRAVITY, Dog
from server.game import WORLD

DT = 1 / 60


def new_dog(owner_x=300, direction=1, seed=1):
    return Dog.behind(WORLD, owner_x, direction, Random(seed))


def update(dog, x, direction, connected=True, seconds=DT):
    dog.update(x, direction, connected, seconds)
    return dog


def test_hesitates_before_following_accelerates_and_stays_behind_the_owner():
    dog = new_dog()
    start = dog.x
    for _ in range(6):
        update(dog, 400, 1)
    assert dog.x == start
    previous_step = 0
    for frame in range(180):
        before = dog.x
        owner_x = 400 + frame * WORLD["speed"] * DT
        update(dog, owner_x, 1)
        step = dog.x - before
        assert 0 <= step <= WORLD["speed"] * DT + 1e-9
        assert step - previous_step <= 700 * DT * DT + 1e-9
        assert owner_x - dog.x >= 52 - 1e-9
        assert dog.flip_x is False
        previous_step = step
    assert dog.x > start


def test_sits_when_approached_watches_the_owner_pass_and_waits_for_a_clear_gap():
    dog = new_dog()
    start = dog.x
    turn_elapsed = 0
    for x in range(299, 179, -1):
        update(dog, x, -1)
        assert dog.x == start
        assert dog.sitting == ((300 - x) * DT >= 0.16)
        if x < start:
            turn_elapsed += DT
        assert dog.flip_x == (turn_elapsed >= 0.16)
    for _ in range(60):
        update(dog, 150, -1)
    assert dog.x < start
    assert dog.x - 150 >= 52 - 1e-9


def test_stops_an_existing_chase_immediately_but_hesitates_before_sitting():
    dog = new_dog()
    for frame in range(60):
        update(dog, 400 + frame * 2, 1)
    start = dog.x
    update(dog, 515, -1)
    assert dog.x == start
    assert not dog.moving
    assert not dog.sitting
    for _ in range(12):
        update(dog, 515, -1)
    assert dog.sitting


def test_turns_after_a_short_delay_and_ignores_a_brief_crossing():
    dog = new_dog()
    for _ in range(3):
        assert update(dog, 240, -1).flip_x is False
    assert update(dog, 300, 1).flip_x is False
    for _ in range(6):
        assert update(dog, 240, -1).flip_x is False
    for _ in range(6):
        update(dog, 240, -1)
    assert dog.flip_x is True


def test_resumes_if_the_owner_changes_their_mind_before_passing():
    dog = new_dog()
    update(dog, 290, -1)
    start = dog.x
    for _ in range(60):
        update(dog, 400, 1)
    assert dog.x > start


def test_catches_up_after_a_stop_without_overtaking_then_stays_idle():
    dog = new_dog()
    for _ in range(300):
        update(dog, 500, 0)
    assert dog.x == pytest.approx(448, abs=1)
    assert not dog.moving
    assert not dog.sitting


def test_stays_on_the_ground_when_its_owner_jumps(game):
    connect(game, "left")
    # Let the greeting for arriving play out first.
    for _ in range(120):
        game.step(DT)
    player = game.players["left"]
    highest = 0
    for _ in range(60):
        game.receive_inputs(
            "left",
            {"type": "input", "inputs": [{"seq": player.received + 1, "direction": 0, "jump": True}]},
            None,
        )
        game.step(DT)
        highest = min(highest, player.y)
        assert game.dog.y == 0 and game.dog.vy == 0
    assert highest < -40


def test_disconnection_stops_movement_and_large_frame_gaps_cannot_cause_a_teleport():
    dog = new_dog()
    for _ in range(60):
        update(dog, 600, 1)
    start = dog.x
    assert update(dog, 600, 1, connected=False).sitting is False
    assert dog.x == start
    update(dog, 1000, 1, seconds=10)
    assert abs(dog.x - start) <= WORLD["speed"] * 0.05


def test_snapshot_counts_steps_for_playback():
    dog = new_dog()
    for _ in range(3):
        update(dog, 300, 0)
    assert dog.snapshot()["step"] == 3
    assert set(dog.snapshot()) == {
        "x", "y", "jumpFrame", "moving", "sitting", "flipX", "fetching", "pace", "step"
    }


@pytest.fixture
def game(tmp_path):
    from server.game import Game
    from server.store import Store

    store = Store(tmp_path / "postcards.sqlite3")
    yield Game(store)
    store.close()


def connect(game, side):
    from types import SimpleNamespace

    game.peers[side] = SimpleNamespace(send=lambda message: None)


def walk(game, side, direction, steps):
    player = game.players[side]
    for _ in range(steps):
        game.receive_inputs(
            side,
            {"type": "input", "inputs": [{"seq": player.received + 1, "direction": direction}]},
            None,
        )
        game.step(DT)


def test_game_dog_starts_behind_the_left_home_and_is_in_every_snapshot(game):
    dog = game.snapshot()["dog"]
    assert dog["x"] == WORLD["desks"]["left"] - 52
    assert dog["y"] == 0 and dog["step"] == 0


def test_game_dog_follows_the_left_player_only(game):
    connect(game, "left")
    connect(game, "right")
    walk(game, "right", -1, 120)
    assert game.dog.x == WORLD["desks"]["left"] - 52
    walk(game, "left", 1, 240)
    left = game.players["left"]
    # Walking, it trails further back; once its owner stops, it closes in.
    assert left.x - game.dog.x > 52
    walk(game, "left", 0, 120)
    assert left.x - game.dog.x == pytest.approx(52, abs=0.5)
    assert game.snapshot()["dog"]["x"] == game.dog.x


def test_game_dog_steps_by_wall_time_and_bounds_catch_up(game):
    for _ in range(30):
        game.step(DT)
    assert game.dog.steps == 30
    game.step(10)
    assert game.dog.steps == 36


def test_game_dog_waits_while_its_owner_is_away(game):
    game.players["left"].x = 900
    for _ in range(120):
        game.step(DT)
    assert game.dog.x == WORLD["desks"]["left"] - 52
    connect(game, "left")
    for _ in range(600):
        game.step(DT)
    assert game.dog.x == pytest.approx(900 - 52, abs=1)


def peak(dog, owner_x, direction, frames, connected=True):
    highest = 0
    for _ in range(frames):
        update(dog, owner_x, direction, connected=connected)
        highest = min(highest, dog.y)
    return highest




@pytest.mark.parametrize("seed", range(5))
def test_hops_now_and_then_while_running_after_its_owner(seed):
    dog = new_dog(seed=seed)
    owner_x, hops, airborne, highest = 400.0, 0, False, 0
    for frame in range(60 * 60):
        owner_x = min(WORLD["width"] - 100, owner_x + WORLD["speed"] * DT)
        update(dog, owner_x, 1)
        if dog.y < 0 and not airborne:
            hops += 1
            assert dog.moving
        airborne = dog.y < 0
        highest = min(highest, dog.y)
        if owner_x >= WORLD["width"] - 100:
            break
    seconds = frame * DT
    assert seconds / HOP_EVERY[1] - 1 <= hops <= seconds / HOP_EVERY[0] + 1
    # A small hop, well short of a full jump.
    assert -highest == pytest.approx(HOP_HEIGHT, rel=0.1)


def test_never_hops_standing_or_sitting():
    dog = new_dog()
    assert peak(dog, 400, 0, 60 * 60) == 0  # Caught up, then standing.
    assert peak(dog, 200, -1, 60 * 60) == 0  # Sitting while its owner waits ahead.


def test_greets_its_owner_on_reconnecting_with_a_full_jump():
    dog = new_dog()
    peak(dog, 300, 0, 60)
    assert peak(dog, 300, 0, 60, connected=False) == 0
    for _ in range(9):
        update(dog, 300, 0)
    assert dog.y == 0  # After its reaction delay...
    assert -peak(dog, 300, 0, 120) == pytest.approx(GREET_HEIGHT, rel=0.05)
    assert peak(dog, 300, 0, 600) == 0  # ...and only once.


def test_greets_its_owner_setting_off_after_a_long_sit_only():
    dog = new_dog()
    peak(dog, 280, -1, int((0.16 + 0.5) * 60))  # A short sit: no greeting.
    assert dog.sitting
    assert peak(dog, 500, 1, 30) == 0
    dog = new_dog()
    peak(dog, 280, -1, int((0.16 + GREET_AFTER_SITTING + 0.1) * 60))
    assert -peak(dog, 500, 1, 60) == pytest.approx(GREET_HEIGHT, rel=0.05)


def test_a_greeting_is_forgotten_if_its_owner_leaves_again():
    dog = new_dog()
    peak(dog, 300, 0, 60, connected=False)
    update(dog, 300, 0)
    assert peak(dog, 300, 0, 60, connected=False) == 0
    peak(dog, 300, 0, 1, connected=False)
    assert dog.y == 0


def test_a_jump_crouches_pushes_off_rises_peaks_falls_and_lands_in_that_order():
    dog = new_dog()
    dog.jump(GREET_HEIGHT, 0.15)
    frames, heights = [], []
    for _ in range(90):
        update(dog, 300, 0)
        frames.append(dog.jump_frame)
        heights.append(dog.y)
    shown = [frame for i, frame in enumerate(frames) if frame and (i == 0 or frames[i - 1] != frame)]
    assert shown == [1, 2, 3, 4, 5, 6, 7]
    # Crouching and pushing off happen on the ground.
    assert all(y == 0 for frame, y in zip(frames, heights) if frame in (1, 2, 6, 7))
    assert frames[-1] == 0


def test_it_drops_faster_than_it_rose():
    dog = new_dog()
    dog.jump(GREET_HEIGHT, 0)
    rising = falling = 0
    update(dog, 300, 0)
    while dog.y < 0:
        if dog.vy < 0:
            rising += 1
        else:
            falling += 1
        update(dog, 300, 0)
    expected = (RISE_GRAVITY / FALL_GRAVITY) ** 0.5
    assert falling / rising == pytest.approx(expected, rel=0.15)
