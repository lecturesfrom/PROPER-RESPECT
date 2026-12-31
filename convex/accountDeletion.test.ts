// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import type { StorageActionWriter } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { syncSearchListing } from "./publicProfiles";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const NOW = "2026-12-26T12:00:00.000Z";
const MANY_EVENTS = 230;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

// Rows of these tables belong to the site or to every person who uses a product, never to one account.
const SHARED_TABLES: readonly TableNames[] = ["metricDefinitions", "productSources", "productObservations", "productRefreshRuns", "listedTools"];

/** One row in every table an account can write to, the way the app relates them. */
async function seedAccount(ctx: MutationCtx & { storage: StorageActionWriter }, subject: string, shared: { productId: Id<"products">; sourceId: Id<"productSources"> }, options: { mailbox?: "CONNECTED" | "DISCONNECTED" } = {}) {
  const { db, storage } = ctx;
  const handle = `${subject}-page`;
  const userId = await db.insert("users", { authSubject: subject, handle, displayName: `Name of ${subject}`, bio: `Bio of ${subject}`, onboardingStatus: "PUBLISHED" });
  await db.insert("sites", { ownerId: userId, handle, status: "ACTIVE" });
  await db.insert("rateLimits", { userId, operation: "claimHandle", windowStart: 0, count: 1 });
  const ownProductId = await db.insert("products", { name: `Tool of ${subject}`, slug: `manual-${subject}-1`, domain: `${subject}.example`, description: "" });
  const jobId = await db.insert("productBrandJobs", { productId: ownProductId, canonicalDomain: `${subject}.example`, generation: 1, status: "READY", requestedAt: 0 });
  const snapshotId = await db.insert("productBrandSnapshots", { productId: ownProductId, generation: 1, responseJson: "{}", snapshot: { provider: "context.dev", schemaVersion: 1,
    adapterVersion: "1", productSlug: `manual-${subject}-1`, canonicalDomain: `${subject}.example`, retrievalId: subject, retrievedAt: NOW, partial: false, responseHash: "h", logos: [], colors: [], fonts: [], receipts: [] } });
  await db.patch(jobId, { currentSnapshotId: snapshotId });
  const prop = { userId, status: "ACTIVE" as const, headline: `Line of ${subject}`, note: "", confirmedAt: NOW, relationshipVersion: 1 };
  const propId = await db.insert("props", { ...prop, productId: shared.productId, visibility: "PUBLIC" });
  const ownPropId = await db.insert("props", { ...prop, productId: ownProductId, visibility: "PRIVATE" });
  await db.insert("manualProductIntakes", { userId, operationId: "op", requestJson: "{}", propId: ownPropId, createdAt: NOW });
  await db.insert("links", { propId, type: "CANONICAL", url: "https://clay.com", label: "Open", isPrimary: true });
  const state = { status: "ACTIVE" as const, goTo: false, confirmed: true, headline: "", note: "" };
  for (let version = 1; version <= MANY_EVENTS; version++) {
    await db.insert("relationshipEvents", { userId, propId, operationId: `op-${version}`, requestJson: "{}", version, recordedAt: NOW, basis: "OWNER_ASSERTED", before: state, after: state });
  }
  const evidenceSourceId = await db.insert("evidenceSources", { userId, type: "FILE_UPLOAD", connectedAt: NOW });
  const storageId = await storage.store(new Blob([`file of ${subject}`]));
  const unusedStorageId = await storage.store(new Blob([`unused file of ${subject}`]));
  const rawEvidenceId = await db.insert("rawEvidence", { userId, evidenceSourceId, storageId, payload: `text of ${subject}`, capturedAt: NOW, dedupKey: subject });
  const ticket = { userId, tokenIdentifier: subject, filename: "a.csv", mimeType: "text/csv", byteSize: 1, createdAt: 0, expiresAt: 0 };
  await db.insert("uploadTickets", { ...ticket, storageId, evidenceId: rawEvidenceId });
  await db.insert("uploadTickets", { ...ticket, storageId: unusedStorageId });
  await db.insert("uploadTickets", ticket);
  await db.insert("measurementReviews", { userId, propId, rawEvidenceId, digest: "d", measurementIds: [], version: 1, reviewedAt: NOW });
  await db.insert("claimReviews", { userId, propId, rawEvidenceId, observationIndex: 0, verdict: "CORRECT", reviewedAt: NOW });
  await db.insert("draftImports", { userId, status: "PENDING", suggestedProductSlug: "clay", suggestedProductName: "Clay", suggestedDomain: "clay.com", suggestedDescription: "", suggestedUrl: "", rawEvidenceIds: [rawEvidenceId] });
  await db.insert("proofs", { propId, type: "FILE_UPLOAD", rawEvidenceId });
  const secretRef = await db.insert("connectorSecrets", { userId, provider: "GITHUB", ciphertext: "c", iv: "i", createdAt: NOW });
  const connectorId = await db.insert("connectorAccounts", { userId, provider: "GITHUB", status: "CONNECTED", accountLabel: `@${subject}`, attributionScope: "PERSONAL", connectedAt: NOW, secretRef });
  await db.insert("usageSignals", { userId, propId, metricKey: "m", value: 1, capturedAt: NOW, attributionScope: "PERSONAL", evidenceRuleVersion: "1", visibility: "PRIVATE" });
  const subscriptionId = await db.insert("metricSubscriptions", { userId, propId, connectorId, metricKey: "github.contributions", attributionScope: "PERSONAL", refreshCadence: "DAILY", approvedAt: NOW });
  await db.insert("refreshAttempts", { subscriptionId, userId, propId, provider: "GITHUB", attemptedAt: NOW, outcome: "SUCCESS", sourceVersion: "1" });
  await db.insert("artifacts", { userId, propId, title: "Work", url: "https://example.com", visibility: "PUBLIC" });
  await db.insert("linkCredits", { handle: "someone", productSlug: "clay", productName: "Clay", sourceType: "REFERRAL", sourceUrl: "https://example.com", giverId: userId });
  await db.insert("productWatches", { userId, sourceId: shared.sourceId, enabled: true });
  const publicationId = await db.insert("publishedProfiles", { handle, revision: 1, publishedAt: NOW, cardPropIds: [propId], profile: { handle, displayName: `Name of ${subject}`, bio: `Bio of ${subject}`,
    cards: [{ product: { name: "Clay", slug: "clay", domain: "clay.com", description: "" }, status: "ACTIVE", headline: `Line of ${subject}`, note: "" }] } });
  await db.insert("publicProfileAliases", { handle: `old-${handle}`, targetHandle: handle, ownerId: userId, publicationId, createdAt: NOW });
  await syncSearchListing(ctx, handle);
  if (options.mailbox) {
    const mailSourceId = await db.insert("evidenceSources", { userId, type: "GMAIL", connectedAt: NOW });
    const accountId = await db.insert("mailboxAccounts", { ownerId: userId, provider: "GOOGLE", providerAccountId: subject, evidenceSourceId: mailSourceId, accountLabel: subject, scopes: [],
      status: options.mailbox, generation: 1, cursor: null, connectedAt: NOW, updatedAt: NOW });
    await db.insert("mailboxOAuthStates", { ownerId: userId, provider: "GOOGLE", stateHash: subject, expectedGeneration: 1, expiresAt: 0, status: "COMPLETE" });
    if (options.mailbox === "CONNECTED") await db.insert("mailboxSecrets", { accountId, generation: 1, createdAt: NOW, credential: { algorithm: "AES-256-GCM", keyVersion: "1", ciphertext: "c", iv: "i" } });
    const runId = await db.insert("mailboxDiscoveryRuns", { ownerId: userId, accountId, generation: 1, requestId: "r", status: "COMPLETE", phase: "HISTORY", phaseAttempts: 1, totalAttempts: 1,
      pagesRead: 1, messagesRead: 1, retainedRecords: 1, limited: false, step: 1, cursorHashes: [], startedAt: NOW, updatedAt: NOW });
    const jobId = await db.insert("mailboxScanJobs", { accountId, ownerId: userId, generation: 1, status: "COMPLETE", cursor: null, leaseExpiresAt: 0, discoveryRunId: runId, startedAt: NOW, updatedAt: NOW });
    await db.insert("mailboxBatches", { jobId, batchId: "b", digest: "d", result: { ingestedSignals: 0, proposals: 0, createdDrafts: [] }, persistedAt: NOW });
    await db.insert("mailboxScanContexts", { ownerId: userId, accountId, mode: "HISTORY", query: "", queryKey: "", before: 0, cursor: null, status: "COMPLETE", pagesRead: 1, messagesRead: 1, retainedRecords: 1,
      startedAt: NOW, updatedAt: NOW, restartCount: 0 });
    await db.insert("mailboxUnknownRecords", { ownerId: userId, accountId, rawEvidenceId, sourceRecordId: "s", status: "PENDING", createdAt: NOW });
  }
  return { userId, handle, storageIds: [storageId, unusedStorageId] };
}

