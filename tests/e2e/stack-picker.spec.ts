import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { build } from "esbuild";
import { expect, test, type Locator, type Page } from "@playwright/test";

const fixtureUrl = "http://127.0.0.1:8882/stack-picker-fixture";
const key = "proper-respect-fresh-user-fixture";
const screenshots = process.env.STACK_PICKER_SCREENSHOTS;
/** Typed the way a person lists their tools; Vercel is already in the seeded collection. */
const TWELVE = "Claude Code, Cursor, GitHub, Clay, Exa, Firecrawl, Spider, n8n, Cloudflare, Vercel, Supabase, PostHog";
const HEIGHT = 900;
const DESKTOP = 1280;
const PHONE = 375;
// Only the seeded card with a line shares; the twelve the picker saves have none yet.
const SHARED = 1;
const STAYING_PRIVATE = 13;
const SEVERAL = 2;
// Swaps "@clerk/nextjs" and "convex/react" for synthetic stand-ins; "convex/server" stays real.
const boundary = /^(@clerk\/nextjs|convex\/react)$/;
const anyPath = /.*/;

let page: string;
test.beforeAll(async () => {
  const result = await build({
    stdin: { contents: `import {createElement} from "react"; import {createRoot} from "react-dom/client"; import {OnboardingClient} from "./components/onboarding-client";
      createRoot(document.getElementById("root")).render(createElement(OnboardingClient, {publicOrigin:"https://public.example"}));`, resolveDir: process.cwd() },
    bundle: true, write: false, outfile: "stack-picker-fixture.js", platform: "browser", format: "iife", jsx: "automatic",
    loader: { ".css": "local-css" }, define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "stack-picker-boundary", setup(builder) {
      builder.onResolve({ filter: boundary }, args => ({ path: args.path, namespace: "stack-picker" }));
      builder.onLoad({ filter: anyPath, namespace: "stack-picker" }, args => ({
        resolveDir: args.path === "convex/react" ? `${process.cwd()}/tests/e2e/fixtures` : process.cwd(), loader: "js",
        contents: args.path === "@clerk/nextjs" ? `
          const user={id:"synthetic-owner",fullName:"Synthetic owner",imageUrl:""};
          export const Show=({children})=>children;
          export const SignInButton=({children})=>children;
          export const UserButton=()=>null;
          export const useUser=()=>({user});
          export const useAuth=()=>({isLoaded:true,getToken:async()=>null,sessionClaims:{}});
          export const useClerk=()=>({openUserProfile:()=>{}});
          export const useReverification=fetcher=>fetcher;
        ` : readFileSync("tests/e2e/fixtures/fresh-user-backend.js", "utf8"),
      }));
    } }],
  });
  const javascript = result.outputFiles.find(file => file.path.endsWith(".js"))!.text;
  const styles = result.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "";
  page = `<!doctype html><html lang="en"><head><title>Stack picker fixture</title><style>${readFileSync("app/globals.css", "utf8")}\n${styles}</style></head>
    <body><div id="root"></div><script>${javascript.replaceAll("</script", "<\\/script")}</script></body></html>`;
});

// One saved tool the picker must not offer again, and one whose saved link
// share-all must skip by name (R03's javascript: URL). Both have a line, so only
// the link keeps the second one private.
const seeded = {
  user: { _id: "synthetic-owner", handle: "pending-owner", displayName: "Synthetic owner", bio: "" },
  connectors: [], drafts: [], evidence: [], privateInventoryAvailable: true, brandEnrichmentAvailable: false,
  hasPublicationAtCurrentHandle: false, hasClaimedPublicIdentity: false,
  cards: [
    { product: { _id: "product-vercel", _creationTime: 1, name: "Vercel", slug: "vercel", domain: "vercel.com", description: "Synthetic saved product" },
      prop: { _id: "saved-vercel", _creationTime: 1, userId: "synthetic-owner", productId: "product-vercel", status: "ACTIVE", visibility: "PRIVATE", headline: "Ships every preview.", note: "", confirmedAt: "2026-11-01T12:00:00Z", relationshipVersion: 1, goTo: false },
      links: [{ type: "CANONICAL", url: "https://vercel.com", label: "Open Vercel", isPrimary: true }], claims: [], previousStatuses: [], isPublishedAtCurrentHandle: false },
    { product: { _id: "product-bad-link", _creationTime: 1, name: "Bad Link Tool", slug: "manual-bad-link-tool", domain: "", description: "" },
      prop: { _id: "saved-bad-link", _creationTime: 1, userId: "synthetic-owner", productId: "product-bad-link", status: "ACTIVE", visibility: "PRIVATE", headline: "Notes I keep.", note: "", confirmedAt: "2026-11-01T12:00:00Z", relationshipVersion: 1, goTo: false },
      links: [{ type: "AFFILIATE", url: "javascript:alert(1)", label: "Bad link", isPrimary: true }], claims: [], previousStatuses: [], isPublishedAtCurrentHandle: false },
  ],
};

