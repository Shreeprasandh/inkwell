"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DataConnection, Peer } from "peerjs";
import type { RemotePacket, RemoteSession, RemoteStatus } from "@/lib/ai/types";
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
    const urls = TURN_URLS.split(",").map((u) => u.trim()).filter(Boolean);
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
  peerName: string;
  errorMsg: string | null;
  transportMode: "relay" | "webrtc" | "loopback" | null;
  hostRoom: (opts?: { localLoopback?: boolean; fixedCode?: string }) => Promise<void>;
  joinRoom: (rawCode: string) => Promise<void>;
  disconnect: () => void;
}

export function usePeerRoom(onPacketExternal?: (pkt: RemotePacket) => void): PeerRoomController {
  const [status, setStatus] = useState<RemoteStatus>("idle");
  const [roomCode, setRoomCode] = useState("");
  const [role, setRole] = useState<"host" | "guest" | null>(null);
  const [peerName, setPeerName] = useState("");
  const [peerId, setPeerId] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [transportMode, setTransportMode] = useState<"relay" | "webrtc" | "loopback" | null>(null);

  const peerRef = useRef<Peer | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const wsReconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dialTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const senderTokenRef = useRef<string>("");
  const statusRef = useRef<RemoteStatus>("idle");
  const roleRef = useRef<"host" | "guest" | null>(null);
  const roomCodeRef = useRef("");
  const manualCloseRef = useRef(false);
  const lastSeenRef = useRef<number>(0);
  const packetListeners = useRef(new Set<(pkt: RemotePacket) => void>());
  const externalCbRef = useRef(onPacketExternal);

  useEffect(() => {
    externalCbRef.current = onPacketExternal;
  }, [onPacketExternal]);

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
  }, [clearTimers]);

  const sendPacket = useCallback((pkt: RemotePacket) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify(pkt));
      } catch {
        // Ignore transient WS send error
      }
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
          pkt,
        });
      } catch {
        // Ignore loopback errors
      }
    }
  }, []);

  const handleIncomingPacket = useCallback(
    (raw: unknown) => {
      if (!raw || typeof raw !== "object" || !("kind" in raw)) return;
      lastSeenRef.current = Date.now();
      const rawKind = (raw as { kind?: unknown }).kind;

      if (rawKind === "__RELAY_PEER_READY") {
        const prefs = getPrefsSnapshot();
        sendPacket({ kind: "HELLO", name: prefs.playerName, playerId: prefs.playerId });
        return;
      }
      const pkt = raw as RemotePacket;
      if (pkt.kind === "HELLO") {
        setPeerName(pkt.name);
        setPeerId(pkt.playerId);
        if (statusRef.current !== "connected") {
          clearTimers();
          updateStatus("connected");
          setErrorMsg(null);
          const prefs = getPrefsSnapshot();
          sendPacket({ kind: "HELLO", name: prefs.playerName, playerId: prefs.playerId });
        }
        return;
      }
      if (pkt.kind === "PING") {
        sendPacket({ kind: "PONG", ts: pkt.ts });
        return;
      }
      if (pkt.kind === "PONG") {
        return;
      }
      if (pkt.kind === "LEAVE") {
        updateStatus("disconnected");
        setErrorMsg("Opponent left the room.");
      }
      packetListeners.current.forEach((cb) => cb(pkt as RemotePacket));
      externalCbRef.current?.(pkt as RemotePacket);
    },
    [clearTimers, sendPacket, updateStatus],
  );

  // Heartbeat keep-alive + dead-peer timeout check when connected
  useEffect(() => {
    if (status !== "connected") return;
    lastSeenRef.current = Date.now();
    const id = setInterval(() => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send("__PING");
        } catch {
          // Ignore
        }
      } else {
        sendPacket({ kind: "PING", ts: Date.now() });
      }
      if (Date.now() - lastSeenRef.current > 12500) {
        updateStatus("disconnected");
        setErrorMsg("Connection timed out — opponent unreachable.");
      }
    }, 3000);
    return () => clearInterval(id);
  }, [status, sendPacket, updateStatus]);

  useEffect(() => {
    return () => cleanupTransport();
  }, [cleanupTransport]);

  const disconnect = useCallback(() => {
    if (statusRef.current === "connected") {
      sendPacket({ kind: "LEAVE" });
    }
    cleanupTransport();
    roleRef.current = null;
    roomCodeRef.current = "";
    setRole(null);
    setRoomCode("");
    setPeerName("");
    setPeerId("");
    setErrorMsg(null);
    setTransportMode(null);
    updateStatus("idle");
  }, [cleanupTransport, sendPacket, updateStatus]);

  const startLocalBroadcastChannel = useCallback(
    (code: string, seatRole: "host" | "guest") => {
      if (typeof BroadcastChannel === "undefined") {
        setErrorMsg("BroadcastChannel unavailable in this browser.");
        updateStatus("error");
        return;
      }
      setTransportMode("loopback");
      const token = `${seatRole}-${Math.random().toString(36).slice(2, 8)}`;
      senderTokenRef.current = token;
      const ch = new BroadcastChannel(`inkwell-local-${code}`);
      channelRef.current = ch;
      ch.onmessage = (ev: MessageEvent<{ from?: string; pkt?: RemotePacket }>) => {
        if (!ev.data || ev.data.from === token || !ev.data.pkt) return;
        handleIncomingPacket(ev.data.pkt);
      };

      const prefs = getPrefsSnapshot();
      if (seatRole === "guest") {
        updateStatus("connected");
        ch.postMessage({
          from: token,
          pkt: { kind: "HELLO", name: prefs.playerName, playerId: prefs.playerId } satisfies RemotePacket,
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
        const ws = new WebSocket(`${wsBase}/room/${code}?role=${seatRole}`);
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
          const prefs = getPrefsSnapshot();
          ws.send(JSON.stringify({ kind: "HELLO", name: prefs.playerName, playerId: prefs.playerId }));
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
          if (attempt < 3 && (statusRef.current === "connected" || statusRef.current === "hosting")) {
            const delayMs = 700 * Math.pow(2, attempt);
            wsReconnectTimerRef.current = setTimeout(() => {
              if (!manualCloseRef.current && roomCodeRef.current === code) {
                openSocket(attempt + 1);
              }
            }, delayMs);
            return;
          }
          if (statusRef.current === "connected" || statusRef.current === "hosting" || statusRef.current === "joining") {
            updateStatus("disconnected");
            setErrorMsg("Relay connection closed.");
          }
        };
      };

      openSocket(initialAttempt);
    },
    [handleIncomingPacket, updateStatus],
  );

  const wirePeerConnection = useCallback(
    (conn: DataConnection) => {
      connRef.current = conn;
      conn.on("open", () => {
        clearTimers();
        lastSeenRef.current = Date.now();
        updateStatus("connected");
        setErrorMsg(null);
        const prefs = getPrefsSnapshot();
        conn.send({
          kind: "HELLO",
          name: prefs.playerName,
          playerId: prefs.playerId,
        } satisfies RemotePacket);
      });
      conn.on("data", (raw) => {
        handleIncomingPacket(raw);
      });
      conn.on("close", () => {
        if (statusRef.current === "connected") {
          updateStatus("disconnected");
          setErrorMsg("Peer connection closed.");
        }
      });
      conn.on("error", () => {
        clearTimers();
        setErrorMsg("P2P data channel interrupted (strict NAT/firewall).");
        updateStatus("error");
      });

      const pc = (conn as unknown as { peerConnection?: RTCPeerConnection }).peerConnection;
      if (pc && typeof pc.addEventListener === "function") {
        pc.addEventListener("iceconnectionstatechange", () => {
          if (pc.iceConnectionState === "failed") {
            clearTimers();
            setErrorMsg(
              "Direct WebRTC blocked by strict firewall/mobile NAT. Configure Relay or TURN.",
            );
            updateStatus("error");
          }
        });
      }
    },
    [clearTimers, handleIncomingPacket, updateStatus],
  );

  const hostRoom = useCallback(
    async (opts?: { localLoopback?: boolean; fixedCode?: string }) => {
      cleanupTransport();
      manualCloseRef.current = false;
      const useLocal = Boolean(opts?.localLoopback);
      const code = sanitizeRoomCode(
        opts?.fixedCode ?? (useLocal ? generateRoomCode("LOCAL-") : generateRoomCode()),
      );
      roleRef.current = "host";
      roomCodeRef.current = code;
      setRole("host");
      setRoomCode(code);
      setPeerName("");
      setPeerId("");
      setErrorMsg(null);
      updateStatus("hosting");

      if (useLocal || code.startsWith("LOCAL-")) {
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
          if (connRef.current && connRef.current.open) {
            incoming.close();
            return;
          }
          wirePeerConnection(incoming);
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
      roomCodeRef.current = code;
      setRole("guest");
      setRoomCode(code);
      setPeerName("");
      setPeerId("");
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
          wirePeerConnection(conn);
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
      localSeat: role === "host" ? 1 : 2,
      roomCode,
      peerName: peerName || (role === "host" ? "GUEST" : "HOST"),
      peerId,
      status,
      errorMsg,
      sendPacket,
      subscribePackets,
    };
  }, [role, status, roomCode, peerName, peerId, errorMsg, sendPacket, subscribePackets]);

  return {
    session,
    status,
    roomCode,
    role,
    peerName,
    errorMsg,
    transportMode,
    hostRoom,
    joinRoom,
    disconnect,
  };
}
