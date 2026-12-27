import { expect, test } from "vitest";
import { pageDescription, pageShelves, shelfCounts } from "./page-shelves";
import type { PublicProfile } from "./public-profile";

const card = (name: string, extra: Partial<PublicProfile["cards"][number]> = {}): PublicProfile["cards"][number] => ({
  product: { name, slug: name.toLowerCase(), domain: `${name.toLowerCase()}.example`, description: "" }, status: "ACTIVE", headline: "A line.", note: "", ...extra,
});
const cards = [card("Alpha"), card("Beta", { status: "ARCHIVED", level: "STOPPED" }), card("Gamma", { goTo: true }), card("Delta", { status: "TESTING" }), card("Epsilon", { status: "ARCHIVED" })];
const page = (bio: string, shown = cards): PublicProfile => ({ handle: "synthetic-sam", displayName: "Synthetic Sam", bio, cards: shown });

test("a page puts what they use now before what they used before, go-to tools first, each keeping its published place", () => {
  const { now, before } = pageShelves(cards);
  expect(now.map(({ card, index }) => [card.product.name, index])).toEqual([["Gamma", 2], ["Alpha", 0], ["Delta", 3]]);
  expect(before.map(({ card, index }) => [card.product.name, index])).toEqual([["Beta", 1], ["Epsilon", 4]]);
});

test("the counts say only what is on the page", () => {
  const counts = (now: number, before: number) => shelfCounts({ now: Array(now), before: Array(before) });
  expect([counts(3, 2), counts(1, 0), counts(0, 1), counts(0, 0)]).toEqual(["3 tools in use, 2 used before", "1 tool in use", "1 tool used before", "No tools yet"]);
});

test("a shared link shows the bio, or the tools when there is no bio", () => {
  expect(pageDescription(page("Builder."))).toBe("Builder.");
  expect(pageDescription(page(" "))).toBe("3 tools in use, 2 used before: Gamma, Alpha, Delta, Beta and more.");
  expect(pageDescription(page("", [card("Alpha")]))).toBe("1 tool in use: Alpha.");
  expect(pageDescription(page("", []))).toBe("A tooling page on Proper Respect.");
});