async function open(browserPage: Page, width: number, theme: "light" | "dark") {
  await browserPage.setViewportSize({ width, height: HEIGHT });
  await browserPage.addInitScript(([storageKey, state, dark]) => {
    if (!localStorage.getItem(storageKey as string)) localStorage.setItem(storageKey as string, JSON.stringify(state));
    if (dark) document.addEventListener("DOMContentLoaded", () => { document.documentElement.dataset.theme = "dark"; });
  }, [key, seeded, theme === "dark"] as const);
  await browserPage.route("**/*", route => route.request().url().startsWith(fixtureUrl)
    ? route.fulfill({ contentType: "text/html", body: page }) : route.abort());
  await browserPage.goto(fixtureUrl);
  if (theme === "dark") await browserPage.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
}

async function calls(browserPage: Page) {
  return browserPage.evaluate(storageKey => JSON.parse(localStorage.getItem(`${storageKey}-calls`) ?? "[]"), key) as Promise<{ name: string; args: Record<string, unknown> }[]>;
}

function pageTop(locator: Locator) {
  return locator.evaluate(element => element.getBoundingClientRect().top + scrollY);
}

async function noAxeViolations(browserPage: Page) {
  expect((await new AxeBuilder({ page: browserPage }).analyze()).violations).toEqual([]);
}

