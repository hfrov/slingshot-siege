import Phaser from 'phaser';import { loadGame, saveGame } from '../SaveManager';
// ── Tuning constants ────────────────────────────────────────────────
const PLAYER_RADIUS = 20;
const CRATE_SIZE = 48;
const FLOOR_HEIGHT = 40;
const VELOCITY_SCALE = 0.25;
const MAX_DRAG = 300;
const TRAJECTORY_GRAVITY = 0.28;
const CRATE_DISTURB_DIST = 30;
const CRATE_DISTURB_ANGLE = 0.35;
const MAX_SHOTS = 3;

// Obstacle sizes
const BOMB_RADIUS = 22;
const BOMB_BLAST_RADIUS = 150;
const BOMB_FORCE = 0.12;
const RAMP_SIZE = 55;
const WALL_W = 10;
const WALL_H = 65;
const ZONE_RADIUS = 30;

// Grenade
const GRENADE_COST = 25;
const GRENADE_BLAST_RADIUS = 220;
const GRENADE_FORCE = 0.18;
const GRENADE_BALL_RADIUS = 22;

// Scoring
const BASE_CLEAR_POINTS = 50;
const SHOT_BONUS_POINTS = 25;

// ── Types ───────────────────────────────────────────────────────────
interface CrateData {
  image: Phaser.Physics.Matter.Image;
  originX: number;
  originY: number;
}

type ObstacleKind = 'bomb' | 'ramp' | 'wall' | 'sticky' | 'slippery';

interface ObstacleDef {
  kind: ObstacleKind;
  x: number;
  y: number;
  angle?: number;
  flipX?: boolean;
}

interface LevelDef {
  crateLayout: number[];
  crateX: number;
  obstacles: ObstacleDef[];
  groundBlockers: { x: number; h: number }[];
}

// ── Seeded RNG (simple mulberry32) ──────────────────────────────────
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// ── Level generator ─────────────────────────────────────────────────
function generateLevel(level: number, w: number, h: number): LevelDef {
  const rng = mulberry32(level * 7919 + 31);
  const floorTop = h - FLOOR_HEIGHT;

  // Crate layouts — keep towers narrow & tall so they topple
  // Cap base width at 4 and rows at 5 for playability
  const baseWidth = Math.min(2 + Math.floor(level / 3), 4);
  const rows = Math.min(3 + Math.floor(level / 2), 5);
  const layout: number[] = [];
  for (let r = 0; r < rows; r++) {
    // Pyramid shape: each row loses one column (min 1)
    const cols = Math.max(1, baseWidth - r);
    layout.push(cols);
  }

  const crateX = 0.6 + rng() * 0.15;

  // ── Mid-field obstacles (lane-based) ───────────────────────────
  const obstCount = Math.min(1 + Math.floor(level / 2), 4);
  const obstacles: ObstacleDef[] = [];
  const baseKinds: ObstacleKind[] = ['bomb', 'ramp', 'wall'];
  // Introduce sticky/slippery from level 2+
  const allKinds: ObstacleKind[] = level >= 2
    ? ['bomb', 'ramp', 'wall', 'sticky', 'slippery']
    : baseKinds;

  const fieldLeft  = w * 0.25;
  const fieldRight = w * (crateX - 0.06);
  const fieldW     = fieldRight - fieldLeft;

  const clearTop   = h * 0.30;
  const laneBottom = floorTop - 50;
  const laneHeight = (laneBottom - clearTop) / Math.max(obstCount, 1);

  for (let i = 0; i < obstCount; i++) {
    const kind = allKinds[Math.floor(rng() * allKinds.length)];
    const sliceW = fieldW / obstCount;
    const ox = fieldLeft + sliceW * i + rng() * sliceW * 0.7;
    const laneTop = clearTop + laneHeight * i;
    const oy = laneTop + laneHeight * 0.25 + rng() * laneHeight * 0.5;
    const angle = (kind === 'bomb' || kind === 'sticky' || kind === 'slippery')
      ? 0 : 15 + rng() * 30 * (rng() > 0.5 ? 1 : -1);
    const flipX = rng() > 0.5;
    obstacles.push({ kind, x: ox, y: oy, angle, flipX });
  }

  // Early levels: one helpful bomb
  if (level <= 3) {
    obstacles.push({
      kind: 'bomb',
      x: fieldLeft + rng() * fieldW * 0.5,
      y: clearTop + rng() * 40 + 10,
    });
  }

  // ── Ground-level blockers (from level 2+) ─────────────────────
  // Small raised platforms near ground to punish flat ground-rolls
  const groundBlockers: { x: number; h: number }[] = [];
  if (level >= 2) {
    const blockerCount = Math.min(1 + Math.floor(level / 3), 3);
    const zone = fieldRight - fieldLeft;
    for (let i = 0; i < blockerCount; i++) {
      const bx = fieldLeft + (zone / (blockerCount + 1)) * (i + 1) + (rng() - 0.5) * 30;
      const bh = 30 + rng() * 40; // 30-70px tall
      groundBlockers.push({ x: bx, h: bh });
    }
  }

  return { crateLayout: layout, crateX, obstacles, groundBlockers };
}

// ── Scene ───────────────────────────────────────────────────────────
export class GameScene extends Phaser.Scene {
  private player!: Phaser.Physics.Matter.Image;
  private crates: CrateData[] = [];

