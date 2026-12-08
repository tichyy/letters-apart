import Phaser from 'phaser';
import world from '../../world.json';
import type { Direction, Dog, Motion, Player, Side, Toy } from './protocol';
import { createRepeatingLayer, type RepeatingLayer } from './repeating-layer';
import { Viewport, type ViewLayout } from './viewport';
import { StepPlayback } from './step-playback';
import { PartnerPlayback } from './partner-playback';
import { backgroundArt, cursorArt } from './art';
import type { Speaker } from './bubble-layout';
import type { BubbleAnchor, BubbleHole } from './chat-ui';
import { snapFollowerX, snapToGrid } from './pixel-grid';
// Characters, dog, mailbox and houses in one atlas, packed by scripts/pack_sprites.py.
import spritesImage from '../../assets/sprites/sprites.png';
import spritesData from '../../assets/sprites/sprites.json';

const sides: Side[] = ['left', 'right'];
// Everything stands on top of the solid ground (art row 164), not sunk into it,
// so the grass leaves feet and paws visible.
const groundY = 9;
// The soil below the ground art: one row flipped upside down, one upright, then the
// dark top of the next flipped row, so the view ends on the second dark band.
const soilTop = 55;
const soilBottom = soilTop + 2 * 36 + 12;
// Both two-frame rest animations match the character's 750 ms idle cycle.
const dogRestFrameRate = 8 / 3;
// The toy's art is centred at (6, 16) of its frame. Lying flat, its bottom row is
// 2 art pixels below that: 4 world units at its scale of 2. It lies 4 units higher
// still, in the grass rather than under it: half hidden by the tufts, like feet.
const toyLift = 8;
// Over the dog's head, for its speech bubble, in world units above its feet.
const dogHeadHeight = 36;
const toyOrigin = { x: 6 / 32, y: 16 / 32 };
// Lying on the ground, it is behind the grass (8), in front of the trees (6). In
// the air, over everything but speech bubbles, so it never vanishes behind a tree.
const toyDepth = 7.5;
const toyFlyingDepth = 9.5;

/**
 * Speech bubbles are HTML behind the game's canvas. This cuts each one's shape out of
 * what is drawn so far, at its depth: over the whole world, foreground included, so
 * nothing in it ever hides what is said.
 */
class BubbleCutout extends Phaser.GameObjects.Extern {
  /** In canvas pixels. */
  holes: { art: HTMLCanvasElement; x: number; y: number }[] = [];

  renderCanvas(renderer: Phaser.Renderer.Canvas.CanvasRenderer): void {
    if (!this.holes.length) return;
    const context = renderer.currentContext;
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'destination-out';
    for (const { art, x, y } of this.holes) context.drawImage(art, x, y);
    context.restore();
  }
}

export class WorldView {
  private sprites = new Map<Side, Phaser.GameObjects.Sprite>();
  private mailboxes = new Map<Side, Phaser.GameObjects.Sprite>();
  private dog!: Phaser.GameObjects.Sprite;
  private dogPlayback = new StepPlayback<Dog>(['x', 'y']);
  private toy!: Phaser.GameObjects.Sprite;
  // Where the dog's feet are drawn: its sprite sits lower mid-jump, where the jump art
  // is drawn higher in its frame, so a bubble over its head goes from here.
  private dogFeetY = groundY;
  private toyPlayback = new StepPlayback<Toy>(['x', 'y']);
  // Where the toy was drawn last, and who held it: what a press is tested against.
  private toyShown?: { x: number; y: number; holder: Side | 'dog' | null };
  private grabbable = false;
  private dogX?: number;
  private partner = new PartnerPlayback();
  private background!: Phaser.GameObjects.Image;
  private soil!: RepeatingLayer;
  // Speed is the share of camera movement; drift is the layer's own movement, in world units per second.
  private scenery: { layer: RepeatingLayer; speed: number; drift: number }[] = [];
  private cursorLayout = '';
  private bubbleCutout!: BubbleCutout;

  private scene: Phaser.Scene;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  preload(onLoadError: () => void): void {
    this.scene.load.atlas('sprites', spritesImage, spritesData);
    for (const [name, url] of Object.entries(cursorArt)) {
      this.scene.load.image(`cursor-${name}`, url);
    }
    for (const [layer, url] of Object.entries(backgroundArt)) {
      this.scene.load.image(layer, url);
    }
    this.scene.load.on('loaderror', onLoadError);
  }

