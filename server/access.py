"""Two private player passphrases, exchanged for signed HTTPS session cookies."""

import asyncio
import base64
import hashlib
import hmac
import html
import json
import os
import re
import time
from collections import deque
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from starlette.requests import HTTPConnection, Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse
from starlette.websockets import WebSocket

from .closes import SIGN_IN

COOKIE = "__Host-letters-access"
SESSION_SECONDS = 90 * 24 * 60 * 60
# ASGI scope key holding the signed-in side, for handlers behind the middleware.
SESSION_SIDE = "letters.side"
# Sign-in attempts per minute. The per-client limit stops guessing; the much higher
# total only bounds work, so one client can't lock both players out.
ATTEMPTS_PER_CLIENT = 20
ATTEMPTS_TOTAL = 300


# The sign-in and the game are one page, the built index.html: the game loads into it
# once signed in, so the browser keeps the pointer as it was (see client/src/start.ts).
# Where it shows the sign-in's error, and how it is marked to ask for the passphrase.
ERROR_SLOT = "<!-- error -->"
LOADING_BODY = "<body data-loading>"
SIGN_IN_BODY = "<body data-sign-in>"


def page_headers(page: str) -> dict[str, str]:
    """Security headers for the page. One policy for the sign-in and the game, as
    a page keeps the policy it was served with even after the game loads into it."""
    # The loading screen is styled inline, before any script runs: allow exactly that.
    inline = " ".join(
        f"'sha256-{base64.b64encode(hashlib.sha256(style.encode()).digest()).decode()}'"
        for style in re.findall(r"<style>(.*?)</style>", page, re.DOTALL)
    )
    policy = "; ".join(
        [
            "default-src 'none'",
            "script-src 'self'",
            f"style-src 'self' {inline}".rstrip(),
            # Phaser measures the screen with a style attribute on iOS.
            "style-src-attr 'unsafe-inline'",
            # Inlined art and drawn cursors (data:), and photos being edited (blob:).
            "img-src 'self' data: blob:",
            "font-src 'self' data:",
            # The sign-in, the photo API and the game's WebSocket.
            "connect-src 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
            "base-uri 'none'",
        ]
    )
    return {
        # no-referrer makes browsers send Origin: null for form POSTs,
        # which would fail the login's same-origin check.
        "Referrer-Policy": "same-origin",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": policy,
    }


