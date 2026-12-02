import { renderCaret } from './caret';
import { masked } from './passphrase';
import { fontPixelFor } from './viewport';
import './sign-in.css';

/**
 * Ask for the passphrase until it is right, then resolve with the signed-in player's
 * home (/?player=…). The line has faded by then and the sign-in's listeners are gone;
 * the form stays for start.ts to remove.
 */
export function signIn(): Promise<string> {
  const listening = new AbortController();
  const { signal } = listening;
  const title = document.title;
  document.title = `${title} · Sign in`;

  // The same letter size as in the game.
  const coarse = matchMedia('(pointer: coarse)');
  const scale = () => {
    document.documentElement.style.setProperty('--font-pixel', `${fontPixelFor(devicePixelRatio, coarse.matches)}px`);
  };
  scale();
  addEventListener('resize', scale, { signal });
  coarse.addEventListener('change', scale, { signal });

  const form = document.querySelector<HTMLFormElement>('#sign-in')!;
  const input = form.querySelector<HTMLInputElement>('#code')!;
  const line = document.getElementById('passphrase')!;
  const error = document.getElementById('error')!;

  const show = () => {
    const end = input.value.length;
    const view = masked(input.value, input.selectionStart ?? end, input.selectionEnd ?? end);
    renderCaret(line, view.text, view.start, view.end);
  };
  input.addEventListener('input', () => {
    error.dataset.faded = '';
    show();
  }, { signal });
  document.addEventListener('selectionchange', show, { signal });
  input.addEventListener('select', show, { signal });
  show();

  // Clicking or tapping anywhere comes back to the passphrase (and raises a phone's keyboard).
  addEventListener('click', () => input.focus(), { signal });
  input.focus();

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const fade = 200;

  /** Start again with an empty line, and the error fading in under it. */
  const say = (text: string) => {
    input.value = '';
    show();
    error.textContent = text;
    delete error.dataset.faded;
    if (!calm.matches) error.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fade, easing: 'ease-out' });
  };

  return new Promise(resolve => {
    // Sent from here rather than by the form, so the page stays put: a wrong passphrase
    // only clears the line, and the right one leads into the game on this same page.
    // (Without scripts the form still posts by itself, and the server answers with pages.)
    let sending = false;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!input.value || sending) return;
      sending = true;
      try {
        const response = await fetch(form.action, {
          method: 'POST',
          headers: { accept: 'application/json' },
          body: new URLSearchParams({ code: input.value }),
        });
        const answer = await response.json() as { home?: string; error?: string };
        if (response.ok && answer.home) {
          // Fade the line away, then go: the loading screen fades in on the same blue.
          listening.abort();
          document.title = title;
          line.dataset.leaving = '';
          setTimeout(() => resolve(answer.home!), calm.matches ? 0 : fade);
          return;
        }
        say(answer.error || 'Please try again.');
      } catch {
        say('Please try again.');
      } finally {
        sending = false;
      }
    }, { signal });
  });
}
