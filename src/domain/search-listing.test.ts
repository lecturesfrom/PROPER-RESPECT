import { describe, expect, it } from "vitest";
import { handleSchema } from "./handle";
import { bySortName, commonPages, toolsAlongside, TOOLS_ALONGSIDE_SHOWN, listedToolSlug, searchWords, personTools, LISTED_BY_DEFAULT, LISTED_TOOLS_MAX, previewedUser, SEARCH_QUERY_MAX, SEARCH_WORDS_MAX, SHOW_PAST_USERS, searchListing, searchProblem, usedBefore, type ListingProfile } from "./search-listing";
import { RELATIONSHIP_LEVELS } from "./relationship-level";

const card = (slug: string, fields: Partial<ListingProfile["cards"][number]> = {}): ListingProfile["cards"][number] => ({
  product: { slug, name: slug[0].toUpperCase() + slug.slice(1) }, status: "ACTIVE", ...fields,
});
const profile = (cards: ListingProfile["cards"], fields: Partial<ListingProfile> = {}): ListingProfile => ({
  handle: "synthetic-sam", displayName: "Synthetic Sam", cards, ...fields,
});

describe("the search listing rule", () => {
  it("lists a page by default, and says so in one place", () => {
    expect(LISTED_BY_DEFAULT).toBe(true);
    expect(SHOW_PAST_USERS).toBe(true);
    expect(searchListing(profile([card("clay")]), undefined)).toEqual({
      page: { handle: "synthetic-sam", displayName: "Synthetic Sam", sortName: "synthetic sam synthetic-sam", searchText: "synthetic-sam synthetic sam Synthetic Sam", tools: ["Clay"] },
      cards: [{ productSlug: "clay", productName: "Clay", searchText: "Clay clay", usedBefore: false, levelLabel: "Using" }],
    });
  });

  it("lists at most 500 tools from one page, the first in the page's order, so a sync can always read every row it holds", () => {
    const many = Array.from({ length: LISTED_TOOLS_MAX + 1 }, (_, index) => card(`tool-${index}`));
    const listed = searchListing(profile(many), undefined)!.cards.map(row => row.productSlug);
    expect(LISTED_TOOLS_MAX).toBe(500);
    expect(listed).toHaveLength(LISTED_TOOLS_MAX);
    expect([listed[0], listed.at(-1)]).toEqual(["tool-0", `tool-${LISTED_TOOLS_MAX - 1}`]);
  });

  it("lists nothing for a page that is not public: missing, unpublished or taken down", () => {
    expect(searchListing(null, true)).toBeNull();
    expect(searchListing(null, undefined)).toBeNull();
  });

  it("lists nothing when the owner turned the switch off, and lists when they turned it on", () => {
    expect(searchListing(profile([card("clay")]), false)).toBeNull();
    expect(searchListing(profile([card("clay")]), true)?.cards).toHaveLength(1);
  });

  it("lists nothing for a page with no cards", () => {
    expect(searchListing(profile([]), true)).toBeNull();
  });

  it("marks every past level as used before, keeps its own words, and keeps testing as current", () => {
    const listing = searchListing(profile(RELATIONSHIP_LEVELS.map(level => card(level.key.toLowerCase().replaceAll("_", "-"), { level: level.key, status: level.status }))), true);
    expect(listing?.cards.map(row => [row.productSlug, row.usedBefore, row.levelLabel])).toEqual([
      ["tried-not-adopted", true, "Tried, didn't adopt"], ["stopped", true, "Stopped using"], ["paused", true, "Paused"],
      ["occasional", false, "Occasionally"], ["testing", false, "Testing"], ["weekly", false, "Weekly"], ["daily", false, "Daily"],
    ]);
  });

  it("reads a card with no level, or a level it does not know, by its status", () => {
    expect([usedBefore({ status: "ARCHIVED" }), usedBefore({ status: "ACTIVE" }), usedBefore({ status: "TESTING" })]).toEqual([true, false, false]);
    expect(usedBefore({ status: "ARCHIVED", level: "RETIRED_LEVEL" })).toBe(true);
    expect(usedBefore({ status: "ACTIVE", level: "RETIRED_LEVEL" })).toBe(false);
    expect(searchListing(profile([card("clay", { status: "ARCHIVED" })]), true)?.cards[0]).toMatchObject({ usedBefore: true, levelLabel: "Used before" });
    expect(searchListing(profile([card("clay", { status: "ACTIVE", level: "RETIRED_LEVEL" })]), true)?.cards[0]).toMatchObject({ usedBefore: false, levelLabel: "Using" });
  });

  it("counts a person once per tool, current use first", () => {
    const listing = searchListing(profile([card("clay", { level: "STOPPED", status: "ARCHIVED" }), card("clay", { level: "DAILY" }), card("clay", { level: "WEEKLY" })]), true);
    expect(listing?.cards.map(row => [row.productSlug, row.usedBefore, row.levelLabel])).toEqual([["clay", false, "Daily"]]);
  });

  it("lists a tool added by name under its name, so two people who add it meet on one tool page (#244)", () => {
    const typed = (slug: string, name: string) => card(slug, { product: { slug, name } });
    const sam = searchListing(profile([typed("manual-davinci-0123456789abcdef012345", "DaVinci Resolve")]), true);
    const jo = searchListing(profile([typed("manual-davinci-fedcba9876543210fedcba", "davinci  resolve")], { handle: "synthetic-jo" }), true);
    expect(sam?.cards).toEqual([{ productSlug: "named-davinci-resolve", productName: "DaVinci Resolve", searchText: "DaVinci Resolve davinci resolve", usedBefore: false, levelLabel: "Using" }]);
    expect(jo?.cards.map(row => row.productSlug)).toEqual(["named-davinci-resolve"]);
  });

  it("keeps a tool added by name off tool lists when its name can't be a tool page, and still lists the page", () => {
    const typed = (name: string) => card("manual-acme-0123456789abcdef012345", { product: { slug: "manual-acme-0123456789abcdef012345", name } });
    const listing = searchListing(profile([typed("日本語"), typed("A very long tool name that cannot fit a slug")]), true);
    expect(listing?.page.handle).toBe("synthetic-sam");
    expect(listing?.cards).toEqual([]);
  });

  it("names a tool page the way search lists it", () => {
    expect(listedToolSlug({ slug: "clay", name: "Clay" })).toBe("clay");
    expect(listedToolSlug({ slug: "manual-splice-0123456789abcdef012345", name: "Splice" })).toBe("named-splice");
    expect(listedToolSlug({ slug: "manual-cafe-0123456789abcdef012345", name: "  Café Notes!  " })).toBe("named-cafe-notes");
    expect(listedToolSlug({ slug: "manual-fl-0123456789abcdef012345", name: "FL Studio 21" })).toBe("named-fl-studio-21");
    expect(listedToolSlug({ slug: "manual-x-0123456789abcdef012345", name: "!!!" })).toBeNull();
  });

  it("never joins tools whose names differ only by a symbol that names a different tool", () => {
    const slug = (name: string) => listedToolSlug({ slug: "manual-x-0123456789abcdef012345", name });
    expect(["C", "C++", "C#", "C*", "C.", "C&C", "C@C"].map(slug)).toEqual([
      "named-c", "named-c-plus-plus", "named-c-sharp", "named-c-star", "named-c-dot", "named-c-and-c", "named-c-at-c",
    ]);
    expect(slug("Node.js")).not.toBe(slug("Node js"));
    expect(slug("Yahoo!")).toBe(slug("yahoo"));
  });

  it("keeps a name with a character that has no plain spelling off tool pages, so it never joins a different tool", () => {
    const slug = (name: string) => listedToolSlug({ slug: "manual-x-0123456789abcdef012345", name });
    expect(slug("M")).toBe("named-m");
    for (const name of ["Mø", "Straße", "Ǆ Studio", "日本 Tool", "Ca$h App", "Tool™"]) expect(slug(name)).toBeNull();
    // Accents fold to their plain letters, and punctuation that only separates words is fine.
    expect(slug("Café Notes (Beta)")).toBe("named-cafe-notes-beta");
    expect(slug("Bob’s Tool: v2")).toBe("named-bob-s-tool-v2");
  });

  it("never joins two tools that share a name and have different websites, and joins the ones with the same website", () => {
    const relay = (domain: string, name = "Relay") => ({ slug: "manual-relay-0123456789abcdef012345", name, domain });
    const slugs = [relay("relay.app"), relay("relayfi.com"), relay("")].map(listedToolSlug);
    expect(new Set(slugs).size).toBe(3);
    expect(slugs[2]).toBe("named-relay");
    for (const slug of slugs.slice(0, 2)) expect(slug).toMatch(/^named-relay-[0-9a-f]{8}$/);
    expect(listedToolSlug(relay("relay.app", " RELAY "))).toBe(slugs[0]);
    expect(listedToolSlug({ slug: "clay", name: "Clay", domain: "clay.com" })).toBe("clay");
    // A long name is cut short only beside the key made from all of it, so two long names never meet either.
    const long = ["A very long tool name that cannot fit one", "A very long tool name that cannot fit two"].map(name => listedToolSlug(relay("long.example", name)));
    expect(new Set(long).size).toBe(2);
    for (const slug of long) expect(handleSchema.safeParse(slug).success).toBe(true);
    // The key is an address, not a word people search for.
    const listing = searchListing(profile([card("manual-relay-0123456789abcdef012345", { product: relay("relay.app") })]), true);
    expect(listing?.cards.map(row => [row.productSlug, row.searchText])).toEqual([[slugs[0], "Relay relay"]]);
  });

  it("never makes an email address searchable: an email-like name lists as the handle", () => {
    const listing = searchListing(profile([card("clay")], { displayName: "sam@example.com" }), true);
    expect(listing?.page).toEqual({ handle: "synthetic-sam", displayName: "synthetic-sam", sortName: "synthetic-sam synthetic-sam", searchText: "synthetic-sam synthetic sam synthetic-sam", tools: ["Clay"] });
    expect(JSON.stringify(listing)).not.toContain("example.com");
  });

  it("refuses a search over 80 characters or 16 words, counting words the way search splits them", () => {
    const words = (count: number, joiner: string) => Array.from({ length: count }, () => "ab").join(joiner);
    expect([searchProblem(""), searchProblem(` ${"a".repeat(SEARCH_QUERY_MAX)} `), searchProblem(words(SEARCH_WORDS_MAX, "-"))]).toEqual([null, null, null]);
    expect(searchProblem("a".repeat(SEARCH_QUERY_MAX + 1))).toBe("Search with 80 characters or fewer.");
    expect(searchProblem(words(SEARCH_WORDS_MAX + 1, "-"))).toBe("Search with 16 words or fewer.");
    expect(searchProblem(words(SEARCH_WORDS_MAX + 1, " "))).toBe("Search with 16 words or fewer.");
  });

  it("copies nothing but the handle, the name, and each tool's name, slug, level words and the line on its card", () => {
    const listing = searchListing({ ...profile([{ ...card("clay"), headline: " Where every list starts. ", note: "Only on the page", cost: { amount: 1 } } as ListingProfile["cards"][number]]), bio: "bio" } as ListingProfile, true);
    expect(listing?.cards[0].line).toBe("Where every list starts.");
    // A card with no line has none here either, and never one the app wrote.
    expect(["", "Clay is in my stack."].map(headline => searchListing(profile([card("clay", { headline })]), true)?.cards[0])).toEqual(Array.from({ length: 2 }, () => ({ productSlug: "clay", productName: "Clay", searchText: "Clay clay", usedBefore: false, levelLabel: "Using" })));
    ["Only on the page", "\"bio\"", "cost", "amount"].forEach(word => expect(JSON.stringify(listing)).not.toContain(word));
  });
});

