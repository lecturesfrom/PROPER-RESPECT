import { usedBefore } from "./search-listing";
import type { PublicProfile } from "./public-profile";

type Card = PublicProfile["cards"][number];
/** A card with its place in the published list, so a report about it still names the right one after sorting. */
export type ShelvedCard = { card: Card; index: number };

/** A page's cards on two shelves, what they use now and what they used before, go-to tools first on each. */
export function pageShelves(cards: readonly Card[]): { now: ShelvedCard[]; before: ShelvedCard[] } {
  const placed = cards.map((card, index) => ({ card, index }));
  const goToFirst = (shelf: ShelvedCard[]) => [...shelf.filter(({ card }) => card.goTo), ...shelf.filter(({ card }) => !card.goTo)];
  return { now: goToFirst(placed.filter(({ card }) => !usedBefore(card))), before: goToFirst(placed.filter(({ card }) => usedBefore(card))) };
}

/** How many of each, in words: "9 tools in use, 3 used before". */
export function shelfCounts({ now, before }: { now: readonly unknown[]; before: readonly unknown[] }): string {
  const tools = (count: number) => `${count} tool${count === 1 ? "" : "s"}`;
  if (!before.length) return now.length ? `${tools(now.length)} in use` : "No tools yet";
  return now.length ? `${tools(now.length)} in use, ${before.length} used before` : `${tools(before.length)} used before`;
}

const NAMED_TOOLS = 4;

/** What a link to a page says about it when its owner wrote no bio: the counts and the first few names on it. */
export function pageDescription(profile: PublicProfile): string {
  if (profile.bio.trim()) return profile.bio;
  const shelves = pageShelves(profile.cards);
  if (!profile.cards.length) return "A tooling page on Proper Respect.";
  const names = [...shelves.now, ...shelves.before].map(({ card }) => card.product.name);
  return `${shelfCounts(shelves)}: ${names.slice(0, NAMED_TOOLS).join(", ")}${names.length > NAMED_TOOLS ? " and more" : ""}.`;
}
