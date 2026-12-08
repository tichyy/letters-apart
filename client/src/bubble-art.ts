/*
 * Speech bubble art, drawn in code on a grid of art pixels the size of the
 * characters' own (viewport.ts sets --art-pixel), so the outline is as thick as
 * theirs. A bubble is a soft rectangle, a little uneven so it is easy on the eye:
 * each corner rounded by a different amount, and its top and bottom (and a tall
 * bubble's right side) stepping out a pixel along part of their length. The steps
 * sit at fixed fractions of the bubble's size, so a bubble keeps its look as it
 * grows with the text. The tail hangs below, from the bottom's step.
 *
 * The shape is drawn with the tail on the left; a bubble with its tail on the right
 * is the same drawing mirrored.
 */

type Tail = 'left' | 'right';

/** What each art pixel of a bubble is. */
export const Cell = { Empty: 0, Line: 1, Paper: 2 } as const;
type Cell = typeof Cell[keyof typeof Cell];

/** The tail's rows below the bubble, in art pixels. */
export const tailHeight = 5;
/** The tail's width where it meets the bubble, in art pixels. */
const tailWidth = 3;
/** How far in from the bubble's side the tail hangs, at most, in art pixels. */
const tailMaxInset = 15;
/** From this many art pixels tall (two lines of text and more), the right side steps out too. */
const tallHeight = 26;

/** A rectangle with rounded corners, in art pixels: its edges, and its corners'
 * radii from the top left, clockwise. */
interface RoundedRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  radii: [number, number, number, number];
}

/** Whole art pixels in a length of device pixels: what is left over stays clear. */
export function artPixels(devicePixels: number, unit: number): number {
  return Math.floor(devicePixels / unit);
}

/** The column the tail's tip is in, from the bubble's side: under the middle of a
 * small bubble, and no further in than tailMaxInset on a wide one. */
function tipColumn(width: number): number {
  return Math.max(1, Math.min(tailMaxInset, Math.round(width / 2) - 3));
}

/** From the bubble's side to the middle of its tail's tip, in art pixels. */
export function tipInset(width: number): number {
  return tipColumn(width) + 0.5;
}

/**
 * The paper of a bubble `width` by `height` art pixels, tail on the left, as
 * rectangles to fill. Each stops a pixel short of the bubble's edge, which leaves
 * room for the outline; the steps reach that pixel where the body does not.
 */
function shape(width: number, height: number): RoundedRect[] {
  const tall = height >= tallHeight;
  const along = (fraction: number) => Math.round(width * fraction);
  const rects: RoundedRect[] = [
    // The body, a pixel in from the top and bottom (and a tall bubble's right side).
    { left: 1, top: 2, right: tall ? width - 2 : width - 1, bottom: height - 2, radii: [6, 4, 5, 6] },
    // The top steps up over its right half.
    { left: along(0.4), top: 1, right: along(0.88), bottom: height - 2, radii: [3, 4, 0, 0] },
    // The bottom steps down over its left half, where the tail hangs.
    { left: along(0.1), top: 2, right: along(0.56), bottom: height - 1, radii: [0, 0, 3, 3] },
  ];
  if (tall) {
    // The right side steps out around its middle.
    const top = Math.round(height * 0.25), bottom = Math.round(height * 0.7);
    rects.push({ left: along(0.5), top, right: width - 1, bottom, radii: [0, 3, 3, 0] });
  }
  return rects;
}

/** Whether a point is inside a rounded rectangle. */
function contains({ left, top, right, bottom, radii }: RoundedRect, x: number, y: number): boolean {
  if (x < left || x > right || y < top || y > bottom) return false;
  const corners: [number, number][] = [[left, top], [right, top], [right, bottom], [left, bottom]];
  return corners.every(([cornerX, cornerY], index) => {
    const radius = radii[index];
    // The centre of the corner's arc; only beyond it, both ways, is the corner cut.
    const centreX = cornerX === left ? left + radius : right - radius;
    const centreY = cornerY === top ? top + radius : bottom - radius;
    const beyondX = cornerX === left ? x < centreX : x > centreX;
    const beyondY = cornerY === top ? y < centreY : y > centreY;
    return !(beyondX && beyondY) || (x - centreX) ** 2 + (y - centreY) ** 2 <= radius * radius;
  });
}