[DESKTOP, PHONE].flatMap(width => (["light", "dark"] as const).map(theme => [width, theme] as const)).forEach(([width, theme]) => test(`a new member builds a stack, saves it privately and shares it in one approval at ${width}px in ${theme}`, async ({ page: browserPage }) => {
  const errors: string[] = [];
  browserPage.on("pageerror", error => errors.push(error.message));
  await open(browserPage, width, theme);
  const builder = browserPage.getByRole("region", { name: "Build your stack" });
  const status = builder.getByRole("status");

  const search = builder.getByRole("combobox", { name: "Search products" });
  await search.fill(TWELVE);
  await expect(builder.getByRole("option")).toContainText("Add all 12");
  await search.press("Enter");
  await expect(status).toHaveText("Added 11 to your list. 1 already saved.");

  const before = await pageTop(builder.getByRole("heading", { name: "Your list (11)" }));
  await search.fill("figma");
  const results = builder.getByRole("listbox", { name: "Matching products" });
  await expect(results.getByRole("option").first()).toContainText("Figma");
  await search.press("ArrowDown");
  expect((await search.getAttribute("aria-activedescendant"))?.endsWith("option-0")).toBe(true);
  await search.press("Enter");
  await expect(status).toHaveText("Added 1 to your list.");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");

  await search.fill("vercel");
  const vercel = results.getByRole("option").filter({ hasText: "Vercel" }).first();
  await expect(vercel).toHaveAttribute("aria-disabled", "true");
  await expect(vercel).toContainText("Already saved");
  expect(await pageTop(builder.getByRole("heading", { name: "Your list (12)" }))).toBe(before);
  await search.fill("Field Notes");
  await results.getByRole("option").filter({ hasText: "Add “Field Notes”" }).click();
  await expect(builder.getByLabel("Tool name")).toHaveValue("Field Notes");
  await builder.getByRole("button", { name: "Add to list" }).click();

  await builder.getByRole("button", { name: "Remove Supabase" }).click();
  await builder.getByRole("combobox", { name: "How you use Clay" }).selectOption("TESTING");
  await expect(builder.getByRole("heading", { name: "Your list (12)" })).toBeVisible();
  // Finishing a tool's sentence shows the line its card will have; Enter moves to the next tool.
  await builder.getByRole("textbox", { name: "I use it to, for Exa (optional)" }).fill("Find sources");
  await expect(builder.getByText("Its card says: I use Exa most weeks to find sources.")).toBeVisible();
  await browserPage.keyboard.press("Enter");
  await expect(builder.getByRole("textbox", { name: "I use it to, for Firecrawl (optional)" })).toBeFocused();
  expect(await browserPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await noAxeViolations(browserPage);
  if (screenshots && theme === "light") await builder.screenshot({ path: `${screenshots}/builder-filled-tray-${width}.png`, animations: "disabled" });

  await builder.getByRole("button", { name: "Save 12 tools privately" }).click();
  await expect(status).toHaveText("Saved 12 tools privately. This save made nothing public.");
  await expect(builder.getByRole("heading", { name: /^Your list/ })).toHaveCount(0);
  const saves = (await calls(browserPage)).filter(call => call.name === "saveSelection");
  expect(saves).toHaveLength(1);
  expect(saves[0].args.picks).toEqual([
    ...["claude-code", "cursor", "github"].map(slug => ({ kind: "directory", slug, status: "ACTIVE", level: "WEEKLY" })),
    { kind: "directory", slug: "clay", status: "TESTING", level: "TESTING" },
    { kind: "directory", slug: "exa", status: "ACTIVE", level: "WEEKLY", headline: "I use Exa most weeks to find sources." },
    ...["firecrawl", "spider", "n8n", "cloudflare", "posthog", "figma"].map(slug => ({ kind: "directory", slug, status: "ACTIVE", level: "WEEKLY" })),
    { kind: "typed", name: "Field Notes", status: "ACTIVE", level: "WEEKLY" },
  ]);
  expect(saves[0].args.operationId).toHaveLength(crypto.randomUUID().length);

  // The next step is the walkthrough; sharing every confirmed tool stays one section further on. It asks about the twelve
  // new picks and both seeded cards, which have a line but were saved before levels.
  const next = builder.getByRole("link", { name: "Next: go through your tools one at a time" });
  await expect(next).toBeFocused();
  await next.click();
  await expect(browserPage.getByRole("region", { name: "Go through your tools" })).toContainText(`${STAYING_PRIVATE + SHARED} tools are waiting for your answer.`);
  const share = browserPage.getByRole("region", { name: "Share your tools" });
  await share.getByRole("button", { name: "Pick your page address" }).click();
  const identity = browserPage.locator("#collection-profile");
  await expect(identity.getByLabel("Handle", { exact: true })).toBeFocused();
  await identity.getByLabel("Handle", { exact: true }).fill("synthetic-stack");
  await identity.getByRole("button", { name: "Save your page details" }).click();

  await share.getByRole("button", { name: "Preview your page" }).click();
  await expect(share.getByRole("status")).toHaveText(`Preview ready. ${SHARED} card will be shared. ${STAYING_PRIVATE} will stay private until you fix them.`);
  await expect(share.getByRole("listitem").filter({ hasText: "Bad Link Tool" })).toHaveText("Bad Link Tool stays private: its saved link is not a public web address. Fix the link in your collection.");
  // Every tool waiting for a line is named once, together, not one sentence each.
  await expect(share.getByRole("listitem").filter({ hasText: "Clay" })).toHaveText(/^.*Clay.* stay private: they have no line yet\. Open each in your collection and add what it helps you do\.$/);
  const preview = share.getByRole("region", { name: "Your visitor’s view" });
  await expect(preview.locator("article.product-card")).toHaveCount(SHARED);
  await expect(preview).toContainText("@synthetic-stack");
  await expect(preview).not.toContainText("Bad Link Tool");
  await noAxeViolations(browserPage);
  if (screenshots && theme === "light") await share.screenshot({ path: `${screenshots}/share-preview-${width}.png`, animations: "disabled" });

  const publish = preview.getByRole("button", { name: "Publish this preview" });
  await expect(publish).toBeDisabled();
  await preview.getByLabel("I approve making exactly this preview visible to anyone with the public link.").check();
  await publish.click();
  await expect(share.getByRole("status")).toHaveText(`Shared ${SHARED} tool. Your public page is live.`);
  await expect(share.getByRole("heading", { name: "Your page is live." })).toBeVisible();
  await expect(share.getByRole("link", { name: "public.example/synthetic-stack", exact: true })).toHaveAttribute("href", "https://public.example/synthetic-stack");
  const published = (await calls(browserPage)).filter(call => call.name === "publishSelected");
  expect(published.map(call => call.args)).toEqual([{ selections: [], shareAllConfirmed: true, expectedPublicationRevision: 0,
    expectedPreviewHash: expect.stringContaining("synthetic-share-all-") }]);
  const saved = await browserPage.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)!), key);
  expect(saved.cards.find((card: { prop: { _id: string } }) => card.prop._id === "saved-bad-link").prop.visibility).toBe("PRIVATE");
  expect(saved.cards.filter((card: { prop: { visibility: string } }) => card.prop.visibility === "PUBLIC")).toHaveLength(SHARED);
  await noAxeViolations(browserPage);
  expect(await browserPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
}));

