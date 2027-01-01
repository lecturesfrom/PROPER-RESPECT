// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import { ingestSignalsForOwner } from "./discovery";
import { sha256 } from "../src/domain/product-knowledge";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.ts");
type Saved = { items: { propId: Id<"props">; productName: string; outcome: string }[] };
type Pick = { kind: "directory"; slug: string; status: "ACTIVE" } | { kind: "typed"; name: string; website?: string; status: "ACTIVE" };
const saveSelection = makeFunctionReference<"mutation", { operationId: string; picks: Pick[] }, Saved>("stack:saveSelection");

const OLD_HOME = "https://notebooklm.google.com";
const NEW_HOME = "https://notebook.google.com";
const identity = { slug: "notebooklm", name: "NotebookLM", domain: "notebooklm.google.com", description: "Research" };
const page = { numItems: 10, cursor: null };

/** An account whose card was saved, shared and listed while the product was still NotebookLM. */
async function savedBefore() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const userId = await ctx.db.insert("users", { authSubject: "owner", handle: "owner", displayName: "Owner", bio: "" });
    await ctx.db.insert("users", { authSubject: "other", handle: "other", displayName: "Other", bio: "" });
    await ctx.db.insert("sites", { ownerId: userId, handle: "owner", status: "DRAFT" });
    const productId = await ctx.db.insert("products", identity);
    const propId = await ctx.db.insert("props", {
      userId, productId, visibility: "PUBLIC", status: "ACTIVE", relationshipVersion: 1, confirmedAt: "2026-09-01T00:00:00.000Z",
      headline: "I read papers with it.", note: "NotebookLM is in my stack.",
    });
    await ctx.db.insert("links", { propId, type: "CANONICAL", url: OLD_HOME, label: "Open NotebookLM", isPrimary: true });
    const publicationId = await ctx.db.insert("publishedProfiles", { handle: "owner", revision: 1, publishedAt: "2026-09-02T00:00:00.000Z", cardPropIds: [propId],
      profile: { handle: "owner", displayName: "Owner", bio: "", cards: [{
        product: identity, status: "ACTIVE", headline: "I read papers with it.", note: "", primaryLink: { type: "CANONICAL", url: OLD_HOME, label: "Open NotebookLM" },
      }] } });
    await ctx.db.insert("listedPages", { handle: "owner", displayName: "Owner", sortName: "owner", searchText: "Owner owner", tools: ["NotebookLM"] });
    await ctx.db.insert("listedCards", { handle: "owner", displayName: "Owner", sortName: "owner", productSlug: "notebooklm", productName: "NotebookLM", usedBefore: false, levelLabel: "Using it" });
    await ctx.db.insert("listedTools", { productSlug: "notebooklm", productName: "NotebookLM", searchText: "NotebookLM notebooklm", peopleNow: 1, peopleBefore: 0, people: 1 });
    return { userId, productId, propId, publicationId };
  });
  return { t, ids, owner: t.withIdentity({ subject: "owner" }), other: t.withIdentity({ subject: "other" }) };
}

test("a page shared before the rename shows the new name and home page, and nothing stored changes", async () => {
  const { t, ids } = await savedBefore();
  const before = await t.run(ctx => ctx.db.get(ids.publicationId));
  for (const read of [api.publicProfiles.getByHandle, api.publicProfiles.getByHandleV2]) {
    const shown = await t.query(read, { handle: "owner" });
    expect(shown?.cards[0]).toMatchObject({
      product: { slug: "notebooklm", name: "Gemini Notebook", domain: "notebooklm.google.com" },
      primaryLink: { url: NEW_HOME, label: "Open Gemini Notebook" },
    });
  }
  expect(await t.run(ctx => ctx.db.get(ids.publicationId))).toEqual(before);
});