it("finds a name with or without its accents, whichever way either was typed", () => {
  const listing = searchListing(profile([card("cafe", { product: { slug: "cafe", name: "Café" } })], { displayName: "José Álvarez" }), true);
  expect(listing?.page.searchText).toBe("synthetic-sam synthetic sam José Álvarez Jose Alvarez");
  expect(listing?.cards[0].searchText).toBe("Café Cafe cafe");
  expect([searchWords(" Álvarez "), searchWords("alvarez"), searchWords("")]).toEqual(["Álvarez Alvarez", "alvarez", ""]);
  // Both spellings of a long search would be more words than the backend takes, so it goes as it was typed.
  const long = Array.from({ length: SEARCH_WORDS_MAX }, () => "é").join(" ");
  expect(searchWords(long)).toBe(long);
});

describe("pages with some of the same tools", () => {
  const row = (handle: string, tool: string) => ({ handle, displayName: handle.toUpperCase(), sortName: handle, productSlug: tool, productName: tool });

  it("puts the most in common first, then A to Z, never the page itself, and stops at four", () => {
    expect(commonPages("me", [row("me", "clay"), row("cy", "clay"), row("bo", "clay"), row("cy", "figma"), row("me", "figma")])).toEqual([
      { handle: "cy", displayName: "CY", tools: ["clay", "figma"] }, { handle: "bo", displayName: "BO", tools: ["clay"] },
    ]);
    expect(commonPages("me", [row("me", "clay")])).toEqual([]);
    expect(commonPages("me", ["f", "e", "d", "c", "b"].map(handle => row(handle, "clay"))).map(page => page.handle)).toEqual(["b", "c", "d", "e"]);
  });
});

