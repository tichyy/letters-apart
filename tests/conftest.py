from contextlib import contextmanager


@contextmanager
def join(client, url, token, **kwargs):
    """Open a game WebSocket and introduce this tab with its token, like the client."""
    with client.websocket_connect(url, **kwargs) as socket:
        socket.send_json({"type": "hello", "token": token})
        yield socket


def receive_type(socket, kind):
    """The next message of this kind, skipping others (game state arrives every tick)."""
    for _ in range(240):
        message = socket.receive_json()
        if message["type"] == kind:
            return message
    raise AssertionError(f"No {kind} message received")


def connect(game, side, send=None, token=None):
    """Join `game` as `side` the way a connection does: a real Peer, but what it sends
    goes to `send` rather than a socket. `closing` is how the game ended it, if it did."""
    from server.game import Peer

    peer = Peer(socket=None, token=token or f"{side}-tab-token-0123")
    peer.send = send or (lambda message: None)
    assert game.join(side, peer)
    return peer


def disconnect(game, side):
    """The connection at `side` ends."""
    game.leave(side, game.peers[side])
