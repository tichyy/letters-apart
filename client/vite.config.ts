/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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

/**
 * Sign-in in development, as in the built game: before serving a page, ask the game
 * server whether it would, and pass on its redirect (to /login, or to your own home).
 * The rules stay in one place, server/access.py. The sign-in page itself is the game
 * server's, built: after changing it, build the client and restart the server.
 */
function devSignIn(): Plugin {
  return {
    name: 'dev-sign-in',
    apply: 'serve',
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
    rollupOptions: {
      input: {
        index: fileURLToPath(new URL('index.html', import.meta.url)),
        login: fileURLToPath(new URL('login.html', import.meta.url)),
      },
    },
    // The server reads it to let the sign-in page's own files through before sign-in.
    manifest: true,
  },
  server: {
    // assets/ and world.json sit beside client/, outside Vite's default dev root.
    fs: { allow: ['..'] },
    proxy: {
      '/api': { target: gameServer },
      '/ws': { target: 'ws://127.0.0.1:8000', ws: true },
      // The sign-in page and its built files (the game's own come from Vite).
      '^/login$': { target: gameServer },
      '/assets/': { target: gameServer },
    },
  },
});
