import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { build } from "esbuild";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { startPeopleBackend, type CallKind, type PeopleBackend, type Person } from "./fixtures/people-backend";
import { BACKEND_PORT, SITE } from "./new-people.ports";

// The whole path of someone we've never met: pick tools before signing in, sign up, save, choose an address, fail once at
// each thing people get wrong, publish, be found, and delete the account. Three people do it at the same time, each signed
// up the way Clerk hands them over: an email address and no name, a Google account and a GitHub account. The screens, the
// Convex functions and the public site are the repository's own; only Clerk and the hosted database are stand-ins.

const COLLECTION = `${SITE}/app/collection`;
const APPROVAL = "I approve making exactly this preview visible to anyone with the public link.";
const boundary = /^(@clerk\/nextjs|convex\/react|people-session)$/;
const STAND_INS: Record<string, string> = { "@clerk/nextjs": "people-clerk.js", "convex/react": "people-convex-react.js", "people-session": "people-session.js" };
const SIZES = [{ label: "phone", width: 390, height: 844 }, { label: "desktop", width: 1280, height: 900 }] as const;
type Size = typeof SIZES[number];

let fixtureHtml: string;
let backend: PeopleBackend;
test.beforeAll(async () => {
  const result = await build({
    stdin: { contents: `import {createElement} from "react"; import {createRoot} from "react-dom/client"; import {OnboardingClient} from "./components/onboarding-client"; import {ConnectionNotice} from "./components/connection-notice";
      createRoot(document.getElementById("root")).render(createElement("div", null, createElement(OnboardingClient, {publicOrigin:${JSON.stringify(SITE)}}), createElement(ConnectionNotice)));`, resolveDir: process.cwd() },
    bundle: true, write: false, outfile: "new-people-fixture.js", platform: "browser", format: "iife", jsx: "automatic",
    loader: { ".css": "local-css" }, define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{ name: "new-people-boundary", setup(builder) {
      builder.onResolve({ filter: boundary }, args => ({ path: `${process.cwd()}/tests/e2e/fixtures/${STAND_INS[args.path]}` }));
    } }],
  });
  const javascript = result.outputFiles.find(file => file.path.endsWith(".js"))!.text;
  const styles = result.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "";
  fixtureHtml = `<!doctype html><html lang="en"><head><title>Your collection</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>@font-face{font-family:Archivo;src:url(/_walk/Archivo.ttf);font-weight:100 900;font-stretch:62% 125%}:root{--homepage-sans:Archivo}${readFileSync("app/globals.css", "utf8")}\n${styles}</style></head>
    <body><div id="root"></div><script>${javascript.replaceAll("</script", "<\\/script")}</script></body></html>`;
  backend = await startPeopleBackend(BACKEND_PORT);
  await seed();
});
test.afterAll(async () => { await backend?.stop(); });

type Newcomer = Readonly<{ person: Person; handle: string; publicName: string; tools: readonly { name: string; line: string }[] }>;
type Visit = { page: Page; newcomer: Newcomer; errors: string[]; deletedSignIns: string[]; close: () => Promise<void> };

const newcomers = (size: Size): readonly Newcomer[] => {
  const id = (name: string) => `user_${name}_${size.label}`;
  return [
    { person: { id: id("casey"), email: `casey.${size.label}@example.com`, fullName: null }, handle: `casey-${size.label}`, publicName: "Casey Rivers",
      tools: [{ name: "Clay", line: "Where every list I send starts." }, { name: "Claude Code", line: "Casey ships with this every day." }] },
    { person: { id: id("priya"), email: `priya.${size.label}@example.com`, fullName: "Priya Shah" }, handle: `priya-${size.label}`, publicName: "Priya Shah",
      tools: [{ name: "Clay", line: "Priya enriches accounts here." }, { name: "Quillwright", line: "The only editor Priya trusts." }] },
    { person: { id: id("sam"), email: `sam.${size.label}@example.com`, fullName: "Sam Ortiz" }, handle: `sam-${size.label}`, publicName: "Sam Ortiz",
      tools: [{ name: "Cursor", line: "Sam reviews every change in here." }] },
  ];
};