  private isDragging = false;
  private dragOrigin = new Phaser.Math.Vector2();

  private slingshotGfx!: Phaser.GameObjects.Graphics;
  private trajectoryGfx!: Phaser.GameObjects.Graphics;

  private hasLaunched = false;
  private hasWon = false;
  private hasFailed = false;
  private settleTimer = 0;
  private currentLevel = 1;
  private shotsLeft = MAX_SHOTS;
  private playerStartX = 0;
  private playerStartY = 0;

  private score = 0;
  private grenadeMode = false;
  private grenadeExploded = false;

  private statusText!: Phaser.GameObjects.Text;
  private winText!: Phaser.GameObjects.Text;
  private levelText!: Phaser.GameObjects.Text;
  private shotsText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private grenadeBtn!: Phaser.GameObjects.Text;

  constructor() {
    super({ key: 'GameScene' });
  }

  init(data: { level?: number; score?: number }): void {
    // If no data passed, load from save
    if (data.level == null && data.score == null) {
      const save = loadGame();
      this.currentLevel = save.currentLevel;
      this.score = save.score;
    } else {
      this.currentLevel = data.level ?? 1;
      this.score = data.score ?? 0;
    }
  }

  /* ================================================================
     CREATE
     ================================================================ */
  create(): void {
    const w = this.scale.width;
    const h = this.scale.height;

    this.crates = [];
    this.isDragging = false;
    this.hasLaunched = false;
    this.hasWon = false;
    this.hasFailed = false;
    this.settleTimer = 0;
    this.shotsLeft = MAX_SHOTS;
    this.grenadeMode = false;
    this.grenadeExploded = false;

    this.cameras.main.setBackgroundColor('#87CEEB');
    this.slingshotGfx = this.add.graphics().setDepth(2);
    this.trajectoryGfx = this.add.graphics().setDepth(2);

    this.generateTextures(w);

    // ── Floor ────────────────────────────────────────────────────
    this.matter.add.image(w / 2, h - FLOOR_HEIGHT / 2, 'floor_tex', undefined, {
      isStatic: true, friction: 1, label: 'floor',
    }).setDepth(0);

    // ── Walls (thick to prevent tunneling at high speeds) ────────
    this.matter.add.rectangle(-30, h / 2, 60, h * 2, { isStatic: true, label: 'boundary' });
    this.matter.add.rectangle(w + 30, h / 2, 60, h * 2, { isStatic: true, label: 'boundary' });
    this.matter.add.rectangle(w / 2, -50, w * 2, 100, { isStatic: true, label: 'boundary' });

    // ── Decorative ───────────────────────────────────────────────
    this.add.rectangle(w / 2, h - FLOOR_HEIGHT - 2, w, 6, 0x55bb55).setDepth(0);
    this.drawBackgroundHills(w, h);

    // ── Generate level ───────────────────────────────────────────
    const level = generateLevel(this.currentLevel, w, h);

    this.buildCrateTower(w * level.crateX, h - FLOOR_HEIGHT, level.crateLayout);
    this.placeObstacles(level.obstacles);
    this.placeGroundBlockers(level.groundBlockers, h);

    // ── Player ───────────────────────────────────────────────────
    this.playerStartX = w * 0.15;
    this.playerStartY = h - FLOOR_HEIGHT - PLAYER_RADIUS - 2;
    this.createPlayer(this.playerStartX, this.playerStartY);

    const baseGfx = this.add.graphics().setDepth(0);
    baseGfx.fillStyle(0x886644);
    baseGfx.fillRoundedRect(this.playerStartX - 30, h - FLOOR_HEIGHT - 8, 60, 10, 4);

    // ── Collision events for sticky/slippery ─────────────────────
    this.setupCollisionEvents();

    // ── UI ───────────────────────────────────────────────────────
    this.levelText = this.add
      .text(16, 16, `Level ${this.currentLevel}`, {
        fontSize: '22px', color: '#ffffff', fontStyle: 'bold',
        stroke: '#000000', strokeThickness: 4, fontFamily: 'Arial, sans-serif',
      }).setOrigin(0, 0).setDepth(10);

    this.shotsText = this.add
      .text(16, 44, this.shotsString(), {
        fontSize: '18px', color: '#ffdd44',
        stroke: '#000000', strokeThickness: 3, fontFamily: 'Arial, sans-serif',
      }).setOrigin(0, 0).setDepth(10);

    this.scoreText = this.add
      .text(w - 16, 16, `Score: ${this.score}`, {
        fontSize: '20px', color: '#ffffff', fontStyle: 'bold',
        stroke: '#000000', strokeThickness: 4, fontFamily: 'Arial, sans-serif',
      }).setOrigin(1, 0).setDepth(10);

    this.grenadeBtn = this.add
      .text(w - 16, 44, this.grenadeBtnLabel(), {
        fontSize: '16px', color: '#ffffff',
        backgroundColor: this.score >= GRENADE_COST ? '#447722' : '#555555',
        padding: { x: 10, y: 6 },
        stroke: '#000000', strokeThickness: 2, fontFamily: 'Arial, sans-serif',
      }).setOrigin(1, 0).setDepth(10).setInteractive({ useHandCursor: true });

    this.grenadeBtn.on('pointerdown', () => {
      if (this.hasLaunched || this.hasWon || this.hasFailed) return;
      if (this.grenadeMode) {
        this.grenadeMode = false;
        this.updateGrenadeBtn();
        this.setPlayerTexture(false);
        this.statusText.setText('Grenade cancelled');
        return;
      }
      if (this.score < GRENADE_COST) {
        this.statusText.setText(`Need ${GRENADE_COST} pts for grenade (have ${this.score})`);
        return;
      }
      this.grenadeMode = true;
      this.updateGrenadeBtn();
      this.setPlayerTexture(true);
      this.statusText.setText('Grenade armed! Drag to aim');
    });

    this.statusText = this.add
      .text(w / 2, 16, 'Drag the ball to aim · Release to launch!', {
        fontSize: '18px', color: '#ffffff',
        stroke: '#000000', strokeThickness: 3, fontFamily: 'Arial, sans-serif',
      }).setOrigin(0.5, 0).setDepth(10);

    this.winText = this.add
      .text(w / 2, h / 3, '', {
        fontSize: '42px', color: '#FFD700', fontStyle: 'bold',
        stroke: '#000000', strokeThickness: 6,
        fontFamily: 'Arial, sans-serif', align: 'center',
      }).setOrigin(0.5).setDepth(10).setVisible(false);

    // ── Input ────────────────────────────────────────────────────
    this.setupInput();
    this.input.keyboard?.on('keydown-R', () => this.scene.restart({ level: this.currentLevel, score: this.score }));

    // ── Map button ───────────────────────────────────────────────
    const mapBtn = this.add.text(16, h - 16, '\u{1F5FA} Map', {
      fontSize: '16px', color: '#ffffff',
      backgroundColor: '#335577', padding: { x: 10, y: 6 },
      stroke: '#000000', strokeThickness: 2, fontFamily: 'Arial, sans-serif',
    }).setOrigin(0, 1).setDepth(10).setInteractive({ useHandCursor: true });

    mapBtn.on('pointerdown', () => {
      this.scene.start('LevelMapScene');
    });
  }

