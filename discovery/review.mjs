import { stopDiscovery, withStorageLock, requestAccess, emptyState, origins, packet, ranking, readMac } from "./core.mjs";

const element = id => document.getElementById(id);
const toggle = element("toggle");
const file = element("file");
let desktop = {};
let running = false;
let pending = "";
let erased = false;
let revision = 0;

element("sites").textContent = `Review the ${origins.length} supported sites`;
element("hosts").textContent = origins.map(origin => new URL(origin).hostname).join(" · ");

async function render() {
  const request = ++revision;
  const { enabled, appDays: web = {} } = await chrome.storage.local.get(["enabled", "appDays"]);
  const granted = enabled && await chrome.permissions.contains({ origins });
  if (request !== revision) return;
  const now = new Date();
  running = Boolean(enabled);
  if (running) erased = false;
  controls(granted);
  const results = element("results");
  results.replaceChildren();
  for (const tool of ranking(web, desktop, now)) {

    const row = document.createElement("div");
    row.className = "row";
    const name = document.createElement("b");
    name.textContent = tool.name;
    const meter = document.createElement("meter");
    meter.max = 30;
    meter.value = tool.days;
    meter.setAttribute("aria-label", tool.name + " active days");
    const download = document.createElement("button");
    download.textContent = "Export";
    download.setAttribute("aria-label", "Export " + tool.name);
    download.onclick = () => {
      const data = packet(tool.id, web, desktop, now);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
      link.download = tool.id + "-usage.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
    row.append(name, meter, tool.days + (tool.days === 1 ? " day" : " days"), download);
    results.append(row);
  }
  if (!results.childElementCount) results.textContent = pending || emptyState(running, granted);
}

function controls(granted) {
  toggle.disabled = element("clear").disabled = element("erase").disabled = Boolean(pending);
  if (pending) {
    toggle.textContent = "Please wait…";
    element("status").textContent = pending;
    if (!element("results").childElementCount) element("results").textContent = pending;
    return;
  }
  if (running && element("browserNotice").dataset.denied) element("browserNotice").textContent = "";
  toggle.textContent = running ? "Pause discovery" : "Start discovery";
  element("status").textContent = erased ? "Off. Browser data erased." : !running ? "Off. No browser activity is being counted."
    : granted ? "On. Counting supported sites from now on."
    : "Some sites are unavailable. Pause and restart to restore permissions.";
}

async function command(action) {
  if (pending) return;
  const notice = element("browserNotice");
  delete notice.dataset.denied;
  notice.textContent = "";
  erased = false;
  pending = action === "start" ? "Starting discovery. Waiting for Chrome site access…"
    : action === "pause" ? "Pausing discovery…" : "Erasing browser data…";
  controls();
  try {
    if (action === "start") {
      const granted = await requestAccess(chrome.permissions);
      if (!granted) {
        notice.dataset.denied = "true";
        notice.textContent = granted === false ? "Site access was not granted. Discovery is off."
          : "Chrome did not confirm access. Finish the prompt and select Start discovery to retry.";
        return;
      }
      pending = "Site access granted. Starting discovery…";
      controls();
      await withStorageLock(async () => {
        if (!await chrome.permissions.contains({ origins })) throw new Error();
        await chrome.alarms.create("active-tool", { periodInMinutes: 1 });
        await chrome.storage.local.set({ enabled: true });
      });
    } else {
      await withStorageLock(async () => {
        await stopDiscovery(chrome.storage.local, action === "clear");
        erased = action === "clear";
        await chrome.permissions.remove({ origins });
      });
    }
  } catch {
    notice.textContent = erased ? "Browser data erased. Check Chrome site permissions." : "Could not finish. Check extension permissions and try again.";
  } finally {
    pending = "";
    await render();
  }
}

toggle.onclick = () => command(running ? "pause" : "start");
element("clear").onclick = () => { element("confirm").hidden = false; };
element("cancel").onclick = () => { element("confirm").hidden = true; };
element("erase").onclick = () => {
  element("confirm").hidden = true;
  return command("clear");
};
element("choose").onclick = () => file.click();
file.onchange = async () => {
  const report = file.files[0];
  if (!report) return;
  file.value = "";
  element("notice").textContent = "";
  try {
    if (report.size > 64000) throw new Error();
    desktop = readMac(await report.text(), new Date());
    element("mac").textContent = "Loaded on this tab only. Reload the report to update it, or close this tab to forget it.";
    await render();
  } catch (error) {
    element("notice").textContent = error instanceof TypeError ? error.message
      : "Choose Mac days.json from the Mac companion (under 64 KB). Nothing changed.";
  }
};
chrome.storage.onChanged.addListener(render);
chrome.permissions.onRemoved.addListener(render);
document.addEventListener("visibilitychange", () => { if (!document.hidden) void render(); });
setInterval(render, 60000);
await render();
