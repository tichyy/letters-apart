"""The thrower's screen plays a throw out with client/src/toy-physics.ts, which must
match the server's toy step for step, or the toy would jump when they hand over.

tests/fixtures/toy.json is the contract: this test checks the Python physics against
it, and client/tests/toy-parity.test.mjs checks toy-physics.ts against it. After an
intended physics change, regenerate it with:

    PYTHONPATH=. uv run python tests/test_toy_parity.py
"""

import json
from pathlib import Path

import pytest

from server.game import WORLD
from server.toy import HELD_FRAME, Toy

FIXTURE = Path(__file__).parent / "fixtures" / "toy.json"
DT = 1 / WORLD["tickRate"]


def throws() -> list[dict]:
    """Starts covering arcs, bounces, settling on either side, slides and both walls."""
    return [
        {"x": 1000, "y": -40, "vx": 636.4, "vy": -636.4, "spin": HELD_FRAME},  # Longest.
        {"x": 1000, "y": -30, "vx": -250, "vy": -250, "spin": HELD_FRAME},
        {"x": 500, "y": -50, "vx": 0, "vy": 0, "spin": HELD_FRAME},  # Dropped.
        {"x": 500, "y": 0, "vx": -300, "vy": 0, "spin": 1},  # Slides.
        {"x": WORLD["minX"] + 20, "y": -30, "vx": -900, "vy": -100, "spin": 7.5},
        {"x": WORLD["maxX"] - 20, "y": -30, "vx": 900, "vy": -100, "spin": 0.2},
        {"x": 2000, "y": -60, "vx": 30, "vy": 400, "spin": 5.9},  # Thrown down.
    ]


def simulate(start: dict) -> list[list[float]]:
    toy = Toy(WORLD, start["x"], y=start["y"], vx=start["vx"], vy=start["vy"], spin=start["spin"])
    states = []
    for _ in range(60 * 8):
        toy.update(DT)
        states.append([toy.x, toy.y, toy.vx, toy.vy, toy.spin])
        if toy.resting:
            break
    return states


def test_server_toy_matches_the_shared_fixture():
    fixture = json.loads(FIXTURE.read_text())
    assert fixture["throws"] == throws()
    for start, expected in zip(throws(), fixture["states"]):
        actual = simulate(start)
        assert len(actual) == len(expected)
        for frame, (got, want) in enumerate(zip(actual, expected)):
            assert got == pytest.approx(want, abs=1e-9), f"frame {frame}"


def test_fixture_exercises_every_rule():
    runs = [simulate(start) for start in throws()]
    assert all(states[-1][1:4] == [0, 0, 0] for states in runs)  # Every one settles.
    assert {states[-1][4] for states in runs} == {1, 5}  # On both sides.
    assert any(state[0] in (WORLD["minX"], WORLD["maxX"]) for states in runs for state in states)


if __name__ == "__main__":
    FIXTURE.write_text(
        json.dumps(
            {"throws": throws(), "states": [simulate(start) for start in throws()]},
            separators=(",", ":"),
        )
        + "\n"
    )
    print(f"Wrote {FIXTURE}")