  create(playerX: () => number): void {
    this.background = this.scene.add.image(0, 0, 'Sky').setOrigin(0).setDepth(-4);
    for (const [name, speed, drift, depth] of [['Clouds', 0.15, 4, -3], ['Bushes', 0.4, 0, -2], ['Trees', 0.7, 0, -1]] as const) {
      const layer = createRepeatingLayer(this.scene, { texture: name, y: -477, depth, mirror: name === 'Bushes' });
      this.scenery.push({ layer, speed, drift });
    }
    // The first background layer is foreground grass, overlapping feet and mailbox posts.
    // Mirror by flipping tiles, not by drawing a mirrored copy into a canvas: phones
    // can discard canvas memory while the page is in the background (e.g. the camera
    // is open), and the ground would come back blank. Image textures always reload.
    const ground = createRepeatingLayer(this.scene, { texture: 'Ground', y: -483, depth: 8, mirror: true });
    this.scenery.push({ layer: ground, speed: 1, drift: 0 });
    this.scene.textures.get('Ground').add('soil', 0, 0, 168, this.scene.textures.get('Ground').source[0].width, 12);
    this.soil = createRepeatingLayer(this.scene, { texture: 'Ground', frame: 'soil', y: soilTop, depth: 9, mirror: true, mirrorRows: true, staggerRows: true,
    });

    const trees = this.scene.textures.get('Trees');
    trees.add('foreground-small', 0, 61, 95, 75, 69);
    trees.add('foreground-large', 0, 152, 69, 102, 95);
    for (const [x, frame] of [[720, 'foreground-small'], [1680, 'foreground-large'], [2640, 'foreground-small']] as const) {
      this.scene.add.image(x, groundY, 'Trees', frame).setOrigin(0.5, 1).setScale(3).setDepth(6);
    }

    this.scene.anims.create({
      key: 'mail-use', frames: Array.from({ length: 6 }, (_, i) => ({ key: 'sprites', frame: `mail-${i + 1}` })),
      frameRate: 6,
    });
    for (const side of sides) {
      this.scene.add.image(world.desks[side], groundY, 'sprites', `house-${side}`).setOrigin(0.5, 1).setScale(6);
      const mailbox = this.scene.add.sprite(world.mailboxes[side], groundY, 'sprites', 'mail-6')
        .setOrigin(0.5, 42 / 44).setScale(2);
      this.mailboxes.set(side, mailbox);
      const prefix = `${side}-false`;
      const sprite = this.scene.add.sprite(world.desks[side], groundY, 'sprites', `${prefix}-1`)
        .setOrigin(0.5, 47 / 64).setScale(2).setDepth(5).setAlpha(0.35);
      this.sprites.set(side, sprite);
      for (const backpack of [false, true]) {
        for (const [action, start, count] of [
          ['idle', 1, 3], ['run', 4, 8], ['jump', 12, 3], ['fall', 15, 2], ['land', 17, 3],
        ] as const) {
          this.scene.anims.create({
            key: `${side}-${backpack}-${action}`,
            frames: Array.from({ length: count }, (_, i) => ({ key: 'sprites', frame: `${side}-${backpack}-${start + i}` })),
            frameRate: action === 'idle' ? 4 : action === 'land' ? 20 : 12,
            repeat: action === 'land' ? 0 : -1,
          });
        }
      }
      sprite.play(`${prefix}-idle`).setFlipX(side === 'right');
    }

    for (const [action, count, frameRate] of [['idle', 2, dogRestFrameRate], ['run', 4, 12], ['sit', 2, dogRestFrameRate]] as const) {
      this.scene.anims.create({
        key: `dog-${action}`, frames: Array.from({ length: count }, (_, i) => ({ key: 'sprites', frame: `dog-${action}-${i + 1}` })),
        frameRate, repeat: -1,
      });
    }
    this.dog = this.scene.add.sprite(world.desks.left - 52, groundY, 'sprites', 'dog-idle-1')
      .setOrigin(0.5, 1).setScale(2).setDepth(5).setAlpha(0.35).play('dog-idle');
    // Hidden until the server says where it is.
    this.toy = this.scene.add.sprite(0, groundY, 'sprites', 'toy-2')
      .setOrigin(toyOrigin.x, toyOrigin.y).setScale(2).setDepth(toyDepth).setVisible(false);

    // Over the soil, the topmost layer (depth 9).
    this.bubbleCutout = this.scene.add.existing(new BubbleCutout(this.scene)).setDepth(10);

    const viewport = new Viewport(this.scene, layout => this.resize(layout, playerX()));
    this.scene.events.once(Phaser.Scenes.Events.SHUTDOWN, viewport.attach());
  }