class Access:
    def __init__(self, dist: Path):
        codes = {
            side: os.environ.get(f"POSTCARD_ACCESS_{side.upper()}", "")
            for side in ("left", "right")
        }
        required = os.environ.get("POSTCARD_REQUIRE_AUTH", "0") == "1" or bool(
            os.environ.get("RAILWAY_ENVIRONMENT_ID")
        )
        self.enabled = required or any(codes.values())
        self.attempts: dict[str, deque[float]] = {}
        self.total: deque[float] = deque()
        if not self.enabled:
            return
        # Any passphrase will do, but an empty one would let in an empty form.
        if not all(codes.values()):
            raise ValueError(
                "Set POSTCARD_ACCESS_LEFT and POSTCARD_ACCESS_RIGHT to the two players' passphrases."
            )
        if codes["left"] == codes["right"]:
            raise ValueError("Each player needs a different passphrase.")
        # Slow key derivation protects memorable credentials against offline guesses
        # from a captured signed cookie. It runs once, before the game starts.
        self.key = hashlib.pbkdf2_hmac(
            "sha256",
            json.dumps(codes, sort_keys=True).encode(),
            b"letters-apart-session-v2",
            600_000,
        )
        self.hashes = {
            side: hmac.digest(self.key, code.encode(), "sha256")
            for side, code in codes.items()
        }
        self.page, self.public = sign_in_page(dist)
        self.headers = {**page_headers(self.page), "Cache-Control": "no-store"}

    def issue(self, side: str) -> str:
        payload = f"{side}.{int(time.time()) + SESSION_SECONDS}"
        return f"{payload}.{hmac.digest(self.key, payload.encode(), 'sha256').hex()}"

    def session(self, connection: HTTPConnection) -> tuple[str, int] | None:
        token = connection.cookies.get(COOKIE, "")
        if len(token) > 128:
            return None
        try:
            side, expiry, signature = token.split(".")
            if (
                side not in self.hashes
                or not expiry.isascii()
                or not expiry.isdecimal()
            ):
                return None
            expected = hmac.digest(
                self.key, f"{side}.{expiry}".encode(), "sha256"
            ).hex()
            if not signature.isascii() or not hmac.compare_digest(signature, expected):
                return None
            expires = int(expiry)
            return (side, expires) if time.time() < expires else None
        except ValueError:
            return None

    def admit(self, client: str) -> bool:
        """Record a sign-in attempt unless this client or everyone is over the limit."""
        now = time.monotonic()
        for attempts in (self.total, self.attempts.get(client, ())):
            while attempts and attempts[0] <= now - 60:
                attempts.popleft()
        if len(self.attempts) > 1024:
            # Forget idle clients so spoofed or rotating addresses can't grow memory.
            self.attempts = {
                key: value
                for key, value in self.attempts.items()
                if value and value[-1] > now - 60
            }
        attempts = self.attempts.setdefault(client, deque())
        if len(attempts) >= ATTEMPTS_PER_CLIENT or len(self.total) >= ATTEMPTS_TOTAL:
            return False
        attempts.append(now)
        self.total.append(now)
        return True

    async def login(self, request: Request):
        if request.method == "GET":
            return self.login_page()
        if request.method != "POST":
            return HTMLResponse(
                "Method not allowed.", status_code=405, headers={"Allow": "GET, POST"}
            )
        # The page's script sends the form and stays on the page; without scripts,
        # the browser posts it and is answered with pages.
        script = "application/json" in request.headers.get("accept", "")
        reject = self.login_error if script else self.login_page
        try:
            same_origin = urlsplit(
                request.headers.get("origin", "")
            ).netloc == request.headers.get("host")
        except ValueError:
            same_origin = False
        if not same_origin:
            return reject("Refresh this sign-in page and try again.", 403)
        if (
            request.headers.get("content-type", "").split(";", 1)[0]
            != "application/x-www-form-urlencoded"
        ):
            return reject("Please use the sign-in form.", 415)
        # Railway's edge overwrites X-Real-IP with the caller's address; X-Forwarded-For
        # keeps entries the caller wrote, so a limit keyed on it can be dodged.
        client = request.headers.get("x-real-ip") or (
            request.client.host if request.client else ""
        )
        if not self.admit(client):
            response = reject("Too many attempts. Please wait a minute.", 429)
            response.headers["Retry-After"] = "60"
            return response

        async def read_form():
            body = bytearray()
            async for chunk in request.stream():
                if len(body) + len(chunk) > 4096:
                    raise ValueError("Form too large.")
                body.extend(chunk)
            return parse_qs(body.decode("utf-8"), max_num_fields=2)

        try:
            form = await asyncio.wait_for(read_form(), timeout=5)
            code = form.get("code", [""])[0]
        except (ValueError, UnicodeError, asyncio.TimeoutError):
            return reject("Please try signing in again.", 400)
        candidate = hmac.digest(self.key, code.encode(), "sha256")
        matches = [
            side
            for side, expected in self.hashes.items()
            if hmac.compare_digest(candidate, expected)
        ]
        if not matches:
            return reject("wrong", 401)
        side = matches[0]
        home = f"/?player={side}"
        response = (
            JSONResponse({"home": home}, headers={"Cache-Control": "no-store"})
            if script
            else RedirectResponse(home, status_code=303)
        )
        response.set_cookie(
            COOKIE,
            self.issue(side),
            max_age=SESSION_SECONDS,
            secure=True,
            httponly=True,
            samesite="strict",
            path="/",
        )
        return response

    # Error messages are fixed server strings; submitted codes are never echoed.
    def login_page(self, error: str = "", status: int = 200):
        return HTMLResponse(
            self.page.replace(ERROR_SLOT, html.escape(error)),
            status_code=status,
            headers=self.headers,
        )

    def login_error(self, error: str, status: int):
        return JSONResponse(
            {"error": error}, status_code=status, headers={"Cache-Control": "no-store"}
        )


def sign_in_page(dist: Path) -> tuple[str, frozenset[str]]:
    """The built page, marked to ask for the passphrase, and the paths of the files
    the sign-in loads, which are served before sign-in. Vite's manifest lists them:
    the page's script, the chunks it imports, their styles and the font. The game is
    imported dynamically, once signed in, so its files are not among them."""
    try:
        page = (dist / "index.html").read_text()
        manifest = json.loads((dist / ".vite/manifest.json").read_text())
    except FileNotFoundError as error:
        raise RuntimeError(
            f"The sign-in page is built with the client: run npm --prefix client run build ({error.filename} is missing)."
        ) from None
    for slot in (ERROR_SLOT, LOADING_BODY):
        if page.count(slot) != 1:
            raise RuntimeError(f"The built page needs one {slot} for signing in.")
    page = page.replace(LOADING_BODY, SIGN_IN_BODY)
    return page, frozenset(f"/{file}" for file in chunk_files(manifest, ["index.html"]))


