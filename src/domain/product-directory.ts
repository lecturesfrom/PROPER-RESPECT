import { isHttpsUrl, parseLooseHttpUrl } from "./http-url.ts";
import {
  DIRECTORY_ENTRIES,
  type DirectoryEntry,
} from "./product-directory-entries.ts";

export type {
  DirectoryCategory,
  DirectoryEntry,
} from "./product-directory-entries.ts";

export type EvidenceEntry = DirectoryEntry & { evidence: NonNullable<DirectoryEntry["evidence"]> };

export const DIRECTORY_SEARCH_LIMIT = 20;

export type Directory = Readonly<{
  entry: (slug: string) => DirectoryEntry | null;
  search: (text: string, limit?: number) => DirectoryEntry[];
  named: (text: string) => DirectoryEntry | null;
  domainOwner: (domain: string) => DirectoryEntry | null;
  evidenceTier: readonly EvidenceEntry[];
}>;

export function normalizeVendorName(input: string): string {
  return input
    .toLowerCase()
    .replace(/,?\s*\b(inc|llc|ltd|corp|co)\.?$/i, "")
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractDomain(url: string): string | null {
  const parsed = parseLooseHttpUrl(url);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  // URL accepts single words. They are not evidence of a product domain
  // (e.g. a package named "react").
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(host)) return null;
  return host;
}

// The 39-character limit matches the card key. manual- and host- belong to
// per-user and evidence-derived identities, and named- to the tool pages of
// tools added by name (src/domain/search-listing.ts), never to a shared directory entry.
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,38}$/;
const RESERVED_SLUG_PREFIXES = ["manual-", "host-", "named-"] as const;

// Unlike normalizeVendorName, a typed prefix such as "co" must not collapse to
// nothing, so corporate suffixes are kept.
function searchKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
}

// Best first: exact, prefix, then the prefix of any word. A hit's rank is its index.
const MATCHERS: readonly ((key: string, query: string) => boolean)[] = [
  (key, query) => key === query,
  (key, query) => key.startsWith(query),
  (key, query) => key.split(" ").some(word => word.startsWith(query)),
];

function matchRank(keys: readonly string[], query: string): number | null {
  const rank = MATCHERS.findIndex(matches => keys.some(key => matches(key, query)));
  return rank < 0 ? null : rank;
}

function rootDomains(entry: DirectoryEntry): string[] {
  const url = parseLooseHttpUrl(entry.website);
  if (!url || url.pathname !== "/" || url.search || url.hash) return [];
  const host = extractDomain(entry.website);
  if (entry.moved && host) return [...new Set([entry.domain, host])];
  return host === entry.domain ? [entry.domain] : [];
}

function checkEntry(entry: DirectoryEntry): void {
  const { slug } = entry;
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error(`Directory slug "${slug}" must be lowercase letters, digits and hyphens, at most 39 characters.`);
  }
  const reserved = RESERVED_SLUG_PREFIXES.find(prefix => slug.startsWith(prefix));
  if (reserved) throw new Error(`Directory slug "${slug}" uses the reserved ${reserved} namespace.`);
  if (!searchKey(entry.name)) throw new Error(`Directory entry "${slug}" needs a name.`);
  if (entry.aliases.some(alias => !searchKey(alias))) throw new Error(`Directory entry "${slug}" has an empty alias.`);
  if (extractDomain(entry.domain) !== entry.domain) {
    throw new Error(`Directory entry "${slug}" domain "${entry.domain}" must be a lowercase host without www.`);
  }
  if (!isHttpsUrl(entry.website)) {
    throw new Error(`Directory entry "${slug}" website must be https without credentials.`);
  }
  const url = parseLooseHttpUrl(entry.website);
  if (!url || url.port) throw new Error(`Directory entry "${slug}" website must not name a port.`);
  const host = extractDomain(entry.website);
  if (!entry.moved && host !== entry.domain && !host?.endsWith(`.${entry.domain}`)) {
    throw new Error(`Directory entry "${slug}" website is not on ${entry.domain}.`);
  }
}