  private resize({ width, height, cameraZoom }: ViewLayout, playerX: number): void {
    this.resizeCursors(2 * cameraZoom);
    const camera = this.scene.cameras.main.setOrigin(0, 0).setRoundPixels(false).setZoom(cameraZoom);
    const visibleWidth = width / camera.zoom;
    const visibleHeight = height / camera.zoom;
    // Keep the ground two thirds down, but lower it on tall screens so the view
    // never shows soil past soilBottom.
    const top = -Math.max(Math.round(height * 0.66), Math.ceil(height - soilBottom * camera.zoom)) / camera.zoom;
    camera.setScroll(0, top);
    // Cover the view using uniform, whole-pixel scaling instead of stretching
    // the sky differently on each axis in portrait and landscape.
    const skyScale = Math.max(3, Math.ceil(visibleWidth / this.background.width), Math.ceil(visibleHeight / this.background.height));
    this.background.setY(top).setScale(skyScale);
    this.soil.resize(visibleWidth, soilBottom - soilTop);
    for (const { layer } of this.scenery) {
      layer.resize(visibleWidth, 540);
    }
    this.followPlayer(playerX);
  }

  // Scale is in device pixels per cursor art pixel, like the full-resolution canvas.
  private resizeCursors(pixelScale: number): void {
    const density = window.devicePixelRatio || 1;
    const layout = `${pixelScale}:${density}`;
    if (layout === this.cursorLayout) return;
    this.cursorLayout = layout;
    // Match the world's physical pixel grid and prevent native cursor resampling.
    const logicalScale = pixelScale / density;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    for (const [name, fallback] of [['pointer', 'default'], ['hover', 'pointer'], ['grab', 'grabbing']]) {
      const source = this.scene.textures.get(`cursor-${name}`).getSourceImage() as HTMLImageElement;
      canvas.width = source.width * pixelScale;
      canvas.height = source.height * pixelScale;
      context.imageSmoothingEnabled = false;
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      document.documentElement.style.setProperty(`--cursor-${name}`,
        `image-set(url("${canvas.toDataURL()}") ${density}x) ${5 * logicalScale} ${2 * logicalScale}, ${fallback}`);
    }
  }

  followPlayer(playerX: number): void {
    const camera = this.scene.cameras.main;
    const visibleWidth = this.scene.scale.width / camera.zoom;
    const halfWidth = Math.min(visibleWidth, world.width) / 2;
    const center = Phaser.Math.Clamp(playerX, halfWidth, world.width - halfWidth);
    // Align camera movement to screen pixels.
    const left = snapToGrid(center - visibleWidth / 2, camera.zoom);
    camera.scrollX = left;
    this.background.setX(left);
    // Cover only the viewport, scrolling each pattern at its own depth.
    const seconds = this.scene.time.now / 1000;
    for (const { layer, speed, drift } of this.scenery) {
      const offset = snapToGrid(left * speed + seconds * drift, camera.zoom);
      layer.scroll(left, offset);
    }
    this.soil.scroll(left, left);
  }

  noticeAnchor(position: { x: number; y: number }): { x: number; y: number } {
    // Above the interactable object.
    return this.toScreen(position.x, groundY + position.y - 104, this.scene.game.canvas.getBoundingClientRect());
  }

  /**
   * This frame's speech bubbles: `render` lays them out on the page at their anchors
   * (none without `own`, while not in the world) and returns where they are, to show
   * them through the world. The page is read once, before `render` writes to it.
   */
  drawBubbles(own: Side | null, render: (anchors: Partial<Record<Speaker, BubbleAnchor>>) => BubbleHole[]): void {
    if (!own) {
      render({});
      this.bubbleCutout.holes = [];
      return;
    }
    const canvas = this.scene.game.canvas.getBoundingClientRect();
    this.bubbleCutout.holes = this.cutouts(render(this.bubbleAnchors(own, canvas)), canvas);
  }

