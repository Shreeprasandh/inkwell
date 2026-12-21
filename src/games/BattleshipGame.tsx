"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameComponentProps, SeatNumber } from "@/lib/ai/types";
import { getOpponentComment } from "@/lib/ai/ollamaClient";
import { humanThinkMs } from "@/lib/ai/timing";
import { getMatchRng } from "@/lib/games/rng";
import { emitAsciiFx } from "@/lib/ascii/fx";
import { PrivacyCurtain } from "@/components/PrivacyCurtain";
import { useRemoteGameSync } from "@/lib/net/useRemoteGameSync";
import { sfx } from "@/lib/sound/sfx";

const N = 10;
const SHIP_DEFS = [
  { id: 1, name: "Carrier", len: 5 },
  { id: 2, name: "Dreadnought", len: 4 },
  { id: 3, name: "Cruiser", len: 3 },
  { id: 4, name: "Submarine", len: 3 },
  { id: 5, name: "Destroyer", len: 2 },
] as const;

interface CellState {
  shipId: number;
  hit: boolean;
  miss: boolean;
}

function randomFleet(): CellState[][] {
  const rng = getMatchRng("battleship");
  const b: CellState[][] = Array.from({ length: N }, () =>
    Array.from({ length: N }, () => ({ shipId: 0, hit: false, miss: false })),
  );
  for (const s of SHIP_DEFS) {
    let placed = false;
    while (!placed) {
      const horiz = rng() < 0.5;
      const r = Math.floor(rng() * (horiz ? N : N - s.len + 1));
      const c = Math.floor(rng() * (horiz ? N - s.len + 1 : N));
      let ok = true;
      for (let k = 0; k < s.len; k++) {
        if (b[r + (horiz ? 0 : k)][c + (horiz ? k : 0)].shipId !== 0) ok = false;
      }
      if (ok) {
        for (let k = 0; k < s.len; k++) {
          b[r + (horiz ? 0 : k)][c + (horiz ? k : 0)].shipId = s.id;
        }
        placed = true;
      }
    }
  }
  return b;
}

function tryRotateOrRelocateShip(b: CellState[][], shipId: number): CellState[][] | null {
  const def = SHIP_DEFS.find((s) => s.id === shipId);
  if (!def) return null;
  const cells: Array<[number, number]> = [];
  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      if (b[r][c].shipId === shipId) cells.push([r, c]);
    }
  }
  if (cells.length === 0) return null;
  const isHoriz = cells.length > 1 && cells[0][0] === cells[1][0];
  const nextHoriz = !isHoriz;
  const [ar, ac] = cells[0];

  const stripped = b.map((row) =>
    row.map((cell) => (cell.shipId === shipId ? { ...cell, shipId: 0 } : { ...cell })),
  );

  // Try rotating at anchor, otherwise try random new spot
  const candidates: Array<[number, number, boolean]> = [[ar, ac, nextHoriz]];
  for (let i = 0; i < 40; i++) {
    const h = Math.random() < 0.5;
    const r = Math.floor(Math.random() * (h ? N : N - def.len + 1));
    const c = Math.floor(Math.random() * (h ? N - def.len + 1 : N));
    candidates.push([r, c, h]);
  }

  for (const [sr, sc, horiz] of candidates) {
    if (horiz && sc + def.len > N) continue;
    if (!horiz && sr + def.len > N) continue;
    let ok = true;
    for (let k = 0; k < def.len; k++) {
      if (stripped[sr + (horiz ? 0 : k)][sc + (horiz ? k : 0)].shipId !== 0) {
        ok = false;
        break;
      }
    }
    if (ok) {
      for (let k = 0; k < def.len; k++) {
        stripped[sr + (horiz ? 0 : k)][sc + (horiz ? k : 0)].shipId = shipId;
      }
      return stripped;
    }
  }
  return null;
}

function allSunk(b: CellState[][]): boolean {
  return b.every((row) => row.every((c) => c.shipId === 0 || c.hit));
}

