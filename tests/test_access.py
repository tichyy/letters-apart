import base64
import hashlib
import shutil
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from conftest import join
from server.access import COOKIE, SESSION_SECONDS, Access
from server.app import create_app

# Shorter than the old 24-byte requirement; spaces are valid within passphrases.
LEFT_CODE = "quiet amber reeds"
RIGHT_CODE = "moss silver tide"
ORIGIN = "https://letters.example"
WS_ORIGIN = "wss://letters.example"
# A stand-in for the built client, with its sign-in page.
DIST = Path(__file__).parent / "fixtures/dist"


@pytest.fixture
def private_app(tmp_path, monkeypatch):
    monkeypatch.setenv("POSTCARD_REQUIRE_AUTH", "1")
    monkeypatch.setenv("POSTCARD_ACCESS_LEFT", LEFT_CODE)
    monkeypatch.setenv("POSTCARD_ACCESS_RIGHT", RIGHT_CODE)
    return create_app(tmp_path / "cards.sqlite3", dist=DIST)


def sign_in(client, code=LEFT_CODE):
    return client.post(
        "/login",
        data={"code": code},
        headers={"Origin": ORIGIN},
        follow_redirects=False,
    )


def test_login_page_preserves_origin_for_its_own_form(private_app):
    with TestClient(private_app, base_url=ORIGIN) as client:
        page = client.get("/login")
        # TestClient does not apply browser referrer policies. Guard against a
        # policy that turns a legitimate form POST's Origin into null.
        assert page.headers["referrer-policy"] == "same-origin"
        rejected = client.post(
            "/login", data={"code": LEFT_CODE}, headers={"Origin": "null"}
        )
        assert rejected.status_code == 403
        assert rejected.headers["referrer-policy"] == "same-origin"
        assert COOKIE not in client.cookies
        assert sign_in(client).status_code == 303
        assert COOKIE in client.cookies


def test_all_game_routes_require_access_but_healthcheck_stays_public(private_app):
    with TestClient(private_app, base_url=ORIGIN) as client:
        for path in (
            "/",
            "/?player=left",
            "/assets/game.js",
            "/assets/game-test.js",
            "/assets/game-test.css",
            "/index.html",
            "/.vite/manifest.json",
            "/world.json",
            "/openapi.json",
        ):
            response = client.get(path, follow_redirects=False)
            assert response.status_code == 303
            assert response.headers["location"] == "/login"
            assert "no-store" in response.headers["cache-control"]
        for method, path in (
            ("GET", "/api/images/abc"),
            ("POST", "/api/images"),
            ("DELETE", "/api/images/abc"),
        ):
            response = client.request(
                method,
                path,
                headers={
                    "Authorization": "Bearer left-player-token",
                    "X-Player-Side": "left",
                },
            )
            assert response.status_code == 401
        with join(client, f"{WS_ORIGIN}/ws/left", "left-player-token"
        ) as socket:
            with pytest.raises(WebSocketDisconnect) as error:
                socket.receive_json()
            assert error.value.code == 1008
        assert client.get("/healthz").json() == {"status": "ok"}
        page = client.get("/login")
        assert page.status_code == 200
        assert LEFT_CODE not in page.text and RIGHT_CODE not in page.text


def test_sign_in_page_and_only_its_own_files_load_before_sign_in(private_app):
    with TestClient(private_app, base_url=ORIGIN) as client:
        page = client.get("/login")
        assert page.status_code == 200
        # The game's page, marked to ask for the passphrase first.
        assert '<script type="module" src="/assets/start-test.js">' in page.text
        assert "<body data-sign-in>" in page.text and "data-loading" not in page.text
        assert "<!-- error -->" not in page.text
        policy = page.headers["content-security-policy"]
        assert "script-src 'self'" in policy and "font-src 'self'" in policy
        assert "connect-src 'self'" in policy
        assert "default-src 'none'" in policy and "form-action 'self'" in policy
        # The entry, the chunk it imports, its styles and its font: from the manifest.
        for path, body in (
            ("/assets/start-test.js", "sign in"),
            ("/assets/shared-test.js", "shared"),
            ("/assets/start-test.css", "#143f5b"),
            ("/assets/font-test.ttf", "font"),
        ):
            response = client.get(path, follow_redirects=False)
            assert response.status_code == 200 and body in response.text
            assert response.headers["cache-control"].startswith("private")
        # The game is imported dynamically, once signed in: its files stay private.
        for path in ("/assets/game-test.js", "/assets/game-test.css"):
            response = client.get(path, follow_redirects=False)
            assert response.status_code == 303
            assert response.headers["location"] == "/login"


