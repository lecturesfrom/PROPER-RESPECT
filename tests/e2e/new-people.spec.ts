import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { build } from "esbuild";
import { expect, test, type Browser, type Page } from "@playwright/test";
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
  fixtureHtml = `<!doctype html><html lang="en"><head><title>Your collection</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>${readFileSync("app/globals.css", "utf8")}\n${styles}</style></head>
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
  await page.route("**/*", route => route.request().url().startsWith(`${COLLECTION}`) ? route.fulfill({ contentType: "text/html", body: fixtureHtml })
    : route.request().url().startsWith(SITE) ? route.continue() : route.abort());
  return { page, newcomer, errors, deletedSignIns, close: () => context.close() };
}

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
async function readable(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(await fits(page)).toBe(true);
}
const toolsLabel = (count: number) => `${count} tool${count === 1 ? "" : "s"}`;

/** Picks the tools before signing in, signs up, and saves the list that came back. */
async function signUpAndSave({ page, newcomer: { tools } }: Visit) {
  await page.goto(COLLECTION);
  const builder = page.getByRole("region", { name: "Build your stack" });
  const search = builder.getByRole("combobox", { name: "Search products" });
  for (const [index, tool] of tools.entries()) {
    await search.fill(tool.name);
    await expect(builder.getByRole("listbox", { name: "Matching products" }).getByRole("option").first()).toContainText(tool.name);
    await search.press("Enter");
    // A tool the directory doesn't know opens its name for checking before it joins the list.
    if (tool.name === "Quillwright") await builder.getByRole("button", { name: "Add to list" }).click();
    await expect(builder.getByRole("heading", { name: `Your list (${index + 1})` })).toBeVisible();
  }
  await readable(page);
  await builder.getByRole("button", { name: `Sign in to save ${toolsLabel(tools.length)}` }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your collection");
  await builder.getByRole("button", { name: `Save ${toolsLabel(tools.length)} privately` }).click();
  await expect(builder.getByRole("status")).toHaveText(`Saved ${toolsLabel(tools.length)} privately. This save made nothing public.`);
}

/** Chooses an address, getting it wrong first the ways people do. */
async function chooseAddress({ page, newcomer: { person, handle, publicName } }: Visit, taken: string | undefined) {
  const identity = page.locator("#collection-profile");
  const handleField = identity.getByLabel("Handle", { exact: true }), nameField = identity.getByLabel("Display name", { exact: true });
  const save = identity.getByRole("button", { name: "Save your page details" });
  const message = page.locator("p.message");
  // Nobody's sign-in email is ever offered as their public name.
  await expect(nameField).toHaveValue(person.fullName ?? "");
  if (!person.fullName) {
    await handleField.fill(handle);
    await nameField.fill(person.email);
    await save.click();
    await expect(message).toHaveText("That's an email address, and your display name is public. Use the name you want people to see.");
    await nameField.fill(publicName);
  }
  for (const [wrong, answer] of [
    ["not a handle!", "Use up to 39 lowercase letters, numbers and hyphens, starting and ending with a letter or number."],
    ["support", "This handle is reserved."],
    ...(taken ? [[taken, "That handle is already claimed."]] : []),
  ]) {
    await handleField.fill(wrong);
    await save.click();
    await expect(message).toHaveText(answer);
  }
  await handleField.fill(handle);
  await save.click();
  await expect(identity.getByText(`Your page address: ${SITE}/${handle}`, { exact: false })).toBeVisible();
}

/** Shares straight away, is told no tool has a line yet, writes them, and publishes. */
async function publish({ page, newcomer: { tools, handle } }: Visit) {
  const share = page.getByRole("region", { name: "Share your tools" });
  // The search listing choice shows a status of its own while it loads, after this one.
  const status = share.getByRole("status").first();
  await share.getByRole("button", { name: "Preview your page" }).click();
  await expect(status).toContainText("Nothing new can be shared.");
  await share.getByRole("button", { name: "Add lines now" }).click();
  const walk = page.getByRole("region", { name: "Go through your tools" });
  for (const tool of tools) {
    await expect(walk.getByRole("heading", { name: tool.name })).toBeFocused();
    await walk.getByRole("textbox", { name: "The line on its card" }).fill(tool.line);
    await walk.getByRole("button", { name: "Save and go on" }).click();
  }
  await expect(walk.getByRole("heading", { name: "Here's your page" })).toBeFocused();
  await walk.getByRole("button", { name: "Preview your page" }).click();
  await expect(status).toHaveText(`Preview ready. ${tools.length} card${tools.length === 1 ? "" : "s"} will be shared.`);
  const preview = share.getByRole("region", { name: "Your visitor’s view" });
  await readable(page);
  await preview.getByLabel(APPROVAL).check();
  await preview.getByRole("button", { name: "Publish this preview" }).click();
  await expect(status).toHaveText(`Shared ${toolsLabel(tools.length)}. Your public page is live.`);
  await expect(share.getByRole("link", { name: `${new URL(SITE).host}/${handle}`, exact: true })).toHaveAttribute("href", `${SITE}/${handle}`);
}

for (const size of SIZES) test(`three new people sign up, publish and are found at once on a ${size.label}, and one of them leaves`, async ({ browser }) => {
  const visits = await Promise.all(newcomers(size).map(newcomer => arrive(browser, size, newcomer)));
  const [casey, priya, sam] = visits;
  await Promise.all(visits.map(signUpAndSave));
  await chooseAddress(casey, undefined);
  await Promise.all([chooseAddress(priya, casey.newcomer.handle), chooseAddress(sam, casey.newcomer.handle)]);
  await Promise.all(visits.map(publish));

  const visitor = await (await browser.newContext({ viewport: { width: size.width, height: size.height } })).newPage();
  await visitor.route("**/*", route => route.request().url().startsWith(SITE) ? route.continue() : route.abort());
  const everyone = visits.map(visit => visit.newcomer);
  for (const newcomer of everyone) {
    expect((await visitor.goto(`${SITE}/${newcomer.handle}`))!.status()).toBe(200);
    await expect(visitor.getByRole("heading", { level: 1, name: newcomer.publicName })).toBeVisible();
    for (const tool of newcomer.tools) await expect(visitor.getByText(tool.line).first()).toBeVisible();
    const html = await visitor.content();
    for (const other of everyone) {
      expect(html).not.toContain(other.person.email);
      if (other !== newcomer) for (const tool of other.tools) expect(html).not.toContain(tool.line);
    }
    await readable(visitor);
  }
  await visitor.goto(`${SITE}/search?q=${casey.newcomer.handle}`);
  await expect(visitor.getByRole("link", { name: /Casey Rivers/ })).toBeVisible();
  await visitor.goto(`${SITE}/tools/clay`);
  await expect(visitor.getByText(`@${casey.newcomer.handle}`, { exact: false })).toBeVisible();
  await expect(visitor.getByText(`@${priya.newcomer.handle}`, { exact: false })).toBeVisible();

  // Signed in as someone else, another person's records are out of reach by name or by id.
  const caseysTools = await backend.call("query", "onboarding:sharingCards", { paginationOpts: { numItems: 5, cursor: null } }, casey.newcomer.person);
  const propId = ((caseysTools as { value: { page: { prop: { _id: string } }[] } }).value.page)[0].prop._id;
  expect(await backend.call("query", "inventory:detail", { propId }, priya.newcomer.person)).toEqual({ value: null });
  expect(await backend.call("mutation", "inventory:save", { propId, operationId: "not-mine", expectedVersion: 2, status: "ACTIVE", goTo: false, headline: "Mine now", note: "" }, priya.newcomer.person))
    .toMatchObject({ failure: { data: "Relationship unavailable." } });
  expect(await backend.call("query", "onboarding:sharingCards", { paginationOpts: { numItems: 5, cursor: null } }, null)).toHaveProperty("failure");

  // Casey leaves. Their page, records and sign-in go; the other two stay exactly as they were.
  const data = casey.page.locator("#collection-data");
  await data.getByRole("button", { name: "Delete your account" }).click();
  await data.getByLabel("Type delete to confirm").fill("no");
  await data.getByRole("button", { name: "Delete my account" }).click();
  await expect(data.getByRole("alert")).toHaveText("Type delete to confirm.");
  expect((await visitor.goto(`${SITE}/${casey.newcomer.handle}`))!.status()).toBe(200);
  await readable(casey.page);
  await data.getByLabel("Type delete to confirm").fill("delete");
  await data.getByRole("button", { name: "Delete my account" }).click();
  await expect(casey.page.getByRole("heading", { level: 1 })).toHaveText("Your page is gone");
  await expect(casey.page.getByRole("status")).toHaveText("Your public page is down, your records are being cleared and your sign-in is deleted.");
  expect(casey.deletedSignIns).toEqual([casey.newcomer.person.id]);
  await readable(casey.page);
  expect((await visitor.goto(`${SITE}/${casey.newcomer.handle}`))!.status()).toBe(404);
  await visitor.goto(`${SITE}/tools/clay`);
  await expect(visitor.getByText(`@${priya.newcomer.handle}`, { exact: false })).toBeVisible();
  await expect(visitor.getByText(`@${casey.newcomer.handle}`, { exact: false })).toHaveCount(0);
  await expect.poll(async () => {
    const rows = JSON.stringify(await backend.rows());
    return [casey.newcomer.person.id, casey.newcomer.handle, ...casey.newcomer.tools.map(tool => tool.line)].filter(text => rows.includes(text));
  }).toEqual([]);
  for (const { newcomer } of [priya, sam]) {
    expect((await visitor.goto(`${SITE}/${newcomer.handle}`))!.status()).toBe(200);
    for (const tool of newcomer.tools) await expect(visitor.getByText(tool.line).first()).toBeVisible();
  }
  expect(visits.flatMap(visit => visit.errors)).toEqual([]);
  await visitor.context().close();
  await Promise.all(visits.map(visit => visit.close()));
});

test("someone with a connected mailbox is told to disconnect it first, and nothing is deleted", async ({ browser }) => {
  const size = SIZES[0];
  const visit = await arrive(browser, size, { person: { id: "user_mail", email: "mail@example.com", fullName: "Mo Diaz" }, handle: "mo", publicName: "Mo Diaz", tools: [{ name: "Clay", line: "" }] });
  await signUpAndSave(visit);
  await backend.connectMailbox(visit.newcomer.person);
  const data = visit.page.locator("#collection-data");
  await data.getByRole("button", { name: "Delete your account" }).click();
  await data.getByLabel("Type delete to confirm").fill("delete");
  await data.getByRole("button", { name: "Delete my account" }).click();
  await expect(data.getByRole("alert")).toHaveText("Disconnect your mailbox under Bring in your usage first, so Google removes this app's access. Then delete your account.");
  await expect(data.getByRole("alert")).toBeInViewport();
  await expect(visit.page.getByRole("heading", { level: 1 })).toHaveText("Your collection");
  expect(visit.deletedSignIns).toEqual([]);
  expect(await backend.call("query", "onboarding:getState", {}, visit.newcomer.person)).toMatchObject({ value: { user: { authSubject: "user_mail" }, cards: [{ product: { name: "Clay" } }] } });
  expect(visit.errors).toEqual([]);
  await visit.close();
});

test("someone who loses their connection is told what happens to what they save, and only once it has been gone a while", async ({ browser }) => {
  const visit = await arrive(browser, SIZES[0], { person: { id: "user_train", email: "train@example.com", fullName: "Ty Reed" }, handle: "ty", publicName: "Ty Reed", tools: [{ name: "Clay", line: "" }] });
  await signUpAndSave(visit);
  const connection = (change: Record<string, unknown>) => visit.page.evaluate(state => (window as unknown as { setConnection: (state: unknown) => void }).setConnection(state), change);
  const notice = visit.page.getByRole("status").filter({ hasText: "No connection." });
  await connection({ isWebSocketConnected: false });
  await expect(notice).toHaveCount(0);
  await expect(notice).toHaveText("No connection. Everything you saved is safe. Anything you save now waits in this tab until you're back online.");
  // A long list's save button rests above the line, where it can still be pressed.
  const builder = visit.page.getByRole("region", { name: "Build your stack" });
  await builder.getByRole("combobox", { name: "Search products" }).fill("Notion, Figma, Slack, Zoom, Canva");
  await visit.page.keyboard.press("Enter");
  await builder.getByRole("textbox", { name: "I use it to, for Notion (optional)" }).focus();
  const save = await builder.getByRole("button", { name: "Save 5 tools privately" }).boundingBox(), line = await notice.boundingBox();
  expect(save!.y + save!.height).toBeLessThanOrEqual(line!.y);
  await builder.getByRole("button", { name: "Save 5 tools privately" }).click({ trial: true });
  await connection({ inflightMutations: 1 });
  await expect(notice).toContainText("Your last change is waiting in this tab");
  await readable(visit.page);
  await connection({ isWebSocketConnected: true, inflightMutations: 0 });
  await expect(notice).toHaveCount(0);
  expect(visit.errors).toEqual([]);
  await visit.close();
});

test("someone who finishes each tool's sentence on their list goes from picking to a live page with nothing else to fill in", async ({ browser }) => {
  const visit = await arrive(browser, SIZES[0], { person: { id: "user_quick", email: "quick@example.com", fullName: "Ines Duarte" }, handle: "ines", publicName: "Ines Duarte", tools: [] });
  const { page } = visit;
  await page.goto(COLLECTION);
  const builder = page.getByRole("region", { name: "Build your stack" });
  await builder.getByRole("combobox", { name: "Search products" }).fill("Clay, Quillwright");
  await page.keyboard.press("Enter");
  await builder.getByRole("textbox", { name: "I use it to, for Clay (optional)" }).fill("Find people");
  await expect(builder.getByText("Its card says: I use Clay most weeks to find people.")).toBeVisible();
  // With text at twice its size on the same phone, the list still fits its panel and a name still reads as a name.
  const textSize = (size: string) => page.evaluate(value => { document.documentElement.style.fontSize = value; }, size);
  await textSize("200%");
  expect(await builder.evaluate(panel => panel.scrollWidth <= panel.clientWidth)).toBe(true);
  expect((await builder.getByText("Quillwright", { exact: true }).first().boundingBox())!.height).toBeLessThan(80);
  await textSize("");
  await page.keyboard.press("Enter");
  await expect(builder.getByRole("textbox", { name: "I use it to, for Quillwright (optional)" })).toBeFocused();
  await page.keyboard.type("I write everything in it");
  await readable(page);
  // The words come back with the list after signing in.
  await builder.getByRole("button", { name: "Sign in to save 2 tools" }).click();
  await expect(builder.getByRole("textbox", { name: "I use it to, for Clay (optional)" })).toHaveValue("Find people");
  await builder.getByRole("button", { name: "Save 2 tools privately" }).click();
  // No address yet, so the next step is the address, not a share step that would send them back for it.
  const next = builder.getByRole("link", { name: "Next: pick your page address" });
  await expect(next).toBeFocused();
  await next.click();
  await expect(page.locator("#collection-profile")).toBeInViewport();
  await expect(page.getByRole("region", { name: "Go through your tools" })).toHaveCount(0);
  await chooseAddress(visit, undefined);
  const share = page.getByRole("region", { name: "Share your tools" });
  await share.getByRole("button", { name: "Preview your page" }).click();
  await expect(share.getByRole("status").first()).toHaveText("Preview ready. 2 cards will be shared.");
  await share.getByLabel(APPROVAL).check();
  await share.getByRole("button", { name: "Publish this preview" }).click();
  await expect(share.getByRole("status").first()).toHaveText("Shared 2 tools. Your public page is live.");
  await page.goto(`${SITE}/ines`);
  await expect(page.getByText("I use Clay most weeks to find people.")).toBeVisible();
  await expect(page.getByText("I write everything in it.")).toBeVisible();
  expect(visit.errors).toEqual([]);
  await visit.close();
});
