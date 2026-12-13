"use client";

import type { GameId, PartyScoreEntry, SeatNumber } from "@/lib/ai/types";

const ROOM_SESSION_KEY = "inkwell.roomSession.v1";
const HOST_MATCH_CHECKPOINT_KEY = "inkwell.hostMatchCheckpoint.v1";
const GUEST_SECRET_KEY = "inkwell.guestSecretCheckpoint.v1";
const SESSION_MAX_AGE_MS = 30 * 60 * 1000;

export interface PersistedRoomSession {
  roomCode: string;
  role: "host" | "guest";
  localSeat: SeatNumber;
  playerId: string;
  hostToken?: string;
  maxSeats: 2 | 3 | 4;
  transportMode: "relay" | "webrtc" | "loopback";
  activeGame: GameId | null;
  roundIndex: number;
  partyScores?: PartyScoreEntry[];
  updatedAt: number;
}

export interface HostMatchCheckpoint {
  roomCode: string;
  gameId: GameId;
  matchEpoch: string;
  seq: number;
  state: unknown;
  savedAt: number;
}

export interface GuestSecretCheckpoint {
  roomCode: string;
  gameId: GameId;
  round: number;
  secret: string;
  salt: string;
  displayLabel?: string;
  savedAt: number;
}

function safeSessionGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionSet(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode restriction
  }
}

function safeSessionRemove(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Ignore storage error
  }
}

export function readPersistedRoomSession(): PersistedRoomSession | null {
  const raw = safeSessionGet(ROOM_SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedRoomSession>;
    if (
      typeof parsed.roomCode !== "string" ||
      parsed.roomCode.length < 4 ||
      (parsed.role !== "host" && parsed.role !== "guest")
    ) {
      return null;
    }
    if (typeof parsed.updatedAt === "number" && Date.now() - parsed.updatedAt > SESSION_MAX_AGE_MS) {
      clearPersistedRoomSession();
      return null;
    }
    return {
      roomCode: parsed.roomCode,
      role: parsed.role,
      localSeat:
        parsed.localSeat === 1 || parsed.localSeat === 2 || parsed.localSeat === 3 || parsed.localSeat === 4
          ? parsed.localSeat
          : parsed.role === "host"
            ? 1
            : 2,
      playerId: typeof parsed.playerId === "string" ? parsed.playerId : "",
      hostToken: typeof parsed.hostToken === "string" ? parsed.hostToken : undefined,
      maxSeats: parsed.maxSeats === 2 || parsed.maxSeats === 3 || parsed.maxSeats === 4 ? parsed.maxSeats : 4,
      transportMode:
        parsed.transportMode === "loopback" || parsed.transportMode === "webrtc" ? parsed.transportMode : "relay",
      activeGame: typeof parsed.activeGame === "string" ? (parsed.activeGame as GameId) : null,
      roundIndex: typeof parsed.roundIndex === "number" ? parsed.roundIndex : 0,
      partyScores: Array.isArray(parsed.partyScores) ? parsed.partyScores : undefined,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function writePersistedRoomSession(session: PersistedRoomSession): void {
  safeSessionSet(ROOM_SESSION_KEY, JSON.stringify({ ...session, updatedAt: Date.now() }));
}

export function patchPersistedRoomSession(patch: Partial<PersistedRoomSession>): void {
  const cur = readPersistedRoomSession();
  if (!cur) return;
  writePersistedRoomSession({ ...cur, ...patch, updatedAt: Date.now() });
}

export function clearPersistedRoomSession(): void {
  safeSessionRemove(ROOM_SESSION_KEY);
  safeSessionRemove(HOST_MATCH_CHECKPOINT_KEY);
  safeSessionRemove(GUEST_SECRET_KEY);
}

export function saveHostMatchCheckpoint(cp: Omit<HostMatchCheckpoint, "savedAt">): void {
  safeSessionSet(HOST_MATCH_CHECKPOINT_KEY, JSON.stringify({ ...cp, savedAt: Date.now() }));
}

export function readHostMatchCheckpoint(roomCode: string, gameId: GameId): HostMatchCheckpoint | null {
  const raw = safeSessionGet(HOST_MATCH_CHECKPOINT_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<HostMatchCheckpoint>;
    if (
      parsed.roomCode !== roomCode ||
      parsed.gameId !== gameId ||
      typeof parsed.matchEpoch !== "string" ||
      typeof parsed.seq !== "number"
    ) {
      return null;
    }
    if (typeof parsed.savedAt === "number" && Date.now() - parsed.savedAt > SESSION_MAX_AGE_MS) {
      safeSessionRemove(HOST_MATCH_CHECKPOINT_KEY);
      return null;
    }
    return {
      roomCode: parsed.roomCode,
      gameId: parsed.gameId,
      matchEpoch: parsed.matchEpoch,
      seq: parsed.seq,
      state: parsed.state,
      savedAt: parsed.savedAt ?? Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearHostMatchCheckpoint(): void {
  safeSessionRemove(HOST_MATCH_CHECKPOINT_KEY);
}

export function saveGuestSecretCheckpoint(cp: Omit<GuestSecretCheckpoint, "savedAt">): void {
  safeSessionSet(GUEST_SECRET_KEY, JSON.stringify({ ...cp, savedAt: Date.now() }));
}

export function readGuestSecretCheckpoint(
  roomCode: string,
  gameId: GameId,
  round: number,
): GuestSecretCheckpoint | null {
  const raw = safeSessionGet(GUEST_SECRET_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<GuestSecretCheckpoint>;
    if (parsed.roomCode !== roomCode || parsed.gameId !== gameId || parsed.round !== round) {
      return null;
    }
    if (typeof parsed.secret !== "string" || typeof parsed.salt !== "string") return null;
    return {
      roomCode: parsed.roomCode,
      gameId: parsed.gameId,
      round: parsed.round,
      secret: parsed.secret,
      salt: parsed.salt,
      displayLabel: typeof parsed.displayLabel === "string" ? parsed.displayLabel : undefined,
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearGuestSecretCheckpoint(): void {
  safeSessionRemove(GUEST_SECRET_KEY);
}