/** A grid of cells, row by row, with every lookup outside it Empty. */
class Grid {
  readonly cells: Uint8Array;

  readonly width: number;
  readonly height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.cells = new Uint8Array(width * height);
  }

  get(x: number, y: number): Cell {
    const inside = x >= 0 && x < this.width && y >= 0 && y < this.height;
    return inside ? this.cells[y * this.width + x] as Cell : Cell.Empty;
  }

  set(x: number, y: number, cell: Cell): void {
    this.cells[y * this.width + x] = cell;
  }

  mirror(): void {
    for (let y = 0; y < this.height; y++) this.cells.subarray(y * this.width, (y + 1) * this.width).reverse();
  }
}

/** Fill in the tail: its tip below, its outer edge straight up from it, its inner
 * edge sloping back up to the bubble. Each column runs up until it meets paper. */
function drawTail(grid: Grid, width: number): void {
  const tip = tipColumn(width);
  for (let i = 0; i < tailWidth; i++) {
    const x = tip + i;
    const lowest = grid.height - 2 - Math.round(i * tailHeight / tailWidth);
    for (let y = lowest; y >= 0 && grid.get(x, y) !== Cell.Paper; y--) grid.set(x, y, Cell.Paper);
  }
}

/** Outline the paper: every empty cell beside paper, across or up and down. */
function drawOutline(grid: Grid): void {
  const paper = (x: number, y: number) => grid.get(x, y) === Cell.Paper;
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (grid.get(x, y) === Cell.Empty && (paper(x - 1, y) || paper(x + 1, y) || paper(x, y - 1) || paper(x, y + 1))) {
        grid.set(x, y, Cell.Line);
      }
    }
  }
}

/**
 * A bubble `width` by `height` art pixels, with its tail in `tailHeight` more rows
 * below: one Cell per art pixel, row by row. The same size always draws the same.
 */
export function bubbleCells(width: number, height: number, tail: Tail): Uint8Array {
  const grid = new Grid(width, height + tailHeight);
  const rects = shape(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Each cell is paper if its centre is.
      if (rects.some(rect => contains(rect, x + 0.5, y + 0.5))) grid.set(x, y, Cell.Paper);
    }
  }
  drawTail(grid, width);
  drawOutline(grid);
  if (tail === 'right') grid.mirror();
  return grid.cells;
}

const colours: Record<Cell, [number, number, number, number]> = {
  [Cell.Empty]: [0, 0, 0, 0],
  [Cell.Line]: [19, 14, 26, 255],
  [Cell.Paper]: [250, 252, 246, 255],
};

/**
 * Paint a bubble `width` by `height` device pixels, with its tail below, into
 * `target`: one canvas at the screen's own resolution, each art pixel `unit` device
 * pixels square. What is left over, less than an art pixel, stays clear on the side
 * away from the tail, so the tail's tip is tipInset from the side it hangs on.
 */
export function paintBubble(target: HTMLCanvasElement, width: number, height: number, unit: number, tail: Tail): void {
  const columns = artPixels(width, unit), rows = artPixels(height, unit) + tailHeight;
  const pixels = new ImageData(columns, rows);
  bubbleCells(columns, rows - tailHeight, tail).forEach((cell, index) => pixels.data.set(colours[cell as Cell], index * 4));
  const art = Object.assign(document.createElement('canvas'), { width: columns, height: rows });
  art.getContext('2d')!.putImageData(pixels, 0, 0);

  target.width = width;
  target.height = height + tailHeight * unit;
  const context = target.getContext('2d')!;
  context.imageSmoothingEnabled = false;
  context.drawImage(art, tail === 'left' ? 0 : width - columns * unit, 0, columns * unit, rows * unit);
}
