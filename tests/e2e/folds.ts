import type { Page } from "@playwright/test";

const CLOSED = '.fold-trigger[aria-expanded="false"]';

/** Opens every closed part of the collection page, for a test about what is inside one rather than about opening it. */
export async function openFolds(page: Page): Promise<void> {
  await page.locator(".fold-trigger").first().waitFor();
  const closed = page.locator(CLOSED);
  while (await closed.count()) await closed.first().click();
}
