import { isHttpsUrl } from "../src/domain/http-url.mjs";

// Stable IDs survive renames. Match exact hosts and bundle IDs only.
export const catalog = [
  ["chatgpt", "ChatGPT", ["chatgpt.com"], ["com.openai.chat"]],
  ["claude", "Claude", ["claude.ai"], ["com.anthropic.claudefordesktop"]],
  ["clay", "Clay", ["app.clay.com"]],
  ["cursor", "Cursor", [], ["com.todesktop.230313mzl4w4u92"]],
  ["devin", "Devin", ["app.devin.ai"]],
  ["figma", "Figma", ["www.figma.com"], ["com.figma.Desktop"]],
  ["gemini", "Gemini", ["gemini.google.com"]],
  ["gemini-notebook", "Gemini Notebook", ["notebook.google.com", "notebooklm.google.com"]],
  ["github", "GitHub", ["github.com"], ["com.github.GitHubClient"]],
  ["gmail", "Gmail", ["mail.google.com"]],
  ["google-calendar", "Google Calendar", ["calendar.google.com"]],
  ["google-drive", "Google Drive", ["drive.google.com"]],
  ["google-meet", "Google Meet", ["meet.google.com"]],
  ["linear", "Linear", ["linear.app"], ["com.linear"]],
  ["logic-pro", "Logic Pro", [], ["com.apple.logic10"]],
  ["notion", "Notion", ["www.notion.so", "notion.so"], ["notion.id"]],
  ["obsidian", "Obsidian", [], ["md.obsidian"]],
  ["posthog", "PostHog", ["us.posthog.com", "eu.posthog.com"]],
  ["pro-tools", "Pro Tools", [], ["com.avid.ProTools"]],
  ["slack", "Slack", ["app.slack.com"], ["com.tinyspeck.slackmacgap"]],
  ["vercel", "Vercel", ["vercel.com"]],
  ["vscode", "Visual Studio Code", ["vscode.dev"], ["com.microsoft.VSCode"]],
  ["zoom", "Zoom", ["app.zoom.us"], ["us.zoom.xos"]],
].map(([id, name, hosts, bundles = []]) => ({ id, name, hosts, bundles }));

export const origins = catalog.flatMap(tool => tool.hosts.map(host => `https://${host}/*`));

// Shared hosts also serve marketing, docs and sometimes other products.
// A new source without an explicit app route must fail closed.
const routes = new Map([
  ["chatgpt", /^\/(?:c|g)\/[^/]+/],
  ["claude", /^\/(?:chat\/[^/]+|new\/?$)/],
  ["clay", /^\/workspaces\/[^/]+/],
  ["devin", /^\/sessions\/[^/]+/],
  ["figma", /^\/(?:design|file|proto)\/[^/]+/],
  ["gemini", /^\/(?:u\/\d+\/)?app(?:\/|$)/],
  ["gemini-notebook", /^\/(?:u\/\d+\/)?notebook\/[^/]+/],
  ["github", /^\/(?:dashboard\/?$|[\w.-]+\/[\w.-]+\/(?:pull|issues)\/\d+(?:\/|$))/],
  ["gmail", /^\/mail\/u\/\d+(?:\/|$)/],
  ["google-calendar", /^\/calendar\/u\/\d+(?:\/|$)/],
  ["google-drive", /^\/drive\/(?:u\/\d+\/)?(?:my-drive|folders|shared-with-me)(?:\/|$)/],
  ["google-meet", /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/],
  ["linear", /^\/[\w-]+\/(?:issue|team|project)\/[^/]+/],
  ["notion", /^\/(?:[^/]+\/)?(?:[^/]+-)?[a-f0-9]{32}\/?$/i],
  ["posthog", /^\/project\/\d+(?:\/|$)/],
  ["slack", /^\/client\/[^/]+/],
  ["vercel", /^\/dashboard(?:\/|$)/],
  ["vscode", /^\/github\/[^/]+\/[^/]+/],
  ["zoom", /^\/wc\/\d+(?:\/|$)/],
]);

export function identify({ active, focused, incognito, idle, url }) {
  if (!active || !focused || incognito !== false || idle !== "active" || !url || !isHttpsUrl(url)) return;
  const { host, pathname } = new URL(url);
  return catalog.find(tool => tool.hosts.includes(host) && routes.get(tool.id)?.test(pathname))?.id;
}

