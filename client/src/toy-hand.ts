import world from '../../world.json';
import type { Side, Toy } from './protocol';
import { stepToy, toyFrame, toyHeldFrame, toyResting, type ToyMotion } from './toy-physics';

/** A place for the toy: x, and height above where it lies on the ground (negative is up). */
export interface ToyPoint { x: number; y: number }

export interface Throw { x: number; y: number; vx: number; vy: number }

// How close to the toy a press must land, in world units: a fingertip is broader.
// Generous, so a toy flying past (playing catch) can be caught without a pixel hunt.
const handMouseHit = 18;
const handTouchHit = 32;
// A throw takes its speed from this much of the hand's last movement, and goes at
// this share of it: thrown at full hand speed, it flew off too fast to follow.
const handThrowWindowMs = 100;
const handThrowScale = 0.75;
// Holds go out at most this often, and at least this often while the hand is still,
// so the server knows it hasn't been dropped.
const handSendEveryMs = 1000 / 30;
const handHeartbeatMs = 1000;
// After a throw this screen plays the flight itself. Once it settles, it hands over to
// the server's toy as soon as both agree, or after this long regardless.
const handSettleMs = 1000;
const handStepMs = 1000 / world.tickRate;

/**
 * This player's hand on the toy. While it holds the toy, or plays out its throw, the
 * toy is drawn where the hand says rather than where the server last had it.
 */
export class ToyHand {
  state: 'free' | 'holding' | 'flying' = 'free';
  private position: ToyPoint = { x: 0, y: 0 };
  private motion?: ToyMotion;
  // Where the pointer was, recently: a throw takes the pointer's speed, not the toy's,
  // which stops at the ground while the hand sweeps on into it.
  private samples: { t: number; x: number; y: number }[] = [];
  private confirmed = false;
  // Grabs made so far: an answer to an earlier one says nothing about this one.
  private grabs = 0;
  private sent?: { t: number; x: number; y: number };
  private accumulator = 0;
  private settledMs = 0;

  readonly side: Side;

  constructor(side: Side) {
    this.side = side;
  }

  /** Can a press at `pointer` pick up the toy drawn at `toy`? From anywhere, if it's free. */
  canGrab(pointer: ToyPoint, toy: ToyPoint & { holder: Side | 'dog' | null }, touch: boolean): boolean {
    if (this.state === 'holding' || (toy.holder && toy.holder !== this.side)) return false;
    const hit = touch ? handTouchHit : handMouseHit;
    return Math.hypot(pointer.x - toy.x, pointer.y - toy.y) <= hit;
  }

  /** Take the toy; returns this grab's request id, for the server's answer to name. */
  grab(toy: ToyPoint, now: number): string {
    this.state = 'holding';
    this.confirmed = false;
    this.position = { x: toy.x, y: toy.y };
    this.samples = [{ t: now, x: toy.x, y: toy.y }];
    this.sent = undefined;
    return String(++this.grabs);
  }

  /** The server's answer to grab `requestId`. */
  confirm(ok: boolean, requestId?: string): void {
    if (this.state !== 'holding' || requestId !== String(this.grabs)) return;
    if (ok) this.confirmed = true;
    else this.state = 'free';
  }

  /** Follow the pointer, kept inside the world and above the ground. */
  move(pointer: ToyPoint, now: number): void {
    if (this.state !== 'holding') return;
    this.position = {
      x: Math.max(world.minX, Math.min(world.maxX, pointer.x)),
      y: Math.min(0, pointer.y),
    };
    this.samples.push({ t: now, x: pointer.x, y: pointer.y });
    while (this.samples.length > 2 && this.samples[1].t <= now - handThrowWindowMs) this.samples.shift();
  }

  /** A hold to send now, if one is due. */
  hold(now: number): ToyPoint | undefined {
    if (this.state !== 'holding') return undefined;
    const { x, y } = this.position;
    const last = this.sent;
    if (last && now - last.t < handSendEveryMs) return undefined;
    if (last && last.x === x && last.y === y && now - last.t < handHeartbeatMs) return undefined;
    this.sent = { t: now, x, y };
    return { x, y };
  }

  /** Let go, throwing with the pointer's last ~100 ms of movement, capped. */
  release(now: number, still = false): Throw {
    const { x, y } = this.position;
    let vx = 0, vy = 0;
    const from = this.samples.find(sample => sample.t >= now - handThrowWindowMs) ?? this.samples[0];
    const to = this.samples.at(-1)!;
    const elapsed = now - from.t;
    if (!still && elapsed >= handStepMs) {
      vx = (to.x - from.x) / elapsed * 1000 * handThrowScale;
      vy = (to.y - from.y) / elapsed * 1000 * handThrowScale;
      const speed = Math.hypot(vx, vy);
      if (speed > world.maxThrow) {
        vx *= world.maxThrow / speed;
        vy *= world.maxThrow / speed;
      }
    }
    this.state = 'flying';
    this.motion = { x, y, vx, vy, spin: toyHeldFrame };
    this.accumulator = 0;
    this.settledMs = 0;
    return { x, y, vx, vy };
  }

  /** Play out a throw, a server step at a time. */
  advance(deltaMs: number): void {
    if (this.state !== 'flying' || !this.motion) return;
    this.accumulator += deltaMs;
    while (this.accumulator >= handStepMs) {
      this.accumulator -= handStepMs;
      this.motion = stepToy(this.motion);
    }
    if (toyResting(this.motion)) this.settledMs += deltaMs;
  }

  /** The server's newest toy: once it has granted our grab, it says if we lost it. */
  observe(toy: Toy): void {
    // Before the server answers our grab it still shows the toy free.
    if (this.state === 'holding' && this.confirmed && toy.holder !== this.side) this.state = 'free';
  }

  /**
   * The server's toy as it is drawn, a few steps behind its newest: hand our throw
   * over to it once it has caught up, so the end of the flight doesn't play twice.
   */
  settle(toy: Toy): void {
    if (this.state !== 'flying' || !this.motion) return;
    // Until the server has our throw it still shows the toy in our hand: carry on.
    if (toy.holder && toy.holder !== this.side) {
      this.state = 'free';
    } else if (toyResting(this.motion)) {
      const agree = toy.holder === null && toy.y === 0 && Math.abs(toy.x - this.motion.x) < 0.5;
      if (agree || this.settledMs >= handSettleMs) this.state = 'free';
    }
  }

  /** The toy to draw, while this hand decides where it is. */
  drawn(): (ToyPoint & { frame: number; holder: Side | null }) | undefined {
    if (this.state === 'holding') return { ...this.position, frame: toyHeldFrame, holder: this.side };
    if (this.state === 'flying' && this.motion) {
      return { x: this.motion.x, y: this.motion.y, frame: toyFrame(this.motion), holder: null };
    }
    return undefined;
  }
}