  /** Where each character's speech bubble points: just over its head, if it is in view. */
  private bubbleAnchors(own: Side, canvas: DOMRect): Partial<Record<Speaker, BubbleAnchor>> {
    const anchors: Partial<Record<Speaker, BubbleAnchor>> = {};
    for (const [side, sprite] of this.sprites) {
      // The head's top is 34 art pixels (68 world units) above the feet.
      const anchor = this.toScreen(sprite.x, sprite.y - 76, canvas);
      // The partner's bubble shows only while they are on screen.
      if (side === own || (anchor.x >= canvas.left && anchor.x <= canvas.right)) anchors[side] = anchor;
    }
    // Its bubble points just over the dog's head (28 world units up); only while in view.
    const dog = this.toScreen(this.dog.x, this.dogFeetY - dogHeadHeight, canvas);
    if (this.dog.visible && dog.x >= canvas.left && dog.x <= canvas.right) anchors.dog = dog;
    return anchors;
  }

  /** Where to show the speech bubbles through the world, from their place on the page. */
  private cutouts(holes: BubbleHole[], canvas: DOMRect): BubbleCutout['holes'] {
    const scale = this.scene.scale.width / canvas.width;
    return holes.map(({ art, left, top }) => ({
      art, x: Math.round((left - canvas.left) * scale), y: Math.round((top - canvas.top) * scale),
    }));
  }

  /** Where a point placed as the toy is (x, height off the ground) is on the page, in
   * CSS pixels; `above` lifts it that many world units more. */
  toyOnPage(point: { x: number; y: number }, above = 0): { x: number; y: number } {
    return this.toScreen(point.x, groundY - toyLift + point.y - above, this.scene.game.canvas.getBoundingClientRect());
  }

  /** World units to CSS pixels on the page, given the canvas's place on it. */
  private toScreen(x: number, y: number, canvas: DOMRect): { x: number; y: number } {
    const camera = this.scene.cameras.main;
    return {
      x: canvas.left + (x - camera.scrollX) * camera.zoom * canvas.width / this.scene.scale.width,
      y: canvas.top + (y - camera.scrollY) * camera.zoom * canvas.height / this.scene.scale.height,
    };
  }

  recordWorld(dog: Dog, toy: Toy, reset: boolean): void {
    this.dogPlayback.push(dog, reset);
    this.toyPlayback.push(toy, reset);
  }

  /** Move the server's toy along its playback; the state to draw, once there is one. */
  playToy(delta: number): Toy | undefined {
    return this.toyPlayback.ready ? this.toyPlayback.advance(Math.min(delta, 100)) : undefined;
  }

  /**
   * Draw the toy: where this player's hand has it, if it does (`holder` is then
   * them while they hold it), or else where the server's playback has it.
   */
  renderToy(toy?: { x: number; y: number; frame: number; holder: Side | 'dog' | null }): void {
    if (!toy) return;
    const { x, y, frame, holder } = toy;
    this.toyShown = { x, y, holder };
    if (holder === 'dog') {
      // In its mouth, drawn with the dog wherever the dog is drawn, from art made to
      // sit over its current frame: each run frame, jump frames 4 to 7 (the last of
      // those also standing).
      const [, action, number] = /^dog-(\w+)-(\d)$/.exec(String(this.dog.frame.name)) ?? [];
      const held = action === 'run' ? `toy-held-running-${number}`
        : action === 'jump' && Number(number) >= 4 ? `toy-held-${Number(number) - 3}`
        : 'toy-held-4';
      this.toy.setFrame(held).setOrigin(0.5, 1)
        .setPosition(this.dog.x, this.dog.y).setFlipX(this.dog.flipX)
        .setDepth(this.dog.depth + 0.1).setVisible(true);
      return;
    }
    const zoom = this.scene.cameras.main.zoom;
    this.toy.setFrame(`toy-${frame + 1}`).setOrigin(toyOrigin.x, toyOrigin.y).setFlipX(false)
      .setPosition(snapToGrid(x, zoom), snapToGrid(groundY - toyLift + y, zoom))
      .setDepth(y < 0 || holder ? toyFlyingDepth : toyDepth)
      .setVisible(true);
  }