def test_game_loads_into_the_sign_in_page_under_the_same_policy(private_app):
    with TestClient(private_app, base_url=ORIGIN) as client:
        sign_in_policy = client.get("/login").headers["content-security-policy"]
        sign_in(client)
        game = client.get("/?player=left")
        assert game.status_code == 200
        # The game runs in the page the sign-in was served as, so the policy must
        # fit both: the same one, whichever way the page was reached.
        assert game.headers["content-security-policy"] == sign_in_policy
        assert game.headers["x-frame-options"] == "DENY"
        # The loading screen's inline styles are allowed by their exact hash only.
        style = "#loader { background: #143f5b }"
        digest = base64.b64encode(hashlib.sha256(style.encode()).digest()).decode()
        style_src = next(
            rule for rule in sign_in_policy.split("; ") if rule.startswith("style-src ")
        )
        assert style_src == f"style-src 'self' 'sha256-{digest}'"
        assert "unsafe-inline" not in style_src
        for path in ("/assets/game-test.js", "/assets/game-test.css"):
            assert client.get(path).status_code == 200


def test_signed_in_page_starts_the_games_files_with_itself(private_app):
    with TestClient(private_app, base_url=ORIGIN) as client:
        # Before sign-in, the page names none of the game's files.
        assert "game-test" not in client.get("/login").text
        sign_in(client)
        game = client.get("/?player=left")
        head = game.text.split("</head>", 1)[0]
        # The game's script, styles (preloaded, not applied: a stylesheet would hold
        # back the loading screen), font and sprites, in the head.
        for link in (
            '<link rel="modulepreload" crossorigin href="/assets/game-test.js">',
            '<link rel="preload" as="style" crossorigin href="/assets/game-test.css">',
            '<link rel="preload" as="font" type="font/ttf" crossorigin href="/assets/font-test.ttf">',
            '<link rel="prefetch" href="/assets/sprites-test.png">',
        ):
            assert link in head
        assert 'rel="stylesheet" href="/assets/game-test.css"' not in game.text
        # The shared chunk the page's own script already loads is not named twice.
        assert game.text.count("/assets/shared-test.js") == 1
        # Unchanged, the page is answered from the browser's copy.
        again = client.get(
            "/?player=left", headers={"If-None-Match": game.headers["etag"]}
        )
        assert again.status_code == 304 and not again.content
        assert again.headers["content-security-policy"] == game.headers["content-security-policy"]


def test_page_script_signs_in_without_leaving_the_page(private_app):
    with TestClient(private_app, base_url=ORIGIN) as client:
        answer = {"Origin": ORIGIN, "Accept": "application/json"}
        rejected = client.post("/login", data={"code": "wrong"}, headers=answer)
        assert rejected.status_code == 401
        assert rejected.json() == {"error": "wrong"}
        assert COOKIE not in client.cookies
        cross = client.post(
            "/login", data={"code": LEFT_CODE},
            headers={**answer, "Origin": "https://elsewhere.example"},
        )
        assert cross.status_code == 403 and COOKIE not in client.cookies
        response = client.post(
            "/login", data={"code": RIGHT_CODE}, headers=answer, follow_redirects=False
        )
        assert response.status_code == 200
        assert response.json() == {"home": "/?player=right"}
        assert response.headers["cache-control"] == "private, no-store"
        cookie = response.headers["set-cookie"]
        assert "Secure" in cookie and "HttpOnly" in cookie and "SameSite=strict" in cookie
        assert client.get("/?player=right", follow_redirects=False).status_code == 200
        for _ in range(19):
            client.post("/login", data={"code": "wrong"}, headers=answer)
        limited = client.post("/login", data={"code": LEFT_CODE}, headers=answer)
        assert limited.status_code == 429 and limited.headers["retry-after"] == "60"
        assert "error" in limited.json()


def test_sign_in_errors_fill_the_page(private_app):
    with TestClient(private_app, base_url=ORIGIN) as client:
        rejected = sign_in(client, "wrong passphrase here")
        assert rejected.status_code == 401
        assert '<p role="alert">wrong</p>' in rejected.text
        assert rejected.headers["content-security-policy"].startswith("default-src 'none'")
        # A fresh page has an empty error.
        assert '<p role="alert"></p>' in client.get("/login").text


