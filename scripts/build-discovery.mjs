import { mkdir, copyFile, writeFile, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { catalog, origins } from "../discovery/core.mjs";

const root = new URL("../", import.meta.url);
const artifacts = new URL("dist/", root);
await mkdir(artifacts, { recursive: true });
const output = await mkdtemp(new URL("discovery-", artifacts));
const extension = join(output, "Chrome");
await mkdir(join(extension, "src/domain"), { recursive: true });
await mkdir(join(extension, "discovery"));
for (const file of ["src/domain/http-url.mjs", "discovery/core.mjs", "discovery/review.html",
  "discovery/review.css", "discovery/review.mjs", "discovery/worker.mjs"]) {
  await copyFile(new URL(file, root), join(extension, file));
}
await writeFile(join(extension, "manifest.json"), JSON.stringify({
  manifest_version: 3, name: "Proper Respect · Discover", version: "0.2.0", minimum_chrome_version: "120",
  description: "Find tools you use on approved sites. Active days stay on your device.",
  action: { default_title: "Review active days" },
  background: { service_worker: "discovery/worker.mjs", type: "module" },
  options_page: "discovery/review.html",
  permissions: ["alarms", "idle", "storage"], optional_host_permissions: origins,
  incognito: "not_allowed",
  content_security_policy: { extension_pages: "default-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'" },
}, null, 2));
await copyFile(new URL("discovery/Mac.swift", root), join(output, "Mac.swift"));
await copyFile(new URL("discovery/README.md", root), join(output, "README.md"));
await writeFile(join(output, "bundles.json"), JSON.stringify(Object.fromEntries(
  catalog.flatMap(tool => tool.bundles.map(bundle => [bundle, tool.id]))), null, 2));
await writeFile(join(output, "Discover Mac.command"), '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec /usr/bin/swift Mac.swift\n', { mode: 0o755 });
if (process.platform === "darwin") execFileSync("/usr/bin/swift", ["Mac.swift", "--test"], { cwd: output });
console.log(output);
