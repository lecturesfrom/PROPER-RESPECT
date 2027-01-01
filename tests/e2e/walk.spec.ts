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

test("first card on a phone", async ({ browser }) => {
  const visit = await arrive(browser, SIZES[0], { person: { id: "first_phone", email: "first@example.com", fullName: null }, handle: "nora", publicName: "Nora Bell", tools: [] });
  const { page } = visit; const log: unknown[] = []; notes.first = log; let taps = 0, n = 0;
  await page.goto(`${SITE}/`).catch(() => {}); await page.waitForTimeout(1500);
  const see = async (name: string) => { await shot(page, `first-${String(++n).padStart(2, "0")}-${name}`, false); await shot(page, `first-${String(n).padStart(2, "0")}-${name}-full`); };
  const press = async (what: ReturnType<Page["locator"]>, name: string, type?: string) => {
    await what.first().waitFor({ timeout: 8000 });
    const at = await what.first().evaluate(e => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), height: Math.round(r.height), inView: r.top >= 0 && r.bottom <= innerHeight, screensAway: +((r.top < 0 ? r.top : Math.max(0, r.bottom - innerHeight)) / innerHeight).toFixed(2) }; });
    taps++; log.push({ name, taps, ...at, ...(type ? { types: type } : {}) });
    if (type !== undefined) await what.first().fill(type); else await what.first().tap();
    await page.waitForTimeout(1200);
  };
  await see("home");
  const cta = page.getByRole("link", { name: "Start your collection" });
  await press(cta, "home: start"); await page.goto(COLLECTION); await page.waitForTimeout(1200);
  await see("arrive");
  const builder = page.getByRole("region", { name: "Build your stack" });
  await press(builder.getByRole("combobox", { name: "Search products" }), "type a tool", "Notion");
  await see("typed");
  await press(builder.getByRole("option").first(), "pick it");
  await see("picked");
  await press(builder.locator("[data-use]"), "what for", "plan my week");
  await press(builder.getByRole("button", { name: /^Sign in to save/ }), "sign in to save");
  await see("signed-in");
  await press(builder.getByRole("button", { name: /^Save \d/ }), "save");
  await see("saved");
  log.push({ afterSave: await builder.innerText(), focus: await page.evaluate(() => document.activeElement?.textContent?.slice(0, 80)) });
  const next = builder.locator("a[class*=next]");
  if (await next.count()) { await press(next, `next step: ${await next.first().innerText()}`); await see("after-next"); }
  const identity = page.locator("#collection-profile");
  await press(identity.getByLabel("Handle", { exact: true }), "handle", "nora");
  await press(identity.getByLabel("Display name", { exact: true }), "name", "Nora Bell");
  await press(identity.getByRole("button", { name: "Save your page details" }), "save details");
  await see("details-saved");
  const share = page.getByRole("region", { name: "Share your tools" });
  await press(share.getByRole("button", { name: "Preview your page" }), "preview");
  await see("preview");
  await press(share.getByLabel(APPROVAL), "approve");
  await see("approved");
  await press(share.getByRole("button", { name: "Publish this preview" }), "publish");
  await see("published");
  await press(share.getByRole("link", { name: "See your page" }), "see page");
  await page.goto(`${SITE}/nora`); await page.waitForTimeout(1000); await see("public");
  log.push({ errors: visit.errors });
  await visit.close();
});

for (const [label, width] of [["phone", 390], ["desktop", 1280]] as const) for (const theme of ["light", "dark"] as const) test(`whose use ${label} ${theme}`, async ({ browser }) => {
  const at = { capturedAt: "2026-12-20T09:00:00.000Z", freshness: "FRESH", period: { start: "2026-12-01", end: "2026-12-19" } };
  const base = (slug: string, name: string, domain: string, headline: string) => ({ product: { slug, name, domain, description: "Made up." }, status: "ACTIVE", level: "DAILY", headline, note: "", primaryLink: { type: "CANONICAL", url: `https://${domain}`, label: `Open ${name}` } });
  const cards = [
    { ...base("github", "GitHub", "github.com", "Where the receipts live."), activity: { ...at, kind: "contributionCalendar", attributionScope: "PERSONAL", provenanceLabel: "GitHub account", total: 57, days: Array.from({ length: 19 }, (_, i) => ({ date: `2026-12-${String(i + 1).padStart(2, "0")}`, count: 3, level: 2 })) } },
    { ...base("devin", "Devin", "devin.ai", "Takes the tickets nobody wants."), activity: { ...at, kind: "headlineMetrics", attributionScope: "ORGANIZATION", provenanceLabel: "Devin organization metrics", primary: { label: "Sessions", value: 412 }, supporting: [{ label: "PRs merged", value: 88 }] } },
    { ...base("clay", "Clay", "clay.com", "Every list starts here."), measurements: [{ metric: "enriched", value: "38400", unit: "rows", period: { kind: "date", start: "2026-12-01", end: "2026-12-19", timezone: "UTC" }, scope: "WORKSPACE", coverage: "COMPLETE", temporality: "CUMULATIVE", aggregation: "NON_ADDITIVE", capturedAt: at.capturedAt, status: "measured", identityBasis: "OWNER_SUPPLIED", activityActor: "UNKNOWN", sample: "owner-supplied", derivation: "SOURCE_REPORTED" }] },
  ];
  const js = (await build({ stdin: { contents: `import { createElement } from "react"; import { createRoot } from "react-dom/client"; import { ProductCard } from "./components/product-card";
    createRoot(document.getElementById("root")).render(createElement("div", { className: "card-grid" }, ${JSON.stringify(cards)}.map((card, index) => createElement(ProductCard, { key: index, card, index }))));`, resolveDir: process.cwd() },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' } })).outputFiles[0].text;
  const page = await (await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, deviceScaleFactor: 2 })).newPage();
  await page.setContent('<main id="root" style="padding:20px"></main>');
  await page.addStyleTag({ content: readFileSync("app/globals.css", "utf8") });
  await page.addScriptTag({ content: js });
  await shot(page, `whose-${label}-${theme}`);
  await page.context().close();
});
test.afterEach(({}, info) => { writeFileSync(`${OUT}/notes-${info.workerIndex}.json`, JSON.stringify(notes, null, 1)); });
