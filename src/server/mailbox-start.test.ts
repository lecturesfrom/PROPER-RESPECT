import { describe, expect, it, vi } from "vitest";
import { findStartMail } from "./mailbox-start";

type Mail = { id: string; at: string; from: string; subject: string; labelIds?: string[]; results?: string };
// What Gmail adds to a message whose sender it could confirm.
const checked = (from: string) => `mx.google.com; dkim=pass header.i=@${/@([^>]+)/.exec(from)![1]} header.s=s1 header.b=abc; spf=pass (google.com: domain of a@b.example designates 192.0.2.1 as permitted sender) smtp.mailfrom=a@b.example`;
const clay = { slug: "clay", name: "Clay", domain: "clay.com" };
const input = { accessToken: "private-token", providerAccountId: "google-sub", product: clay };
const bill = (id: string, at: string): Mail => ({ id, at, from: "\"Clay Labs, Inc.\" <receipts@stripe.com>", subject: "Your receipt from Clay Labs, Inc. #1" });

/** A mailbox that lists newest first, as Gmail does. */
function mailbox(bills: Mail[], signUps: Mail[] = [], pageSize = 500) {
  const newestFirst = (mail: Mail[]) => [...mail].sort((a, b) => b.at.localeCompare(a.at));
  return vi.fn<typeof fetch>().mockImplementation(async request => {
    const url = new URL(String(request));
    const query = url.searchParams.get("q");
    if (query !== null) {
      const all = newestFirst(query.includes("subject:receipt") ? bills : signUps);
      const from = Number(url.searchParams.get("pageToken") ?? 0);
      const next = from + pageSize;
      return Response.json({ messages: all.slice(from, next).map(mail => ({ id: mail.id })), ...(next < all.length ? { nextPageToken: String(next) } : {}) });
    }
    const mail = [...bills, ...signUps].find(candidate => url.pathname.endsWith(`/${candidate.id}`))!;
    return Response.json({ id: mail.id, internalDate: String(Date.parse(mail.at)), labelIds: mail.labelIds ?? ["INBOX"],
      payload: { headers: [{ name: "From", value: mail.from }, { name: "Subject", value: mail.subject }, { name: "Authentication-Results", value: mail.results ?? checked(mail.from) }] } });
  });
}

