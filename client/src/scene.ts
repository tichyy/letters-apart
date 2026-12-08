import Phaser from 'phaser';
import world from '../../world.json';
import type { Connection } from './connection';
import { Controls } from './controls';
import { LocalPrediction } from './local-prediction';
import { DogMood } from './dog-mood';
import { RallyFeed } from './rally-feed';
import { RallyPopups } from './rally-popups';
import { ToyHand } from './toy-hand';
import { WorldView } from './world-view';
import type { Message, Player, Side } from './protocol';
import { actionAt, reaches, type Action } from './spots';
import type { UI } from './ui';

// Popups start this many world units above the toy, clear of the hand holding it.
const popupLift = 6;

export class WorldScene extends Phaser.Scene {
  private view = new WorldView(this);
  private controls: Controls;
  private prediction: LocalPrediction;
  private players: Player[] = [];
  private active = false;
  private hand?: ToyHand;
  // The pointer holding the toy, and where the last one seen is on the canvas.
  private grabPointer?: number;
  private pointer?: { x: number; y: number; touch: boolean };
  private rallyFeed = new RallyFeed();
  private dogMood = new DogMood();
  private rallyPopups?: RallyPopups;

  private connection: Connection;
  private ui: UI;

  constructor(connection: Connection, ui: UI) {
    super('world');
    this.connection = connection;
    this.ui = ui;
    this.controls = new Controls(ui);
    this.prediction = new LocalPrediction(connection);
  }

  preload(): void {
    this.view.preload(() => this.ui.toast('Some artwork could not load. Please refresh.'));
  }

