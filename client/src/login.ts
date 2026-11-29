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
// input also covers a password manager filling the field.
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

form.addEventListener('submit', event => {
  // No known passphrase is this short: say so here, without spending an attempt.
  if (input.value.length >= 15) return;
  event.preventDefault();
  if (!input.value) return;
  error.textContent = 'That passphrase is not recognised.';
  delete error.dataset.faded;
});
