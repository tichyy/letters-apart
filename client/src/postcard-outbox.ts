import { randomId } from './connection';
import type { ClientMessage, Side, Stamp, WriteRequest } from './protocol';

// A name is null until this draft saves one: the desk then offers the last card's.
export interface Draft { title: string; body: string; stamp: Stamp | null; to: string | null; from: string | null }
export type Postcard = Omit<WriteRequest, 'type' | 'requestId'>;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
interface PendingWrite { side: Side; message: WriteRequest }

const keys = {
  pending: 'letters-pending-write',
  body: 'letters-draft',
  title: 'letters-draft-title',
  stamp: 'letters-draft-stamp',
  to: 'letters-draft-to',
  from: 'letters-draft-from',
};

/**
 * A packed postcard, kept until the server answers its request ID. It survives a
 * reload and is sent again on every reconnect; the ID lets the server recognise a
 * repeat, so a retry can never write the card twice. Also keeps the unsent draft.
 */
export class PostcardOutbox {
  private pending?: PendingWrite;
  private side?: Side;

  private send: (message: ClientMessage) => boolean;
  private storage: Store;

  constructor(send: (message: ClientMessage) => boolean, storage: Store = sessionStorage) {
    this.send = send;
    this.storage = storage;
  }

  /** A packed postcard is waiting for the server's answer. */
  get waiting(): boolean { return !!this.pending; }

  /** Where the photo editor keeps this home's draft photo. */
  get photoDraftKey(): string { return `letters-draft-photo-${this.side}`; }

  /** Connected as `side`: pick up a postcard packed before a reload, and send it again. */
  resume(side: Side): void {
    this.side = side;
    try {
      const pending = JSON.parse(this.storage.getItem(keys.pending) ?? 'null') as PendingWrite | null;
      this.pending = pending?.side === side ? pending : undefined;
    } catch {
      this.pending = undefined;
      this.storage.removeItem(keys.pending);
    }
    if (this.pending) this.send(this.pending.message);
  }

  /** Pack and send a postcard. False if it could not be sent; the draft stays. */
  submit(postcard: Postcard): boolean {
    if (!this.side) return false;
    const pending: PendingWrite = { side: this.side, message: { type: 'write', requestId: randomId(), ...postcard } };
    if (!this.send(pending.message)) return false;
    this.pending = pending;
    this.storage.setItem(keys.pending, JSON.stringify(pending));
    return true;
  }

  /**
   * The server wrote a postcard. True if it was ours (an answer without an ID is
   * taken as ours), which also discards the draft it was written from.
   */
  settle(requestId?: string): boolean {
    if (requestId && requestId !== this.pending?.message.requestId) return false;
    this.pending = undefined;
    for (const key of [...Object.values(keys), this.photoDraftKey]) {
      this.storage.removeItem(key);
    }
    return true;
  }

  /** A server error for request `requestId`. If it refuses the postcard waiting to be
   * written, drops it, keeping its draft, and returns true. */
  fail(requestId: string): boolean {
    if (requestId !== this.pending?.message.requestId) return false;
    this.pending = undefined;
    this.storage.removeItem(keys.pending);
    return true;
  }

  readDraft(): Draft {
    const stamp = this.storage.getItem(keys.stamp);
    return {
      title: this.storage.getItem(keys.title) ?? '',
      body: this.storage.getItem(keys.body) ?? '',
      stamp: stamp === '1' ? 1 : stamp === '2' ? 2 : stamp === '3' ? 3 : null,
      to: this.storage.getItem(keys.to),
      from: this.storage.getItem(keys.from),
    };
  }

  saveDraft({ title, body, stamp, to, from }: Draft): void {
    this.storage.setItem(keys.body, body);
    this.storage.setItem(keys.title, title);
    if (to !== null) this.storage.setItem(keys.to, to);
    if (from !== null) this.storage.setItem(keys.from, from);
    if (stamp) this.storage.setItem(keys.stamp, String(stamp));
    else this.storage.removeItem(keys.stamp);
  }
}
