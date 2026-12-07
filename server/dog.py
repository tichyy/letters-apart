"""The left player's dog, simulated once here so both players see the same dog.

It follows its owner, and plays fetch with whoever throws its toy: it runs to the toy,
picks it up once it is on the ground, brings it to the thrower, drops it at their
feet and sits waiting for the next throw. While the players play catch it won't
be left out: it hangs about whoever has the toy, chases every pass and leaps at it,
always a little short, until a pass hits the ground and the toy is its own.
"""

from dataclasses import dataclass, field
from random import Random
from typing import Callable

from .toy import DOG, Toy

FOLLOW_DISTANCE = 52
RESUME_DISTANCE = 72
# Seconds the dog hesitates before it follows, sits, turns or greets.
REACTION_DELAY = 0.16
ACCELERATION = 700
EDGE = 24
# Running after its owner, now and then a small hop: seconds of running between hops.
HOP_EVERY = (3.0, 7.0)
# The owner coming back after it sat at least this long (or reconnecting) earns a
# bigger greeting jump.
GREET_AFTER_SITTING = 2.0
# Jumps, in world units high. A snappy arc: quick up, and gravity stronger still on
# the way down, so it drops faster than it rose. Before leaving the ground it crouches
# (jump frame 1) and pushes off (frame 2), for these many seconds; a hop mid-stride
# only pushes off.
HOP_HEIGHT = 22
GREET_HEIGHT = 48
RISE_GRAVITY = 1.4
FALL_GRAVITY = 2.2
CROUCH = 0.1
PUSH = 0.05
# Rising faster than this share of its launch speed it is still climbing (frame 3);
# slower, it is at the top of the arc (frame 4); then it comes down (frame 5).
APEX = 0.35
# Fetching, it runs this much faster than players, after its usual hesitation: off
# the mark in a burst, and braking hard (to stop, or to turn back with the toy).
FETCH_SPEED = 1.5
FETCH_ACCELERATION = 1200
FETCH_BRAKING = 1600
# Looking ahead this many steps at most for where a toy in the air will come down.
LANDING_LOOKAHEAD = 240
# Its mouth, where it carries the toy: ahead of its middle, and the toy's height there
# (toy coordinates: 0 lying on the ground, negative up).
MOUTH = 21
MOUTH_HEIGHT = -9
# The toy on the ground this close to its mouth can be picked up.
PICKUP = 6
# It brings the toy this close to the player, from whichever side it comes, so the
# toy drops at their feet; then it waits this long for another throw.
DROP_DISTANCE = 40
WAIT = 20.0

# Playing catch without it: it stands this far from whoever has the toy, bouncing
# every so often (seconds between bounces), and leaps at a pass going over it
# within this far ahead or behind, to a share of the toy's height, never past it.
PROWL_DISTANCE = 44
PROWL_HOP_EVERY = (0.8, 2.0)
LEAP_REACH = 40
LEAP_SHARE = 0.55
LEAP_HEIGHT = (24, 56)
LEAP_SHORT = 14

FOLLOW, CHASE, RETURN, WAIT_MODE, PROWL = "follow", "chase", "return", "wait", "prowl"