async function arrive(browser: Browser, size: Size, newcomer: Newcomer): Promise<Visit> {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: size.label === "phone", isMobile: size.label === "phone" });
  const page = await context.newPage();
  const errors: string[] = [], deletedSignIns: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  // Who is calling is decided here, never by the page.
  const signedIn = () => page.evaluate(() => localStorage.getItem("new-people-signed-in") === "true");
  await page.exposeFunction("callBackend", async (kind: CallKind, name: string, args: unknown) => backend.call(kind, name, args, await signedIn() ? newcomer.person : null));
  await page.exposeFunction("deleteSignIn", () => { deletedSignIns.push(newcomer.person.id); });
  await page.addInitScript(person => { (window as unknown as { personHere: unknown }).personHere = person; }, newcomer.person);
  await page.route("**/*", route => route.request().url().includes("/_walk/Archivo.ttf") ? route.fulfill({ contentType: "font/ttf", body: readFileSync("app/_homepage-fonts/Archivo.ttf") }) : route.request().url().startsWith(`${COLLECTION}`) ? route.fulfill({ contentType: "text/html", body: fixtureHtml })
    : route.request().url().startsWith(SITE) ? route.continue() : route.abort());
  return { page, newcomer, errors, deletedSignIns, close: () => context.close() };
}