const date = instant => instant.toISOString().slice(0, 10);
const start = now => date(new Date(now.getTime() - 29 * 86400000));

function clean(days, now, mac = false) {
  const result = {};
  for (const tool of catalog) {
    if (mac && !tool.bundles.length) continue;
    const entries = days[tool.id];
    if (!Array.isArray(entries)) continue;
    const valid = entries.filter(day => typeof day === "string" && /^\d{4}-\d\d-\d\d$/.test(day) &&
      day >= start(now) && day <= date(now) && Number.isFinite(Date.parse(day)) && date(new Date(day)) === day);
    if (valid.length) result[tool.id] = [...new Set(valid)].sort();
  }
  return result;
}

export function observe(days, id, now) {
  if (!id) return clean(days, now);
  return clean({ ...days, [id]: [...(days[id] ?? []), date(now)] }, now);
}

export function readMac(text, now) {
  if (text.length > 64000) throw new Error("File too large");
  const input = JSON.parse(text);
  if (input?.format === "proper-measurements-v1") {
    throw new TypeError("This is a single-tool summary. Import it privately under Another tool, not as dated Mac observations.");
  }
  if (input?.format !== "proper-mac-days-v1" || !input.days || typeof input.days !== "object" || Array.isArray(input.days)) {
    throw new Error("Choose a Proper Respect Mac report");
  }
  if (Object.values(input.days).some(entries => !Array.isArray(entries) ||
      entries.some(day => typeof day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(day)))) {
    throw new Error("Invalid observation dates");
  }
  return clean(input.days, now, true);
}

export function ranking(web, mac, now) {
  const browser = clean(web, now);
  const desktop = clean(mac, now, true);
  return catalog.map(({ id, name }) => ({
    id, name, days: new Set([...(browser[id] ?? []), ...(desktop[id] ?? [])]).size,
  })).filter(row => row.days).sort((a, b) => b.days - a.days || a.name.localeCompare(b.name));
}

export function packet(id, web, mac, now) {
  const row = ranking(web, mac, now).find(tool => tool.id === id);
  if (!row) throw new Error("No current observation");
  return {
    format: "proper-measurements-v1", capturedAt: now.toISOString(), captureId: crypto.randomUUID(),
    source: { namespace: "local-discovery", identityBasis: "OWNER_SUPPLIED", sourceAlias: id,
      ownerAlias: null, accountAlias: null, workspaceAlias: null, deviceAlias: null },
    measurements: [{ id: "days", metric: "observed_foreground_days", value: String(row.days), unit: "days",
      period: { kind: "date", start: start(now), end: date(now), timezone: "UTC" },
      scope: "DEVICE", coverage: "PARTIAL", temporality: "SNAPSHOT", aggregation: "NON_ADDITIVE", overlapGroup: id }],
  };
}

export function emptyState(enabled, granted) {
  if (!enabled) return "No days observed yet. Start discovery or load a Mac report.";
  if (!granted) return "Check browser permissions above, or load a Mac report.";
  return "Waiting for a sample. Stay active on a supported site in the foreground for a minute or two, then check back. Chrome can delay samples.";
}

// Chrome may grant all sites before the prompt's callback returns.
export async function requestAccess(permissions) {
  let poll, timeout;
  try {
    return await Promise.race([
      permissions.request({ origins }),
      new Promise((resolve, reject) => {
        poll = setInterval(async () => {
          try {
            if (await permissions.contains({ origins })) resolve(true);
          } catch (error) {
            reject(error);
          }
        }, 250);
        timeout = setTimeout(resolve, 30000);
      }),
    ]);
  } finally {
    clearInterval(poll);
    clearTimeout(timeout);
  }
}

// Share the lock across all review tabs and the worker, even on cold starts.
export function withStorageLock(work) {
  return navigator.locks.request("discovery-storage", work);
}

export async function stopDiscovery(storage, erase) {
  if (erase) await storage.clear();
  else await storage.set({ enabled: false });
  const data = await storage.get(null);
  if (data.enabled || (erase && Object.keys(data).length)) throw new Error("Storage change not confirmed");
}