async function twoAccounts(options: { mailbox?: "CONNECTED" | "DISCONNECTED" } = { mailbox: "DISCONNECTED" }) {
  const t = convexTest(schema, modules);
  const shared = await t.run(async ctx => ({
    productId: await ctx.db.insert("products", { name: "Clay", slug: "clay", domain: "clay.com", description: "" }),
    sourceId: await ctx.db.insert("productSources", { key: "k", provider: "p", canonicalUrl: "https://clay.com", label: "Clay", enabled: true, nextRefreshAt: 0 }),
  }));
  const leaver = await t.run(ctx => seedAccount(ctx, "leaver", shared, options));
  const stayer = await t.run(ctx => seedAccount(ctx, "stayer", shared, { mailbox: "CONNECTED" }));
  const everything = () => t.run(async ctx => Object.fromEntries(await Promise.all((Object.keys(schema.tables) as TableNames[]).map(async table =>
    [table, await ctx.db.query(table).collect()] as const))) as unknown as Record<TableNames, { _id: string }[]>);
  const finish = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  return { t, leaver, stayer, everything, finish, asLeaver: t.withIdentity({ subject: "leaver" }), asStayer: t.withIdentity({ subject: "stayer" }) };
}
const mentions = (rows: unknown, words: readonly string[]) => words.some(word => JSON.stringify(rows).includes(word));

