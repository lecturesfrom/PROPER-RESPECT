import type { RawSignal } from "../domain/discovery";
import { senderAuthenticated } from "../domain/mailbox-sender";
import { billSender, readStartMail, startMailQueries, type StartMailKind, type StartProduct } from "../domain/start-evidence";
import { BASE, cursorValue, idPattern, MailboxCursorError, object, readHeaders, requestJson, signalFromMessage } from "./mailbox-gmail";

// Gmail lists newest first and can't be asked for the oldest, so a search lists ids alone, which is cheap, and reads
// headers only at its two ends. These keep one press to a few dozen requests.
const LIST_PAGE = 500;
const LIST_PAGES = 10;
const OLDEST_READ = 8;
const NEWEST_READ = 4;

export type StartMailCapture = Readonly<{ kind: StartMailKind; signal: RawSignal; unknown?: { sourceRecordId: string; senderDomain?: string } }>;

async function listIds(query: string, token: string, fetcher: typeof fetch): Promise<{ ids: string[]; whole: boolean }> {
  const ids: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < LIST_PAGES; page++) {
    const url = new URL(BASE);
    url.searchParams.set("maxResults", String(LIST_PAGE));
    url.searchParams.set("q", query);
    if (cursor !== null) url.searchParams.set("pageToken", cursor);
    const list = object(await requestJson(url, token, fetcher));
    const messages = list.messages === undefined ? [] : list.messages;
    if (!Array.isArray(messages) || messages.length > LIST_PAGE) throw new Error("Invalid Gmail page size.");
    for (const item of messages) {
      const { id } = object(item);
      if (typeof id !== "string" || !idPattern.test(id)) throw new Error("Invalid Gmail message ID.");
      ids.push(id);
    }
    const next = cursorValue(list.nextPageToken);
    if (next !== null && next === cursor) throw new MailboxCursorError();
    cursor = next;
    if (cursor === null) return { ids: [...new Set(ids)], whole: true };
  }
  return { ids: [...new Set(ids)], whole: false };
}

/** Whether Gmail confirmed this message's sender. Any other mail could be written by anyone, the owner included. */
function confirmedSender(message: unknown): boolean {
  const headers = object(object(message).payload).headers;
  const values = (name: string) => (Array.isArray(headers) ? headers : []).map(object)
    .flatMap(header => typeof header.name === "string" && header.name.toLowerCase() === name && typeof header.value === "string" ? [header.value] : []);
  const host = billSender(values("from")[0] ?? "");
  return host !== null && senderAuthenticated(host, values("authentication-results"));
}

/**
 * Finds one tool's first and latest bill and its sign up email, at the owner's press. It reads the same three headers as
 * discovery and Gmail's own check of the sender, never a message's text, and hands back at most three originals. `whole`
 * is false when some matching mail went unread, so another bill may exist.
 */
export async function findStartMail(
  input: { accessToken: string; providerAccountId: string; product: StartProduct }, fetcher: typeof fetch = fetch,
): Promise<{ captures: StartMailCapture[]; readCount: number; whole: boolean }> {
  if (!/^[\x21-\x7e]{1,16384}$/.test(input.accessToken) || !/^[\x21-\x7e]{1,255}$/.test(input.providerAccountId)) throw new Error("Invalid Gmail credential or account.");
  const read = new Map<string, unknown>();
  async function firstOf(ids: readonly string[], kind: StartMailKind): Promise<StartMailCapture | undefined> {
    for (const id of ids) {
      // A lone bill is both the first and the latest, so it is read once.
      const message = read.has(id) ? read.get(id) : await readHeaders(id, input.accessToken, fetcher, ["Authentication-Results"]);
      read.set(id, message);
      // The search leaves these out. Checked again, because mail the owner wrote proves nothing about them.
      const labels = object(message).labelIds;
      if (Array.isArray(labels) && (labels.includes("SENT") || labels.includes("DRAFT"))) continue;
      const { signal, unknown } = signalFromMessage(message, id, input.providerAccountId, true);
      if (signal && readStartMail(input.product, signal.payload)?.kind === kind && confirmedSender(message)) return { kind, signal, ...(unknown ? { unknown } : {}) };
    }
    return undefined;
  }
  const { bills, signUps } = startMailQueries(input.product);
  const billed = await listIds(bills, input.accessToken, fetcher);
  const signed = signUps === null ? { ids: [], whole: true } : await listIds(signUps, input.accessToken, fetcher);
  const firstBill = await firstOf(billed.ids.slice(-OLDEST_READ).reverse(), "BILL");
  // Looked for whatever the oldest showed: a recent bill still proves something when the old mail is all failed payments.
  const lastBill = await firstOf(billed.ids.slice(0, NEWEST_READ), "BILL");
  const signUp = await firstOf(signed.ids.slice(-OLDEST_READ).reverse(), "SIGNUP");
  // Only the two ends were read. An end that held nothing leaves the mail between them in question, unless all of it was read.
  const settled = (ids: readonly string[], ...ends: (StartMailCapture | undefined)[]) => ends.every(Boolean) || ids.every(id => read.has(id));
  const whole = billed.whole && signed.whole && settled(billed.ids, firstBill, lastBill) && settled(signed.ids, signUp);
  const found = [signUp, firstBill, lastBill].filter(capture => capture !== undefined);
  return { captures: [...new Map(found.map(capture => [capture.signal.sourceRecordId, capture])).values()], readCount: read.size, whole };
}