test("search and the tool page show the new name before the page is next synced, and both names find the tool", async () => {
  const { t } = await savedBefore();
  const tool = { slug: "notebooklm", name: "Gemini Notebook", peopleNow: 1, peopleBefore: 0 };
  for (const q of ["NotebookLM", "Gemini Notebook", "Gemini-Notebook", "gemini", ""]) {
    expect((await t.query(api.publicProfiles.searchTools, { q })).tools).toEqual([tool]);
  }
  expect(await t.query(api.publicProfiles.toolPage, { slug: "notebooklm" })).toMatchObject(tool);
  expect((await t.query(api.publicProfiles.searchPeople, { q: "owner" })).people[0].tools).toEqual(["Gemini Notebook"]);
});

test("the owner's collection shows the new name, and the line the app wrote under the old one is still not theirs", async () => {
  const { owner } = await savedBefore();
  const [item] = (await owner.query(api.inventory.list, { paginationOpts: page })).page;
  expect(item.product.name).toBe("Gemini Notebook");
  expect(item.links.map(link => [link.url, link.label])).toEqual([[NEW_HOME, "Open Gemini Notebook"]]);
  expect((await owner.query(api.inventory.locator, { paginationOpts: page })).page[0].name).toBe("Gemini Notebook");
  expect((await owner.query(api.onboarding.sharingCards, { paginationOpts: page })).page[0].product?.name).toBe("Gemini Notebook");
});

test.each<[string, Pick]>([
  ["picking it from the list", { kind: "directory", slug: "notebooklm", status: "ACTIVE" }],
  ["typing its old name", { kind: "typed", name: "NotebookLM", status: "ACTIVE" }],
  ["typing its new name", { kind: "typed", name: "Gemini Notebook", status: "ACTIVE" }],
  ["typing its old address", { kind: "typed", name: "NotebookLM", website: OLD_HOME, status: "ACTIVE" }],
  ["typing its new address", { kind: "typed", name: "Gemini Notebook", website: NEW_HOME, status: "ACTIVE" }],
])("someone else adds it by %s and gets the same product, linked to its new home", async (_, pick) => {
  const { t, ids, other } = await savedBefore();
  const saved = await other.mutation(saveSelection, { operationId: crypto.randomUUID(), picks: [pick] });
  expect(saved.items).toMatchObject([{ productName: "Gemini Notebook", outcome: "CREATED" }]);
  const added = await t.run(async ctx => ({
    productId: (await ctx.db.get(saved.items[0].propId))?.productId,
    links: (await ctx.db.query("links").withIndex("by_prop", q => q.eq("propId", saved.items[0].propId)).collect()).map(link => [link.url, link.label]),
    products: (await ctx.db.query("products").collect()).length,
  }));
  expect(added).toEqual({ productId: ids.productId, products: 1, links: [[NEW_HOME, "Open Gemini Notebook"]] });
});

test("the owner picking it again keeps the card they have", async () => {
  const { ids, owner } = await savedBefore();
  const saved = await owner.mutation(saveSelection, { operationId: crypto.randomUUID(), picks: [{ kind: "directory", slug: "notebooklm", status: "ACTIVE" }] });
  expect(saved.items).toMatchObject([{ propId: ids.propId, outcome: "UNCHANGED" }]);
});

test("a product stored under another listed name can be added, and one stored under a stranger's name can't", async () => {
  const { t, other } = await savedBefore();
  await t.run(async ctx => {
    await ctx.db.insert("products", { slug: "wisprflow", name: "Wisprflow", domain: "wisprflow.ai", description: "Dictation" });
    await ctx.db.insert("products", { slug: "clay", name: "Something else", domain: "clay.com", description: "Unknown" });
  });
  const save = (slug: string) => other.mutation(saveSelection, { operationId: crypto.randomUUID(), picks: [{ kind: "directory", slug, status: "ACTIVE" }] });
  expect((await save("wisprflow")).items).toMatchObject([{ outcome: "CREATED" }]);
  await expect(save("clay")).rejects.toThrow("conflicts with this product");
});