describe("finding when someone started from their own mailbox", () => {
  it("brings back the first bill, the latest bill and the sign up, however many bills lie between", async () => {
    const months = Array.from({ length: 40 }, (_, index) => bill(`b${index}`, new Date(Date.UTC(2023, 5 + index, 14)).toISOString()));
    const fetcher = mailbox(months, [{ id: "s1", at: "2023-03-02T09:00:00Z", from: "Clay <hello@clay.com>", subject: "Welcome to Clay" }], 15);
    const result = await findStartMail(input, fetcher);
    expect(result.captures.map(capture => [capture.kind, capture.signal.sourceRecordId])).toEqual([["SIGNUP", "s1"], ["BILL", "b0"], ["BILL", "b39"]]);
    expect(result).toMatchObject({ readCount: 3, whole: true });
  });
  it("reads only the sender, subject, date and Gmail's check of the sender, and keeps a message exactly as discovery would", async () => {
    const fetcher = mailbox([bill("b1", "2023-06-14T10:00:00Z")]);
    const { captures } = await findStartMail(input, fetcher);
    const reads = fetcher.mock.calls.map(([request]) => new URL(String(request))).filter(url => url.searchParams.get("q") === null);
    expect(reads.map(url => [url.searchParams.get("format"), url.searchParams.getAll("metadataHeaders")])).toEqual([["metadata", ["From", "Subject", "Date", "Authentication-Results"]]]);
    expect(JSON.parse(captures[0].signal.payload).headers).toEqual({ from: bill("b1", "").from, subject: bill("b1", "").subject, date: null });
    // stripe.com is not a tool in this person's stack, so the message names no product by itself.
    expect(captures[0].signal).toMatchObject({ sourceType: "GMAIL", sourceRecordId: "b1", observations: [],
      captureProvenance: { route: "DIRECT_API", origin: { issuer: "GOOGLE", accountId: "google-sub", recordId: "b1" } } });
    expect(captures[0].signal.vendor).toBeUndefined();
    expect(captures[0].unknown?.sourceRecordId).toBe("b1");
  });
  it("steps over mail that only looks like a bill, and mail the owner sent", async () => {
    const fetcher = mailbox([
      { id: "sent", at: "2020-01-01T00:00:00Z", from: "Clay <billing@clay.com>", subject: "Your receipt from Clay", labelIds: ["SENT"] },
      { id: "failed", at: "2021-01-01T00:00:00Z", from: "Clay <billing@clay.com>", subject: "Your payment failed" },
      bill("real", "2023-06-14T10:00:00Z"),
    ]);
    const { captures } = await findStartMail(input, fetcher);
    expect(captures.map(capture => capture.signal.sourceRecordId)).toEqual(["real"]);
  });
  it("finds nothing in an empty mailbox without reading a message", async () => {
    const fetcher = mailbox([]);
    expect(await findStartMail(input, fetcher)).toEqual({ captures: [], readCount: 0, whole: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("stops listing after ten pages and says the search wasn't whole", async () => {
    const fetcher = mailbox(Array.from({ length: 30 }, (_, index) => bill(`b${index}`, new Date(Date.UTC(2020, index, 1)).toISOString())), [], 2);
    const result = await findStartMail(input, fetcher);
    expect(result.whole).toBe(false);
    expect(result.captures.map(capture => capture.signal.sourceRecordId)).toEqual(["b10", "b29"]);
  });
  const failed = Array.from({ length: 20 }, (_, index) => ({ id: `n${index}`, at: new Date(Date.UTC(2020, index, 1)).toISOString(), from: "Clay <billing@clay.com>", subject: "Your payment failed" }));
  it("reads eight messages at the old end and four at the new, and says when that left some unread", async () => {
    expect(await findStartMail(input, mailbox(failed))).toEqual({ captures: [], readCount: 12, whole: false });
    expect(await findStartMail(input, mailbox(failed.slice(0, 8)))).toEqual({ captures: [], readCount: 8, whole: true });
  });
  it("still finds a recent bill when all the old mail is failed payments", async () => {
    const result = await findStartMail(input, mailbox([...failed, bill("recent", "2026-12-01T00:00:00Z")]));
    expect(result.captures.map(capture => capture.signal.sourceRecordId)).toEqual(["recent"]);
    expect(result.whole).toBe(false);
  });
  it("says so when a later bill may sit behind newer failed payments", async () => {
    const result = await findStartMail(input, mailbox([bill("first", "2019-12-01T00:00:00Z"), ...failed.slice(0, 14), bill("later", "2021-02-15T00:00:00Z"), ...failed.slice(14)]));
    expect(result.captures.map(capture => capture.signal.sourceRecordId)).toEqual(["first"]);
    expect(result.whole).toBe(false);
  });
  it("steps over a bill whose sender Gmail didn't confirm, because anyone can write a From line", async () => {
    const result = await findStartMail(input, mailbox([
      { ...bill("forged", "2020-06-14T10:00:00Z"), results: "mx.google.com; spf=pass smtp.mailfrom=me@evil.example; dmarc=fail (p=REJECT) header.from=stripe.com" },
      { ...bill("silent", "2021-06-14T10:00:00Z"), results: "" }, bill("real", "2023-06-14T10:00:00Z")]));
    expect(result.captures.map(capture => capture.signal.sourceRecordId)).toEqual(["real"]);
  });
  it.each([401, 500])("passes on a provider's %s without its text", async status => {
    await expect(findStartMail(input, vi.fn<typeof fetch>().mockResolvedValue(new Response("private content", { status })))).rejects.toThrow("Mailbox provider request failed.");
  });
});