test("a typed alias, name or website of a listed product joins as that product, and a conflicting pair is refused before save", async ({ page: browserPage }) => {
  await open(browserPage, DESKTOP, "light");
  const builder = browserPage.getByRole("region", { name: "Build your stack" });
  const status = builder.getByRole("status");
  const search = builder.getByRole("combobox", { name: "Search products" });
  const results = builder.getByRole("listbox", { name: "Matching products" });
  await search.fill("windsurf");
  await search.press("Enter");
  await expect(status).toHaveText("Added 1 to your list.");

  await search.fill("codeium");
  await expect(results.getByRole("option").filter({ hasText: "Windsurf" })).toContainText("In your list");
  await expect(results.getByRole("option").filter({ hasText: "Add “codeium”" })).toHaveCount(0);
  await search.press("Escape");

  await builder.getByText("Add a tool with its website").click();
  const name = builder.getByLabel("Tool name");
  const website = builder.getByLabel("Website (optional)");
  const add = builder.getByRole("button", { name: "Add to list" });
  await name.fill("Codeium");
  await add.click();
  await expect(status).toHaveText("1 already in your list.");
  await name.fill("My editor");
  await website.fill("codeium.com");
  await add.click();
  await expect(status).toHaveText("1 already in your list.");
  await name.fill("GitHub");
  await website.fill("notion.so");
  await add.click();
  await expect(builder.getByRole("alert")).toHaveText("That website does not match the named catalog product. Correct the name or website.");
  await expect(name).toHaveValue("GitHub");
  await expect(builder.getByRole("heading", { name: "Your list (1)" })).toBeVisible();

  await builder.getByRole("button", { name: "Save 1 tool privately" }).click();
  const saves = (await calls(browserPage)).filter(call => call.name === "saveSelection");
  expect(saves.map(call => call.args.picks)).toEqual([[{ kind: "directory", slug: "windsurf", status: "ACTIVE", level: "WEEKLY" }]]);
});

test("arrow keys keep the active option inside the scrolled listbox, including when they wrap", async ({ page: browserPage }) => {
  await open(browserPage, DESKTOP, "light");
  const builder = browserPage.getByRole("region", { name: "Build your stack" });
  const search = builder.getByRole("combobox", { name: "Search products" });
  const results = builder.getByRole("listbox", { name: "Matching products" });
  await search.fill("a");
  const count = await results.getByRole("option").count();
  const activeIndex = async () => Number((await search.getAttribute("aria-activedescendant"))?.split("option-")[1]);
  const activeInView = () => browserPage.evaluate(() => {
    const listbox = document.querySelector("[role=listbox]")!;
    const option = document.getElementById(document.querySelector("[role=combobox]")!.getAttribute("aria-activedescendant")!)!;
    const outer = listbox.getBoundingClientRect(), inner = option.getBoundingClientRect();
    return listbox.scrollHeight > listbox.clientHeight && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
  });

  for (let step = 0; step < count; step++) await search.press("ArrowDown");
  expect(await activeIndex()).toBe(count - 1);
  await expect.poll(activeInView).toBe(true);

  await search.press("ArrowDown");
  expect(await activeIndex()).toBe(0);
  await expect.poll(activeInView).toBe(true);

  await search.press("ArrowUp");
  expect(await activeIndex()).toBe(count - 1);
  await expect.poll(activeInView).toBe(true);
});

test("ArrowUp on a fresh query makes the last option active, and Enter adds that option", async ({ page: browserPage }) => {
  await open(browserPage, DESKTOP, "light");
  const builder = browserPage.getByRole("region", { name: "Build your stack" });
  await expect(builder.getByText("Several at once?", { exact: false })).toBeVisible();
  const search = builder.getByRole("combobox", { name: "Search products" });
  const results = builder.getByRole("listbox", { name: "Matching products" });
  await search.fill("figma");
  await search.press("ArrowDown");
  await search.fill("ca");
  const options = results.getByRole("option");
  await expect(options.last()).toContainText("Add “ca”");
  const count = await options.count();
  expect(count).toBeGreaterThan(SEVERAL);
  const byHand = builder.getByRole("button", { name: "Add a tool with its website" });
  await expect(byHand).toHaveAttribute("aria-expanded", "false");
  await search.press("ArrowUp");
  expect((await search.getAttribute("aria-activedescendant"))?.endsWith(`option-${count - 1}`)).toBe(true);
  await search.press("Enter");
  // Picking a tool the directory doesn't have opens the closed form at its name.
  await expect(byHand).toHaveAttribute("aria-expanded", "true");
  await expect(builder.getByLabel("Tool name")).toBeFocused();
  await expect(builder.getByLabel("Tool name")).toHaveValue("ca");
  await builder.getByRole("button", { name: "Add to list" }).click();
  await expect(builder.getByRole("list", { name: "Your list (1)" }).locator("strong")).toHaveText(["ca"]);
});