test("reading the same mail again after the rename finds the original, and a different product still doesn't match it", async () => {
  const { t, ids } = await savedBefore();
  const signal = { sourceType: "GMAIL" as const, sourceRecordId: "message-1", url: "https://notebooklm.google", capturedAt: "2026-09-16T00:00:00.000Z", payload: "{}", observations: [] };
  const ingest = (vendor: string) => t.run(ctx => ingestSignalsForOwner(ctx, {
    ownerId: ids.userId, sourceType: "GMAIL", sourceKey: "GOOGLE:fixture", signals: [{ ...signal, vendor }],
  }));
  await ingest("NotebookLM");
  await ingest("Gemini Notebook");
  expect((await t.run(ctx => ctx.db.query("rawEvidence").collect())).map(row => row.detectedVendor)).toEqual(["NotebookLM"]);
  await expect(ingest("Notion")).rejects.toThrow("Evidence identity collision");
});

test("sharing the card again publishes the new name and keeps the one link it was saved with", async () => {
  const { t, ids, owner } = await savedBefore();
  const selections = [{
    propId: ids.propId, expectedRelationshipVersion: 1, publish: true, status: "ACTIVE" as const, headline: "I read papers with it.", note: "NotebookLM is in my stack.",
    autoRefresh: false, primaryLink: { type: "CANONICAL" as const, url: NEW_HOME, label: "Open Gemini Notebook" },
  }];
  const preview = await owner.query(api.onboarding.previewPublication, { selections });
  await owner.mutation(api.onboarding.publishSelected, { selections, expectedPublicationRevision: preview.revision, expectedPreviewHash: preview.previewHash });
  const stored = await t.run(async ctx => ({ card: (await ctx.db.get(ids.publicationId))?.profile.cards[0], links: await ctx.db.query("links").collect(), tool: await ctx.db.query("listedTools").unique() }));
  expect(stored.card).toMatchObject({ product: { name: "Gemini Notebook" }, primaryLink: { url: NEW_HOME, label: "Open Gemini Notebook" } });
  expect(stored.links).toHaveLength(1);
  expect(stored.links[0].isPrimary).toBe(true);
  expect(stored.tool).toMatchObject({ productName: "Gemini Notebook", peopleNow: 1, searchText: expect.stringContaining("notebooklm") });
});

test.each([["with its website", NEW_HOME, "notebook.google.com"], ["by name alone", undefined, ""]])(
  "someone who typed the new name %s before the list knew it keeps that one card when they add it again", async (_, website, domain) => {
    const { t, other } = await savedBefore();
    // The slug the app gave a tool only its owner had, from the account, name and website.
    const before = await t.run(async ctx => {
      const userId = (await ctx.db.query("users").withIndex("by_handle", q => q.eq("handle", "other")).unique())!._id;
      const hash = await sha256(JSON.stringify([userId, "gemini notebook", domain]));
      const productId = await ctx.db.insert("products", { slug: `manual-gemini-n-${hash.slice(0, 22)}`, name: "Gemini Notebook", domain, description: "" });
      return ctx.db.insert("props", { userId, productId, visibility: "PRIVATE", status: "ACTIVE", relationshipVersion: 1, confirmedAt: "2026-09-01T00:00:00.000Z", headline: "My line.", note: "", ownerEntered: true });
    });
    const picks: Pick[] = [{ kind: "typed", name: "Gemini Notebook", ...(website ? { website } : {}), status: "ACTIVE" }];
    const again = await other.mutation(saveSelection, { operationId: crypto.randomUUID(), picks });
    expect(again.items).toMatchObject([{ propId: before, productName: "Gemini Notebook", outcome: "UNCHANGED" }]);
    expect((await other.query(api.inventory.list, { paginationOpts: page })).page.map(item => item.prop.headline)).toEqual(["My line."]);
  });
