import { z } from "zod";

// When someone started using a tool, from evidence they can't type in: a bill or a sign up email in their own mailbox,
// or the date GitHub gives for their account. A bill shows they paid that month and a sign up that they had an account.
// Neither says how much they used the tool, and the owner's own start date stays theirs.

const monthSchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/);
/** What a published card carries: months only. The email, its subject and its sender stay private. */
export const startProofSchema = z.object({
  signedUp: z.object({ month: monthSchema, from: z.enum(["EMAIL", "GITHUB"]) }).optional(),
  firstBill: monthSchema.optional(),
  lastBill: monthSchema.optional(),
}).refine(proof => proof.signedUp || proof.firstBill, "A proof needs a sign up or a bill.")
  .refine(proof => !proof.lastBill || (proof.firstBill !== undefined && proof.lastBill >= proof.firstBill), "The latest bill can't come before the first.");
export type StartProof = z.infer<typeof startProofSchema>;

const MONTH_YEAR = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const spoken = (value: string) => MONTH_YEAR.format(new Date(`${value}-01T00:00:00Z`));

/** The proof in plain words, the strongest first: a card's front shows the first line, its back shows them all. */
export function startProofLines(proof: StartProof): string[] {
  const { firstBill, lastBill, signedUp } = proof;
  return [
    ...(firstBill ? [lastBill && lastBill !== firstBill ? `Bills from ${spoken(firstBill)} to ${spoken(lastBill)}` : `Bill from ${spoken(firstBill)}`] : []),
    ...(signedUp ? [`${signedUp.from === "GITHUB" ? "GitHub account" : "Sign up email"} from ${spoken(signedUp.month)}`] : []),
  ];
}

const YEAR_LENGTH = 4;
/** A card says the year someone started, so the proof backs it when it reaches that year. An earlier one is their word. */
export function startBacked(startedAt: string | undefined, proof: StartProof | undefined): boolean {
  const reaches = [proof?.firstBill, proof?.signedUp?.month].filter(value => value !== undefined).sort()[0];
  return startedAt !== undefined && reaches !== undefined && startedAt.slice(0, YEAR_LENGTH) >= reaches.slice(0, YEAR_LENGTH);
}

export const startProofRule = "A start date is the owner's word. A card can also carry proof of it: a bill or a sign up email found in the owner's own mailbox, or the date GitHub gives for their account. "
  + "A bill shows that they paid in that month and a sign up that they had an account. Neither shows how much they used the tool. A card without this proof says so on its back.";