// TEMPORARY picture walk. Never merged.
const OUT = "walk-pictures";
mkdirSync(OUT, { recursive: true });
const notes: Record<string, unknown> = {};
async function shot(page: Page, name: string, full = true) {
  await page.waitForTimeout(250);
  const facts = await page.evaluate(() => ({ screens: +(document.documentElement.scrollHeight / innerHeight).toFixed(1), overflow: document.documentElement.scrollWidth - innerWidth,
    small: [...document.querySelectorAll("a,button,input,select,summary")].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 24; }).length,
    spill: [...document.querySelectorAll("section")].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => `${e.id || e.className} +${e.scrollWidth - e.clientWidth}`),
    zooms: [...document.querySelectorAll("input:not([type=checkbox],[type=radio],[type=hidden]),select,textarea")].filter(e => e.getBoundingClientRect().width > 0 && parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.getAttribute("aria-label") ?? e.getAttribute("name") ?? e.id),
    words: (document.querySelector("main") as HTMLElement | null)?.innerText.split(/\s+/).length }));
  const axe = (await new AxeBuilder({ page }).analyze()).violations.map(v => `${v.id} x${v.nodes.length}: ${v.nodes[0].target}`);
  notes[name] = { ...facts, axe };
  await page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 55, fullPage: full });
}
type P = { slug?: string; name?: string; website?: string; level: string; line?: string; goTo?: boolean; credit?: unknown };
const status = (l: string) => ["TRIED_NOT_ADOPTED", "STOPPED", "PAUSED"].includes(l) ? "ARCHIVED" : l === "TESTING" ? "TESTING" : "ACTIVE";
const crowd: { handle: string; name: string; bio: string; links?: unknown[]; tools: P[] }[] = [
  { handle: "danaokafor", name: "Dana Okafor", bio: "GTM engineer. I build outbound systems.", links: [{ label: "LinkedIn", url: "https://www.linkedin.com/in/dana-okafor-mock" }], tools: [
    { slug: "clay", level: "DAILY", line: "Every list I build starts here.", goTo: true, credit: { platform: "LINKEDIN", handle: "https://www.linkedin.com/in/mentor-mock/" } }, { slug: "smartlead", level: "DAILY", line: "Sends for six clients." },
    { slug: "instantly", level: "STOPPED", line: "Moved off it for deliverability." }, { slug: "hubspot", level: "WEEKLY", line: "Where the pipeline lives." }, { slug: "claude-code", level: "DAILY", line: "Writes my enrichment scripts.", goTo: true }, { slug: "cursor", level: "WEEKLY", line: "Quick edits." }] },
  { handle: "mvxedits", name: "Marcus \"Mvx\" Velez", bio: "I make editing tutorials on YouTube.", tools: [
    { slug: "obs-studio", level: "DAILY", line: "Records every video." }, { slug: "capcut", level: "WEEKLY", line: "Shorts in ten minutes." }, { slug: "final-cut-pro", level: "STOPPED", line: "Where I learned to cut." },
    { name: "DaVinci Resolve", website: "blackmagicdesign.com/products/davinciresolve", level: "DAILY", line: "My main editor now.", goTo: true, credit: { platform: "YOUTUBE", handle: "https://www.youtube.com/@mockcolorist" } }] },
  { handle: "lena-cho", name: "Lena Cho", bio: "Runs a two person studio.", links: [{ label: "LinkedIn", url: "https://www.linkedin.com/in/lena-cho-mock" }, { label: "Studio", url: "https://studio.example" }], tools: [
    ["notion", "DAILY"], ["figma", "DAILY"], ["spotify", "DAILY"], ["canva", "WEEKLY"], ["slack", "DAILY"], ["github", "OCCASIONAL"], ["zoom", "WEEKLY"], ["dropbox", "STOPPED"], ["mailchimp", "STOPPED"], ["squarespace", "PAUSED"], ["chatgpt", "WEEKLY"], ["airtable", "TESTING"]
  ].map(([slug, level], i) => ({ slug, level, line: i % 2 ? "Keeps the studio moving." : "Open all day, every day.", goTo: i === 4 })) },
  { handle: "priya", name: "Priya Raman", bio: "Product designer.", tools: [{ slug: "figma", level: "DAILY", line: "Everything starts in Figma.", goTo: true }, { slug: "framer", level: "WEEKLY", line: "My portfolio runs on it." }, { slug: "webflow", level: "PAUSED", line: "Back when I did client sites." }, { slug: "claude-code", level: "TESTING", line: "Prototypes I can click." }] },
  { handle: "waltbrennan", name: "Walt Brennan", bio: "Retired. Ran support and sales ops for 20 years.", tools: [{ slug: "salesforce", level: "STOPPED", line: "Ran our pipeline on it for a decade." }, { slug: "zendesk", level: "STOPPED", line: "Built our support desk." }] },
  { handle: "jose-alvarez", name: "José Álvarez", bio: "Teaches high school history.", tools: [{ slug: "notion", level: "WEEKLY", line: "Lesson plans, all of them." }, { slug: "canva", level: "WEEKLY", line: "Posters for my classroom wall.", goTo: true }, { slug: "zoom", level: "STOPPED", line: "Two years of remote classes. Never again." }] },
  { handle: "mona", name: "\u0645\u0646\u0649 \u062d\u062f\u0627\u062f", bio: "\u0623\u0643\u062a\u0628 \u0639\u0646 \u0627\u0644\u0637\u0639\u0627\u0645.", tools: [{ slug: "figma", level: "DAILY", line: "\u0623\u0635\u0645\u0645 \u0643\u0644 \u0634\u064a\u0621 \u0647\u0646\u0627.", goTo: true }, { slug: "notion", level: "WEEKLY", line: "\u0648\u0635\u0641\u0627\u062a\u064a \u0643\u0644\u0647\u0627." }] },
  { handle: "kenji-builds", name: "Kenji Watanabe", bio: "", tools: [{ slug: "cursor", level: "TESTING", line: "Comparing agents week by week." }, { slug: "claude-code", level: "TESTING", line: "Best at long refactors so far.", credit: { platform: "PROPER_RESPECT", handle: "danaokafor" } }] },
  { handle: "maximiliana-vandenbroucke-hollingsworth", name: "Maximiliana Alexandrina Vandenbroucke-Hollingsworth", bio: "A bio that goes on long enough to wrap over several lines on a phone, because some people have a lot to say about what they do and who they do it for.", tools: [{ slug: "notion", level: "OCCASIONAL", line: "Every plan, note, recipe and half finished idea I have had since I moved to a new city, all in one very long line that keeps going well past where anyone would sensibly stop writing it down on a card." }] },
];
async function seed() {
  for (const c of crowd) {
    const who = { id: `seed_${c.handle}`, email: `${c.handle}@example.com`, fullName: c.name };
    const go = async (kind: CallKind, name: string, args: unknown) => { const r = await backend.call(kind, name, args, who); if ("failure" in r) throw new Error(`${name}: ${JSON.stringify(r)}`); return r.value as never; };
    await go("mutation", "onboarding:ensureAccount", { displayName: c.name });
    await go("mutation", "onboarding:claimHandle", { handle: c.handle, displayName: c.name, bio: c.bio, ...(c.links ? { profileLinks: c.links } : {}) });
    const picks = c.tools.map(t => t.slug ? { kind: "directory", slug: t.slug, status: status(t.level), level: t.level } : { kind: "typed", name: t.name, website: t.website, status: status(t.level), level: t.level });
    const saved = await go("mutation", "stack:saveSelection", { operationId: `s-${c.handle}`, picks }) as { items: { propId: string }[] };
    for (const [i, t] of c.tools.entries()) await go("mutation", "inventory:save", { propId: saved.items[i].propId, operationId: `e-${c.handle}-${i}`, expectedVersion: 1, status: status(t.level), level: t.level, goTo: t.goTo ?? false, headline: t.line ?? "", note: "", ...(t.credit ? { credit: t.credit } : {}) });
    const pre = await go("query", "onboarding:previewPublication", { selections: [], shareAllConfirmed: true }) as { revision: number; previewHash: string };
    await go("mutation", "onboarding:publishSelected", { selections: [], shareAllConfirmed: true, expectedPublicationRevision: pre.revision, expectedPreviewHash: pre.previewHash });
  }
}
for (const size of SIZES) for (const theme of ["light", "dark"] as const) test(`public pages ${size.label} ${theme}`, async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: theme });
  const page = await context.newPage();
  await page.route("**/*", r => r.request().url().startsWith(SITE) ? r.continue() : r.abort());
  const said: string[] = []; page.on("console", m => { if (m.type() === "error") said.push(`${page.url()} ${m.text().slice(0, 600)}`); }); notes[`${size.label}-${theme}-console`] = said;
  const paths: [string, string][] = [["home", "/"], ["profile", "/danaokafor"], ["search", "/search"], ["tools", "/search?tab=tools"], ["tool", "/tools/claude-code"]];
  if (theme === "light") paths.push(["profile-past", "/waltbrennan"], ["profile-long", "/maximiliana-vandenbroucke-hollingsworth"], ["search-none", "/search?q=zzzz"], ["search-other", "/search?q=clay"], ["missing", "/nobody-here"], ["origins", "/about/origins"], ["profile-many", "/lena-cho"], ["share-lena", "/lena-cho/share-image.png"], ["share-walt", "/waltbrennan/share-image.png"], ["share-long", "/maximiliana-vandenbroucke-hollingsworth/share-image.png"], ["tool-clay", "/tools/clay"], ["tool-notion", "/tools/notion"], ["search-alvarez", "/search?q=alvarez"], ["profile-jose", "/jose-alvarez"], ["help-privacy", "/about/privacy"], ["sign-in", "/sign-in"]);
  for (const [name, path] of paths) { await page.goto(SITE + path); await page.waitForLoadState("networkidle").catch(() => {}); await shot(page, `${size.label}-${theme}-${name}`); if (["home", "profile", "profile-many"].includes(name)) await shot(page, `${size.label}-${theme}-${name}-first`, false); }
});
for (const size of SIZES) test(`owner path ${size.label}`, async ({ browser }) => {
  const visit = await arrive(browser, size, { person: { id: `walk_${size.label}`, email: `w.${size.label}@example.com`, fullName: "Rosa Lindqvist" }, handle: `rosa-${size.label}`, publicName: "Rosa Lindqvist", tools: [] });
  const { page } = visit; const p = `${size.label}-own`;
  await ownerWalk(page, p, `rosa-${size.label}`, size.label === "phone");
  notes[`${p}-errors`] = visit.errors;
  await visit.close();
});
test("heavy list phone", async ({ browser }) => {
  const visit = await arrive(browser, SIZES[0], { person: { id: "walk_heavy", email: "heavy@example.com", fullName: "Theo Park" }, handle: "theo", publicName: "Theo Park", tools: [] });
  const { page } = visit;
  await page.goto(COLLECTION);
  const builder = page.getByRole("region", { name: "Build your stack" });
  const names = "Notion, Figma, Spotify, Canva, Slack, Zoom, Gmail, Google Docs, Google Sheets, Excel, Word, PowerPoint, Photoshop, Illustrator, Premiere, After Effects, Ableton, Logic Pro, GarageBand, CapCut, TikTok, Instagram, YouTube, WhatsApp, Discord, Trello, Asana, Airtable, Dropbox, Evernote, QuickBooks, TurboTax, Venmo, Shopify, Etsy, Mailchimp, Squarespace, WordPress, ChatGPT, Claude, Perplexity, Kindle, Audible, Strava, Duolingo, Procreate, Lightroom, Steam, Google Maps, my label maker, recipe binder app, old Palm Pilot";
  await builder.getByRole("combobox", { name: "Search products" }).fill(names);
  await page.waitForTimeout(500);
  await shot(page, "heavy-01-typed", false);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  await shot(page, "heavy-02-list-first", false);
  await shot(page, "heavy-02-list");
  for (const [i, use] of ["plan my week", "design invites", "have music on"].entries()) await builder.locator("[data-use]").nth(i).fill(use);
  await page.keyboard.press("Enter");
  await shot(page, "heavy-02-typing", false);
  await builder.getByRole("button", { name: /^Sign in to save/ }).click();
  await page.waitForTimeout(1500);
  const started = Date.now();
  await builder.getByRole("button", { name: /^Save \d/ }).click();
  await page.getByText(/^Saved \d+ tools privately/).waitFor({ timeout: 60000 }).catch(() => { notes["heavy-save"] = "never said saved"; });
  notes["heavy-save-ms"] = Date.now() - started;
  await page.waitForTimeout(1500);
  await shot(page, "heavy-03-saved");
  notes["heavy-status"] = await builder.innerText();
  await visit.close();
});

