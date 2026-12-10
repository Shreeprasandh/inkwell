"use client";

import { useCallback, useEffect, useRef } from "react";
import type { GameId, RemotePacket, RemoteSession } from "@/lib/ai/types";

interface UseRemoteGameSyncOptions<S, A> {
  gameId: GameId;
  remote?: RemoteSession;
  getSnapshot: () => S;
  applySnapshot: (state: S) => void;
  onGuestIntent: (action: A) => void;
}

/**
 * Shared Host-Authoritative state synchronization hook for 2-player network duels.
 *   - Host (`localSeat === 1`) executes moves/RNG, broadcasts monotonic snapshots.
 *   - Guest (`localSeat === 2`) sends action intents to Host and hydrates Host snapshots.
 */
export function useRemoteGameSync<S, A>({
  gameId,
  remote,
  getSnapshot,
  applySnapshot,
  onGuestIntent,
}: UseRemoteGameSyncOptions<S, A>) {
  const isRemote = Boolean(remote);
  const isConnected = Boolean(remote && remote.status === "connected");
  const isHost = !remote || remote.role === "host";
  const localSeat: 1 | 2 = remote?.localSeat ?? 1;

  const seqRef = useRef(0);
  const lastAppliedSeqRef = useRef(0);

  const getSnapshotRef = useRef(getSnapshot);
  const applySnapshotRef = useRef(applySnapshot);
  const onGuestIntentRef = useRef(onGuestIntent);

  useEffect(() => {
    getSnapshotRef.current = getSnapshot;
    applySnapshotRef.current = applySnapshot;
    onGuestIntentRef.current = onGuestIntent;
  });

  const pushState = useCallback(
    (overrideState?: S) => {
      if (!remote || remote.role !== "host" || remote.status !== "connected") return;
      seqRef.current += 1;
      const payload = overrideState ?? getSnapshotRef.current();
      remote.sendPacket({
        kind: "GAME_STATE",
        gameId,
        seq: seqRef.current,
        state: payload,
      });
    },
    [remote, gameId],
  );

  const sendIntent = useCallback(
    (action: A) => {
      if (!remote || remote.role !== "guest" || remote.status !== "connected") return;
      remote.sendPacket({
        kind: "GUEST_INTENT",
        gameId,
        action,
      });
    },
    [remote, gameId],
  );

  // Subscribe to packets for this game
  useEffect(() => {
    if (!remote) return;
    const unsub = remote.subscribePackets((pkt: RemotePacket) => {
      if (pkt.kind === "SYNC_REQ" && pkt.gameId === gameId && remote.role === "host") {
        seqRef.current += 1;
        remote.sendPacket({
          kind: "GAME_STATE",
          gameId,
          seq: seqRef.current,
          state: getSnapshotRef.current(),
        });
      } else if (pkt.kind === "GAME_STATE" && pkt.gameId === gameId && remote.role === "guest") {
        if (
          pkt.seq > lastAppliedSeqRef.current ||
          (pkt.seq === 1 && lastAppliedSeqRef.current === 0)
        ) {
          lastAppliedSeqRef.current = pkt.seq;
          applySnapshotRef.current(pkt.state as S);
        }
      } else if (pkt.kind === "GUEST_INTENT" && pkt.gameId === gameId && remote.role === "host") {
        onGuestIntentRef.current(pkt.action as A);
      }
    });

    if (remote.role === "guest" && remote.status === "connected") {
      remote.sendPacket({ kind: "SYNC_REQ", gameId });
    } else if (remote.role === "host" && remote.status === "connected") {
      seqRef.current += 1;
      remote.sendPacket({
        kind: "GAME_STATE",
        gameId,
        seq: seqRef.current,
        state: getSnapshotRef.current(),
      });
    }

    return unsub;
  }, [remote, gameId]);

  const canActForSeat = useCallback(
    (activeTurnSeat: 1 | 2): boolean => {
      if (!remote) return true;
      return remote.status === "connected" && activeTurnSeat === remote.localSeat;
    },
    [remote],
  );

  return {
    isRemote,
    isConnected,
    isHost,
    localSeat,
    pushState,
    sendIntent,
    canActForSeat,
  };
}