describe("what a sharing preview depends on", () => {
  it("leaves the search switch out, so saving it never makes a preview out of date", () => {
    const user: { handle: string; displayName: string; listedInSearch?: boolean } = { handle: "synthetic-sam", displayName: "Synthetic Sam" };
    expect(previewedUser({ ...user, listedInSearch: true })).toEqual(user);
    expect(JSON.stringify(previewedUser({ ...user, listedInSearch: false }))).toBe(JSON.stringify(previewedUser(user)));
    expect(previewedUser(undefined)).toBeUndefined();
  });
});

describe("the order people are listed in", () => {
  const sortName = (displayName: string, handle: string) => searchListing(profile([card("clay")], { displayName, handle }), undefined)!.page.sortName;

  it("stores a key in the order it is shown, so an accented name sits with its letter and the first 24 are the same either way", () => {
    expect(sortName("Élodie Durand", "synthetic-elodie")).toBe("elodie durand synthetic-elodie");
    const people = [["Zed", "synthetic-zed"], ["Élodie", "synthetic-elodie"], ["adam", "synthetic-adam"], ["Frank", "synthetic-frank"]]
      .map(([displayName, handle]) => ({ handle, sortName: sortName(displayName, handle) }));
    expect([...people].sort(bySortName).map(person => person.handle)).toEqual(["synthetic-adam", "synthetic-elodie", "synthetic-frank", "synthetic-zed"]);
    // The database orders the stored key the same way, so what it picks first is what the list shows first.
    expect([...people].sort(bySortName).map(person => person.sortName)).toEqual(people.map(person => person.sortName).sort());
  });
});

