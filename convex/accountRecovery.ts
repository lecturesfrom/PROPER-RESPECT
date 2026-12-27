import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { internalMutation, mutation, type MutationCtx } from "./_generated/server";
import { requireUser } from "./authHelpers";
import { removeUnusedOwnerProduct } from "./inventory";
import { syncSearchListing } from "./publicProfiles";
import { userError } from "../src/domain/user-error";

// Operator-only recovery for a verified owner of an existing seeded profile.
// Never expose this through the public API or infer ownership from a handle.
export const linkSeededOwner = internalMutation({
  args: {
    targetId: v.id("users"),
    pendingId: v.id("users"),
    expectedSubject: v.string(),
    expectedSeedKey: v.string(),
    dryRun: v.boolean(),
  },
  handler: async (ctx, args) => {
    if (args.targetId === args.pendingId) throw new Error("Distinct accounts required.");
    const target = await ctx.db.get(args.targetId);
    const pending = await ctx.db.get(args.pendingId);
    if (!target || target.seedKey !== args.expectedSeedKey || !pending) {
      throw new Error("Account recovery preconditions failed.");
    }
    const owner = await ctx.db.query("users")
      .withIndex("by_auth_subject", q => q.eq("authSubject", args.expectedSubject)).unique();
    if (owner?._id === target._id && !pending.authSubject) return { status: "already-linked" };
    if (target.authSubject || owner?._id !== pending._id ||
        pending.authSubject !== args.expectedSubject ||
        !pending.handle.startsWith("pending-") || pending.seedKey ||
        pending.onboardingStatus !== "PROFILE") {
      throw new Error("Only an empty pending account can be linked to an unowned seed.");
    }
    for (const table of ["props", "evidenceSources", "rawEvidence", "draftImports",
      "connectorAccounts", "connectorSecrets", "usageSignals", "metricSubscriptions", "artifacts", "claimReviews"] as const) {
      const row = await ctx.db.query(table).filter(q => q.eq(q.field("userId"), pending._id)).first();
      if (row) throw new Error(`Pending account has data in ${table}; manual reconciliation required.`);
    }
    if (await ctx.db.query("sites").withIndex("by_owner", q => q.eq("ownerId", pending._id)).first()) {
      throw new Error("Pending account already owns a site.");
    }
    if (args.dryRun) return { status: "ready" };
    // Atomic transfer; preserve both records and every existing profile field.
    await ctx.db.patch(pending._id, { authSubject: undefined });
    await ctx.db.patch(target._id, { authSubject: args.expectedSubject });
    return { status: "linked" };
  },
});

// Account deletion. The first transaction takes the page down, stops every connection and cuts the sign-in off from the
// records; purgeDeletedAccount then clears the records in small batches, because one account can hold more than one
// transaction may write.

const CONFIRMATION = "delete";
/** The most rows one clean-up step reads from each table. */
const PURGE_ROWS = 100;
/** Evidence can hold up to 1 MiB of text a row, so few are read at once. */
const PURGE_EVIDENCE_ROWS = 5;

/** What a deleted account's row is called until it goes. One character longer than a handle may be, so nobody can claim it. */
const deletedHandle = (userId: Id<"users">) => `deleted-${userId}`.padEnd(40, "-");

/**
 * Deletes the signed-in person's account: their page, collection, evidence, files and connections. It takes no account
 * from the caller, so it can only ever reach their own. Their sign-in itself is Clerk's to delete, which the page asks for next.
 */
