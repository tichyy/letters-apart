import world from '../../world.json';
import type { Dog } from './protocol';

const dogStepMs = 1000 / world.tickRate;
// Steps buffered behind the newest state, adapted to how bursty arrival is.
const dogMinDepth = 2;
const dogMaxDepth = 15;
// Beyond this backlog (a stall, or a hidden tab), jump ahead instead of fast-forwarding.
const dogMaxBacklog = 2 * dogMaxDepth;
// Shed buffered delay only after this long without running dry, and slowly.
const dogCalmMs = 5000;
const dogShedPerSecond = 0.25;

/** The dog's jump speed: its jump frames are picked from where it is in its arc. */
export const dogJumpSpeed = world.jumpSpeed * 0.85;

/**
 * Plays the server's dog back on its own step timeline, a few steps behind the newest
 * state, so uneven arrival never shows. Late data holds the last state: the dog never
 * moves on its own, so there is nothing to predict.
 */
export class DogPlayback {
  private samples: Dog[] = [];
  private position = 0;
  private depth = dogMinDepth;
  // Playback reached the newest state and is waiting: whatever arrives next came late.
  private starved = false;
  private calmMs = 0;

  push(dog: Dog, reset: boolean): void {
    const last = this.samples.at(-1);
    // A restarted server counts steps from zero again.
    if (reset || !last || dog.step < last.step) {
      this.samples = [dog];
      this.position = dog.step;
      this.depth = dogMinDepth;
      this.starved = false;
      this.calmMs = 0;
      return;
    }
    if (dog.step === last.step) return;
    this.samples.push(dog);
    if (dog.step - this.position > dogMaxBacklog) {
      this.position = dog.step - this.depth;
      // Jumping past a stall is not running dry: nothing to measure.
      this.starved = false;
    }
    this.trim();
  }

  get ready(): boolean { return this.samples.length > 0; }

  /** Move playback forward and return the dog to draw. */
  advance(deltaMs: number): Dog {
    const latest = this.samples.at(-1);
    if (!latest) throw new Error('No dog state yet.');
    // The server sends every step on its own, so late states arrive as several
    // messages at once. Measure the burst from where playback ran dry, across all of
    // them, and buffer that much and one more. A bigger gap is a one-off stall,
    // which the backlog jump covers, not jitter.
    if (this.starved && latest.step > this.position) {
      const burst = latest.step - this.position;
      if (burst <= dogMaxDepth) this.depth = Math.max(this.depth, Math.min(dogMaxDepth, burst + 1));
      this.calmMs = 0;
    }
    const rate = Math.min(1.5, Math.max(0.75, 1 + (latest.step - this.position - this.depth) * 0.08));
    this.position = Math.min(latest.step, this.position + deltaMs / dogStepMs * rate);
    this.starved = this.position >= latest.step;
    this.calmMs += deltaMs;
    if (this.calmMs >= dogCalmMs) this.depth = Math.max(dogMinDepth, this.depth - deltaMs / 1000 * dogShedPerSecond);
    this.trim();
    const i = Math.max(0, this.samples.findIndex(sample => sample.step > this.position) - 1);
    const a = this.samples[i], b = this.samples[i + 1];
    if (!b || this.position <= a.step) return a;
    const t = (this.position - a.step) / (b.step - a.step);
    const mix = (from: number, to: number) => from + (to - from) * t;
    // Flags (moving, sitting, facing) switch at the next step, as positions head for it.
    return {
      ...b,
      x: mix(a.x, b.x),
      y: mix(a.y, b.y),
      vy: mix(a.vy, b.vy),
      landingTicks: mix(a.landingTicks, b.landingTicks),
    };
  }

  private trim(): void {
    while (this.samples.length > 2 && this.samples[1].step <= this.position) this.samples.shift();
  }
}