@pytest.mark.parametrize("missing", ["index.html", ".vite/manifest.json"])
def test_private_server_needs_the_built_sign_in_page(tmp_path, monkeypatch, missing):
    monkeypatch.setenv("POSTCARD_REQUIRE_AUTH", "1")
    monkeypatch.setenv("POSTCARD_ACCESS_LEFT", LEFT_CODE)
    monkeypatch.setenv("POSTCARD_ACCESS_RIGHT", RIGHT_CODE)
    dist = tmp_path / "dist"
    shutil.copytree(DIST, dist)
    (dist / missing).unlink()
    with pytest.raises(RuntimeError, match="npm --prefix client run build"):
        create_app(tmp_path / "cards.sqlite3", dist=dist)


@pytest.mark.parametrize(
    ("code", "side", "other"),
    [(LEFT_CODE, "left", "right"), (RIGHT_CODE, "right", "left")],
)
def test_invitation_assigns_one_home_and_protects_other_home(
    private_app, code, side, other
):
    with TestClient(private_app, base_url=ORIGIN) as client:
        response = sign_in(client, code)
        assert response.status_code == 303
        assert response.headers["location"] == f"/?player={side}"
        cookie = response.headers["set-cookie"]
        assert (
            "Secure" in cookie and "HttpOnly" in cookie and "SameSite=strict" in cookie
        )
        assert f"Max-Age={SESSION_SECONDS}" in cookie
        assert code not in cookie
        assert (
            client.get(f"/?player={other}", follow_redirects=False).headers["location"]
            == f"/?player={side}"
        )
        assert client.get(f"/?player={side}").status_code == 200
        assert (
            client.get("/api/images/abc", headers={"X-Player-Side": other}).status_code
            == 403
        )
        # The invitation cookie does not replace the photo API's live-session check.
        assert (
            client.get("/api/images/abc", headers={"X-Player-Side": side}).status_code
            == 401
        )
        with join(client, f"{WS_ORIGIN}/ws/{other}", "left-player-token"
        ) as socket:
            with pytest.raises(WebSocketDisconnect):
                socket.receive_json()
        with join(client, f"{WS_ORIGIN}/ws/{side}", "left-player-token", headers={"Origin": ORIGIN}
        ) as socket:
            welcome = socket.receive_json()
            assert welcome["type"] == "welcome" and welcome["side"] == side
            response = client.get(
                "/api/images/abc",
                headers={
                    "X-Player-Side": side,
                    "Authorization": "Bearer left-player-token",
                },
            )
            assert (
                response.status_code == 404
            )  # Authenticated, but the photo does not exist.


def test_login_rejects_invalid_codes_cross_origin_and_large_forms(private_app):
    with TestClient(private_app, base_url=ORIGIN) as client:
        response = sign_in(client, "wrong-private-code")
        assert response.status_code == 401
        assert "wrong-private-code" not in response.text
        assert COOKIE not in client.cookies
        response = client.post(
            "/login",
            data={"code": LEFT_CODE},
            headers={"Origin": "https://elsewhere.example"},
        )
        assert response.status_code == 403
        assert client.post("/login", data={"code": LEFT_CODE}).status_code == 403
        response = client.post(
            "/login", data={"code": "x" * 5000}, headers={"Origin": ORIGIN}
        )
        assert response.status_code == 400
        assert (
            client.post(
                "/login", json={"code": LEFT_CODE}, headers={"Origin": ORIGIN}
            ).status_code
            == 415
        )


def test_login_attempts_are_bounded(private_app):
    with TestClient(private_app, base_url=ORIGIN) as client:
        for _ in range(20):
            assert sign_in(client, "wrong").status_code == 401
        response = sign_in(client)
        assert response.status_code == 429
        assert response.headers["retry-after"] == "60"


