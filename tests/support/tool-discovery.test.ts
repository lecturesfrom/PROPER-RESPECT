import { readFileSync } from "node:fs";
import { resolveTypedCatalogProduct } from "../../src/domain/typed-product";
import { expect, test, vi } from "vitest";
import { parseMeasurementImport, reviewMeasurementImports } from "../../src/domain/measurements";
import { stopDiscovery, requestAccess, emptyState, catalog, identify, packet, ranking, observe, readMac } from "../../discovery/core.mjs";

const now = new Date("2027-01-31T13:00:00.000Z");
const focus = { active: true, focused: true, idle: "active", incognito: false };

test("only recognized, focused, non-idle HTTPS tools count", () => {
  const tab = { ...focus, url: "https://github.com/org/repo/pull/1?secret=abc" };
  expect(identify(tab)).toBe("github");
  for (const change of [{ active: false }, { incognito: true }, { focused: false }, { idle: "idle" },
    { idle: "locked" }, { url: "http://github.com" }, { url: "https://github.com.fake.test" },
    { url: "https://private@github.com" }, { url: "https://github.com:9000" }, { url: undefined }]) {
    expect(identify({ ...tab, ...change })).toBeUndefined();
  }
});

test("deduplicates days across rebrands and devices; declines stale or unknown observations", () => {
  const web = observe({}, identify({ ...focus, url: "https://notebooklm.google.com/notebook/example" }), now);
  const again = observe(web, identify({ ...focus, url: "https://notebook.google.com/notebook/example" }), now);
  expect(again).toEqual({ "gemini-notebook": ["2027-01-31"] });
  const mac = readMac(JSON.stringify({ format: "proper-mac-days-v1", days: { slack: ["2027-01-01", "2027-01-02", "2027-01-31"], private: ["2027-01-31"] } }), now);
  expect(ranking({ ...again, slack: ["2027-01-31"], github: ["2027-02-01", "invalid"] }, mac, now))
    .toEqual([{ id: "slack", name: "Slack", days: 2 }, { id: "gemini-notebook", name: "Gemini Notebook", days: 1 }]);
  expect(() => readMac('{"days":{}}', now)).toThrow();
  expect(() => readMac(JSON.stringify(packet("slack", mac, {}, now)), now)).toThrow(/Another tool/);
});

const appPaths: Record<string, string> = {
  chatgpt: "c/example", claude: "chat/example", clay: "workspaces/1", devin: "sessions/1",
  figma: "design/example", gemini: "app", "gemini-notebook": "notebook/example", github: "dashboard",
  gmail: "mail/u/0/", "google-calendar": "calendar/u/0/", "google-drive": "drive/my-drive",
  "google-meet": "abc-defg-hij", linear: "org/issue/example", notion: "a".repeat(32),
  posthog: "project/1", slack: "client/example", vercel: "dashboard", vscode: "github/org/repo", zoom: "wc/123",
};

test("every source exports only one tool as an importable partial snapshot", () => {
  for (const tool of catalog) {
    for (const host of tool.hosts) expect(identify({ ...focus, url: "https://" + host + "/" + appPaths[tool.id] })).toBe(tool.id);
    const body = JSON.stringify(packet(tool.id, { [tool.id]: ["2027-01-30"], private: ["2027-01-29"] }, {}, now));
    expect(body).not.toContain("private");
    expect(body).not.toContain("2027-01-30");
    const rows = reviewMeasurementImports([parseMeasurementImport(body)]);
    expect(rows).toMatchObject([{ metric: "observed_foreground_days", value: "1", scope: "DEVICE", coverage: "PARTIAL", aggregation: "NON_ADDITIVE" }]);
  }
  expect(() => packet("github", {}, {}, now)).toThrow();
});

