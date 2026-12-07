"""How the server closes a game connection, where the client acts on which close it is.

tests/fixtures/messages.json carries these to the client's tests.
"""

# No session, or it expired: the client goes to the sign-in page.
SIGN_IN = (1008, "Sign in to play.")
# The client fell out of step with the server: it reconnects at once.
RESYNC = (4000, "Resynchronizing.")
# The same player opened the game elsewhere: this window stops reconnecting.
REPLACED = (4001, "Opened in another window.")
