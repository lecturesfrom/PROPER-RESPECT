import type { Page } from "@playwright/test";

const CLOSED = '.fold-trigger[aria-expanded="false"]';

/** An open tool has the page to itself, so a test about the rest of the collection goes back to it first. */
export async function leaveTool(page: Page): Promise<void> {
  await page.getByRole("link", { name: "← Back to my collection", exact: true }).click();
}

/** Opens every closed part of the collection page, for a test about what is inside one rather than about opening it. */
export async function openFolds(page: Page): Promise<void> {
  await page.locator(".fold-trigger").first().waitFor();
  const closed = page.locator(CLOSED);
  while (await closed.count()) await closed.first().click();
}