  get shownToy(): { x: number; y: number; holder: Side | 'dog' | null } | undefined {
    return this.toyShown;
  }

  /** The toy position under a point on the canvas, in canvas pixels. */
  toyPointAt(screenX: number, screenY: number): { x: number; y: number } {
    const point = this.scene.cameras.main.getWorldPoint(screenX, screenY);
    return { x: point.x, y: point.y - groundY + toyLift };
  }

  /** Show the hand that can pick something up. */
  setGrabbable(grabbable: boolean): void {
    if (grabbable === this.grabbable) return;
    this.grabbable = grabbable;
    // Through Phaser, which puts its default cursor back on the canvas as it likes.
    this.scene.input.setDefaultCursor(grabbable ? 'var(--cursor-hover)' : '');
  }

  recordPartner(player: Player, reset: boolean): void {
    this.partner.push(player, reset);
  }

  renderPlayers(players: Player[], side: Side, local: Motion, direction: Direction, delta: number): void {
    const zoom = this.scene.cameras.main.zoom;
    for (const player of players) {
      const own = player.side === side;
      const { x, y, vy, landingTicks, moving, facing } = own
        ? { ...local, moving: direction !== 0, facing: direction }
        : this.partner.advance(Math.min(delta, 100));
      const sprite = this.sprites.get(player.side)!;
      // Snap drawing to the zoomed pixel grid, keeping movement precise.
      sprite.setPosition(snapToGrid(x, zoom), snapToGrid(groundY + y, zoom))
        .setAlpha(player.connected ? 1 : 0.35);
      if (facing) sprite.setFlipX(facing === -1);
      const action = y < 0 ? (vy < 0 ? 'jump' : 'fall') : landingTicks > 0 ? 'land' : moving ? 'run' : 'idle';
      const animation = `${player.side}-${player.carrying}-${action}`;
      if (action !== 'land' || sprite.anims.currentAnim?.key !== animation) sprite.play(animation, true);
      // Use the physics clock so a repeated jump doesn't cut the landing clip short.
      if (action === 'land') sprite.anims.setProgress(1 - landingTicks / world.landingTicks);
      if (player.side === 'left') this.renderDog(x, player.connected, delta);
    }
  }

  /** `ownerX`: where its owner, the left player, is drawn. */
  private renderDog(ownerX: number, connected: boolean, delta: number): void {
    if (!this.dogPlayback.ready) return;
    const { x, y, jumpFrame: frame, moving, sitting, flipX, fetching, pace } = this.dogPlayback.advance(Math.min(delta, 100));
    let footOffset = 0;
    // The server says which part of a jump it is in: crouch, push off, rise, top,
    // fall, touch down, recover.
    if (frame) {
      this.dog.anims.stop();
      this.dog.setTexture('sprites', `dog-jump-${frame}`);
      // Jump artwork moves inside its canvas; align its feet with the dog's jump arc.
      footOffset = (32 - [32, 32, 26, 16, 21, 32, 32][frame - 1]) * 2;
    } else if (sitting) {
      this.dog.play('dog-sit', true);
    } else {
      this.dog.play(moving ? 'dog-run' : 'dog-idle', true);
    }
    // Its run cycle is drawn for a player's pace: running faster, it strides faster.
    this.dog.anims.timeScale = moving ? Math.max(1, pace) : 1;
    const zoom = this.scene.cameras.main.zoom;
    // Following: use the owner's rendered pixel grid, or a steady gap would alternate
    // by one screen pixel. Still (e.g. sitting): use its own position, or the owner
    // moving around it would shift it by one pixel back and forth.
    const still = x === this.dogX;
    this.dogX = x;
    this.dogFeetY = snapToGrid(groundY + y, zoom);
    this.dog.setPosition(snapFollowerX(x, ownerX, zoom, still), snapToGrid(groundY + y + footOffset, zoom))
      .setFlipX(flipX).setAlpha(connected || fetching ? 1 : 0.35);
  }

  useMailbox(side: Side): void {
    this.mailboxes.get(side)?.play('mail-use', true);
  }
}
