import { mkdirSync } from "node:fs";
import { test } from "@playwright/test";
mkdirSync("walk-pictures", { recursive: true });
for (const [size, width] of [["phone", 390], ["desktop", 1280]] as const) for (const theme of ["light", "dark"] as const) test(`${size} ${theme}`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width, height: 1000 }, colorScheme: theme, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const shot = async (name: string, what = page.locator("body")) => { await page.waitForTimeout(400); await what.screenshot({ path: `walk-pictures/${size}-${theme}-${name}.jpg`, type: "jpeg", quality: 70 }); };
  for (const who of ["sam", "ria"]) {
    await page.goto(`/synthetic-${who}`);
    const card = page.locator("article.product-card").first();
    await shot(`${who}-front`, card);
    await card.getByRole("button", { name: /Details/ }).click();
    await shot(`${who}-back`, card);
    await card.getByText("How this was measured").click();
    await shot(`${who}-back-open`, card);
  }
  await page.goto("/evidence-fixture/inventory");
  await page.getByRole("button", { name: "Load Clay fixture", exact: true }).click();
  await page.getByText("Review this discovery", { exact: true }).click();
  await page.getByRole("button", { name: "Connect a synthetic mailbox", exact: true }).click();
  const editor = page.locator("form").filter({ hasText: "Do you use it?" }).first();
  const proof = page.getByRole("group", { name: "Proof of when you started Clay", exact: true });
  await shot("find", proof);
  await proof.getByRole("button", { name: /Find my first bill/ }).click();
  await shot("found", proof);
  await proof.getByRole("button", { name: /and show the proof/ }).click();
  await shot("used", proof);
  await shot("editor", editor);
  await context.close();
});
