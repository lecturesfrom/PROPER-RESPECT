"use client";

import { useEffect, useRef, useState } from "react";
import { useReverification, useUser } from "@clerk/nextjs";
import { useMutation } from "convex/react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "@/src/domain/user-error";

const CONFIRMATION = "delete";

/** The owner's own way out. It only asks; AccountDeletion does the work once the collection behind this form is off screen. */
export function DeleteAccountForm({ problem, onConfirmed }: {
  /** Why the last try deleted nothing, when it was refused. */
  problem?: string;
  onConfirmed: () => void;
}) {
  const [mistyped, setMistyped] = useState(false);
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (problem) alert.current?.scrollIntoView({ block: "center" }); }, [problem]);
  const told = mistyped ? `Type ${CONFIRMATION} to confirm.` : problem;
  return <Collapsible className="identity-change" defaultOpen={Boolean(problem)}>
    <CollapsibleTrigger className="collection-disclosure">Delete your account</CollapsibleTrigger>
    <CollapsiblePanel>
      <p id="delete-account-guidance">This deletes your public page, your collection, your notes and evidence, your uploaded files, your connections and your sign-in. It can&apos;t be undone. Download your data first if you want to keep a copy.</p>
      <form className="form-grid" onSubmit={event => {
        event.preventDefault();
        if (String(new FormData(event.currentTarget).get("confirmation")).trim().toLowerCase() === CONFIRMATION) onConfirmed();
        else setMistyped(true);
      }}>
        <label>Type delete to confirm<input name="confirmation" required autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby="delete-account-guidance" /></label>
        <div className="action-row full"><button className="secondary-action">Delete my account</button></div>
      </form>
      {told && <p ref={alert} role="alert">{told}</p>}
    </CollapsiblePanel>
  </Collapsible>;
}

type Step = "records" | "sign-in" | "done" | "sign-in-left";
const PROGRESS: Record<Step, string> = {
  records: "Taking down your public page and deleting your records…",
  "sign-in": "Your public page is down and your records are being cleared. Deleting your sign-in…",
  done: "Your public page is down, your records are being cleared and your sign-in is deleted.",
  "sign-in-left": "Your public page is down and your records are being cleared. Your sign-in is still there.",
};

/**
 * Deletes the records, then the sign-in. It takes the collection's place on screen first, because every live query there
 * fails once its account is gone. Clerk asks for a fresh check before it deletes a sign-in, so a person who closes that
 * check is told what is left and can finish it here.
 */
export function AccountDeletion({ onRefused }: { onRefused: (problem: string) => void }) {
  const { user } = useUser();
  const deleteMyAccount = useMutation(api.accountRecovery.deleteMyAccount);
  const deleteSignIn = useReverification(async () => { await user?.delete(); });
  const [step, setStep] = useState<Step>("records");
  const started = useRef(false);
  async function finishSignIn() {
    setStep("sign-in");
    try {
      await deleteSignIn();
      setStep("done");
    } catch {
      setStep("sign-in-left");
    }
  }
  async function start() {
    try {
      await deleteMyAccount({ confirmation: CONFIRMATION });
    } catch (error) {
      onRefused(errorMessage(error, "Your account was not deleted. Nothing changed; you can try again."));
      return;
    }
    await finishSignIn();
  }
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  });
  const finished = step === "done" || step === "sign-in-left";
  return <main className="system-message">
    <h1>{step === "records" ? "Deleting your account" : "Your page is gone"}</h1>
    <p role="status">{PROGRESS[step]}</p>
    {step === "sign-in-left" && <button type="button" className="primary-action" onClick={() => void finishSignIn()}>Delete my sign-in</button>}
    {/* A plain link: this component is also bundled without the Next router (tests/e2e/components.config.ts). */}
    {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
    {finished && <a className="text-link" href="/about/privacy">How your data is handled</a>}
  </main>;
}