  /* ================================================================
     UPDATE
     ================================================================ */
  update(_time: number, delta: number): void {
    // Clamp player velocity to prevent tunneling through walls
    if (this.hasLaunched && this.player?.body) {
      const body = this.player.body as MatterJS.BodyType;
      const maxSpeed = 25;
      const speed = Math.sqrt(body.velocity.x ** 2 + body.velocity.y ** 2);
      if (speed > maxSpeed) {
        const scale = maxSpeed / speed;
        this.matter.body.setVelocity(body, {
          x: body.velocity.x * scale,
          y: body.velocity.y * scale,
        });
      }
      // Failsafe: if ball somehow escapes, reset it
      if (body.position.x < -60 || body.position.x > this.scale.width + 60 ||
          body.position.y < -100 || body.position.y > this.scale.height + 60) {
        this.player.setPosition(this.playerStartX, this.playerStartY);
        this.player.setVelocity(0, 0);
        this.player.setStatic(true);
        this.hasLaunched = false;
        this.statusText.setText('Ball recovered! Drag to aim again');
      }
    }
    if (!this.hasLaunched || this.hasWon || this.hasFailed) return;
    this.settleTimer += delta;
    if (this.settleTimer < 1500) return;
    this.checkWinCondition();
  }

  /* ================================================================
     TEXTURE GENERATION
     ================================================================ */
  private generateTextures(width: number): void {
    if (!this.textures.exists('player_tex')) {
      const pg = this.make.graphics({}, false);
      pg.fillStyle(0xdd2222);
      pg.fillCircle(PLAYER_RADIUS, PLAYER_RADIUS, PLAYER_RADIUS);
      pg.fillStyle(0xff6655, 0.55);
      pg.fillCircle(PLAYER_RADIUS - 5, PLAYER_RADIUS - 5, PLAYER_RADIUS * 0.4);
      pg.generateTexture('player_tex', PLAYER_RADIUS * 2, PLAYER_RADIUS * 2);
      pg.destroy();
    }

    if (!this.textures.exists('crate_tex')) {
      const cg = this.make.graphics({}, false);
      cg.fillStyle(0xc49a3c);
      cg.fillRect(0, 0, CRATE_SIZE, CRATE_SIZE);
      cg.fillStyle(0xd4aa4c);
      cg.fillRect(3, 3, CRATE_SIZE - 6, CRATE_SIZE - 6);
      cg.lineStyle(2, 0x8a6a20);
      cg.strokeRect(1, 1, CRATE_SIZE - 2, CRATE_SIZE - 2);
      cg.lineStyle(1, 0xb08830, 0.4);
      cg.lineBetween(0, 0, CRATE_SIZE, CRATE_SIZE);
      cg.lineBetween(CRATE_SIZE, 0, 0, CRATE_SIZE);
      cg.lineBetween(CRATE_SIZE / 2, 0, CRATE_SIZE / 2, CRATE_SIZE);
      cg.lineBetween(0, CRATE_SIZE / 2, CRATE_SIZE, CRATE_SIZE / 2);
      cg.generateTexture('crate_tex', CRATE_SIZE, CRATE_SIZE);
      cg.destroy();
    }

    if (!this.textures.exists('floor_tex')) {
      const fg = this.make.graphics({}, false);
      fg.fillStyle(0x776655);
      fg.fillRect(0, 0, width, FLOOR_HEIGHT);
      fg.lineStyle(1, 0x665544, 0.5);
      for (let x = 0; x < width; x += 40) fg.lineBetween(x, 0, x, FLOOR_HEIGHT);
      fg.lineBetween(0, FLOOR_HEIGHT / 2, width, FLOOR_HEIGHT / 2);
      fg.generateTexture('floor_tex', width, FLOOR_HEIGHT);
      fg.destroy();
    }

    if (!this.textures.exists('bomb_tex')) {
      const s = BOMB_RADIUS * 2;
      const bg = this.make.graphics({}, false);
      // Dark sphere
      bg.fillStyle(0x222222);
      bg.fillCircle(BOMB_RADIUS, BOMB_RADIUS, BOMB_RADIUS);
      bg.fillStyle(0x444444, 0.6);
      bg.fillCircle(BOMB_RADIUS - 3, BOMB_RADIUS - 3, BOMB_RADIUS * 0.5);
      // Red warning band
      bg.lineStyle(3, 0xdd2200, 0.9);
      bg.strokeCircle(BOMB_RADIUS, BOMB_RADIUS, BOMB_RADIUS - 3);
      // Fuse
      bg.lineStyle(2, 0x8B4513);
      bg.lineBetween(BOMB_RADIUS + 4, 4, BOMB_RADIUS + 10, -4);
      bg.fillStyle(0xff6600);
      bg.fillCircle(BOMB_RADIUS + 10, -4, 3);
      bg.generateTexture('bomb_tex', s, s);
      bg.destroy();
    }

    if (!this.textures.exists('ramp_tex')) {
      const rg = this.make.graphics({}, false);
      rg.fillStyle(0x5588cc);
      rg.fillTriangle(0, RAMP_SIZE, RAMP_SIZE, RAMP_SIZE, RAMP_SIZE, 0);
      rg.lineStyle(2, 0x88bbee, 0.7);
      rg.strokeTriangle(0, RAMP_SIZE, RAMP_SIZE, RAMP_SIZE, RAMP_SIZE, 0);
      rg.fillStyle(0xaaddff, 0.6);
      rg.fillTriangle(
        RAMP_SIZE * 0.55, RAMP_SIZE * 0.7,
        RAMP_SIZE * 0.75, RAMP_SIZE * 0.7,
        RAMP_SIZE * 0.75, RAMP_SIZE * 0.5,
      );
      rg.generateTexture('ramp_tex', RAMP_SIZE, RAMP_SIZE);
      rg.destroy();
    }

    if (!this.textures.exists('wall_tex')) {
      const wg = this.make.graphics({}, false);
      wg.fillStyle(0x888899);
      wg.fillRect(0, 0, WALL_W, WALL_H);
      wg.fillStyle(0xaaaabb, 0.6);
      wg.fillRect(2, 2, WALL_W - 4, WALL_H - 4);
      wg.lineStyle(1, 0x666677);
      wg.strokeRect(0, 0, WALL_W, WALL_H);
      wg.fillStyle(0xccccdd);
      wg.fillCircle(WALL_W / 2, 8, 3);
      wg.fillCircle(WALL_W / 2, WALL_H - 8, 3);
      wg.fillCircle(WALL_W / 2, WALL_H / 2, 3);
      wg.generateTexture('wall_tex', WALL_W, WALL_H);
      wg.destroy();
    }

    // Sticky zone texture (orange gooey circle)
    if (!this.textures.exists('sticky_tex')) {
      const s = ZONE_RADIUS * 2;
      const sg = this.make.graphics({}, false);
      sg.fillStyle(0xdd8822, 0.6);
      sg.fillCircle(ZONE_RADIUS, ZONE_RADIUS, ZONE_RADIUS);
      sg.fillStyle(0xffaa44, 0.4);
      sg.fillCircle(ZONE_RADIUS, ZONE_RADIUS, ZONE_RADIUS * 0.6);
      sg.lineStyle(2, 0xcc6600, 0.7);
      sg.strokeCircle(ZONE_RADIUS, ZONE_RADIUS, ZONE_RADIUS - 1);
      // "S" label
      sg.fillStyle(0xffffff, 0.8);
      sg.fillCircle(ZONE_RADIUS - 4, ZONE_RADIUS - 2, 3);
      sg.fillCircle(ZONE_RADIUS + 4, ZONE_RADIUS + 2, 3);
      sg.generateTexture('sticky_tex', s, s);
      sg.destroy();
    }

    // Slippery zone texture (cyan icy circle)
    if (!this.textures.exists('slippery_tex')) {
      const s = ZONE_RADIUS * 2;
      const ig = this.make.graphics({}, false);
      ig.fillStyle(0x22ccdd, 0.6);
      ig.fillCircle(ZONE_RADIUS, ZONE_RADIUS, ZONE_RADIUS);
      ig.fillStyle(0x88eeff, 0.4);
      ig.fillCircle(ZONE_RADIUS, ZONE_RADIUS, ZONE_RADIUS * 0.6);
      ig.lineStyle(2, 0x00aacc, 0.7);
      ig.strokeCircle(ZONE_RADIUS, ZONE_RADIUS, ZONE_RADIUS - 1);
      // Lightning bolt hint
      ig.fillStyle(0xffffff, 0.9);
      ig.fillTriangle(
        ZONE_RADIUS - 3, ZONE_RADIUS - 8,
        ZONE_RADIUS + 5, ZONE_RADIUS,
        ZONE_RADIUS - 1, ZONE_RADIUS,
      );
      ig.fillTriangle(
        ZONE_RADIUS + 3, ZONE_RADIUS + 8,
        ZONE_RADIUS - 5, ZONE_RADIUS,
        ZONE_RADIUS + 1, ZONE_RADIUS,
      );
      ig.generateTexture('slippery_tex', s, s);
      ig.destroy();
    }

    // Grenade ball texture (olive green with fuse)
    if (!this.textures.exists('grenade_tex')) {
      const gr = GRENADE_BALL_RADIUS;
      const gg = this.make.graphics({}, false);
      gg.fillStyle(0x556b2f);
      gg.fillCircle(gr, gr, gr);
      gg.fillStyle(0x6b8e23, 0.6);
      gg.fillCircle(gr - 4, gr - 4, gr * 0.45);
      // Cross pattern
      gg.lineStyle(2, 0x333300, 0.5);
      gg.lineBetween(gr - gr * 0.6, gr, gr + gr * 0.6, gr);
      gg.lineBetween(gr, gr - gr * 0.6, gr, gr + gr * 0.6);
      // Fuse at top
      gg.lineStyle(3, 0x8B4513);
      gg.lineBetween(gr + 2, 4, gr + 8, -4);
      gg.fillStyle(0xff6600);
      gg.fillCircle(gr + 8, -4, 4);
      gg.generateTexture('grenade_tex', gr * 2, gr * 2);
      gg.destroy();
    }

    // Ground blocker texture
    if (!this.textures.exists('blocker_tex')) {
      const bkG = this.make.graphics({}, false);
      bkG.fillStyle(0x665544);
      bkG.fillRect(0, 0, 24, 10);
      bkG.fillStyle(0x887766, 0.7);
      bkG.fillRect(2, 2, 20, 6);
      bkG.generateTexture('blocker_tex', 24, 10);
      bkG.destroy();
    }
  }

