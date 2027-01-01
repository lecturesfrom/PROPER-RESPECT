import { directoryEntry, directoryNamed, type DirectoryEntry } from "./product-directory";
import type { MeasurementImport } from "./measurements";
import { userError } from "./user-error";

export function discoveryProduct(parsed: MeasurementImport) {
  if (parsed.adapter !== "metric-packet" || parsed.source.namespace !== "local-discovery") return null;
  const { sourceAlias: alias, ownerAlias, accountAlias, workspaceAlias, deviceAlias } = parsed.source;
  const entry = directoryEntry(alias === "gemini-notebook" ? "notebooklm" : alias);
  const [row] = parsed.capture.measurements;
  if (!entry || ownerAlias || accountAlias || workspaceAlias || deviceAlias || parsed.capture.measurements.length !== 1 || row.metric !== "observed_foreground_days" ||
      row.overlapGroup !== alias || row.scope !== "DEVICE" || row.coverage !== "PARTIAL" ||
      row.temporality !== "SNAPSHOT" || row.aggregation !== "NON_ADDITIVE" || row.unit !== "days" ||
      row.period.kind !== "date") {
    throw userError("Choose a supported discovery summary for one tool.");
  }
  return entry;
}

export function matchesDiscoveryProduct(entry: DirectoryEntry, product: { slug: string; name: string; domain: string }) {
  if (product.slug === entry.slug) return true;
  // A prior free-text import can have its own owner-scoped identity.
  if (!product.slug.startsWith("manual-")) return false;
  const name = product.name.trim().toLowerCase();
  const domain = product.domain.toLowerCase();
  const notebook = entry.slug === "notebooklm";
  if (directoryNamed(name)?.slug !== entry.slug && !(notebook && name === "gemini notebook")) return false;
  return !domain || domain === entry.domain || domain.endsWith(`.${entry.domain}`) ||
    (notebook && ["notebook.google", "notebook.google.com", "notebooklm.google", "notebooklm.google.com"].includes(domain));
}
