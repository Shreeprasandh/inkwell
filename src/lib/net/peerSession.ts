"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DataConnection, Peer } from "peerjs";
import type {
  RemotePacket,
  RemoteSeat,
  RemoteSession,
  RemoteStatus,
  SeatNumber,
} from "@/lib/ai/types";
import { getPrefsSnapshot } from "@/lib/games/stats";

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

const PEER_PREFIX = "inkwell-arcade-v2-";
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
  hostRoom: (opts?: {
    localLoopback?: boolean;
    fixedCode?: string;
    maxSeats?: 2 | 3 | 4;
  }) => Promise<void>;
  joinRoom: (rawCode: string) => Promise<void>;
  disconnect: () => void;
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
  const roomCodeRef = useRef("");
  const manualCloseRef = useRef(false);
  const lastSeenRef = useRef<number>(0);
  const lastSeenBySeatRef = useRef<Map<SeatNumber, number>>(new Map());
  const packetListeners = useRef(new Set<(pkt: RemotePacket) => void>());
  const externalCbRef = useRef(onPacketExternal);

  useEffect(() => {
    externalCbRef.current = onPacketExternal;
  }, [onPacketExternal]);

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
        return existingSeat;
      }
      for (const candidate of [2, 3, 4] as const) {
        if (candidate > maxSeatsRef.current) break;
        const current = seatsRef.current.find((s) => s.seat === candidate);
        if (!current || !current.connected) {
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
      const filtered = prev.filter((s) => s.seat !== seatNum);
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
        }
        return;
      }

      if (rawKind === "__RELAY_HOST_ARRIVED") {
        if (roleRef.current === "guest") {
          const prefs = getPrefsSnapshot();
          sendPacket({
            kind: "HELLO",
            name: prefs.playerName,
            playerId: prefs.playerId,
            seat: localSeatRef.current,
          });
        }
        return;
      }

      if (rawKind === "__ROOM_FULL") {
        cleanupTransport();
        setErrorMsg("Room is full (max players reached).");
        updateStatus("error");
        return;
      }

      const pkt = raw as RemotePacket;
      if (pkt.kind === "HELLO") {
        if (roleRef.current === "host") {
          const assigned: SeatNumber | null =
            pkt.fromSeat && pkt.fromSeat >= 2 && pkt.fromSeat <= maxSeatsRef.current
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
          const prefs = getPrefsSnapshot();
          const mine = pkt.seats.find((s) => s.playerId === prefs.playerId && s.seat >= 2);
          if (mine) {
            localSeatRef.current = mine.seat;
            setLocalSeat(mine.seat);
          }
          maxSeatsRef.current = pkt.maxSeats;
          setMaxSeats(pkt.maxSeats);
          syncSeatsState(pkt.seats);
          clearTimers();
          if (statusRef.current !== "connected") {
            updateStatus("connected");
            setErrorMsg(null);
          }
        }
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
          if (existing) {
            upsertHostRosterAndBroadcast(leftSeat, existing.playerId, existing.name, false);
          }
          const enrichedLeave: RemotePacket = { kind: "LEAVE", seat: leftSeat, playerId: existing?.playerId };
          packetListeners.current.forEach((cb) => cb(enrichedLeave));
          externalCbRef.current?.(enrichedLeave);
          return;
        }
        // Host left or 1v1 remote disconnected
        updateStatus("disconnected");
        setErrorMsg("Host closed the room.");
      }

      packetListeners.current.forEach((cb) => cb(pkt));
      externalCbRef.current?.(pkt);
    },
    [
      assignOrReclaimGuestSeat,
      cleanupTransport,
      clearTimers,
      sendPacket,
      sendPacketToSeat,
      syncSeatsState,
      updateStatus,
      upsertHostRosterAndBroadcast,
    ],
  );

  // Heartbeat keep-alive + per-seat timeout checks
  useEffect(() => {
    if (status !== "connected") return;
    lastSeenRef.current = Date.now();
    const id = setInterval(() => {
      const now = Date.now();
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send("__PING");
        } catch {
          // Ignore
        }
        if (now - lastSeenRef.current > 14000) {
          updateStatus("disconnected");
          setErrorMsg("Connection timed out — relay unreachable.");
        }
        return;
      }

      if (roleRef.current === "host") {
        const connectedGuests = seatsRef.current.filter((s) => s.seat !== 1 && s.connected);
        connectedGuests.forEach((g) => {
          sendPacketToSeat(g.seat, { kind: "PING", ts: now, fromSeat: 1 });
          const seen = lastSeenBySeatRef.current.get(g.seat) ?? now;
          if (now - seen > 14000) {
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
        if (now - lastSeenRef.current > 14000) {
          updateStatus("disconnected");
          setErrorMsg("Connection timed out — host unreachable.");
        }
      }
    }, 3500);
    return () => clearInterval(id);
  }, [status, sendPacketToSeat, updateStatus, upsertHostRosterAndBroadcast]);

  const disconnect = useCallback(() => {
    if (statusRef.current === "connected" || statusRef.current === "hosting") {
      sendPacket({
        kind: "LEAVE",
        seat: localSeatRef.current,
        playerId: getPrefsSnapshot().playerId,
      });
    }
    cleanupTransport();
    roleRef.current = null;
    localSeatRef.current = 1;
    roomCodeRef.current = "";
    setRole(null);
    setLocalSeat(1);
    setRoomCode("");
    setPeerName("");
    setPeerId("");
    setSeats([]);
    setErrorMsg(null);
    setTransportMode(null);
    updateStatus("idle");
  }, [cleanupTransport, sendPacket, updateStatus]);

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
        if (payload.fromSeat && typeof pkt === "object" && !("fromSeat" in pkt && pkt.fromSeat)) {
          handleIncomingPacket({ ...pkt, fromSeat: payload.fromSeat });
        } else {
          handleIncomingPacket(pkt);
        }
      };

      const prefs = getPrefsSnapshot();
      if (seatRole === "guest") {
        dialTimerRef.current = setTimeout(() => {
          if (statusRef.current === "joining") {
            setErrorMsg(`No local loopback host found for "${code}".`);
            updateStatus("error");
          }
        }, 5000);
        ch.postMessage({
          from: token,
          pkt: {
            kind: "HELLO",
            name: prefs.playerName,
            playerId: prefs.playerId,
          } satisfies RemotePacket,
        });
      }
    },
    [handleIncomingPacket, updateStatus],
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
        const qs = new URLSearchParams({
          role: seatRole,
          playerId: prefs.playerId,
          name: prefs.playerName,
          maxSeats: String(maxSeatsRef.current),
        });
        const ws = new WebSocket(`${wsBase}/room/${code}?${qs.toString()}`);
        wsRef.current = ws;

        if (seatRole === "guest" && attempt === 0) {
          dialTimerRef.current = setTimeout(() => {
            if (statusRef.current === "joining") {
              setErrorMsg(`Timed out reaching room "${code}". Verify code or host status.`);
              updateStatus("error");
              try {
                ws.close();
              } catch {
                // Ignore
              }
            }
          }, 15000);
        }

        ws.onopen = () => {
          lastSeenRef.current = Date.now();
          const curPrefs = getPrefsSnapshot();
          ws.send(
            JSON.stringify({
              kind: "HELLO",
              name: curPrefs.playerName,
              playerId: curPrefs.playerId,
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
          if (statusRef.current === "hosting" || statusRef.current === "joining") {
            setErrorMsg("Global relay unreachable. Check network connection or use LOCAL LOOPBACK.");
          }
        };

        ws.onclose = (ev) => {
          if (wsRef.current !== ws || manualCloseRef.current) return;
          if (ev.code === 4001) return;
          if (ev.code === 4002) {
            clearTimers();
            setErrorMsg("Room is full (max players reached).");
            updateStatus("error");
            return;
          }
          if (attempt < 3 && (statusRef.current === "connected" || statusRef.current === "hosting")) {
            const delayMs = 700 * Math.pow(2, attempt);
            wsReconnectTimerRef.current = setTimeout(() => {
              if (!manualCloseRef.current && roomCodeRef.current === code) {
                openSocket(attempt + 1);
              }
            }, delayMs);
            return;
          }
          if (
            statusRef.current === "connected" ||
            statusRef.current === "hosting" ||
            statusRef.current === "joining"
          ) {
            updateStatus("disconnected");
            setErrorMsg("Relay connection closed.");
          }
        };
      };

      openSocket(initialAttempt);
    },
    [clearTimers, handleIncomingPacket, updateStatus],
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
            playerId: prefs.playerId,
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
          setErrorMsg("P2P data channel interrupted (strict NAT/firewall).");
          updateStatus("error");
        }
      });

      const pc = conn.peerConnection;
      if (pc && typeof pc.addEventListener === "function") {
        pc.addEventListener("iceconnectionstatechange", () => {
          if (pc.iceConnectionState === "failed" && !isHostIncoming) {
            clearTimers();
            setErrorMsg("Direct WebRTC blocked by strict firewall/mobile NAT. Configure Relay or TURN.");
            updateStatus("error");
          }
        });
      }
    },
    [clearTimers, handleIncomingPacket, updateStatus, upsertHostRosterAndBroadcast],
  );

  const hostRoom = useCallback(
    async (opts?: { localLoopback?: boolean; fixedCode?: string; maxSeats?: 2 | 3 | 4 }) => {
      cleanupTransport();
      manualCloseRef.current = false;
      const requestedMax = opts?.maxSeats ?? 4;
      const isLoop = Boolean(opts?.localLoopback);
      const code = sanitizeRoomCode(
        opts?.fixedCode ?? (isLoop ? generateRoomCode("LOCAL-") : generateRoomCode()),
      );
      const prefs = getPrefsSnapshot();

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
          playerId: prefs.playerId,
          name: prefs.playerName,
          connected: true,
        },
      ]);
      updateStatus("hosting");

      if (isLoop || code.startsWith("LOCAL-")) {
        startLocalBroadcastChannel(code, "host");
        return;
      }

      if (DEFAULT_RELAY_URL) {
        connectWebSocketRelay(code, "host");
        return;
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
          const activeCount = connsBySeatRef.current.size + pendingConnsRef.current.size;
          if (activeCount >= maxSeatsRef.current - 1) {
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
    },
    [
      cleanupTransport,
      clearTimers,
      connectWebSocketRelay,
      startLocalBroadcastChannel,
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
            setErrorMsg(
              `Timed out reaching room "${code}". Strict NAT/firewall may block P2P without TURN.`,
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
          setErrorMsg(`Could not reach room "${code}" (${err.type || "timeout"}).`);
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
      syncSeatsState,
      updateStatus,
      wirePeerConnection,
    ],
  );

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
    hostRoom,
    joinRoom,
    disconnect,
  };
}
