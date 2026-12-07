import type { RallyEvent } from './rally-feed';

/** A place in the world, as the toy has it: x, and height above the ground (negative is up). */
export interface WorldPoint { x: number; y: number }

// Kept this far inside the top of the screen, in CSS pixels.
const edge = 16;

interface Popup { element: HTMLElement; at: WorldPoint }

/**
 * Words that pop up in the world while playing catch: each one stays where it
 * appeared in the world, rises and fades (style.css), then goes.
 */
export class RallyPopups {
  private layer: HTMLElement;
  private popups: Popup[] = [];

  constructor(parent: HTMLElement) {
    this.layer = document.createElement('div');
    this.layer.className = 'rally-popups';
    this.layer.setAttribute('aria-hidden', 'true');
    parent.append(this.layer);
  }

  show(event: RallyEvent, at: WorldPoint): void {
    const element = document.createElement('div');
    element.className = `rally-popup rally-${event.kind}`;
    const text = document.createElement('span');
    text.textContent = event.text;
    element.append(text);
    const popup = { element, at };
    text.addEventListener('animationend', () => {
      element.remove();
      this.popups = this.popups.filter(other => other !== popup);
    });
    this.popups.push(popup);
    this.layer.append(element);
  }

  /** Each frame: keep every popup over its place. `toPage` gives CSS pixels on the page. */
  render(toPage: (point: WorldPoint) => { x: number; y: number }): void {
    if (!this.popups.length) return;
    const bounds = this.layer.getBoundingClientRect();
    for (const { element, at } of this.popups) {
      const { x, y } = toPage(at);
      // A toy thrown up out of view still shows its number, at the top of the screen.
      const top = Math.max(y - bounds.top, element.firstElementChild!.clientHeight + edge);
      element.style.transform = `translate(${Math.round(x - bounds.left)}px, ${Math.round(top)}px)`;
    }
  }
}
