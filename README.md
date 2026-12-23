# INKWELL — 59-Game Reactive ASCII Arcade

Cross-platform **Next.js 16 + React 19 + Electron + PWA** arcade featuring **59 playable games**, 60 FPS supersampled ASCII canvas physics, procedural Web Audio synthesis, **Luna AI**, **Local Ollama** (Desktop/Localhost), **Pass & Play Privacy Curtains**, and **Global Online 2–4P Multiplayer**.

MIT License · Copyright (c) 2026 Shreeprasandh K.

- **Play Online / Mobile PWA**: [https://playinkwell.vercel.app](https://playinkwell.vercel.app)
- **Desktop Installers (macOS & Windows)**: [GitHub Releases](https://github.com/Shreeprasandh/inkwell/releases/latest)
- **Home**: [Vanguardz](https://vanguardz.in)

## Highlights
- **59 Complete Games** across 6 categories:
  - **Board (14)**: Chess, Checkers, Reversi, Gomoku (13×13), Mancala, Ludo (1P–4P), Snakes & Ladders (1P–4P), Liar's Dice (1P–4P), Metro Business (2–4P), Snooker, 8-Ball Pool, Carrom (2–4P), Five Dice, 501 Darts
  - **Card (8)**: Last Card (1P–4P), Blackjack, Rummy, Ace / Donkey (1P–4P), Bluff (1P–4P), Callbreak (4P), Texas Hold'em (2–4P), Solitaire
  - **Strategy (5)**: X & O, Four in a Row, Ultimate TTT, Naval Salvo, Minesweeper
  - **Arcade (20)**: Starfighter, Hopper, Snake, Tetrad, Breakout, Arena Duel, Striker Hockey, Slice Arc, Switchline, Curb Control, Wingbeat, Sentinel Maze, Ridge Torque, Spring Vault, Signal Cross, Rotor Spike, Spire Stack, Ivory Pulse, Ion Drift, Siege Sling
  - **Paper (5)**: Bingo (2–4P), Dots & Boxes, SOS, Hangman, Lexicon
  - **Mind (7)**: 2048, Sudoku, 20 Questions, Word Clusters, Prism Cascade, Orb Cannon, Tether Cut
- **All 4 Platforms**:
  - **macOS & Windows Desktop**: Electron standalone app (`resources/icon.icns` & `resources/icon.ico`, persistent settings/stats in OS user-data `inkwell-data.json`).
  - **iPhone, Android & Web**: Responsive touch/swipe controls, installable PWA (`manifest.webmanifest` + offline Service Worker), and iOS Web Audio unlock.
- **Global Online Multiplayer (36 Online Duels · 13 2–4P Party Games)**:
  - Supports **Cloudflare Durable Objects WebSocket Relay** (`workers/inkwell-relay/`) via `NEXT_PUBLIC_RELAY_URL` (zero NAT/CGNAT failures over WSS port 443) with automatic hardened WebRTC (`PeerJS` + multi-STUN / optional TURN) fallback and `LOCAL-` same-machine BroadcastChannel mode.

## Web & PWA Development
```bash
npm install
npm run dev
```
Open `http://localhost:3000`. Optionally run `ollama serve` on `127.0.0.1:11434` to chat and play against local Ollama models (`LOCAL OLLAMA` is hidden automatically on hosted cloud HTTPS/mobile builds).

## Desktop Builds (macOS & Windows)
```bash
npm run electron:prepare
npm run electron:build:mac   # macOS DMG + ZIP
npm run electron:build:win   # Windows NSIS installer + Portable exe
```

## Optional Global Relay Worker (Cloudflare Durable Objects)
```bash
cd workers/inkwell-relay
npx wrangler deploy
```
Set `NEXT_PUBLIC_RELAY_URL=https://<your-worker>.workers.dev` before building Web or Desktop targets for port-443 global room relays.
