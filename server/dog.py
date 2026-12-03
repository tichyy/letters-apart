"""The left player's dog, simulated once here so both players see the same dog."""

from dataclasses import dataclass, field
from random import Random

FOLLOW_DISTANCE = 52
RESUME_DISTANCE = 72
# Seconds the dog hesitates before it follows, sits, turns or greets.
REACTION_DELAY = 0.16
ACCELERATION = 700
JUMP_SCALE = 0.85
EDGE = 24
# Running after its owner, now and then a small hop: seconds of running between hops,
# and its launch speed as a share of a full jump.
HOP_EVERY = (8.0, 15.0)
HOP_SCALE = 0.6
# The owner coming back after it sat at least this long (or reconnecting) earns a
# full greeting jump.
GREET_AFTER_SITTING = 2.0


@dataclass
class Dog:
    world: dict
    x: float
    direction: int = 1
    y: float = 0
    vy: float = 0
    landing_ticks: float = 0
    # Steps simulated: the clients' playback clock, as for players.
    steps: int = 0
    moving: bool = False
    sitting: bool = False
    flip_x: bool = False
    velocity: float = 0
    waiting: bool = False
    following: bool = False
    reaction: float = 0
    sit_reaction: float = 0
    turn_reaction: float = 0
    random: Random = field(default_factory=Random, repr=False)
    # Seconds of running left before the next hop.
    hop_in: float = 0
    # Seconds until a greeting jump, once the owner is back.
    greet_in: float | None = None
    was_connected: bool = False

    def __post_init__(self) -> None:
        self.hop_in = self.random.uniform(*HOP_EVERY)

    @classmethod
    def behind(
        cls, world: dict, owner_x: float, direction: int, random: Random | None = None
    ) -> "Dog":
        direction = direction or 1
        dog = cls(world, 0, direction, flip_x=direction == -1, random=random or Random())
        dog.x = dog.clamp(owner_x - direction * FOLLOW_DISTANCE)
        return dog

    @property
    def jump_speed(self) -> float:
        return self.world["jumpSpeed"] * JUMP_SCALE

    def update(
        self, owner_x: float, direction: int, connected: bool, seconds: float
    ) -> None:
        """Advance by `seconds`. `direction`: where the owner is walking, 0 when still."""
        self.steps += 1
        dt = max(0.0, min(seconds, 0.05))
        gap = owner_x - self.x
        if direction:
            self.direction = direction
        behind = gap * self.direction

        if connected and not self.was_connected and self.steps > 1:
            self.greet_in = REACTION_DELAY
        self.was_connected = connected
        if not connected or (direction and gap * direction <= 0):
            self.waiting = connected
            self.following = False
            self.reaction = 0
            self.velocity = 0
        elif self.waiting and behind >= RESUME_DISTANCE:
            self.waiting = False
            if self.sit_reaction - REACTION_DELAY >= GREET_AFTER_SITTING:
                self.greet_in = REACTION_DELAY

        if connected and not self.waiting and not self.following:
            self.reaction = self.reaction + dt if behind >= RESUME_DISTANCE else 0
            if self.reaction >= REACTION_DELAY:
                self.following = True

        remaining = max(0.0, behind - FOLLOW_DISTANCE)
        if self.following:
            desired = self.direction * min(
                self.world["speed"], (2 * ACCELERATION * remaining) ** 0.5
            )
            change = ACCELERATION * dt
            self.velocity += max(-change, min(change, desired - self.velocity))
            distance = min(abs(self.velocity) * dt, remaining)
            self.x = self.clamp(self.x + self.direction * distance)
            if remaining <= 0.5:
                self.following = False
                self.velocity = 0
                self.reaction = 0

        # It doesn't copy its owner's jumps (a beat late, they looked odd), but hops
        # now and then of its own accord.
        grounded = self.y == 0 and self.landing_ticks == 0
        if not connected:
            self.greet_in = None
        elif self.greet_in is not None:
            self.greet_in -= dt
            if self.greet_in <= 0 and grounded:
                self.vy = -self.jump_speed
                self.greet_in = None
                grounded = False
        running = self.following and abs(self.velocity) > 1 and remaining > 0.5
        if running:
            self.hop_in -= dt
            if self.hop_in <= 0 and grounded:
                self.vy = -self.jump_speed * HOP_SCALE
                self.hop_in = self.random.uniform(*HOP_EVERY)
        self.landing_ticks = max(0, self.landing_ticks - dt * self.world["tickRate"])
        if self.y < 0 or self.vy < 0:
            self.vy += self.world["gravity"] * dt
            self.y = min(0, self.y + self.vy * dt)
            if self.y == 0:
                self.vy = 0
                self.landing_ticks = self.world["landingTicks"]

        self.moving = running
        self.sit_reaction = self.sit_reaction + dt if self.waiting else 0
        self.sitting = self.waiting and self.sit_reaction >= REACTION_DELAY
        look_left = owner_x < self.x
        self.turn_reaction = self.turn_reaction + dt if look_left != self.flip_x else 0
        if self.turn_reaction >= REACTION_DELAY:
            self.flip_x = look_left
            self.turn_reaction = 0

    def snapshot(self) -> dict:
        return {
            "x": self.x,
            "y": self.y,
            "vy": self.vy,
            "landingTicks": self.landing_ticks,
            "moving": self.moving,
            "sitting": self.sitting,
            "flipX": self.flip_x,
            "step": self.steps,
        }

    def clamp(self, x: float) -> float:
        return max(EDGE, min(self.world["width"] - EDGE, x))
