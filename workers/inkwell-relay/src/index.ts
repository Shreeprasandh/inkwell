import { DurableObject } from "cloudflare:workers";

export interface Env {
  INKWELL_ROOM: DurableObjectNamespace<InkwellRoom>;
  INKWELL_QUEUE: DurableObjectNamespace<MatchmakerQueue>;
  ALLOWED_ORIGINS?: string;
  APP_URL?: string;
}

interface SocketMeta {
  seat: 1 | 2 | 3 | 4;
  role: "host" | "guest";
  playerId: string;
  name: string;
  maxSeats: 2 | 3 | 4;
}

interface RoomMeta {
  hostToken: string;
  hostPlayerId: string;
  maxSeats: 2 | 3 | 4;
  createdAt: number;
  hostDisconnectedAt: number | null;
  ended: boolean;
  seatByPid: Record<string, 2 | 3 | 4>;
  bannedPids: string[];
}

const HEALTH_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Upgrade, Connection",
};

const MAX_PACKET_BYTES = 16_384;
const RATE_LIMIT_WINDOW_MS = 1000;
const RATE_LIMIT_MAX_MSGS = 45;
const RATE_LIMIT_STRIKE_LIMIT = 3;
const UPGRADE_WINDOW_MS = 10_000;
const UPGRADE_MAX_PER_PID = 8;
const MAX_BANNED_PIDS = 64;
const HOST_GRACE_TTL_MS = 120_000;
const ROOM_IDLE_TTL_MS = 1_800_000;
const PREVIEW_HOST_RE = /^inkwell(-[a-z0-9-]+)?\.vercel\.app$/i;
const encoder = new TextEncoder();

