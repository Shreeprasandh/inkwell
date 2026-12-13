declare module "@inkwell/relay-worker" {
  export class InkwellRoom {
    constructor(ctx: unknown, env: unknown);
    fetch(request: Request): Promise<Response>;
    webSocketMessage(ws: unknown, message: string | ArrayBuffer): Promise<void>;
    webSocketClose(ws: unknown, code: number, reason: string): Promise<void>;
    alarm(): Promise<void>;
  }
}
