// Smal mobil (350 px) med sexsiffriga belopp: ingen text får gå utanför sina rutor. Fel som ägaren såg
// 2026-11-04 i Översikt (Saldo / In / Ut) och Budget (Budget / Utfall / Kvar). Översikten är omgjord (#254) och
// kontrolleras på kortens belopp i stället för på den gamla dl.stats.
import { expect, test } from "@playwright/test";
import { useFakeApi } from "./fake-api.ts";

test.use({ viewport: { width: 350, height: 780 } });

for (const path of ["/", "/budget"]) {
  test(`${path} får plats på 350 px med sexsiffriga belopp (KK-25)`, async ({ page }) => {
    await useFakeApi(page, { scale: 10 });
    await page.goto(path);
    // Översikten har sina belopp i kort och listrader, Budget i dl.stats.
    const stats = path === "/" ? page.getByRole("main") : page.locator("dl.stats");
    await expect(stats).toContainText(/\d{3}\s\d{3},\d{2}\skr/u);

    const outside = await stats.evaluate((root) => {
      const box = root.getBoundingClientRect();
      return [...root.querySelectorAll("dt, dd, .ui-amount, .ui-row-value, .ui-display")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.left < box.left || r.right > box.right || el.scrollWidth > el.clientWidth;
        })
        .map((el) => el.textContent);
    });
    expect(outside).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(350);
  });
}

test("alla fem flikarna i menyn får plats på 350 px", async ({ page }) => {
  await useFakeApi(page);
  await page.goto("/lan");
  const tabs = page.getByRole("navigation", { name: "Huvudmeny" }).getByRole("link");
  await expect(tabs).toHaveCount(5);
  const overflowing = await tabs.evaluateAll((links) =>
    links.filter((a) => a.scrollWidth > (a.parentElement?.clientWidth ?? 0)).map((a) => a.textContent),
  );
  expect(overflowing).toEqual([]);
});
