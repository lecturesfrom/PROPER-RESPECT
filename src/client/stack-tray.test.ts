import { expect, test } from "vitest";
import { addedMessage, directoryNote, emptyTray, listedNames, pasteList, TRAY_LEVELS, nextActiveOption, resolveTypedWhenReady, saveAttempt, saveButtonLabel, savedMessage, savedNextStep, TRAY_LIMIT, TYPED_NAME_MAX, levelChoice, savePicks, sentenceStart, TRAY_USE_MAX, trayLine, trayPicks, trayReducer, type Tray, type TrayChoice, type TrayEntry } from "./stack-tray";
import { resolveListedName, resolveTypedPick } from "./typed-pick";

const windsurf: TrayEntry = { slug: "windsurf", name: "Windsurf", domain: "windsurf.com" };
const firecrawl: TrayEntry = { slug: "firecrawl", name: "Firecrawl", domain: "firecrawl.dev" };
const clay: TrayEntry = { slug: "clay", name: "Clay", domain: "clay.com" };
const slack: TrayEntry = { slug: "slack", name: "Slack", domain: "slack.com" };
const vercel: TrayEntry = { slug: "vercel", name: "Vercel", domain: "vercel.com" };
const OVER_LIMIT = 2;
const CREATED = 4;
const SAVED = 6;
const FIELD_NOTES_KEY = 'typed:["field notes","field-notes.example"]';

test("a list adds its tools as used weekly, skipping saved products and ones already listed", () => {
  const listed = trayReducer(emptyTray, { type: "addEntry", entry: clay, held: [] });
  const tray = trayReducer(listed, { type: "addMany", picks: [{ kind: "directory", entry: firecrawl }, { kind: "directory", entry: clay }, { kind: "directory", entry: vercel }], held: ["vercel"] });
  expect(tray.items).toEqual([
    { key: "directory:clay", kind: "directory", slug: "clay", name: "Clay", domain: "clay.com", status: "ACTIVE", level: "WEEKLY" },
    { key: "directory:firecrawl", kind: "directory", slug: "firecrawl", name: "Firecrawl", domain: "firecrawl.dev", status: "ACTIVE", level: "WEEKLY" },
  ]);
  expect(tray.lastAdded).toEqual({ added: 1, alreadySaved: 1, alreadyListed: 1, overLimit: 0 });
  expect(addedMessage(tray.lastAdded!)).toBe("Added 1 to your list. 1 already saved. 1 already in your list.");
});

function addTyped(tray: Tray, name: string, website?: string, held: readonly string[] = []): Tray {
  const resolution = resolveTypedPick(name, website);
  if (resolution.kind === "refused") throw new Error(resolution.message);
  return trayReducer(tray, { type: "addTyped", name, website, resolution, held });
}

test("a typed product keeps its trimmed name and website, and one named exactly like a directory product joins as that product", () => {
  const typed = addTyped(emptyTray, "  Field   Notes ", " field-notes.example ");
  expect(typed.items).toEqual([{ key: FIELD_NOTES_KEY, kind: "typed", name: "Field Notes", website: "field-notes.example", status: "ACTIVE", level: "WEEKLY" }]);
  const matched = addTyped(typed, "clay");
  expect(matched.items.map(item => item.key)).toEqual([FIELD_NOTES_KEY, "directory:clay"]);
  expect(addTyped(matched, "   ")).toBe(matched);
});

test("Windsurf from search and then a typed codeium alias make one entry", () => {
  const tray = addTyped(trayReducer(emptyTray, { type: "addEntry", entry: windsurf, held: [] }), "codeium");
  expect(tray.items).toEqual([{ key: "directory:windsurf", kind: "directory", slug: "windsurf", name: "Windsurf", domain: "windsurf.com", status: "ACTIVE", level: "WEEKLY" }]);
  expect(tray.lastAdded).toEqual({ added: 0, alreadySaved: 0, alreadyListed: 1, overLimit: 0 });
  expect(trayPicks(tray)).toEqual([{ kind: "directory", slug: "windsurf", status: "ACTIVE", level: "WEEKLY" }]);
});

