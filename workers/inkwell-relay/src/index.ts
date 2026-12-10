import { DurableObject } from "cloudflare:workers";

export interface Env {
  INKWELL_ROOM: DurableObjectNamespace<InkwellRoom>;
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Upgrade, Connection",
};

/**
 * Global WebSocket room relay using Cloudflare Durable Objects + Hibernation API.
 * Keeps up to 2 seats ("host" and "guest") connected globally over port 443 WSS
 * without exposing players' IP addresses or failing behind cellular CGNAT/symmetric NAT.
 */
export class InkwellRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Edge-level heartbeat auto-response avoids waking the Durable Object or billing DO requests.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("__PING", "__PONG"));
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const role = url.searchParams.get("role") === "guest" ? "guest" : "host";
    const existing = this.ctx.getWebSockets(role);
    for (const sock of existing) {
      try {
        sock.close(4001, "Replaced by newer connection");
      } catch {
        // Ignore already-closed sockets
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [role]);

    const otherRole = role === "host" ? "guest" : "host";
    const peers = this.ctx.getWebSockets(otherRole);
    if (peers.length > 0) {
      server.send(JSON.stringify({ kind: "__RELAY_PEER_READY", role: otherRole }));
      for (const peer of peers) {
        try {
          peer.send(JSON.stringify({ kind: "__RELAY_PEER_READY", role }));
        } catch {
          // Ignore send errors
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

    const tags = this.ctx.getTags(ws);
    const senderRole = tags[0] === "guest" ? "guest" : "host";
    const targetRole = senderRole === "host" ? "guest" : "host";
    const targets = this.ctx.getWebSockets(targetRole);
    for (const target of targets) {
      try {
        target.send(message);
      } catch {
        // Ignore stale socket
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    const tags = this.ctx.getTags(ws);
    const senderRole = tags[0] === "guest" ? "guest" : "host";
    const targetRole = senderRole === "host" ? "guest" : "host";
    if (code !== 4001) {
      for (const target of this.ctx.getWebSockets(targetRole)) {
        try {
          target.send(JSON.stringify({ kind: "LEAVE" }));
        } catch {
          // Ignore send errors
        }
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
        { ok: true, service: "inkwell-relay", edge: "cloudflare-durable-objects" },
        { headers: CORS_HEADERS },
      );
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
