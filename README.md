# INKWELL — 32-Game Reactive ASCII Arcade

Cross-platform **Next.js 16 + React 19 + Electron + PWA** arcade featuring **32 playable games**, 60 FPS supersampled ASCII canvas physics, procedural Web Audio synthesis, **Luna AI**, **Local Ollama** (Desktop/Localhost), **Pass & Play Privacy Curtains**, and **Global Online 2P Duels**.

MIT License · Copyright (c) 2026 Shreeprasandh K.

- **Play Online / Mobile PWA**: [https://playinkwell.vercel.app](https://playinkwell.vercel.app)
- **Desktop Installers (macOS & Windows)**: [GitHub Releases](https://github.com/Shreeprasandh/inkwell/releases/latest)
- **Home**: [Vanguardz](https://vanguardz.in)

## Highlights
- **32 Complete Games** across 6 categories:
  - **Board**: Chess, Checkers, Reversi, Gomoku (13×13), Mancala, Ludo (1P–4P), Snakes & Ladders (1P–4P), Liar's Dice (1P–4P)
  - **Card**: Last Card (1P–4P), Blackjack, Rummy, Ace / Donkey (1P–4P), Bluff (1P–4P)
  - **Strategy**: X & O, Four in a Row, Ultimate TTT, Naval Salvo, Minesweeper
  - **Arcade**: Starfighter, Hopper, Snake, Tetrad, Breakout, Arena Duel
  - **Paper**: Bingo, Dots & Boxes, SOS, Hangman, Lexicon
  - **Mind**: 2048, Sudoku, 20 Questions
- **All 4 Platforms**:
  - **macOS & Windows Desktop**: Electron standalone app (`resources/icon.icns` & `resources/icon.ico`, persistent settings/stats in OS user-data `inkwell-data.json`).
  - **iPhone, Android & Web**: Responsive touch/swipe controls, installable PWA (`manifest.webmanifest` + offline Service Worker), and iOS Web Audio unlock.
- **Global Online Multiplayer (12 Flagship Duels)**:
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