test("a typed Codeium first and then Windsurf from search make one entry, and a saved Windsurf is not added again", () => {
  const typed = addTyped(emptyTray, "Codeium");
  expect(typed.items.map(item => item.key)).toEqual(["directory:windsurf"]);
  const tray = trayReducer(typed, { type: "addEntry", entry: windsurf, held: [] });
  expect(tray.items.map(item => item.key)).toEqual(["directory:windsurf"]);
  expect(tray.lastAdded).toEqual({ added: 0, alreadySaved: 0, alreadyListed: 1, overLimit: 0 });
  expect(addTyped(emptyTray, "codeium", undefined, ["windsurf"]).lastAdded).toEqual({ added: 0, alreadySaved: 1, alreadyListed: 0, overLimit: 0 });
});

test("a typed website on a directory domain joins as that product; an unknown product stays typed", () => {
  expect(resolveTypedPick("My editor", "codeium.com")).toEqual({ kind: "directory", entry: windsurf });
  expect(addTyped(emptyTray, "My editor", "https://codeium.com/").items.map(item => item.key)).toEqual(["directory:windsurf"]);
  expect(resolveTypedPick("Field Notes", "field-notes.example")).toEqual({ kind: "typed", domain: "field-notes.example" });
  expect(resolveTypedPick("Portal", "https://www.Payroll.example/login")).toEqual({ kind: "typed", domain: "payroll.example" });
  expect(resolveTypedPick("Portal")).toEqual({ kind: "typed", domain: "" });
  expect(addTyped(emptyTray, "Field Notes", "field-notes.example").items).toEqual([
    { key: FIELD_NOTES_KEY, kind: "typed", name: "Field Notes", website: "field-notes.example", status: "ACTIVE", level: "WEEKLY" },
  ]);
});

test("typed products are the same entry when the server would make them one product: same name and website domain", () => {
  const payroll = addTyped(emptyTray, "Portal", "payroll.example");
  const both = addTyped(payroll, "Portal", "expenses.example");
  expect(trayPicks(both)).toEqual([
    { kind: "typed", name: "Portal", website: "payroll.example", status: "ACTIVE", level: "WEEKLY" },
    { kind: "typed", name: "Portal", website: "expenses.example", status: "ACTIVE", level: "WEEKLY" },
  ]);
  expect(both.lastAdded).toEqual({ added: 1, alreadySaved: 0, alreadyListed: 0, overLimit: 0 });

  const respelled = addTyped(payroll, "portal", "https://www.payroll.example/");
  expect(trayPicks(respelled)).toEqual([{ kind: "typed", name: "Portal", website: "payroll.example", status: "ACTIVE", level: "WEEKLY" }]);
  expect(respelled.lastAdded).toEqual({ added: 0, alreadySaved: 0, alreadyListed: 1, overLimit: 0 });

  const bare = addTyped(addTyped(emptyTray, "Portal"), "Portal");
  expect(trayPicks(bare)).toEqual([{ kind: "typed", name: "Portal", status: "ACTIVE", level: "WEEKLY" }]);
  expect(bare.lastAdded).toEqual({ added: 0, alreadySaved: 0, alreadyListed: 1, overLimit: 0 });
  expect(addTyped(addTyped(emptyTray, "Field Notes"), "field  notes").lastAdded).toEqual({ added: 0, alreadySaved: 0, alreadyListed: 1, overLimit: 0 });
});