  /* ================================================================
     WORLD BUILDING
     ================================================================ */
  private createPlayer(x: number, y: number): void {
    this.player = this.matter.add.image(x, y, 'player_tex', undefined, {
      shape: { type: 'circle', radius: PLAYER_RADIUS },
      restitution: 0.7, friction: 0.3, density: 0.008, label: 'player',
    });
    this.player.setStatic(true).setDepth(5);
  }

  private resetPlayerForNextShot(): void {
    this.player.setStatic(true);
    this.player.setVelocity(0, 0);
    this.player.setAngularVelocity(0);
    this.player.setPosition(this.playerStartX, this.playerStartY);
    this.player.setAngle(0);
    this.hasLaunched = false;
    this.settleTimer = 0;
    this.grenadeMode = false;
    this.grenadeExploded = false;
    this.setPlayerTexture(false);
    this.updateGrenadeBtn();
    this.shotsText.setText(this.shotsString());
    this.statusText.setText(`Shot ${MAX_SHOTS - this.shotsLeft + 1} of ${MAX_SHOTS} · Drag to aim!`);
  }

  private setPlayerTexture(grenade: boolean): void {
    this.player.setTexture(grenade ? 'grenade_tex' : 'player_tex');
  }

  private updateGrenadeBtn(): void {
    this.grenadeBtn.setText(this.grenadeBtnLabel());
    this.grenadeBtn.setStyle({
      backgroundColor: this.grenadeMode
        ? '#884400'
        : this.score >= GRENADE_COST ? '#447722' : '#555555',
    });
  }