test("the test accounts hold a row in every table an account can write to", async () => {
  const { everything } = await twoAccounts();
  const rows = await everything();
  const empty = (Object.keys(rows) as TableNames[]).filter(table => rows[table].length === 0 && !SHARED_TABLES.includes(table));
  // A new table that holds one person's rows belongs in seedAccount and in the purge.
  expect(empty).toEqual([]);
});

test("deleting an account removes everything it owns and nothing anyone else does", async () => {
  const { t, leaver, stayer, everything, finish, asLeaver } = await twoAccounts();
  const before = await everything();
  const stayersBefore = Object.entries(before).map(([table, rows]) => [table, rows.filter(row => !mentions(row, ["leaver", leaver.userId]))]);

  await asLeaver.mutation(api.accountRecovery.deleteMyAccount, { confirmation: "delete" });
  await finish();

  const after = await everything();
  expect(mentions(after, ["leaver", leaver.userId])).toBe(false);
  // Rows that name nobody directly, such as a proof or a receipt, go with the record they hang from: half of each pair is left.
  for (const table of ["links", "proofs", "relationshipEvents", "claimReviews", "mailboxBatches", "mailboxSecrets", "props", "uploadTickets", "productBrandJobs"] as const) {
    const kept = after[table].map(row => row._id);
    expect(kept, table).toEqual(table === "mailboxSecrets" ? before[table].map(row => row._id) : before[table].slice(before[table].length / 2).map(row => row._id));
  }
  for (const [table, rows] of stayersBefore as [TableNames, { _id: string }[]][]) {
    const kept = rows.filter(row => mentions(row, ["stayer", stayer.userId]));
    expect(after[table], table).toEqual(expect.arrayContaining(kept));
  }
  expect(after.productWatches).toHaveLength(1);
  expect(after.productSources).toEqual(before.productSources);
  expect(after.products.map(product => (product as unknown as { slug: string }).slug)).toEqual(["clay", "manual-stayer-1"]);
  expect(after.listedTools).toMatchObject([{ productSlug: "clay", people: 1 }]);
  const files = await t.run(ctx => Promise.all([...leaver.storageIds, ...stayer.storageIds].map(id => ctx.storage.getUrl(id).then(url => url !== null))));
  expect(files).toEqual([false, false, true, true]);
  expect(await t.query(api.publicProfiles.getByHandleV2, { handle: stayer.handle })).toMatchObject({ displayName: "Name of stayer" });
});

test("the page, the sign-in link and the daily refresh stop at once, before the rest is cleared", async () => {
  const { t, leaver, asLeaver, finish } = await twoAccounts();
  await asLeaver.mutation(api.accountRecovery.deleteMyAccount, { confirmation: " Delete " });
  expect(await t.query(api.publicProfiles.getByHandleV2, { handle: leaver.handle })).toBeNull();
  expect(await t.query(api.publicProfiles.getByHandleV2, { handle: `old-${leaver.handle}` })).toBeNull();
  expect((await t.query(api.publicProfiles.searchPeople, { q: "" })).people.map(person => person.handle)).toEqual(["stayer-page"]);
  expect(await asLeaver.query(api.onboarding.getState, {})).toBeNull();
  await expect(asLeaver.query(api.inventory.exportProfile, {})).rejects.toThrow("Complete account setup before continuing.");
  expect((await t.query(internal.connectors.listRefreshWork, {})).map(work => work.subscription.userId)).not.toContain(leaver.userId);
  await finish();
});

