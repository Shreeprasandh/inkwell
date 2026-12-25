import { expect, test } from "@playwright/test";
import { GAMES } from "../../src/lib/games/registry";

const CATEGORIES = ["BOARD", "CARD", "PAPER", "STRATEGY", "MIND", "ARCADE"] as const;

for (const category of CATEGORIES) {
  const batch = GAMES.filter((g) => g.category === category);

  test(`smoke-launches all ${batch.length} ${category} games cleanly with zero console/page errors`, async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];

    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByText("INKWELL", { exact: true }).first().waitFor({ state: "visible" });

    for (const game of batch) {
      const card = page.locator("main .grid").getByText(game.title, { exact: true }).first();
      await card.scrollIntoViewIfNeeded();
      await card.click();

      // Wait for dynamic cartridge chunk to finish loading
      await expect(page.getByText("[ LOADING CARTRIDGE... ]")).toBeHidden({ timeout: 15_000 });
      await expect(page.locator("header").getByText(game.title, { exact: true })).toBeVisible();

      const stage = page.locator(".inkwell-stage-body");
      await expect(stage).toBeVisible();

      // Verify either canvas game rendered real dimensions or DOM stage rendered interactive content
      const canvasCount = await stage.locator("canvas").count();
      if (canvasCount > 0) {
        const box = await stage.locator("canvas").first().boundingBox();
        expect(box && box.width > 100 && box.height > 100, `Canvas collapsed for ${game.id}`).toBe(true);
      } else {
        const textLen = (await stage.innerText()).trim().length;
        expect(textLen, `Empty DOM stage for ${game.id}`).toBeGreaterThan(0);
      }

      // 1 safe keyboard pulse (does not crash idle/ready games)
      await page.keyboard.press("Space");
      const outcomeBack = page.getByRole("button", { name: "[ ← ARCADE ]" });
      if (await outcomeBack.isVisible().catch(() => false)) {
        await outcomeBack.click();
      } else {
        await page.getByRole("button", { name: /INKWELL/i }).first().click();
      }
      await expect(page.locator("main")).toBeVisible();
    }

    expect(pageErrors, `${category} pageErrors: ${pageErrors.join("; ")}`).toEqual([]);
    expect(consoleErrors, `${category} consoleErrors: ${consoleErrors.join("; ")}`).toEqual([]);
  });
}
