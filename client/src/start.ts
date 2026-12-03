import favicon from '../../assets/favicon.png';
import { signIn } from './sign-in';
import { fontPixelFor } from './viewport';
import { usingTouch } from './input-mode';

/**
 * The page's only script: the sign-in first when the server asks for it, then the game,
 * on this same page. A new page would know nothing of the mouse until it next moved,
 * so the system pointer would show over the loading screen and the world.
 *
 * Only this module and what it imports statically are served before sign-in
 * (server/access.py reads them from Vite's manifest). The game is imported
 * dynamically, so its files stay behind the sign-in.
 */
// Imported like all art: an index.html link can't reach ../assets in development.
document.head.append(Object.assign(document.createElement('link'), { rel: 'icon', type: 'image/png', href: favicon }));

const signingIn = document.body.hasAttribute('data-sign-in');
if (signingIn) {
  history.replaceState(null, '', await signIn());
  delete document.body.dataset.signIn;
}
document.getElementById('sign-in')?.remove();
document.body.dataset.loading = '';
try {
  await import('./main');
} catch (error) {
  console.error('The game failed to load', error);
  // Just signed in, its files may not have come (offline, or the browser refused the
  // session cookie): load the game as a page of its own, which also goes back to the
  // sign-in if signed out. Only from here, so a broken game can't reload forever.
  if (signingIn) location.reload();
  else offerRetry();
}

/**
 * The game didn't load: say so on the loading screen, where the dog stops to rest,
 * and try again on any click, tap or key, or when the browser is back online. Trying
 * again is a reload, which also goes back to the sign-in if the session ended.
 */
function offerRetry(): void {
  const loader = document.getElementById('loader');
  if (!loader) return;
  document.documentElement.style.setProperty('--font-pixel', `${fontPixelFor(devicePixelRatio, usingTouch())}px`);
  const note = Object.assign(document.createElement('p'), {
    className: 'note',
    textContent: 'The game could not load. Tap or press any key to try again.',
  });
  loader.dataset.failed = '';
  loader.setAttribute('aria-label', 'Loading failed');
  loader.append(note);
  // Something to press now: show the pointer again.
  delete document.body.dataset.loading;
  const retry = () => location.reload();
  for (const type of ['pointerdown', 'keydown', 'online']) addEventListener(type, retry, { once: true });
}