test("factory rejects duplicate identities, wildcard grants or ambiguous native matches", () => {
  const ids = catalog.map(tool => tool.id);
  const hosts = catalog.flatMap(tool => tool.hosts);
  const bundles = catalog.flatMap(tool => tool.bundles);
  for (const values of [ids, hosts, bundles]) expect(new Set(values).size).toBe(values.length);
  for (const host of hosts) expect(host).toMatch(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/);
  for (const bundle of bundles) expect(bundle).toMatch(/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/);
  for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
});

test("Mac import never turns unknown app names or invalid dates into days", () => {
  const days = { slack: ["2027-02-29", "2027-01-30"], github: ["2027-01-01"], gmail: ["2027-01-30"] };
  expect(readMac(JSON.stringify({ format: "proper-mac-days-v1", days }), now)).toEqual({ slack: ["2027-01-30"] });
  expect(() => readMac(JSON.stringify({ format: "proper-mac-days-v1", days: { slack: "secret" } }), now)).toThrow();
  expect(() => readMac("x".repeat(64001), now)).toThrow();
});

test("waiting for the first sample is not a permission failure or a second start prompt", () => {
  expect(emptyState(false, false)).toContain("Start discovery");
  expect(emptyState(true, false)).toContain("permissions");
  expect(emptyState(true, true)).toContain("Stay active on a supported site");
  expect(emptyState(true, true)).not.toMatch(/start discovery|permission/i);
});

test("a confirmed grant starts without waiting for a delayed prompt callback; timeout allows retry", async () => {
  vi.useFakeTimers();
  try {
    const delayed = () => new Promise<boolean>(() => {});
    const grant = requestAccess({ request: delayed, contains: async () => true });
    await vi.advanceTimersByTimeAsync(500);
    expect(await grant).toBe(true);
    const missing = { request: delayed, contains: async () => false };
    const timed = requestAccess(missing);
    await vi.advanceTimersByTimeAsync(30000);
    expect(await timed).toBeUndefined();
    expect(await requestAccess({ ...missing, request: async () => false })).toBe(false);
    expect(await requestAccess({ ...missing, request: async () => true })).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("documentation and ambiguous visits never become exportable observations", () => {
  for (const tool of catalog) {
    for (const host of tool.hosts) {
      for (const path of ["/docs", "/docs/dashboard?next=/dashboard", "/pricing", "/login", "/blog/example"]) {
        const id = identify({ ...focus, url: "https://" + host + path });
        expect(id, host + path).toBeUndefined();
        expect(() => packet(tool.id, observe({}, id, now), {}, now)).toThrow();
      }
    }
  }
  for (const url of ["https://vercel.com/", "https://www.figma.com/board/example", "https://github.com/org"]) {
    expect(identify({ ...focus, url })).toBeUndefined();
  }
});

test("erase verifies local data independently of whether collection has already paused", async () => {
  for (const enabled of [false, true]) {
    const state = new Map<string, unknown>([["enabled", enabled], ["web", {}], ["appDays", { slack: ["2027-01-31"] }]]);
    const storage = {
      clear: async () => { state.clear(); },
      set: async ({ enabled }: { enabled: boolean }) => { state.set("enabled", enabled); },
      get: async () => Object.fromEntries(state),
    };
    await expect(stopDiscovery({ ...storage, clear: async () => {} }, true)).rejects.toThrow();
    await stopDiscovery(storage, false);
    expect(state.get("enabled")).toBe(false);
    expect(state.get("appDays")).toBeDefined();
    await stopDiscovery(storage, true);
    expect(state.size).toBe(0);
  }
});

test("discovery import guidance uses the existing NotebookLM identity and warns against directory duplicates", () => {
  const review = readFileSync("discovery/review.html", "utf8");
  const name = review.match(/For Gemini Notebook, use the name (\w+)/)?.[1];
  expect(review).toContain("Slack can create a duplicate");
  expect(resolveTypedCatalogProduct(name ?? "", undefined)?.product.slug).toBe("notebooklm");
  expect(resolveTypedCatalogProduct("Slack", undefined)).toBeUndefined();
});
