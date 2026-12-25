declare module "@inkwell/relay-worker" {
  export function isAllowedOrigin(origin: string | null, extraOriginsCsv?: string): boolean;
  export class InkwellRoom {
    constructor(ctx: unknown, env: unknown);
    fetch(request: Request): Promise<Response>;
    webSocketMessage(ws: unknown, message: string | ArrayBuffer): Promise<void>;
    webSocketClose(ws: unknown, code: number, reason: string): Promise<void>;
    alarm(): Promise<void>;
  }
  export class MatchmakerQueue {
    constructor(ctx: unknown, env: unknown);
    fetch(request: Request): Promise<Response>;
    webSocketMessage(ws: unknown, message: string | ArrayBuffer): Promise<void>;
    webSocketClose(ws: unknown, code: number, reason: string): Promise<void>;
  }
  const worker: {
    fetch(request: Request, env: unknown): Promise<Response>;
    scheduled(controller: unknown, env: unknown): Promise<void>;
  };
  export default worker;
}
