import world from '../../world.json';

/**
 * The toy's flight, as the server runs it (server/toy.py): the thrower's screen plays
 * a throw out at once rather than waiting to hear it back. Must match the server step
 * for step; see tests/test_toy_parity.py.
 */
export interface ToyMotion {
  x: number;
  // Height above lying on the ground: 0 there, negative is up.
  y: number;
  vx: number;
  vy: number;
  // Fractional spin frame, 0 to 8.
  spin: number;
}

const {
  frames: toyFrames, flat: toyFlat, bounceAbove: toyBounceAbove, bounceKeep: toyBounceKeep,
  bounceSlide: toyBounceSlide, friction: toyFriction, wallKeep: toyWallKeep,
  spinPerSpeed: toySpinPerSpeed, minSpin: toyMinSpin,
} = world.toy;
export const toyHeldFrame = world.toy.heldFrame;

export function toyResting(motion: ToyMotion): boolean {
  return motion.y === 0 && motion.vy === 0 && motion.vx === 0;
}

export function toyFrame(motion: ToyMotion): number {
  return Math.trunc(motion.spin) % toyFrames;
}

/** One server step of a toy nobody holds. */
export function stepToy(motion: ToyMotion): ToyMotion {
  if (toyResting(motion)) return motion;
  const dt = 1 / world.tickRate;
  let { x, y, vx, vy, spin } = motion;
  if (y < 0 || vy < 0) {
    vy += world.gravity * dt;
    y = Math.min(0, y + vy * dt);
    spin = (spin + Math.max(toyMinSpin, Math.abs(vx) * toySpinPerSpeed) * dt) % toyFrames;
    if (y === 0) {
      if (vy > toyBounceAbove) {
        vy = -vy * toyBounceKeep;
        vx *= toyBounceSlide;
      } else {
        vy = 0;
        spin = nearestFlat(spin);
      }
    }
  } else {
    const slowed = Math.max(0, Math.abs(vx) - toyFriction * dt);
    vx = vx > 0 ? slowed : -slowed;
  }
  x += vx * dt;
  if (!(world.minX <= x && x <= world.maxX)) {
    x = Math.max(world.minX, Math.min(world.maxX, x));
    vx = -vx * toyWallKeep;
  }
  return { x, y, vx, vy, spin };
}

function nearestFlat(spin: number): number {
  const turn = (flat: number) => {
    const distance = Math.abs(spin - flat) % toyFrames;
    return Math.min(distance, toyFrames - distance);
  };
  // The first on a tie, as Python's min() picks.
  return toyFlat.reduce((best, flat) => (turn(flat) < turn(best) ? flat : best));
}