def test_tampered_and_expired_cookies_cannot_access_game(private_app, monkeypatch):
    with TestClient(private_app, base_url=ORIGIN) as client:
        sign_in(client)
        original = client.cookies.get(COOKIE)
        for token in (
            original.replace("left", "right"),
            original[:-1] + ("0" if original[-1] != "0" else "1"),
            "left.invalid.signature",
            "x" * 300,
        ):
            client.cookies.clear()
            client.cookies.set(COOKIE, token)
            assert (
                client.get("/", follow_redirects=False).headers["location"] == "/login"
            )
        client.cookies.clear()
        client.cookies.set(COOKIE, original)
        now = time.time()
        monkeypatch.setattr(
            "server.access.time.time", lambda: now + SESSION_SECONDS + 1
        )
        assert client.get("/", follow_redirects=False).headers["location"] == "/login"
        with join(client, f"{WS_ORIGIN}/ws/left", "left-player-token"
        ) as socket:
            with pytest.raises(WebSocketDisconnect):
                socket.receive_json()


def test_browser_session_remains_valid_for_90_days(private_app, monkeypatch):
    now = int(time.time())
    monkeypatch.setattr("server.access.time.time", lambda: now)
    with TestClient(private_app, base_url=ORIGIN) as client:
        response = sign_in(client)
        token = client.cookies.get(COOKIE)
        lifetime = 90 * 24 * 60 * 60
        assert f"Max-Age={lifetime}" in response.headers["set-cookie"]
        assert int(token.split(".")[1]) == now + lifetime
        for age in (8 * 24 * 60 * 60, lifetime - 1):
            monkeypatch.setattr("server.access.time.time", lambda: now + age)
            assert (
                client.get("/?player=left", follow_redirects=False).status_code == 200
            )
        monkeypatch.setattr("server.access.time.time", lambda: now + lifetime)
        assert client.get("/", follow_redirects=False).headers["location"] == "/login"


def test_rotating_codes_invalidates_previous_sessions(
    private_app, monkeypatch, tmp_path
):
    with TestClient(private_app, base_url=ORIGIN) as client:
        sign_in(client)
        previous = client.cookies.get(COOKIE)
    monkeypatch.setenv("POSTCARD_ACCESS_LEFT", "c" * 32)
    with TestClient(create_app(tmp_path / "cards.sqlite3", dist=DIST), base_url=ORIGIN) as client:
        client.cookies.set(COOKIE, previous)
        assert client.get("/", follow_redirects=False).headers["location"] == "/login"
        assert sign_in(client, LEFT_CODE).status_code == 401
        assert sign_in(client, "c" * 32).status_code == 303


def test_expired_session_closes_an_existing_websocket(private_app, monkeypatch):
    monkeypatch.setattr("server.access.SESSION_SECONDS", 2)
    with TestClient(private_app, base_url=ORIGIN) as client:
        sign_in(client)
        with join(client, f"{WS_ORIGIN}/ws/left", "left-player-token", headers={"Origin": ORIGIN}
        ) as socket:
            assert socket.receive_json()["type"] == "welcome"
            with pytest.raises(WebSocketDisconnect) as error:
                while True:
                    socket.receive_json()
            assert error.value.code == 1008
            assert error.value.reason == "Sign in to play."


@pytest.mark.parametrize("railway", [False, True])
def test_production_cannot_start_without_codes(monkeypatch, railway):
    monkeypatch.delenv("POSTCARD_ACCESS_LEFT", raising=False)
    monkeypatch.delenv("POSTCARD_ACCESS_RIGHT", raising=False)
    monkeypatch.setenv("POSTCARD_REQUIRE_AUTH", "0" if railway else "1")
    if railway:
        monkeypatch.setenv("RAILWAY_ENVIRONMENT_ID", "production-environment")
    with pytest.raises(ValueError, match="POSTCARD_ACCESS_LEFT"):
        Access(DIST)


def test_partial_or_identical_codes_are_rejected(private_app, monkeypatch):
    monkeypatch.delenv("POSTCARD_ACCESS_RIGHT")
    with pytest.raises(ValueError):
        Access(DIST)
    monkeypatch.setenv("POSTCARD_ACCESS_RIGHT", LEFT_CODE)
    with pytest.raises(ValueError, match="different"):
        Access(DIST)


@pytest.mark.parametrize("passphrase", ["a", "x" * 14, " " + LEFT_CODE, "é" * 300])
def test_any_passphrase_signs_in(tmp_path, monkeypatch, passphrase):
    monkeypatch.setenv("POSTCARD_REQUIRE_AUTH", "1")
    monkeypatch.setenv("POSTCARD_ACCESS_LEFT", passphrase)
    monkeypatch.setenv("POSTCARD_ACCESS_RIGHT", RIGHT_CODE)
    app = create_app(tmp_path / "cards.sqlite3", dist=DIST)
    with TestClient(app, base_url=ORIGIN) as client:
        assert sign_in(client, passphrase).headers["location"] == "/?player=left"


