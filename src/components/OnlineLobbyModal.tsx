"use client";

import { useState } from "react";
import type { PeerRoomController } from "@/lib/net/peerSession";
import { useInkwellPrefs } from "@/lib/games/stats";
import { copyTextWithFallback, triggerHaptic } from "@/lib/platform/device";
import { sfx } from "@/lib/sound/sfx";

interface OnlineLobbyBarProps {
  peerRoom: PeerRoomController;
}

export function OnlineLobbyBar({ peerRoom }: OnlineLobbyBarProps) {
  const prefs = useInkwellPrefs();
  const [joinInput, setJoinInput] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);

  const copyRoomCode = async () => {
    if (!peerRoom.roomCode) return;
    sfx.click();
    triggerHaptic(12);
    const ok = await copyTextWithFallback(peerRoom.roomCode);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1600);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 pt-2 pb-1">
      <div className="border border-[#2e2e2e] bg-[#0a0a0a] px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs animate-banner-wipe">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-bold tracking-[0.16em] px-2 py-0.5 border border-[#2e2e2e] text-[#ededed]">
            {peerRoom.transportMode === "relay" ? "GLOBAL RELAY · 12 DUELS" : "ONLINE P2P · 12 DUELS"}
          </span>
          <span className="text-[#d4d4d4]">
            You: <strong className="text-[#f5c451]">@{prefs.playerName}</strong>
          </span>

          {peerRoom.status === "connected" && (
            <span className="text-[11px] font-bold text-[#4ade80] border border-[#14532d] bg-[#052e16]/50 px-2 py-0.5 tabular-nums">
              ● LINKED TO @{peerRoom.peerName || (peerRoom.role === "host" ? "GUEST" : "HOST")} (
              {peerRoom.role === "host" ? "PICK ANY ONLINE GAME TO LAUNCH BOTH!" : "WAITING FOR HOST TO PICK GAME"}
              )
            </span>
          )}

          {peerRoom.status === "hosting" && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-[#fde047] font-bold tracking-widest border border-[#854d0e] bg-[#422006]/40 px-2 py-0.5 tabular-nums">
                ROOM: {peerRoom.roomCode}
              </span>
              <button
                type="button"
                onClick={copyRoomCode}
                className="px-2 py-0.5 text-[10px] border border-[#2e2e2e] text-[#ededed] hover:border-[#f5c451] hover:text-[#f5c451] cursor-pointer"
              >
                {copiedCode ? "[ ✓ COPIED ]" : "[ COPY CODE ]"}
              </button>
              <span className="text-[11px] text-[#a3a3a3]">Waiting for friend to join...</span>
            </div>
          )}

          {peerRoom.status === "joining" && (
            <span className="text-[11px] text-[#f5c451]">
              Dialing room <strong className="tabular-nums">{peerRoom.roomCode}</strong>...
            </span>
          )}

          {(peerRoom.status === "error" || peerRoom.status === "disconnected") && peerRoom.errorMsg && (
            <span className="text-[11px] text-[#fb7185] font-bold">{peerRoom.errorMsg}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {peerRoom.status === "idle" || peerRoom.status === "error" || peerRoom.status === "disconnected" ? (
            <>
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  peerRoom.hostRoom();
                }}
                className="px-2.5 py-1 text-[11px] font-bold border border-[#4ade80] text-[#4ade80] hover:bg-[#4ade80]/10 cursor-pointer"
              >
                [ HOST ROOM ]
              </button>
              <button
                type="button"
                title="Instant local same-machine two-tab loopback test"
                onClick={() => {
                  sfx.click();
                  peerRoom.hostRoom({ localLoopback: true });
                }}
                className="px-2 py-1 text-[10px] border border-[#2e2e2e] text-[#858585] hover:text-[#ededed] cursor-pointer"
              >
                [ LOCAL LOOPBACK ]
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  sfx.click();
                  peerRoom.joinRoom(joinInput);
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  aria-label="Room code"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
                  placeholder="CODE (e.g. K7M4P2)"
                  className="w-36 sm:w-40 px-2 py-1 bg-[#070707] border border-[#2e2e2e] text-base sm:text-xs text-[#f2f2f2] uppercase placeholder:text-[#707070] focus:outline-none focus:border-[#f5c451]"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1 text-[11px] font-bold border border-[#ededed] text-[#ededed] hover:bg-white/10 cursor-pointer"
                >
                  [ JOIN ]
                </button>
              </form>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                sfx.click();
                peerRoom.disconnect();
              }}
              className="px-2.5 py-1 text-[11px] border border-[#7f1d1d] text-[#f87171] hover:bg-[#7f1d1d]/20 cursor-pointer"
            >
              [ DISCONNECT ]
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
