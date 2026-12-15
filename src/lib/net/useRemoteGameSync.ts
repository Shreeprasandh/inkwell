"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  getMaxRemoteSeats,
  type GameId,
  type RemotePacket,
  type RemoteSession,
  type SeatNumber,
} from "@/lib/ai/types";
import {
  readHostMatchCheckpoint,
  saveHostMatchCheckpoint,
} from "@/lib/net/roomPersistence";

interface UseRemoteGameSyncOptions<S, A> {
  gameId: GameId;
  remote?: RemoteSession;
  getSnapshot: () => S;
  getSnapshotForSeat?: (seat: SeatNumber | "spectator") => S;
  applySnapshot: (state: S) => void;
  onGuestIntent: (action: A, fromSeat: SeatNumber) => void;
  /** Optional full Host state serializer for secret-bearing games across page reloads */
  getHostCheckpoint?: () => unknown;
  /** Optional full Host state restorer after a Host page reload */
  restoreHostCheckpoint?: (saved: unknown) => void;
}

function makeMatchEpoch(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Shared Host-Authoritative state synchronization hook for 2-4 player network games.
 *   - Host (`localSeat === 1`) executes moves/RNG, checkpoints to sessionStorage for reload recovery,
 *     and fans out snapshots (per-seat when redacted).
 *   - Guests (`localSeat 2..4`) send action intents to Host and hydrate Host snapshots.
 *   - Extra seated players beyond `getMaxRemoteSeats(gameId)` automatically spectate read-only.
 */
export function useRemoteGameSync<S, A>({
  gameId,
  remote,
  getSnapshot,
  getSnapshotForSeat,
  applySnapshot,
  onGuestIntent,
  getHostCheckpoint,
  restoreHostCheckpoint,
}: UseRemoteGameSyncOptions<S, A>) {
  const maxSeats = getMaxRemoteSeats(gameId);
  const isRemote = Boolean(remote);
  const isConnected = Boolean(remote && remote.status === "connected");
  const isHost = !remote || remote.role === "host";
  const localSeat: SeatNumber = remote?.localSeat ?? 1;
  const isSpectator = Boolean(remote && remote.localSeat > maxSeats);

  const [restoreEmitTick, setRestoreEmitTick] = useState(0);
  const seqRef = useRef(0);
  const hostEpochRef = useRef(makeMatchEpoch());
  const guestEpochRef = useRef<string | null>(null);
  const lastAppliedSeqRef = useRef(0);
  const checkpointRestoringRef = useRef(false);
  const checkedRoomForRestoreRef = useRef<string | null>(null);

  const remoteRef = useRef(remote);
  const getSnapshotRef = useRef(getSnapshot);
  const getSnapshotForSeatRef = useRef(getSnapshotForSeat);
  const applySnapshotRef = useRef(applySnapshot);
  const onGuestIntentRef = useRef(onGuestIntent);
  const getHostCheckpointRef = useRef(getHostCheckpoint);
  const restoreHostCheckpointRef = useRef(restoreHostCheckpoint);

  useEffect(() => {
    remoteRef.current = remote;
    getSnapshotRef.current = getSnapshot;
    getSnapshotForSeatRef.current = getSnapshotForSeat;
    applySnapshotRef.current = applySnapshot;
    onGuestIntentRef.current = onGuestIntent;
    getHostCheckpointRef.current = getHostCheckpoint;
    restoreHostCheckpointRef.current = restoreHostCheckpoint;
  });

  const persistHostCheckpointNow = useCallback(() => {
    const r = remoteRef.current;
    if (!r || r.role !== "host" || !r.roomCode || checkpointRestoringRef.current) return;
    const cpState = getHostCheckpointRef.current
      ? getHostCheckpointRef.current()
      : getSnapshotRef.current();
    saveHostMatchCheckpoint({
      roomCode: r.roomCode,
      gameId,
      matchEpoch: hostEpochRef.current,
      seq: seqRef.current,
      state: cpState,
    });
  }, [gameId]);

  const emitForGuestSeats = useCallback(
    (override?: S | ((seat: SeatNumber | "spectator") => S)) => {
      const r = remoteRef.current;
      if (!r || r.role !== "host") return;
      seqRef.current += 1;
      const seq = seqRef.current;
      const matchEpoch = hostEpochRef.current;

      // Always save Host checkpoint locally even while waiting for Guests to reconnect
      const cpState = getHostCheckpointRef.current
        ? getHostCheckpointRef.current()
        : typeof override !== "function" && override !== undefined
          ? override
          : getSnapshotRef.current();
      if (r.roomCode && !checkpointRestoringRef.current) {
        saveHostMatchCheckpoint({
          roomCode: r.roomCode,
          gameId,
          matchEpoch,
          seq,
          state: cpState,
        });
      }

      if (r.status !== "connected") return;
      const perSeatFn =
        typeof override === "function"
          ? (override as (seat: SeatNumber | "spectator") => S)
          : getSnapshotForSeatRef.current;

      if (perSeatFn) {
        const guestSeats = r.seats.filter((s) => s.seat !== 1 && s.connected);
        // Never leak Seat 2's private view unscoped when no connected guest seats are listed
        if (guestSeats.length === 0) return;
        guestSeats.forEach((s) => {
          const targetRole: SeatNumber | "spectator" = s.seat > maxSeats ? "spectator" : s.seat;
          r.sendPacketToSeat(s.seat, {
            kind: "GAME_STATE",
            gameId,
            seq,
            matchEpoch,
            toSeat: s.seat,
            state: perSeatFn(targetRole),
          });
        });
        return;
      }

      const payload = override !== undefined ? override : getSnapshotRef.current();
      r.sendPacket({
        kind: "GAME_STATE",
        gameId,
        seq,
        matchEpoch,
        state: payload,
      });
    },
    [gameId, maxSeats],
  );

  const pushState = useCallback(
    (override?: S | ((seat: SeatNumber | "spectator") => S)) => {
      emitForGuestSeats(override);
    },
    [emitForGuestSeats],
  );

  const sendIntent = useCallback(
    (action: A) => {
      const r = remoteRef.current;
      if (!r || r.role !== "guest" || r.status !== "connected") return;
      if (r.localSeat > maxSeats) return;
      r.sendPacket({
        kind: "GUEST_INTENT",
        gameId,
        fromSeat: r.localSeat,
        action,
      });
    },
    [gameId, maxSeats],
  );

  const hasRemote = Boolean(remote);
  const remoteRole = remote?.role ?? null;
  const remoteStatus = remote?.status ?? null;
  const remoteLocalSeat = remote?.localSeat ?? 1;
  const remoteRoomCode = remote?.roomCode ?? null;
  const connectedGuestKey = remote
    ? remote.seats
        .filter((s) => s.seat !== 1 && s.connected)
        .map((s) => s.seat)
        .join(",")
    : "";

  // Restore Host match checkpoint on mount after a browser reload (before overwriting)
  useEffect(() => {
    if (!hasRemote || remoteRole !== "host" || !remoteRoomCode) return;
    const key = `${remoteRoomCode}:${gameId}`;
    if (checkedRoomForRestoreRef.current === key) return;
    checkedRoomForRestoreRef.current = key;

    const cp = readHostMatchCheckpoint(remoteRoomCode, gameId);
    if (!cp) {
      persistHostCheckpointNow();
      return;
    }

    checkpointRestoringRef.current = true;
    hostEpochRef.current = cp.matchEpoch;
    seqRef.current = cp.seq;
    const timer = setTimeout(() => {
      if (restoreHostCheckpointRef.current) {
        restoreHostCheckpointRef.current(cp.state);
      } else {
        applySnapshotRef.current(cp.state as S);
      }
      checkpointRestoringRef.current = false;
      // Trigger emit AFTER React commits the restored state & refreshes snapshot refs
      setRestoreEmitTick((t) => t + 1);
    }, 0);
    return () => {
      clearTimeout(timer);
      checkpointRestoringRef.current = false;
    };
  }, [hasRemote, remoteRole, remoteRoomCode, gameId, persistHostCheckpointNow]);

  useEffect(() => {
    if (restoreEmitTick === 0) return;
    emitForGuestSeats();
  }, [restoreEmitTick, emitForGuestSeats]);

  // Subscribe to packets for this game (keyed on stable connection identity so chat/score churn never triggers sync storms)
  useEffect(() => {
    const r = remoteRef.current;
    if (!hasRemote || !r) return;
    const unsub = r.subscribePackets((pkt: RemotePacket) => {
      const curRemote = remoteRef.current;
      if (!curRemote) return;
      if (pkt.kind === "SYNC_REQ" && pkt.gameId === gameId && curRemote.role === "host") {
        if (checkpointRestoringRef.current) return;
        seqRef.current += 1;
        const seq = seqRef.current;
        const matchEpoch = hostEpochRef.current;
        const reqSeat = pkt.fromSeat;
        const perSeatFn = getSnapshotForSeatRef.current;
        if (reqSeat && reqSeat >= 2) {
          const roleArg: SeatNumber | "spectator" = reqSeat > maxSeats ? "spectator" : reqSeat;
          const payload = perSeatFn ? perSeatFn(roleArg) : getSnapshotRef.current();
          curRemote.sendPacketToSeat(reqSeat, {
            kind: "GAME_STATE",
            gameId,
            seq,
            matchEpoch,
            toSeat: reqSeat,
            state: payload,
          });
        } else if (!perSeatFn) {
          const payload = getSnapshotRef.current();
          curRemote.sendPacket({
            kind: "GAME_STATE",
            gameId,
            seq,
            matchEpoch,
            state: payload,
          });
        }
      } else if (pkt.kind === "GAME_STATE" && pkt.gameId === gameId && curRemote.role === "guest") {
        if (pkt.toSeat !== undefined && pkt.toSeat !== curRemote.localSeat) return;
        if (pkt.matchEpoch && pkt.matchEpoch !== guestEpochRef.current) {
          guestEpochRef.current = pkt.matchEpoch;
          lastAppliedSeqRef.current = 0;
        }
        if (
          pkt.seq > lastAppliedSeqRef.current ||
          (pkt.seq === 1 && lastAppliedSeqRef.current === 0)
        ) {
          lastAppliedSeqRef.current = pkt.seq;
          applySnapshotRef.current(pkt.state as S);
        }
      } else if (pkt.kind === "GUEST_INTENT" && pkt.gameId === gameId && curRemote.role === "host") {
        const senderSeat = pkt.fromSeat ?? 2;
        if (senderSeat > maxSeats) return;
        onGuestIntentRef.current(pkt.action as A, senderSeat);
      }
    });

    const retryTimers: ReturnType<typeof setTimeout>[] = [];
    if (remoteRole === "guest" && remoteStatus === "connected") {
      const requestSync = () => {
        const curRemote = remoteRef.current;
        if (!curRemote || curRemote.role !== "guest" || curRemote.status !== "connected") return;
        curRemote.sendPacket({ kind: "SYNC_REQ", gameId, fromSeat: curRemote.localSeat });
      };
      requestSync();
      // Gently retry SYNC_REQ until the first snapshot arrives (recovers from slow dynamic chunk load or Host reload)
      for (const delay of [850, 2200, 4200]) {
        retryTimers.push(
          setTimeout(() => {
            if (lastAppliedSeqRef.current === 0) requestSync();
          }, delay),
        );
      }
    } else if (remoteRole === "host" && remoteStatus === "connected" && !checkpointRestoringRef.current) {
      emitForGuestSeats();
    }

    return () => {
      retryTimers.forEach(clearTimeout);
      unsub();
    };
  }, [hasRemote, remoteRole, remoteStatus, remoteLocalSeat, remoteRoomCode, connectedGuestKey, gameId, maxSeats, emitForGuestSeats]);

  const canActForSeat = useCallback(
    (activeTurnSeat: SeatNumber): boolean => {
      if (!remote) return true;
      if (isSpectator) return false;
      return remote.status === "connected" && activeTurnSeat === remote.localSeat;
    },
    [remote, isSpectator],
  );

  return {
    isRemote,
    isConnected,
    isHost,
    isSpectator,
    localSeat,
    maxSeats,
    pushState,
    sendIntent,
    canActForSeat,
  };
}
