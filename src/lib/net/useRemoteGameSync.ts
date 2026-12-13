"use client";

import { useCallback, useEffect, useRef } from "react";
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

  const seqRef = useRef(0);
  const hostEpochRef = useRef(makeMatchEpoch());
  const guestEpochRef = useRef<string | null>(null);
  const lastAppliedSeqRef = useRef(0);
  const checkpointRestoringRef = useRef(false);
  const checkedRoomForRestoreRef = useRef<string | null>(null);

  const getSnapshotRef = useRef(getSnapshot);
  const getSnapshotForSeatRef = useRef(getSnapshotForSeat);
  const applySnapshotRef = useRef(applySnapshot);
  const onGuestIntentRef = useRef(onGuestIntent);
  const getHostCheckpointRef = useRef(getHostCheckpoint);
  const restoreHostCheckpointRef = useRef(restoreHostCheckpoint);

  useEffect(() => {
    getSnapshotRef.current = getSnapshot;
    getSnapshotForSeatRef.current = getSnapshotForSeat;
    applySnapshotRef.current = applySnapshot;
    onGuestIntentRef.current = onGuestIntent;
    getHostCheckpointRef.current = getHostCheckpoint;
    restoreHostCheckpointRef.current = restoreHostCheckpoint;
  });

  const persistHostCheckpointNow = useCallback(() => {
    if (!remote || remote.role !== "host" || !remote.roomCode || checkpointRestoringRef.current) return;
    const cpState = getHostCheckpointRef.current
      ? getHostCheckpointRef.current()
      : getSnapshotRef.current();
    saveHostMatchCheckpoint({
      roomCode: remote.roomCode,
      gameId,
      matchEpoch: hostEpochRef.current,
      seq: seqRef.current,
      state: cpState,
    });
  }, [remote, gameId]);

  const emitForGuestSeats = useCallback(
    (override?: S | ((seat: SeatNumber | "spectator") => S)) => {
      if (!remote || remote.role !== "host") return;
      seqRef.current += 1;
      const seq = seqRef.current;
      const matchEpoch = hostEpochRef.current;

      // Always save Host checkpoint locally even while waiting for Guests to reconnect
      const cpState = getHostCheckpointRef.current
        ? getHostCheckpointRef.current()
        : typeof override !== "function" && override !== undefined
          ? override
          : getSnapshotRef.current();
      if (remote.roomCode && !checkpointRestoringRef.current) {
        saveHostMatchCheckpoint({
          roomCode: remote.roomCode,
          gameId,
          matchEpoch,
          seq,
          state: cpState,
        });
      }

      if (remote.status !== "connected") return;
      const perSeatFn =
        typeof override === "function"
          ? (override as (seat: SeatNumber | "spectator") => S)
          : getSnapshotForSeatRef.current;

      if (perSeatFn) {
        const guestSeats = remote.seats.filter((s) => s.seat !== 1 && s.connected);
        if (guestSeats.length === 0) {
          remote.sendPacket({
            kind: "GAME_STATE",
            gameId,
            seq,
            matchEpoch,
            state: perSeatFn(2),
          });
          return;
        }
        guestSeats.forEach((s) => {
          const targetRole: SeatNumber | "spectator" = s.seat > maxSeats ? "spectator" : s.seat;
          remote.sendPacketToSeat(s.seat, {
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
      remote.sendPacket({
        kind: "GAME_STATE",
        gameId,
        seq,
        matchEpoch,
        state: payload,
      });
    },
    [remote, gameId, maxSeats],
  );

  const pushState = useCallback(
    (override?: S | ((seat: SeatNumber | "spectator") => S)) => {
      emitForGuestSeats(override);
    },
    [emitForGuestSeats],
  );

  const sendIntent = useCallback(
    (action: A) => {
      if (!remote || remote.role !== "guest" || remote.status !== "connected") return;
      if (remote.localSeat > maxSeats) return;
      remote.sendPacket({
        kind: "GUEST_INTENT",
        gameId,
        fromSeat: remote.localSeat,
        action,
      });
    },
    [remote, gameId, maxSeats],
  );

  // Restore Host match checkpoint on mount after a browser reload (before overwriting)
  useEffect(() => {
    if (!remote || remote.role !== "host" || !remote.roomCode) return;
    const key = `${remote.roomCode}:${gameId}`;
    if (checkedRoomForRestoreRef.current === key) return;
    checkedRoomForRestoreRef.current = key;

    const cp = readHostMatchCheckpoint(remote.roomCode, gameId);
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
      emitForGuestSeats();
    }, 0);
    return () => {
      clearTimeout(timer);
      checkpointRestoringRef.current = false;
    };
  }, [remote, gameId, emitForGuestSeats, persistHostCheckpointNow]);

  // Subscribe to packets for this game
  useEffect(() => {
    if (!remote) return;
    const unsub = remote.subscribePackets((pkt: RemotePacket) => {
      if (pkt.kind === "SYNC_REQ" && pkt.gameId === gameId && remote.role === "host") {
        if (checkpointRestoringRef.current) return;
        seqRef.current += 1;
        const seq = seqRef.current;
        const matchEpoch = hostEpochRef.current;
        const reqSeat = pkt.fromSeat;
        const perSeatFn = getSnapshotForSeatRef.current;
        if (reqSeat && reqSeat >= 2) {
          const roleArg: SeatNumber | "spectator" = reqSeat > maxSeats ? "spectator" : reqSeat;
          const payload = perSeatFn ? perSeatFn(roleArg) : getSnapshotRef.current();
          remote.sendPacketToSeat(reqSeat, {
            kind: "GAME_STATE",
            gameId,
            seq,
            matchEpoch,
            toSeat: reqSeat,
            state: payload,
          });
        } else {
          const payload = perSeatFn ? perSeatFn(2) : getSnapshotRef.current();
          remote.sendPacket({
            kind: "GAME_STATE",
            gameId,
            seq,
            matchEpoch,
            state: payload,
          });
        }
      } else if (pkt.kind === "GAME_STATE" && pkt.gameId === gameId && remote.role === "guest") {
        if (pkt.toSeat !== undefined && pkt.toSeat !== remote.localSeat) return;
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
      } else if (pkt.kind === "GUEST_INTENT" && pkt.gameId === gameId && remote.role === "host") {
        const senderSeat = pkt.fromSeat ?? 2;
        if (senderSeat > maxSeats) return;
        onGuestIntentRef.current(pkt.action as A, senderSeat);
      }
    });

    if (remote.role === "guest" && remote.status === "connected") {
      remote.sendPacket({ kind: "SYNC_REQ", gameId, fromSeat: remote.localSeat });
    } else if (remote.role === "host" && remote.status === "connected" && !checkpointRestoringRef.current) {
      emitForGuestSeats();
    }

    return unsub;
  }, [remote, gameId, maxSeats, emitForGuestSeats]);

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
