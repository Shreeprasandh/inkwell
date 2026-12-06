# INKWELL

Reactive 60 FPS ASCII Arcade & Local Game Sanctuary.
Designed and engineered by Shreeprasandh K.

© 2026 Shreeprasandh K. All Rights Reserved.

## Features
- **10 Playable ASCII Cartridges**: Chess, Battleship, Connect 4, Ultimate Tic-Tac-Toe, Liar's Dice, Reversi, Checkers, Mancala, Arena Duel, and 20 Questions.
- **60 FPS Cell Physics Engine**: Supersampled ASCII glyphs, diffusion trail fields, reactive pointer sparks, and unique per-game palettes.
- **Triple Opponent Modes**: Local **Pass & Play** (with Privacy Curtains for hidden-info games), built-in **Luna Engine** (Casual / Tactical / Ruthless), and live **Local Ollama** integration (`/api/ollama`).
- **Zero-Asset Retro Audio & CRT Mode**: Procedural Web Audio 8-bit SFX, toggleable CRT scanlines, built-in Rules Manual, and local Privacy & Terms.
- **macOS Desktop App (Electron)**: Packaged standalone `.app` bundling Next.js standalone runtime with zero external Node dependency.

## Desktop App (macOS)
```bash
npm install
npm run electron:build
```
Outputs `dist/mac-arm64/Inkwell.app`.

## Web Dev Mode
```bash
npm run dev
```
Open `http://localhost:3000`. Optionally start `ollama serve` on `127.0.0.1:11434` to play against your local Ollama models.
