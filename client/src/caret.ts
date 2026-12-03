import './caret.css';

/**
 * Text split around the caret: what comes before, the marked letters, and what comes
 * after. The mark covers the letter after the caret (or a selection), or a space's
 * width at the end. Indexes count UTF-16 units, as an input's selection does.
 */
export function caretParts(text: string, start: number, end = start): [string, string, string] {
  const stop = Math.max(end, start + 1);
  return [text.slice(0, start), text.slice(start, stop) || ' ', text.slice(stop)];
}

/** Show text in an element with the caret marked, as chat bubbles and the sign-in do.
 * The mark after the last letter, on a space that is not part of the text, is also
 * `caret-end`; with no text, the mark stands where the first letter will be. */
export function renderCaret(target: HTMLElement, text: string, start: number, end = start): void {
  const [before, marked, after] = caretParts(text, start, end);
  const mark = document.createElement('span');
  mark.className = text && start >= text.length ? 'caret caret-end' : 'caret';
  mark.textContent = marked;
  target.replaceChildren(before, mark, after);
}