test("the same person can start again with nothing carried over, and the handle is free", async () => {
  const { leaver, asLeaver, finish } = await twoAccounts();
  await asLeaver.mutation(api.accountRecovery.deleteMyAccount, { confirmation: "delete" });
  await finish();
  const id = await asLeaver.mutation(api.onboarding.ensureAccount, { displayName: "Back again" });
  expect(id).not.toBe(leaver.userId);
  await asLeaver.mutation(api.onboarding.claimHandle, { handle: leaver.handle, displayName: "Back again", bio: "" });
  expect(await asLeaver.query(api.onboarding.getState, {})).toMatchObject({ user: { displayName: "Back again" }, cards: [], evidence: [], connectors: [] });
});

test("a page taken down after a report keeps its address blocked, with its content gone", async () => {
  const { t, leaver, asLeaver, asStayer, finish } = await twoAccounts();
  await t.mutation(internal.publicProfiles.takeDownHandle, { handle: leaver.handle, reason: "Reported.", dryRun: false });
  await asLeaver.mutation(api.accountRecovery.deleteMyAccount, { confirmation: "delete" });
  await finish();
  const kept = await t.run(ctx => ctx.db.query("publishedProfiles").withIndex("by_handle", q => q.eq("handle", leaver.handle)).unique());
  expect(kept).toMatchObject({ takedownReason: "Reported.", cardPropIds: [], profile: { handle: leaver.handle, displayName: leaver.handle, bio: "", cards: [] } });
  expect(JSON.stringify(kept)).not.toContain("of leaver");
  await expect(asLeaver.mutation(api.onboarding.ensureAccount, {}).then(() =>
    asLeaver.mutation(api.onboarding.claimHandle, { handle: leaver.handle, displayName: "Back again", bio: "" }))).rejects.toThrow("already has a published profile");
  await expect(asStayer.mutation(api.onboarding.claimHandle, { handle: `old-${leaver.handle}`, displayName: "Stayer", bio: "" })).rejects.toThrow("reserved by an existing public profile");
});

test("clearing the review of a page whose owner deleted their account doesn't bring back an empty page", async () => {
  const { t, leaver, asLeaver, finish } = await twoAccounts();
  await t.mutation(internal.publicProfiles.takeDownHandle, { handle: leaver.handle, reason: "Reported.", dryRun: false });
  await asLeaver.mutation(api.accountRecovery.deleteMyAccount, { confirmation: "delete" });
  await finish();
  for (const handle of [leaver.handle, `old-${leaver.handle}`]) for (const dryRun of [true, false]) {
    expect(await t.mutation(internal.publicProfiles.restoreHandle, { handle, dryRun })).toMatchObject({ status: "account-deleted", handle: leaver.handle, takedownReason: "Reported." });
    expect(await t.query(api.publicProfiles.getByHandleV2, { handle })).toBeNull();
  }
});

test("a connected mailbox is disconnected first, so its access is revoked rather than forgotten", async () => {
  const { everything, asLeaver } = await twoAccounts({ mailbox: "CONNECTED" });
  const before = await everything();
  await expect(asLeaver.mutation(api.accountRecovery.deleteMyAccount, { confirmation: "delete" }))
    .rejects.toMatchObject({ name: "ConvexError", data: "Disconnect your mailbox under Bring in your usage first, so Google removes this app's access. Then delete your account." });
  expect(await everything()).toEqual(before);
});

test("nothing is deleted without the typed confirmation, a signed-in account, or by naming someone else's", async () => {
  const { t, stayer, everything, asLeaver } = await twoAccounts();
  const before = await everything();
  await expect(asLeaver.mutation(api.accountRecovery.deleteMyAccount, { confirmation: "yes" })).rejects.toMatchObject({ data: "Type delete to confirm." });
  await expect(t.mutation(api.accountRecovery.deleteMyAccount, { confirmation: "delete" })).rejects.toThrow("Authentication required.");
  // The clean-up step runs only for an account its owner already deleted.
  await expect(t.mutation(internal.accountRecovery.purgeDeletedAccount, { userId: stayer.userId })).rejects.toThrow("not marked for deletion");
  expect(await everything()).toEqual(before);
});