test("a directory name joins as that product only without a website or with one on its domain; another website stays typed", () => {
  const onSlack = [undefined, "https://slack.com", "https://app.slack.com", "www.slack.com/downloads"];
  expect(onSlack.map(website => resolveTypedPick("Slack", website))).toEqual(onSlack.map(() => ({ kind: "directory", entry: slack })));
  expect(resolveTypedPick("Slack", "https://other.example")).toEqual({ kind: "typed", domain: "other.example" });
  expect(resolveTypedPick("Slack", "https://notslack.com")).toEqual({ kind: "typed", domain: "notslack.com" });

  const tray = addTyped(emptyTray, "Slack", "https://other.example", ["slack"]);
  expect(tray.lastAdded).toEqual({ added: 1, alreadySaved: 0, alreadyListed: 0, overLimit: 0 });
  expect(trayPicks(tray)).toEqual([{ kind: "typed", name: "Slack", website: "https://other.example", status: "ACTIVE", level: "WEEKLY" }]);
});

test("a name and website the server would refuse are refused with its message before anything is added", () => {
  expect(resolveTypedPick("GitHub", "notion.so")).toEqual({ kind: "refused", message: "That website does not match the named catalog product. Correct the name or website." });
  expect(resolveTypedPick("Tool", "javascript:alert(1)")).toEqual({ kind: "refused", message: "Use a public HTTP or HTTPS product website without credentials, or leave it blank." });
});

test("a level and removal change only the named item, picks send the level with its status, and keep tray order", () => {
  const tray = [
    { type: "addEntry", entry: firecrawl, held: [] },
    { type: "addTyped", name: "Field Notes", resolution: { kind: "typed", domain: "" }, held: [] },
    { type: "addEntry", entry: clay, held: [] },
    { type: "setLevel", key: "directory:clay", level: "STOPPED" },
    { type: "setLevel", key: 'typed:["field notes",""]', level: "TESTING" },
    { type: "remove", key: "directory:firecrawl" },
  ] as const;
  const result = tray.reduce<Tray>((current, action) => trayReducer(current, action), emptyTray);
  expect(trayPicks(result)).toEqual([
    { kind: "typed", name: "Field Notes", status: "TESTING", level: "TESTING" },
    { kind: "directory", slug: "clay", status: "ARCHIVED", level: "STOPPED" },
  ]);
  expect(saveButtonLabel(result.items.length)).toBe("Save 2 tools privately");
  expect(saveButtonLabel(1)).toBe("Save 1 tool privately");
});

test("the tray holds at most the server's limit and says how many it left out", () => {
  const entries = Array.from({ length: TRAY_LIMIT + OVER_LIMIT }, (_, index) => ({ slug: `tool-${index}`, name: `Tool ${index}`, domain: `tool${index}.example` }));
  const tray = trayReducer(emptyTray, { type: "addMany", picks: entries.map(entry => ({ kind: "directory" as const, entry })), held: [] });
  expect(tray.items).toHaveLength(TRAY_LIMIT);
  expect(tray.lastAdded).toEqual({ added: TRAY_LIMIT, alreadySaved: 0, alreadyListed: 0, overLimit: OVER_LIMIT });
  expect(addedMessage(tray.lastAdded!)).toBe("Added 100 to your list. Your list holds 100 tools. Save these first, then add the rest.");
});

test("saving empties the tray and reports what the server did", () => {
  const tray = trayReducer(trayReducer(emptyTray, { type: "addEntry", entry: clay, held: [] }), { type: "saved", result: { created: CREATED, confirmed: 1, unchanged: 1 } });
  expect(tray).toEqual({ items: [], lastAdded: null, saved: { saved: SAVED, created: CREATED, confirmed: 1, unchanged: 1, withoutLine: 1 } });
  expect(savedMessage(tray.saved!)).toBe("Saved 5 tools privately. This save made nothing public. 1 discovery was confirmed. 1 already in your collection was left as it is, public or private.");
  expect(trayReducer(tray, { type: "addEntry", entry: firecrawl, held: [] }).saved).toBeNull();
});

