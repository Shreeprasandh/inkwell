import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => {
  type CloseListener = (ev: { code: number; reason: string }) => void;
  type MessageListener = (ev: { data: string }) => void;

  class MockSocket {
    accepted = false;
    closed: { code: number; reason: string } | null = null;
    sent: string[] = [];
    tags: string[] = [];
    attachment: unknown = null;
    peer: MockSocket | null = null;
    private closeListeners: CloseListener[] = [];
    private messageListeners: MessageListener[] = [];

    accept() {
      this.accepted = true;
    }

    send(data: string) {
      this.sent.push(data);
      if (this.peer) {
        for (const cb of this.peer.messageListeners) {
          cb({ data });
        }
      }
    }

    close(code = 1000, reason = "") {
      if (this.closed) return;
      this.closed = { code, reason };
      for (const cb of this.closeListeners) {
        cb({ code, reason });
      }
    }

    serializeAttachment(meta: unknown) {
      this.attachment = meta;
    }

    deserializeAttachment() {
      return this.attachment;
    }

    addEventListener(type: string, cb: CloseListener | MessageListener) {
      if (type === "close") this.closeListeners.push(cb as CloseListener);
      if (type === "message") this.messageListeners.push(cb as MessageListener);
    }
  }

  class MockResponse {
    status: number;
    webSocket?: MockSocket;
    headers: Map<string, string>;
    body: unknown;

    constructor(body: unknown, init?: { status?: number; webSocket?: MockSocket; headers?: Record<string, string> }) {
      this.body = body;
      this.status = init?.status ?? 200;
      this.webSocket = init?.webSocket;
      this.headers = new Map(Object.entries(init?.headers ?? {}));
    }
  }

  return { MockSocket, MockResponse };
});

vi.stubGlobal("WebSocketRequestResponsePair", class {
  constructor(public request: string, public response: string) {}
});

vi.stubGlobal("WebSocketPair", function MockWebSocketPair(this: { 0: unknown; 1: unknown }) {
  const client = new hoisted.MockSocket();
  const server = new hoisted.MockSocket();
  client.peer = server;
  server.peer = client;
  this[0] = client;
  this[1] = server;
});

vi.stubGlobal("Response", hoisted.MockResponse);

import worker, { InkwellRoom, isAllowedOrigin, MatchmakerQueue } from "@inkwell/relay-worker";
import { getMaxRemoteSeats } from "@/lib/ai/types";
import { GAMES } from "@/lib/games/registry";

function createMockRoom() {
  const kv = new Map<string, unknown>();
  const sockets: Array<{ ws: InstanceType<typeof hoisted.MockSocket>; tags: string[] }> = [];
  let alarmAt: number | null = null;

  const ctx = {
    setWebSocketAutoResponse: vi.fn(),
    storage: {
      get: vi.fn(async (k: string) => kv.get(k)),
      put: vi.fn(async (k: string, v: unknown) => {
        kv.set(k, structuredClone(v));
      }),
      delete: vi.fn(async (k: string) => kv.delete(k)),
      setAlarm: vi.fn(async (ts: number) => {
        alarmAt = ts;
      }),
      deleteAlarm: vi.fn(async () => {
        alarmAt = null;
      }),
    },
    acceptWebSocket: vi.fn((ws: InstanceType<typeof hoisted.MockSocket>, tags: string[]) => {
      ws.tags = tags;
      sockets.push({ ws, tags });
    }),
    getWebSockets: vi.fn((tag?: string) => {
      return sockets
        .filter((s) => !s.ws.closed && (!tag || s.tags.includes(tag)))
        .map((s) => s.ws);
    }),
  };

  const room = new InkwellRoom(ctx as never, {} as never);

  const connect = async (params: Record<string, string>) => {
    const q = new URLSearchParams(params).toString();
    const res = (await room.fetch(
      new Request(`https://relay.test/room/AB12CD?${q}`, {
        headers: { Upgrade: "websocket" },
      }),
    )) as unknown as { status: number; webSocket: InstanceType<typeof hoisted.MockSocket> };

    const client = res.webSocket;
    const server = client.peer!;
    return { res, client, server };
  };

  return { room, kv, ctx, connect, getAlarmAt: () => alarmAt };
}

