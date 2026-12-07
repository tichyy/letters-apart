import chat from '../../chat.json';
import type { ChatLine, Side } from './protocol';

/** Each character the pixel font can draw, and its width in the font's pixels. Every
 * one is a single UTF-16 unit, so string indexes count characters. */
const widths = new Map(Object.entries(chat.widths).flatMap(
  ([width, characters]) => [...characters].map(character => [character, Number(width)] as const),
));
// Every character either side takes for whitespace, shared with server/chat.py.
const spaces = new Set(chat.whitespace);
/** The last part of a line's life, in milliseconds, during which it fades out. */
const fadeTime = 300;

/** How wide text the font can draw is, in the font's pixels. */
export function chatWidth(text: string): number {
  let width = 0;
  for (const character of text) width += widths.get(character) ?? 0;
  return width;
}

/** What the pixel font can draw of text, with any whitespace as a plain space. */
function drawable(text: string): string {
  return [...text.normalize('NFC')]
    .map(character => (spaces.has(character) ? ' ' : character))
    .filter(character => widths.has(character))
    .join('');
}

/** As much of the start of drawable text as fits in `room` pixels. */
function fit(text: string, room: number): string {
  let used = 0;
  let end = 0;
  while (end < text.length && used + widths.get(text[end])! <= room) used += widths.get(text[end++])!;
  return text.slice(0, end);
}

/** Keep what the pixel font can draw, with any whitespace as a plain space, up to the
 * width limit: lines of narrow letters may be longer than lines of wide ones, but
 * every full line fills about the same room. server/chat.py cleans the same way. */
export function cleanChat(text: string): string {
  return fit(drawable(text), chat.maxWidth);
}

/**
 * A chat field after an edit, `before` becoming `after` with the caret at `caret`:
 * cleaned, and within the width limit. As in a field with a maxlength, what the edit
 * typed or pasted is cut short to fit, and nothing already there is lost. Returns
 * the text and where the caret goes, just after what was kept of the typing.
 */
export function fitEdit(before: string, after: string, caret: number): { text: string; caret: number } {
  // An edit changes only what is before the caret: what is after it was there before.
  const edited = drawable(after.slice(0, caret));
  const tail = drawable(after.slice(caret));
  const previous = drawable(before);
  // The start the edit left alone, and the rest before the caret, which it typed. When
  // the field grew, at least that much was typed: "a" typed before "ab" is the first a.
  const grew = Math.max(0, edited.length + tail.length - previous.length);
  let kept = 0;
  while (kept < edited.length - grew && edited[kept] === previous[kept]) kept++;
  const head = edited.slice(0, kept);
  const typed = fit(edited.slice(kept), Math.max(0, chat.maxWidth - chatWidth(head) - chatWidth(tail)));
  // Cleaned once more, should what was already there be too wide on its own.
  const text = cleanChat(head + typed + tail);
  return { text, caret: Math.min(text.length, head.length + typed.length) };
}

/** Milliseconds a line stays up: longer lines get longer to read. */
export function lineLifetime(text: string): number {
  return Math.min(chat.lifetime.max, chat.lifetime.base + chat.lifetime.perCharacter * text.length);
}

interface Line {
  id: string; text: string; expires: number; pending: boolean;
  /** When it goes: its own expiry, or a line's before it if that is later. */
  leaves: number;
}

export interface Bubble {
  lines: { id: string; text: string; opacity: number }[];
  /** Being typed, shown below the lines; null when nobody is typing. */
  draft: string | null;
}

/** What each speech bubble holds. Times are performance.now() milliseconds. */
export class ChatLog {
  private lines: Record<Side, Line[]> = { left: [], right: [] };
  private drafts: Record<Side, string | null> = { left: null, right: null };

  /** Replace everything with the server's view, after (re)connecting. */
  sync(lines: ChatLine[], drafts: Record<Side, string>, now: number): void {
    this.lines = { left: [], right: [] };
    for (const line of lines) this.add(line, now, false);
    for (const side of ['left', 'right'] as const) this.drafts[side] = drafts[side] || null;
  }

  /** A line the server confirmed. */
  said(line: ChatLine, now: number): void {
    // Our own line was already shown when we sent it, and what we've typed since
    // is our next draft, not the one this line replaced.
    const ours = this.lines[line.side].some(other => other.id === line.id && other.pending);
    this.add(line, now, false);
    if (!ours) this.drafts[line.side] = null;
  }

  /** A line we sent, shown before the server confirms it. */
  pending(side: Side, id: string, text: string, now: number): void {
    this.add({ side, id, text, remaining: lineLifetime(text) }, now, true);
  }

  /** The server refused a line we sent: take it back. Returns whether it was ours. */
  fail(id: string): boolean {
    for (const side of ['left', 'right'] as const) {
      const lines = this.lines[side];
      const index = lines.findIndex(line => line.id === id && line.pending);
      if (index >= 0) {
        lines.splice(index, 1);
        return true;
      }
    }
    return false;
  }

  draft(side: Side, text: string | null): void {
    this.drafts[side] = text;
  }

  bubble(side: Side, now: number): Bubble {
    // Lines leave in the order they were said: one stays up at least as long as the
    // lines before it (server/chat.py does the same). Worked out here rather than when
    // a line arrives, so a refused line no longer holds up the ones after it.
    let latest = -Infinity;
    for (const line of this.lines[side]) latest = line.leaves = Math.max(line.expires, latest);
    const lines = this.lines[side] = this.lines[side].filter(line => line.leaves > now);
    const draft = this.drafts[side];
    // At most `chat.lines` lines in a bubble, the draft included.
    const shown = lines.slice(Math.max(0, lines.length - (chat.lines - (draft === null ? 0 : 1))));
    return {
      lines: shown.map(({ id, text, leaves }) => ({ id, text, opacity: Math.min(1, (leaves - now) / fadeTime) })),
      draft,
    };
  }

  private add(line: ChatLine, now: number, pending: boolean): void {
    const lines = this.lines[line.side];
    const expires = now + line.remaining;
    const entry = { id: line.id, text: line.text, expires, leaves: expires, pending };
    // Confirming a line we already show keeps its place among lines sent after it.
    const index = lines.findIndex(other => other.id === line.id);
    if (index >= 0) lines[index] = entry;
    else lines.push(entry);
    // Keep the confirmed lines the server keeps (its last few), and every line still
    // waiting for it: one the server refuses mustn't have pushed out a good line.
    // bubble() shows only the last few of these.
    const kept = new Set(lines.filter(other => !other.pending).slice(-chat.lines));
    this.lines[line.side] = lines.filter(other => other.pending || kept.has(other));
  }
}