test("arrow keys from no active option go to the first or last option, then wrap", () => {
  const DOWN = 1;
  const UP = -1;
  const UNSET = -1;
  const NINE = 9;
  const LAST = 8;
  const MIDDLE = 3;
  const cases = [
    [UNSET, DOWN, 0, UNSET], [UNSET, UP, 0, UNSET],
    [UNSET, DOWN, 1, 0], [UNSET, UP, 1, 0], [0, DOWN, 1, 0], [0, UP, 1, 0],
    [UNSET, DOWN, NINE, 0], [UNSET, UP, NINE, LAST], [LAST, DOWN, NINE, 0], [0, UP, NINE, LAST],
    [MIDDLE, UP, NINE, MIDDLE - 1], [MIDDLE, DOWN, NINE, MIDDLE + 1],
  ] as const;
  expect(cases.map(([current, step, count]) => nextActiveOption(current, step, count))).toEqual(cases.map(([, , , expected]) => expected));
});

test("a retry of the same picks reuses its operation, and any change in picks or order starts a new one", () => {
  const ids = ["first", "second", "third"];
  const next = () => ids.shift()!;
  const picks = [{ kind: "directory", slug: "clay", status: "ACTIVE", level: "WEEKLY" }, { kind: "directory", slug: "slack", status: "ACTIVE", level: "WEEKLY" }] as const;
  const first = saveAttempt(null, picks, next);
  expect(first.operationId).toBe("first");
  expect(saveAttempt(first, [...picks], next).operationId).toBe("first");
  expect(saveAttempt(first, [picks[1], picks[0]], next).operationId).toBe("second");
  expect(saveAttempt(first, [{ ...picks[0], status: "TESTING" }, picks[1]], next).operationId).toBe("third");
});

test("a save that only meets tools already in the collection promises nothing about their privacy", () => {
  expect(savedMessage({ saved: 2, created: 0, confirmed: 0, unchanged: 2 }))
    .toBe("No new tools were saved. This save made nothing public. 2 already in your collection were left as they are, public or private.");
  expect(savedMessage({ saved: 1, created: 1, confirmed: 0, unchanged: 0 })).toBe("Saved 1 tool privately. This save made nothing public.");
});

test("a typed name longer than the server allows never joins the tray", () => {
  const typed = (name: string) => trayReducer(emptyTray, { type: "addTyped", name, resolution: { kind: "typed", domain: "" }, held: [] });
  expect(typed("x".repeat(TYPED_NAME_MAX)).items).toHaveLength(1);
  expect(typed("x".repeat(TYPED_NAME_MAX + 1)).items).toEqual([]);
  expect(TYPED_NAME_MAX).toBe(160);
});

test("a typed pick is refused until the directory can resolve it", () => {
  expect(resolveTypedWhenReady(null, "Portal", "payroll.example"))
    .toEqual({ kind: "refused", message: "The product list is still loading. Add this tool again in a moment." });
  expect(resolveTypedWhenReady(() => ({ kind: "typed", domain: "payroll.example" }), "Portal", "payroll.example"))
    .toEqual({ kind: "typed", domain: "payroll.example" });
});

test("when the product list fails to load, every message says to reload and none offers adding by name", () => {
  expect(directoryNote("failed")).toBe("The product list did not load. Reload the page to try again.");
  expect(directoryNote("loading")).toBe("Loading the product list…");
  expect(resolveTypedWhenReady(null, "Portal", undefined, "failed"))
    .toEqual({ kind: "refused", message: "The product list did not load. Reload the page to try again." });
});

test("the tray offers the seven levels cold to hot, each with its definition", () => {
  expect(TRAY_LEVELS.map(option => [option.key, option.label])).toEqual([
    ["TRIED_NOT_ADOPTED", "Tried, didn't adopt"], ["STOPPED", "Stopped using"], ["PAUSED", "Paused"], ["OCCASIONAL", "Occasionally"],
    ["TESTING", "Testing"], ["WEEKLY", "Weekly"], ["DAILY", "Daily"],
  ]);
  expect(TRAY_LEVELS.every(option => option.definition.length > 0)).toBe(true);
});

