"""The dog's toy: a world object both players see, simulated here."""

import math
from dataclasses import dataclass
from typing import Literal

from .world import WORLD

# Where it starts: on the ground by the left house, between it and the mailbox.
START_OFFSET = 48
# Its flight, shared with the client's copy (client/src/toy-physics.ts):
TOY = WORLD["toy"]
# Its spin frames, a full turn in eight. Lying flat, it shows one of these two.
FRAMES = TOY["frames"]
FLAT = tuple(TOY["flat"])
# A landing faster than this bounces, keeping this share of its speed upward and
# this share along the ground; slower, it settles.
BOUNCE_ABOVE = TOY["bounceAbove"]
BOUNCE_KEEP = TOY["bounceKeep"]
BOUNCE_SLIDE = TOY["bounceSlide"]
# Sliding along the ground slows it down at this rate.
FRICTION = TOY["friction"]
# Hitting the edge of the world turns it back, at this share of its speed.
WALL_KEEP = TOY["wallKeep"]
# Spin, in frames a second: in proportion to its speed, at least this.
SPIN_PER_SPEED = TOY["spinPerSpeed"]
MIN_SPIN = TOY["minSpin"]
# Held, it dangles head down.
HELD_FRAME = TOY["heldFrame"]
# A holder silent this many seconds has lost it: it drops where it is.
HELD_SILENCE = 10
# The holder while the dog has it in its mouth.
DOG = "dog"
# Who can hold it: either player's side, or the dog.
Holder = Literal["left", "right", "dog"]


@dataclass
class Toy:
    world: dict
    x: float
    # Height above lying on the ground: 0 there, negative is up, as for players.
    y: float = 0
    vx: float = 0
    vy: float = 0
    # Fractional spin frame; the clients draw its whole part.
    spin: float = FLAT[0]
    steps: int = 0
    # Who holds it, if anyone does, and steps since they last moved it.
    holder: Holder | None = None
    silent: int = 0
    # Who last let go of it, at which step, and whether it is still in the air since:
    # the first touch of the ground, bounce or not, ends a flight.
    released_by: Holder | None = None
    released_at: int = 0
    in_flight: bool = False

    @classmethod
    def at_start(cls, world: dict) -> "Toy":
        return cls(world, world["desks"]["left"] + START_OFFSET)

    @property
    def free(self) -> bool:
        return self.holder is None

    @property
    def resting(self) -> bool:
        return self.free and self.y == 0 and self.vy == 0 and self.vx == 0

    @property
    def frame(self) -> int:
        return int(self.spin) % FRAMES

    def grab(self, by: Holder) -> bool:
        """Take it, unless someone else has it. True if `by` holds it now."""
        if self.free:
            self.holder = by
            self.vx = self.vy = 0
            self.spin = HELD_FRAME
            self.silent = 0
        return self.holder == by

    def hold(self, by: Holder, x: float, y: float) -> None:
        """Where its holder has it now: inside the world, never under the ground."""
        if self.holder != by:
            return
        self.x = max(self.world["minX"], min(self.world["maxX"], x))
        self.y = min(0.0, y)
        self.silent = 0

    def throw(self, by: Holder, x: float, y: float, vx: float, vy: float) -> bool:
        """Let go of it from (x, y) at no more than the fastest throw. True if thrown."""
        if self.holder != by:
            return False
        self.hold(by, x, y)
        speed = math.hypot(vx, vy)
        if speed > self.world["maxThrow"]:
            vx, vy = vx * self.world["maxThrow"] / speed, vy * self.world["maxThrow"] / speed
        self._drop()
        self.vx, self.vy = vx, vy
        self.in_flight = self.y < 0 or vy < 0
        return True

    def let_go(self, by: Holder) -> None:
        """Let go without throwing: it falls from where it is."""
        if self.holder == by:
            self._drop()

    def _drop(self) -> None:
        self.released_by, self.released_at = self.holder, self.steps
        self.holder = None
        self.vx = self.vy = 0
        self.in_flight = self.y < 0

    @property
    def flight_seconds(self) -> float:
        """How long since it was let go."""
        return (self.steps - self.released_at) / self.world["tickRate"]

    def update(self, seconds: float) -> None:
        self.steps += 1
        if not self.free:
            # Its holder moves it; one that goes quiet has lost it.
            self.silent += 1
            if self.silent > HELD_SILENCE * self.world["tickRate"]:
                self._drop()
            return
        if self.resting:
            return
        dt = seconds
        airborne = self.y < 0 or self.vy < 0
        if airborne:
            self.vy += self.world["gravity"] * dt
            self.y = min(0.0, self.y + self.vy * dt)
            self.spin = (
                self.spin + max(MIN_SPIN, abs(self.vx) * SPIN_PER_SPEED) * dt
            ) % FRAMES
            if self.y == 0:
                self.land()
        else:
            slowed = max(0.0, abs(self.vx) - FRICTION * dt)
            self.vx = slowed if self.vx > 0 else -slowed
        self.x += self.vx * dt
        if not self.world["minX"] <= self.x <= self.world["maxX"]:
            self.x = max(self.world["minX"], min(self.world["maxX"], self.x))
            self.vx = -self.vx * WALL_KEEP

    def land(self) -> None:
        self.in_flight = False
        if self.vy > BOUNCE_ABOVE:
            self.vy = -self.vy * BOUNCE_KEEP
            self.vx *= BOUNCE_SLIDE
            return
        self.vy = 0
        # Settle flat, on whichever side is nearer.
        self.spin = float(min(FLAT, key=lambda flat: turn(self.spin, flat)))

    def snapshot(self) -> dict:
        return {
            "x": self.x,
            "y": self.y,
            "frame": self.frame,
            "step": self.steps,
            "holder": self.holder,
        }


def turn(a: float, b: float) -> float:
    """How far apart two spin frames are, around the circle."""
    distance = abs(a - b) % FRAMES
    return min(distance, FRAMES - distance)
