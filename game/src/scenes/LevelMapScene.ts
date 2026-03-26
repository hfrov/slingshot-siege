import Phaser from 'phaser';
import { loadGame, resetSave, type SaveData } from '../SaveManager';

const COLS = 5;
const NODE_RADIUS = 28;
const NODE_GAP_X = 130;
const NODE_GAP_Y = 90;
const MARGIN_X = 100;
const MARGIN_TOP = 120;

export class LevelMapScene extends Phaser.Scene {
  private save!: SaveData;

  constructor() {
    super({ key: 'LevelMapScene' });
  }

  create(): void {
    this.save = loadGame();
    const w = this.scale.width;
    const h = this.scale.height;

    this.cameras.main.setBackgroundColor('#2a3a5c');

    // ── Title ────────────────────────────────────────────────────
    this.add.text(w / 2, 36, 'SLINGSHOT SIEGE', {
      fontSize: '32px', color: '#FFD700', fontStyle: 'bold',
      stroke: '#000000', strokeThickness: 5, fontFamily: 'Arial, sans-serif',
    }).setOrigin(0.5);

    this.add.text(w / 2, 72, `Score: ${this.save.score}`, {
      fontSize: '20px', color: '#ffffff',
      stroke: '#000000', strokeThickness: 3, fontFamily: 'Arial, sans-serif',
    }).setOrigin(0.5);

    // ── Level nodes ──────────────────────────────────────────────
    const totalLevels = Math.max(this.save.maxLevel + 2, 10); // show a few ahead
    const startX = MARGIN_X;

    for (let i = 1; i <= totalLevels; i++) {
      const col = (i - 1) % COLS;
      const row = Math.floor((i - 1) / COLS);
      // Zigzag: even rows L→R, odd rows R→L
      const actualCol = row % 2 === 0 ? col : COLS - 1 - col;
      const x = startX + actualCol * NODE_GAP_X;
      const y = MARGIN_TOP + row * NODE_GAP_Y;

      if (y > h - 60) break; // don't draw off-screen

      const unlocked = i <= this.save.maxLevel;
      const cleared = (this.save.levelStars[i] ?? 0) > 0;
      const isCurrent = i === this.save.currentLevel;

      // Draw connector line to previous node
      if (i > 1) {
        const prevCol = ((i - 2) % COLS);
        const prevRow = Math.floor((i - 2) / COLS);
        const prevActualCol = prevRow % 2 === 0 ? prevCol : COLS - 1 - prevCol;
        const px = startX + prevActualCol * NODE_GAP_X;
        const py = MARGIN_TOP + prevRow * NODE_GAP_Y;
        const lineColor = unlocked ? 0x88aacc : 0x445566;
        const gfx = this.add.graphics();
        gfx.lineStyle(3, lineColor, 0.6);
        gfx.lineBetween(px, py, x, y);
      }

      // Node circle
      const fill = cleared ? 0x44bb44 : unlocked ? 0xddaa22 : 0x555566;
      const circle = this.add.circle(x, y, NODE_RADIUS, fill).setStrokeStyle(3, isCurrent ? 0xffffff : 0x223344);

      // Level number
      this.add.text(x, y - 4, `${i}`, {
        fontSize: '18px', color: unlocked ? '#ffffff' : '#888899', fontStyle: 'bold',
        fontFamily: 'Arial, sans-serif',
      }).setOrigin(0.5);

      // Stars below cleared levels
      if (cleared) {
        const stars = this.save.levelStars[i] ?? 0;
        const starStr = '\u2605'.repeat(stars) + '\u2606'.repeat(3 - stars);
        this.add.text(x, y + 18, starStr, {
          fontSize: '11px', color: '#FFD700', fontFamily: 'Arial, sans-serif',
        }).setOrigin(0.5);
      }

      // Current indicator
      if (isCurrent) {
        this.tweens.add({
          targets: circle, scaleX: 1.15, scaleY: 1.15,
          yoyo: true, repeat: -1, duration: 700, ease: 'Sine.easeInOut',
        });
      }

      // Tap to play unlocked levels
      if (unlocked) {
        circle.setInteractive({ useHandCursor: true });
        circle.on('pointerdown', () => {
          this.scene.start('GameScene', { level: i, score: this.save.score });
        });
      }
    }

    // ── Play button ──────────────────────────────────────────────
    const playBtn = this.add.text(w / 2, h - 50, `\u25B6  Play Level ${this.save.currentLevel}`, {
      fontSize: '22px', color: '#ffffff', fontStyle: 'bold',
      backgroundColor: '#337733', padding: { x: 24, y: 10 },
      stroke: '#000000', strokeThickness: 3, fontFamily: 'Arial, sans-serif',
    }).setOrigin(0.5).setInteractive({ useHandCursor: true });

    playBtn.on('pointerdown', () => {
      this.scene.start('GameScene', { level: this.save.currentLevel, score: this.save.score });
    });

    // ── Reset Game button ────────────────────────────────────────
    const resetBtn = this.add.text(w - 16, h - 16, 'Reset Game', {
      fontSize: '14px', color: '#ff6666',
      backgroundColor: '#333333', padding: { x: 10, y: 6 },
      fontFamily: 'Arial, sans-serif',
    }).setOrigin(1, 1).setInteractive({ useHandCursor: true });

    resetBtn.on('pointerdown', () => {
      resetSave();
      this.scene.restart();
    });
  }
}