test("after a save the next step is the walkthrough when a tool was added, and sharing when nothing was", () => {
  // A new or confirmed tool has no line yet, so the walkthrough has it waiting.
  expect(savedNextStep({ saved: 2, created: 1, confirmed: 0, unchanged: 1 })).toEqual({ href: "#walkthrough", label: "Next: go through your tools one at a time" });
  expect(savedNextStep({ saved: 1, created: 0, confirmed: 1, unchanged: 0 })).toEqual({ href: "#walkthrough", label: "Next: go through your tools one at a time" });
  // Nothing new: the walkthrough may have nothing waiting and no section on the page, so the link goes to sharing.
  expect(savedNextStep({ saved: 2, created: 0, confirmed: 0, unchanged: 2 })).toEqual({ href: "#share-all", label: "Next: share your page" });
  // Every tool came with its line, so there is nothing to go through.
  expect(savedNextStep({ saved: 2, created: 2, confirmed: 0, unchanged: 0, withoutLine: 0 })).toEqual({ href: "#share-all", label: "Next: share your page" });
  expect(savedNextStep({ saved: 2, created: 2, confirmed: 0, unchanged: 0, withoutLine: 1 }).href).toBe("#walkthrough");
  // Three with a line make a page, so the other forty nine don't stand between someone and theirs.
  // With no address yet there is nothing to share, so that comes first, and lines still come before it.
  expect(savedNextStep({ saved: 1, created: 1, confirmed: 0, unchanged: 0, withoutLine: 0 }, true)).toEqual({ href: "#collection-profile", label: "Next: pick your page address" });
  expect(savedNextStep({ saved: 1, created: 1, confirmed: 0, unchanged: 0, withoutLine: 1 }, true).href).toBe("#walkthrough");
  expect([48, 49, 50].map(withoutLine => savedNextStep({ saved: 52, created: 52, confirmed: 0, unchanged: 0, withoutLine }).href)).toEqual(["#share-all", "#share-all", "#walkthrough"]);
});

test("finishing the sentence on a tool's row writes its card's line, in the tense of its level", () => {
  const line = (use: string, choice: TrayChoice = levelChoice("DAILY")) => trayLine({ name: "Notion", ...choice, use });
  expect(line("take notes")).toBe("I use Notion daily to take notes.");
  expect(line("  to Take  notes. ")).toBe("I use Notion daily to take notes.");
  expect(line("SEO briefs")).toBe("I use Notion daily to SEO briefs.");
  expect(line("plan trips", levelChoice("STOPPED"))).toBe("I don't use Notion anymore, but I used it to plan trips.");
  expect(line("plan trips", levelChoice("TESTING"))).toBe("I'm testing Notion to plan trips.");
  expect(line("I live in it")).toBe("I live in it.");
  // A name this long leaves no room for a line that names it, and what they wrote is what has to stay.
  const words = "w".repeat(TRAY_USE_MAX);
  expect(trayLine({ name: "N".repeat(TYPED_NAME_MAX), ...levelChoice("WEEKLY"), use: words })).toBe(`I use it to ${words}.`);
  expect([line(""), line("  "), line("to "), line(".")]).toEqual(["", "", "", ""]);
  expect([levelChoice("WEEKLY"), levelChoice("PAUSED"), levelChoice("TESTING"), { status: "ARCHIVED" } as const].map(sentenceStart)).toEqual(["I use it to", "I used it to", "I'm testing it to", "I used it to"]);
});