def test_signed_in_owner_can_move_their_home_to_another_window(private_app):
    with TestClient(private_app, base_url=ORIGIN) as client:
        sign_in(client)
        headers = {"Origin": ORIGIN}
        with join(client, f"{WS_ORIGIN}/ws/left", "first-window-token", headers=headers) as first:
            assert first.receive_json()["type"] == "welcome"
            with join(
                client, f"{WS_ORIGIN}/ws/left", "second-window-token", headers=headers
            ) as second:
                assert second.receive_json()["type"] == "welcome"
                with pytest.raises(WebSocketDisconnect) as error:
                    while True:
                        first.receive_json()
                assert error.value.code == 4001
                assert private_app.state.game.peers["left"].token == "second-window-token"


def test_login_limit_is_per_client(private_app):
    attacker = TestClient(private_app, base_url=ORIGIN, client=("203.0.113.7", 4000))
    player = TestClient(private_app, base_url=ORIGIN, client=("198.51.100.2", 4000))
    for _ in range(20):
        assert sign_in(attacker, "wrong").status_code == 401
    assert sign_in(attacker).status_code == 429
    assert sign_in(player).status_code == 303


def test_login_limit_ignores_forged_forwarded_for(private_app):
    # One caller (Railway's X-Real-IP) writing a new X-Forwarded-For every time.
    client = TestClient(private_app, base_url=ORIGIN, headers={"X-Real-IP": "203.0.113.7"})
    for attempt in range(20):
        client.headers["X-Forwarded-For"] = f"198.51.100.{attempt}"
        assert sign_in(client, "wrong").status_code == 401
    client.headers["X-Forwarded-For"] = "198.51.100.99"
    assert sign_in(client).status_code == 429
    other = TestClient(private_app, base_url=ORIGIN, headers={"X-Real-IP": "192.0.2.4"})
    assert sign_in(other).status_code == 303


def test_login_has_a_global_ceiling(private_app, monkeypatch):
    monkeypatch.setattr("server.access.ATTEMPTS_TOTAL", 3)
    for host in ("203.0.113.1", "203.0.113.2", "203.0.113.3"):
        client = TestClient(private_app, base_url=ORIGIN, client=(host, 4000))
        assert sign_in(client, "wrong").status_code == 401
    client = TestClient(private_app, base_url=ORIGIN, client=("203.0.113.4", 4000))
    assert sign_in(client).status_code == 429


def test_signed_in_browsers_cache_game_files_but_never_private_data(
    tmp_path, monkeypatch
):
    dist = tmp_path / "dist"
    shutil.copytree(DIST, dist)
    (dist / "assets" / "game-1a2b3c.js").write_text("console.log('game')")
    (dist / "player.png").write_bytes(b"\x89PNG sprite")
    monkeypatch.setattr("server.app.ROOT", tmp_path)
    monkeypatch.setenv("POSTCARD_REQUIRE_AUTH", "1")
    monkeypatch.setenv("POSTCARD_ACCESS_LEFT", LEFT_CODE)
    monkeypatch.setenv("POSTCARD_ACCESS_RIGHT", RIGHT_CODE)
    with TestClient(create_app(tmp_path / "cards.sqlite3"), base_url=ORIGIN) as client:
        sign_in(client)
        # Vite names the bundle by its content, so it can be kept for a year.
        bundle = client.get("/assets/game-1a2b3c.js")
        assert bundle.headers["cache-control"] == "private, max-age=31536000, immutable"
        # Unhashed files are kept but checked each visit: unchanged ones cost a 304.
        sprite = client.get("/player.png")
        assert sprite.headers["cache-control"] == "private, no-cache"
        again = client.get("/player.png", headers={"If-None-Match": sprite.headers["etag"]})
        assert again.status_code == 304
        assert client.get("/?player=left").headers["cache-control"] == "private, no-cache"
        # Private data and the sign-in flow are never stored.
        assert client.get("/login").headers["cache-control"] == "private, no-store"
        assert client.get(
            "/api/images/" + "a" * 32, headers={"X-Player-Side": "left"}
        ).headers["cache-control"] == "private, no-store"
