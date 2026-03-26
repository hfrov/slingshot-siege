# Slingshot Siege

A 2D physics-based game built with **Phaser 3** + **Matter.js** and wrapped in **Expo** for multiplatform deployment (iOS, Android, Web).

## Architecture

```
slingshot-siege/
├── game/                  ← Phaser 3 game (standalone Vite project)
│   ├── src/
│   │   ├── main.ts        ← Phaser.Game config & bootstrap
│   │   └── scenes/
│   │       └── GameScene.ts ← All game logic
│   ├── index.html
│   ├── vite.config.ts
│   └── package.json
├── app/                   ← Expo Router pages
│   ├── _layout.tsx
│   └── index.tsx
├── src/components/
│   └── GameView.tsx       ← WebView wrapper (native) / iframe (web)
├── app.json               ← Expo config
└── package.json           ← Expo dependencies
```

## Quick Start

### 1. Play the game in a browser (fastest)

```bash
cd game
npm install
npm run dev
```

Open **http://localhost:5173** in your browser. Done!

### 2. Run via Expo (multiplatform)

You need **two terminals**:

**Terminal 1** — Start the game dev server:
```bash
cd game
npm run dev
```

**Terminal 2** — Start Expo:
```bash
npm install
npx expo start
```

Then press:
- `w` → Open in web browser
- `a` → Open in Android emulator
- `i` → Open in iOS simulator

> **Physical device?** Edit `src/components/GameView.tsx` and replace `localhost` with your machine's LAN IP (shown by `npx vite --host`).

## How to Play

1. **Drag** the red ball backward (away from the tower) to aim
2. The **white dotted line** shows your trajectory
3. The **colored ring** shows launch power (green → red)
4. **Release** to launch!
5. **Topple all crates** to win
6. Press **R** or tap to reset

## Game Features

- **Slingshot mechanic** with drag-and-release launching
- **Trajectory preview** (dotted arc showing predicted flight path)
- **Physics world** powered by Matter.js with gravity, friction, and restitution
- **Destructible crate tower** (pyramid layout: 13 crates)
- **Win detection** when all crates are displaced or rotated

## Tech Stack

| Layer        | Technology               |
| ------------ | ------------------------ |
| Game engine  | Phaser 3.80              |
| Physics      | Matter.js (via Phaser)   |
| Language     | TypeScript               |
| Game bundler | Vite 5                   |
| App shell    | Expo SDK 52 + expo-router |
| Native view  | react-native-webview     |
| Web view     | iframe                   |

## Tuning Constants

All gameplay constants are at the top of `game/src/scenes/GameScene.ts`:

| Constant              | Default | Description                          |
| --------------------- | ------- | ------------------------------------ |
| `VELOCITY_SCALE`      | 0.08    | Drag-to-velocity multiplier          |
| `MAX_DRAG`            | 200     | Max drag distance in pixels          |
| `TRAJECTORY_GRAVITY`  | 0.28    | Gravity for trajectory preview       |
| `CRATE_DISTURB_DIST`  | 30      | Displacement (px) to count as toppled |
| `CRATE_DISTURB_ANGLE` | 0.35    | Rotation (rad) to count as toppled   |

## Production Build

```bash
# Build the game into a single HTML bundle
cd game
npm run build
# Output: game/dist/index.html
```

For production Expo builds, you can either:
1. Host `game/dist/` on a CDN and point the WebView to it
2. Use `vite-plugin-singlefile` to inline everything, then embed the HTML string directly in `GameView.tsx`
