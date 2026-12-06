"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DataConnection, Peer } from "peerjs";
import type { RemotePacket, RemoteSession, RemoteStatus } from "@/lib/ai/types";
import { getPrefsSnapshot } from "@/lib/games/stats";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateRoomCode(prefix = ""): string {
  let code = prefix;
  for (let i = 0; i < 5; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

function sanitizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 14);
}

const PEER_PREFIX = "inkwell-arcade-v2-";

export interface PeerRoomController {
  session: RemoteSession | null;
  status: RemoteStatus;
  roomCode: string;
  role: "host" | "guest" | null;
  peerName: string;
  errorMsg: string | null;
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

  const peerRef = useRef<Peer | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const senderTokenRef = useRef<string>("");
  const statusRef = useRef<RemoteStatus>("idle");
  const roleRef = useRef<"host" | "guest" | null>(null);
  const packetListeners = useRef(new Set<(pkt: RemotePacket) => void>());
  const externalCbRef = useRef(onPacketExternal);

  useEffect(() => {
    externalCbRef.current = onPacketExternal;
  }, [onPacketExternal]);

  const updateStatus = useCallback((next: RemoteStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const cleanupTransport = useCallback(() => {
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
  }, []);

  const sendPacket = useCallback((pkt: RemotePacket) => {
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
    (pkt: RemotePacket) => {
      if (!pkt || typeof pkt !== "object" || !("kind" in pkt)) return;
      if (pkt.kind === "HELLO") {
        setPeerName(pkt.name);
        setPeerId(pkt.playerId);
        if (statusRef.current !== "connected") {
          updateStatus("connected");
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
      packetListeners.current.forEach((cb) => cb(pkt));
      externalCbRef.current?.(pkt);
    },
    [sendPacket, updateStatus],
  );

  // Heartbeat keep-alive when connected
  useEffect(() => {
    if (status !== "connected") return;
    const id = setInterval(() => {
      sendPacket({ kind: "PING", ts: Date.now() });
    }, 3000);
    return () => clearInterval(id);
  }, [status, sendPacket]);

  useEffect(() => {
    return () => cleanupTransport();
  }, [cleanupTransport]);

  const disconnect = useCallback(() => {
    if (statusRef.current === "connected") {
      sendPacket({ kind: "LEAVE" });
    }
    cleanupTransport();
    roleRef.current = null;
    setRole(null);
    setRoomCode("");
    setPeerName("");
    setPeerId("");
    setErrorMsg(null);
    updateStatus("idle");
  }, [cleanupTransport, sendPacket, updateStatus]);

  const startLocalBroadcastChannel = useCallback(
    (code: string, seatRole: "host" | "guest") => {
      if (typeof BroadcastChannel === "undefined") {
        setErrorMsg("BroadcastChannel unavailable in this browser.");
        updateStatus("error");
        return;
      }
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

  const wirePeerConnection = useCallback(
    (conn: DataConnection) => {
      connRef.current = conn;
      conn.on("open", () => {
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
        handleIncomingPacket(raw as RemotePacket);
      });
      conn.on("close", () => {
        if (statusRef.current === "connected") {
          updateStatus("disconnected");
          setErrorMsg("Peer connection closed.");
        }
      });
      conn.on("error", () => {
        setErrorMsg("Data channel interrupted.");
        updateStatus("error");
      });
    },
    [handleIncomingPacket, updateStatus],
  );

  const hostRoom = useCallback(
    async (opts?: { localLoopback?: boolean; fixedCode?: string }) => {
      cleanupTransport();
      const useLocal = Boolean(opts?.localLoopback);
      const code = sanitizeRoomCode(opts?.fixedCode ?? (useLocal ? generateRoomCode("LOCAL-") : generateRoomCode()));
      roleRef.current = "host";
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

      try {
        const { default: PeerCtor } = await import("peerjs");
        const peer = new PeerCtor(`${PEER_PREFIX}${code}`, {
          debug: 0,
          config: {
            iceServers: [
              { urls: "stun:stun.l.google.com:19302" },
              { urls: "stun:stun1.l.google.com:19302" },
            ],
          },
        });
        peerRef.current = peer;

        peer.on("connection", (incoming) => {
          if (connRef.current && connRef.current.open) {
            incoming.close();
            return;
          }
          wirePeerConnection(incoming);
        });

        peer.on("error", (err) => {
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
    [cleanupTransport, startLocalBroadcastChannel, updateStatus, wirePeerConnection],
  );

  const joinRoom = useCallback(
    async (rawCode: string) => {
      const code = sanitizeRoomCode(rawCode);
      if (code.length < 4) {
        setErrorMsg("Enter a valid 5-character room code.");
        updateStatus("error");
        return;
      }
      cleanupTransport();
      roleRef.current = "guest";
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

      try {
        const { default: PeerCtor } = await import("peerjs");
        const peer = new PeerCtor({
          debug: 0,
          config: {
            iceServers: [
              { urls: "stun:stun.l.google.com:19302" },
              { urls: "stun:stun1.l.google.com:19302" },
            ],
          },
        });
        peerRef.current = peer;

        peer.on("open", () => {
          const conn = peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });
          wirePeerConnection(conn);
        });

        peer.on("error", (err) => {
          setErrorMsg(`Could not reach room "${code}" (${err.type || "timeout"}).`);
          updateStatus("error");
        });
      } catch {
        setErrorMsg("Could not initialize WebRTC PeerJS client.");
        updateStatus("error");
      }
    },
    [cleanupTransport, startLocalBroadcastChannel, updateStatus, wirePeerConnection],
  );

  const subscribePackets = useCallback((cb: (pkt: RemotePacket) => void) => {
    packetListeners.current.add(cb);
    return () => {
      packetListeners.current.delete(cb);
    };
  }, []);

  const session: RemoteSession | null =
    role && status !== "idle"
      ? {
          role,
          localSeat: role === "host" ? 1 : 2,
          roomCode,
          peerName: peerName || (role === "host" ? "GUEST" : "HOST"),
          peerId,
          status,
          errorMsg,
          sendPacket,
          subscribePackets,
        }
      : null;

  return {
    session,
    status,
    roomCode,
    role,
    peerName,
    errorMsg,
    hostRoom,
    joinRoom,
    disconnect,
  };
}
