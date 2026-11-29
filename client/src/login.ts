import favicon from '../../assets/favicon.png';
import { renderCaret } from './caret';
import { masked } from './passphrase';
import { fontPixelFor } from './viewport';
import './login.css';

document.head.append(Object.assign(document.createElement('link'), { rel: 'icon', type: 'image/png', href: favicon }));

// The same letter size as in the game.
const coarse = matchMedia('(pointer: coarse)');
const scale = () => {
  document.documentElement.style.setProperty('--font-pixel', `${fontPixelFor(devicePixelRatio, coarse.matches)}px`);
};
scale();
addEventListener('resize', scale);
coarse.addEventListener('change', scale);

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
});
document.addEventListener('selectionchange', show);
input.addEventListener('select', show);
show();

// Clicking or tapping anywhere comes back to the passphrase (and raises a phone's keyboard).
addEventListener('click', () => input.focus());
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

/** Fade the line away, then go: the loading screen fades in on the same blue. */
const leave = (url: string) => {
  line.dataset.leaving = '';
  setTimeout(() => location.replace(url), calm.matches ? 0 : fade);
};

// Sent from here rather than by the form, so the page stays put: a wrong passphrase
// only clears the line. (Without this script the form still posts by itself.)
let sending = false;
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!input.value || sending) return;
  sending = true;
  try {
    const response = await fetch(form.action, { method: 'POST', body: new URLSearchParams({ code: input.value }) });
    // Signed in, the server sends us on to our home. Back at /login means the
    // browser refused the cookie.
    if (response.redirected && new URL(response.url).pathname !== '/login') {
      leave(response.url);
      return;
    }
    const page = new DOMParser().parseFromString(await response.text(), 'text/html');
    say(page.getElementById('error')?.textContent?.trim() || 'Please try again.');
  } catch {
    say('Please try again.');
  } finally {
    sending = false;
  }
});
