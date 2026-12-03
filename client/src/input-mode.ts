/**
 * Whether the player is playing by touch, which shows the on-screen controls and the
 * larger touch sizing. It follows the input in use, not the input the device has:
 * many PCs have a touchscreen too (Chrome then matches any-pointer: coarse) but are
 * played with a mouse and keyboard.
 *
 * It starts from the primary pointer, becomes touch on a tap, and goes back on a
 * mouse click or a key pressed outside a text field (a phone's on-screen keyboard
 * only types into the chat).
 */
export interface InputEvent {
  type: string;
  pointerType?: string;
  /** The event came from typing in a text field. */
  editable?: boolean;
}

export function touchAfter(touch: boolean, event: InputEvent): boolean {
  if (event.type === 'pointerdown') {
    if (event.pointerType === 'touch') return true;
    if (event.pointerType === 'mouse') return false;
  }
  if (event.type === 'keydown' && !event.editable) return false;
  return touch;
}

let touch: boolean | undefined;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (next === touch) return;
  touch = next;
  document.documentElement.toggleAttribute('data-touch', touch);
  for (const listener of listeners) listener();
}

function editable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select'));
}

/** Whether to lay out for touch now. Starts following the player on first use. */
export function usingTouch(): boolean {
  if (touch === undefined) {
    const primary = matchMedia('(pointer: coarse)');
    set(primary.matches);
    // Turning a 2-in-1 into a tablet changes its primary pointer.
    primary.addEventListener('change', () => set(primary.matches));
    const follow = (event: Event) => set(touchAfter(touch!, {
      type: event.type,
      pointerType: (event as PointerEvent).pointerType,
      editable: editable(event.target),
    }));
    // Capture: the controls stop some events from reaching the window.
    addEventListener('pointerdown', follow, { capture: true });
    addEventListener('keydown', follow, { capture: true });
  }
  return touch!;
}

/** Calls back whenever the player switches between touch and mouse or keyboard. */
export function onInputModeChange(listener: () => void, signal?: AbortSignal): void {
  usingTouch();
  listeners.add(listener);
  signal?.addEventListener('abort', () => listeners.delete(listener));
}
