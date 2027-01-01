# Proper Respect · Discover

Private preview. Find recurring tools rather than guessing from a signup, a bill or a bot run. This counts **days observed**, not duration, proof of authorship, frequency of individual actions or first-use dates. A single observation counts. It cannot recover missing history.

## Start with Chrome

1. Unzip the kit. In Chrome 120+ open chrome://extensions, enable Developer mode, choose Load unpacked and select the Chrome folder. Keep the folder in place. This is a development build, not a store release.
2. Open Proper Respect · Discover from the extensions menu. Review the supported sites, then select Start discovery and approve site access. Chrome grants access for the listed sites as a group. The extension uses only the active tab URL to match exact supported hosts and app routes in the focused window. Docs and ambiguous routes are skipped, not ranked or exported. A supported app screen is a foreground observation, not a verified action. The old host-only preview counts are not reused. No content scripts, history permission, external requests or saved URLs.
3. Use a supported site in the foreground for a minute or two. Return to the extension to see the last 30 UTC days. Sampling skips idle and private windows; sleep, brief visits, unsupported sites and browser delays can leave gaps. Pause stops sampling and requests removal of site permissions. Clear browser data pauses and erases browser counts. Remove the extension to uninstall.

## Optional Mac companion

Review Mac.swift first. On the same Mac with Xcode Command Line Tools, open Terminal in this folder and run `swift Mac.swift`. Type START to opt in. Leave Terminal open. Control-C stops the process. No launch agent or accessibility permission is required.

Select Load Mac report in the Chrome dashboard. Press Command-Shift-G in the picker and enter `~/Library/Application Support/Proper Respect/`, then choose Mac days.json. The file contains local tool IDs and observation days, **not** an upload. The dashboard counts the union of days, not a sum. Reload the file to update. Stop the companion and delete the file to forget these observations. Chrome's Clear button does not delete the Mac file. Only supported foreground app bundle IDs count; CLI tools inside Terminal are not attributed.

## Share only by choice

Export one tool to save its aggregate JSON. This summary has no observation dates: do not load it as a Mac report. Check the collection first. For Gemini Notebook enter NotebookLM (the catalog name). For other tools already in the collection, keep the file local: Another tool cannot reliably target existing cards by name or website, even for Slack. For a new product, use https://proper-respect.com/app/collection?source=metric-packet and choose Another tool to import privately. Review the exact measurement before sharing. Don't add snapshots together or infer unobserved days. No automatic sync or posting. Leave unsupported start dates blank.

## Add a source

In the repository, add a stable ID, label, exact HTTPS host names and optional verified Mac bundle IDs to discovery/core.mjs. Add an explicit app route pattern and positive and negative test fixtures. Map old names to the same ID only for the same product. Run `npm run build:discovery` with Node 24 after npm ci. This runs contract tests (including the production import parser), generates Chrome host permissions and Mac mappings together, then prints the fresh output directory. On macOS it also runs a synthetic Swift check. Review permission changes before distributing. Use synthetic data only in tests.