def chunk_files(manifest: dict, entries: list[str]) -> list[str]:
    """The files the given chunks load as they run, in Vite's manifest: each chunk's
    script, the chunks it imports, their styles and their assets."""
    files: list[str] = []
    pending = list(entries)
    while pending:
        chunk = manifest[pending.pop()]
        for file in [chunk["file"], *chunk.get("css", []), *chunk.get("assets", [])]:
            if file not in files:
                files.append(file)
        pending.extend(key for key in chunk.get("imports", []) if manifest[key]["file"] not in files)
    return files


# How each kind of game file is fetched, for a preload the fetch then reuses. Vite
# loads scripts and styles without credentials ("crossorigin"); fonts are always
# fetched that way. Phaser loads its images as blobs, which no preload matches (the
# browser warns of an unused preload), so they are prefetched into the cache instead.
PRELOADS = {
    ".js": 'rel="modulepreload" crossorigin',
    ".css": 'rel="preload" as="style" crossorigin',
    ".ttf": 'rel="preload" as="font" type="font/ttf" crossorigin',
    ".png": 'rel="prefetch"',
}


def game_preloads(manifest: dict) -> str:
    """Links that start the game's own files with the page, once signed in. The page's
    script imports the game only after it runs, so without them a first visit waits a
    round trip for that script before the game's files start. Files the page's script
    loads itself are left out. Styles are preloaded, not applied: a stylesheet link
    would hold back the loading screen's first paint."""
    if "index.html" not in manifest:
        return ""
    page = set(chunk_files(manifest, ["index.html"]))
    games = manifest["index.html"].get("dynamicImports", [])
    return "".join(
        f'<link {PRELOADS[suffix]} href="/{file}">'
        for file in chunk_files(manifest, games)
        if (suffix := Path(file).suffix) in PRELOADS
        and (file not in page or suffix not in (".js", ".css"))
    )


class AccessMiddleware:
    def __init__(self, app, access: Access):
        self.app = app
        self.access = access

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket") or not self.access.enabled:
            await self.app(scope, receive, send)
            return
        connection = HTTPConnection(scope)
        path = scope["path"]
        if scope["type"] == "http" and path == "/healthz":
            await self.app(scope, receive, send)
            return

        async def private_send(message):
            if message["type"] == "http.response.start":
                policy = None
                headers = []
                for key, value in message["headers"]:
                    if key.lower() == b"cache-control":
                        policy = value
                    else:
                        headers.append((key, value))
                headers.append((b"cache-control", private_policy(policy)))
                message["headers"] = headers
            await send(message)

        if scope["type"] == "http" and path == "/login":
            response = await self.access.login(Request(scope, receive))
            await response(scope, receive, private_send)
            return
        if scope["type"] == "http" and path in self.access.public:
            await self.app(scope, receive, private_send)
            return
        session = self.access.session(connection)
        if scope["type"] == "websocket":
            if session is None or path != f"/ws/{session[0]}":
                socket = WebSocket(scope, receive, send)
                await socket.accept()
                await socket.close(code=SIGN_IN[0], reason=SIGN_IN[1])
                return
            side, expires = session
            scope[SESSION_SIDE] = side

            async def authenticated_receive():
                try:
                    return await asyncio.wait_for(
                        receive(), timeout=max(0, expires - time.time())
                    )
                except asyncio.TimeoutError:
                    await send(
                        {
                            "type": "websocket.close",
                            "code": SIGN_IN[0],
                            "reason": SIGN_IN[1],
                        }
                    )
                    return {"type": "websocket.disconnect", "code": SIGN_IN[0]}

            await self.app(scope, authenticated_receive, send)
            return
        if session is None:
            response = (
                JSONResponse({"detail": "Sign in to play."}, status_code=401)
                if path.startswith("/api/")
                else RedirectResponse("/login", status_code=303)
            )
        elif (
            path.startswith("/api/")
            and connection.headers.get("x-player-side") != session[0]
        ):
            response = JSONResponse({"detail": "Use your own home."}, status_code=403)
        elif path == "/" and connection.query_params.get("player") != session[0]:
            response = RedirectResponse(f"/?player={session[0]}", status_code=303)
        else:
            await self.app(scope, receive, private_send)
            return
        await response(scope, receive, private_send)


def private_policy(policy: bytes | None) -> bytes:
    """Behind sign-in, only the signed-in browser may keep a copy, never a shared
    cache. A response that sets no policy of its own is not kept at all."""
    if not policy:
        return b"private, no-store"
    directives = [
        directive.strip()
        for directive in policy.split(b",")
        if directive.strip() and directive.strip().lower() not in (b"public", b"private")
    ]
    return b", ".join([b"private", *directives])