  private grenadeBtnLabel(): string {
    if (this.grenadeMode) return '\u{1F4A3} Armed! (tap to cancel)';
    return `\u{1F4A3} Grenade (${GRENADE_COST} pts)`;
  }

  private buildCrateTower(centerX: number, floorTop: number, layout: number[]): void {
    for (let row = 0; row < layout.length; row++) {
      const cols = layout[row];
      for (let col = 0; col < cols; col++) {
        const gap = CRATE_SIZE + 6; // 6px gap so crates aren't jammed together
        const x = centerX + (col - (cols - 1) / 2) * gap;
        const y = floorTop - CRATE_SIZE / 2 - row * CRATE_SIZE;
        const crate = this.matter.add.image(x, y, 'crate_tex', undefined, {
          restitution: 0.2, friction: 0.15, density: 0.0003,
          label: `crate_${row}_${col}`,
        }).setDepth(1);
        this.crates.push({ image: crate, originX: x, originY: y });
      }
    }
  }

  /* ================================================================
     GROUND BLOCKERS — low walls that punish flat ground-rolls
     ================================================================ */
  private placeGroundBlockers(blockers: { x: number; h: number }[], sceneH: number): void {
    const floorTop = sceneH - FLOOR_HEIGHT;
    for (const b of blockers) {
      const bw = 24;
      const by = floorTop - b.h / 2;
      // Static rectangle body
      const blocker = this.matter.add.rectangle(b.x, by, bw, b.h, {
        isStatic: true, friction: 1, restitution: 0.3, label: 'ground_blocker',
      });
      // Visual
      const gfx = this.add.graphics().setDepth(1);
      gfx.fillStyle(0x665544);
      gfx.fillRect(b.x - bw / 2, floorTop - b.h, bw, b.h);
      gfx.fillStyle(0x887766, 0.5);
      gfx.fillRect(b.x - bw / 2 + 2, floorTop - b.h + 2, bw - 4, b.h - 4);
      gfx.lineStyle(1, 0x554433);
      gfx.strokeRect(b.x - bw / 2, floorTop - b.h, bw, b.h);
    }
  }