export function parseDirectory(entries: readonly DirectoryEntry[]): Directory {
  const bySlug = new Map<string, DirectoryEntry>();
  const byName = new Map<string, string>();
  const rootOwners = new Map<string, DirectoryEntry>();
  const evidenceAliases = new Map<string, string>();

  for (const entry of entries) {
    checkEntry(entry);
    if (bySlug.has(entry.slug)) throw new Error(`Directory slug "${entry.slug}" is listed twice.`);
    bySlug.set(entry.slug, entry);

    const name = searchKey(entry.name);
    const sameName = byName.get(name);
    if (sameName) throw new Error(`Directory entries "${sameName}" and "${entry.slug}" share the name "${entry.name}".`);
    byName.set(name, entry.slug);

    for (const root of rootDomains(entry)) {
      const owner = rootOwners.get(root);
      if (owner) throw new Error(`Directory entries "${owner.slug}" and "${entry.slug}" both claim the root of ${root}.`);
      rootOwners.set(root, entry);
    }

    if (entry.evidence) {
      for (const alias of new Set(entry.aliases.map(normalizeVendorName))) {
        const holder = evidenceAliases.get(alias);
        if (holder) throw new Error(`Evidence entries "${holder}" and "${entry.slug}" share the alias "${alias}".`);
        evidenceAliases.set(alias, entry.slug);
      }
    }
  }

  const searchable = entries.map(entry => ({
    entry,
    keys: [entry.name, ...entry.aliases, entry.domain].map(searchKey),
  }));

  return {
    entry: slug => bySlug.get(slug) ?? null,
    search: (text, limit = DIRECTORY_SEARCH_LIMIT) => {
      const query = searchKey(text);
      if (!query) return [];
      return searchable
        .flatMap(({ entry, keys }) => {
          const rank = matchRank(keys, query);
          return rank === null ? [] : [{ entry, rank }];
        })
        .sort((a, b) => a.rank - b.rank || a.entry.name.localeCompare(b.entry.name, "en"))
        .slice(0, limit)
        .map(hit => hit.entry);
    },
    named: text => {
      const key = searchKey(text);
      if (!key) return null;
      const slug = byName.get(key);
      if (slug) return bySlug.get(slug) ?? null;
      const aliased = entries.filter(entry => entry.aliases.some(alias => searchKey(alias) === key));
      return aliased.length === 1 ? aliased[0] : null;
    },
    domainOwner: domain => {
      const host = extractDomain(domain);
      return host ? rootOwners.get(host) ?? null : null;
    },
    evidenceTier: entries.filter((entry): entry is EvidenceEntry => entry.evidence !== undefined),
  };
}

const DIRECTORY = parseDirectory(DIRECTORY_ENTRIES);

/** The only way to turn a client-sent slug into a directory identity. */
export function directoryEntry(slug: string): DirectoryEntry | null {
  return DIRECTORY.entry(slug);
}

export function searchDirectory(text: string, limit?: number): DirectoryEntry[] {
  return DIRECTORY.search(text, limit);
}

/** The one entry with exactly this name, or exactly this alias when no other entry shares it: "excel" is Microsoft Excel. */
export function directoryNamed(text: string): DirectoryEntry | null {
  return DIRECTORY.named(text);
}

/**
 * The product a web address belongs to: a bare domain is its root owner's, and an address under a product's own page is
 * that product's (docs.google.com/spreadsheets/d/1 is Google Sheets). Any other path could be a different product, so it
 * names none.
 */
export function directoryAddress(text: string): DirectoryEntry | null {
  const domain = /^\S+\.\S+$/.test(text) ? extractDomain(text) : null;
  if (!domain) return null;
  const path = pagePath(text);
  if (!path) return DIRECTORY.domainOwner(domain);
  return DIRECTORY_ENTRIES.filter(entry => {
    const page = pagePath(entry.website);
    return page !== "" && extractDomain(entry.website) === domain && `${path}/`.startsWith(`${page}/`);
  }).sort((a, b) => b.website.length - a.website.length)[0] ?? null;
}

function pagePath(address: string) {
  return (parseLooseHttpUrl(address)?.pathname ?? "").replace(/\/+$/, "").toLowerCase();
}

/** The entry whose website is the bare root of this domain: github.com is GitHub, never GitHub Copilot. */
export function directoryDomainOwner(domain: string): DirectoryEntry | null {
  return DIRECTORY.domainOwner(domain);
}

/** Entries that may classify private evidence, in source order. */
export function evidenceTier(): readonly EvidenceEntry[] {
  return DIRECTORY.evidenceTier;
}
