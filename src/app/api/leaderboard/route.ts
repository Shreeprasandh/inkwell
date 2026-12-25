import { NextResponse } from "next/server";
import { getUtcDateKey } from "@/lib/games/daily";
import { createAdminSupabaseClient } from "@/lib/supabase/server";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const rawDate = url.searchParams.get("date");
  const dateKey = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : getUtcDateKey();
  const gameId = url.searchParams.get("gameId") || null;

  const admin = createAdminSupabaseClient();
  if (!admin) {
    return NextResponse.json(
      { dateKey, eloTop: [], dailyTop: [] },
      { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } },
    );
  }

  const { data, error } = await admin.rpc("rpc_get_leaderboards", {
    p_date_key: dateKey,
    p_game_id: gameId,
  });

  if (error || !data) {
    return NextResponse.json(
      { dateKey, eloTop: [], dailyTop: [] },
      { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" } },
    );
  }

  return NextResponse.json(
    {
      dateKey,
      eloTop: (data as { eloTop?: unknown[] }).eloTop ?? [],
      dailyTop: (data as { dailyTop?: unknown[] }).dailyTop ?? [],
    },
    { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } },
  );
}
