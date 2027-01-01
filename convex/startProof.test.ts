/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { encryptMailboxCredential } from "../src/server/mailbox-credentials";

const modules = import.meta.glob("./**/*.ts");
const keys = { activeVersion: "v1", keys: { v1: Buffer.alloc(32, 3).toString("base64") } };
beforeEach(() => {
  vi.stubEnv("MAILBOX_ENCRYPTION_ACTIVE_VERSION", "v1");
  vi.stubEnv("MAILBOX_ENCRYPTION_KEYS", JSON.stringify(keys.keys));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

type Mail = { id: string; at: string; from: string; subject: string };
const checked = (from: string) => `mx.google.com; dkim=pass header.i=@${/@([^>]+)/.exec(from)![1]} header.s=s1 header.b=abc; spf=pass (google.com: domain of a@b.example designates 192.0.2.1 as permitted sender) smtp.mailfrom=a@b.example`;
const FIRST: Mail = { id: "first", at: "2023-06-14T10:00:00Z", from: "\"Clay Labs, Inc.\" <receipts@stripe.com>", subject: "Your receipt from Clay Labs, Inc. #1" };
const LAST: Mail = { id: "last", at: "2026-12-02T10:00:00Z", from: "Clay <billing@clay.com>", subject: "Your receipt from Clay" };
const HELLO: Mail = { id: "hello", at: "2023-03-02T10:00:00Z", from: "Clay <hello@clay.com>", subject: "Welcome to Clay" };

function gmail(bills: Mail[], signUps: Mail[], everything: Mail[] = []) {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async request => {
    const url = new URL(String(request));
    const query = url.searchParams.get("q");
    if (url.pathname.endsWith("/messages")) {
      const list = query?.includes("subject:receipt") ? bills : query?.includes("subject:welcome") ? signUps : everything;
      return Response.json({ messages: [...list].sort((a, b) => b.at.localeCompare(a.at)).map(({ id }) => ({ id })) });
    }
    const mail = [...bills, ...signUps, ...everything].find(candidate => url.pathname.endsWith(`/${candidate.id}`))!;
    return Response.json({ id: mail.id, internalDate: String(Date.parse(mail.at)), payload: { headers: [{ name: "From", value: mail.from }, { name: "Subject", value: mail.subject }, { name: "Authentication-Results", value: checked(mail.from) }] } });
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const ownerId = await ctx.db.insert("users", { handle: "owner", authSubject: "owner", displayName: "Owner", bio: "" });
    await ctx.db.insert("sites", { ownerId, handle: "owner", status: "ACTIVE" });
    await ctx.db.insert("users", { handle: "other", authSubject: "other", displayName: "Other", bio: "" });
    const productId = await ctx.db.insert("products", { name: "Clay", slug: "clay", domain: "clay.com", description: "Lists" });
    const propId = await ctx.db.insert("props", { userId: ownerId, productId, visibility: "PRIVATE", status: "ACTIVE", headline: "Where every list starts.", note: "", confirmedAt: "2026-01-01T00:00:00.000Z", startedAt: "2019-01-01" });
    return { ownerId, productId, propId };
  });
  const credential = encryptMailboxCredential({ accessToken: "synthetic", refreshToken: "synthetic-refresh", expiresAt: Date.now() + 3600_000 },
    { ownerId: ids.ownerId, provider: "GOOGLE", providerAccountId: "synthetic-account", generation: 1 }, keys);
  const { accountId } = await t.mutation(internal.mailboxes.finalizeVerifiedConnection, { ownerId: ids.ownerId, provider: "GOOGLE", providerAccountId: "synthetic-account",
    accountLabel: "Synthetic mailbox", scopes: ["https://www.googleapis.com/auth/gmail.readonly"], expectedGeneration: 0, credential });
  const owner = t.withIdentity({ subject: "owner" }), other = t.withIdentity({ subject: "other" });
  const save = (extra: Record<string, unknown>, version = 0) => owner.mutation(api.inventory.save, { propId: ids.propId, operationId: `save-${version}`, expectedVersion: version,
    status: "ACTIVE", goTo: false, headline: "Where every list starts.", note: "", startedAt: "2023-03-02", ...extra });
  const preview = async () => (await owner.query(api.onboarding.previewPublication, { selections: [], shareAllConfirmed: true })).profile.cards[0];
  return { t, owner, other, accountId, save, preview, ...ids, find: { accountId, expectedGeneration: 1, propId: ids.propId } };
}

test("a search finds the first bill, the latest and the sign up, and changes nothing the owner decided", async () => {
  const { t, owner, find, propId } = await setup();
  gmail([FIRST, LAST], [HELLO]);
  const before = await t.run(ctx => ctx.db.get(propId));
  expect(await owner.query(api.inventory.startProof, { propId })).toEqual({ found: null, shown: false });
  expect(await owner.action(api.mailboxGoogle.findStart, find)).toEqual({ found: 3, removed: 0, whole: true });
  expect(await owner.query(api.inventory.startProof, { propId })).toEqual({ shown: false, found: { startedBy: "2023-03-02",
    proof: { signedUp: { month: "2023-03", from: "EMAIL" }, firstBill: "2023-06", lastBill: "2026-12" } } });
  expect(await t.run(ctx => ctx.db.get(propId))).toEqual(before);
  expect((await t.run(ctx => ctx.db.query("proofs").collect())).map(proof => proof.type).sort()).toEqual(["EMAIL_EVIDENCE", "RECEIPT", "RECEIPT"]);
  expect((await owner.query(api.mailboxes.listAccounts, {}))[0]).toMatchObject({ lastReadStatus: "COMPLETE", status: "CONNECTED" });
});

test("searching again keeps one original of each message", async () => {
  const { t, owner, find } = await setup();
  gmail([FIRST, LAST], [HELLO]);
  await owner.action(api.mailboxGoogle.findStart, find);
  await owner.action(api.mailboxGoogle.findStart, find);
  expect(await t.run(ctx => ctx.db.query("rawEvidence").collect())).toHaveLength(3);
  expect(await t.run(ctx => ctx.db.query("proofs").collect())).toHaveLength(3);
});

test("a later scan of the same messages meets the stored originals without a conflict or a second question", async () => {
  const { t, owner, find, propId } = await setup();
  gmail([FIRST, LAST], [HELLO], [FIRST, LAST, HELLO]);
  await owner.action(api.mailboxGoogle.findStart, find);
  const result = await owner.action(api.mailboxGoogle.read, { accountId: find.accountId, expectedGeneration: 1, mode: "HISTORY" });
  expect(result.readCount).toBe(3);
  expect(await t.run(ctx => ctx.db.query("rawEvidence").collect())).toHaveLength(3);
  expect((await owner.query(api.mailboxDiscovery.listUnknown, { paginationOpts: { numItems: 10, cursor: null } })).page).toEqual([]);
  expect((await owner.query(api.inventory.startProof, { propId })).found?.startedBy).toBe("2023-03-02");
});

test("a bill that a scan kept proves nothing until the search confirms its sender", async () => {
  const { owner, t, find, propId } = await setup();
  gmail([LAST], [], [LAST]);
  await owner.action(api.mailboxGoogle.read, { accountId: find.accountId, expectedGeneration: 1, mode: "HISTORY" });
  expect((await t.run(ctx => ctx.db.query("proofs").collect())).map(proof => [proof.propId, proof.senderChecked])).toEqual([[propId, undefined]]);
  expect((await owner.query(api.inventory.startProof, { propId })).found).toBeNull();
  expect(await owner.action(api.mailboxGoogle.findStart, find)).toEqual({ found: 1, removed: 0, whole: true });
  expect((await owner.query(api.inventory.startProof, { propId })).found?.proof).toEqual({ firstBill: "2026-12" });
  expect(await t.run(ctx => ctx.db.query("proofs").collect())).toHaveLength(1);
});

test("a confirmed bill counts however much newer mail a scan attached to the tool", async () => {
  const { t, owner, find, propId, save } = await setup();
  gmail([LAST], [], [LAST]);
  await owner.action(api.mailboxGoogle.read, { accountId: find.accountId, expectedGeneration: 1, mode: "HISTORY" });
  await t.run(async ctx => { for (let index = 0; index < 205; index++) await ctx.db.insert("proofs", { propId, type: "EMAIL_EVIDENCE" }); });
  expect(await owner.action(api.mailboxGoogle.findStart, find)).toEqual({ found: 1, removed: 0, whole: true });
  expect((await owner.query(api.inventory.startProof, { propId })).found?.proof).toEqual({ firstBill: "2026-12" });
  await save({ showStartProof: true });
  expect((await owner.query(api.inventory.startProof, { propId })).shown).toBe(true);
});

test("a bill the owner deleted stays deleted, whether they search again or scan the whole mailbox", async () => {
  const { t, owner, find, propId } = await setup();
  gmail([FIRST], [], [FIRST, HELLO]);
  await owner.action(api.mailboxGoogle.findStart, find);
  const [raw] = await t.run(ctx => ctx.db.query("rawEvidence").collect());
  await owner.mutation(api.onboarding.deleteEvidence, { evidenceId: raw._id });
  expect(await owner.action(api.mailboxGoogle.findStart, find)).toEqual({ found: 0, removed: 1, whole: true });
  expect((await owner.action(api.mailboxGoogle.read, { accountId: find.accountId, expectedGeneration: 1, mode: "HISTORY" })).readCount).toBe(2);
  const kept = await t.run(ctx => ctx.db.query("rawEvidence").collect());
  expect(kept.map(row => [row.sourceRecordId, row.payload === undefined])).toEqual([["first", true], ["hello", false]]);
  expect((await owner.query(api.inventory.startProof, { propId })).found).toBeNull();
});

test("a card carries the proof only once the owner shows it, as months, and only until the originals go", async () => {
  const { t, owner, find, save, preview, propId } = await setup();
  gmail([FIRST, LAST], [HELLO]);
  await owner.action(api.mailboxGoogle.findStart, find);
  await save({});
  expect((await preview()).startProof).toBeUndefined();
  await save({ showStartProof: true }, 1);
  const card = await preview();
  expect(card.startProof).toEqual({ signedUp: { month: "2023-03", from: "EMAIL" }, firstBill: "2023-06", lastBill: "2026-12" });
  expect(JSON.stringify(card)).not.toMatch(/receipt|stripe|Synthetic mailbox|2026-12-02|2023-06-14/i);
  // A save that says nothing about it leaves it as it was.
  await save({ note: "More" }, 2);
  expect((await preview()).startProof).toEqual(card.startProof);
  for (const raw of await t.run(ctx => ctx.db.query("rawEvidence").collect())) if (raw.sourceRecordId !== "hello") await owner.mutation(api.onboarding.deleteEvidence, { evidenceId: raw._id });
  expect((await preview()).startProof).toEqual({ signedUp: { month: "2023-03", from: "EMAIL" } });
  await save({ showStartProof: false }, 3);
  expect((await preview()).startProof).toBeUndefined();
  expect(await owner.query(api.inventory.startProof, { propId })).toMatchObject({ shown: false });
});

test("publishing stores the proof and visitors read it; sharing again picks up a change", async () => {
  const { t, owner, find, save } = await setup();
  gmail([FIRST], []);
  await owner.action(api.mailboxGoogle.findStart, find);
  await save({});
  const share = async () => {
    const args = { selections: [], shareAllConfirmed: true };
    const preview = await owner.query(api.onboarding.previewPublication, args);
    await owner.mutation(api.onboarding.publishSelected, { ...args, expectedPublicationRevision: preview.revision, expectedPreviewHash: preview.previewHash });
    return (await t.query(api.publicProfiles.getByHandleV2, { handle: "owner" }))!.cards[0];
  };
  expect((await share()).startProof).toBeUndefined();
  await save({ showStartProof: true }, 1);
  expect(await share()).toMatchObject({ startedAt: "2023-03-02", startProof: { firstBill: "2023-06" } });
  await save({ showStartProof: false }, 2);
  expect((await share()).startProof).toBeUndefined();
});

test("nobody can show a proof they don't have, or one they typed or uploaded", async () => {
  const { t, owner, save, ownerId, propId } = await setup();
  await expect(save({ showStartProof: true })).rejects.toThrow("no bill or sign up");
  await t.run(async ctx => {
    const evidenceSourceId = await ctx.db.insert("evidenceSources", { userId: ownerId, type: "FILE_UPLOAD", connectedAt: "2026-01-01" });
    const payload = JSON.stringify({ id: "x", internalDate: String(Date.parse(FIRST.at)), headers: { from: LAST.from, subject: LAST.subject } });
    for (const route of ["UPLOAD", "OWNER_TESTIMONY"] as const) {
      const rawEvidenceId = await ctx.db.insert("rawEvidence", { evidenceSourceId, userId: ownerId, payload, capturedAt: "2026-01-01", dedupKey: route,
        captureProvenance: { version: 1, route, adapter: { id: "a", version: "1" }, origin: { issuer: "GOOGLE" }, collector: { kind: "HUMAN" }, activityActor: { kind: "UNKNOWN" } } });
      await ctx.db.insert("proofs", { propId, rawEvidenceId, type: "RECEIPT", senderChecked: true });
    }
  });
  expect((await owner.query(api.inventory.startProof, { propId })).found).toBeNull();
  await expect(save({ showStartProof: true })).rejects.toThrow("no bill or sign up");
});

test("GitHub's own account date counts for GitHub, and for no other tool", async () => {
  const { t, owner, ownerId, propId } = await setup();
  const githubPropId = await t.run(async ctx => {
    const productId = await ctx.db.insert("products", { name: "GitHub", slug: "github", domain: "github.com", description: "Code" });
    const github = await ctx.db.insert("props", { userId: ownerId, productId, visibility: "PRIVATE", status: "ACTIVE", headline: "Code.", note: "" });
    const evidenceSourceId = await ctx.db.insert("evidenceSources", { userId: ownerId, type: "GITHUB", connectedAt: "2026-01-01" });
    const rawEvidenceId = await ctx.db.insert("rawEvidence", { evidenceSourceId, userId: ownerId, payload: "{}", capturedAt: "2026-01-01", dedupKey: "github",
      observations: [{ kind: "SIGNUP", date: "2014-03-09", scope: "PERSONAL", acquisition: "SOURCE_REPORTED", excerpt: "created_at" }],
      captureProvenance: { version: 1, route: "DIRECT_API", adapter: { id: "a", version: "1" }, origin: { issuer: "GITHUB" }, collector: { kind: "SYSTEM" }, activityActor: { kind: "UNKNOWN" } } });
    for (const id of [github, propId]) await ctx.db.insert("proofs", { propId: id, rawEvidenceId, type: "API_OAUTH" });
    return github;
  });
  expect((await owner.query(api.inventory.startProof, { propId: githubPropId })).found).toEqual({ startedBy: "2014-03-09", proof: { signedUp: { month: "2014-03", from: "GITHUB" } } });
  expect((await owner.query(api.inventory.startProof, { propId })).found).toBeNull();
});

test("only the owner can search, and only for their own tool", async () => {
  const { t, owner, other, find, propId } = await setup();
  const fetcher = gmail([FIRST], []);
  await expect(other.action(api.mailboxGoogle.findStart, find)).rejects.toThrow("Mailbox unavailable");
  await expect(t.action(api.mailboxGoogle.findStart, find)).rejects.toThrow("Authentication required");
  await expect(other.query(api.inventory.startProof, { propId })).rejects.toThrow("Relationship unavailable");
  const theirs = await t.run(async ctx => {
    const stranger = (await ctx.db.query("users").collect()).find(user => user.handle === "other")!;
    return ctx.db.insert("props", { ...withoutSystem(await ctx.db.get(propId)), userId: stranger._id });
  });
  await expect(owner.action(api.mailboxGoogle.findStart, { ...find, propId: theirs })).rejects.toThrow("Relationship unavailable");
  expect(fetcher).not.toHaveBeenCalled();
});

function withoutSystem<T extends { _id: Id<"props">; _creationTime: number }>(row: T | null) {
  const { _id, _creationTime, ...rest } = row!;
  void _id; void _creationTime;
  return rest;
}

test("a failed search keeps nothing and leaves the mailbox ready to try again", async () => {
  const { t, owner, find } = await setup();
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(new Response("private content", { status: 500 })));
  await expect(owner.action(api.mailboxGoogle.findStart, find)).rejects.toThrow("Gmail read failed. Retained evidence is safe");
  expect(await t.run(ctx => ctx.db.query("rawEvidence").collect())).toEqual([]);
  expect((await owner.query(api.mailboxes.listAccounts, {}))[0]).toMatchObject({ lastReadStatus: "FAILED", lastFailure: "TEMPORARY", status: "CONNECTED" });
  gmail([FIRST], []);
  expect(await owner.action(api.mailboxGoogle.findStart, find)).toEqual({ found: 1, removed: 0, whole: true });
});
