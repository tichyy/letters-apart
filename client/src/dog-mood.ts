import type { Rally, Toy } from './protocol';

// Grumbling, louder the longer the players keep the toy from it: from this many
// catches in a row, this.
const grumbles: [number, string][] = [[10, 'GRRRR!!!'], [6, 'GRRR!'], [3, 'grrr...']];
// Winning the toy off a dropped pass, it says so for this long, in milliseconds.
const woofFor = 1500;

/**
 * What the dog says, from the server's rally and toy, so both screens agree: it
 * grumbles through a long rally, and barks when a dropped pass is its own.
 */
export class DogMood {
  private lastEnd?: number;
  // A rally just ended in a drop: the toy is there for the taking.
  private dropped = false;
  private woofUntil = -Infinity;
  private streak = 0;

  /** `fresh`: a new connection's first state, which only sets where we stand. */
  observe(rally: Rally, toy: Pick<Toy, 'holder'>, now: number, fresh = false): void {
    const ended = this.lastEnd !== undefined && rally.end.serial !== this.lastEnd;
    this.lastEnd = rally.end.serial;
    if (fresh) {
      this.dropped = false;
      this.woofUntil = -Infinity;
      return;
    }
    if (ended && rally.end.streak > 0) this.dropped = true;
    if (rally.streak > 0 || toy.holder === 'left' || toy.holder === 'right') this.dropped = false;
    if (this.dropped && toy.holder === 'dog') {
      this.dropped = false;
      this.woofUntil = now + woofFor;
    }
    if (rally.streak > 0) this.woofUntil = -Infinity;
    this.streak = rally.streak;
  }

  /** What it says now, if anything. */
  says(now: number): string | null {
    if (now < this.woofUntil) return 'woof!';
    return grumbles.find(([from]) => this.streak >= from)?.[1] ?? null;
  }
}
