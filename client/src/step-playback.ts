import world from '../../world.json';

const playbackStepMs = 1000 / world.tickRate;
// Steps buffered behind the newest state, adapted to how bursty arrival is.
const playbackMinDepth = 2;
const playbackMaxDepth = 15;
// Beyond this backlog (a stall, or a hidden tab), jump ahead instead of fast-forwarding.
const playbackMaxBacklog = 2 * playbackMaxDepth;
// Shed buffered delay only after this long without running dry, and slowly.
const playbackCalmMs = 5000;
const playbackShedPerSecond = 0.25;

/**
 * Plays a world object the server simulates (the dog, its toy) back on its step
 * timeline, a few steps behind the newest state, so uneven arrival never shows.
 * Late data holds the last state rather than guessing. `blend`: the numbers to
 * interpolate between steps; everything else switches at the next step.
 */
export class StepPlayback<T extends { step: number }> {
  private samples: T[] = [];
  private position = 0;
  private depth = playbackMinDepth;
  // Playback reached the newest state and is waiting: whatever arrives next came late.
  private starved = false;
  private calmMs = 0;

  private blend: readonly (keyof T & string)[];

  constructor(blend: readonly (keyof T & string)[]) {
    this.blend = blend;
  }

  push(state: T, reset: boolean): void {
    const last = this.samples.at(-1);
    // A restarted server counts steps from zero again.
    if (reset || !last || state.step < last.step) {
      this.samples = [state];
      this.position = state.step;
      this.depth = playbackMinDepth;
      this.starved = false;
      this.calmMs = 0;
      return;
    }
    if (state.step === last.step) return;
    this.samples.push(state);
    if (state.step - this.position > playbackMaxBacklog) {
      this.position = state.step - this.depth;
      // Jumping past a stall is not running dry: nothing to measure.
      this.starved = false;
    }
    this.trim();
  }

  get ready(): boolean { return this.samples.length > 0; }

  /** Move playback forward and return the state to draw. */
  advance(deltaMs: number): T {
    const latest = this.samples.at(-1);
    if (!latest) throw new Error('No state yet.');
    // The server sends every step on its own, so late states arrive as several
    // messages at once. Measure the burst from where playback ran dry, across all of
    // them, and buffer that much and one more. A bigger gap is a one-off stall,
    // which the backlog jump covers, not jitter.
    if (this.starved && latest.step > this.position) {
      const burst = latest.step - this.position;
      if (burst <= playbackMaxDepth) this.depth = Math.max(this.depth, Math.min(playbackMaxDepth, burst + 1));
      this.calmMs = 0;
    }
    const rate = Math.min(1.5, Math.max(0.75, 1 + (latest.step - this.position - this.depth) * 0.08));
    this.position = Math.min(latest.step, this.position + deltaMs / playbackStepMs * rate);
    this.starved = this.position >= latest.step;
    this.calmMs += deltaMs;
    if (this.calmMs >= playbackCalmMs) this.depth = Math.max(playbackMinDepth, this.depth - deltaMs / 1000 * playbackShedPerSecond);
    this.trim();
    const i = Math.max(0, this.samples.findIndex(sample => sample.step > this.position) - 1);
    const a = this.samples[i], b = this.samples[i + 1];
    if (!b || this.position <= a.step) return a;
    const t = (this.position - a.step) / (b.step - a.step);
    const blended = { ...b };
    for (const key of this.blend) {
      const from = a[key] as number, to = b[key] as number;
      (blended[key] as number) = from + (to - from) * t;
    }
    return blended;
  }

  private trim(): void {
    while (this.samples.length > 2 && this.samples[1].step <= this.position) this.samples.shift();
  }
}