  /* ================================================================
     OBSTACLE PLACEMENT
     ================================================================ */
  private placeObstacles(defs: ObstacleDef[]): void {
    for (const def of defs) {
      switch (def.kind) {
        case 'bomb':     this.placeBomb(def.x, def.y); break;
        case 'ramp':     this.placeRamp(def.x, def.y, def.angle ?? 0); break;
        case 'wall':     this.placeWall(def.x, def.y, def.angle ?? 0); break;
        case 'sticky':   this.placeZone(def.x, def.y, 'sticky'); break;
        case 'slippery': this.placeZone(def.x, def.y, 'slippery'); break;
      }
    }
  }

  private placeBomb(x: number, y: number): void {
    const bomb = this.matter.add.image(x, y, 'bomb_tex', undefined, {
      shape: { type: 'circle', radius: BOMB_RADIUS },
      isStatic: true, restitution: 0.8, friction: 0, label: 'bomb',
    }).setDepth(3);
    // Gentle pulse to signal interactivity
    this.tweens.add({
      targets: bomb, scaleX: 1.08, scaleY: 1.08,
      yoyo: true, repeat: -1, duration: 900, ease: 'Sine.easeInOut',
    });
  }

  private placeRamp(x: number, y: number, angleDeg: number): void {
    const ramp = this.matter.add.image(x, y, 'ramp_tex', undefined, {
      isStatic: true, restitution: 1.0, friction: 0, label: 'ramp',
    }).setDepth(3);
    ramp.setAngle(angleDeg).setScale(0.8);
  }

  private placeWall(x: number, y: number, angleDeg: number): void {
    this.matter.add.image(x, y, 'wall_tex', undefined, {
      isStatic: true, restitution: 1.2, friction: 0, label: 'wall',
    }).setAngle(angleDeg).setDepth(3);
  }

  /** Sticky (orange) or Slippery (cyan) zone — sensor body, visual effect */
  private placeZone(x: number, y: number, type: 'sticky' | 'slippery'): void {
    const tex = type === 'sticky' ? 'sticky_tex' : 'slippery_tex';
    const zone = this.matter.add.image(x, y, tex, undefined, {
      shape: { type: 'circle', radius: ZONE_RADIUS },
      isStatic: true, isSensor: true, label: type,
    }).setDepth(3);

    // Pulse to draw attention
    const color = type === 'sticky' ? 0xffaa44 : 0x88eeff;
    this.tweens.add({
      targets: zone,
      alpha: 0.5, yoyo: true, repeat: -1,
      duration: type === 'sticky' ? 1200 : 600,
      ease: 'Sine.easeInOut',
    });
  }

  /* ================================================================
     COLLISION EVENTS — sticky slows, slippery boosts
     ================================================================ */
  private setupCollisionEvents(): void {
    this.matter.world.on('collisionstart', (_event: Phaser.Physics.Matter.Events.CollisionStartEvent, a: MatterJS.BodyType, b: MatterJS.BodyType) => {
      const labels = [a.label, b.label];
      if (!labels.includes('player')) return;
      const otherLabel = a.label === 'player' ? b.label : a.label;

      // Grenade explosion on first impact
      if (this.grenadeMode && !this.grenadeExploded) {
        this.grenadeExploded = true;
        this.triggerExplosion(this.player.x, this.player.y, GRENADE_BLAST_RADIUS, GRENADE_FORCE, true);
      }

      // Bomb obstacle explodes on contact then disappears
      if (otherLabel === 'bomb') {
        const bombBody = a.label === 'bomb' ? a : b;
        const bombGO = bombBody.gameObject as Phaser.Physics.Matter.Image;
        if (bombGO?.active) {
          const bx = bombGO.x;
          const by = bombGO.y;
          // Remove the bomb
          this.tweens.killTweensOf(bombGO);
          bombGO.destroy();
          // Trigger a bomb-sized blast
          this.triggerExplosion(bx, by, BOMB_BLAST_RADIUS, BOMB_FORCE);
        }
      }

      if (otherLabel === 'sticky') {
        const body = this.player.body as MatterJS.BodyType;
        const factor = 0.3;
        this.player.setVelocity(body.velocity.x * factor, body.velocity.y * factor);

        // Flash orange feedback
        this.cameras.main.flash(150, 221, 136, 34, false);
        this.statusText.setText('Sticky! Ball slowed down');
      }

      if (otherLabel === 'slippery') {
        const body = this.player.body as MatterJS.BodyType;
        const factor = 1.8;
        this.player.setVelocity(body.velocity.x * factor, body.velocity.y * factor);

        // Flash cyan feedback
        this.cameras.main.flash(150, 34, 204, 221, false);
        this.statusText.setText('Slippery! Ball boosted!');
      }
    });
  }

