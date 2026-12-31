import type { QueryCtx, MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { AssociatedAccountEvidence } from "../src/domain/product-destination";
import { compareAccountEvidence, type RankedAccountEvidence } from "../src/domain/account-evidence";
import { publishedStartProof, summarizeStartProof, type StartEvidence, type StartProofSummary } from "../src/domain/start-evidence";
import type { StartProof } from "../src/domain/start-proof";

const DEFAULT_PROOF_SCAN_LIMIT = 25;
const GITHUB_NEWEST_ATTACHED_PROOF_SCAN_LIMIT = 200;
const GITHUB_ACCOUNT_LABEL = /^(?:https:\/\/)?github\.com\/([^/]+)$/i;

export async function associatedAccountEvidenceForProp(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  propId: Id<"props">,
  productSlug: string,
): Promise<AssociatedAccountEvidence[]> {
  const items: AssociatedAccountEvidence[] = [];
  if (productSlug === "github") {
    const connector = await ctx.db.query("connectorAccounts")
      .withIndex("by_user_provider", q => q.eq("userId", userId).eq("provider", "GITHUB"))
      .unique();
    const label = connector?.status === "CONNECTED"
      ? connector.accountLabel.match(GITHUB_ACCOUNT_LABEL)?.[1]
      : undefined;
    if (label) {
      items.push({
        relationshipOwnerId: userId,
        evidenceOwnerId: userId,
        productSlug,
        accountId: label,
        url: `https://github.com/${label}`,
      });
    }
  }

  const scanLimit = productSlug === "github" ? GITHUB_NEWEST_ATTACHED_PROOF_SCAN_LIMIT : DEFAULT_PROOF_SCAN_LIMIT;
  const proofQuery = ctx.db.query("proofs").withIndex("by_prop", q => q.eq("propId", propId));
  const proofs = productSlug === "github"
    ? await proofQuery.order("desc").take(scanLimit)
    : await proofQuery.take(scanLimit);
  const fromProofs: RankedAccountEvidence[] = [];
  for (const proof of proofs) {
    if (!proof.rawEvidenceId) continue;
    const raw = await ctx.db.get(proof.rawEvidenceId);
    if (!raw || raw.deletedAt) continue;
    const source = await ctx.db.get(raw.evidenceSourceId);
    if (!source || source.userId !== userId) continue;
    if (productSlug === "github" && (source.type !== "GITHUB" || raw.captureProvenance?.origin.issuer !== "GITHUB")) continue;
    fromProofs.push(rankAccountEvidence(raw, userId, productSlug));
  }
  if (productSlug === "github") fromProofs.sort(compareAccountEvidence);
  for (const entry of fromProofs) items.push(entry.evidence);
  return items;
}

export function rankAccountEvidence(raw: Doc<"rawEvidence">, userId: Id<"users">, productSlug: string): RankedAccountEvidence {
  const captureInstant = raw.retainedArtifact ? undefined : Date.parse(raw.capturedAt);
  const knownInstant = captureInstant !== undefined && Number.isFinite(captureInstant) ? captureInstant : undefined;
  const accountId = raw.captureProvenance?.origin.accountId;
  return {
    sourceDay: raw.retainedArtifact?.sourceCapturedDate
      ?? (knownInstant === undefined ? "" : new Date(knownInstant).toISOString().slice(0, 10)),
    captureInstant: knownInstant,
    accountKey: JSON.stringify([accountId?.toLowerCase() ?? "", raw.detectedUrl?.toLowerCase() ?? "", accountId ?? "", raw.detectedUrl ?? ""]),
    evidence: {
      relationshipOwnerId: userId,
      evidenceOwnerId: raw.userId,
      productSlug,
      accountId: raw.captureProvenance?.origin.accountId,
      url: raw.detectedUrl,
    },
  };
}

// Confirmed mail is read by its own index: a scan can attach hundreds of newer messages to a tool that writes daily.
const START_PROOF_SCAN_LIMIT = 200;
type ReadCtx = Pick<QueryCtx | MutationCtx, "db">;

async function startEvidence(ctx: ReadCtx, userId: Id<"users">, proof: Doc<"proofs"> | null): Promise<StartEvidence[]> {
  const raw = proof?.rawEvidenceId && await ctx.db.get(proof.rawEvidenceId);
  if (!raw || raw.userId !== userId || raw.deletedAt) return [];
  return [{ id: raw._id, route: raw.captureProvenance?.route, issuer: raw.captureProvenance?.origin.issuer, payload: raw.payload, observations: raw.observations, senderChecked: proof.senderChecked }];
}

/** What a tool's attached originals show about when its owner started: bills, a sign up, GitHub's account date. */
export async function startProofForProp(ctx: ReadCtx, prop: Doc<"props">, product: Doc<"products">): Promise<StartProofSummary | null> {
  const confirmed = await ctx.db.query("proofs").withIndex("by_propId_and_senderChecked", q => q.eq("propId", prop._id).eq("senderChecked", true)).order("desc").take(START_PROOF_SCAN_LIMIT);
  // Unconfirmed mail proves nothing, so the rest matter only for GitHub's own account date.
  const newest = product.slug === "github" ? await ctx.db.query("proofs").withIndex("by_prop", q => q.eq("propId", prop._id)).order("desc").take(START_PROOF_SCAN_LIMIT) : [];
  const proofs = [...confirmed, ...newest.filter(proof => !proof.senderChecked)];
  return summarizeStartProof(product, (await Promise.all(proofs.map(proof => startEvidence(ctx, prop.userId, proof)))).flat());
}

/** The proof the owner chose to show, read again from its originals. */
export async function shownStartProof(ctx: ReadCtx, prop: Doc<"props">, product: Doc<"products">): Promise<StartProof | undefined> {
  if (!prop.startProofEvidenceIds?.length) return undefined;
  const summary = summarizeStartProof(product, (await Promise.all(prop.startProofEvidenceIds.map(async id => startEvidence(ctx, prop.userId,
    await ctx.db.query("proofs").withIndex("by_propId_and_rawEvidenceId", q => q.eq("propId", prop._id).eq("rawEvidenceId", id)).first())))).flat());
  return summary ? publishedStartProof(summary) : undefined;
}