  create(): void {
    // Until the server answers, look at our home, where a new player starts.
    const side = this.connection.side;
    if (side) this.prediction.startAt(world.desks[side]);
    this.view.create(() => this.prediction.position.x);
    this.rallyPopups = new RallyPopups(document.querySelector<HTMLElement>('#gameplay')!);
    const detachControls = this.controls.attach(() => this.stop(), () => this.prediction.resetClock());
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, detachControls);
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => this.pointerDown(pointer));
    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => this.pointerMove(pointer));
    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => this.pointerUp(pointer));
    this.input.on('pointerupoutside', (pointer: Phaser.Input.Pointer) => this.pointerUp(pointer));
    // A hand that can't hear the button come up (the window lost focus) lets go.
    const letGo = () => this.letGo(true);
    const hidden = () => { if (document.hidden) letGo(); };
    window.addEventListener('blur', letGo);
    document.addEventListener('visibilitychange', hidden);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener('blur', letGo);
      document.removeEventListener('visibilitychange', hidden);
    });
    this.active = true;
    this.ui.worldReady();
  }

  /** The server's answer to our grab `requestId`. */
  grabbed(ok: boolean, requestId?: string): void {
    this.hand?.confirm(ok, requestId);
  }

  receive(message: Extract<Message, { type: 'welcome' | 'state' }>): void {
    this.toyHand()?.observe(message.toy);
    this.players = message.players;
    const own = this.players.find(player => player.side === this.connection.side);
    if (!own) return;
    const fresh = message.type === 'welcome';
    this.view.recordWorld(message.dog, message.toy, fresh);
    this.dogMood.observe(message.rally, message.toy, performance.now(), fresh);
    for (const event of this.rallyFeed.observe(message.rally, fresh)) {
      // A catch shows at the toy as this screen draws it; an ending where it came down.
      const at = event.kind === 'catch' ? this.view.shownToy ?? message.toy : { x: event.x, y: 0 };
      this.rallyPopups?.show(event, { x: at.x, y: at.y });
    }
    this.prediction.reconcile(own, fresh);
    const partner = this.players.find(player => player.side !== own.side)!;
    this.view.recordPartner(partner, fresh);
  }

  interact(type: 'interact' | 'gallery' = 'interact'): void {
    if (!this.connection.ready) return;
    if (type === 'gallery' ? !this.atDesk() : !this.action()) return;
    this.prediction.sendAfterInputs(type);
  }

  stop(): void {
    this.controls.release();
    this.prediction.stop();
  }

  private toyHand(): ToyHand | undefined {
    const side = this.connection.side;
    if (!side) return undefined;
    if (this.hand?.side !== side) this.hand = new ToyHand(side);
    return this.hand;
  }

  private pointerDown(pointer: Phaser.Input.Pointer): void {
    this.pointerMove(pointer);
    const hand = this.toyHand(), toy = this.view.shownToy;
    if (!hand || !toy || !this.connection.ready || this.ui.captured || this.grabPointer !== undefined) return;
    if (!pointer.wasTouch && pointer.button !== 0) return;
    const at = this.view.toyPointAt(pointer.x, pointer.y);
    if (!hand.canGrab(at, toy, pointer.wasTouch)) return;
    const requestId = hand.grab(toy, performance.now());
    this.grabPointer = pointer.id;
    this.view.setGrabbable(false);
    this.connection.send({ type: 'grab', requestId });
  }

  private pointerMove(pointer: Phaser.Input.Pointer): void {
    if (this.grabPointer === undefined || pointer.id === this.grabPointer) {
      this.pointer = { x: pointer.x, y: pointer.y, touch: pointer.wasTouch };
    }
  }

  private pointerUp(pointer: Phaser.Input.Pointer): void {
    if (pointer.id !== this.grabPointer) return;
    // Where it came up may be further on than the last frame saw.
    this.pointerMove(pointer);
    this.letGo(false);
  }

  /** Throw the toy if it's in hand: `still` drops it instead, whatever the hand did. */
  private letGo(still: boolean): void {
    this.grabPointer = undefined;
    if (this.hand?.state !== 'holding') return;
    const now = performance.now();
    if (this.pointer && !still) this.hand.move(this.view.toyPointAt(this.pointer.x, this.pointer.y), now);
    const toss = this.hand.release(now, still);
    if (this.connection.ready) this.connection.send({ type: 'throw', ...toss });
  }

  /** Carry the held toy along with the pointer and tell the server; play out a throw. */
  private updateHand(delta: number): void {
    const hand = this.toyHand();
    if (!hand) return;
    if (hand.state === 'holding' && this.ui.captured) this.letGo(true);
    const now = performance.now();
    if (hand.state === 'holding' && this.pointer) {
      hand.move(this.view.toyPointAt(this.pointer.x, this.pointer.y), now);
      const held = hand.hold(now);
      if (held) this.connection.send({ type: 'hold', ...held });
    }
    hand.advance(delta);
    const played = this.view.playToy(delta);
    if (played) hand.settle(played);
    this.view.renderToy(hand.drawn() ?? played);
    const toy = this.view.shownToy;
    const hovering = !!this.pointer && !this.pointer.touch && !!toy && !this.ui.captured
      && hand.canGrab(this.view.toyPointAt(this.pointer.x, this.pointer.y), toy, false);
    this.view.setGrabbable(hovering);
  }

  update(_time: number, delta: number): void {
    if (!this.active || !this.connection.ready || !this.players.length) {
      // Reconnecting, you can keep typing: keep the bubbles where they were.
      this.view.drawBubbles(this.active ? this.connection.side : null, anchors => this.ui.chat.render(anchors));
      this.ui.setHint('');
      this.ui.setGalleryAvailable(false);
      return;
    }
    const frame = this.prediction.advance(delta, this.controls);
    if (frame.stalled) {
      this.connection.connect(this.connection.side!);
      return;
    }
    const { pose } = frame;
    this.view.renderPlayers(this.players, this.connection.side!, pose, this.controls.direction(), delta);
    // The camera first: the held toy is placed from where the pointer is in the world.
    this.view.followPlayer(pose.x);
    this.updateHand(delta);
    this.rallyPopups?.render(point => this.view.toyOnPage(point, popupLift));
    this.ui.chat.setDog(this.dogMood.says(performance.now()));
    this.view.drawBubbles(this.connection.side, anchors => this.ui.chat.render(anchors));
    const anchor = this.ui.noticeAnchor;
    if (anchor) {
      const { x, y } = this.view.noticeAnchor(anchor);
      this.ui.positionNotice(x, y);
    }
    this.updateHint();
  }

  private own(): Player | undefined {
    return this.players.find(player => player.side === this.connection.side);
  }

  /** What interacting does where we stand, as the server will see it. */
  private action(): Action | null {
    const own = this.own();
    const { x, y } = this.prediction.position;
    return own ? actionAt(own.side, x, y, own.carrying) : null;
  }

  private atDesk(): boolean {
    const { x, y } = this.prediction.position;
    return reaches(x, y, world.desks[this.connection.side!]);
  }

  private updateHint(): void {
    const own = this.own()!;
    const hints = {
      write: 'Write a postcard',
      deliver: 'Deliver your postcard',
      mailbox: own.unread ? 'Read your mail' : 'Check your mailbox',
    };
    const action = this.action();
    this.ui.setHint(this.ui.captured || !action ? '' : hints[action]);
    this.ui.setGalleryAvailable(!this.ui.captured && this.atDesk());
    this.ui.setDropAvailable(!this.ui.captured && own.carrying);
  }

  useMailbox(side: Side): void {
    this.view.useMailbox(side);
  }
}
