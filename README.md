# Letters Apart

A two-player postcard game built with Phaser and FastAPI. One Python process
serves the built frontend, photo API, and game WebSockets. SQLite and uploaded
photos live on disk.

## Run locally

```sh
cp .env.example .env
docker compose up --build
```

Open <http://localhost:8000> and sign in with a passphrase from `.env`: each one
opens its own home, so use two browsers (or a private window) to play both sides.
The Compose volume preserves postcards and photos across container restarts.
Use Chrome or Firefox: the session cookie is `Secure`, which Safari refuses over
plain HTTP, even on localhost.

### Develop

```sh
npm --prefix client run build   # the sign-in page is served built, even in development
uv run uvicorn server.app:app --reload --env-file .env
npm --prefix client run dev
```

Open <http://localhost:5173>. The development server asks the game server before
serving a page, so sign-in works as in production. After changing the sign-in
page, build the client again and restart the game server.

## Deploy to Railway

See [the Railway deployment guide](docs/railway.md) for the volume, environment
variables, public URL, automatic deployment with **Wait for CI**, and verification
steps. The repository includes `railway.json` and a production Dockerfile; no
separate frontend or database service is required.
Production requires two private player passphrases in Railway's variables. Each
person signs in with their own passphrase, which unlocks only their home and
keeps their browser signed in for 90 days. Add
`POSTCARD_ACCESS_LEFT` and `POSTCARD_ACCESS_RIGHT` before deploying; see the guide
for choosing and sharing the passphrases.
