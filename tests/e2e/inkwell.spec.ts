import { expect, test, type Page } from "@playwright/test";

async function hostLoopbackRoom(page: Page, maxSeats: 2 | 3 | 4 = 4): Promise<string> {
  await page.goto("/");
  await page.getByRole("button", { name: /ONLINE P2P/i }).click();
  await page.getByRole("button", { name: `${maxSeats}P`, exact: true }).click();
  await page.getByRole("button", { name: "[ LOCAL LOOPBACK ]" }).click();

  const roomBadge = page.getByText(/ROOM:\s*LOCAL-[A-Z0-9]+/);
  await expect(roomBadge).toBeVisible();
  const txt = await roomBadge.innerText();
  const m = txt.match(/ROOM:\s*(LOCAL-[A-Z0-9]+)/);
  if (!m) throw new Error(`Failed to extract loopback room code from "${txt}"`);
  return m[1];
}

test.describe("Inkwell Multi-Tab Multiplayer, Lifecycle & Solo Modes", () => {
  test("4-player LOCAL- loopback sync, invite link URL scrub, quick chat, and tab reload recovery", async ({
    context,
  }) => {
    const host = await context.newPage();
    const roomCode = await hostLoopbackRoom(host, 4);

    // P2 joins via ?room= invite URL (verifying auto-join & URL scrub)
    const p2 = await context.newPage();
    await p2.goto(`/?room=${roomCode}`);
    await expect(p2.getByText(`ROOM: ${roomCode}`)).toBeVisible();
    await expect(p2).toHaveURL(/\/$/);

    // P3 & P4 join manually via code input
    const p3 = await context.newPage();
    await p3.goto("/");
    await p3.getByRole("button", { name: /ONLINE P2P/i }).click();
    await p3.getByLabel("Room code").fill(roomCode);
    await p3.getByRole("button", { name: "[ JOIN ]" }).click();

    const p4 = await context.newPage();
    await p4.goto("/");
    await p4.getByRole("button", { name: /ONLINE P2P/i }).click();
    await p4.getByLabel("Room code").fill(roomCode);
    await p4.getByRole("button", { name: "[ JOIN ]" }).click();

    await expect(host.getByText(/● 4\/4 SEATED/)).toBeVisible();
    await expect(p2.getByText(/SEAT P2 · WAITING FOR HOST/)).toBeVisible();
    await expect(p3.getByText(/SEAT P3 · WAITING FOR HOST/)).toBeVisible();
    await expect(p4.getByText(/SEAT P4 · WAITING FOR HOST/)).toBeVisible();

    // Host launches 4P game (LAST CARD / Uno)
    await host.getByRole("button", { name: /LAST CARD.*Wild \+4/i }).click();

    for (const tab of [host, p2, p3, p4]) {
      await expect(tab.locator("header").getByText("LAST CARD")).toBeVisible();
      await expect(tab.getByText(`ROOM: ${roomCode}`)).toBeVisible();
    }

    // P2 sends a quick chat taunt -> Host receives it live in-match
    await p2.getByRole("button", { name: "[ CHAT ]" }).click();
    await p2.getByRole("button", { name: "GG", exact: true }).click();
    await expect(host.getByText(/: GG$/)).toBeVisible();

    // P2 reloads mid-match and automatically recovers into Seat P2 of LAST CARD
    await p2.reload();
    await expect(p2.locator("header").getByText("LAST CARD")).toBeVisible();
    await expect(p2.getByText(/P2 @/)).toBeVisible();

    // Cleanly end room from Host
    await host.getByRole("button", { name: "× End Room" }).click();
    await expect(host.getByRole("button", { name: "[ HOST ROOM ]" })).toBeVisible();
    await expect(host.getByRole("button", { name: /QUICK MATCH/i }).first()).toBeVisible();
    await context.close();
  });

  test("2P Spectator gating in 3P room, Host Kick ban enforcement, and Voluntary Leave seat release", async ({
    context,
  }) => {
    const host = await context.newPage();
    const roomCode = await hostLoopbackRoom(host, 3);

    const p2 = await context.newPage();
    await p2.goto(`/?room=${roomCode}`);
    const p3 = await context.newPage();
    await p3.goto(`/?room=${roomCode}`);

    await expect(host.getByText(/● 3\/3 SEATED/)).toBeVisible();

    // Launch 2P-max Chess -> Seat 3 automatically becomes a Spectator
    await host.getByRole("button", { name: /CHESS.*Royal Obsidian/i }).click();
    await expect(host.locator("header").getByText("CHESS")).toBeVisible();
    await expect(p3.getByText(/SPECTATOR · P3/)).toBeVisible();

    // Host returns to lobby via ← Inkwell -> Guests follow
    await host.getByRole("button", { name: "← Inkwell" }).click();
    await expect(host.getByRole("button", { name: /ONLINE P2P/i })).toBeVisible();
    await expect(p2.getByText(`ROOM: ${roomCode}`)).toBeVisible();

    // Host kicks Seat 2 -> banned from rejoining
    await host.getByRole("button", { name: "Kick seat 2" }).click();
    await expect(p2.getByText("You were kicked from the room by the host.")).toBeVisible();
    await expect(host.getByText("P2 OPEN")).toBeVisible();

    await p2.goto(`/?room=${roomCode}`);
    await expect(p2.getByText("You were kicked from the room by the host.")).toBeVisible();

    // Seat 3 voluntarily leaves and clears reload persistence
    await p3.getByRole("button", { name: "[ LEAVE ROOM ]" }).click();
    await expect(host.getByText("Waiting for players to join...")).toBeVisible();
    await expect(host.getByText("P3 OPEN")).toBeVisible();
    await p3.reload();
    await expect(p3.getByRole("button", { name: /ONLINE P2P/i })).toBeVisible();

    await host.getByRole("button", { name: "[ END ROOM ]" }).click();
    await context.close();
  });

  test("Rejects non-existent or ended room (4004) without entering empty lobby", async ({
    page,
  }) => {
    await page.routeWebSocket("**/room/**", (ws) => {
      ws.close({ code: 4004, reason: "ROOM_NOT_FOUND" });
    });

    await page.goto("/?room=GONE99");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText(/Room "GONE99" does not exist or (has ended|host is offline)\./)).toBeVisible();
    await expect(page.getByRole("button", { name: "[ HOST ROOM ]" })).toBeVisible();
  });

  test("Daily Challenge strip and Score-Duel URL seed determinism & exit scrub", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByText(/Daily Challenge/i).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /SEED ALL/i })).toBeVisible();

    await page.goto("/?game=game2048&seed=DUEL77&target=120&by=RIVAL");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("header").getByText("2048")).toBeVisible();
    await expect(page.getByText(/SCORE DUEL VS @RIVAL · SEED: DUEL77/)).toBeVisible();
    await expect(page.getByText(/TARGET: 120 PTS/)).toBeVisible();

    const gridCells = page.locator(".grid.grid-cols-4 > div");
    await expect(gridCells).toHaveCount(16);
    const initialBoard = await gridCells.allInnerTexts();

    // Retrying the seed deals the exact same starting board
    await page.getByRole("button", { name: "↻ Retry Seed" }).click();
    const retriedBoard = await gridCells.allInnerTexts();
    expect(retriedBoard).toEqual(initialBoard);

    // Exiting cleanly returns to Launcher and reload stays on Launcher
    await page.getByRole("button", { name: "← Inkwell" }).click();
    await expect(page.getByText(/Daily Challenge/i).first()).toBeVisible();
    await page.reload();
    await expect(page.getByText(/Daily Challenge/i).first()).toBeVisible();
  });

  test("Rules modal Escape close & Downloads modal offline GitHub API fallback", async ({
    page,
  }) => {
    await page.route("https://api.github.com/repos/Shreeprasandh/inkwell/releases/latest", (route) =>
      route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ message: "rate limit" }) }),
    );

    await page.goto("/");
    await page.getByRole("banner").getByRole("button", { name: "Rules", exact: true }).click();
    await expect(page.getByRole("dialog", { name: /Inkwell Rules Manual/i })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: /Inkwell Rules Manual/i })).toHaveCount(0);

    await page.getByRole("banner").getByRole("button", { name: "Downloads", exact: true }).click();
    await expect(
      page.getByText(/GITHUB RELEASES API RATE-LIMITED OR OFFLINE/i),
    ).toBeVisible();
    await expect(page.getByText("xattr -cr /Applications/Inkwell.app")).toBeVisible();
  });

  test("Metro Business launches, inspects property deeds, rolls dice, and syncs 2P online loopback", async ({
    context,
  }) => {
    const host = await context.newPage();
    const roomCode = await hostLoopbackRoom(host, 2);

    const p2 = await context.newPage();
    await p2.goto(`/?room=${roomCode}`);
    await expect(host.getByText(/● 2\/2 SEATED/)).toBeVisible();

    await host.getByRole("button", { name: /METRO BUSINESS.*24-Tile/i }).click();
    await expect(host.locator("header").getByText("METRO BUSINESS")).toBeVisible();
    await expect(p2.locator("header").getByText("METRO BUSINESS")).toBeVisible();

    // Tap SOVEREIGN TWR tile -> verifies upgraded Deed Certificate & return button
    await host.locator('button[title^="SOVEREIGN TWR"]').click();
    await expect(host.getByRole("button", { name: "RETURN TO EXCHANGE FLOOR" })).toBeVisible();
    await expect(host.getByText("SOVEREIGN TWR").first()).toBeVisible();
    await host.getByRole("button", { name: "RETURN TO EXCHANGE FLOOR" }).click();

    // Switch city map to NEO TOKYO and verify tile syncs cleanly
    await host.getByRole("button", { name: "NEO TOKYO" }).click();
    await expect(host.locator('button[title^="IMPERIAL CROWN"]')).toBeVisible();
    await expect(p2.locator('button[title^="IMPERIAL CROWN"]')).toBeVisible();

    // Roll dice on Host -> resolves turn cleanly (may buy/end turn or pass turn on card/lockup) and syncs to P2
    await host.getByRole("button", { name: /ROLL DICE/i }).click();
    await expect(
      host.getByText(/BUY \$|AUCTION|END TURN|ROLL DOUBLES|PAY \$|BANKRUPT|ACCEPT|P2 TURN|SUBPOENA|WARRANT/i).first(),
    ).toBeVisible({ timeout: 8000 });
    await expect(p2.getByText(/R1\/20/).first()).toBeVisible();

    await host.getByRole("button", { name: "× End Room" }).click();
    await context.close();
  });

  test("Snooker launches, toggles 6-Red/15-Red, executes cue strike physics, and syncs 2P loopback", async ({
    context,
  }) => {
    const host = await context.newPage();
    const roomCode = await hostLoopbackRoom(host, 2);

    const p2 = await context.newPage();
    await p2.goto(`/?room=${roomCode}`);
    await expect(host.getByText(/● 2\/2 SEATED/)).toBeVisible();

    await host.getByRole("button", { name: /SNOOKER.*15-Red & 6-Red/i }).click();
    await expect(host.locator("header").getByText("SNOOKER")).toBeVisible();
    await expect(p2.locator("header").getByText("SNOOKER")).toBeVisible();

    // Switch preset pre-shot to 15-red and verify 15 REDS indicator
    await host.getByRole("button", { name: "15-red", exact: true }).click();
    await expect(host.getByText(/15 REDS/)).toBeVisible();

    // Shoot via Space -> physics plays out -> updates post-break status & syncs to P2
    await host.keyboard.press("Space");
    await expect(p2.getByText(/TURN|SAFE|FOUL|ON RED|NOMINATE/i).first()).toBeVisible({ timeout: 10_000 });

    await host.getByRole("button", { name: "× End Room" }).click();
    await context.close();
  });

  test("launches Eight-Ball Pool canvas, ghost aim, strike slider, and Space break cleanly", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    await page.goto("/");
    const card = page.getByRole("button", { name: /EIGHT-BALL.*Solids, Stripes & Call-Pocket/i });
    await expect(card).toBeVisible();
    await card.click();

    await expect(page.getByText(/OPEN BREAK|YOUR TURN|SOLIDS/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("canvas[aria-label='Eight-Ball Pool canvas']")).toBeVisible();
    await expect(page.getByRole("slider", { name: /Pool cue strike power slider/i })).toBeVisible();

    await page.keyboard.press("Space");
    await expect(page.getByText(/SHOOTS|SHOOT|TURN|SOLIDS|STRIPES|OPEN TABLE|FOUL|RE-RACKED/i).first()).toBeVisible({ timeout: 10_000 });
    expect(consoleErrors).toEqual([]);
  });

  test("launches Carrom board, switches 4P 2v2 mode, executes Striker break, and syncs cleanly", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    await page.goto("/");
    const card = page.getByRole("button", { name: /CARROM.*2v2 Strike/i });
    await expect(card).toBeVisible();
    await card.click();

    await expect(page.getByText(/CLASSIC CARROM|2V2 CLASSIC/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("canvas[aria-label='Carrom board canvas']")).toBeVisible();
    await page.getByRole("button", { name: "4P", exact: true }).click();
    await expect(page.getByText(/2V2 CLASSIC|WHITE TEAM/i).first()).toBeVisible();

    await page.keyboard.press("Space");
    await expect(page.getByText(/STRIKES|STRIKE|TURN|POCKETS|FOUL/i).first()).toBeVisible({ timeout: 10_000 });
    expect(consoleErrors).toEqual([]);
  });

  test("launches Five Dice & 501 Darts stages, rolls/throws cleanly with zero console errors", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    await page.goto("/");
    await page.getByRole("button", { name: /FIVE DICE.*3-Roll Hold/i }).click();
    await expect(page.getByText("ROUND 1/13", { exact: true })).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press("Space");
    await expect(page.getByText(/2 ROLLS LEFT|1 ROLL LEFT|PICK A CATEGORY/i).first()).toBeVisible({ timeout: 8_000 });
    await page.getByRole("button", { name: "← Inkwell" }).click();

    await page.getByRole("button", { name: /501 DARTS.*Double-Out/i }).click();
    await expect(page.locator("canvas[aria-label='501 Bristle Dartboard canvas']")).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press("Space");
    await expect(page.getByText(/1D · 3DA|HIT |BUST/i).first()).toBeVisible({ timeout: 8_000 });
    expect(consoleErrors).toEqual([]);
  });

  test("launches Callbreak & Texas Hold'em tables, bids/checks, and renders zero console errors", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    await page.goto("/");
    await page.getByRole("button", { name: /CALLBREAK.*Spade Trump/i }).click();
    await expect(page.getByText(/YOUR HAND \(13 CARDS\)/)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "3", exact: true }).first().click();
    await expect(page.getByText(/BID 3|TRICKS: 0\/3/i).first()).toBeVisible({ timeout: 8_000 });
    await page.getByRole("button", { name: "← Inkwell" }).click();

    await page.getByRole("button", { name: /TEXAS HOLD'EM.*No-Limit/i }).click();
    await expect(page.getByText(/HAND #1 · BLINDS 10\/20/)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/POT \$30/)).toBeVisible();
    await page.getByRole("button", { name: /CHECK|CALL/i }).first().click();
    await expect(page.getByText(/FLOP|CHECK|CALL|TURN/i).first()).toBeVisible({ timeout: 8_000 });
    expect(consoleErrors).toEqual([]);
  });

  test("launches Striker Hockey, Word Clusters & Solitaire cleanly with zero console errors", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    await page.goto("/");
    await page.getByRole("button", { name: /STRIKER HOCKEY.*60Hz Air Table/i }).click();
    await expect(page.locator("canvas[aria-label='Striker Hockey ice rink canvas']")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "← Inkwell" }).click();

    await page.getByRole("button", { name: /WORD CLUSTERS.*4×4 Connections/i }).click();
    await expect(page.getByText(/MISTAKES LEFT:/)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: /SHUFFLE/i }).click();
    await page.getByRole("button", { name: "← Inkwell" }).click();

    await page.getByRole("button", { name: /SOLITAIRE.*Klondike Draw/i }).click();
    await expect(page.getByText(/DRAW-1/).first()).toBeVisible({ timeout: 10_000 });
    expect(consoleErrors).toEqual([]);
  });

  test("opens Passport, Obsidian Shop with COMING SOON real-money packs disabled, Bounties & Leaderboard cleanly", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    await page.goto("/");
    await page.getByRole("button", { name: "◈ Shop" }).click();
    const dialog = page.getByRole("dialog", { name: /Inkwell Passport and Obsidian Shop/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("CRIMSON VELVET")).toBeVisible();
    await expect(dialog.getByText("SOLAR FLARE FX")).toBeVisible();
    await expect(dialog.getByText("TACTILE KEYSWITCH SFX")).toBeVisible();

    await dialog.getByRole("button", { name: "Preview", exact: true }).first().click();
    await expect(dialog.getByText(/Previewing CRIMSON VELVET/i)).toBeVisible();

    await dialog.getByRole("button", { name: /^Sets/i }).click();
    await expect(dialog.getByText("PARLOR ROYALE COLLECTION")).toBeVisible();

    await dialog.getByRole("button", { name: "Gem Packs", exact: true }).click();
    const comingSoonBtns = dialog.getByRole("button", { name: /Coming Soon/i });
    await expect(comingSoonBtns).toHaveCount(3);
    await expect(comingSoonBtns.first()).toBeDisabled();

    await dialog.getByRole("button", { name: "Quests", exact: true }).click();
    await expect(dialog.getByText("TRIPLE VICTORY")).toBeVisible();

    await dialog.getByRole("button", { name: "Season", exact: true }).click();
    await expect(dialog.getByText(/Season Pass/i)).toBeVisible();

    await dialog.getByRole("button", { name: "Friends", exact: true }).click();
    await expect(dialog.getByText("Friends", { exact: true }).first()).toBeVisible();

    await dialog.getByRole("button", { name: "Ranks", exact: true }).click();
    await expect(dialog.getByText(/Global Leaderboards/i)).toBeVisible();

    await dialog.getByRole("button", { name: "Profile", exact: true }).click();
    await expect(dialog.getByRole("button", { name: /Continue with Google/i })).toBeVisible();

    // Free Themes & Audio works instantaneously for both Guest and Signed-In sessions
    await dialog.getByRole("button", { name: "EMERALD FELT", exact: true }).click();
    await expect(dialog.getByText(/Table: EMERALD FELT/i)).toBeVisible();
    await expect(dialog.getByRole("button", { name: /✓ EMERALD FELT/i })).toBeVisible();
    await dialog.getByRole("button", { name: "Reset Defaults", exact: true }).click();
    await expect(dialog.getByText(/Table: OBSIDIAN/i)).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Verify top-bar Quests & Ranks shortcut icons open directly to Quests & Leaderboards
    await page.getByRole("button", { name: "Quests", exact: true }).click();
    await expect(dialog.getByText(/Weekly Quests/i)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: "Ranks", exact: true }).click();
    await expect(dialog.getByText(/Global Leaderboards/i)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    expect(consoleErrors).toEqual([]);
  });

  test("keeps Launcher and in-game top navbars aligned with zero horizontal overflow across 375px–1280px", async ({ page }) => {
    const viewports = [
      { width: 375, height: 812 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1280, height: 800 },
    ] as const;

    await page.goto("/");
    await expect(page.locator("header h1")).toBeVisible();

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `Launcher horizontal overflow at ${vp.width}px`).toBeLessThanOrEqual(0);

      const clippedButtons = await page.evaluate(() => {
        const vw = window.innerWidth;
        return Array.from(document.querySelectorAll("header button"))
          .map((btn) => {
            const r = btn.getBoundingClientRect();
            return { text: btn.textContent?.trim(), left: r.left, right: r.right, width: r.width };
          })
          .filter((b) => b.width > 0 && (b.left < 0 || b.right > vw + 1));
      });
      expect(clippedButtons, `Launcher clipped buttons at ${vp.width}px`).toEqual([]);
    }

    // Verify in-game header geometry across viewports too
    await page.locator("main .grid").getByText("CHESS", { exact: true }).first().click();
    await expect(page.locator("header").getByText("CHESS", { exact: true })).toBeVisible({ timeout: 10_000 });

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `GameShell horizontal overflow at ${vp.width}px`).toBeLessThanOrEqual(0);

      const clippedButtons = await page.evaluate(() => {
        const vw = window.innerWidth;
        return Array.from(document.querySelectorAll("header button"))
          .map((btn) => {
            const r = btn.getBoundingClientRect();
            return { text: btn.textContent?.trim(), left: r.left, right: r.right, width: r.width };
          })
          .filter((b) => b.width > 0 && (b.left < 0 || b.right > vw + 1));
      });
      expect(clippedButtons, `GameShell clipped buttons at ${vp.width}px`).toEqual([]);
    }
  });

  test("renders Founder account (kaizzcer@gmail.com) with ∞ Gems, all-items unlocked & Founder Crest controls", async ({
    page,
  }) => {
    await page.route("**/api/passport", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          configured: true,
          signedIn: true,
          schemaReady: true,
          isFounder: true,
          weekKey: "2026-W52",
          monthKey: "2026-12",
          userEmail: "kaizzcer@gmail.com",
          profile: {
            id: "founder-uid",
            handle: "KAIZZCER",
            public_code: "INK-F7E5",
            signet: "♔",
            equipped_felt: "gilded_obsidian",
            equipped_fx: "solar_flare",
            equipped_frame: "founder_crest",
            equipped_title: "FOUNDER",
            equipped_sound_pack: "parlor_wood",
            is_founder: true,
            gems_balance: 60,
            elo_rating: 1200,
            ranked_wins: 0,
            ranked_losses: 0,
            ranked_draws: 0,
            total_wins: 1,
            total_played: 2,
            daily_streak: 3,
            best_daily_streak: 3,
            last_daily_date: "2026-12-26",
            last_shield_date: null,
            extra_shields: 0,
            guest_migrated_at: "2026-12-25T18:55:06Z",
          },
          inventory: [],
          claimedBounties: [],
          bountyProgress: {},
          seasonXp: 120,
          seasonTier: 1,
          claimedSeasonTiers: [],
          friends: [],
          incomingFriendRequests: [
            {
              friendId: "req-1",
              handle: "CODE",
              publicCode: "INK-A46A",
              signet: "◈",
              equippedFrame: "default",
              equippedTitle: null,
              eloRating: 1200,
              rankedWins: 0,
              totalWins: 0,
              dailyStreak: 0,
              isFounder: false,
              gemsBalance: 0,
            },
          ],
          outgoingFriendRequests: [],
          incomingChallenges: [],
          outgoingChallenges: [],
          recentMatches: [],
          ledger: [],
        }),
      }),
    );

    await page.goto("/");
    await expect(page.getByRole("button", { name: "Gems balance and Shop" })).toContainText("∞");
    await expect(page.getByRole("button", { name: "Player Profile and Passport" })).toContainText("❖ KAIZZCER ❖");
    await expect(page.getByRole("button", { name: "Player Profile and Passport" })).toContainText("+1");

    await page.getByRole("button", { name: "◈ Shop" }).click();
    const dialog = page.getByRole("dialog", { name: /Inkwell Passport and Obsidian Shop/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("◈ ∞")).toBeVisible();
    await expect(dialog.getByText("FOUNDER", { exact: true }).first()).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Sets (3/3)" })).toBeVisible();
    await expect(dialog.getByText("✓ ∞ Active")).toBeVisible();
    await expect(dialog.getByRole("button", { name: /^Buy /i })).toHaveCount(0);

    await dialog.getByRole("button", { name: "Profile", exact: true }).click();
    await expect(dialog.getByText(/1 pending friend request waiting for your approval/i)).toBeVisible();
    await expect(dialog.getByText(/Founder Access · kaizzcer@gmail\.com/i)).toBeVisible();
    await expect(dialog.getByText(/Earned Gems: 60 ◈/i)).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Equip Full Founder Crest/i })).toBeVisible();

    await dialog.getByRole("button", { name: /Review in Friends/i }).click();
    await expect(dialog.getByText("Incoming Requests (1)")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Accept", exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Decline", exact: true })).toBeVisible();
  });

  test("routes Season-only claim badge straight to Season tab, renders Rivalry Card, and sends/accepts Duel Challenges", async ({
    page,
  }) => {
    await page.route("**/api/players/card**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          profile: {
            friendId: "founder-uid",
            handle: "KAIZZCER",
            publicCode: "INK-F7E5",
            signet: "♔",
            equippedFrame: "founder_crest",
            equippedTitle: "FOUNDER",
            isFounder: true,
            gemsBalance: 60,
            eloRating: 1320,
            rankedWins: 4,
            rankedLosses: 1,
            rankedDraws: 0,
            totalWins: 8,
            totalPlayed: 10,
            dailyStreak: 5,
            bestDailyStreak: 5,
          },
          friendshipStatus: "accepted",
          topGames: [
            { gameId: "chess", wins: 5, losses: 1, draws: 0, played: 6, bestStreak: 4, bestScore: null },
          ],
          recentMatches: [
            {
              matchId: "m-1",
              gameId: "chess",
              mode: "duel_online",
              outcome: "win",
              score: null,
              durationSec: 85,
              eloDelta: 16,
              settledAt: "2026-12-27T09:00:00Z",
            },
          ],
          headToHead: { wins: 1, losses: 2, draws: 0, played: 3 },
        }),
      }),
    );

    await page.route("**/api/friends/challenge", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          challengeId: "chal-99",
          roomCode: "CHAL99",
          gameId: "chess",
        }),
      }),
    );

    await page.route("**/api/passport", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          configured: true,
          signedIn: true,
          schemaReady: true,
          isFounder: false,
          weekKey: "2026-W52",
          monthKey: "2026-12",
          userEmail: "shreecode.service@gmail.com",
          profile: {
            id: "code-uid",
            handle: "CODE",
            public_code: "INK-A46A",
            signet: "◈",
            equipped_felt: "obsidian",
            equipped_fx: "default",
            equipped_frame: "default",
            equipped_title: null,
            is_founder: false,
            gems_balance: 0,
            elo_rating: 1200,
            ranked_wins: 0,
            ranked_losses: 0,
            ranked_draws: 0,
            total_wins: 0,
            total_played: 11,
            daily_streak: 0,
            best_daily_streak: 0,
            last_daily_date: null,
            last_shield_date: null,
            extra_shields: 0,
            guest_migrated_at: "2026-12-25T17:55:00Z",
          },
          inventory: [],
          claimedBounties: [],
          bountyProgress: { weekly_triple_spark: 0, weekly_daily_runner: 0, weekly_arcade_sprint: 0 },
          seasonXp: 495,
          seasonTier: 3,
          claimedSeasonTiers: [],
          friends: [
            {
              friendId: "founder-uid",
              handle: "KAIZZCER",
              publicCode: "INK-F7E5",
              signet: "♔",
              equippedFrame: "founder_crest",
              equippedTitle: "FOUNDER",
              eloRating: 1200,
              rankedWins: 0,
              totalWins: 0,
              dailyStreak: 0,
              isFounder: true,
              gemsBalance: 60,
            },
          ],
          incomingFriendRequests: [],
          outgoingFriendRequests: [
            {
              friendId: "pending-uid",
              handle: "RIVAL",
              publicCode: "INK-9999",
              signet: "◈",
              equippedFrame: "default",
              equippedTitle: null,
              eloRating: 1250,
              rankedWins: 2,
              totalWins: 4,
              dailyStreak: 1,
              isFounder: false,
              gemsBalance: 45,
            },
          ],
          incomingChallenges: [
            {
              challengeId: "chal-1",
              friendId: "founder-uid",
              handle: "KAIZZCER",
              publicCode: "INK-F7E5",
              signet: "♔",
              equippedFrame: "founder_crest",
              isFounder: true,
              eloRating: 1320,
              roomCode: "DUEL77",
              gameId: "chess",
              expiresAt: "2099-01-01T00:00:00Z",
              createdAt: "2026-12-27T09:00:00Z",
            },
          ],
          outgoingChallenges: [],
          recentMatches: [
            {
              matchId: "rm-1",
              gameId: "tictactoe",
              mode: "duel_ai",
              outcome: "draw",
              score: 50,
              durationSec: 18,
              eloDelta: 0,
              settledAt: "2026-12-25T18:02:00Z",
            },
          ],
          ledger: [],
        }),
      }),
    );

    await page.goto("/");
    await expect(page.getByText(/@KAIZZCER challenged you to/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Accept & Join/i })).toBeVisible();

    const questsBtn = page.getByRole("button", { name: /Quests/i });
    await expect(questsBtn).toContainText("1");
    await questsBtn.click();

    const dialog = page.getByRole("dialog", { name: /Inkwell Passport and Obsidian Shop/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/Season Pass · 2026-12/i)).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Claim \+40 ◈/i })).toBeVisible();

    await dialog.getByRole("button", { name: "Profile", exact: true }).click();
    await expect(dialog.getByText("Recent Matches")).toBeVisible();
    await expect(dialog.getByText(/DRAW \(50\)/i)).toBeVisible();

    await dialog.getByRole("button", { name: /^Quests/i }).click();
    await expect(dialog.getByText(/1 Season Pass reward ready to claim!/i)).toBeVisible();

    await dialog.getByRole("button", { name: /^Friends/i }).click();
    await expect(dialog.getByText("Incoming Duel Invites (1)")).toBeVisible();
    await expect(dialog.getByText("Mutual Friends (1)")).toBeVisible();
    await expect(dialog.getByText("FOUNDER", { exact: true }).first()).toBeVisible();
    await expect(dialog.getByText("INK-F7E5", { exact: true }).first()).toBeVisible();
    await expect(dialog.getByText(/1200 ELO · 0 wins · 0d streak · ◈ ∞/i)).toBeVisible();
    await expect(dialog.getByText("Sent · Waiting Approval (1)")).toBeVisible();

    await dialog.getByRole("button", { name: "Card", exact: true }).click();
    await expect(dialog.getByText("Player & Rivalry Card")).toBeVisible();
    await expect(dialog.getByText("8/10 (80%)")).toBeVisible();
    await expect(dialog.getByText("1W-2L-0D")).toBeVisible();
    await expect(dialog.getByText("Top Games")).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Challenge to CHESS/i })).toBeVisible();
    await expect(dialog.getByText("Mutual Friends (1)")).toHaveCount(0);

    await dialog.getByRole("button", { name: /Challenge to CHESS/i }).click();
    await expect(page.getByText(/Duel Invite sent to @KAIZZCER · CHESS/i)).toBeVisible({ timeout: 8000 });
  });
});
