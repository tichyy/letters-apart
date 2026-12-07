"""Playing catch with the toy: the shared streak of passes caught between the players."""

from dataclasses import dataclass, field

from .toy import Toy

# A grab counts only once the toy has flown this long since it was let go: passing it
# straight from hand to hand neither scores nor ends a rally.
MIN_FLIGHT = 0.3
PLAYERS = ("left", "right")


@dataclass
class Rally:
    # The longest streak there has ever been.
    best: int = 0
    # Passes caught in a row, in the rally running now; 0 when none is.
    streak: int = 0
    # How the last rally ended, numbered so the clients can tell a new one.
    end: dict = field(default_factory=dict)
    # The best when this rally began, to tell whether it beat it.
    best_before: int = 0

    def __post_init__(self) -> None:
        self.end = self.end or {
            "serial": 0, "streak": 0, "best": self.best, "newBest": False, "x": 0.0,
        }

    def grabbed(self, by: str, toy: Toy) -> None:
        """`by` has just taken the toy, which was free."""
        if not toy.in_flight or toy.released_by not in PLAYERS:
            return
        if toy.flight_seconds < MIN_FLIGHT:
            return
        if by == toy.released_by:
            # Caught their own throw: that was no pass.
            self.finish(toy.x)
            return
        if self.streak == 0:
            self.best_before = self.best
        self.streak += 1
        self.best = max(self.best, self.streak)

    def update(self, toy: Toy) -> None:
        """Each step, after the toy's: a rally ends once the toy touches the ground."""
        if self.streak and toy.free and not toy.in_flight:
            self.finish(toy.x)

    def finish(self, x: float) -> None:
        if not self.streak:
            return
        self.end = {
            "serial": self.end["serial"] + 1,
            "streak": self.streak,
            "best": self.best,
            "newBest": self.streak > self.best_before,
            "x": x,
        }
        self.streak = 0

    def snapshot(self) -> dict:
        return {"streak": self.streak, "best": self.best, "end": self.end}