describe("Cloudflare InkwellRoom relay lifecycle & security", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects guests joining non-existent rooms with 4004 ROOM_NOT_FOUND", async () => {
    const { connect } = createMockRoom();
    const { server } = await connect({ role: "guest", playerId: "INK-G1", name: "GUEST" });
    expect(server.closed).toEqual({ code: 4004, reason: "ROOM_NOT_FOUND" });
  });

  it("enforces hostToken auth (4006) and supports 2-minute host reload grace recovery", async () => {
    const { room, connect } = createMockRoom();

    const host1 = await connect({
      role: "host",
      playerId: "INK-H1",
      name: "HOST",
      hostToken: "token-host-001",
      maxSeats: "4",
    });
    expect(host1.server.closed).toBeNull();

    const guest1 = await connect({ role: "guest", playerId: "INK-G1", name: "ALICE" });
    expect(guest1.server.closed).toBeNull();
    expect(JSON.parse(guest1.server.sent[0])).toMatchObject({ kind: "__RELAY_PEER_READY", seat: 2 });

    // Attacker tries to hijack seat 1 with wrong hostToken while host is offline/reloading
    await room.webSocketClose(host1.server as never, 1001, "reload");
    host1.server.closed = { code: 1001, reason: "reload" };
    expect(JSON.parse(guest1.server.sent.at(-1)!)).toMatchObject({ kind: "SEAT_OFFLINE", seat: 1 });

    const hijack = await connect({
      role: "host",
      playerId: "INK-EVIL",
      name: "EVIL",
      hostToken: "wrong-token-999",
    });
    expect(hijack.server.closed).toEqual({ code: 4006, reason: "HOST_AUTH_FAILED" });

    const hijackNoToken = await connect({
      role: "host",
      playerId: "INK-EVIL2",
      name: "EVIL2",
    });
    expect(hijackNoToken.server.closed).toEqual({ code: 4006, reason: "HOST_AUTH_FAILED" });

    // Original host reconnects with valid token and prompts existing guests
    const host2 = await connect({
      role: "host",
      playerId: "INK-H1",
      name: "HOST",
      hostToken: "token-host-001",
    });
    expect(host2.server.closed).toBeNull();
    expect(JSON.parse(guest1.server.sent.at(-1)!)).toMatchObject({ kind: "__RELAY_HOST_ARRIVED" });
  });

  it("stamps authoritative fromSeat, enforces room capacity (4002), kick/ban (4003), and voluntary leave reclaim", async () => {
    const { room, connect } = createMockRoom();
    const host = await connect({
      role: "host",
      playerId: "INK-H1",
      name: "HOST",
      hostToken: "token-host-002",
      maxSeats: "2",
    });

    const g1 = await connect({ role: "guest", playerId: "INK-G1", name: "BOB" });
    expect(g1.server.closed).toBeNull();

    // 3rd player exceeds maxSeats=2 -> 4002 ROOM_FULL
    const gFull = await connect({ role: "guest", playerId: "INK-G2", name: "CAROL" });
    expect(gFull.server.closed).toEqual({ code: 4002, reason: "ROOM_FULL" });

    // Guest cannot spoof fromSeat=1
    await room.webSocketMessage(
      g1.server as never,
      JSON.stringify({ kind: "CHAT", text: "HI", fromSeat: 1, ts: 1 }),
    );
    expect(JSON.parse(host.server.sent.at(-1)!).fromSeat).toBe(2);

    // Voluntary leave releases seat for CAROL
    await room.webSocketClose(g1.server as never, 1000, "VOLUNTARY_LEAVE");
    g1.server.closed = { code: 1000, reason: "VOLUNTARY_LEAVE" };
    expect(JSON.parse(host.server.sent.at(-1)!)).toMatchObject({
      kind: "LEAVE",
      seat: 2,
      reason: "voluntary",
    });

    const g2 = await connect({ role: "guest", playerId: "INK-G2", name: "CAROL" });
    expect(g2.server.closed).toBeNull();

    // Host kicks seat 2 (CAROL) -> 4003 KICKED and permanently banned from this room
    await room.webSocketMessage(
      host.server as never,
      JSON.stringify({ kind: "KICK_SEAT", seat: 2 }),
    );
    expect(g2.server.closed).toEqual({ code: 4003, reason: "KICKED" });

    const g2Retry = await connect({ role: "guest", playerId: "INK-G2", name: "CAROL" });
    expect(g2Retry.server.closed).toEqual({ code: 4003, reason: "KICKED" });

    // Host ends room -> guests get 4005 and room closes cleanly for new joins (4004)
    const g3 = await connect({ role: "guest", playerId: "INK-G3", name: "DAVE" });
    expect(g3.server.closed).toBeNull();
    await room.webSocketMessage(host.server as never, JSON.stringify({ kind: "END_ROOM" }));
    expect(g3.server.closed).toEqual({ code: 4005, reason: "ROOM_ENDED" });

    const afterEnd = await connect({ role: "guest", playerId: "INK-G4", name: "EVE" });
    expect(afterEnd.server.closed).toEqual({ code: 4004, reason: "ROOM_NOT_FOUND" });
  });

  it("ignores stale guest socket close after the guest already reconnected on a fresh socket", async () => {
    const { room, connect } = createMockRoom();
    const host = await connect({
      role: "host",
      playerId: "INK-H1",
      name: "HOST",
      hostToken: "token-host-003",
      maxSeats: "4",
    });

    const gOld = await connect({ role: "guest", playerId: "INK-G1", name: "ALICE" });
    expect(gOld.server.closed).toBeNull();
    const hostMsgsBefore = host.server.sent.length;

    // Guest rapidly reconnects on a new WebSocket before old socket close event completes
    const gNew = await connect({ role: "guest", playerId: "INK-G1", name: "ALICE" });
    expect(gNew.server.closed).toBeNull();

    // Old socket fires a delayed browser-reload close (1001) -> MUST NOT emit stale LEAVE to Host
    await room.webSocketClose(gOld.server as never, 1001, "Going Away");
    const newHostMsgs = host.server.sent.slice(hostMsgsBefore).map((raw) => JSON.parse(raw));
    expect(newHostMsgs.some((m) => m.kind === "LEAVE")).toBe(false);
  });

  it("keeps PARTY_4P_GAMES (getMaxRemoteSeats) 100% aligned with registry maxRemoteSeats across all games", () => {
    for (const g of GAMES) {
      const expected = g.maxRemoteSeats ?? 2;
      expect(getMaxRemoteSeats(g.id), `Mismatch for game "${g.id}"`).toBe(expected);
    }
    expect(getMaxRemoteSeats("bingo")).toBe(4);
    expect(getMaxRemoteSeats("ludo")).toBe(4);
    expect(getMaxRemoteSeats("carrom")).toBe(4);
  });

  it("enforces strict origin allowlist, rejects un-tokenized new rooms (4000), pre-DO scans, and flood bursts (4008)", async () => {
    expect(isAllowedOrigin("https://playinkwell.vercel.app")).toBe(true);
    expect(isAllowedOrigin("https://inkwell-git-feat-abc.vercel.app")).toBe(true);
    expect(isAllowedOrigin("https://vanguardz.in")).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:49211")).toBe(true);
    expect(isAllowedOrigin("http://localhost:3000")).toBe(true);
    expect(isAllowedOrigin("null")).toBe(false);
    expect(isAllowedOrigin("https://evil-app.vercel.app")).toBe(false);
    expect(isAllowedOrigin("https://other.workers.dev")).toBe(false);
    expect(isAllowedOrigin("https://custom.example.com", "custom.example.com")).toBe(true);

    // Pre-DO scan protection: non-WebSocket HTTP GET to /room/ABCD returns 426 without invoking DO
    const getRoom = vi.fn();
    const scanRes = (await worker.fetch(
      new Request("https://relay.test/room/ABCD?role=host", {
        headers: { Origin: "https://playinkwell.vercel.app" },
      }),
      { INKWELL_ROOM: { idFromName: vi.fn(), get: getRoom } } as never,
    )) as unknown as { status: number; headers: Map<string, string> };
    expect(scanRes.status).toBe(426);
    expect(getRoom).not.toHaveBeenCalled();

    // New host without hostToken is rejected cleanly (no legacy fallback)
    const { room, connect } = createMockRoom();
    const noTok = await connect({ role: "host", playerId: "INK-H-NEW", name: "HOST" });
    expect(noTok.server.closed).toEqual({ code: 4000, reason: "MISSING_HOST_TOKEN" });

    // Flood burst across 3 rate windows closes abusive socket with 4008 RATE_LIMITED
    const host = await connect({
      role: "host",
      playerId: "INK-H-OK",
      name: "HOST",
      hostToken: "token-host-flood",
      maxSeats: "2",
    });
    const guest = await connect({ role: "guest", playerId: "INK-G-SPAM", name: "SPAM" });
    const fakeNow = vi.spyOn(Date, "now");
    let t = 1_000_000;
    for (let win = 0; win < 3; win++) {
      fakeNow.mockReturnValue(t);
      for (let i = 0; i < 47; i++) {
        await room.webSocketMessage(
          guest.server as never,
          JSON.stringify({ kind: "CHAT", text: "x", ts: i }),
        );
      }
      t += 1500;
    }
    expect(guest.server.closed).toEqual({ code: 4008, reason: "RATE_LIMITED" });
    expect(host.server.closed).toBeNull();
  });

  it("pairs two distinct players in MatchmakerQueue DO into a tokenized QM room and cleans queue sockets", async () => {
    const sockets: Array<{ ws: InstanceType<typeof hoisted.MockSocket>; tags: string[] }> = [];
    const ctx = {
      setWebSocketAutoResponse: vi.fn(),
      acceptWebSocket: vi.fn((ws: InstanceType<typeof hoisted.MockSocket>, tags: string[]) => {
        ws.tags = tags;
        sockets.push({ ws, tags });
      }),
      getWebSockets: vi.fn(() => sockets.filter((s) => !s.ws.closed).map((s) => s.ws)),
    };
    const q = new MatchmakerQueue(ctx as never, {} as never);

    const r1 = (await q.fetch(
      new Request("https://relay.test/queue?game=chess&playerId=INK-P1&name=ALPHA", {
        headers: { Upgrade: "websocket" },
      }),
    )) as unknown as { status: number; webSocket: InstanceType<typeof hoisted.MockSocket> };
    expect(r1.status).toBe(101);
    const s1 = r1.webSocket.peer!;
    expect(JSON.parse(s1.sent[0])).toMatchObject({ kind: "QUEUED", gameId: "chess" });

    // Second player queues with game=any -> pairs immediately into QMxxxx room on chess
    const r2 = (await q.fetch(
      new Request("https://relay.test/queue?game=any&playerId=INK-P2&name=BETA", {
        headers: { Upgrade: "websocket" },
      }),
    )) as unknown as { status: number; webSocket: InstanceType<typeof hoisted.MockSocket> };
    expect(r2.status).toBe(101);
    const s2 = r2.webSocket.peer!;

    const msg1 = JSON.parse(s1.sent.at(-1)!);
    const msg2 = JSON.parse(s2.sent.at(-1)!);
    expect(msg1).toMatchObject({ kind: "MATCHED", gameId: "chess", role: "host", peerName: "BETA" });
    expect(msg1.roomCode).toMatch(/^QM[A-Z2-9]{4}$/);
    expect(typeof msg1.hostToken).toBe("string");
    expect(msg2).toMatchObject({ kind: "MATCHED", roomCode: msg1.roomCode, gameId: "chess", role: "guest", peerName: "ALPHA" });
    expect(s1.closed).toEqual({ code: 1000, reason: "MATCHED" });
    expect(s2.closed).toEqual({ code: 1000, reason: "MATCHED" });
  });
});