export function isAllowedOrigin(origin: string | null, extraOriginsCsv?: string): boolean {
  if (!origin) return true;
  if (origin === "null") return false;
  try {
    const u = new URL(origin);
    const host = u.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1") {
      return true;
    }
    if (
      host === "playinkwell.vercel.app" ||
      PREVIEW_HOST_RE.test(host) ||
      host === "vanguardz.in" ||
      host.endsWith(".vanguardz.in")
    ) {
      return true;
    }
    if (extraOriginsCsv) {
      const extras = extraOriginsCsv
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (extras.some((entry) => host === entry || host.endsWith(`.${entry}`))) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

function buildRoomCorsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Upgrade, Connection",
    Vary: "Origin",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

/**
 * Global WebSocket room relay using Cloudflare Durable Objects + Hibernation API.
 * Enforces DO-stored hostToken auth, 4004 missing-room rejection, 4003 kick/ban,
 * 2-minute host reload grace TTL, clean seat release on voluntary leave,
 * server-stamped sender attribution, and per-seat unicast delivery.
 */
export class InkwellRoom extends DurableObject<Env> {
  private rateMap = new WeakMap<WebSocket, { winStart: number; count: number; strikes: number }>();
  private upgradeMap = new Map<string, number[]>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Edge-level heartbeat auto-response avoids waking the Durable Object or billing DO requests.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("__PING", "__PONG"));
  }

  private async getRoomMeta(): Promise<RoomMeta | null> {
    return (await this.ctx.storage.get<RoomMeta>("roomMeta")) ?? null;
  }

  private async putRoomMeta(meta: RoomMeta): Promise<void> {
    await this.ctx.storage.put("roomMeta", meta);
  }

  private isWithinHostGrace(meta: RoomMeta | null, now = Date.now()): boolean {
    if (!meta || meta.ended) return false;
    if (this.ctx.getWebSockets("seat:1").length > 0) return true;
    return meta.hostDisconnectedAt !== null && now - meta.hostDisconnectedAt <= HOST_GRACE_TTL_MS;
  }

  private acceptRejected(closeCode: number, reason: string): Response {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    server.close(closeCode, reason);
    return new Response(null, { status: 101, webSocket: client });
  }

  private closeAllGuests(code: number, reason: string): void {
    for (const seatNum of [2, 3, 4] as const) {
      for (const sock of this.ctx.getWebSockets(`seat:${seatNum}`)) {
        try {
          sock.close(code, reason);
        } catch {
          // Ignore already-closed socket
        }
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const url = new URL(request.url);
    const rawRole = url.searchParams.get("role");
    if (rawRole !== "host" && rawRole !== "guest") {
      return this.acceptRejected(4000, "BAD_ROLE");
    }
    const reqRole: "host" | "guest" = rawRole;
    const rawPid = (url.searchParams.get("playerId") || "").trim().slice(0, 64);
    const playerId = rawPid || crypto.randomUUID();
    const playerName = (url.searchParams.get("name") || (reqRole === "host" ? "HOST" : "GUEST")).slice(0, 24);
    const hostToken = (url.searchParams.get("hostToken") || "").trim().slice(0, 96);
    const reqMax = Number(url.searchParams.get("maxSeats") || "4");
    const requestedMaxSeats: 2 | 3 | 4 = reqMax === 2 ? 2 : reqMax === 3 ? 3 : 4;

    const now = Date.now();
    // Guard against per-playerId reconnect/upgrade floods
    const recentUpgrades = (this.upgradeMap.get(playerId) ?? []).filter((ts) => now - ts <= UPGRADE_WINDOW_MS);
    if (recentUpgrades.length >= UPGRADE_MAX_PER_PID) {
      return this.acceptRejected(4008, "RATE_LIMITED");
    }
    recentUpgrades.push(now);
    this.upgradeMap.set(playerId, recentUpgrades);
    if (this.upgradeMap.size > 64) {
      const oldestKey = this.upgradeMap.keys().next().value;
      if (oldestKey) this.upgradeMap.delete(oldestKey);
    }

    let roomMeta = await this.getRoomMeta();
    let assignedSeat: 1 | 2 | 3 | 4 | null = null;
    let maxSeats: 2 | 3 | 4 = requestedMaxSeats;

    if (reqRole === "host") {
      const activeExisting = roomMeta && this.isWithinHostGrace(roomMeta, now);
      if (activeExisting && roomMeta) {
        if (hostToken.length < 8 || roomMeta.hostToken !== hostToken) {
          return this.acceptRejected(4006, "HOST_AUTH_FAILED");
        }
        roomMeta.hostDisconnectedAt = null;
        roomMeta.hostPlayerId = playerId;
        maxSeats = roomMeta.maxSeats;
        await this.putRoomMeta(roomMeta);
        await this.ctx.storage.setAlarm(now + ROOM_IDLE_TTL_MS);
      } else {
        if (hostToken.length < 8) {
          return this.acceptRejected(4000, "MISSING_HOST_TOKEN");
        }
        if (roomMeta) {
          this.closeAllGuests(4004, "ROOM_NOT_FOUND");
        }
        roomMeta = {
          hostToken,
          hostPlayerId: playerId,
          maxSeats: requestedMaxSeats,
          createdAt: now,
          hostDisconnectedAt: null,
          ended: false,
          seatByPid: {},
          bannedPids: [],
        };
        maxSeats = requestedMaxSeats;
        await this.putRoomMeta(roomMeta);
        await this.ctx.storage.setAlarm(now + ROOM_IDLE_TTL_MS);
      }

      assignedSeat = 1;
      for (const sock of this.ctx.getWebSockets("seat:1")) {
        try {
          sock.close(4001, "Replaced by newer host connection");
        } catch {
          // Ignore already-closed sockets
        }
      }
    } else {
      if (!roomMeta || !this.isWithinHostGrace(roomMeta, now)) {
        return this.acceptRejected(4004, "ROOM_NOT_FOUND");
      }
      if (roomMeta.bannedPids.includes(playerId)) {
        return this.acceptRejected(4003, "KICKED");
      }

      maxSeats = roomMeta.maxSeats;
      const closingSocks = new Set<WebSocket>();
      const existingByPid = this.ctx.getWebSockets(`pid:${playerId}`);
      for (const sock of existingByPid) {
        closingSocks.add(sock);
        const meta = sock.deserializeAttachment() as SocketMeta | null;
        if (meta && meta.seat >= 2 && meta.seat <= maxSeats) {
          assignedSeat = meta.seat;
        }
        try {
          sock.close(4001, "Reconnected on newer socket");
        } catch {
          // Ignore
        }
      }

      if (!assignedSeat) {
        const rememberedSeat = roomMeta.seatByPid[playerId];
        if (rememberedSeat && rememberedSeat >= 2 && rememberedSeat <= maxSeats) {
          const activeInSeat = this.ctx
            .getWebSockets(`seat:${rememberedSeat}`)
            .filter((s) => !closingSocks.has(s));
          if (activeInSeat.length === 0) {
            assignedSeat = rememberedSeat;
          }
        }
      }

      if (!assignedSeat) {
        for (const candidate of [2, 3, 4] as const) {
          if (candidate > maxSeats) break;
          const activeInSeat = this.ctx
            .getWebSockets(`seat:${candidate}`)
            .filter((s) => !closingSocks.has(s));
          if (activeInSeat.length === 0) {
            assignedSeat = candidate;
            break;
          }
        }
      }

      if (!assignedSeat) {
        return this.acceptRejected(4002, "ROOM_FULL");
      }

      roomMeta.seatByPid[playerId] = assignedSeat as 2 | 3 | 4;
      await this.putRoomMeta(roomMeta);
      if (this.ctx.getWebSockets("seat:1").length > 0) {
        await this.ctx.storage.setAlarm(now + ROOM_IDLE_TTL_MS);
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const meta: SocketMeta = {
      seat: assignedSeat,
      role: reqRole,
      playerId,
      name: playerName,
      maxSeats,
    };
    server.serializeAttachment(meta);
    this.ctx.acceptWebSocket(server, [`seat:${assignedSeat}`, `pid:${playerId}`]);

    try {
      server.send(JSON.stringify({ kind: "__RELAY_PEER_READY", seat: assignedSeat, role: reqRole }));
    } catch {
      // Ignore send errors
    }

    // If Host arrives or reloads while Guests are still in the room, prompt Guests to re-identify once
    if (reqRole === "host") {
      for (const seatNum of [2, 3, 4] as const) {
        for (const peer of this.ctx.getWebSockets(`seat:${seatNum}`)) {
          try {
            peer.send(JSON.stringify({ kind: "__RELAY_HOST_ARRIVED" }));
          } catch {
            // Ignore send errors
          }
        }
      }
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    if (message === "__PING") {
      ws.send("__PONG");
      return;
    }
    if (message.length > MAX_PACKET_BYTES || encoder.encode(message).byteLength > MAX_PACKET_BYTES) return;

    const now = Date.now();
    const rl = this.rateMap.get(ws);
    if (!rl || now - rl.winStart > RATE_LIMIT_WINDOW_MS) {
      // Decay strikes only after a calm period (> 3s without opening a new burst window)
      const prevStrikes = rl ? (now - rl.winStart > RATE_LIMIT_WINDOW_MS * 3 ? Math.max(0, rl.strikes - 1) : rl.strikes) : 0;
      this.rateMap.set(ws, { winStart: now, count: 1, strikes: prevStrikes });
    } else {
      rl.count += 1;
      if (rl.count > RATE_LIMIT_MAX_MSGS) {
        if (rl.count === RATE_LIMIT_MAX_MSGS + 1) {
          rl.strikes += 1;
        }
        if (rl.strikes >= RATE_LIMIT_STRIKE_LIMIT) {
          try {
            ws.close(4008, "RATE_LIMITED");
          } catch {
            // Ignore close failure
          }
        }
        return;
      }
    }

    const sender = ws.deserializeAttachment() as SocketMeta | null;
    if (!sender) return;

    let parsed: Record<string, unknown>;
    try {
      const val = JSON.parse(message) as unknown;
      if (!val || typeof val !== "object" || Array.isArray(val)) return;
      parsed = val as Record<string, unknown>;
    } catch {
      return;
    }

    if (sender.seat === 1 && parsed.kind === "KICK_SEAT") {
      const targetSeat = parsed.seat;
      if (targetSeat === 2 || targetSeat === 3 || targetSeat === 4) {
        const meta = await this.getRoomMeta();
        for (const sock of this.ctx.getWebSockets(`seat:${targetSeat}`)) {
          const guestMeta = sock.deserializeAttachment() as SocketMeta | null;
          if (guestMeta && meta) {
            delete meta.seatByPid[guestMeta.playerId];
            if (!meta.bannedPids.includes(guestMeta.playerId)) {
              meta.bannedPids.push(guestMeta.playerId);
              if (meta.bannedPids.length > MAX_BANNED_PIDS) {
                meta.bannedPids.splice(0, meta.bannedPids.length - MAX_BANNED_PIDS);
              }
            }
          }
          try {
            sock.close(4003, "KICKED");
          } catch {
            // Ignore close failure
          }
        }
        if (meta) {
          await this.putRoomMeta(meta);
        }
      }
      return;
    }

    if (sender.seat === 1 && parsed.kind === "END_ROOM") {
      const meta = await this.getRoomMeta();
      if (meta) {
        meta.ended = true;
        await this.putRoomMeta(meta);
      }
      await this.ctx.storage.deleteAlarm();
      this.closeAllGuests(4005, "ROOM_ENDED");
      try {
        ws.close(1000, "ROOM_ENDED");
      } catch {
        // Ignore
      }
      return;
    }

    // Stamp authoritative sender seat on every packet
    parsed.fromSeat = sender.seat;
    const outbound = JSON.stringify(parsed);

    if (sender.seat === 1) {
      const target = parsed.toSeat;
      if (target === 2 || target === 3 || target === 4) {
        for (const sock of this.ctx.getWebSockets(`seat:${target}`)) {
          try {
            sock.send(outbound);
          } catch {
            // Ignore stale socket
          }
        }
        return;
      }

      for (const seatNum of [2, 3, 4] as const) {
        for (const sock of this.ctx.getWebSockets(`seat:${seatNum}`)) {
          try {
            sock.send(outbound);
          } catch {
            // Ignore stale socket
          }
        }
      }
      return;
    }

    // Guests always route to Host (seat 1)
    for (const hostSock of this.ctx.getWebSockets("seat:1")) {
      try {
        hostSock.send(outbound);
      } catch {
        // Ignore stale socket
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const replyCode = code === 1005 || code === 1006 || code < 1000 ? 1000 : code;
    try {
      ws.close(replyCode, reason);
    } catch {
      // Ignore already-closed socket
    }

    if (
      code === 4000 ||
      code === 4001 ||
      code === 4002 ||
      code === 4003 ||
      code === 4004 ||
      code === 4005 ||
      code === 4006 ||
      code === 4008
    ) {
      return;
    }
    const sender = ws.deserializeAttachment() as SocketMeta | null;
    if (!sender) return;

    const meta = await this.getRoomMeta();
    const cleanReason = (reason || "").trim();

    if (sender.seat === 1) {
      if (this.ctx.getWebSockets("seat:1").some((s) => s !== ws)) {
        return;
      }
      if (code === 1000 && (cleanReason === "VOLUNTARY_LEAVE" || cleanReason === "ROOM_ENDED")) {
        if (meta) {
          meta.ended = true;
          await this.putRoomMeta(meta);
        }
        await this.ctx.storage.deleteAlarm();
        this.closeAllGuests(4005, "ROOM_ENDED");
        return;
      }

      // Transient drop / browser reload -> enter grace window
      if (meta && !meta.ended) {
        meta.hostDisconnectedAt = Date.now();
        await this.putRoomMeta(meta);
        await this.ctx.storage.setAlarm(Date.now() + HOST_GRACE_TTL_MS);
      }

      const offlinePayload = JSON.stringify({
        kind: "SEAT_OFFLINE",
        seat: 1,
        playerId: sender.playerId,
        graceMs: HOST_GRACE_TTL_MS,
      });
      for (const seatNum of [2, 3, 4] as const) {
        for (const sock of this.ctx.getWebSockets(`seat:${seatNum}`)) {
          try {
            sock.send(offlinePayload);
          } catch {
            // Ignore send errors
          }
        }
      }
      return;
    }

    // If this guest already reconnected on a fresh socket for the same seat, do NOT emit a stale LEAVE
    if (this.ctx.getWebSockets(`seat:${sender.seat}`).some((s) => s !== ws)) {
      return;
    }

    const isVoluntary = code === 1000 && cleanReason === "VOLUNTARY_LEAVE";
    if (meta && isVoluntary) {
      delete meta.seatByPid[sender.playerId];
      await this.putRoomMeta(meta);
    }

    const leavePayload = JSON.stringify({
      kind: "LEAVE",
      seat: sender.seat,
      playerId: sender.playerId,
      reason: isVoluntary ? "voluntary" : "disconnect",
    });

    for (const hostSock of this.ctx.getWebSockets("seat:1")) {
      try {
        hostSock.send(leavePayload);
      } catch {
        // Ignore send errors
      }
    }
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const meta = await this.getRoomMeta();
    if (!meta) return;

    const hasHost = this.ctx.getWebSockets("seat:1").length > 0;
    if (!hasHost) {
      if (meta.ended || (meta.hostDisconnectedAt !== null && now - meta.hostDisconnectedAt >= HOST_GRACE_TTL_MS - 1000)) {
        this.closeAllGuests(4004, "ROOM_NOT_FOUND");
        await this.ctx.storage.delete("roomMeta");
        return;
      }
      if (meta.hostDisconnectedAt !== null) {
        await this.ctx.storage.setAlarm(meta.hostDisconnectedAt + HOST_GRACE_TTL_MS);
        return;
      }
    }

    const anySockets = [1, 2, 3, 4].some((s) => this.ctx.getWebSockets(`seat:${s}`).length > 0);
    if (!anySockets && now - meta.createdAt >= ROOM_IDLE_TTL_MS) {
      await this.ctx.storage.delete("roomMeta");
    } else {
      await this.ctx.storage.setAlarm(now + ROOM_IDLE_TTL_MS);
    }
  }
}

interface QueueAttachment {
  playerId: string;
  name: string;
  game: string;
  enqueuedAt: number;
}

const QM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateQuickRoomCode(): string {
  let code = "QM";
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < 4; i++) {
    code += QM_ALPHABET[bytes[i] % QM_ALPHABET.length];
  }
  return code;
}

/**
 * In-memory atomic FIFO Quick-Match Queue (0 DO SQLite writes per queued player).
 * Uses WebSocket Hibernation API + __PING/__PONG auto-response for minimal free-tier cost.
 */
export class MatchmakerQueue extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("__PING", "__PONG"));
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const url = new URL(request.url);
    const rawGame = (url.searchParams.get("game") || "ANY").trim().toLowerCase().slice(0, 32) || "any";
    const playerId = (url.searchParams.get("playerId") || "").trim().slice(0, 64) || crypto.randomUUID();
    const name = (url.searchParams.get("name") || "PLAYER").trim().slice(0, 20) || "PLAYER";

    const existing = this.ctx.getWebSockets();
    const now = Date.now();

    // Purge any stale duplicate socket from the same playerId
    for (const sock of existing) {
      const meta = sock.deserializeAttachment() as QueueAttachment | null;
      if (meta && meta.playerId === playerId) {
        try {
          sock.close(4001, "SUPERSEDED");
        } catch {
          // Ignore already-closed socket
        }
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    // Search compatible active waiter in FIFO order
    let opponentSock: WebSocket | null = null;
    let opponentMeta: QueueAttachment | null = null;
    for (const candidate of this.ctx.getWebSockets()) {
      const meta = candidate.deserializeAttachment() as QueueAttachment | null;
      if (!meta || meta.playerId === playerId) continue;
      if (candidate.readyState !== undefined && candidate.readyState !== 1) continue;
      if (rawGame === "any" || meta.game === "any" || rawGame === meta.game) {
        opponentSock = candidate;
        opponentMeta = meta;
        break;
      }
    }

    this.ctx.acceptWebSocket(server, [`pid:${playerId}`]);
    const myMeta: QueueAttachment = { playerId, name, game: rawGame, enqueuedAt: now };
    server.serializeAttachment(myMeta);

    let paired = false;
    if (opponentSock && opponentMeta) {
      const roomCode = generateQuickRoomCode();
      const hostToken = crypto.randomUUID().replace(/-/g, "");
      const resolvedGame =
        opponentMeta.game !== "any"
          ? opponentMeta.game
          : rawGame !== "any"
            ? rawGame
            : "chess";

      try {
        opponentSock.send(
          JSON.stringify({
            kind: "MATCHED",
            roomCode,
            gameId: resolvedGame,
            role: "host",
            hostToken,
            peerName: name,
          }),
        );
        paired = true;
      } catch {
        // Stale opponent socket died before send; drop it and keep current waiter queued
        try {
          opponentSock.close(1001, "STALE");
        } catch {
          // Ignore
        }
      }

      if (paired) {
        try {
          server.send(
            JSON.stringify({
              kind: "MATCHED",
              roomCode,
              gameId: resolvedGame,
              role: "guest",
              peerName: opponentMeta.name,
            }),
          );
        } catch {
          // Ignore transient send error
        }
        try {
          opponentSock.close(1000, "MATCHED");
        } catch {
          // Ignore
        }
        try {
          server.close(1000, "MATCHED");
        } catch {
          // Ignore
        }
      }
    }

    if (!paired) {
      server.send(
        JSON.stringify({
          kind: "QUEUED",
          gameId: rawGame,
          waitingCount: this.ctx.getWebSockets().length,
        }),
      );
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(_ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    if (message === "__CANCEL") {
      try {
        _ws.close(1000, "CANCELLED");
      } catch {
        // Ignore
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const replyCode = code === 1005 || code === 1006 || code < 1000 ? 1000 : code;
    try {
      ws.close(replyCode, reason);
    } catch {
      // Ignore already closed
    }
  }
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");

    if (request.method === "OPTIONS") {
      if (url.pathname === "/health" || url.pathname === "/") {
        return new Response(null, { status: 204, headers: HEALTH_CORS_HEADERS });
      }
      if (!isAllowedOrigin(origin, env.ALLOWED_ORIGINS)) {
        return new Response("Forbidden origin", { status: 403, headers: { Vary: "Origin" } });
      }
      return new Response(null, { status: 204, headers: buildRoomCorsHeaders(origin) });
    }

    if (url.pathname === "/health" || url.pathname === "/") {
      return Response.json(
        {
          ok: true,
          service: "inkwell-relay",
          edge: "cloudflare-durable-objects",
          maxSeats: 4,
          quickMatch: true,
        },
        { headers: HEALTH_CORS_HEADERS },
      );
    }

    if (!isAllowedOrigin(origin, env.ALLOWED_ORIGINS)) {
      return new Response("Forbidden origin", { status: 403, headers: { Vary: "Origin" } });
    }

    const roomCors = buildRoomCorsHeaders(origin);

    if (url.pathname === "/queue") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426, headers: roomCors });
      }
      const qId = env.INKWELL_QUEUE.idFromName("global-v1");
      return env.INKWELL_QUEUE.get(qId).fetch(request);
    }

    const match = url.pathname.match(/^\/room\/([A-Z0-9-]{4,16})$/i);
    if (!match) {
      return new Response("Not found", { status: 404, headers: roomCors });
    }

    // Reject non-WebSocket HTTP scans and invalid roles at edge before waking any Durable Object
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426, headers: roomCors });
    }
    const role = url.searchParams.get("role");
    if (role !== "host" && role !== "guest") {
      return new Response("Invalid role", { status: 400, headers: roomCors });
    }

    const roomCode = match[1].toUpperCase();
    const id = env.INKWELL_ROOM.idFromName(roomCode);
    const stub = env.INKWELL_ROOM.get(id);
    return stub.fetch(request);
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    const base = (env.APP_URL || "https://playinkwell.vercel.app").replace(/\/$/, "");
    await fetch(`${base}/api/leaderboard`).catch(() => {});
  },
};

export default worker;
