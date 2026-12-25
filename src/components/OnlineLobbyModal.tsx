"use client";

import { useState } from "react";
import { REMOTE_DUEL_GAMES, type GameId } from "@/lib/ai/types";
import type { PeerRoomController } from "@/lib/net/peerSession";
import { useInkwellPrefs } from "@/lib/games/stats";
import { copyTextWithFallback, triggerHaptic, useIsDesktopApp } from "@/lib/platform/device";
import { PartyPodiumModal } from "@/components/PartyPodiumModal";
import { sfx } from "@/lib/sound/sfx";
import { UiIcon } from "@/components/InkwellIcons";

const QUICK_TAUNTS = ["GG", "GLHF", "NICE!", "OOF", "(>_<)", "REMATCH?"] as const;

interface OnlineLobbyBarProps {
  peerRoom: PeerRoomController;
  onLaunchGame?: (id: GameId) => void;
}

export function OnlineLobbyBar({ peerRoom, onLaunchGame }: OnlineLobbyBarProps) {
  const prefs = useInkwellPrefs();
  const isDesktop = useIsDesktopApp();
  const [joinInput, setJoinInput] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [showChat, setShowChat] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [capacity, setCapacity] = useState<2 | 3 | 4>(4);
  const [quickGame, setQuickGame] = useState<GameId | "ANY">("ANY");
  const [showPodium, setShowPodium] = useState(false);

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

  const copyInviteLink = async () => {
    if (!peerRoom.roomCode || typeof window === "undefined") return;
    sfx.click();
    triggerHaptic(12);
    const isElectronLocal =
      !peerRoom.roomCode.startsWith("LOCAL-") &&
      (window.location.origin.startsWith("file://") ||
        (isDesktop && (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost")));
    const base = isElectronLocal
      ? process.env.NEXT_PUBLIC_APP_URL || "https://playinkwell.vercel.app"
      : window.location.origin;
    const url = `${base.replace(/\/$/, "")}/?room=${encodeURIComponent(peerRoom.roomCode)}`;
    if (await copyTextWithFallback(url)) {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    }
  };

  const connectedCount = peerRoom.seats.filter((s) => s.connected).length;
  const slotsOpen = peerRoom.role === "host" && connectedCount < peerRoom.maxSeats;

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 pt-2 pb-1">
      <div className="border border-[#2e2e2e] bg-[#0a0a0a] px-3 sm:px-4 py-2.5 flex flex-col gap-2 text-xs animate-banner-wipe">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold tracking-[0.16em] px-2 py-0.5 border border-[#2e2e2e] text-[#ededed]">
              {peerRoom.transportMode === "loopback"
                ? `LOCAL LOOPBACK · ${REMOTE_DUEL_GAMES.length} GAMES · 2–4P`
                : peerRoom.transportMode === "relay"
                  ? `GLOBAL RELAY · ${REMOTE_DUEL_GAMES.length} GAMES · 2–4P`
                  : `ONLINE P2P · ${REMOTE_DUEL_GAMES.length} GAMES · 2–4P`}
            </span>
            <span className="text-[#d4d4d4]">
              You: <strong className="text-[#f5c451]">@{prefs.playerName}</strong>
            </span>

            {(peerRoom.status === "hosting" || peerRoom.status === "connected") && peerRoom.roomCode && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[#fde047] font-bold tracking-widest border border-[#854d0e] bg-[#422006]/40 px-2 py-0.5 tabular-nums">
                  ROOM: {peerRoom.roomCode}
                </span>
                <button
                  type="button"
                  onClick={copyRoomCode}
                  className="px-2 py-0.5 text-[10px] border border-[#2e2e2e] text-[#ededed] hover:border-[#f5c451] hover:text-[#f5c451] focus-visible:ring-1 focus-visible:ring-[#f5c451] cursor-pointer"
                >
                  {copiedCode ? "[ ✓ COPIED ]" : "[ COPY CODE ]"}
                </button>
                <button
                  type="button"
                  onClick={copyInviteLink}
                  className="px-2 py-0.5 text-[10px] border border-[#f5c451]/50 text-[#f5c451] hover:bg-[#f5c451]/10 focus-visible:ring-1 focus-visible:ring-[#f5c451] cursor-pointer"
                >
                  {copiedLink ? "[ ✓ LINK COPIED ]" : "[ COPY INVITE LINK ]"}
                </button>
              </div>
            )}

            {peerRoom.status === "connected" && (
              <span className="text-[11px] font-bold text-[#4ade80] border border-[#14532d] bg-[#052e16]/50 px-2 py-0.5 tabular-nums">
                ● {connectedCount}/{peerRoom.maxSeats} SEATED ·{" "}
                {peerRoom.role === "host"
                  ? slotsOpen
                    ? "PICK GAME OR WAIT FOR P3–P4"
                    : "PICK ANY ONLINE GAME"
                  : `SEAT P${peerRoom.localSeat} · WAITING FOR HOST`}
              </span>
            )}

            {peerRoom.status === "hosting" && (
              <span className="text-[11px] text-[#a3a3a3]">Waiting for players to join...</span>
            )}

            {peerRoom.status === "joining" && (
              <span className="text-[11px] text-[#f5c451]">
                Dialing room <strong className="tabular-nums">{peerRoom.roomCode}</strong>...
              </span>
            )}

            {peerRoom.quickMatchStatus === "searching" && (
              <span className="text-[11px] text-[#f5c451] border border-[#854d0e] bg-[#422006]/40 px-2 py-0.5 font-bold inline-flex items-center gap-1.5">
                <UiIcon kind="duel" className="w-3 h-3" />
                <span>SEARCHING GLOBAL QUEUE ({(peerRoom.quickMatchGame || "ANY").toUpperCase()})...</span>
              </span>
            )}

            {peerRoom.quickMatchError && (
              <span className="text-[11px] text-[#fb7185] font-bold">{peerRoom.quickMatchError}</span>
            )}

            {(peerRoom.status === "error" || peerRoom.status === "disconnected") && peerRoom.errorMsg && (
              <span className="text-[11px] text-[#fb7185] font-bold">{peerRoom.errorMsg}</span>
            )}
            {peerRoom.canReconnect && peerRoom.reconnectRoomCode && (
              <span className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    void peerRoom.reconnectRoom();
                  }}
                  className="px-2.5 py-1 text-[10px] font-bold border border-[#f5c451] bg-[#f5c451]/10 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] cursor-pointer"
                >
                  [ ↻ RECONNECT {peerRoom.reconnectRoomCode} ]
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    peerRoom.dismissReconnect();
                  }}
                  className="px-2 py-1 text-[10px] border border-[#2e2e2e] text-[#858585] hover:text-[#ededed] cursor-pointer"
                >
                  [ DISMISS ]
                </button>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {peerRoom.status === "idle" || peerRoom.status === "error" || peerRoom.status === "disconnected" ? (
              <>
                <div className="flex items-center border border-[#242424] bg-[#070707]">
                  {([2, 3, 4] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        sfx.click();
                        setCapacity(n);
                      }}
                      title={`Host up to ${n} players`}
                      className={`px-2 py-1 text-[10px] font-bold cursor-pointer ${
                        capacity === n
                          ? "bg-[#4ade80]/15 text-[#4ade80]"
                          : "text-[#858585] hover:text-[#ededed]"
                      }`}
                    >
                      {n}P
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    sfx.click();
                    peerRoom.hostRoom({ maxSeats: capacity });
                  }}
                  className="px-2.5 py-1 text-[11px] font-bold border border-[#4ade80] text-[#4ade80] hover:bg-[#4ade80]/10 cursor-pointer"
                >
                  [ HOST ROOM ]
                </button>
                <div className="flex items-center border border-[#f5c451]/60 bg-[#070707]">
                  <select
                    aria-label="Quick match game"
                    value={quickGame}
                    onChange={(e) => setQuickGame(e.target.value as GameId | "ANY")}
                    disabled={peerRoom.quickMatchStatus === "searching"}
                    className="px-1.5 py-1 bg-[#070707] text-[10px] font-bold text-[#ededed] focus:outline-none cursor-pointer"
                  >
                    <option value="ANY">ANY DUEL</option>
                    <option value="chess">CHESS</option>
                    <option value="eight-ball">8-BALL</option>
                    <option value="snooker">SNOOKER</option>
                    <option value="carrom">CARROM</option>
                    <option value="ludo">LUDO</option>
                    <option value="metro-business">METRO</option>
                    <option value="connect4">CONNECT 4</option>
                    <option value="battleship">BATTLESHIP</option>
                    <option value="uno">UNO</option>
                    <option value="callbreak">CALLBREAK</option>
                  </select>
                  {peerRoom.quickMatchStatus === "searching" ? (
                    <button
                      type="button"
                      onClick={() => {
                        sfx.click();
                        peerRoom.cancelQuickMatch();
                      }}
                      className="px-2.5 py-1 text-[10px] font-bold border-l border-[#f5c451]/60 text-[#fb7185] hover:bg-[#7f1d1d]/25 cursor-pointer"
                    >
                      [ CANCEL ]
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        sfx.click();
                        peerRoom.findQuickMatch(quickGame);
                      }}
                      className="px-2.5 py-1 text-[10px] font-bold border-l border-[#f5c451]/60 bg-[#f5c451]/12 text-[#f5c451] hover:bg-[#f5c451] hover:text-[#070707] cursor-pointer inline-flex items-center gap-1"
                    >
                      <UiIcon kind="duel" className="w-3 h-3" />
                      <span>QUICK MATCH</span>
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  title="Instant local multi-tab loopback test"
                  onClick={() => {
                    sfx.click();
                    peerRoom.hostRoom({ localLoopback: true, maxSeats: capacity });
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
            ) : peerRoom.role === "host" ? (
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  peerRoom.endRoom();
                }}
                className="px-2.5 py-1.5 sm:py-1 text-[11px] border border-[#7f1d1d] text-[#f87171] hover:bg-[#7f1d1d]/20 cursor-pointer"
              >
                [ END ROOM ]
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  sfx.click();
                  peerRoom.disconnect();
                }}
                className="px-2.5 py-1.5 sm:py-1 text-[11px] border border-[#7f1d1d] text-[#f87171] hover:bg-[#7f1d1d]/20 cursor-pointer"
              >
                [ LEAVE ROOM ]
              </button>
            )}
          </div>
        </div>

        {(peerRoom.status === "hosting" || peerRoom.status === "connected") && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#181818] text-[10px]">
            <span className="text-[#707070] mr-1 tracking-wider">SEATS:</span>
            {Array.from({ length: peerRoom.maxSeats }, (_, i) => {
              const sNum = (i + 1) as 1 | 2 | 3 | 4;
              const entry = peerRoom.seats.find((s) => s.seat === sNum);
              const isMe = peerRoom.localSeat === sNum;
              const canKick = peerRoom.role === "host" && sNum >= 2 && Boolean(entry);
              return (
                <span
                  key={sNum}
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 border tabular-nums ${
                    entry?.connected
                      ? isMe
                        ? "border-[#f5c451]/70 bg-[#f5c451]/10 text-[#f5c451] font-bold"
                        : "border-[#14532d] bg-[#052e16]/40 text-[#4ade80]"
                      : entry && !entry.connected
                        ? "border-[#7f1d1d] text-[#f87171]"
                        : "border-[#242424] text-[#707070]"
                  }`}
                >
                  <span>
                    P{sNum} {entry ? `@${entry.name}${entry.connected ? "" : " (OFFLINE)"}` : "OPEN"}
                  </span>
                  {canKick && (
                    <button
                      type="button"
                      title={`Kick ${entry!.name} from room`}
                      aria-label={`Kick seat ${sNum}`}
                      onClick={() => {
                        sfx.click();
                        peerRoom.kickSeat(sNum);
                      }}
                      className="text-[#f87171] hover:text-white border-l border-[#2e2e2e] pl-1.5 font-bold cursor-pointer"
                    >
                      ×
                    </button>
                  )}
                </span>
              );
            })}
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setShowChat((v) => !v);
              }}
              className={`ml-auto px-2 py-0.5 border text-[10px] cursor-pointer ${
                showChat
                  ? "border-[#f5c451] text-[#f5c451] bg-[#f5c451]/10"
                  : "border-[#2e2e2e] text-[#a3a3a3] hover:text-[#ededed]"
              }`}
            >
              [ CHAT {peerRoom.chatMessages.length > 0 ? `(${peerRoom.chatMessages.length})` : ""} ]
            </button>
          </div>
        )}

        {(peerRoom.status === "hosting" || peerRoom.status === "connected") && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#181818] text-[10px]">
            {peerRoom.partySeries?.active ? (
              <>
                <span className="text-[#f5c451] font-bold tracking-wider">
                  ★ INKWELL Bo{peerRoom.partySeries.bestOf} CUP ·{" "}
                  {peerRoom.partySeries.championSeat
                    ? `CHAMPION: P${peerRoom.partySeries.championSeat}`
                    : `ROUND ${Math.min(peerRoom.partySeries.games.length, peerRoom.partySeries.completedRounds + 1)}/${peerRoom.partySeries.games.length} (${peerRoom.partySeries.games[peerRoom.partySeries.currentIdx]?.toUpperCase()})`}
                </span>
                {peerRoom.role === "host" && !peerRoom.partySeries.championSeat && onLaunchGame && (
                  <button
                    type="button"
                    disabled={peerRoom.status !== "connected"}
                    onClick={() => {
                      sfx.click();
                      const nextGame = peerRoom.advancePartySeries();
                      if (nextGame) onLaunchGame(nextGame);
                    }}
                    className={`px-2 py-0.5 border font-bold cursor-pointer ${
                      peerRoom.status === "connected"
                        ? "border-[#4ade80] bg-[#4ade80]/12 text-[#4ade80] hover:bg-[#4ade80] hover:text-[#070707]"
                        : "border-[#242424] text-[#707070] cursor-not-allowed"
                    }`}
                  >
                    [ ▶ LAUNCH ROUND ]
                  </button>
                )}
                {peerRoom.role === "host" && (
                  <button
                    type="button"
                    onClick={() => {
                      sfx.click();
                      peerRoom.endPartySeries();
                    }}
                    className="px-2 py-0.5 border border-[#2e2e2e] text-[#858585] hover:text-[#f87171] cursor-pointer"
                  >
                    [ END CUP ]
                  </button>
                )}
              </>
            ) : (
              peerRoom.role === "host" && (
                <>
                  <span className="text-[#707070] tracking-wider">PARTY SERIES:</span>
                  <button
                    type="button"
                    onClick={() => {
                      sfx.click();
                      peerRoom.startPartySeries(3);
                    }}
                    className="px-2 py-0.5 border border-[#f5c451]/60 text-[#f5c451] hover:bg-[#f5c451]/12 font-bold cursor-pointer"
                  >
                    [ ★ CUP Bo3 ]
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      sfx.click();
                      peerRoom.startPartySeries(5);
                    }}
                    className="px-2 py-0.5 border border-[#2e2e2e] text-[#a3a3a3] hover:border-[#f5c451] hover:text-[#f5c451] font-bold cursor-pointer"
                  >
                    [ Bo5 ]
                  </button>
                </>
              )
            )}
          </div>
        )}

        {(peerRoom.status === "hosting" || peerRoom.status === "connected") && peerRoom.partyScores.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#181818] text-[10px]">
            <span className="text-[#f5c451] mr-1 tracking-wider font-bold">PARTY STANDINGS:</span>
            {peerRoom.partyScores.map((entry, idx) => (
              <span
                key={entry.playerId}
                className={`px-2 py-0.5 border tabular-nums ${
                  idx === 0
                    ? "border-[#f5c451]/60 bg-[#f5c451]/10 text-[#f5c451] font-bold"
                    : "border-[#242424] text-[#d4d4d4]"
                }`}
              >
                #{idx + 1} P{entry.seat} @{entry.name} · {entry.wins}W · {entry.points}P
              </span>
            ))}
            <button
              type="button"
              onClick={() => {
                sfx.click();
                setShowPodium(true);
              }}
              className="ml-auto px-2 py-0.5 border border-[#f5c451]/70 text-[#f5c451] hover:bg-[#f5c451]/15 font-bold cursor-pointer inline-flex items-center gap-1"
            >
              <UiIcon kind="trophy" className="w-3 h-3" />
              <span>PODIUM</span>
            </button>
          </div>
        )}

        {(peerRoom.status === "hosting" || peerRoom.status === "connected") && showChat && (
          <div className="pt-2 border-t border-[#181818] flex flex-col gap-1.5 text-[11px]">
            {peerRoom.chatMessages.length > 0 && (
              <div className="max-h-24 overflow-y-auto bg-[#070707] border border-[#1f1f1f] px-2.5 py-1.5 space-y-0.5">
                {peerRoom.chatMessages.slice(-6).map((m) => (
                  <div key={m.id} className="text-[11px] tabular-nums">
                    <span className="text-[#f5c451] font-bold">
                      P{m.fromSeat} @{m.fromName}:
                    </span>{" "}
                    <span className="text-[#e5e5e5]">{m.text}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-1">
              {QUICK_TAUNTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => {
                    sfx.click();
                    peerRoom.sendChat(q, true);
                  }}
                  className="px-1.5 py-0.5 text-[10px] border border-[#242424] bg-[#070707] text-[#a3a3a3] hover:border-[#f5c451] hover:text-[#f5c451] cursor-pointer"
                >
                  {q}
                </button>
              ))}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!chatInput.trim()) return;
                  sfx.click();
                  peerRoom.sendChat(chatInput, false);
                  setChatInput("");
                }}
                className="flex items-center gap-1 ml-auto flex-1 min-w-[180px] max-w-xs"
              >
                <input
                  type="text"
                  maxLength={64}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Quick ASCII note..."
                  className="flex-1 min-w-0 px-2 py-0.5 bg-[#070707] border border-[#2e2e2e] text-base sm:text-[11px] text-[#ededed] focus:outline-none focus:border-[#f5c451]"
                />
                <button
                  type="submit"
                  className="px-2 py-0.5 text-[10px] border border-[#2e2e2e] text-[#ededed] hover:border-[#f5c451] cursor-pointer"
                >
                  [ SEND ]
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
      {showPodium && (
        <PartyPodiumModal
          standings={peerRoom.partyScores}
          series={peerRoom.partySeries}
          roomCode={peerRoom.roomCode}
          onClose={() => setShowPodium(false)}
        />
      )}
    </div>
  );
}
