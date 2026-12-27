"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DataConnection, Peer } from "peerjs";
import {
  getMaxRemoteSeats,
  QUICK_REACTION_TAGS,
  type ChatMessage,
  type GameId,
  type PartyScoreEntry,
  type PartySeriesState,
  type QuickReactionEvent,
  type QuickReactionTag,
  type RemotePacket,
  type RemoteSeat,
  type RemoteSession,
  type RemoteStatus,
  type SeatNumber,
} from "@/lib/ai/types";
import { getPrefsSnapshot, getTabPlayerId } from "@/lib/games/stats";
import {
  clearPersistedRoomSession,
  patchPersistedRoomSession,
  readPersistedRoomSession,
  writePersistedRoomSession,
} from "@/lib/net/roomPersistence";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateRoomCode(prefix = ""): string {
  let code = prefix;
  for (let i = 0; i < 6; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

function sanitizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 14);
}

function generateHostToken(): string {
  if (typeof window !== "undefined" && typeof window.crypto?.randomUUID === "function") {
    return window.crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

const PEER_PREFIX = "inkwell-arcade-v2-";
const CUP_POOL_GAMES: readonly GameId[] = [
  "carrom",
  "five-dice",
  "ludo",
  "uno",
  "bluff",
  "bingo",
  "liars-dice",
  "metro-business",
];
const DEFAULT_RELAY_URL = process.env.NEXT_PUBLIC_RELAY_URL?.trim() || "";
const TURN_URLS = process.env.NEXT_PUBLIC_TURN_URLS?.trim() || "";
const TURN_USER = process.env.NEXT_PUBLIC_TURN_USERNAME?.trim() || "";
const TURN_CRED = process.env.NEXT_PUBLIC_TURN_CREDENTIAL?.trim() || "";

function buildIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
  ];
  if (TURN_URLS) {
    const urls = TURN_URLS.split(",")
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      servers.push({
        urls,
        ...(TURN_USER ? { username: TURN_USER } : {}),
        ...(TURN_CRED ? { credential: TURN_CRED } : {}),
      });
    }
  }
  return servers;
}

export type QuickMatchStatus = "idle" | "searching" | "matched" | "error";

export interface PeerRoomController {
  session: RemoteSession | null;
  status: RemoteStatus;
  roomCode: string;
  role: "host" | "guest" | null;
  localSeat: SeatNumber;
  seats: RemoteSeat[];
  maxSeats: 2 | 3 | 4;
  peerName: string;
  errorMsg: string | null;
  transportMode: "relay" | "webrtc" | "loopback" | null;
  quickMatchStatus: QuickMatchStatus;
  quickMatchGame: GameId | "ANY" | null;
  quickMatchError: string | null;
  pendingQuickLaunch: { roomCode: string; gameId: GameId } | null;
  clearPendingQuickLaunch: () => void;
  findQuickMatch: (gameId?: GameId | "ANY") => void;
  cancelQuickMatch: () => void;
  hostRoom: (opts?: {
    localLoopback?: boolean;
    fixedCode?: string;
    maxSeats?: 2 | 3 | 4;
    hostToken?: string;
  }) => Promise<string>;
  joinRoom: (rawCode: string) => Promise<void>;
  disconnect: () => void;
  kickSeat: (seat: SeatNumber) => void;
  endRoom: () => void;
  partyScores: PartyScoreEntry[];
  partySeries: PartySeriesState | null;
  startPartySeries: (bestOf?: 3 | 5) => void;
  advancePartySeries: () => GameId | null;
  endPartySeries: () => void;
  chatMessages: ChatMessage[];
  sendChat: (text: string, preset?: boolean) => void;
  lastReaction: QuickReactionEvent | null;
  sendReaction: (tag: QuickReactionTag) => void;
  canReconnect: boolean;
  reconnectRoomCode: string | null;
  reconnectRoom: () => Promise<void>;
  dismissReconnect: () => void;
  recordPartyResult: (matchKeyId: string, winnerSeat: SeatNumber | "DRAW", gameId: GameId) => void;
}

function derivePeerSummary(seats: RemoteSeat[], localSeat: SeatNumber, role: "host" | "guest" | null) {
  const peers = seats.filter((s) => s.seat !== localSeat && s.connected);
  if (peers.length === 0) {
    return {
      peerName: role === "host" ? "GUEST" : "HOST",
      peerId: "",
    };
  }
  if (peers.length === 1) {
    return {
      peerName: peers[0].name,
      peerId: peers[0].playerId,
    };
  }
  return {
    peerName: peers.map((p) => p.name).join(", "),
    peerId: peers[0].playerId,
  };
}

