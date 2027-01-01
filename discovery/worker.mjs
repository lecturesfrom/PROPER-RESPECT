import { identify, observe, withStorageLock } from "./core.mjs";

const alarm = "active-tool";
async function schedule() {
  if (!await chrome.alarms.get(alarm)) await chrome.alarms.create(alarm, { periodInMinutes: 1 });
}
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

async function sample() {
  const { enabled, appDays: web = {} } = await chrome.storage.local.get(["enabled", "appDays"]);
  let id;
  if (enabled) {
    const idle = await chrome.idle.queryState(60);
    const window = await chrome.windows.getLastFocused().catch(() => undefined);
    if (window?.type === "normal" && window.focused && !window.incognito && idle === "active") {
      const [tab] = await chrome.tabs.query({ active: true, windowId: window.id });
      if (tab) id = identify({ active: tab.active, focused: window.focused, incognito: tab.incognito, idle, url: tab.url });
    }
  }
  const next = observe(web, id, new Date());
  if (JSON.stringify(web) !== JSON.stringify(next)) await chrome.storage.local.set({ appDays: next });
}

chrome.alarms.onAlarm.addListener(event => {
  if (event.name === alarm) void withStorageLock(sample);
});
