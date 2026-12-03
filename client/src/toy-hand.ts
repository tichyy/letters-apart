import world from '../../world.json';
import type { Side, Toy } from './protocol';
import { stepToy, toyFrame, toyHeldFrame, toyResting, type ToyMotion } from './toy-physics';

/** A place for the toy: x, and height above where it lies on the ground (negative is up). */
export interface ToyPoint { x: number; y: number }

export interface Throw { x: number; y: number; vx: number; vy: number }

// How close to the toy a press must land, in world units: a fingertip is broader.
const handMouseHit = 10;
const handTouchHit = 22;
// A throw takes its speed from this much of the hand's last movement.
const handThrowWindowMs = 100;
// Holds go out at most this often, and at least this often while the hand is still,
// so the server knows it hasn't been dropped.
const handSendEveryMs = 1000 / 30;
const handHeartbeatMs = 1000;
// After a throw this screen plays the flight itself. Once it settles, it hands over to
// the server's toy as soon as both agree, or after this long regardless.
const handSettleMs = 1000;
const handStepMs = 1000 / world.tickRate;

/** Where `player` reaches from, in toy coordinates: the middle of their body. */
export function reachCenter(player: { x: number; y: number }): ToyPoint {
  return { x: player.x, y: player.y - world.reachHeight + world.toyLift };
}

export function inReach(toy: ToyPoint, player: { x: number; y: number }): boolean {
  const center = reachCenter(player);
  return Math.hypot(toy.x - center.x, toy.y - center.y) <= world.toyReach;
}

/**
 * This player's hand on the toy. While it holds the toy, or plays out its throw, the
 * toy is drawn where the hand says rather than where the server last had it.
 */
export class ToyHand {
  state: 'free' | 'holding' | 'flying' = 'free';
  private position: ToyPoint = { x: 0, y: 0 };
  private motion?: ToyMotion;
  // Where the pointer was, recently: a throw takes the pointer's speed, not the toy's,
  // which stops at the edge of reach while the hand sweeps on past it.
  private samples: { t: number; x: number; y: number }[] = [];
  private confirmed = false;
  private sent?: { t: number; x: number; y: number };
  private accumulator = 0;
  private settledMs = 0;

  constructor(readonly side: Side) {}

  /** Can a press at `pointer` pick up the toy drawn at `toy`? */
  canGrab(pointer: ToyPoint, toy: ToyPoint & { holder: Side | null }, player: { x: number; y: number }, touch: boolean): boolean {
    if (this.state === 'holding' || (toy.holder && toy.holder !== this.side)) return false;
    const hit = touch ? handTouchHit : handMouseHit;
    return Math.hypot(pointer.x - toy.x, pointer.y - toy.y) <= hit && inReach(toy, player);
  }

  grab(toy: ToyPoint, now: number): void {
    this.state = 'holding';
    this.confirmed = false;
    this.position = { x: toy.x, y: toy.y };
    this.samples = [{ t: now, x: toy.x, y: toy.y }];
    this.sent = undefined;
  }

  /** The server's answer to a grab. */
  confirm(ok: boolean): void {
    if (this.state !== 'holding') return;
    if (ok) this.confirmed = true;
    else this.state = 'free';
  }

  /** Follow the pointer, kept within reach of `player`, inside the world, above ground. */
  move(pointer: ToyPoint, player: { x: number; y: number }, now: number): void {
    if (this.state !== 'holding') return;
    const center = reachCenter(player);
    let dx = pointer.x - center.x, dy = pointer.y - center.y;
    const distance = Math.hypot(dx, dy);
    if (distance > world.toyReach) {
      dx *= world.toyReach / distance;
      dy *= world.toyReach / distance;
    }
    this.position = {
      x: Math.max(world.minX, Math.min(world.maxX, center.x + dx)),
      y: Math.min(0, center.y + dy),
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
      vx = (to.x - from.x) / elapsed * 1000;
      vy = (to.y - from.y) / elapsed * 1000;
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

  /** The server's newest toy: let go of ours when it says so, or once both agree. */
  observe(toy: Toy): void {
    if (this.state === 'holding') {
      // Before the server answers our grab it still shows the toy free.
      if (this.confirmed && toy.holder !== this.side) this.state = 'free';
    } else if (this.state === 'flying' && this.motion) {
      if (toy.holder) {
        this.state = 'free';
      } else if (toyResting(this.motion)) {
        const agree = toy.y === 0 && Math.abs(toy.x - this.motion.x) < 0.5;
        if (agree || this.settledMs >= handSettleMs) this.state = 'free';
      }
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
