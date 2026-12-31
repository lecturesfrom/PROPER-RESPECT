"use client";

import { useState } from "react";
import { useAction, useQuery } from "convex/react";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { dayMonthYear } from "@/src/domain/format-period";
import { startBacked, startProofLines } from "@/src/domain/start-proof";
import { errorMessage } from "@/src/domain/user-error";
import styles from "./start-proof-field.module.css";

export type StartProofState = FunctionReturnType<typeof api.inventory.startProof>;
export type StartMailbox = Readonly<{ accountId: string; generation: number; label: string }>;
/** What a search kept, how many it passed over because the owner had removed them, and whether it read all it needed. */
export type StartSearch = Readonly<{ found: number; removed: number; whole: boolean }>;
export type StartProofSource = Readonly<{
  state: StartProofState;
  /** The owner's connected mailboxes. Without one there is nothing to search, and the field says nothing about it. */
  mailboxes: readonly StartMailbox[];
  onFind: (mailbox: StartMailbox) => Promise<StartSearch>;
}>;

/** What is on file about when this tool was started, and the search the owner can run for more. Undefined while it loads. */
export function useStartProof(propId: Id<"props">): StartProofSource | undefined {
  const state = useQuery(api.inventory.startProof, { propId });
  const accounts = useQuery(api.mailboxes.listAccounts, {});
  const find = useAction(api.mailboxGoogle.findStart);
  if (!state || !accounts) return undefined;
  return {
    state,
    mailboxes: accounts.filter(account => account.provider === "GOOGLE" && account.status === "CONNECTED")
      .map(account => ({ accountId: account.accountId, generation: account.generation, label: account.accountLabel })),
    onFind: mailbox => find({ accountId: mailbox.accountId as Id<"mailboxAccounts">, expectedGeneration: mailbox.generation, propId }),
  };
}

export function searchNotice(productName: string, mailbox: string, result: StartSearch): string {
  const older = result.whole ? "" : " It couldn't check every message, so an older one may exist.";
  if (!result.found && result.removed) return `You removed the email that showed it, so it stays removed.${older}`;
  return result.found ? `Found in ${mailbox}.${older}` : `No bill or sign up email for ${productName} in ${mailbox}.${older}`;
}

/** Proof of a start date: what was found, whether the card shows it, and a search of the owner's own mailbox. */
export function StartProofField({ productName, source, startedAt, shown, onShownChange, onUseDate, disabled = false }: {
  productName: string; source: StartProofSource | undefined; startedAt: string;
  shown: boolean; onShownChange: (shown: boolean) => void; onUseDate: (date: string) => void; disabled?: boolean;
}) {
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState("");
  if (!source || (!source.state.found && !source.mailboxes.length)) return null;
  const { found } = source.state;
  const lines = found ? startProofLines(found.proof) : [];
  async function search(mailbox: StartMailbox) {
    setSearching(true);
    setNotice("");
    try { setNotice(searchNotice(productName, mailbox.label, await source!.onFind(mailbox))); }
    catch (error) { setNotice(errorMessage(error, "That mailbox couldn't be searched. Nothing changed. Try again.")); }
    finally { setSearching(false); }
  }
  return <div className={styles.proof} role="group" aria-label={`Proof of when you started ${productName}`}>
    <p className={styles.title}>{found ? "Proof of when you started" : `Prove when you started ${productName}`}</p>
    {found ? <>
      <ul className={styles.lines}>{lines.map(line => <li key={line}>{line}</li>)}</ul>
      {startedAt !== found.startedBy && <button type="button" className="secondary-action" disabled={disabled} onClick={() => { onUseDate(found.startedBy); onShownChange(true); }}>
        Use {dayMonthYear(found.startedBy)} and show the proof
      </button>}
      <label className={styles.check}>
        <Checkbox className={styles.box} checked={shown} disabled={disabled} onCheckedChange={checked => onShownChange(checked === true)}><CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator></Checkbox>
        Show it on the card
      </label>
      <p className={styles.hint}>{shown && startedAt && !startBacked(startedAt, found.proof)
        ? "Your date is earlier than the proof, so the card says that part is on your word."
        : "The card says the words above and nothing else. Your email stays private."}</p>
    </> : <p className={styles.hint}>A bill or sign up email backs your date, so people don&apos;t have to take your word for it. This checks that the sender is real and reads the subject and the date. It never opens the message.</p>}
    {source.mailboxes.map(mailbox => <button key={mailbox.accountId} type="button" className="secondary-action" disabled={disabled || searching} onClick={() => void search(mailbox)}>
      {searching ? "Looking…" : found ? `Look again in ${mailbox.label}` : `Find my first bill in ${mailbox.label}`}
    </button>)}
    <p role="status" className={styles.hint}>{notice}</p>
  </div>;
}
