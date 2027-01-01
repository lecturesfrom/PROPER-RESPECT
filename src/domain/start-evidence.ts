import type { EvidenceObservation } from "./evidence-claims.ts";
import { senderDomain } from "./mailbox-sender.ts";
import { directoryDomainOwner, directoryEntry } from "./product-directory.ts";
import { namesOf } from "./renamed-products.ts";
import { DIRECTORY_ENTRIES } from "./product-directory-entries.ts";
import type { StartProof } from "./start-proof.ts";

// Reads the evidence behind start-proof.ts: which emails are a tool's bill or sign up, and what a tool's originals add up to.

export type StartProduct = Readonly<{ slug: string; name: string; domain: string }>;
export type StartMailKind = "BILL" | "SIGNUP";
/** One stored original, as the backend holds it. */
export type StartEvidence = Readonly<{
  id: string; route?: string; issuer?: string; payload?: string; observations?: readonly EvidenceObservation[];
  /** The mailbox's own provider confirmed the sender when this was found (senderAuthenticated). Mail proves nothing without it. */
  senderChecked?: boolean;
}>;

// Companies that send other businesses' bills. Theirs count only when the subject names the tool.
const BILLING_SENDERS = ["stripe.com", "paddle.com", "paddle.net", "lemonsqueezy.com", "lemonsqueezy-mail.com", "fastspring.com",
  "gumroad.com", "paypal.com", "chargebee.com", "recurly.com", "squareup.com", "intuit.com"] as const;
// Anyone can have an address here, so mail from one is never a company's.
const PERSONAL_MAIL = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "icloud.com", "me.com", "mac.com",
  "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "mail.com", "zoho.com", "fastmail.com", "hey.com"]);
// Tools billed under their company's name or from its address.
const BILLED_AS: Readonly<Record<string, Readonly<{ names?: readonly string[]; domains?: readonly string[] }>>> = {
  claude: { names: ["Anthropic"], domains: ["anthropic.com"] },
  chatgpt: { domains: ["openai.com"] },
  cursor: { names: ["Anysphere"] },
};

const BILL = /\b(?:receipt|invoice|payment (?:received|confirmation|confirmed|successful|succeeded|complete)|billing statement|(?:order|purchase|subscription) (?:confirmation|confirmed|receipt|renewed)|thank(?:s| you) for your (?:payment|purchase|order|subscription))\b/i;
const NOT_A_BILL = /\b(?:fail(?:ed|ure)?|declined?|unpaid|overdue|past due|upcoming|trial|free|templates?|how to|webinar|introducing|refund(?:ed)?|expir(?:e|es|ed|ing)|update your|action required|estimate|quote)\b/i;
const SIGN_UP = /\b(?:welcome (?:to|aboard)|(?:verify|confirm|activate) your (?:[\w-]+ )?(?:e-?mail|account)|account (?:is ready|(?:has been |was )?(?:created|confirmed|activated)))\b/i;
const NOT_A_SIGN_UP = /\b(?:newsletters?|webinars?|wait ?list|community|events?|password|device|sign[- ]?in|log[- ]?in|change|digest)\b/i;

/** Lower case words with single spaces, so a name matches as whole words whatever stands between them. */
const words = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

function names(product: StartProduct): string[] {
  return [...namesOf(product.name), ...BILLED_AS[product.slug]?.names ?? []].filter(name => words(name).trim() !== "");
}
function ownDomains(product: StartProduct): string[] {
  const listed = directoryEntry(product.slug)?.evidence?.domains ?? [];
  return [...new Set([product.domain, ...listed, ...BILLED_AS[product.slug]?.domains ?? []].map(domain => domain.trim().toLowerCase()))]
    .filter(domain => /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domain) && !PERSONAL_MAIL.has(domain));
}

/** The sender's host. A billing company quotes a business name with a comma in it, which the plain reader refuses. */
export function billSender(from: string): string | null {
  return senderDomain(from.replace(/^\s*"(?:[^"\\\r\n]|\\.)*"\s*(?=<)/, ""));
}

/** Whether another product has this address too, so mail from it doesn't say which one it is about. */
function sharedDomain(product: StartProduct, domain: string): boolean {
  if (BILLED_AS[product.slug]?.domains?.includes(domain)) return true;
  const owner = directoryDomainOwner(domain);
  if (owner) return owner.slug !== product.slug;
  // claude.com is no tool's home page, but Claude Code lives there and Claude is billed from it.
  return DIRECTORY_ENTRIES.some(entry => entry.domain === domain && new URL(entry.website).pathname !== "/");
}