test("a tool added from search keeps the name its owner checks, not the search text (#242)", async ({ page: browserPage }) => {
  await open(browserPage, DESKTOP, "light");
  const builder = browserPage.getByRole("region", { name: "Build your stack" });
  await expect(builder.getByText("Several at once?", { exact: false })).toBeVisible();
  const search = builder.getByRole("combobox", { name: "Search products" });
  const results = builder.getByRole("listbox", { name: "Matching products" });
  // A website left in the form from something else never rides along with a pick from search.
  await builder.getByText("Add a tool with its website").click();
  await builder.getByLabel("Website (optional)").fill("notion.so");
  await search.fill("field recorder");
  await expect(results.getByRole("option").last()).toContainText("Add “field recorder”");
  await search.press("ArrowUp");
  await search.press("Enter");

  // Nothing joins the list until the owner checks the name.
  await expect(builder.getByRole("heading", { name: /^Your list/ })).toHaveCount(0);
  const name = builder.getByLabel("Tool name");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("field recorder");
  await expect(builder.getByLabel("Website (optional)")).toHaveValue("");
  await name.fill("Field Recorder");
  await builder.getByRole("button", { name: "Add to list" }).click();
  await expect(builder.getByRole("list", { name: "Your list (1)" }).locator("strong")).toHaveText(["Field Recorder"]);
  await expect(search).toBeFocused();

  await builder.getByRole("button", { name: "Save 1 tool privately" }).click();
  const saves = (await calls(browserPage)).filter(call => call.name === "saveSelection");
  expect(saves.map(call => call.args.picks)).toEqual([[{ kind: "typed", name: "Field Recorder", status: "ACTIVE", level: "WEEKLY" }]]);
});

test("a list pasted from notes joins at once, by name where the directory doesn't know it", async ({ page: browserPage }) => {
  await open(browserPage, PHONE, "light");
  const builder = browserPage.getByRole("region", { name: "Build your stack" });
  await expect(builder.getByText("Several at once?", { exact: false })).toBeVisible();
  const search = builder.getByRole("combobox", { name: "Search products" });
  await search.evaluate((input: HTMLInputElement, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text", text);
    input.focus();
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, "- Notion\n- figma\n- Quillwright\n- Vercel\n- Notion\n");
  await expect(search).toHaveValue("Notion, figma, Quillwright, Vercel");
  await builder.getByRole("option").filter({ hasText: "Add all 4" }).click();
  await expect(builder.getByRole("status")).toHaveText("Added 3 to your list. 1 already saved. 1 isn't in our product list, so its card shows the name as you typed it.");
  await expect(builder.getByRole("list", { name: "Your list (3)" }).locator("strong")).toHaveText(["Notion", "Figma", "Quillwright"]);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  expect(await browserPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await noAxeViolations(browserPage);
});

test("a failed save keeps the tray and reuses its operation for the unchanged retry", async ({ page: browserPage }) => {
  await open(browserPage, DESKTOP, "light");
  await browserPage.evaluate(storageKey => {
    const state = JSON.parse(localStorage.getItem(storageKey)!);
    state.stackOperations = { "forced-conflict": { body: "[]", result: {} } };
    localStorage.setItem(storageKey, JSON.stringify(state));
  }, key);
  await browserPage.reload();
  const builder = browserPage.getByRole("region", { name: "Build your stack" });
  await browserPage.evaluate(() => { crypto.randomUUID = () => "forced-conflict" as `${string}-${string}-${string}-${string}-${string}`; });
  const search = builder.getByRole("combobox", { name: "Search products" });
  await search.fill("figma");
  await search.press("Enter");
  await builder.getByRole("button", { name: "Save 1 tool privately" }).click();
  await expect(builder.getByRole("alert")).toHaveText("This save was already used with different picks.");
  await expect(builder.getByRole("heading", { name: "Your list (1)" })).toBeVisible();
  await builder.getByRole("button", { name: "Save 1 tool privately" }).click();
  await expect(builder.getByRole("alert")).toHaveText("This save was already used with different picks.");
  const saves = (await calls(browserPage)).filter(call => call.name === "saveSelection");
  expect(saves.map(call => call.args.operationId)).toEqual(["forced-conflict", "forced-conflict"]);
});
