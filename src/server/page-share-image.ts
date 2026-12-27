import { createHash } from "node:crypto";
import { pageShelves, shelfCounts } from "@/src/domain/page-shelves";
import type { PublicProfile } from "@/src/domain/public-profile";

/** The share image's font holds printable ASCII only. https://regex101.com/?regex=%5E%5B%5Cx20-%5Cx7e%5D%2B%24&testString=Clay */
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;
// The accents left when "é" is split into "e" and its accent. https://regex101.com/?regex=%5Cp%7BM%7D%2B&flags=gu&testString=e%CC%81
const COMBINING_MARKS = /\p{M}+/gu;
const NAMES_SHOWN = 9;
/** About three lines of names at the image's size. */
const NAMES_LENGTH = 95;

/** The text in letters the image's font has, or undefined when some of it has none. */
export function drawable(text: string): string | undefined {
  const plain = text.normalize("NFKD").replace(COMBINING_MARKS, "").trim();
  return PRINTABLE_ASCII.test(plain) ? plain : undefined;
}

/** What a page's share image says: whose page it is, how many tools, and the first names on it. Only what the page shows. */
export function shareImageText(profile: PublicProfile): { name: string; counts: string; tools: string[]; more: number } {
  const shelves = pageShelves(profile.cards);
  const names = [...shelves.now, ...shelves.before].flatMap(({ card }) => drawable(card.product.name) ?? []);
  const tools = names.slice(0, NAMES_SHOWN).filter((_, index, shown) => index === 0 || shown.slice(0, index + 1).join("  ").length <= NAMES_LENGTH);
  return { name: drawable(profile.displayName) ?? `@${profile.handle}`, counts: shelfCounts(shelves), tools, more: profile.cards.length - tools.length };
}

const VERSION_LENGTH = 10;

/** Where a page's share image is. The address changes with what the image says, so a site that kept the old one asks again. */
export function shareImagePath(profile: PublicProfile): string {
  const version = createHash("sha256").update(JSON.stringify(shareImageText(profile))).digest("hex").slice(0, VERSION_LENGTH);
  return `/${profile.handle}/share-image.png?v=${version}`;
}