/** What an email's sender and subject show about having the tool, or null when they show nothing. */
export function classifyStartMail(product: StartProduct, mail: Readonly<{ from: string; subject: string }>): StartMailKind | null {
  const host = billSender(mail.from);
  if (!host) return null;
  const own = ownDomains(product).find(domain => under(host, domain));
  const biller = BILLING_SENDERS.some(domain => under(host, domain));
  if (!own && !biller) return null;
  // The tool's own address is enough only when no other product has it: github.com mail is about GitHub, not Copilot.
  const shared = own !== undefined && sharedDomain(product, own);
  const subject = words(mail.subject);
  if ((biller || shared) && !names(product).some(name => subject.includes(words(name)))) return null;
  if (BILL.test(mail.subject) && !NOT_A_BILL.test(mail.subject)) return "BILL";
  // A billing company can say who was paid, never who signed up, except for its own accounts.
  return own && SIGN_UP.test(mail.subject) && !NOT_A_SIGN_UP.test(mail.subject) ? "SIGNUP" : null;
}

/** The searches the owner starts for one tool. They find the same headers the discovery reader keeps, and nothing else. */
export function startMailQueries(product: StartProduct): { bills: string; signUps: string | null } {
  const own = ownDomains(product).map(domain => `from:${domain}`);
  // Typed names become plain words inside quotes, so one can't add an operator of its own.
  const named = names(product).map(name => `subject:"${name.replace(/[^\p{L}\p{N}]+/gu, " ").trim()}"`);
  const billers = `({${BILLING_SENDERS.map(domain => `from:${domain}`).join(" ")}} {${named.join(" ")}})`;
  const outside = "-in:sent -in:drafts";
  return {
    bills: `{${[...own, billers].join(" ")}} {subject:receipt subject:invoice subject:payment subject:billing subject:order subject:purchase subject:subscription} ${outside}`,
    signUps: own.length ? `{${own.join(" ")}} {subject:welcome subject:verify subject:confirm subject:activate subject:account} ${outside}` : null,
  };
}

export type StartProofSummary = Readonly<{
  signedUp?: Readonly<{ date: string; from: "EMAIL" | "GITHUB" }>;
  firstBill?: string; lastBill?: string;
  /** The earliest day the evidence reaches: they had the tool by then. */
  startedBy: string;
  /** The originals behind it, at most three. */
  evidenceIds: readonly string[];
}>;

type Fact = Readonly<{ kind: StartMailKind; from: "EMAIL" | "GITHUB"; date: string; id: string }>;

/** Reads a retained mail original. Only its sender, its subject and the time the mailbox received it are used. */
export function readStartMail(product: StartProduct, payload: string | undefined): { kind: StartMailKind; date: string } | null {
  let mail: { internalDate?: unknown; headers?: { from?: unknown; subject?: unknown } } | null;
  try { mail = JSON.parse(payload ?? ""); } catch { return null; }
  const { from, subject } = mail?.headers ?? {};
  if (typeof from !== "string" || typeof subject !== "string" || typeof mail?.internalDate !== "string" || !/^\d{1,15}$/.test(mail.internalDate)) return null;
  const kind = classifyStartMail(product, { from, subject });
  return kind && { kind, date: new Date(Number(mail.internalDate)).toISOString().slice(0, 10) };
}

function factsIn(product: StartProduct, row: StartEvidence): Fact[] {
  // A provider handed it over. Text the owner typed and files they uploaded are their word, so they prove no date.
  if (row.route !== "DIRECT_API") return [];
  if (row.issuer === "GITHUB" && product.slug === "github") return (row.observations ?? []).flatMap(observation =>
    observation.kind === "SIGNUP" && observation.scope === "PERSONAL" ? [{ kind: "SIGNUP" as const, from: "GITHUB" as const, date: observation.date, id: row.id }] : []);
  if (row.issuer !== "GOOGLE" && row.issuer !== "MICROSOFT") return [];
  const mail = row.senderChecked ? readStartMail(product, row.payload) : null;
  return mail ? [{ ...mail, from: "EMAIL", id: row.id }] : [];
}

/** Adds one tool's evidence up: the first sign up, the first bill and the latest bill. Null when nothing is dated. */
export function summarizeStartProof(product: StartProduct, rows: readonly StartEvidence[]): StartProofSummary | null {
  const facts = rows.flatMap(row => factsIn(product, row)).sort((a, b) => a.date.localeCompare(b.date));
  const signedUp = facts.find(fact => fact.kind === "SIGNUP");
  const bills = facts.filter(fact => fact.kind === "BILL");
  const first = bills[0], last = bills.at(-1);
  if (!facts.length) return null;
  return {
    ...(signedUp ? { signedUp: { date: signedUp.date, from: signedUp.from } } : {}),
    ...(first ? { firstBill: first.date } : {}), ...(last && last !== first ? { lastBill: last.date } : {}),
    startedBy: facts[0].date,
    evidenceIds: [...new Set([signedUp, first, last].flatMap(fact => fact ? [fact.id] : []))],
  };
}

const month = (date: string) => date.slice(0, 7);
export function publishedStartProof(summary: StartProofSummary): StartProof {
  return {
    ...(summary.signedUp ? { signedUp: { month: month(summary.signedUp.date), from: summary.signedUp.from } } : {}),
    ...(summary.firstBill ? { firstBill: month(summary.firstBill) } : {}),
    ...(summary.lastBill ? { lastBill: month(summary.lastBill) } : {}),
  };
}
