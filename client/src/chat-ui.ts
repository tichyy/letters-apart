import { artPixels, paintBubble, tailHeight, tipInset } from './bubble-art';
import { layoutBubbles, type BubbleBox, type Speaker } from './bubble-layout';
import { renderCaret } from './caret';
import { ChatLog, fitEdit, type Bubble } from './chat';
import { randomId } from './connection';
import { snapToGrid } from './pixel-grid';
import type { ClientMessage, Message, Side } from './protocol';

/** Drafts go out at most this often, in milliseconds; the last one always goes. */
const draftInterval = 50;
/** Gap kept between a bubble and the screen edge, in CSS pixels. */
const edgeGap = 8;

export interface BubbleAnchor {
  /** Above the character's head, in CSS pixels. */
  x: number;
  y: number;
}

/** A showing bubble's art and where it is on the page, in CSS pixels. */
export interface BubbleHole {
  art: HTMLCanvasElement;
  left: number;
  top: number;
}

interface BubbleParts {
  element: HTMLElement;
  /** The bubble's art, painted to its size (bubble-art.ts). */
  art: HTMLCanvasElement;
  text: HTMLElement;
}

/**
 * Speech-bubble chat. T (or the chat button) opens a hidden text field: what is typed
 * shows live in the player's own bubble and the partner's, and Enter says it.
 */
export class ChatUI {
  private log = new ChatLog();
  private input: HTMLInputElement;
  private bubbles: Record<Speaker, BubbleParts>;
  private rendered: Record<Speaker, string> = { left: '', right: '', dog: '' };
  private painted: Record<Speaker, string> = { left: '', right: '', dog: '' };
  /** The corner each showing bubble's tail hangs from, kept from frame to frame. */
  private tails: Partial<Record<Speaker, Side>> = {};
  /** What the dog says (dog-mood.ts), if anything. */
  private dogSays: string | null = null;
  private side?: Side;
  private opened = false;
  /** What the field held after the last edit, cleaned and within the width limit. */
  private field = '';
  /** The draft the server has for us; null when we can't be sure. */
  private sentDraft: string | null = '';
  private lastDraftAt = -Infinity;
  private draftTimer?: number;

  private readonly send: (message: ClientMessage) => boolean;
  private readonly changed: () => void;
  /** Touch screens keep the keyboard up after sending, for the next line. */
  private readonly stayOpen: () => boolean;

