"use client";

import { useState, useSyncExternalStore } from "react";
import { shareTargets } from "@/src/client/share-targets";
import styles from "./share-links.module.css";

const never = () => () => {};
/** A phone's own share sheet, where the browser has one. False on the server and until the page is running. */
const useShareSheet = () => useSyncExternalStore(never, () => typeof navigator.share === "function", () => false);

/** The ways to pass a page on: copy its link, the phone's share sheet, or a site's own composer. Nothing is posted from here. */
export function ShareLinks({ url, text, copyLabel = "Copy link", children }: { url: string; text: string; copyLabel?: string; children?: React.ReactNode }) {
  const [status, setStatus] = useState<"idle" | "copied" | "manual">("idle");
  const sheet = useShareSheet();
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus("copied");
    } catch {
      setStatus("manual");
    }
  }
  async function openSheet() {
    // Closing the sheet rejects, and that is the person's answer, not an error.
    try { await navigator.share({ url, text }); } catch { /* closed */ }
  }
  return <div className={styles.links}>
    <button type="button" className={styles.copy} onClick={() => void copy()}>{status === "copied" ? "Copied" : copyLabel}</button>
    {children}
    {sheet && <button type="button" onClick={() => void openSheet()}>Share…</button>}
    {shareTargets(url, text).map(target => <a key={target.name} href={target.href} target="_blank" rel="noopener noreferrer" aria-label={`Share on ${target.name} (opens in a new tab)`}>{target.name}</a>)}
    <p role="status" className={styles.status}>{status === "copied" ? "Link copied. Paste it anywhere." : status === "manual" ? "Your browser blocked copying. Select the link below." : ""}</p>
    {status === "manual" && <label className={styles.manual}>Page link<input value={url} readOnly onFocus={event => event.currentTarget.select()} /></label>}
  </div>;
}