export const deleteMyAccount = mutation({
  args: { confirmation: v.string() },
  returns: v.null(),
  handler: async (ctx, { confirmation }) => {
    const user = await requireUser(ctx);
    if (confirmation.trim().toLowerCase() !== CONFIRMATION) throw userError(`Type ${CONFIRMATION} to confirm.`);
    const mailboxes = await ctx.db.query("mailboxAccounts").withIndex("by_owner", q => q.eq("ownerId", user._id)).collect();
    // Disconnecting asks Google to withdraw this app's access, which needs the saved credential this would erase.
    if (mailboxes.some(mailbox => mailbox.status !== "DISCONNECTED" || (mailbox.revocationPending?.until ?? 0) > Date.now())) {
      throw userError("Disconnect your mailbox under Bring in your usage first, so Google removes this app's access. Then delete your account.");
    }
    await deletePublicPage(ctx, user);
    const [subscriptions, secrets, sites] = await Promise.all([
      ctx.db.query("metricSubscriptions").withIndex("by_user", q => q.eq("userId", user._id)).collect(),
      ctx.db.query("connectorSecrets").withIndex("by_user_provider", q => q.eq("userId", user._id)).collect(),
      ctx.db.query("sites").withIndex("by_owner", q => q.eq("ownerId", user._id)).collect(),
    ]);
    const revokedAt = new Date().toISOString();
    await Promise.all([
      ...subscriptions.filter(subscription => !subscription.revokedAt).map(subscription => ctx.db.patch(subscription._id, { revokedAt })),
      ...[...secrets, ...sites].map(row => ctx.db.delete(row._id)),
    ]);
    await ctx.db.replace(user._id, { handle: deletedHandle(user._id), displayName: "", bio: "" });
    await ctx.scheduler.runAfter(0, internal.accountRecovery.purgeDeletedAccount, { userId: user._id });
    return null;
  },
});

/** Removes the page and its old addresses. A page taken down after a report keeps only its address and the reason, so it can't simply be claimed again. */
async function deletePublicPage(ctx: MutationCtx, user: Doc<"users">) {
  const published = await ctx.db.query("publishedProfiles").withIndex("by_handle", q => q.eq("handle", user.handle)).unique();
  if (!published) return;
  if (published.takenDownAt) {
    await ctx.db.patch(published._id, { ownerDeletedAt: new Date().toISOString(), cardPropIds: [], profile: { handle: published.handle, displayName: published.handle, bio: "", cards: [] } });
    return;
  }
  // Only an operator writes aliases, one per moved page, so the table stays small enough to filter.
  const aliases = await ctx.db.query("publicProfileAliases").filter(q => q.eq(q.field("publicationId"), published._id)).collect();
  await Promise.all([...aliases, published].map(row => ctx.db.delete(row._id)));
  await syncSearchListing(ctx, user.handle);
}

/** Clears one batch of a deleted account's records and runs again until nothing is left, then removes the account itself. */
export const purgeDeletedAccount = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const user = await ctx.db.get(userId);
    if (!user) return null;
    if (user.authSubject !== undefined || user.handle !== deletedHandle(userId)) throw new Error("This account is not marked for deletion.");
    if (await purgeNextBatch(ctx, userId)) await ctx.scheduler.runAfter(0, internal.accountRecovery.purgeDeletedAccount, { userId });
    else await ctx.db.delete(userId);
    return null;
  },
});

type Row = { _id: Id<TableNames> };
const deleteRows = async (ctx: MutationCtx, rows: readonly Row[]) => {
  await Promise.all(rows.map(row => ctx.db.delete(row._id)));
  return rows.length > 0;
};

/** Each step clears what hangs from a record before the record, so a batch that stops halfway leaves nothing out of reach. */
async function purgeNextBatch(ctx: MutationCtx, userId: Id<"users">): Promise<boolean> {
  return await purgeRelationship(ctx, userId) || await purgeSubscription(ctx, userId) || await purgeMailbox(ctx, userId)
    || await purgeFiles(ctx, userId) || await deleteRows(ctx, await ownedRows(ctx, userId));
}

async function purgeRelationship(ctx: MutationCtx, userId: Id<"users">) {
  const prop = await ctx.db.query("props").withIndex("by_user", q => q.eq("userId", userId)).first();
  if (!prop) return false;
  const attached = (await Promise.all([
    ctx.db.query("links").withIndex("by_prop", q => q.eq("propId", prop._id)).take(PURGE_ROWS),
    ctx.db.query("proofs").withIndex("by_prop", q => q.eq("propId", prop._id)).take(PURGE_ROWS),
    ctx.db.query("relationshipEvents").withIndex("by_prop", q => q.eq("propId", prop._id)).take(PURGE_ROWS),
    ctx.db.query("claimReviews").withIndex("by_prop", q => q.eq("propId", prop._id)).take(PURGE_ROWS),
    ctx.db.query("measurementReviews").withIndex("by_prop", q => q.eq("propId", prop._id)).take(PURGE_ROWS),
  ])).flat();
  if (attached.length > 0) return deleteRows(ctx, attached);
  await ctx.db.delete(prop._id);
  await removeUnusedOwnerProduct(ctx, await ctx.db.get(prop.productId));
  return true;
}