  constructor(
    /** The bubbles go just behind this: the game cuts holes for them (world-view.ts). */
    game: HTMLElement,
    send: (message: ClientMessage) => boolean,
    changed: () => void,
    stayOpen: () => boolean,
  ) {
    this.send = send;
    this.changed = changed;
    this.stayOpen = stayOpen;
    const layer = document.createElement('div');
    layer.id = 'chat';
    this.bubbles = { left: this.bubble(), right: this.bubble(), dog: this.bubble() };
    this.input = Object.assign(document.createElement('input'), {
      id: 'chat-input', type: 'text', autocomplete: 'off', enterKeyHint: 'send',
    });
    this.input.setAttribute('aria-label', 'Say something');
    this.input.spellcheck = false;
    // Focused only by opening the chat (T or the button), never by Tab.
    this.input.tabIndex = -1;
    layer.append(this.bubbles.dog.element, this.bubbles.left.element, this.bubbles.right.element, this.input);
    game.before(layer);

    this.input.addEventListener('input', event => {
      // Cleaning mid-composition (accents, IMEs) would break it; compositionend does it.
      if (!(event as InputEvent).isComposing) this.clean();
      this.updateDraft();
    });
    this.input.addEventListener('compositionend', () => {
      this.clean();
      this.updateDraft();
    });
    this.input.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        this.say();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.close();
      }
    });
    // Tapping anywhere else (or switching windows) ends typing.
    this.input.addEventListener('blur', () => this.close());
  }

  get open(): boolean { return this.opened; }

  connected(side: Side): void {
    this.side = side;
  }

  show(): void {
    if (!this.side || this.opened) return;
    this.opened = true;
    this.log.draft(this.side, '');
    // Synchronously within the key press or tap, or phones won't raise the keyboard.
    this.input.focus({ preventScroll: true });
    this.changed();
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.clearField();
    this.input.blur();
    if (this.side) this.log.draft(this.side, null);
    this.cancelDraft();
    this.sendDraft('');
    this.changed();
  }

  /** The dog's line, shown in its bubble while it is in view; null for none. */
  setDog(text: string | null): void {
    this.dogSays = text;
  }

  toggle(): void {
    if (this.opened) this.close();
    else this.show();
  }

  receive(message: Message): void {
    const now = performance.now();
    if (message.type === 'chat') {
      this.log.sync(message.lines, message.drafts, now);
      // The server forgot our draft when we reconnected; send it again.
      this.sentDraft = '';
      if (this.opened) this.updateDraft();
      else if (this.side) this.log.draft(this.side, null);
    } else if (message.type === 'said') {
      this.log.said(message.line, now);
    } else if (message.type === 'draft' && message.side !== this.side) {
      this.log.draft(message.side, message.text || null);
    }
  }

  /** A refused line of ours comes back out of the bubble. */
  fail(requestId: string): void {
    if (!this.log.fail(requestId)) return;
    // A refused line doesn't end the draft it came from on the server, so the
    // partner would keep seeing it: send what we're typing now (or nothing).
    this.sentDraft = null;
    this.cancelDraft();
    this.sendDraft(this.opened ? this.input.value : '');
  }

  /** Each frame: a bubble over each character in view (undefined: not in view).
   * Returns the bubbles shown, for the game to cut out of the world above them. */
  render(anchors: Partial<Record<Speaker, BubbleAnchor>>): BubbleHole[] {
    if (!this.side) return [];
    const now = performance.now();
    // Fill both bubbles, then measure both, then place both together: every read
    // before any write, so the frame lays out once.
    const shown: { side: Speaker; lines: Bubble['lines'] }[] = [];
    for (const side of ['left', 'right', 'dog'] as const) {
      const { element } = this.bubbles[side];
      const bubble: Bubble = side === 'dog'
        ? { lines: this.dogSays ? [{ id: 'dog', text: this.dogSays, opacity: 1 }] : [], draft: null }
        : this.log.bubble(side, now);
      if (!anchors[side] || (!bubble.lines.length && bubble.draft === null)) {
        if (!element.hidden) element.hidden = true;
        delete this.tails[side];
        continue;
      }
      element.hidden = false;
      // Only the one typing sees where their caret is.
      const caret = side === this.side && this.opened ? this.input.selectionStart ?? this.input.value.length : undefined;
      this.fill(side, bubble, caret);
      shown.push({ side, lines: bubble.lines });
    }
    // Nothing to measure: no reading styles or layout on the frames without bubbles.
    if (!shown.length) return [];
    const ratio = devicePixelRatio;
    // Bubbles are drawn in the characters' art pixels (bubble-art.ts): device pixels
    // per art pixel, a whole number (viewport.ts), and CSS pixels per art pixel.
    const unit = Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--art-pixel')) * ratio) || 4;
    const artPixel = unit / ratio;
    const bounds = this.input.parentElement!.getBoundingClientRect();
    const boxes: Partial<Record<Speaker, BubbleBox>> = {};
    for (const { side } of shown) {
      const anchor = anchors[side]!;
      const { width, height } = this.bubbles[side].element.getBoundingClientRect();
      // The tail hangs further in on a wider bubble; its art is whole art pixels wide.
      const tip = tipInset(artPixels(Math.round(width * ratio), unit)) * artPixel;
      boxes[side] = { x: anchor.x - bounds.left, y: anchor.y - bounds.top, width, height, tipInset: tip };
    }
    // The layer covers only the visible area, so with a phone keyboard up its bottom
    // is the keyboard's top.
    const placements = layoutBubbles(boxes, {
      own: this.side, typing: this.opened, width: bounds.width, height: bounds.height,
      tailHeight: tailHeight * artPixel, gap: edgeGap, previous: this.tails,
    });
    const holes: BubbleHole[] = [];
    for (const { side, lines } of shown) {
      const { element, text, art } = this.bubbles[side];
      const placement = placements[side]!;
      this.tails[side] = placement.tail;
      lines.forEach((line, index) => {
        (text.children[index] as HTMLElement).style.opacity = String(line.opacity);
      });
      // What you type must never be hidden behind your partner's bubble.
      element.style.zIndex = side === this.side ? '1' : '';
      const left = snapToGrid(placement.left, ratio);
      const top = snapToGrid(placement.top, ratio);
      element.style.left = `${left}px`;
      element.style.top = `${top}px`;
      const box = boxes[side]!;
      this.paint(side, placement.tail, Math.round(box.width * ratio), Math.round(box.height * ratio), unit);
      holes.push({ art, left: bounds.left + left, top: bounds.top + top });
    }
    return holes;
  }

  private bubble(): BubbleParts {
    const element = document.createElement('div');
    element.className = 'chat-bubble';
    element.hidden = true;
    const art = document.createElement('canvas');
    const text = document.createElement('div');
    element.append(art, text);
    return { element, art, text };
  }

  /** Repaint a bubble's art when its size or tail changes, in device pixels. */
  private paint(side: Speaker, tail: Side, width: number, height: number, unit: number): void {
    const key = `${width}:${height}:${unit}:${tail}`;
    if (key === this.painted[side]) return;
    this.painted[side] = key;
    const { art } = this.bubbles[side];
    paintBubble(art, width, height, unit, tail);
    art.style.width = `${art.width / devicePixelRatio}px`;
    art.style.height = `${art.height / devicePixelRatio}px`;
  }

  /** Rebuild a bubble's lines only when what it says changes. */
  private fill(side: Speaker, bubble: Bubble, caret?: number): void {
    const key = JSON.stringify([bubble.lines.map(line => [line.id, line.text]), bubble.draft, caret]);
    if (key === this.rendered[side]) return;
    this.rendered[side] = key;
    const element = this.bubbles[side].text;
    element.replaceChildren(...bubble.lines.map(line => this.line(line.text)));
    if (bubble.draft !== null) {
      const draft = this.line(bubble.draft);
      draft.classList.add('chat-draft');
      // Every allowed letter is one UTF-16 unit, so the mark covers a whole letter.
      if (caret !== undefined) renderCaret(draft, bubble.draft, caret);
      element.append(draft);
    }
  }

  private line(text: string): HTMLElement {
    const element = document.createElement('div');
    element.className = 'chat-line';
    element.textContent = text;
    return element;
  }

  /** Drop what the font can't draw, and what was typed past the width limit,
   * keeping the caret after what was kept. */
  private clean(): void {
    const { value, selectionStart } = this.input;
    const { text, caret } = fitEdit(this.field, value, selectionStart ?? value.length);
    this.field = text;
    if (text === value) return;
    this.input.value = text;
    this.input.setSelectionRange(caret, caret);
  }

  /** Empty the field, as after saying a line or closing. */
  private clearField(): void {
    this.input.value = '';
    this.field = '';
  }

  private updateDraft(): void {
    if (!this.side || !this.opened) return;
    this.log.draft(this.side, this.input.value);
    if (this.draftTimer !== undefined) return;
    const wait = this.lastDraftAt + draftInterval - performance.now();
    if (wait <= 0) this.sendDraft(this.input.value);
    // close() cancels this, so it only ever fires while the chat is open.
    else this.draftTimer = window.setTimeout(() => {
      this.draftTimer = undefined;
      this.sendDraft(this.input.value);
    }, wait);
  }

  private cancelDraft(): void {
    clearTimeout(this.draftTimer);
    this.draftTimer = undefined;
  }

  private sendDraft(text: string): void {
    if (text === this.sentDraft) return;
    if (this.send({ type: 'draft', text })) {
      this.sentDraft = text;
      this.lastDraftAt = performance.now();
    }
  }

  private say(): void {
    const text = this.input.value.trim();
    if (!text || !this.side) {
      if (!this.stayOpen()) this.close();
      return;
    }
    const requestId = randomId();
    // Offline, the line stays in the field to send once the connection is back.
    if (!this.send({ type: 'say', requestId, text })) return;
    this.log.pending(this.side, requestId, text, performance.now());
    // Saying a line ends its draft on the server too.
    this.sentDraft = '';
    this.cancelDraft();
    if (!this.stayOpen()) {
      this.close();
      return;
    }
    this.clearField();
    this.log.draft(this.side, '');
  }
}
