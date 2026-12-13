import { DurableObject } from "cloudflare:workers";

export interface Env {
  INKWELL_ROOM: DurableObjectNamespace<InkwellRoom>;
}

interface SocketMeta {
  seat: 1 | 2 | 3 | 4;
  role: "host" | "guest";
  playerId: string;
  name: string;
  maxSeats: 2 | 3 | 4;
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Upgrade, Connection",
};

const MAX_PACKET_BYTES = 16_384;
const RATE_LIMIT_WINDOW_MS = 1000;
const RATE_LIMIT_MAX_MSGS = 45;

function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return true;
  if (origin === "null") return true;
  try {
    const u = new URL(origin);
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "::1") {
      return true;
    }
    if (
      u.hostname === "playinkwell.vercel.app" ||
      u.hostname.endsWith(".vercel.app") ||
      u.hostname === "vanguardz.in" ||
      u.hostname.endsWith(".vanguardz.in") ||
      u.hostname.endsWith(".workers.dev")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Global WebSocket room relay using Cloudflare Durable Objects + Hibernation API.
 * Supports 2-4 seated players (Host = seat 1, Guests = seats 2..4) over port 443 WSS
 * with server-stamped sender attribution, per-seat targeted delivery, and playerId reconnects.
 */
export class InkwellRoom extends DurableObject<Env> {
  private rateMap = new WeakMap<WebSocket, { winStart: number; count: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Edge-level heartbeat auto-response avoids waking the Durable Object or billing DO requests.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("__PING", "__PONG"));
  }

  private getEffectiveMaxSeats(): 2 | 3 | 4 {
    const hostSockets = this.ctx.getWebSockets("seat:1");
    for (const sock of hostSockets) {
      const meta = sock.deserializeAttachment() as SocketMeta | null;
      if (meta && (meta.maxSeats === 2 || meta.maxSeats === 3 || meta.maxSeats === 4)) {
        return meta.maxSeats;
      }
    }
    return 4;
  }

  private acceptRejected(closeCode: number, reason: string): Response {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    server.close(closeCode, reason);
    return new Response(null, { status: 101, webSocket: client });
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const reqRole = url.searchParams.get("role") === "guest" ? "guest" : "host";
    const rawPid = (url.searchParams.get("playerId") || "").trim().slice(0, 64);
    const playerId = rawPid || crypto.randomUUID();
    const playerName = (url.searchParams.get("name") || (reqRole === "host" ? "HOST" : "GUEST")).slice(0, 24);
    const reqMax = Number(url.searchParams.get("maxSeats") || "4");
    const requestedMaxSeats: 2 | 3 | 4 = reqMax === 2 ? 2 : reqMax === 3 ? 3 : 4;

    let assignedSeat: 1 | 2 | 3 | 4 | null = null;
    const maxSeats = reqRole === "host" ? requestedMaxSeats : this.getEffectiveMaxSeats();

    if (reqRole === "host") {
      assignedSeat = 1;
      for (const sock of this.ctx.getWebSockets("seat:1")) {
        try {
          sock.close(4001, "Replaced by newer host connection");
        } catch {
          // Ignore already-closed sockets
        }
      }
    } else {
      // Reclaim existing guest seat if same playerId reconnects
      const existingByPid = this.ctx.getWebSockets(`pid:${playerId}`);
      for (const sock of existingByPid) {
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
        for (const candidate of [2, 3, 4] as const) {
          if (candidate > maxSeats) break;
          if (this.ctx.getWebSockets(`seat:${candidate}`).length === 0) {
            assignedSeat = candidate;
            break;
          }
        }
      }

      if (!assignedSeat) {
        return this.acceptRejected(4002, "ROOM_FULL");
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

    // If Host arrives after Guests were already waiting in the room, prompt Guests to re-identify once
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
    if (message.length > MAX_PACKET_BYTES) return;

    const now = Date.now();
    const rl = this.rateMap.get(ws);
    if (!rl || now - rl.winStart > RATE_LIMIT_WINDOW_MS) {
      this.rateMap.set(ws, { winStart: now, count: 1 });
    } else {
      rl.count += 1;
      if (rl.count > RATE_LIMIT_MAX_MSGS) return;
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

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    if (code === 4001 || code === 4002) return;
    const sender = ws.deserializeAttachment() as SocketMeta | null;
    if (!sender) return;

    const leavePayload = JSON.stringify({
      kind: "LEAVE",
      seat: sender.seat,
      playerId: sender.playerId,
    });

    if (sender.seat === 1) {
      for (const seatNum of [2, 3, 4] as const) {
        for (const sock of this.ctx.getWebSockets(`seat:${seatNum}`)) {
          try {
            sock.send(leavePayload);
          } catch {
            // Ignore send errors
          }
        }
      }
      return;
    }

    for (const hostSock of this.ctx.getWebSockets("seat:1")) {
      try {
        hostSock.send(leavePayload);
      } catch {
        // Ignore send errors
      }
    }
  }
}

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);
    if (url.pathname === "/health" || url.pathname === "/") {
      return Response.json(
        { ok: true, service: "inkwell-relay", edge: "cloudflare-durable-objects", maxSeats: 4 },
        { headers: CORS_HEADERS },
      );
    }

    const origin = request.headers.get("Origin");
    if (!isAllowedOrigin(origin)) {
      return new Response("Forbidden origin", { status: 403, headers: CORS_HEADERS });
    }

    const match = url.pathname.match(/^\/room\/([A-Z0-9-]{4,16})$/i);
    if (!match) {
      return new Response("Not found", { status: 404, headers: CORS_HEADERS });
    }

    const roomCode = match[1].toUpperCase();
    const id = env.INKWELL_ROOM.idFromName(roomCode);
    const stub = env.INKWELL_ROOM.get(id);
    return stub.fetch(request);
  },
};

export default worker;