@dataclass
class Errand:
    """What the dog needs to know to play fetch."""

    toy: Toy
    # Where a player is, if they are connected; None if they are away.
    position: Callable[[str], float | None]
    owner: str
    # Whether the players are in a rally of catches (server/rally.py).
    rallying: bool = False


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
    # Seconds left of crouching before a jump, and the speed it will leave the ground at.
    crouch: float = 0
    launch: float = 0
    random: Random = field(default_factory=Random, repr=False)
    # Seconds of running left before the next hop.
    hop_in: float = 0
    # Seconds until a greeting jump, once the owner is back.
    greet_in: float | None = None
    was_connected: bool = False
    # Fetch: what it is doing, for whom, and its timers.
    mode: str = FOLLOW
    fetching_for: str | None = None
    chase_in: float = 0
    wait_left: float = 0
    # The flight (the step its toy was let go) it last leapt at, so once a pass.
    leapt_at: int | None = None

    def __post_init__(self) -> None:
        self.hop_in = self.random.uniform(*HOP_EVERY)

    @classmethod
    def behind(
        cls, world: dict, owner_x: float, direction: int, random: Random | None = None
    ) -> "Dog":
        direction = direction or 1
        dog = cls(
            world, 0, direction, flip_x=direction == -1, random=random or Random()
        )
        dog.x = dog.clamp(owner_x - direction * FOLLOW_DISTANCE)
        return dog

    def jump(self, height: float, crouch: float) -> None:
        # Stepped 60 times a second, speed changes before height, so an arc peaks about
        # half a step's travel short of v^2 / 2g: launch that much faster.
        gravity = self.world["gravity"] * RISE_GRAVITY
        half_step = gravity / self.world["tickRate"] / 2
        self.launch = half_step + (half_step**2 + 2 * gravity * height) ** 0.5
        self.crouch = crouch
        if crouch <= 0:
            self.vy = -self.launch

    @property
    def jump_frame(self) -> int:
        """The jump art to show: 1 to 7, or 0 when it isn't jumping."""
        if self.crouch > 0:
            return 1 if self.crouch > PUSH else 2
        if self.y < 0 or self.vy < 0:
            if self.vy < -APEX * self.launch:
                return 3
            return 4 if self.vy < APEX * self.launch else 5
        if self.landing_ticks > 0:
            return 6 if self.landing_ticks > self.world["landingTicks"] / 2 else 7
        return 0

    @property
    def grounded(self) -> bool:
        return self.y == 0 and self.vy == 0 and self.landing_ticks == 0 and self.crouch == 0

    @property
    def fetching(self) -> bool:
        return self.mode != FOLLOW

    def fetch(self, thrower: str) -> None:
        """The toy was just thrown (or dropped) by `thrower`: go and get it."""
        self.mode = CHASE
        self.fetching_for = thrower
        self.chase_in = REACTION_DELAY
        self.sitting = False
        self.crouch = 0
        # Busy now: a greeting that was due is not saved up for the end of the game.
        self.greet_in = None

    def update(
        self,
        owner_x: float,
        direction: int,
        connected: bool,
        seconds: float,
        errand: Errand | None = None,
    ) -> None:
        """Advance by `seconds`. `direction`: where the owner is walking, 0 when still."""
        self.steps += 1
        dt = max(0.0, min(seconds, 0.05))
        self.was_connected, was_connected = connected, self.was_connected
        if self.fetching and errand:
            look_x = self.run_errand(errand, dt)
        else:
            look_x = self.follow(owner_x, direction, connected, was_connected, dt)

        if self.crouch > 0:
            self.crouch = max(0.0, self.crouch - dt)
            if self.crouch == 0:
                self.vy = -self.launch
        self.landing_ticks = max(0, self.landing_ticks - dt * self.world["tickRate"])
        if self.y < 0 or self.vy < 0:
            rising = self.vy < 0
            self.vy += (
                self.world["gravity"] * (RISE_GRAVITY if rising else FALL_GRAVITY) * dt
            )
            self.y = min(0, self.y + self.vy * dt)
            if self.y == 0:
                self.vy = 0
                self.landing_ticks = self.world["landingTicks"]

        if self.fetching and self.moving:
            # Running to or from the toy, it faces where it runs.
            self.flip_x = self.velocity < 0
            self.turn_reaction = 0
        else:
            look_left = look_x < self.x
            self.turn_reaction = (
                self.turn_reaction + dt if look_left != self.flip_x else 0
            )
            if self.turn_reaction >= REACTION_DELAY:
                self.flip_x = look_left
                self.turn_reaction = 0
        # Only now, facing where it will be drawn facing, is its mouth where it is.
        if errand:
            self.carry(errand.toy)

    def follow(
        self,
        owner_x: float,
        direction: int,
        connected: bool,
        was_connected: bool,
        dt: float,
    ) -> float:
        """Keep behind its owner; returns where it looks."""
        gap = owner_x - self.x
        if direction:
            self.direction = direction
        behind = gap * self.direction

        if connected and not was_connected and self.steps > 1:
            self.greet_in = REACTION_DELAY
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
        grounded = self.y == 0 and self.landing_ticks == 0 and self.crouch == 0
        if not connected:
            self.greet_in = None
        elif self.greet_in is not None:
            self.greet_in -= dt
            if self.greet_in <= 0 and grounded:
                self.jump(GREET_HEIGHT, CROUCH + PUSH)
                self.greet_in = None
                grounded = False
        running = self.following and abs(self.velocity) > 1 and remaining > 0.5
        if running:
            self.hop_in -= dt
            if self.hop_in <= 0 and grounded:
                self.jump(HOP_HEIGHT, PUSH)
                self.hop_in = self.random.uniform(*HOP_EVERY)
        self.moving = running
        self.sit_reaction = self.sit_reaction + dt if self.waiting else 0
        self.sitting = self.waiting and self.sit_reaction >= REACTION_DELAY
        return owner_x

    def run_errand(self, errand: Errand, dt: float) -> float:
        """Chase, bring back, or wait with the toy; returns where it looks."""
        toy = errand.toy
        if self.mode == CHASE:
            if not toy.free and toy.holder != DOG:
                if errand.rallying:
                    # Caught: a rally is on, so it isn't over yet.
                    return self.prowl(errand, dt)
                # Snatched back before it got there: never mind.
                self.stop_fetching()
                return self.x
            if self.chase_in > 0:
                self.chase_in -= dt
                self.coast(dt)
                return toy.x
            if toy.y < 0 or toy.vy < 0:
                # In the air: run to where it will come down, and wait there for it.
                landing = landing_x(toy)
                side = 1 if landing >= self.x else -1
                self.run_to(landing - side * MOUTH, dt)
                if errand.rallying:
                    self.leap_at(toy)
                return landing
            # On the ground: run at it flat out and scoop it up on the way past;
            # anywhere from under its chest to just past its mouth will do. Behind
            # it, it turns round first.
            side = 1 if toy.x >= self.x else -1
            before = self.x
            self.run_through(side, dt)
            facing = (1 if self.velocity > 0 else -1) if self.moving else side
            reach = sorted((before, self.x + side * MOUTH))
            if facing == side and reach[0] - PICKUP <= toy.x <= reach[1] + PICKUP:
                toy.grab(DOG)
                self.mode = RETURN
            return toy.x
        if self.mode == PROWL:
            return self.prowl(errand, dt)
        if self.mode == RETURN:
            # To the thrower; if they left, to its owner; if everyone left, it drops it.
            target = next(
                (
                    (side, x)
                    for side in (self.fetching_for, errand.owner)
                    if side and (x := errand.position(side)) is not None
                ),
                None,
            )
            if target is None:
                toy.let_go(DOG)
                self.stop_fetching()
                return self.x
            self.fetching_for, player_x = target
            stop_at = player_x + (
                DROP_DISTANCE if self.x >= player_x else -DROP_DISTANCE
            )
            arrived = self.run_to(stop_at, dt)
            if arrived:
                toy.let_go(DOG)
                self.mode = WAIT_MODE
                self.wait_left = WAIT
                self.sit_reaction = 0
            return player_x
        # Waiting by the dropped toy, for as long as nobody picks it up.
        self.halt()
        if toy.free:
            self.wait_left -= dt
        self.sit_reaction += dt
        self.sitting = self.sit_reaction >= REACTION_DELAY
        if self.wait_left <= 0:
            self.stop_fetching()
            return self.x
        player_x = errand.position(self.fetching_for) if self.fetching_for else None
        return toy.x if not toy.free else (player_x if player_x is not None else toy.x)

    def prowl(self, errand: Errand, dt: float) -> float:
        """Hang about whoever has the toy in a rally; returns where it looks."""
        toy = errand.toy
        if toy.free:
            # Passed (or dropped): after it.
            self.fetch(toy.released_by if toy.released_by in ("left", "right") else errand.owner)
            return toy.x
        holder_x = errand.position(toy.holder) if toy.holder != DOG else None
        if not errand.rallying or holder_x is None:
            self.stop_fetching()
            return self.x
        if self.mode != PROWL:
            self.mode = PROWL
            self.hop_in = self.random.uniform(*PROWL_HOP_EVERY)
        stop_at = holder_x + (PROWL_DISTANCE if self.x >= holder_x else -PROWL_DISTANCE)
        if self.run_to(stop_at, dt):
            self.hop_in -= dt
            if self.hop_in <= 0 and self.grounded:
                self.jump(HOP_HEIGHT, PUSH)
                self.hop_in = self.random.uniform(*PROWL_HOP_EVERY)
        self.sitting = False
        return toy.x

    def leap_at(self, toy: Toy) -> None:
        """A pass going over it: leap for it, once, and fall short."""
        height = -toy.y
        if (
            self.leapt_at == toy.released_at
            # On its feet, if still landing from a bounce: it springs straight up again.
            or self.y < 0 or self.vy != 0 or self.crouch > 0
            or abs(toy.x - self.x) > LEAP_REACH
            or height < LEAP_HEIGHT[0] + LEAP_SHORT
        ):
            return
        self.leapt_at = toy.released_at
        leap = max(LEAP_HEIGHT[0], min(LEAP_HEIGHT[1], height * LEAP_SHARE, height - LEAP_SHORT))
        self.jump(leap, PUSH)

    def run_to(self, x: float, dt: float) -> bool:
        """Run at fetching speed towards x, braking to stop there. True once there."""
        x = self.clamp(x)
        remaining = abs(x - self.x)
        if remaining <= 0.5 and abs(self.velocity) <= 1:
            self.halt()
            return True
        side = 1 if x > self.x else -1
        top = self.world["speed"] * FETCH_SPEED
        self.speed_towards(side * min(top, (2 * FETCH_BRAKING * remaining) ** 0.5), dt)
        step = self.velocity * dt
        # Never past the spot: heading for it, it stops there. (Still moving away, say
        # just after turning back with the toy, it slows and turns round first.)
        if (side > 0 and self.x + step >= x) or (side < 0 and self.x + step <= x):
            self.x = x
            self.velocity = 0
            self.moving = False
            return True
        self.x = self.clamp(self.x + step)
        self.moving = abs(self.velocity) > 1
        self.sitting = False
        return False

    def run_through(self, side: int, dt: float) -> None:
        """Run flat out one way, not stopping."""
        self.speed_towards(side * self.world["speed"] * FETCH_SPEED, dt)
        self.x = self.clamp(self.x + self.velocity * dt)
        self.moving = abs(self.velocity) > 1
        self.sitting = False

    def coast(self, dt: float) -> None:
        """Brake to a stop from wherever it was going."""
        self.speed_towards(0, dt)
        self.x = self.clamp(self.x + self.velocity * dt)
        self.moving = abs(self.velocity) > 1

    def speed_towards(self, desired: float, dt: float) -> None:
        # Speeding up the way it is going is a burst; slowing or turning is braking.
        speeding_up = desired * self.velocity >= 0 and abs(desired) > abs(self.velocity)
        change = (FETCH_ACCELERATION if speeding_up else FETCH_BRAKING) * dt
        self.velocity += max(-change, min(change, desired - self.velocity))

    def halt(self) -> None:
        self.velocity = 0
        self.moving = False

    def carry(self, toy: Toy) -> None:
        """Keep the toy in its mouth, if it has it there."""
        facing = -1 if self.flip_x else 1
        toy.hold(DOG, self.x + facing * MOUTH, self.y + MOUTH_HEIGHT)

    def stop_fetching(self) -> None:
        self.mode = FOLLOW
        self.fetching_for = None
        self.greet_in = None
        self.waiting = self.following = self.sitting = False
        self.reaction = self.sit_reaction = 0
        self.velocity = 0
        self.moving = False

    def snapshot(self) -> dict:
        return {
            "x": self.x,
            "y": self.y,
            "jumpFrame": self.jump_frame,
            "moving": self.moving,
            "sitting": self.sitting,
            "flipX": self.flip_x,
            "fetching": self.fetching,
            # How fast it runs, against a player's speed: its stride quickens with it.
            "pace": abs(self.velocity) / self.world["speed"],
            "step": self.steps,
        }

    def clamp(self, x: float) -> float:
        return max(EDGE, min(self.world["width"] - EDGE, x))


def landing_x(toy: Toy) -> float:
    """Where a toy in the air first comes down."""
    ahead = Toy(toy.world, toy.x, y=toy.y, vx=toy.vx, vy=toy.vy, spin=toy.spin)
    for _ in range(LANDING_LOOKAHEAD):
        ahead.update(1 / toy.world["tickRate"])
        if ahead.y == 0:
            break
    return ahead.x
