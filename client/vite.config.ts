/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/**
 * The loading screen shows before any script runs, so its dog and toy frames are written
 * into index.html as data URIs: no request, and the dog runs from the first paint.
 * (index.html can't link ../assets directly in development.)
 */
function loaderArt(): Plugin {
  const range = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
  // [CSS property, file in assets/dog]: the dog, and the toy it chases.
  const frames = [
    ['dog-idle-1', 'dog_idle_1'],
    ...range(4).map(i => [`dog-run-${i}`, `dog_run_${i}`]),
    ...range(7).map(i => [`dog-jump-${i}`, `dog_jump_${i}`]),
    ...range(8).map(i => [`toy-${i}`, `toy${i}`]),
    ...range(4).map(i => [`toy-held-${i}`, `toy_held${i}`]),
  ];
  return {
    name: 'loader-art',
    transformIndexHtml(html) {
      const properties = frames.map(([property, name]) => {
        const file = new URL(`../assets/dog/${name}.png`, import.meta.url);
        return `--${property}: url(data:image/png;base64,${readFileSync(file).toString('base64')});`;
      });
      return html.replace('<!-- loader-art -->', `<style>:root { ${properties.join(' ')} }</style>`);
    },
  };
}

/** The game server, which the dev server hands the API, the game and the sign-in to. */
const gameServer = 'http://127.0.0.1:8000';

/** The body the page starts with (index.html), and the one that asks for the passphrase. */
const loadingBody = '<body data-loading>';
const signInBody = '<body data-sign-in>';

/**
 * Sign-in in development, as in the built game: before serving a page, ask the game
 * server whether it would, and pass on its redirect (to /login, or to your own home).
 * The rules stay in one place, server/access.py. At /login the page asks for the
 * passphrase, as server/access.py marks it; the form still posts to the game server.
 * (The game server reads the built page when it starts: after building the client,
 * restart it.)
 */
function devSignIn(): Plugin {
  return {
    name: 'dev-sign-in',
    apply: 'serve',
    transformIndexHtml(html, context) {
      if (context.originalUrl?.split('?')[0] !== '/login') return html;
      if (!html.includes(loadingBody)) throw new Error(`index.html has no ${loadingBody} to mark for signing in.`);
      return html.replace(loadingBody, signInBody);
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = request.url ?? '/';
        const path = url.split('?')[0];
        if (request.method !== 'GET' || !request.headers.accept?.includes('text/html')
            || path === '/login' || /^\/(assets|api|ws)\//.test(path)) return next();
        try {
          const answer = await fetch(gameServer + url, {
            headers: { cookie: request.headers.cookie ?? '' }, redirect: 'manual',
          });
          const location = answer.headers.get('location');
          if (answer.status >= 300 && answer.status < 400 && location) {
            response.writeHead(answer.status, { location, 'cache-control': 'no-store' }).end();
          } else {
            next();
          }
        } catch {
          response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
            .end('The game server is not running. Start it with: uv run uvicorn server.app:app --reload --env-file .env');
        }
      });
    },
  };
}

export default defineConfig({
  // All artwork lives in ../assets and is imported (see src/art.ts), so nothing is
  // copied by path: the build holds only used files, content-hashed or inlined.
  publicDir: false,
  plugins: [loaderArt(), devSignIn()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    // The server reads it to let the sign-in's own files through before sign-in.
    manifest: true,
  },
  server: {
    // assets/ and world.json sit beside client/, outside Vite's default dev root.
    fs: { allow: ['..'] },
    proxy: {
      '/api': { target: gameServer },
      '/ws': { target: 'ws://127.0.0.1:8000', ws: true },
      // Sending the passphrase. The page at /login is Vite's own index.html.
      '^/login$': { target: gameServer, bypass: request => request.method === 'GET' ? request.url : undefined },
    },
  },
});