it("a person's result names what they use now first, four at most", () => {
  const card = (productName: string, usedBefore: boolean) => ({ productName, usedBefore });
  expect(personTools([card("Old", true), card("Clay", false), card("GitHub", false)])).toEqual(["Clay", "GitHub", "Old"]);
  expect(personTools(["A", "B", "C", "D", "E"].map(name => card(name, false)))).toEqual(["A", "B", "C", "D"]);
});

describe("the other tools on the same pages", () => {
  const row = (productSlug: string, productName = productSlug) => ({ productSlug, productName });
  it("puts the most shared first, then A to Z, and leaves the tool itself out", () => {
    expect(toolsAlongside("clay", [row("clay"), row("zoom"), row("figma"), row("clay"), row("zoom"), row("canva")]).map(tool => tool.slug)).toEqual(["zoom", "canva", "figma"]);
  });
  it("keeps one spelling per tool and stops at its limit", () => {
    expect(toolsAlongside("clay", [row("named-x", "DaVinci"), row("named-x", "davinci")])).toEqual([{ slug: "named-x", name: "DaVinci" }]);
    expect(toolsAlongside("clay", Array.from({ length: TOOLS_ALONGSIDE_SHOWN + 3 }, (_, at) => row(`tool-${at}`)))).toHaveLength(TOOLS_ALONGSIDE_SHOWN);
  });
});