function isShipSunk(b: CellState[][], shipId: number): boolean {
  if (shipId === 0) return false;
  return b.every((row) => row.every((c) => c.shipId !== shipId || c.hit));
}

export function redactBoardForAttacker(board: CellState[][]): CellState[][] {
  return board.map((row) =>
    row.map((cell) => ({
      // Host strips unhit shipId (0) so Guest never receives enemy ship locations
      shipId: cell.hit ? cell.shipId : 0,
      hit: cell.hit,
      miss: cell.miss,
    })),
  );
}

export function buildBattleshipSnapshotForSeat(
  seat: SeatNumber | "spectator",
  src: {
    p1Board: CellState[][];
    p2Board: CellState[][];
    turn: 1 | 2;
    p1Shots: number;
    p2Shots: number;
    winner: 1 | 2 | null;
    shotSummary: string | null;
    blastCell: string | null;
  },
): BattleshipRedactedForGuest {
  const revealAll = src.winner !== null;
  if (seat === "spectator") {
    return {
      myOwnBoard: revealAll ? src.p2Board : redactBoardForAttacker(src.p2Board),
      enemyRadarBoard: revealAll ? src.p1Board : redactBoardForAttacker(src.p1Board),
      turn: src.turn,
      p1Shots: src.p1Shots,
      p2Shots: src.p2Shots,
      winner: src.winner,
      shotSummary: src.shotSummary,
      blastCell: src.blastCell,
    };
  }
  if (seat === 2) {
    return {
      myOwnBoard: src.p2Board,
      enemyRadarBoard: revealAll ? src.p1Board : redactBoardForAttacker(src.p1Board),
      turn: src.turn,
      p1Shots: src.p1Shots,
      p2Shots: src.p2Shots,
      winner: src.winner,
      shotSummary: src.shotSummary,
      blastCell: src.blastCell,
    };
  }
  return {
    myOwnBoard: src.p1Board,
    enemyRadarBoard: revealAll ? src.p2Board : redactBoardForAttacker(src.p2Board),
    turn: src.turn,
    p1Shots: src.p1Shots,
    p2Shots: src.p2Shots,
    winner: src.winner,
    shotSummary: src.shotSummary,
    blastCell: src.blastCell,
  };
}

interface BattleshipRedactedForGuest {
  myOwnBoard: CellState[][];
  enemyRadarBoard: CellState[][];
  turn: 1 | 2;
  p1Shots: number;
  p2Shots: number;
  winner: 1 | 2 | null;
  shotSummary: string | null;
  blastCell: string | null;
}

type BattleshipIntent =
  | { type: "FIRE"; r: number; c: number }
  | { type: "SHUFFLE_OWN" }
  | { type: "ROTATE_OWN"; shipId: number };

