declare module "@inkwell/relay-worker" {
  export function isAllowedOrigin(origin: string | null, extraOriginsCsv?: string): boolean;
  export class InkwellRoom {
    constructor(ctx: unknown, env: unknown);
    fetch(request: Request): Promise<Response>;
    webSocketMessage(ws: unknown, message: string | ArrayBuffer): Promise<void>;
    webSocketClose(ws: unknown, code: number, reason: string): Promise<void>;
    alarm(): Promise<void>;
  }
  const worker: {
    fetch(request: Request, env: unknown): Promise<Response>;
  };
  export default worker;
}