export function usePeerRoom(onPacketExternal?: (pkt: RemotePacket) => void): PeerRoomController {
  const [status, setStatus] = useState<RemoteStatus>("idle");
  const [roomCode, setRoomCode] = useState("");
  const [role, setRole] = useState<"host" | "guest" | null>(null);
  const [localSeat, setLocalSeat] = useState<SeatNumber>(1);
  const [seats, setSeats] = useState<RemoteSeat[]>([]);
  const [maxSeats, setMaxSeats] = useState<2 | 3 | 4>(4);
  const [peerName, setPeerName] = useState("");
  const [peerId, setPeerId] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [transportMode, setTransportMode] = useState<"relay" | "webrtc" | "loopback" | null>(null);
  const [partyScores, setPartyScores] = useState<PartyScoreEntry[]>([]);
  const [partySeries, setPartySeries] = useState<PartySeriesState | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [lastReaction, setLastReaction] = useState<QuickReactionEvent | null>(null);
  const [quickMatchStatus, setQuickMatchStatus] = useState<QuickMatchStatus>("idle");
  const [quickMatchGame, setQuickMatchGame] = useState<GameId | "ANY" | null>(null);
  const [quickMatchError, setQuickMatchError] = useState<string | null>(null);
  const [pendingQuickLaunch, setPendingQuickLaunch] = useState<{ roomCode: string; gameId: GameId } | null>(null);
  const queueWsRef = useRef<WebSocket | null>(null);
  const queuePingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const localReactionAtRef = useRef<number>(0);

  const peerRef = useRef<Peer | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const connsBySeatRef = useRef<Map<SeatNumber, DataConnection>>(new Map());
  const pendingConnsRef = useRef<Set<DataConnection>>(new Set());
  const wsRef = useRef<WebSocket | null>(null);
  const wsReconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dialTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const senderTokenRef = useRef<string>("");

  const statusRef = useRef<RemoteStatus>("idle");
  const roleRef = useRef<"host" | "guest" | null>(null);
  const localSeatRef = useRef<SeatNumber>(1);
  const maxSeatsRef = useRef<2 | 3 | 4>(4);
  const seatsRef = useRef<RemoteSeat[]>([]);
  const seatByPidRef = useRef<Map<string, SeatNumber>>(new Map());
  const bannedPidsRef = useRef<Set<string>>(new Set());
  const hostTokenRef = useRef<string>("");
  const roomCodeRef = useRef("");
  const chatRateRef = useRef<Map<SeatNumber, number>>(new Map());
  const localChatAtRef = useRef<number>(0);
  const partyScoresRef = useRef<PartyScoreEntry[]>([]);
  const partySeriesRef = useRef<PartySeriesState | null>(null);
  const recordedPartyKeysRef = useRef<Set<string>>(new Set());
  const manualCloseRef = useRef(false);
  const lastSeenRef = useRef<number>(0);
  const lastSeenBySeatRef = useRef<Map<SeatNumber, number>>(new Map());
  const packetListeners = useRef(new Set<(pkt: RemotePacket) => void>());
  const externalCbRef = useRef(onPacketExternal);

  useEffect(() => {
    externalCbRef.current = onPacketExternal;
  }, [onPacketExternal]);

  const showReaction = useCallback((ev: QuickReactionEvent) => {
    setLastReaction(ev);
    if (reactionTimerRef.current) clearTimeout(reactionTimerRef.current);
    reactionTimerRef.current = setTimeout(() => {
      setLastReaction(null);
      reactionTimerRef.current = null;
    }, 2800);
  }, []);

  const syncSeatsState = useCallback((nextSeats: RemoteSeat[]) => {
    seatsRef.current = nextSeats;
    setSeats(nextSeats);
    const summary = derivePeerSummary(nextSeats, localSeatRef.current, roleRef.current);
    setPeerName(summary.peerName);
    setPeerId(summary.peerId);
  }, []);

  const updateStatus = useCallback((next: RemoteStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const clearTimers = useCallback(() => {
    if (dialTimerRef.current) {
      clearTimeout(dialTimerRef.current);
      dialTimerRef.current = null;
    }
    if (wsReconnectTimerRef.current) {
      clearTimeout(wsReconnectTimerRef.current);
      wsReconnectTimerRef.current = null;
    }
  }, []);

  const cleanupTransport = useCallback(() => {
    manualCloseRef.current = true;
    clearTimers();
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // Ignore close errors
      }
      wsRef.current = null;
    }
    if (connRef.current) {
      try {
        connRef.current.close();
      } catch {
        // Ignore close errors
      }
      connRef.current = null;
    }
    connsBySeatRef.current.forEach((c) => {
      try {
        c.close();
      } catch {
        // Ignore
      }
    });
    connsBySeatRef.current.clear();
    pendingConnsRef.current.forEach((c) => {
      try {
        c.close();
      } catch {
        // Ignore
      }
    });
    pendingConnsRef.current.clear();

    if (peerRef.current) {
      try {
        peerRef.current.destroy();
      } catch {
        // Ignore destroy errors
      }
      peerRef.current = null;
    }
    if (channelRef.current) {
      try {
        channelRef.current.close();
      } catch {
        // Ignore channel errors
      }
      channelRef.current = null;
    }
    seatByPidRef.current.clear();
    lastSeenBySeatRef.current.clear();
  }, [clearTimers]);

  const appendChatMessage = useCallback(
    (msg: Omit<ChatMessage, "id">) => {
      const id = `${msg.ts}-${msg.fromSeat}-${msg.text.slice(0, 12)}`;
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === id)) return prev;
        const next = [...prev, { ...msg, id }];
        return next.length > 24 ? next.slice(next.length - 24) : next;
      });
    },
    [],
  );

  const syncPartyScoresState = useCallback((next: PartyScoreEntry[]) => {
    partyScoresRef.current = next;
    setPartyScores(next);
    if (roleRef.current === "host" && roomCodeRef.current) {
      patchPersistedRoomSession({ partyScores: next });
    }
  }, []);

  const syncPartySeriesState = useCallback((next: PartySeriesState | null) => {
    partySeriesRef.current = next;
    setPartySeries(next);
  }, []);

  const removeHostSeatAndBroadcast = useCallback(
    (seatNum: SeatNumber) => {
      const next = seatsRef.current.filter((s) => s.seat !== seatNum);
      syncSeatsState(next);
      const anyGuestConnected = next.some((s) => s.seat >= 2 && s.connected);
      if (!anyGuestConnected && roleRef.current === "host" && statusRef.current === "connected") {
        updateStatus("hosting");
      }
      const pkt: RemotePacket = {
        kind: "SEATS_UPDATE",
        seats: next,
        maxSeats: maxSeatsRef.current,
      };
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify(pkt));
        } catch {
          // Ignore send drop
        }
      } else {
        connsBySeatRef.current.forEach((c) => {
          if (c.open) {
            try {
              c.send(pkt);
            } catch {
              // Ignore
            }
          }
        });
        if (channelRef.current) {
          try {
            channelRef.current.postMessage({
              from: senderTokenRef.current,
              fromSeat: 1,
              pkt,
            });
          } catch {
            // Ignore
          }
        }
      }
    },
    [syncSeatsState, updateStatus],
  );

  const sendPacketToSeat = useCallback((seat: SeatNumber, pkt: RemotePacket) => {
    const targeted = { ...pkt, toSeat: seat } as RemotePacket;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify(targeted));
      } catch {
        // Ignore transient WS send error
      }
      return;
    }
    if (roleRef.current === "host") {
      const targetConn = connsBySeatRef.current.get(seat);
      if (targetConn && targetConn.open) {
        try {
          targetConn.send(targeted);
        } catch {
          // Ignore send drop
        }
        return;
      }
    } else if (connRef.current && connRef.current.open) {
      try {
        connRef.current.send(targeted);
      } catch {
        // Ignore send drop
      }
      return;
    }
    if (channelRef.current) {
      try {
        channelRef.current.postMessage({
          from: senderTokenRef.current,
          fromSeat: localSeatRef.current,
          toSeat: seat,
          pkt: targeted,
        });
      } catch {
        // Ignore loopback errors
      }
    }
  }, []);

  const sendPacket = useCallback((pkt: RemotePacket) => {
    if ("toSeat" in pkt && pkt.toSeat) {
      sendPacketToSeat(pkt.toSeat, pkt);
      return;
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify(pkt));
      } catch {
        // Ignore transient WS send error
      }
      return;
    }
    if (roleRef.current === "host" && connsBySeatRef.current.size > 0) {
      connsBySeatRef.current.forEach((c) => {
        if (c.open) {
          try {
            c.send(pkt);
          } catch {
            // Ignore send drop
          }
        }
      });
      return;
    }
    if (connRef.current && connRef.current.open) {
      try {
        connRef.current.send(pkt);
      } catch {
        // Ignore send drop
      }
      return;
    }
    if (channelRef.current) {
      try {
        channelRef.current.postMessage({
          from: senderTokenRef.current,
          fromSeat: localSeatRef.current,
          pkt,
        });
      } catch {
        // Ignore loopback errors
      }
    }
  }, [sendPacketToSeat]);

  const assignOrReclaimGuestSeat = useCallback(
    (playerId: string): SeatNumber | null => {
      const existingSeat = seatByPidRef.current.get(playerId);
      if (existingSeat && existingSeat >= 2 && existingSeat <= maxSeatsRef.current) {
        const current = seatsRef.current.find((s) => s.seat === existingSeat);
        if (!current || !current.connected || current.playerId === playerId) {
          return existingSeat;
        }
      }
      for (const candidate of [2, 3, 4] as const) {
        if (candidate > maxSeatsRef.current) break;
        const current = seatsRef.current.find((s) => s.seat === candidate);
        if (!current || !current.connected || current.playerId === playerId) {
          seatByPidRef.current.set(playerId, candidate);
          return candidate;
        }
      }
      return null;
    },
    [],
  );

  const upsertHostRosterAndBroadcast = useCallback(
    (seatNum: SeatNumber, playerId: string, name: string, connected: boolean) => {
      const prev = seatsRef.current;
      const filtered = prev.filter(
        (s) => s.seat !== seatNum && !(playerId && s.playerId === playerId && s.seat >= 2),
      );
      const entry: RemoteSeat = {
        seat: seatNum,
        role: seatNum === 1 ? "host" : "guest",
        playerId,
        name: name.slice(0, 18) || `PLAYER ${seatNum}`,
        connected,
      };
      const next = [...filtered, entry].sort((a, b) => a.seat - b.seat);
      syncSeatsState(next);
      sendPacket({
        kind: "SEATS_UPDATE",
        seats: next,
        maxSeats: maxSeatsRef.current,
      });
      if (seatNum !== 1 && connected) {
        lastSeenBySeatRef.current.set(seatNum, Date.now());
      }
    },
    [sendPacket, syncSeatsState],
  );

  const handleIncomingPacket = useCallback(
    (raw: unknown, sourceConn?: DataConnection) => {
      if (!raw || typeof raw !== "object" || !("kind" in raw)) return;
      lastSeenRef.current = Date.now();
      const rawObj = raw as Record<string, unknown>;
      const rawKind = rawObj.kind;

      if (rawKind === "__RELAY_PEER_READY") {
        const readySeat = rawObj.seat;
        if (readySeat === 1 || readySeat === 2 || readySeat === 3 || readySeat === 4) {
          localSeatRef.current = readySeat;
          setLocalSeat(readySeat);
          if (roomCodeRef.current) {
            patchPersistedRoomSession({ localSeat: readySeat });
          }
        }
        return;
      }

      if (rawKind === "__RELAY_HOST_ARRIVED") {
        if (roleRef.current === "guest") {
          setErrorMsg((prev) => (prev === "Host is reconnecting..." ? null : prev));
          const prefs = getPrefsSnapshot();
          sendPacket({
            kind: "HELLO",
            name: prefs.playerName,
            playerId: getTabPlayerId(),
            seat: localSeatRef.current,
          });
        }
        return;
      }

      if (rawKind === "__ROOM_FULL") {
        const targetPid = (raw as { targetPlayerId?: string }).targetPlayerId;
        if (targetPid && targetPid !== getTabPlayerId()) return;
        cleanupTransport();
        clearPersistedRoomSession();
        setErrorMsg("Room is full (max players reached).");
        updateStatus("error");
        return;
      }

      const pkt = raw as RemotePacket;
      if (pkt.kind === "HELLO") {
        if (roleRef.current === "host") {
          if (bannedPidsRef.current.has(pkt.playerId)) {
            if (sourceConn && sourceConn.open) {
              try {
                sourceConn.send({ kind: "KICK_SEAT", seat: 2, reason: "KICKED", fromSeat: 1 });
                setTimeout(() => sourceConn.close(), 40);
              } catch {
                // Ignore
              }
            } else {
              sendPacket({
                kind: "KICK_SEAT",
                seat: 2,
                targetPlayerId: pkt.playerId,
                reason: "KICKED",
                fromSeat: 1,
              });
            }
            return;
          }

          const isRelayAuthoritative = Boolean(wsRef.current && wsRef.current.readyState === WebSocket.OPEN);
          const assigned: SeatNumber | null =
            isRelayAuthoritative && pkt.fromSeat && pkt.fromSeat >= 2 && pkt.fromSeat <= maxSeatsRef.current
              ? pkt.fromSeat
              : assignOrReclaimGuestSeat(pkt.playerId);
          if (!assigned) {
            if (sourceConn && sourceConn.open) {
              try {
                sourceConn.send({ kind: "__ROOM_FULL" });
                setTimeout(() => sourceConn.close(), 50);
              } catch {
                // Ignore
              }
            } else if (channelRef.current) {
              sendPacket({
                kind: "__ROOM_FULL",
                targetPlayerId: pkt.playerId,
              } as unknown as RemotePacket);
            }
            return;
          }
          seatByPidRef.current.set(pkt.playerId, assigned);
          if (sourceConn) {
            pendingConnsRef.current.delete(sourceConn);
            const oldConn = connsBySeatRef.current.get(assigned);
            if (oldConn && oldConn !== sourceConn) {
              try {
                oldConn.close();
              } catch {
                // Ignore
              }
            }
            connsBySeatRef.current.set(assigned, sourceConn);
          }
          clearTimers();
          if (statusRef.current !== "connected") {
            updateStatus("connected");
            setErrorMsg(null);
          }
          upsertHostRosterAndBroadcast(assigned, pkt.playerId, pkt.name, true);
          if (partyScoresRef.current.length > 0) {
            sendPacketToSeat(assigned, {
              kind: "PARTY_SCORES",
              scores: partyScoresRef.current,
              fromSeat: 1,
            });
          }
          if (partySeriesRef.current) {
            sendPacketToSeat(assigned, {
              kind: "SERIES_STATE",
              series: partySeriesRef.current,
              fromSeat: 1,
            });
          }
          const enriched: RemotePacket = { ...pkt, fromSeat: assigned, seat: assigned };
          packetListeners.current.forEach((cb) => cb(enriched));
          externalCbRef.current?.(enriched);
        } else {
          setPeerName(pkt.name);
          setPeerId(pkt.playerId);
          if (statusRef.current !== "connected") {
            clearTimers();
            updateStatus("connected");
            setErrorMsg(null);
          }
        }
        return;
      }

      if (pkt.kind === "SEATS_UPDATE") {
        if (roleRef.current === "guest") {
          const myPid = getTabPlayerId();
          const mine = pkt.seats.find((s) => s.playerId === myPid && s.seat >= 2);
          if (mine) {
            localSeatRef.current = mine.seat;
            setLocalSeat(mine.seat);
          }
          maxSeatsRef.current = pkt.maxSeats;
          setMaxSeats(pkt.maxSeats);
          syncSeatsState(pkt.seats);
          if (!mine) {
            return;
          }
          clearTimers();
          if (statusRef.current !== "connected") {
            updateStatus("connected");
          }
          setErrorMsg(null);
          // Self-heal if our live socket ever sees itself falsely marked offline by a race
          if (!mine.connected) {
            const curPrefs = getPrefsSnapshot();
            sendPacket({
              kind: "HELLO",
              name: curPrefs.playerName,
              playerId: myPid,
              fromSeat: mine.seat,
            });
          }
          if (roomCodeRef.current) {
            writePersistedRoomSession({
              roomCode: roomCodeRef.current,
              role: "guest",
              localSeat: localSeatRef.current,
              playerId: myPid,
              maxSeats: pkt.maxSeats,
              transportMode: roomCodeRef.current.startsWith("LOCAL-")
                ? "loopback"
                : DEFAULT_RELAY_URL
                  ? "relay"
                  : "webrtc",
              activeGame: readPersistedRoomSession()?.activeGame ?? null,
              roundIndex: readPersistedRoomSession()?.roundIndex ?? 0,
              updatedAt: Date.now(),
            });
          }
        }
        return;
      }

      if (pkt.kind === "SEAT_OFFLINE") {
        if (roleRef.current === "guest" && pkt.seat === 1) {
          const next = seatsRef.current.map((s) => (s.seat === 1 ? { ...s, connected: false } : s));
          syncSeatsState(next);
          setErrorMsg("Host is reconnecting...");
        }
        return;
      }

      if (pkt.kind === "KICK_SEAT") {
        if (pkt.targetPlayerId && pkt.targetPlayerId !== getTabPlayerId()) {
          return;
        }
        if (roleRef.current === "guest") {
          clearTimers();
          cleanupTransport();
          clearPersistedRoomSession();
          setErrorMsg("You were kicked from the room by the host.");
          updateStatus("error");
        }
        return;
      }

      if (pkt.kind === "END_ROOM") {
        if (roleRef.current === "guest") {
          cleanupTransport();
          clearPersistedRoomSession();
          setErrorMsg("Host ended the room.");
          updateStatus("disconnected");
        }
        return;
      }

      if (pkt.kind === "PARTY_SCORES") {
        if (roleRef.current === "guest" && Array.isArray(pkt.scores)) {
          syncPartyScoresState(pkt.scores);
        }
        return;
      }

      if (pkt.kind === "SERIES_STATE") {
        if (roleRef.current === "guest") {
          syncPartySeriesState(pkt.series ?? null);
        }
        return;
      }

      if (pkt.kind === "REACTION") {
        if (!(QUICK_REACTION_TAGS as readonly string[]).includes(pkt.tag)) return;
        const senderSeat = pkt.fromSeat ?? 1;
        const now = Date.now();
        if (roleRef.current === "host" && senderSeat >= 2) {
          const lastAt = chatRateRef.current.get(senderSeat) ?? 0;
          if (now - lastAt < 500) return;
          chatRateRef.current.set(senderSeat, now);
          const seatEntry = seatsRef.current.find((s) => s.seat === senderSeat);
          const fromName = seatEntry?.name || `P${senderSeat}`;
          const verified: RemotePacket = {
            kind: "REACTION",
            tag: pkt.tag,
            fromSeat: senderSeat,
            fromName,
            ts: now,
          };
          seatsRef.current.forEach((s) => {
            if (s.seat >= 2 && s.seat !== senderSeat && s.connected) {
              sendPacketToSeat(s.seat, verified);
            }
          });
          showReaction({ id: `${now}-${senderSeat}`, tag: pkt.tag, fromSeat: senderSeat, fromName, ts: now });
          return;
        }
        const fromName =
          pkt.fromName ||
          seatsRef.current.find((s) => s.seat === senderSeat)?.name ||
          (senderSeat === 1 ? "HOST" : `P${senderSeat}`);
        showReaction({ id: `${now}-${senderSeat}`, tag: pkt.tag, fromSeat: senderSeat, fromName, ts: now });
        return;
      }

      if (pkt.kind === "CHAT") {
        const cleanText = String(pkt.text || "")
          .replace(/[^\x20-\x7E]/g, "")
          .trim()
          .slice(0, 64);
        if (!cleanText) return;
        const senderSeat = pkt.fromSeat ?? 1;
        if (roleRef.current === "host" && senderSeat >= 2) {
          const now = Date.now();
          const lastAt = chatRateRef.current.get(senderSeat) ?? 0;
          if (now - lastAt < 600) return;
          chatRateRef.current.set(senderSeat, now);
          const seatEntry = seatsRef.current.find((s) => s.seat === senderSeat);
          const verifiedChat: RemotePacket = {
            kind: "CHAT",
            text: cleanText,
            preset: Boolean(pkt.preset),
            fromSeat: senderSeat,
            fromName: seatEntry?.name || `P${senderSeat}`,
            ts: now,
          };
          seatsRef.current.forEach((s) => {
            if (s.seat >= 2 && s.seat !== senderSeat && s.connected) {
              sendPacketToSeat(s.seat, verifiedChat);
            }
          });
          appendChatMessage({
            text: cleanText,
            preset: Boolean(pkt.preset),
            fromSeat: senderSeat,
            fromName: seatEntry?.name || `P${senderSeat}`,
            ts: now,
          });
          packetListeners.current.forEach((cb) => cb(verifiedChat));
          externalCbRef.current?.(verifiedChat);
          return;
        }
        const fromName =
          pkt.fromName ||
          seatsRef.current.find((s) => s.seat === senderSeat)?.name ||
          (senderSeat === 1 ? "HOST" : `P${senderSeat}`);
        const incomingChat: RemotePacket = {
          ...pkt,
          text: cleanText,
          fromSeat: senderSeat,
          fromName,
        };
        appendChatMessage({
          text: cleanText,
          preset: Boolean(pkt.preset),
          fromSeat: senderSeat,
          fromName,
          ts: pkt.ts || Date.now(),
        });
        packetListeners.current.forEach((cb) => cb(incomingChat));
        externalCbRef.current?.(incomingChat);
        return;
      }

      if (pkt.kind === "PING") {
        const senderSeat = pkt.fromSeat;
        if (senderSeat && senderSeat !== localSeatRef.current) {
          lastSeenBySeatRef.current.set(senderSeat, Date.now());
          sendPacketToSeat(senderSeat, { kind: "PONG", ts: pkt.ts });
        } else {
          sendPacket({ kind: "PONG", ts: pkt.ts });
        }
        return;
      }

      if (pkt.kind === "PONG") {
        if (pkt.fromSeat) {
          lastSeenBySeatRef.current.set(pkt.fromSeat, Date.now());
        }
        return;
      }

      if (pkt.kind === "LEAVE") {
        const leftSeat = pkt.seat;
        if (roleRef.current === "host" && leftSeat && leftSeat >= 2) {
          connsBySeatRef.current.delete(leftSeat);
          lastSeenBySeatRef.current.delete(leftSeat);
          const existing = seatsRef.current.find((s) => s.seat === leftSeat);
          if (pkt.reason === "voluntary") {
            if (existing) seatByPidRef.current.delete(existing.playerId);
            removeHostSeatAndBroadcast(leftSeat);
          } else if (existing) {
            upsertHostRosterAndBroadcast(leftSeat, existing.playerId, existing.name, false);
          }
          const enrichedLeave: RemotePacket = {
            kind: "LEAVE",
            seat: leftSeat,
            playerId: existing?.playerId,
            reason: pkt.reason ?? "disconnect",
          };
          packetListeners.current.forEach((cb) => cb(enrichedLeave));
          externalCbRef.current?.(enrichedLeave);
          return;
        }
        // Host voluntarily left or closed room
        cleanupTransport();
        clearPersistedRoomSession();
        updateStatus("disconnected");
        setErrorMsg("Host closed the room.");
      }

      packetListeners.current.forEach((cb) => cb(pkt));
      externalCbRef.current?.(pkt);
    },
    [
      appendChatMessage,
      assignOrReclaimGuestSeat,
      cleanupTransport,
      clearTimers,
      removeHostSeatAndBroadcast,
      sendPacket,
      sendPacketToSeat,
      showReaction,
      syncPartyScoresState,
      syncPartySeriesState,
      syncSeatsState,
      updateStatus,
      upsertHostRosterAndBroadcast,
    ],
  );

  // Heartbeat keep-alive + per-seat timeout checks
  useEffect(() => {
    if (status !== "connected") return;
    lastSeenRef.current = Date.now();
    const onVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        // Mobile/desktop tab resume: immediately probe relay and grant a fresh grace window
        lastSeenRef.current = Math.max(lastSeenRef.current, Date.now() - 10000);
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          try {
            wsRef.current.send("__PING");
          } catch {
            // Ignore
          }
        }
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }

    const id = setInterval(() => {
      const now = Date.now();
      if (transportMode === "relay" || wsRef.current) {
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send("__PING");
          } catch {
            // Ignore
          }
          const isHidden = typeof document !== "undefined" && document.hidden;
          if (!isHidden && now - lastSeenRef.current > 24000) {
            // Close the zombie socket so onclose triggers auto-reconnect & alerts Host cleanly
            try {
              ws.close(4008, "PING_TIMEOUT");
            } catch {
              updateStatus("disconnected");
              setErrorMsg("Connection timed out — relay unreachable.");
            }
          }
        }
        return;
      }

      if (roleRef.current === "host") {
        const connectedGuests = seatsRef.current.filter((s) => s.seat !== 1 && s.connected);
        connectedGuests.forEach((g) => {
          sendPacketToSeat(g.seat, { kind: "PING", ts: now, fromSeat: 1 });
          const seen = lastSeenBySeatRef.current.get(g.seat) ?? now;
          if (now - seen > 18000) {
            lastSeenBySeatRef.current.delete(g.seat);
            const conn = connsBySeatRef.current.get(g.seat);
            if (conn) {
              try {
                conn.close();
              } catch {
                // Ignore
              }
              connsBySeatRef.current.delete(g.seat);
            }
            upsertHostRosterAndBroadcast(g.seat, g.playerId, g.name, false);
            const leavePkt: RemotePacket = { kind: "LEAVE", seat: g.seat, playerId: g.playerId };
            packetListeners.current.forEach((cb) => cb(leavePkt));
            externalCbRef.current?.(leavePkt);
          }
        });
      } else {
        sendPacketToSeat(1, { kind: "PING", ts: now, fromSeat: localSeatRef.current });
        if (now - lastSeenRef.current > 18000) {
          updateStatus("disconnected");
          setErrorMsg("Connection timed out — host unreachable.");
        }
      }
    }, 3500);
    return () => {
      clearInterval(id);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [status, transportMode, sendPacketToSeat, updateStatus, upsertHostRosterAndBroadcast]);

  const disconnect = useCallback(() => {
    clearPersistedRoomSession();
    const wsOpen = Boolean(wsRef.current && wsRef.current.readyState === WebSocket.OPEN);
    if (wsOpen && wsRef.current) {
      manualCloseRef.current = true;
      try {
        wsRef.current.close(1000, "VOLUNTARY_LEAVE");
      } catch {
        // Ignore
      }
      wsRef.current = null;
    } else if (statusRef.current === "connected" || statusRef.current === "hosting") {
      sendPacket({
        kind: "LEAVE",
        seat: localSeatRef.current,
        playerId: getTabPlayerId(),
        reason: "voluntary",
      });
    }
    cleanupTransport();
    hostTokenRef.current = "";
    bannedPidsRef.current.clear();
    roleRef.current = null;
    localSeatRef.current = 1;
    roomCodeRef.current = "";
    setRole(null);
    setLocalSeat(1);
    setRoomCode("");
    setPeerName("");
    setPeerId("");
    setSeats([]);
    syncPartyScoresState([]);
    recordedPartyKeysRef.current.clear();
    setChatMessages([]);
    setErrorMsg(null);
    setTransportMode(null);
    updateStatus("idle");
  }, [cleanupTransport, sendPacket, syncPartyScoresState, updateStatus]);

  const kickSeat = useCallback(
    (targetSeat: SeatNumber) => {
      if (roleRef.current !== "host" || targetSeat < 2 || targetSeat > 4) return;
      const existing = seatsRef.current.find((s) => s.seat === targetSeat);
      if (!existing) return;
      bannedPidsRef.current.add(existing.playerId);
      seatByPidRef.current.delete(existing.playerId);
      lastSeenBySeatRef.current.delete(targetSeat);

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ kind: "KICK_SEAT", seat: targetSeat, fromSeat: 1 }));
        } catch {
          // Ignore send drop
        }
      } else {
        sendPacketToSeat(targetSeat, {
          kind: "KICK_SEAT",
          seat: targetSeat,
          toSeat: targetSeat,
          targetPlayerId: existing.playerId,
          reason: "KICKED",
          fromSeat: 1,
        });
        const peerConn = connsBySeatRef.current.get(targetSeat);
        if (peerConn) {
          connsBySeatRef.current.delete(targetSeat);
          setTimeout(() => {
            try {
              peerConn.close();
            } catch {
              // Ignore
            }
          }, 40);
        }
      }
      removeHostSeatAndBroadcast(targetSeat);
    },
    [removeHostSeatAndBroadcast, sendPacketToSeat],
  );

  const endRoom = useCallback(() => {
    if (roleRef.current !== "host") {
      disconnect();
      return;
    }
    clearPersistedRoomSession();
    const finishEnd = () => {
      cleanupTransport();
      hostTokenRef.current = "";
      bannedPidsRef.current.clear();
      roleRef.current = null;
      localSeatRef.current = 1;
      roomCodeRef.current = "";
      setRole(null);
      setLocalSeat(1);
      setRoomCode("");
      setPeerName("");
      setPeerId("");
      setSeats([]);
      syncPartyScoresState([]);
      recordedPartyKeysRef.current.clear();
      setChatMessages([]);
      setErrorMsg(null);
      setTransportMode(null);
      updateStatus("idle");
    };

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      manualCloseRef.current = true;
      try {
        wsRef.current.send(JSON.stringify({ kind: "END_ROOM", fromSeat: 1 }));
      } catch {
        // Ignore
      }
      setTimeout(finishEnd, 40);
      return;
    }

    sendPacket({ kind: "END_ROOM", fromSeat: 1 });
    setTimeout(finishEnd, 40);
  }, [cleanupTransport, disconnect, sendPacket, syncPartyScoresState, updateStatus]);

  useEffect(() => {
    return () => cleanupTransport();
  }, [cleanupTransport]);

  const startLocalBroadcastChannel = useCallback(
    (code: string, seatRole: "host" | "guest") => {
      setTransportMode("loopback");
      const token = Math.random().toString(36).slice(2);
      senderTokenRef.current = token;
      const ch = new BroadcastChannel(`inkwell-room-${code}`);
      channelRef.current = ch;

      ch.onmessage = (ev) => {
        const payload = ev.data as {
          from?: string;
          fromSeat?: SeatNumber;
          toSeat?: SeatNumber;
          pkt?: RemotePacket;
        } | null;
        if (!payload || payload.from === token || !payload.pkt) return;
        if (payload.toSeat !== undefined && payload.toSeat !== localSeatRef.current) return;
        const pkt = payload.pkt;
        if (roleRef.current === "host") {
          if (pkt.kind === "HELLO") {
            const { fromSeat: _ignored, ...cleanHello } = pkt;
            void _ignored;
            handleIncomingPacket(cleanHello);
            return;
          }
          const senderPid = "playerId" in pkt && typeof pkt.playerId === "string" ? pkt.playerId : undefined;
          const mappedSeat =
            (senderPid ? seatByPidRef.current.get(senderPid) : undefined) ??
            (payload.fromSeat && payload.fromSeat >= 2 && payload.fromSeat <= maxSeatsRef.current
              ? payload.fromSeat
              : undefined);
          handleIncomingPacket(mappedSeat ? { ...pkt, fromSeat: mappedSeat } : pkt);
          return;
        }
        if (payload.fromSeat === 1) {
          const preservedSeat = "fromSeat" in pkt && pkt.fromSeat !== undefined ? pkt.fromSeat : 1;
          handleIncomingPacket({ ...pkt, fromSeat: preservedSeat });
        }
      };

      const prefs = getPrefsSnapshot();
      const myPid = getTabPlayerId();
      if (seatRole === "guest") {
        dialTimerRef.current = setTimeout(() => {
          if (statusRef.current === "joining") {
            cleanupTransport();
            clearPersistedRoomSession();
            setErrorMsg(`No local loopback host found for "${code}".`);
            updateStatus("error");
          }
        }, 5000);
        ch.postMessage({
          from: token,
          pkt: {
            kind: "HELLO",
            name: prefs.playerName,
            playerId: myPid,
          } satisfies RemotePacket,
        });
      }
    },
    [cleanupTransport, handleIncomingPacket, updateStatus],
  );

  const connectWebSocketRelay = useCallback(
    (code: string, seatRole: "host" | "guest", initialAttempt = 0) => {
      const base = DEFAULT_RELAY_URL.replace(/\/$/, "");
      const wsBase = base.startsWith("https://")
        ? base.replace(/^https:\/\//, "wss://")
        : base.startsWith("http://")
          ? base.replace(/^http:\/\//, "ws://")
          : base;

      setTransportMode("relay");

      const openSocket = (attempt: number) => {
        const prefs = getPrefsSnapshot();
        const myPid = getTabPlayerId();
        const qs = new URLSearchParams({
          role: seatRole,
          playerId: myPid,
          name: prefs.playerName,
          maxSeats: String(maxSeatsRef.current),
          ...(seatRole === "host" && hostTokenRef.current ? { hostToken: hostTokenRef.current } : {}),
        });
        const ws = new WebSocket(`${wsBase}/room/${code}?${qs.toString()}`);
        wsRef.current = ws;

        if (seatRole === "guest" && attempt === 0) {
          dialTimerRef.current = setTimeout(() => {
            if (statusRef.current === "joining") {
              cleanupTransport();
              clearPersistedRoomSession();
              setErrorMsg(`Timed out reaching room "${code}". Verify code or host status.`);
              updateStatus("error");
            }
          }, 15000);
        }

        let socketOpened = false;
        ws.onopen = () => {
          socketOpened = true;
          lastSeenRef.current = Date.now();
          const curPrefs = getPrefsSnapshot();
          ws.send(
            JSON.stringify({
              kind: "HELLO",
              name: curPrefs.playerName,
              playerId: getTabPlayerId(),
            }),
          );
        };

        ws.onmessage = (ev) => {
          if (ev.data === "__PONG") {
            lastSeenRef.current = Date.now();
            return;
          }
          try {
            handleIncomingPacket(JSON.parse(String(ev.data)));
          } catch {
            // Ignore malformed relay frames
          }
        };

        ws.onerror = () => {
          // Specific close codes (4002/4003/4004/4005/4006) are reported cleanly in onclose.
        };

        ws.onclose = (ev) => {
          if (wsRef.current !== ws || manualCloseRef.current) return;
          if (ev.code === 4001) return;
          if (ev.code === 4002) {
            clearTimers();
            cleanupTransport();
            clearPersistedRoomSession();
            setErrorMsg("Room is full (max players reached).");
            updateStatus("error");
            return;
          }
          if (ev.code === 4003) {
            clearTimers();
            cleanupTransport();
            clearPersistedRoomSession();
            setErrorMsg("You were kicked from the room by the host.");
            updateStatus("error");
            return;
          }
          if (ev.code === 4004) {
            clearTimers();
            cleanupTransport();
            clearPersistedRoomSession();
            setErrorMsg(`Room "${code}" does not exist or has ended.`);
            updateStatus("error");
            return;
          }
          if (ev.code === 4005) {
            clearTimers();
            cleanupTransport();
            clearPersistedRoomSession();
            setErrorMsg("Host ended the room.");
            updateStatus("disconnected");
            return;
          }
          if (ev.code === 4006) {
            clearTimers();
            cleanupTransport();
            clearPersistedRoomSession();
            setErrorMsg("Host session expired or room is already hosted elsewhere.");
            updateStatus("error");
            return;
          }
          const nextAttempt = socketOpened ? 0 : attempt + 1;
          if (nextAttempt < 4 && (statusRef.current === "connected" || statusRef.current === "hosting")) {
            const delayMs = 700 * Math.pow(2, nextAttempt);
            wsReconnectTimerRef.current = setTimeout(() => {
              if (!manualCloseRef.current && roomCodeRef.current === code) {
                openSocket(nextAttempt);
              }
            }, delayMs);
            return;
          }
          clearTimers();
          if (statusRef.current === "joining") {
            cleanupTransport();
            setErrorMsg("Global relay unreachable. Check network connection or use LOCAL LOOPBACK.");
            updateStatus("error");
          } else if (statusRef.current === "connected" || statusRef.current === "hosting") {
            updateStatus("disconnected");
            setErrorMsg("Relay connection closed.");
          }
        };
      };

      openSocket(initialAttempt);
    },
    [cleanupTransport, clearTimers, handleIncomingPacket, updateStatus],
  );

  const wirePeerConnection = useCallback(
    (conn: DataConnection, isHostIncoming: boolean) => {
      if (isHostIncoming) {
        pendingConnsRef.current.add(conn);
      } else {
        connRef.current = conn;
      }

      conn.on("open", () => {
        if (!isHostIncoming) {
          clearTimers();
          lastSeenRef.current = Date.now();
          const prefs = getPrefsSnapshot();
          conn.send({
            kind: "HELLO",
            name: prefs.playerName,
            playerId: getTabPlayerId(),
          } satisfies RemotePacket);
        }
      });

      conn.on("data", (raw) => {
        let senderSeat: SeatNumber | undefined;
        if (isHostIncoming) {
          connsBySeatRef.current.forEach((c, seatNum) => {
            if (c === conn) senderSeat = seatNum;
          });
        }
        if (senderSeat && raw && typeof raw === "object" && !Array.isArray(raw)) {
          handleIncomingPacket({ ...(raw as Record<string, unknown>), fromSeat: senderSeat }, conn);
        } else {
          handleIncomingPacket(raw, isHostIncoming ? conn : undefined);
        }
      });

      conn.on("close", () => {
        if (isHostIncoming) {
          pendingConnsRef.current.delete(conn);
          let closedSeat: SeatNumber | null = null;
          connsBySeatRef.current.forEach((c, seatNum) => {
            if (c === conn) closedSeat = seatNum;
          });
          if (closedSeat) {
            connsBySeatRef.current.delete(closedSeat);
            lastSeenBySeatRef.current.delete(closedSeat);
            const existing = seatsRef.current.find((s) => s.seat === closedSeat);
            if (existing) {
              upsertHostRosterAndBroadcast(closedSeat, existing.playerId, existing.name, false);
              const leavePkt: RemotePacket = {
                kind: "LEAVE",
                seat: closedSeat,
                playerId: existing.playerId,
              };
              packetListeners.current.forEach((cb) => cb(leavePkt));
              externalCbRef.current?.(leavePkt);
            }
          }
          return;
        }
        if (statusRef.current === "connected") {
          updateStatus("disconnected");
          setErrorMsg("Peer connection closed.");
        }
      });

      conn.on("error", () => {
        if (!isHostIncoming) {
          clearTimers();
          cleanupTransport();
          setErrorMsg("P2P data channel interrupted (strict NAT/firewall).");
          updateStatus("error");
        }
      });

      const pc = conn.peerConnection;
      if (pc && typeof pc.addEventListener === "function") {
        pc.addEventListener("iceconnectionstatechange", () => {
          if (pc.iceConnectionState === "failed" && !isHostIncoming) {
            clearTimers();
            cleanupTransport();
            setErrorMsg("Direct WebRTC blocked by strict firewall/mobile NAT. Configure Relay or TURN.");
            updateStatus("error");
          }
        });
      }
    },
    [cleanupTransport, clearTimers, handleIncomingPacket, updateStatus, upsertHostRosterAndBroadcast],
  );

  const hostRoom = useCallback(
    async (opts?: { localLoopback?: boolean; fixedCode?: string; maxSeats?: 2 | 3 | 4; hostToken?: string }) => {
      cleanupTransport();
      manualCloseRef.current = false;
      const requestedMax = opts?.maxSeats ?? 4;
      const isLoop = Boolean(opts?.localLoopback);
      const code = sanitizeRoomCode(
        opts?.fixedCode ?? (isLoop ? generateRoomCode("LOCAL-") : generateRoomCode()),
      );
      const prefs = getPrefsSnapshot();
      const myPid = getTabPlayerId();
      const existingSaved = readPersistedRoomSession();
      const token =
        opts?.hostToken?.trim() ||
        (existingSaved?.role === "host" && existingSaved.roomCode === code && existingSaved.hostToken
          ? existingSaved.hostToken
          : generateHostToken());
      hostTokenRef.current = token;
      if (!opts?.hostToken) {
        bannedPidsRef.current.clear();
        recordedPartyKeysRef.current.clear();
        syncPartyScoresState([]);
        setChatMessages([]);
      } else if (existingSaved?.roomCode === code && Array.isArray(existingSaved.partyScores)) {
        syncPartyScoresState(existingSaved.partyScores);
      }

      roleRef.current = "host";
      localSeatRef.current = 1;
      maxSeatsRef.current = requestedMax;
      roomCodeRef.current = code;

      setRole("host");
      setLocalSeat(1);
      setMaxSeats(requestedMax);
      setRoomCode(code);
      setErrorMsg(null);
      syncSeatsState([
        {
          seat: 1,
          role: "host",
          playerId: myPid,
          name: prefs.playerName,
          connected: true,
        },
      ]);
      updateStatus("hosting");
      writePersistedRoomSession({
        roomCode: code,
        role: "host",
        localSeat: 1,
        playerId: myPid,
        hostToken: token,
        maxSeats: requestedMax,
        transportMode: isLoop || code.startsWith("LOCAL-") ? "loopback" : DEFAULT_RELAY_URL ? "relay" : "webrtc",
        activeGame: existingSaved?.roomCode === code ? existingSaved.activeGame : null,
        roundIndex: existingSaved?.roomCode === code ? existingSaved.roundIndex : 0,
        updatedAt: Date.now(),
      });

      if (isLoop || code.startsWith("LOCAL-")) {
        startLocalBroadcastChannel(code, "host");
        return code;
      }

      if (DEFAULT_RELAY_URL) {
        connectWebSocketRelay(code, "host");
        return code;
      }

      setTransportMode("webrtc");
      try {
        const { default: PeerCtor } = await import("peerjs");
        const peer = new PeerCtor(`${PEER_PREFIX}${code}`, {
          debug: 0,
          config: { iceServers: buildIceServers() },
        });
        peerRef.current = peer;

        dialTimerRef.current = setTimeout(() => {
          if (statusRef.current === "hosting" && !peer.open) {
            setErrorMsg("Signaling server timed out. Check internet or try again.");
            updateStatus("error");
          }
        }, 10000);

        peer.on("open", () => {
          clearTimers();
        });

        peer.on("disconnected", () => {
          if (!manualCloseRef.current && !peer.destroyed) {
            try {
              peer.reconnect();
            } catch {
              // Ignore reconnect failure
            }
          }
        });

        peer.on("connection", (incoming) => {
          // Allow reconnecting seated guests through HELLO so assignOrReclaimGuestSeat matches playerId; only cap pending handshake floods
          if (pendingConnsRef.current.size >= 4) {
            incoming.on("open", () => {
              try {
                incoming.send({ kind: "__ROOM_FULL" });
                setTimeout(() => incoming.close(), 50);
              } catch {
                // Ignore
              }
            });
            return;
          }
          wirePeerConnection(incoming, true);
        });

        peer.on("error", (err) => {
          clearTimers();
          if (statusRef.current === "hosting" || statusRef.current === "connected") {
            setErrorMsg(`Network signaling error (${err.type || "peer"}). Retry or use LOCAL mode.`);
            updateStatus("error");
          }
        });
      } catch {
        setErrorMsg("Could not initialize WebRTC PeerJS transport.");
        updateStatus("error");
      }
      return code;
    },
    [
      cleanupTransport,
      clearTimers,
      connectWebSocketRelay,
      startLocalBroadcastChannel,
      syncPartyScoresState,
      syncSeatsState,
      updateStatus,
      wirePeerConnection,
    ],
  );

  const joinRoom = useCallback(
    async (rawCode: string) => {
      const code = sanitizeRoomCode(rawCode);
      if (code.length < 4) {
        setErrorMsg("Enter a valid room code.");
        updateStatus("error");
        return;
      }
      cleanupTransport();
      manualCloseRef.current = false;
      roleRef.current = "guest";
      localSeatRef.current = 2;
      roomCodeRef.current = code;
      setRole("guest");
      setLocalSeat(2);
      setRoomCode(code);
      syncSeatsState([]);
      syncPartyScoresState([]);
      setChatMessages([]);
      setErrorMsg(null);
      updateStatus("joining");

      if (code.startsWith("LOCAL-")) {
        startLocalBroadcastChannel(code, "guest");
        return;
      }

      if (DEFAULT_RELAY_URL) {
        connectWebSocketRelay(code, "guest");
        return;
      }

      setTransportMode("webrtc");
      try {
        const { default: PeerCtor } = await import("peerjs");
        const peer = new PeerCtor({
          debug: 0,
          config: { iceServers: buildIceServers() },
        });
        peerRef.current = peer;

        dialTimerRef.current = setTimeout(() => {
          if (statusRef.current === "joining") {
            cleanupTransport();
            clearPersistedRoomSession();
            setErrorMsg(
              `Timed out reaching room "${code}". Verify room code or host status.`,
            );
            updateStatus("error");
          }
        }, 15000);

        peer.on("open", () => {
          const conn = peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });
          wirePeerConnection(conn, false);
        });

        peer.on("error", (err) => {
          clearTimers();
          cleanupTransport();
          clearPersistedRoomSession();
          if (err.type === "peer-unavailable") {
            setErrorMsg(`Room "${code}" does not exist or host is offline.`);
          } else {
            setErrorMsg(`Could not reach room "${code}" (${err.type || "timeout"}).`);
          }
          updateStatus("error");
        });
      } catch {
        setErrorMsg("Could not initialize WebRTC PeerJS client.");
        updateStatus("error");
      }
    },
    [
      cleanupTransport,
      clearTimers,
      connectWebSocketRelay,
      startLocalBroadcastChannel,
      syncPartyScoresState,
      syncSeatsState,
      updateStatus,
      wirePeerConnection,
    ],
  );

  const sendChat = useCallback(
    (rawText: string, preset = false) => {
      if (statusRef.current !== "connected" && statusRef.current !== "hosting") return;
      const clean = rawText
        .replace(/[^\x20-\x7E]/g, "")
        .trim()
        .slice(0, 64);
      if (!clean) return;
      const now = Date.now();
      if (now - localChatAtRef.current < 450) return;
      localChatAtRef.current = now;
      const myName = getPrefsSnapshot().playerName;
      const mySeat = localSeatRef.current;
      appendChatMessage({
        text: clean,
        preset,
        fromSeat: mySeat,
        fromName: myName,
        ts: now,
      });
      sendPacket({
        kind: "CHAT",
        text: clean,
        preset,
        fromSeat: mySeat,
        fromName: myName,
        ts: now,
      });
    },
    [appendChatMessage, sendPacket],
  );

  const sendReaction = useCallback(
    (tag: QuickReactionTag) => {
      if (statusRef.current !== "connected" && statusRef.current !== "hosting") return;
      if (!(QUICK_REACTION_TAGS as readonly string[]).includes(tag)) return;
      const now = Date.now();
      if (now - localReactionAtRef.current < 450) return;
      localReactionAtRef.current = now;
      const myName = getPrefsSnapshot().playerName;
      const mySeat = localSeatRef.current;
      showReaction({ id: `${now}-${mySeat}`, tag, fromSeat: mySeat, fromName: myName, ts: now });
      sendPacket({ kind: "REACTION", tag, fromSeat: mySeat, fromName: myName, ts: now });
    },
    [sendPacket, showReaction],
  );

  const persistedForReconnect =
    (status === "disconnected" || status === "error") && typeof window !== "undefined"
      ? readPersistedRoomSession()
      : null;
  const reconnectRoomCode =
    persistedForReconnect?.roomCode ||
    ((status === "disconnected" || status === "error") && roomCode ? roomCode : null);
  const canReconnect = Boolean(reconnectRoomCode && (status === "disconnected" || status === "error"));

  const reconnectRoom = useCallback(async () => {
    const saved = readPersistedRoomSession();
    if (saved) {
      if (saved.role === "host" && saved.hostToken) {
        await hostRoom({
          fixedCode: saved.roomCode,
          maxSeats: saved.maxSeats,
          hostToken: saved.hostToken,
          localLoopback: saved.transportMode === "loopback",
        });
      } else {
        await joinRoom(saved.roomCode);
      }
      return;
    }
    if (roomCodeRef.current) {
      if (roleRef.current === "host" && hostTokenRef.current) {
        await hostRoom({
          fixedCode: roomCodeRef.current,
          maxSeats: maxSeatsRef.current,
          hostToken: hostTokenRef.current,
        });
      } else {
        await joinRoom(roomCodeRef.current);
      }
    }
  }, [hostRoom, joinRoom]);

  const cancelQuickMatch = useCallback(() => {
    if (queuePingRef.current) {
      clearInterval(queuePingRef.current);
      queuePingRef.current = null;
    }
    if (queueWsRef.current) {
      try {
        if (queueWsRef.current.readyState === WebSocket.OPEN) {
          queueWsRef.current.send("__CANCEL");
        }
        queueWsRef.current.close(1000, "CANCELLED");
      } catch {
        // Ignore close errors
      }
      queueWsRef.current = null;
    }
    setQuickMatchStatus("idle");
    setQuickMatchGame(null);
    setQuickMatchError(null);
  }, []);

  const findQuickMatch = useCallback(
    (requestedGame: GameId | "ANY" = "ANY") => {
      if (!DEFAULT_RELAY_URL) {
        setQuickMatchStatus("error");
        setQuickMatchError("Global relay unavailable in this build. Use Host Room instead.");
        return;
      }
      cancelQuickMatch();
      setPendingQuickLaunch(null);
      setQuickMatchStatus("searching");
      setQuickMatchGame(requestedGame);
      setQuickMatchError(null);

      const base = DEFAULT_RELAY_URL.replace(/\/$/, "");
      const wsBase = base.startsWith("https://")
        ? base.replace(/^https:\/\//, "wss://")
        : base.startsWith("http://")
          ? base.replace(/^http:\/\//, "ws://")
          : base;

      const prefs = getPrefsSnapshot();
      const qs = new URLSearchParams({
        game: requestedGame === "ANY" ? "any" : requestedGame,
        playerId: getTabPlayerId(),
        name: prefs.playerName,
      });

      const ws = new WebSocket(`${wsBase}/queue?${qs.toString()}`);
      queueWsRef.current = ws;

      ws.onopen = () => {
        if (queueWsRef.current !== ws) return;
        queuePingRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send("__PING");
        }, 18_000);
      };

      ws.onmessage = (ev) => {
        if (ev.data === "__PONG" || queueWsRef.current !== ws) return;
        try {
          const msg = JSON.parse(String(ev.data)) as {
            kind?: string;
            roomCode?: string;
            gameId?: string;
            role?: "host" | "guest";
            hostToken?: string;
          };
          if (msg.kind === "MATCHED" && msg.roomCode && msg.gameId && msg.role) {
            if (queuePingRef.current) {
              clearInterval(queuePingRef.current);
              queuePingRef.current = null;
            }
            queueWsRef.current = null;
            setQuickMatchStatus("matched");
            const matchedRoom = msg.roomCode;
            const matchedGame = msg.gameId as GameId;
            if (msg.role === "host") {
              setPendingQuickLaunch({ roomCode: matchedRoom, gameId: matchedGame });
              void hostRoom({
                fixedCode: matchedRoom,
                maxSeats: 2,
                hostToken: msg.hostToken || generateHostToken(),
              });
            } else {
              setTimeout(() => {
                void joinRoom(matchedRoom);
              }, 300);
            }
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onerror = () => {
        if (queueWsRef.current !== ws) return;
        cancelQuickMatch();
        setQuickMatchStatus("error");
        setQuickMatchError("Could not reach global matchmaker.");
      };

      ws.onclose = (ev) => {
        if (queueWsRef.current !== ws) return;
        if (queuePingRef.current) {
          clearInterval(queuePingRef.current);
          queuePingRef.current = null;
        }
        queueWsRef.current = null;
        if (ev.code !== 1000 || ev.reason !== "MATCHED") {
          setQuickMatchStatus("idle");
          setQuickMatchGame(null);
        }
      };
    },
    [cancelQuickMatch, hostRoom, joinRoom],
  );

  const clearPendingQuickLaunch = useCallback(() => {
    setPendingQuickLaunch(null);
    setQuickMatchStatus("idle");
  }, []);

  const dismissReconnect = useCallback(() => {
    clearPersistedRoomSession();
    disconnect();
  }, [disconnect]);

  const recordPartyResult = useCallback(
    (matchKeyId: string, winnerSeat: SeatNumber | "DRAW", gameId: GameId) => {
      if (roleRef.current !== "host" || !matchKeyId) return;
      if (recordedPartyKeysRef.current.has(matchKeyId)) return;
      recordedPartyKeysRef.current.add(matchKeyId);

      const gameMaxSeats = getMaxRemoteSeats(gameId);
      const participants = seatsRef.current.filter(
        (s) => s.seat <= gameMaxSeats && (s.connected || s.seat === winnerSeat),
      );
      if (participants.length === 0) return;

      const byPid = new Map<string, PartyScoreEntry>();
      for (const prev of partyScoresRef.current) {
        byPid.set(prev.playerId, { ...prev });
      }

      for (const p of participants) {
        const cur = byPid.get(p.playerId) ?? {
          playerId: p.playerId,
          name: p.name,
          seat: p.seat,
          wins: 0,
          draws: 0,
          losses: 0,
          points: 0,
        };
        cur.name = p.name;
        cur.seat = p.seat;
        if (winnerSeat === "DRAW") {
          cur.draws += 1;
          cur.points += 40;
        } else if (p.seat === winnerSeat) {
          cur.wins += 1;
          cur.points += 100;
        } else {
          cur.losses += 1;
          cur.points += 15;
        }
        byPid.set(p.playerId, cur);
      }

      const nextScores = Array.from(byPid.values()).sort(
        (a, b) => b.points - a.points || b.wins - a.wins || a.seat - b.seat,
      );
      syncPartyScoresState(nextScores);
      sendPacket({
        kind: "PARTY_SCORES",
        scores: nextScores,
        lastGameId: gameId,
        lastWinnerSeat: winnerSeat,
        fromSeat: 1,
      });

      const curSeries = partySeriesRef.current;
      if (curSeries && curSeries.active) {
        const nextCompleted = curSeries.completedRounds + 1;
        const finished = nextCompleted >= curSeries.games.length;
        const nextSeries: PartySeriesState = {
          ...curSeries,
          completedRounds: nextCompleted,
          currentIdx: Math.min(curSeries.games.length - 1, nextCompleted),
          championSeat: finished && nextScores.length > 0 ? nextScores[0].seat : null,
        };
        syncPartySeriesState(nextSeries);
        sendPacket({
          kind: "SERIES_STATE",
          series: nextSeries,
          fromSeat: 1,
        });
      }
    },
    [sendPacket, syncPartyScoresState, syncPartySeriesState],
  );

  const startPartySeries = useCallback(
    (bestOf: 3 | 5 = 3) => {
      if (roleRef.current !== "host") return;
      const picked = [...CUP_POOL_GAMES]
        .sort(() => Math.random() - 0.5)
        .slice(0, bestOf);
      const next: PartySeriesState = {
        active: true,
        bestOf,
        games: picked,
        currentIdx: 0,
        championSeat: null,
        completedRounds: 0,
      };
      syncPartyScoresState([]);
      syncPartySeriesState(next);
      sendPacket({ kind: "SERIES_STATE", series: next, fromSeat: 1 });
      sendPacket({ kind: "PARTY_SCORES", scores: [], fromSeat: 1 });
    },
    [sendPacket, syncPartyScoresState, syncPartySeriesState],
  );

  const advancePartySeries = useCallback((): GameId | null => {
    const cur = partySeriesRef.current;
    if (!cur || !cur.active || roleRef.current !== "host") return null;
    return cur.games[cur.currentIdx] ?? null;
  }, []);

  const endPartySeries = useCallback(() => {
    if (roleRef.current !== "host") return;
    syncPartySeriesState(null);
    sendPacket({ kind: "SERIES_STATE", series: null, fromSeat: 1 });
  }, [sendPacket, syncPartySeriesState]);

  const subscribePackets = useCallback((cb: (pkt: RemotePacket) => void) => {
    packetListeners.current.add(cb);
    return () => {
      packetListeners.current.delete(cb);
    };
  }, []);

  const session = useMemo<RemoteSession | null>(() => {
    if (!role || status === "idle") return null;
    return {
      role,
      localSeat,
      seats,
      maxSeats,
      roomCode,
      peerName: peerName || (role === "host" ? "GUEST" : "HOST"),
      peerId,
      status,
      errorMsg,
      sendPacket,
      sendPacketToSeat,
      subscribePackets,
      kickSeat: role === "host" ? kickSeat : undefined,
      endRoom: role === "host" ? endRoom : undefined,
      partyScores,
      partySeries,
      chatMessages,
      sendChat,
      lastReaction,
      sendReaction,
      reconnect: canReconnect ? () => { void reconnectRoom(); } : undefined,
    };
  }, [
    role,
    localSeat,
    seats,
    maxSeats,
    roomCode,
    peerName,
    peerId,
    status,
    errorMsg,
    sendPacket,
    sendPacketToSeat,
    subscribePackets,
    kickSeat,
    endRoom,
    partyScores,
    partySeries,
    chatMessages,
    sendChat,
    lastReaction,
    sendReaction,
    canReconnect,
    reconnectRoom,
  ]);

  return {
    session,
    status,
    roomCode,
    role,
    localSeat,
    seats,
    maxSeats,
    peerName,
    errorMsg,
    transportMode,
    quickMatchStatus,
    quickMatchGame,
    quickMatchError,
    pendingQuickLaunch,
    clearPendingQuickLaunch,
    findQuickMatch,
    cancelQuickMatch,
    hostRoom,
    joinRoom,
    disconnect,
    kickSeat,
    endRoom,
    partyScores,
    partySeries,
    startPartySeries,
    advancePartySeries,
    endPartySeries,
    chatMessages,
    sendChat,
    lastReaction,
    sendReaction,
    canReconnect,
    reconnectRoomCode,
    reconnectRoom,
    dismissReconnect,
    recordPartyResult,
  };
}
