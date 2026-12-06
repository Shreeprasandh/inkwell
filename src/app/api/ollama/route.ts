import { NextResponse } from "next/server";

const OLLAMA_BASE = process.env.OLLAMA_HOST || "http://127.0.0.1:11434";

export async function GET() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${OLLAMA_BASE}/api/tags`, {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timer);

    if (!res.ok) {
      return NextResponse.json({ online: false, models: [] });
    }
    const data = (await res.json()) as {
      models?: Array<{ name: string; details?: { family?: string } }>;
    };
    const models = (data.models ?? [])
      .map((m) => m.name)
      .filter((name) => !name.toLowerCase().includes("embed"));
    return NextResponse.json({ online: true, models });
  } catch {
    return NextResponse.json({ online: false, models: [] });
  }
}

export async function POST(req: Request) {
  try {
    const raw = (await req.json()) as unknown;
    if (!raw || typeof raw !== "object") {
      return NextResponse.json({ ok: false, text: "" }, { status: 400 });
    }
    const body = raw as Record<string, unknown>;
    const model = typeof body.model === "string" && body.model.trim() ? body.model.trim() : "llama3.2:3b";
    const prompt = typeof body.prompt === "string" ? body.prompt.slice(0, 4000) : "";
    const system =
      typeof body.system === "string" && body.system.trim()
        ? body.system.slice(0, 1000)
        : "You are a sharp tabletop rival. Reply in 1 short sentence.";

    if (!prompt) {
      return NextResponse.json({ ok: false, text: "" }, { status: 400 });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    const res = await fetch(`${OLLAMA_BASE}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        system,
        prompt,
        stream: false,
        options: {
          temperature: 0.9,
          top_p: 0.92,
        },
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return NextResponse.json({ ok: false, text: "" }, { status: 502 });
    }
    const data = (await res.json()) as { response?: string };
    return NextResponse.json({ ok: true, text: (data.response ?? "").trim() });
  } catch {
    return NextResponse.json({ ok: false, text: "" }, { status: 503 });
  }
}
