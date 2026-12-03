"""The dog's toy: a world object both players see, simulated here."""

from dataclasses import dataclass

# Where it starts: on the ground by the left house, between it and the mailbox.
START_OFFSET = 60
# Its spin frames, a full turn in eight. Lying flat, it shows one of these two.
FRAMES = 8
FLAT = (1, 5)
# A landing faster than this bounces, keeping this share of its speed upward and
# this share along the ground; slower, it settles.
BOUNCE_ABOVE = 120
BOUNCE_KEEP = 0.35
BOUNCE_SLIDE = 0.5
# Sliding along the ground slows it down at this rate.
FRICTION = 900
# Hitting the edge of the world turns it back, at this share of its speed.
WALL_KEEP = 0.5
# Spin, in frames a second: in proportion to its speed, at least this.
SPIN_PER_SPEED = 13 / 300
MIN_SPIN = 8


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

    @classmethod
    def at_start(cls, world: dict) -> "Toy":
        return cls(world, world["desks"]["left"] + START_OFFSET)

    @property
    def resting(self) -> bool:
        return self.y == 0 and self.vy == 0 and self.vx == 0

    @property
    def frame(self) -> int:
        return int(self.spin) % FRAMES

    def update(self, seconds: float) -> None:
        self.steps += 1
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
        if self.vy > BOUNCE_ABOVE:
            self.vy = -self.vy * BOUNCE_KEEP
            self.vx *= BOUNCE_SLIDE
            return
        self.vy = 0
        # Settle flat, on whichever side is nearer.
        self.spin = float(min(FLAT, key=lambda flat: turn(self.spin, flat)))

    def snapshot(self) -> dict:
        return {"x": self.x, "y": self.y, "frame": self.frame, "step": self.steps}


def turn(a: float, b: float) -> float:
    """How far apart two spin frames are, around the circle."""
    distance = abs(a - b) % FRAMES
    return min(distance, FRAMES - distance)
