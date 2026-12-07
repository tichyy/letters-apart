import type { Rally } from './protocol';

/** Something to show: a catch's number at the toy, or how a rally ended where it fell. */
export type RallyEvent =
  | { kind: 'catch'; text: string }
  | { kind: 'end'; text: string; x: number };

// A rally shorter than this ends without a word: it was only a dropped throw or two.
export const endShownFrom = 3;

/** What a rally that ended says. */
export function endText(end: Rally['end']): string {
  return end.newBest ? `new best: ${end.streak}!` : `streak: ${end.streak} · best: ${end.best}`;
}

/** Turns the server's rally, state by state, into what happened since the last one. */
export class RallyFeed {
  private last?: Rally;

  /** `fresh`: a new connection's first state, which only sets where we stand. */
  observe(rally: Rally, fresh: boolean): RallyEvent[] {
    const last = this.last;
    this.last = rally;
    if (fresh || !last) return [];
    const events: RallyEvent[] = [];
    if (rally.end.serial !== last.end.serial && rally.end.streak >= endShownFrom) {
      events.push({ kind: 'end', text: endText(rally.end), x: rally.end.x });
    }
    // A new rally can start in the same state that tells the last one ended.
    const caughtFrom = rally.end.serial !== last.end.serial ? 0 : last.streak;
    if (rally.streak > caughtFrom) events.push({ kind: 'catch', text: String(rally.streak) });
    return events;
  }
}