// Round 6: the same screens under harder conditions.
const big = (page: Page) => page.addInitScript(() => { document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.fontSize = "200%"; }); });
for (const [label, options, zoom] of [
  ["small", { viewport: { width: 320, height: 568 } }, false], ["bigtext", { viewport: { width: 390, height: 844 } }, true],
  ["landscape", { viewport: { width: 844, height: 390 } }, false], ["forced", { viewport: { width: 1280, height: 900 }, forcedColors: "active" as const }, false],
] as const) test(`hard public ${label}`, async ({ browser }) => {
  const context = await browser.newContext(options); const page = await context.newPage();
  if (zoom) await big(page);
  await page.route("**/*", r => r.request().url().startsWith(SITE) ? r.continue() : r.abort());
  for (const [name, path] of [["home", "/"], ["profile", "/lena-cho"], ["profile-long", "/maximiliana-vandenbroucke-hollingsworth"], ["search", "/search"], ["tool", "/tools/notion"], ["missing", "/nobody"], ["rtl", "/mona"], ["rtl-tool", "/tools/figma"]]) { await page.goto(SITE + path); await page.waitForLoadState("networkidle").catch(() => {}); await shot(page, `hard-${label}-${name}`); }
  await context.close();
});
for (const [label, width, height, zoom] of [["small", 320, 568, false], ["bigtext", 390, 844, true], ["landscape", 844, 390, false]] as const) test(`hard owner ${label}`, async ({ browser }) => {
  const visit = await arrive(browser, { label: "phone", width, height } as unknown as Size, { person: { id: `hard_${label}`, email: `h.${label}@example.com`, fullName: "\u0645\u0646\u0649 Haddad" }, handle: `mona-${label}`, publicName: "x", tools: [] });
  const { page } = visit; const p = `hard-own-${label}`;
  if (zoom) await big(page);
  await page.goto(COLLECTION);
  const builder = page.getByRole("region", { name: "Build your stack" });
  await builder.getByRole("combobox", { name: "Search products" }).fill("Notion, Figma, \u65e5\u672c\u8a9e\u30e1\u30e2, \ud83c\udfb9 Piano Practice Companion Deluxe Edition With A Very Long Name, Supercalifragilisticexpialidocioustoolnamewithoutspaces, X, Zoom");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  for (let i = 0; i < 7; i++) await builder.locator("[data-use]").nth(i).fill(i ? "get through the week" : "plan everything I do, all of it, from the weekly shop to the big trip in spring");
  await shot(page, `${p}-list`); await shot(page, `${p}-list-first`, false);
  await builder.getByRole("button", { name: /^Sign in to save/ }).click();
  await page.waitForTimeout(1200);
  // An impatient person presses twice.
  await builder.getByRole("button", { name: /^Save \d/ }).dblclick();
  await page.waitForTimeout(1500);
  await shot(page, `${p}-saved`);
  const identity = page.locator("#collection-profile");
  await identity.getByLabel("Handle", { exact: true }).fill(`mona-${label}`);
  await identity.getByRole("button", { name: "Save your page details" }).click();
  await page.waitForTimeout(1200);
  const share = page.getByRole("region", { name: "Share your tools" });
  await page.locator(".collection-message").getByRole("button", { name: "Close" }).click();
  await share.getByRole("button", { name: "Preview your page" }).dblclick();
  await page.waitForTimeout(1500);
  await shot(page, `${p}-preview`);
  await share.getByLabel(APPROVAL).check();
  await share.getByRole("button", { name: "Publish this preview" }).dblclick();
  await page.waitForTimeout(1500);
  await shot(page, `${p}-published`);
  notes[`${p}-status`] = await share.getByRole("status").allInnerTexts();
  await page.goto(`${SITE}/mona-${label}`); await page.waitForTimeout(1200);
  await shot(page, `${p}-public`);
  await page.goto(`${SITE}/mona-${label}/share-image.png`); await page.waitForTimeout(500);
  await shot(page, `${p}-share`, false);
  await page.goBack(); await page.goBack(); await page.waitForTimeout(1500);
  await shot(page, `${p}-back`, false);
  notes[`${p}-errors`] = visit.errors;
  await visit.close();
});
test.afterEach(({}, info) => { writeFileSync(`${OUT}/notes-${info.workerIndex}.json`, JSON.stringify(notes, null, 1)); });