test("a save sends the line that was on screen and never the words it was made from; a blank one sends none", () => {
  const listed = [clay, slack].reduce((tray, entry) => trayReducer(tray, { type: "addEntry", entry, held: [] }), emptyTray);
  const [first, second] = listed.items;
  const filled = trayReducer(trayReducer(listed, { type: "setUse", key: first.key, use: "build lists" }), { type: "setUse", key: second.key, use: "   " });
  expect(savePicks(filled)).toEqual([
    { kind: "directory", slug: "clay", status: "ACTIVE", level: "WEEKLY", headline: "I use Clay most weeks to build lists." },
    { kind: "directory", slug: "slack", status: "ACTIVE", level: "WEEKLY" },
  ]);
  // Changing the level keeps the words and rewrites the line around them.
  expect(savePicks(trayReducer(filled, { type: "setLevel", key: first.key, level: "STOPPED" }))[0].headline).toBe("I don't use Clay anymore, but I used it to build lists.");
  expect(trayReducer(filled, { type: "saved", result: { created: 2, confirmed: 0, unchanged: 0 } }).saved?.withoutLine).toBe(1);
  // The blank one was saved before, with whatever it said then, so this save leaves nothing to go through.
  expect(trayReducer(filled, { type: "saved", result: { created: 1, confirmed: 0, unchanged: 1, items: [{ outcome: "CREATED" }, { outcome: "UNCHANGED" }] } }).saved).toEqual({ saved: 2, created: 1, confirmed: 0, unchanged: 1, withoutLine: 0 });
  expect(trayReducer(listed, { type: "setUse", key: first.key, use: "x".repeat(TRAY_USE_MAX + 5) }).items[0].use).toHaveLength(TRAY_USE_MAX);
});

test("a typed or pasted list is split into its names once each, and one name is not a list", () => {
  expect(listedNames("Notion, figma;Spotify\n- Notion\n2. Procreate\n• OBS Studio,,")).toEqual(["Notion", "figma", "Spotify", "Procreate", "OBS Studio"]);
  expect(listedNames("DaVinci Resolve")).toEqual([]);
  expect(listedNames(`Notion, ${"x".repeat(TYPED_NAME_MAX + 1)}`)).toEqual(["Notion"]);
});

test("a pasted list replaces what is selected, keeps the rest, and one name pastes as it is", () => {
  expect(pasteList("", 0, 0, "Notion\r\nFigma\r\n")).toBe("Notion, Figma");
  expect(pasteList("video editor", 0, 12, "Notion\nFigma")).toBe("Notion, Figma");
  expect(pasteList("Clay, ", 6, 6, "Notion\nFigma")).toBe("Clay, Notion, Figma");
  expect(pasteList("Clay, old, Exa", 6, 9, "Notion\nFigma")).toBe("Clay, Notion, Figma, Exa");
  expect(pasteList("", 0, 0, "Notion\nNotion")).toBe("Notion");
  expect(pasteList("", 0, 0, "Notion\n")).toBeUndefined();
});

test("a listed web address is the product whose page it is under, never a neighbour on the same domain", () => {
  const named = (text: string) => { const pick = resolveListedName(text); return pick.kind === "directory" ? pick.entry.slug : pick.name; };
  expect(named("https://docs.google.com/spreadsheets/d/1/edit")).toBe("google-sheets");
  expect(named("docs.google.com/spreadsheets/d/1?next=https://example.com")).toBe("google-sheets");
  expect(named("docs.google.com")).toBe("google-docs");
  expect(named("https://www.figma.com/")).toBe("figma");
  expect(named("docs.google.com/something-new")).toBe("docs.google.com/something-new");
  expect(named("Node.js things.")).toBe("Node.js things.");
});

test("a listed name joins as the product it names by name, alias or website, and says how many joined as typed", () => {
  const picks = ["excel", "GitHub", "github.com", "Quillwright"].map(resolveListedName);
  expect(picks.map(pick => pick.kind === "directory" ? pick.entry.slug : pick.name)).toEqual(["microsoft-excel", "github", "github", "Quillwright"]);
  const tray = trayReducer(emptyTray, { type: "addMany", picks, held: [] });
  expect(tray.lastAdded).toEqual({ added: 3, alreadySaved: 0, alreadyListed: 1, overLimit: 0, byName: 1 });
  expect(addedMessage(tray.lastAdded!)).toBe("Added 3 to your list. 1 already in your list. 1 isn't in our product list, so its card shows the name as you typed it.");
});