export function BattleshipGame({
  config,
  remote,
  onStatusChange,
  onCommentary,
  onMatchEnd,
}: GameComponentProps) {
  const [p1Board, setP1Board] = useState<CellState[][]>(() => randomFleet());
  const [p2Board, setP2Board] = useState<CellState[][]>(() => randomFleet());
  const [turn, setTurn] = useState<1 | 2>(1);
  const [p1Shots, setP1Shots] = useState(0);
  const [p2Shots, setP2Shots] = useState(0);
  const [curtainOpen, setCurtainOpen] = useState(config.opponent !== "friend");
  const [awaitingPass, setAwaitingPass] = useState(false);
  const [winner, setWinner] = useState<1 | 2 | null>(null);
  const [tick, setTick] = useState(0);
  const [blastCell, setBlastCell] = useState<string | null>(null);
  const [shotSummary, setShotSummary] = useState<string | null>(null);
  const blastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => (t + 1) % 100), 320);
    return () => {
      clearInterval(id);
      if (blastTimerRef.current) clearTimeout(blastTimerRef.current);
    };
  }, []);

  const isAiTurn = (config.opponent === "luna" || config.opponent === "ollama") && turn === 2 && !winner;
  const localSeat = remote?.localSeat ?? 1;
  const isRemote = Boolean(remote);
  const isSpectator = isRemote && localSeat > 2;
  const p1Name = remote?.seats?.[1]?.name || (isRemote ? "HOST" : "P1");
  const p2Name = remote?.seats?.[2]?.name || (isRemote ? remote?.peerName || "PLAYER 2" : config.opponent === "friend" ? "P2" : "LUNA");
  const canLocalAct =
    !isAiTurn &&
    !winner &&
    !awaitingPass &&
    !isSpectator &&
    (!remote || (remote.status === "connected" && turn === localSeat));
  const remoteEndFiredRef = useRef(false);
  const guestHandlerRef = useRef<(act: BattleshipIntent, fromSeat: SeatNumber) => void>(() => {});

  const buildSnapshotForSeat = useCallback(
    (
      seat: SeatNumber | "spectator",
      nextP1: CellState[][] = p1Board,
      nextP2: CellState[][] = p2Board,
      nextTurn: 1 | 2 = turn,
      nextP1Shots: number = p1Shots,
      nextP2Shots: number = p2Shots,
      nextWinner: 1 | 2 | null = winner,
      nextShotSummary: string | null = shotSummary,
      nextBlast: string | null = blastCell,
    ): BattleshipRedactedForGuest =>
      buildBattleshipSnapshotForSeat(seat, {
        p1Board: nextP1,
        p2Board: nextP2,
        turn: nextTurn,
        p1Shots: nextP1Shots,
        p2Shots: nextP2Shots,
        winner: nextWinner,
        shotSummary: nextShotSummary,
        blastCell: nextBlast,
      }),
    [p1Board, p2Board, turn, p1Shots, p2Shots, winner, shotSummary, blastCell],
  );

  const { sendIntent, pushState } = useRemoteGameSync<BattleshipRedactedForGuest, BattleshipIntent>({
    gameId: "battleship",
    remote,
    getSnapshot: () => buildSnapshotForSeat(2),
    getSnapshotForSeat: (seat) => buildSnapshotForSeat(seat),
    getHostCheckpoint: () => ({
      p1Board,
      p2Board,
      turn,
      p1Shots,
      p2Shots,
      winner,
      shotSummary,
      blastCell,
    }),
    restoreHostCheckpoint: (saved) => {
      const cp = saved as {
        p1Board: CellState[][];
        p2Board: CellState[][];
        turn: 1 | 2;
        p1Shots: number;
        p2Shots: number;
        winner: 1 | 2 | null;
        shotSummary: string | null;
        blastCell: string | null;
      };
      setP1Board(cp.p1Board);
      setP2Board(cp.p2Board);
      setTurn(cp.turn);
      setP1Shots(cp.p1Shots);
      setP2Shots(cp.p2Shots);
      setWinner(cp.winner);
      setShotSummary(cp.shotSummary);
      setBlastCell(cp.blastCell);
    },
    applySnapshot: (snap) => {
      // Guest holds own fleet (or redacted P2 fleet for spectator) + redacted P1 grid
      setP2Board(snap.myOwnBoard);
      setP1Board(snap.enemyRadarBoard);
      setTurn(snap.turn);
      setP1Shots(snap.p1Shots);
      setP2Shots(snap.p2Shots);
      setWinner(snap.winner);
      setShotSummary(snap.shotSummary);
      setBlastCell(snap.blastCell);
      if (snap.blastCell) sfx.sonar();
      if (snap.winner && !remoteEndFiredRef.current) {
        remoteEndFiredRef.current = true;
        if (!isSpectator) {
          const won = snap.winner === localSeat;
          if (won) sfx.win();
          else sfx.lose();
          onMatchEnd?.({ kind: won ? "win" : "lose" });
        }
      }
    },
    onGuestIntent: (act, fromSeat) => guestHandlerRef.current(act, fromSeat),
  });

  useEffect(() => {
    if (winner) {
      onStatusChange(
        remote
          ? isSpectator
            ? `${winner === 1 ? p1Name : p2Name} SUNK THE ENEMY FLEET!`
            : winner === localSeat
              ? "FLEET VICTORY — YOU WIN!"
              : `${remote.peerName} SUNK YOUR FLEET!`
          : winner === 1
            ? "FLEET VICTORY — PLAYER 1 WINS!"
            : config.opponent === "friend"
              ? "PLAYER 2 WINS!"
              : "LUNA SUNK YOUR FLEET!",
      );
    } else if (awaitingPass) {
      onStatusChange(shotSummary ?? "SHOT FIRED — PASS TO NEXT PLAYER");
    } else if (shotSummary) {
      onStatusChange(shotSummary);
    } else {
      onStatusChange(
        remote
          ? isSpectator
            ? `SPECTATING · ${turn === 1 ? p1Name : p2Name} TARGETING`
            : turn === localSeat
              ? "YOUR RADAR — SELECT TARGET COORDINATES"
              : `WAITING FOR ${remote.peerName}'S SALVO...`
          : turn === 1
            ? "P1 RADAR — SELECT TARGET COORDINATES"
            : config.opponent === "friend"
              ? "P2 RADAR — SELECT TARGET COORDINATES"
              : "LUNA LOCKING TORPEDO...",
      );
    }
  }, [winner, awaitingPass, shotSummary, turn, config.opponent, remote, localSeat, isSpectator, p1Name, p2Name, onStatusChange]);

  const fireHostAt = useCallback(
    (r: number, c: number) => {
      if (winner || awaitingPass) return;
      const targetBoard = turn === 1 ? p2Board : p1Board;
      const cur = targetBoard[r][c];
      if (cur.hit || cur.miss) return;

      const coord = `${String.fromCharCode(65 + c)}${r + 1}`;
      const next = targetBoard.map((row) => row.map((cell) => ({ ...cell })));
      const hit = cur.shipId !== 0;
      next[r][c].hit = hit;
      next[r][c].miss = !hit;
      const nextP1Board = turn === 2 ? next : p1Board;
      const nextP2Board = turn === 1 ? next : p2Board;
      if (turn === 1) setP2Board(next);
      else setP1Board(next);

      const nextP1Shots = turn === 1 ? p1Shots + 1 : p1Shots;
      const nextP2Shots = turn === 2 ? p2Shots + 1 : p2Shots;
      if (turn === 1) setP1Shots(nextP1Shots);
      else setP2Shots(nextP2Shots);

      const nextBlast = `${turn}:${r}-${c}`;
      setBlastCell(nextBlast);
      if (blastTimerRef.current) clearTimeout(blastTimerRef.current);
      blastTimerRef.current = setTimeout(() => setBlastCell(null), 420);

      const shooterLabel = turn === 1 ? (remote ? p1Name : "P1") : remote ? p2Name : config.opponent === "friend" ? "P2" : "LUNA";
      let summary = `${shooterLabel} FIRED AT ${coord} — MISS`;
      if (hit) {
        sfx.explosion();
        emitAsciiFx("explosion");
        if (isShipSunk(next, cur.shipId)) {
          const name = SHIP_DEFS.find((s) => s.id === cur.shipId)?.name ?? "VESSEL";
          summary = `${shooterLabel} HIT ${coord} — SUNK ${name.toUpperCase()}!`;
        } else {
          summary = `${shooterLabel} DIRECT HIT AT ${coord}!`;
        }
      } else {
        sfx.sonar();
      }
      setShotSummary(summary);

      if (allSunk(next)) {
        setWinner(turn);
        pushState((seat) =>
          buildSnapshotForSeat(
            seat,
            nextP1Board,
            nextP2Board,
            turn,
            nextP1Shots,
            nextP2Shots,
            turn,
            summary,
            nextBlast,
          ),
        );
        const localWon = remote ? turn === localSeat : turn === 1 || config.opponent === "friend";
        if (localWon) sfx.win();
        else sfx.lose();
        onMatchEnd?.({ kind: localWon ? "win" : "lose" });
        return;
      }

      const nextTurn: 1 | 2 = turn === 1 ? 2 : 1;
      if (config.opponent === "friend" && !remote) {
        setAwaitingPass(true);
      } else {
        setTurn(nextTurn);
      }

      pushState((seat) =>
        buildSnapshotForSeat(
          seat,
          nextP1Board,
          nextP2Board,
          nextTurn,
          nextP1Shots,
          nextP2Shots,
          null,
          summary,
          nextBlast,
        ),
      );
    },
    [
      winner,
      awaitingPass,
      turn,
      p1Board,
      p2Board,
      p1Shots,
      p2Shots,
      remote,
      p1Name,
      p2Name,
      config.opponent,
      pushState,
      buildSnapshotForSeat,
      localSeat,
      onMatchEnd,
    ],
  );

  useEffect(() => {
    guestHandlerRef.current = (act, fromSeat) => {
      if (winner || fromSeat !== 2) return;
      if (act.type === "FIRE" && turn === 2) {
        fireHostAt(act.r, act.c);
      } else if (act.type === "SHUFFLE_OWN" && p2Shots === 0 && p1Shots === 0) {
        const shuffled = randomFleet();
        setP2Board(shuffled);
        pushState((seat) =>
          buildSnapshotForSeat(seat, p1Board, shuffled, turn, p1Shots, p2Shots, null, shotSummary, null),
        );
      } else if (act.type === "ROTATE_OWN" && p2Shots === 0 && p1Shots === 0) {
        const rotated = tryRotateOrRelocateShip(p2Board, act.shipId);
        if (rotated) {
          setP2Board(rotated);
          pushState((seat) =>
            buildSnapshotForSeat(seat, p1Board, rotated, turn, p1Shots, p2Shots, null, shotSummary, null),
          );
        }
      }
    };
  }, [winner, turn, p1Shots, p2Shots, p1Board, p2Board, shotSummary, fireHostAt, pushState, buildSnapshotForSeat]);

  const fireAt = useCallback(
    (r: number, c: number) => {
      if (!canLocalAct) return;
      if (remote && remote.role === "guest") {
        sendIntent({ type: "FIRE", r, c });
        return;
      }
      fireHostAt(r, c);
    },
    [canLocalAct, remote, sendIntent, fireHostAt],
  );

  // AI Torpedo logic
  useEffect(() => {
    if (!isAiTurn) return;
    const timer = setTimeout(() => {
      const parityCandidates: Array<[number, number]> = [];
      const allCandidates: Array<[number, number]> = [];
      const priority: Array<[number, number]> = [];

      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          const cell = p1Board[r][c];
          if (!cell.hit && !cell.miss) {
            allCandidates.push([r, c]);
            if ((r + c) % 2 === 0) parityCandidates.push([r, c]);
            if (config.difficulty !== "casual") {
              const adjHit = [
                [r - 1, c],
                [r + 1, c],
                [r, c - 1],
                [r, c + 1],
              ].some(
                ([nr, nc]) =>
                  nr >= 0 &&
                  nr < N &&
                  nc >= 0 &&
                  nc < N &&
                  p1Board[nr][nc].hit &&
                  !isShipSunk(p1Board, p1Board[nr][nc].shipId),
              );
              if (adjHit) priority.push([r, c]);
            }
          }
        }
      }

      const huntPool =
        config.difficulty === "ruthless" && parityCandidates.length > 0
          ? parityCandidates
          : allCandidates;
      const pool = priority.length > 0 ? priority : huntPool;
      if (pool.length === 0) return;

      const [tr, tc] = pool[Math.floor(Math.random() * pool.length)];
      const wasHit = p1Board[tr][tc].shipId !== 0;
      fireHostAt(tr, tc);
      const coord = `${String.fromCharCode(65 + tc)}${tr + 1}`;
      getOpponentComment(
        config,
        "Battleship",
        wasHit ? `Hit at ${coord}!` : `Missed at ${coord}.`,
        wasHit ? "capture" : "move",
      ).then(onCommentary);
    }, humanThinkMs(config.difficulty, "normal"));
    return () => clearTimeout(timer);
  }, [isAiTurn, p1Board, config, fireHostAt, onCommentary]);

  if (config.opponent === "friend" && !remote && !curtainOpen && !winner) {
    return (
      <PrivacyCurtain
        nextPlayerLabel={`PLAYER ${turn}`}
        accentColor="#38bdf8"
        onReveal={() => {
          setShotSummary(null);
          setCurtainOpen(true);
        }}
      />
    );
  }

  const isFriend = config.opponent === "friend" && !remote;
  const viewPlayer = remote ? (isSpectator ? 1 : localSeat) : isFriend ? turn : 1;
  const enemyView = viewPlayer === 1 ? p2Board : p1Board;
  const ownView = viewPlayer === 1 ? p1Board : p2Board;
  const setOwnView = viewPlayer === 1 ? setP1Board : setP2Board;
  const curShotsFired = viewPlayer === 1 ? p1Shots : p2Shots;
  const canAdjustOwn = remote
    ? !isSpectator && p1Shots === 0 && p2Shots === 0 && !winner && remote.status === "connected"
    : curShotsFired === 0 && !isAiTurn && !winner;
  const cols = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];

  return (
    <div className="flex flex-col lg:flex-row items-center justify-center gap-5 w-full max-w-full">
      {/* Primary Targeting Radar */}
      <div className="flex flex-col items-center gap-2 max-w-full">
        <div className="flex flex-wrap items-center justify-between gap-2 w-full text-xs text-[#38bdf8]">
          <span className="font-bold">⌖ {isSpectator ? `${p2Name} RADAR (SHIPS HIDDEN)` : "ENEMY RADAR"}</span>
          {canAdjustOwn && (
            <button
              type="button"
              onClick={() => {
                sfx.click();
                if (remote && remote.role === "guest") {
                  sendIntent({ type: "SHUFFLE_OWN" });
                  return;
                }
                const nextFleet = randomFleet();
                setOwnView(nextFleet);
                if (remote?.role === "host") {
                  pushState((seat) =>
                    buildSnapshotForSeat(seat, nextFleet, p2Board, turn, p1Shots, p2Shots, winner, shotSummary, blastCell),
                  );
                }
              }}
              className="text-[10px] border border-[#1e3a5f] px-2 py-0.5 hover:bg-sky-500/10 cursor-pointer"
            >
              [ ↻ SHUFFLE MY FLEET ]
            </button>
          )}
        </div>

        <div className="border-2 border-[#16324f] bg-[#050b12] p-1.5 sm:p-2 max-w-full">
          <div className="flex pl-4 sm:pl-5 pb-1 text-[9px] sm:text-[10px] text-[#858585] gap-0.5 tabular-nums">
            {cols.map((col) => (
              <span key={col} className="w-6 sm:w-9 md:w-10 text-center">
                {col}
              </span>
            ))}
          </div>
          <div className="flex">
            <div className="flex flex-col justify-around pr-1 sm:pr-1.5 text-[9px] sm:text-[10px] text-[#858585] tabular-nums">
              {Array.from({ length: N }).map((_, r) => (
                <span key={r} className="h-6 sm:h-9 md:h-10 flex items-center justify-end w-3 sm:w-3.5">
                  {r + 1}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-10 gap-0.5">
              {enemyView.map((row, r) =>
                row.map((cell, c) => {
                  const enemyOwner = viewPlayer === 1 ? 2 : 1;
                  const isBlast = blastCell === `${viewPlayer}:${r}-${c}`;
                  const wave = (r + c + tick) % 5 === 0 ? "≈" : "~";
                  const canFire =
                    canLocalAct && !cell.hit && !cell.miss && enemyOwner !== viewPlayer;
                  return (
                    <button
                      key={`${r}-${c}`}
                      type="button"
                      disabled={!canFire}
                      onClick={() => canFire && fireAt(r, c)}
                      className={`w-[min(32px,8.3vw)] h-[min(32px,8.3vw)] sm:w-9 sm:h-9 md:w-10 md:h-10 border text-xs md:text-sm font-bold flex items-center justify-center transition-colors ${
                        canFire ? "cursor-crosshair hover:bg-sky-500/25 active:scale-95" : "cursor-default"
                      } ${isBlast ? "scale-110" : ""}`}
                      style={{
                        borderColor: "#0f243a",
                        backgroundColor: cell.hit
                          ? "rgba(251,113,133,0.22)"
                          : cell.miss
                            ? "rgba(56,189,248,0.08)"
                            : "#040910",
                        color: cell.hit ? "#fb7185" : cell.miss ? "#707070" : "#0ea5e9",
                      }}
                    >
                      {isBlast ? "☼" : cell.hit ? "✕" : cell.miss ? "·" : wave}
                    </button>
                  );
                }),
              )}
            </div>
          </div>
        </div>

        {awaitingPass && !winner && (
          <button
            type="button"
            onClick={() => {
              sfx.click();
              setAwaitingPass(false);
              setTurn(turn === 1 ? 2 : 1);
              setCurtainOpen(false);
            }}
            className="mt-1 px-4 py-2 text-xs font-bold border border-[#38bdf8] bg-[#38bdf8]/15 text-[#38bdf8] cursor-pointer"
          >
            [ PASS TO PLAYER {turn === 1 ? 2 : 1} → ]
          </button>
        )}
      </div>

      {/* Own Fleet Status */}
      <div className="flex flex-col items-center gap-2">
        <span className="text-xs text-[#a3a3a3] font-bold text-center">
          ■ {remote ? (isSpectator ? `${p1Name} RADAR (SHIPS HIDDEN)` : `YOUR FLEET (P${localSeat})`) : isFriend ? `PLAYER ${viewPlayer} FLEET` : "YOUR FLEET"}
          {canAdjustOwn ? " (CLICK SHIP TO ROTATE)" : ""}
        </span>
        <div className="border border-[#1b2838] bg-[#050b12] p-1.5 sm:p-2">
          <div className="grid grid-cols-10 gap-0.5">
            {ownView.map((row, r) =>
              row.map((cell, c) => {
                const canRotate = canAdjustOwn && cell.shipId !== 0 && !awaitingPass;
                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    disabled={!canRotate}
                    onClick={() => {
                      if (!canRotate) return;
                      if (remote && remote.role === "guest") {
                        sfx.click();
                        sendIntent({ type: "ROTATE_OWN", shipId: cell.shipId });
                        return;
                      }
                      const rotated = tryRotateOrRelocateShip(ownView, cell.shipId);
                      if (rotated) {
                        sfx.click();
                        setOwnView(rotated);
                        if (remote?.role === "host") {
                          pushState((seat) =>
                            buildSnapshotForSeat(seat, rotated, p2Board, turn, p1Shots, p2Shots, winner, shotSummary, blastCell),
                          );
                        }
                      }
                    }}
                    className={`w-[min(28px,7.2vw)] h-[min(28px,7.2vw)] sm:w-7 sm:h-7 border border-[#0f243a] text-[10px] flex items-center justify-center ${
                      canRotate ? "cursor-pointer hover:bg-sky-500/20" : "cursor-default"
                    }`}
                    style={{
                      color: cell.hit
                        ? "#fb7185"
                        : cell.shipId !== 0
                          ? "#38bdf8"
                          : cell.miss
                            ? "#475569"
                            : "#0c2d48",
                    }}
                  >
                    {cell.hit ? "✕" : cell.shipId !== 0 ? "■" : cell.miss ? "·" : "~"}
                  </button>
                );
              }),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