async function purgeSubscription(ctx: MutationCtx, userId: Id<"users">) {
  const subscription = await ctx.db.query("metricSubscriptions").withIndex("by_user", q => q.eq("userId", userId)).first();
  if (!subscription) return false;
  const attempts = await ctx.db.query("refreshAttempts").withIndex("by_subscription_attemptedAt", q => q.eq("subscriptionId", subscription._id)).take(PURGE_ROWS);
  return deleteRows(ctx, attempts.length > 0 ? attempts : [subscription]);
}

async function purgeMailbox(ctx: MutationCtx, userId: Id<"users">) {
  const mailbox = await ctx.db.query("mailboxAccounts").withIndex("by_owner", q => q.eq("ownerId", userId)).first();
  if (!mailbox) return false;
  const job = await ctx.db.query("mailboxScanJobs").withIndex("by_account", q => q.eq("accountId", mailbox._id)).first();
  if (job) {
    const batches = await ctx.db.query("mailboxBatches").withIndex("by_job_batch", q => q.eq("jobId", job._id)).take(PURGE_ROWS);
    return deleteRows(ctx, batches.length > 0 ? batches : [job]);
  }
  const attached = (await Promise.all([
    ctx.db.query("mailboxDiscoveryRuns").withIndex("by_account_request", q => q.eq("accountId", mailbox._id)).take(PURGE_ROWS),
    ctx.db.query("mailboxScanContexts").withIndex("by_account_mode", q => q.eq("accountId", mailbox._id)).take(PURGE_ROWS),
    ctx.db.query("mailboxUnknownRecords").withIndex("by_account_record", q => q.eq("accountId", mailbox._id)).take(PURGE_ROWS),
    ctx.db.query("mailboxSecrets").withIndex("by_account", q => q.eq("accountId", mailbox._id)).take(PURGE_ROWS),
  ])).flat();
  return deleteRows(ctx, attached.length > 0 ? attached : [mailbox]);
}

/** Evidence and upload tickets, each with its stored file. A ticket and its evidence name the same file, so the second finds it gone. */
async function purgeFiles(ctx: MutationCtx, userId: Id<"users">) {
  const evidence = await ctx.db.query("rawEvidence").withIndex("by_user", q => q.eq("userId", userId)).take(PURGE_EVIDENCE_ROWS);
  const rows = evidence.length > 0 ? evidence : await ctx.db.query("uploadTickets").withIndex("by_user", q => q.eq("userId", userId)).take(PURGE_ROWS);
  for (const { storageId } of rows) {
    if (storageId && await ctx.db.system.get(storageId)) await ctx.storage.delete(storageId);
  }
  return deleteRows(ctx, rows);
}

/** Everything else that names the account directly. */
async function ownedRows(ctx: MutationCtx, userId: Id<"users">): Promise<Row[]> {
  return (await Promise.all([
    ctx.db.query("manualProductIntakes").withIndex("by_user_operation", q => q.eq("userId", userId)).take(PURGE_ROWS),
    ctx.db.query("draftImports").withIndex("by_user_slug", q => q.eq("userId", userId)).take(PURGE_ROWS),
    ctx.db.query("usageSignals").withIndex("by_user", q => q.eq("userId", userId)).take(PURGE_ROWS),
    ctx.db.query("artifacts").withIndex("by_user", q => q.eq("userId", userId)).take(PURGE_ROWS),
    ctx.db.query("connectorAccounts").withIndex("by_user", q => q.eq("userId", userId)).take(PURGE_ROWS),
    ctx.db.query("evidenceSources").withIndex("by_user", q => q.eq("userId", userId)).take(PURGE_ROWS),
    ctx.db.query("productWatches").withIndex("by_userId_and_sourceId", q => q.eq("userId", userId)).take(PURGE_ROWS),
    ctx.db.query("mailboxOAuthStates").withIndex("by_owner", q => q.eq("ownerId", userId)).take(PURGE_ROWS),
    ctx.db.query("rateLimits").withIndex("by_user_operation", q => q.eq("userId", userId)).take(PURGE_ROWS),
    // Retired in November 2026 and never written since, so it holds few rows if any.
    ctx.db.query("linkCredits").filter(q => q.eq(q.field("giverId"), userId)).take(PURGE_ROWS),
  ])).flat();
}
