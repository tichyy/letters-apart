export type Side = 'left' | 'right';
export type Direction = -1 | 0 | 1;
export type Stamp = 1 | 2 | 3;

export interface Crop { x: number; y: number; zoom: number }
export interface UploadedPhoto { id: string; width: number; height: number; expiresAt?: number }
export interface Photo extends UploadedPhoto { crop: Crop }

export interface Postcard {
  id: number;
  title: string;
  body: string;
  to: string;
  from: string;
  // When it was written: UTC, as 'YYYY-MM-DD HH:MM:SS'.
  date: string;
  stamp: Stamp;
  image: Photo | null;
}

export interface Input {
  seq: number;
  direction: Direction;
  jump: boolean;
}

export interface Motion {
  x: number;
  y: number;
  vy: number;
  jumpChain: number;
  landingTicks: number;
}

export interface Player extends Motion {
  side: Side;
  facing: Direction;
  moving: boolean;
  ack: number;
  // Physics steps the server has applied to this player: the partner playback clock.
  step: number;
  connected: boolean;
  carrying: boolean;
  unread: number;
}

/** The left player's dog, simulated by the server. */
export interface Dog {
  x: number;
  y: number;
  // The jump art to show, 1 to 7 (crouch to recover), or 0 when not jumping.
  jumpFrame: number;
  // Playing fetch: shown at full strength even while its owner is away.
  fetching: boolean;
  // Its speed against a player's: its stride quickens with it.
  pace: number;
  moving: boolean;
  sitting: boolean;
  flipX: boolean;
  // Steps the server has simulated: the playback clock.
  step: number;
}

/** The dog's toy, simulated by the server. */
export interface Toy {
  x: number;
  // Height above lying on the ground: 0 there, negative is up.
  y: number;
  // Spin frame, 0 to 7.
  frame: number;
  step: number;
  // Who has it in hand (or mouth), if anyone.
  holder: Side | 'dog' | null;
}

/** Playing catch: passes caught in a row, kept by the server (server/rally.py). */
export interface Rally {
  // Catches in the rally running now; 0 when none is.
  streak: number;
  // The longest there has ever been.
  best: number;
  // How the last rally ended; a new serial is a new ending.
  end: { serial: number; streak: number; best: number; newBest: boolean; x: number };
}

export interface WriteRequest {
  type: 'write';
  requestId: string;
  title: string;
  body: string;
  stamp: Stamp;
  to: string;
  from: string;
  imageId: string | null;
  crop: Crop;
}

/** A committed chat line. `remaining`: milliseconds it stays up, from when it was sent to us. */
export interface ChatLine {
  side: Side;
  id: string;
  text: string;
  remaining: number;
}

/** How the server closes the socket, where the client acts on which close it is
 * (server/closes.py): [code, reason]. */
export const closes = {
  signIn: [1008, 'Sign in to play.'],
  resync: [4000, 'Resynchronizing.'],
  replaced: [4001, 'Opened in another window.'],
} as const;

/** Everything the client sends over the game socket, after its 'hello'. */
export type ClientMessage =
  | { type: 'input'; inputs: Input[] }
  // `after`: the last input sent before it, so the server acts where the player stood.
  | { type: 'interact' | 'gallery' | 'stop'; after: number }
  // `requestId`: which grab this is, for the answer to name.
  | { type: 'grab'; requestId: string }
  // Letting go of the toy, where it is, at the hand's speed (vx, vy: units a second).
  | { type: 'throw'; x: number; y: number; vx: number; vy: number }
  // Where the held toy is now. Not sequenced: the server allows for the difference.
  | { type: 'hold'; x: number; y: number }
  // Turning a page of the gallery that is already open.
  | { type: 'gallery'; page: number }
  | { type: 'delete'; id: number; page: number }
  | { type: 'read'; id: number }
  | { type: 'drop' }
  | { type: 'say'; requestId: string; text: string }
  // What the player is typing right now; '' once they stop.
  | { type: 'draft'; text: string }
  | WriteRequest;

export type Message =
  | { type: 'welcome'; side: Side; players: Player[]; dog: Dog; toy: Toy; rally: Rally }
  | { type: 'state'; players: Player[]; dog: Dog; toy: Toy; rally: Rally }
  // The names on this home's last postcard, to start the next one with.
  | { type: 'compose'; to: string; from: string }
  | { type: 'written'; requestId?: string }
  | { type: 'dropped' }
  | { type: 'mailbox'; postcards: Postcard[] }
  | { type: 'gallery'; postcards: Postcard[]; page: number; hasMore: boolean }
  | { type: 'mailbox_used'; side: Side }
  // The answer to a grab: whether the toy is ours.
  | { type: 'grabbed'; ok: boolean; requestId?: string }
  | { type: 'delivered'; sender: Side; recipient: Side }
  | { type: 'error'; message: string; requestId?: string }
  | { type: 'occupied' }
  // Sent after 'welcome': the chat lines still showing and anything being typed.
  | { type: 'chat'; lines: ChatLine[]; drafts: Record<Side, string> }
  | { type: 'said'; line: ChatLine }
  | { type: 'draft'; side: Side; text: string }
  // Raised by Connection, not the server: this home was opened in another window.
  | { type: 'replaced'; side: Side };