async function ownerWalk(page: Page, p: string, handle: string, phone: boolean) {
  await page.goto(COLLECTION);
  const builder = page.getByRole("region", { name: "Build your stack" });
  await shot(page, `${p}-01-arrive`);
  const search = builder.getByRole("combobox", { name: "Search products" });
  for (const [i, name] of ["Notion", "Figma", "Spotify", "Canva"].entries()) {
    await search.fill(name);
    await page.waitForTimeout(400);
    if (i === 0) await shot(page, `${p}-02-searching`, false);
    await search.press("Enter");
    const add = builder.getByRole("button", { name: "Add to list" });
    if (await add.isVisible()) { notes[`${p}-typed-${name}`] = true; await add.click(); }
  }
  await search.fill("Procreate, GarageBand, my old notes app");
  await page.waitForTimeout(300);
  await shot(page, `${p}-02-whole-list`, false);
  await search.press("Enter");
  for (const [i, use] of ["plan my week", "Design invites", "I have it on all day"].entries()) await builder.locator("[data-use]").nth(i).fill(use);
  await shot(page, `${p}-03-list`);
  await builder.getByRole("button", { name: /^Sign in to save/ }).click();
  await page.waitForTimeout(1500);
  await shot(page, `${p}-04-signed-in`);
  await builder.getByRole("button", { name: /^Save \d/ }).click();
  await page.waitForTimeout(1500);
  await shot(page, `${p}-05-saved`);
  await shot(page, `${p}-05-saved-first`, false);
  const walk = page.getByRole("region", { name: "Go through your tools" });
  await walk.scrollIntoViewIfNeeded();
  const start = walk.getByRole("button").first();
  notes[`${p}-walk-start`] = await start.innerText();
  await start.click();
  await page.waitForTimeout(600);
  await walk.screenshot({ path: `${OUT}/${p}-06-walk.jpg`, type: "jpeg", quality: 55 });
  for (let i = 0; i < 6; i++) {
    const next = walk.locator("form button[type=submit]");
    if (!await next.isVisible()) break;
    
    await next.click();
    await page.waitForTimeout(900);
  }
  await walk.screenshot({ path: `${OUT}/${p}-07-walk-end.jpg`, type: "jpeg", quality: 55 });
  const identity = page.locator("#collection-profile");
  await identity.getByLabel("Handle", { exact: true }).fill(handle);
  await identity.getByRole("button", { name: "Save your page details" }).click();
  await page.waitForTimeout(1200);
  const share = page.getByRole("region", { name: "Share your tools" });
  await share.getByRole("button", { name: "Preview your page" }).click();
  await page.waitForTimeout(1500);
  await share.screenshot({ path: `${OUT}/${p}-08-preview.jpg`, type: "jpeg", quality: 55 });
  await share.getByLabel(APPROVAL).check();
  await share.getByRole("button", { name: "Publish this preview" }).click();
  await page.waitForTimeout(1500);
  await shot(page, `${p}-09-published-view`, false);
  await share.screenshot({ path: `${OUT}/${p}-09-published.jpg`, type: "jpeg", quality: 55 });
  await page.goto(`${SITE}/${handle}`);
  await page.waitForTimeout(1500);
  await shot(page, `${p}-10-public`);
  await page.goto(COLLECTION);
  await page.waitForTimeout(1800);
  await shot(page, `${p}-11-return`);
  await shot(page, `${p}-11-return-first`, false);
  await page.evaluate(() => (window as unknown as { setConnection: (state: unknown) => void }).setConnection({ isWebSocketConnected: false }));
  await page.waitForTimeout(4600);
  await shot(page, `${p}-14-offline`, false);
  await page.evaluate(() => (window as unknown as { setConnection: (state: unknown) => void }).setConnection({ isWebSocketConnected: true }));
  await page.getByRole("link", { name: /Notion/ }).first().click();
  await page.waitForTimeout(1200);
  await shot(page, `${p}-12-one-tool`);
  await page.getByRole("link", { name: "← Back to my collection" }).click();
  while (await page.locator('.fold-trigger[aria-expanded="false"]').count()) await page.locator('.fold-trigger[aria-expanded="false"]').first().click();
  await page.waitForTimeout(500);
  await shot(page, `${p}-13-everything-open`);
  expect(phone).toBeDefined();
}
