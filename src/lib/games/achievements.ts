import type { DailyStats, GameStatsMap } from "@/lib/games/stats";

export interface InkwellBadge {
  id: string;
  glyph: string;
  title: string;
  desc: string;
  unlocked: boolean;
  progress: string;
}

export function computeEarnedBadges(
  stats: GameStatsMap,
  daily: DailyStats,
): InkwellBadge[] {
  let wins = 0;
  let played = 0;
  let distinctPlayed = 0;
  let maxStreak = 0;

  for (const entry of Object.values(stats)) {
    if (!entry) continue;
    if (entry.played > 0) distinctPlayed += 1;
    wins += entry.wins;
    played += entry.played;
    if (entry.bestStreak > maxStreak) maxStreak = entry.bestStreak;
  }

  return [
    {
      id: "first-win",
      glyph: "✦",
      title: "FIRST SPARK",
      desc: "Claim your first Inkwell victory",
      unlocked: wins >= 1,
      progress: `${Math.min(1, wins)}/1`,
    },
    {
      id: "regular",
      glyph: "◈",
      title: "ARCADE REGULAR",
      desc: "Complete 10 total matches",
      unlocked: played >= 10,
      progress: `${Math.min(10, played)}/10`,
    },
    {
      id: "parlor-shark",
      glyph: "♠",
      title: "PARLOR SHARK",
      desc: "Earn 25 total victories",
      unlocked: wins >= 25,
      progress: `${Math.min(25, wins)}/25`,
    },
    {
      id: "hot-hand",
      glyph: "★",
      title: "HOT HAND",
      desc: "Reach a 5-game win streak in one title",
      unlocked: maxStreak >= 5,
      progress: `${Math.min(5, maxStreak)}/5`,
    },
    {
      id: "daily-devotee",
      glyph: "☀",
      title: "DAILY DEVOTEE",
      desc: "Hold a 3-day Daily Challenge streak",
      unlocked: daily.bestStreak >= 3,
      progress: `${Math.min(3, daily.bestStreak)}/3`,
    },
    {
      id: "explorer",
      glyph: "▤",
      title: "CARTRIDGE EXPLORER",
      desc: "Play 10 different Inkwell cartridges",
      unlocked: distinctPlayed >= 10,
      progress: `${Math.min(10, distinctPlayed)}/10`,
    },
    {
      id: "collector",
      glyph: "⑧",
      title: "GRAND COLLECTOR",
      desc: "Play 25 different Inkwell cartridges",
      unlocked: distinctPlayed >= 25,
      progress: `${Math.min(25, distinctPlayed)}/25`,
    },
    {
      id: "centurion",
      glyph: "♛",
      title: "CENTURION",
      desc: "Complete 100 total arcade matches",
      unlocked: played >= 100,
      progress: `${Math.min(100, played)}/100`,
    },
  ];
}
