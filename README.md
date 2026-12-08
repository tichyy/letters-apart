<div align="center">

# jtpost

A 2-player world for writing postcards to each other and playing minigames.



[![CI](https://github.com/tichyy/letters-apart/actions/workflows/ci.yaml/badge.svg)](https://github.com/tichyy/letters-apart/actions/workflows/ci.yaml)
![Phaser](https://img.shields.io/badge/Phaser-4-8a2be2)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178c6)
![Python](https://img.shields.io/badge/Python-3.15+-3776ab)
![FastAPI](https://img.shields.io/badge/FastAPI-009688)

</div>

> Disclaimer: Most of the implementation is generated with Claude Code & Codex.  

> This project also served as a bit of an exploration of agentic coding: I compared Claude Code, Codex and Gemini and tried different approaches based on the current "best practices" I've found. 

## Features

This 2D pixelart game is a simple world for 2 players, each player has a home where they can both write a postcard and carry it to the other players' mailbox. 

The features include sending/receiving postcards, attaching photos to postcards, playing fetch with the dog, playing catch with the dog toy and a real-time chat.

The game works both on desktop with and phones.

## How it works

```mermaid
flowchart LR
    A[Left player] <-->|WebSocket| S[Game server]
    B[Right player] <-->|WebSocket| S
    S --> D[(Postcards & photos)]
```

The game runs in the browser with Phaser, and a FastAPI server keeps both players in sync over WebSockets. Postcards are saved in SQLite, and photos are stored as files on disk.

## Quick start

Prerequisities: [Docker](https://docs.docker.com/get-docker/)

```sh
git clone git@github.com:tichyy/letters-apart.git && cd letters-apart
cp .env.example .env

docker compose up --build
```

Open <http://localhost:8000> and sign in with one passphrase.  
> Tip: Use a private window to play the other side.

## Development

Prerequisities: [uv](https://docs.astral.sh/uv/) and [Node.js](https://nodejs.org) 26

```sh
uv sync
npm --prefix client ci
npm --prefix client run build 
```

Run the game server and the client dev server in two terminals:

```sh
uv run uvicorn server.app:app --reload --env-file .env
npm --prefix client run dev
```

Open <http://localhost:5173>

### Tests

```sh
uv run pytest -q
npm --prefix client test
```

## Configuration

| Variable | Description |
| --- | --- |
| `POSTCARD_ACCESS_LEFT` | Left player's passphrase |
| `POSTCARD_ACCESS_RIGHT` | Right player's passphrase (must be different) |
| `POSTCARD_REQUIRE_AUTH` | `1` to require sign-in |
| `POSTCARD_DB` | Database path (defaults to `data/postcards.sqlite3`) |

## Deployment

The app deploys to [Railway](https://railway.com) as a single service using the
included `Dockerfile` and `railway.json`:

1. Create a service from this repository.
2. Attach a volume mounted at `/data`.
3. Set `POSTCARD_ACCESS_LEFT` and `POSTCARD_ACCESS_RIGHT`.
4. Generate a public domain.

## Tech stack

- Client: [Phaser 4](https://phaser.io), TypeScript, [Vite](https://vite.dev)
- Server: [FastAPI](https://fastapi.tiangolo.com), Uvicorn
- Storage: SQLite, photos on disk