  private drawBackgroundHills(w: number, h: number): void {
    const gfx = this.add.graphics().setDepth(-1);
    gfx.fillStyle(0x6db86d, 0.35);
    gfx.beginPath();
    gfx.moveTo(0, h - FLOOR_HEIGHT);
    gfx.lineTo(0, h * 0.55);
    gfx.lineTo(w * 0.2, h * 0.45);
    gfx.lineTo(w * 0.4, h * 0.52);
    gfx.lineTo(w * 0.6, h * 0.42);
    gfx.lineTo(w * 0.8, h * 0.5);
    gfx.lineTo(w, h * 0.48);
    gfx.lineTo(w, h - FLOOR_HEIGHT);
    gfx.closePath();
    gfx.fillPath();
  }

  /* ================================================================
     INPUT HANDLING
     ================================================================ */
  private setupInput(): void {
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (this.hasWon) {
        // Save then go to map (which lets them pick next level)
        this.scene.start('LevelMapScene');
        return;
      }
      if (this.hasFailed) {
        this.scene.restart({ level: this.currentLevel, score: this.score });
        return;
      }
      // Ball in flight — tap loads next shot (or fails if no shots left)
      if (this.hasLaunched) {
        this.shotsLeft--;
        if (this.shotsLeft > 0) {
          this.resetPlayerForNextShot();
        } else {
          this.hasFailed = true;
          this.winText
            .setText('Out of shots!\nTap to retry')
            .setStyle({ color: '#ff4444' })
            .setVisible(true);
          this.statusText.setText('No shots remaining');
        }
        return;
      }

      const dist = Phaser.Math.Distance.Between(
        pointer.x, pointer.y, this.player.x, this.player.y,
      );
      if (dist < PLAYER_RADIUS * 4) {
        this.isDragging = true;
        this.dragOrigin.set(this.player.x, this.player.y);
      }
    });

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (!this.isDragging) return;
      this.renderSlingshot(pointer);
      this.renderTrajectory(pointer);
    });

    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      if (!this.isDragging) return;
      this.isDragging = false;
      this.slingshotGfx.clear();
      this.trajectoryGfx.clear();
      this.launch(pointer);
    });
  }

  /* ================================================================
     SLINGSHOT VISUALS
     ================================================================ */
  private renderSlingshot(pointer: Phaser.Input.Pointer): void {
    this.slingshotGfx.clear();
    const ox = this.dragOrigin.x;
    const oy = this.dragOrigin.y;

    this.slingshotGfx.lineStyle(5, 0x443322, 0.85);
    this.slingshotGfx.beginPath();
    this.slingshotGfx.moveTo(ox, oy);
    this.slingshotGfx.lineTo(pointer.x, pointer.y);
    this.slingshotGfx.strokePath();

    const dist = Phaser.Math.Distance.Between(ox, oy, pointer.x, pointer.y);
    const clamped = Math.min(dist, MAX_DRAG);
    const t = clamped / MAX_DRAG;

    const r = Math.floor(50 + 205 * t);
    const g = Math.floor(200 * (1 - t));
    const color = Phaser.Display.Color.GetColor(r, g, 30);
    this.slingshotGfx.lineStyle(2, color, 0.5);
    this.slingshotGfx.strokeCircle(ox, oy, clamped);

    this.statusText.setText(`Power: ${Math.round(t * 100)}%`);
  }

  private renderTrajectory(pointer: Phaser.Input.Pointer): void {
    this.trajectoryGfx.clear();
    const { vx, vy, valid } = this.calcLaunchVelocity(pointer);
    if (!valid) return;

    let px = this.dragOrigin.x;
    let py = this.dragOrigin.y;
    let pvx = vx;
    let pvy = vy;

    for (let i = 0; i < 60; i++) {
      const alpha = 1 - i / 60;
      const radius = 3.5 - (i / 60) * 2;
      this.trajectoryGfx.fillStyle(0xffffff, alpha * 0.85);
      this.trajectoryGfx.fillCircle(px, py, Math.max(radius, 1));
      pvy += TRAJECTORY_GRAVITY;
      px += pvx;
      py += pvy;
      if (py > this.scale.height || px < -20 || px > this.scale.width + 20) break;
    }
  }

  /* ================================================================
     LAUNCH LOGIC
     ================================================================ */
  private calcLaunchVelocity(pointer: Phaser.Input.Pointer) {
    const dx = this.dragOrigin.x - pointer.x;
    const dy = this.dragOrigin.y - pointer.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < 10) return { vx: 0, vy: 0, valid: false };
    const clamped = Math.min(dist, MAX_DRAG);
    const ratio = clamped / dist;
    return { vx: dx * ratio * VELOCITY_SCALE, vy: dy * ratio * VELOCITY_SCALE, valid: true };
  }

  private launch(pointer: Phaser.Input.Pointer): void {
    const { vx, vy, valid } = this.calcLaunchVelocity(pointer);
    if (!valid) return;

    // Deduct grenade cost on launch
    if (this.grenadeMode) {
      this.score -= GRENADE_COST;
      this.scoreText.setText(`Score: ${this.score}`);
      this.grenadeExploded = false;
    }

    this.player.setStatic(false);
    this.player.setVelocity(vx, vy);
    this.hasLaunched = true;
    this.settleTimer = 0;
    const remaining = this.shotsLeft - 1;
    const prefix = this.grenadeMode ? '\u{1F4A3} Grenade launched! ' : 'Launched! ';
    this.statusText.setText(
      remaining > 0
        ? `${prefix}Tap for next shot (${remaining} left)`
        : `${prefix}Last shot! Tap to see results`,
    );
  }

  /* ================================================================
     GRENADE EXPLOSION
     ================================================================ */
  private triggerExplosion(ex: number, ey: number, blastRadius: number, force: number, destroyCrates = false): void {
    // Scale shake/flash to blast size
    const intensity = blastRadius / 220;
    this.cameras.main.shake(Math.round(350 * intensity), 0.025 * intensity);
    this.cameras.main.flash(Math.round(250 * intensity), 255, 160, 0, false);

    // Expanding circle visual
    const circle = this.add.circle(ex, ey, 10, 0xff8800, 0.7).setDepth(20);
    this.tweens.add({
      targets: circle,
      radius: blastRadius,
      alpha: 0,
      duration: 400,
      ease: 'Cubic.easeOut',
      onUpdate: () => {
        circle.setRadius(circle.radius);
      },
      onComplete: () => circle.destroy(),
    });

    // Particle ring — count scales with blast size
    const sparkCount = Math.max(10, Math.round(20 * intensity));
    for (let i = 0; i < sparkCount; i++) {
      const angle = (Math.PI * 2 * i) / sparkCount;
      const spark = this.add.circle(
        ex + Math.cos(angle) * 15,
        ey + Math.sin(angle) * 15,
        4, 0xffcc00, 1,
      ).setDepth(20);
      this.tweens.add({
        targets: spark,
        x: ex + Math.cos(angle) * blastRadius * 0.8,
        y: ey + Math.sin(angle) * blastRadius * 0.8,
        alpha: 0, scaleX: 0.2, scaleY: 0.2,
        duration: 350,
        ease: 'Cubic.easeOut',
        onComplete: () => spark.destroy(),
      });
    }

    // Apply radial force to crates — wake them first so sleeping bodies respond
    const destroyed: CrateData[] = [];
    for (const c of this.crates) {
      const body = c.image.body as MatterJS.BodyType;
      const dx = body.position.x - ex;
      const dy = body.position.y - ey;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < blastRadius && dist > 0) {
        if (destroyCrates) {
          // Grenade: destroy crates in blast radius with animation
          destroyed.push(c);
          this.tweens.add({
            targets: c.image,
            scaleX: 0, scaleY: 0, alpha: 0,
            duration: 300,
            ease: 'Back.easeIn',
            onComplete: () => { c.image.destroy(); },
          });
        } else {
          const strength = force * (1 - dist / blastRadius);
          const nx = dx / dist;
          const ny = dy / dist;
          this.matter.body.set(body, 'isSleeping', false);
          const impulseScale = 12;
          this.matter.body.setVelocity(body, {
            x: body.velocity.x + nx * strength * impulseScale,
            y: body.velocity.y + ny * strength * impulseScale - 3,
          });
          this.matter.body.applyForce(body, body.position, {
            x: nx * strength,
            y: ny * strength - 0.04,
          });
        }
      }
    }
    // Remove destroyed crates from tracking array
    if (destroyed.length > 0) {
      this.crates = this.crates.filter(c => !destroyed.includes(c));
    }

    this.statusText.setText('BOOM! \u{1F4A5}');
  }

  /* ================================================================
     WIN / FAIL CONDITION
     ================================================================ */
  private checkWinCondition(): void {
    const allDisturbed = this.crates.every((c) => {
      const body = c.image.body as MatterJS.BodyType;
      const dx = body.position.x - c.originX;
      const dy = body.position.y - c.originY;
      const displacement = Math.sqrt(dx * dx + dy * dy);
      const rotation = Math.abs(body.angle);
      return displacement > CRATE_DISTURB_DIST || rotation > CRATE_DISTURB_ANGLE;
    });

    if (allDisturbed) {
      this.hasWon = true;
      const shotsUsed = MAX_SHOTS - this.shotsLeft + 1;
      const unusedShots = MAX_SHOTS - shotsUsed;
      const earned = BASE_CLEAR_POINTS + unusedShots * SHOT_BONUS_POINTS;
      this.score += earned;
      this.scoreText.setText(`Score: ${this.score}`);
      this.updateGrenadeBtn();

      const starCount = shotsUsed === 1 ? 3 : shotsUsed === 2 ? 2 : 1;
      const stars = '\u2605'.repeat(starCount) + '\u2606'.repeat(3 - starCount);

      // Persist to localStorage
      const save = loadGame();
      const nextLevel = this.currentLevel + 1;
      save.currentLevel = nextLevel;
      save.score = this.score;
      save.maxLevel = Math.max(save.maxLevel, nextLevel);
      const prevStars = save.levelStars[this.currentLevel] ?? 0;
      save.levelStars[this.currentLevel] = Math.max(prevStars, starCount);
      saveGame(save);

      this.winText
        .setText(`Level ${this.currentLevel} cleared!\n${stars}  +${earned} pts\nTap for level map`)
        .setStyle({ color: '#FFD700' })
        .setVisible(true);
      this.statusText.setText(`Cleared in ${shotsUsed} shot${shotsUsed > 1 ? 's' : ''}!  +${earned} pts`);
    }
  }

  private shotsString(): string {
    return '\u25CF '.repeat(this.shotsLeft) + '\u25CB '.repeat(MAX_SHOTS - this.shotsLeft);
  }
}
