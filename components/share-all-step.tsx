"use client";

import { useEffect, useEffectEvent, useReducer, useState, type ReactNode } from "react";
import { useConvex, useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { PublicProfile } from "@/src/domain/public-profile";
import { isHttpUrl } from "@/src/domain/http-url";
import { canApproveShare, initialShareState, previewSummary, publishedSummary, shareFlow, skippedByReason, skipReasonText, type ShareAllPreview, type ShareEvent, type ShareState } from "@/src/client/share-all-flow";
import { SharingPreview } from "./sharing-preview";
import { PageLive } from "./page-live";
import { SearchListingChoice } from "./search-listing-choice";
import styles from "./stack-builder.module.css";
import { errorMessage } from "@/src/domain/user-error";

type Preview = ShareAllPreview<PublicProfile>;

export function ShareAllSection({ identityClaimed, basis, profileUrl, onSetUpIdentity, onAddLines, onPublished, previewRequest }: {
  identityClaimed: boolean | null; basis: string; profileUrl: string; onSetUpIdentity: () => void;
  onAddLines?: (propIds: readonly string[]) => void; onPublished?: () => void; previewRequest?: number;
}) {
  const convex = useConvex();
  const publishSelected = useMutation(api.onboarding.publishSelected);
  const [listingReady, setListingReady] = useState(false);
  return <ShareAllStep identityClaimed={identityClaimed} basis={basis} profileUrl={profileUrl} onSetUpIdentity={onSetUpIdentity}
    onAddLines={onAddLines} previewRequest={previewRequest}
    searchListing={<SearchListingChoice onReady={setListingReady} />} searchListingReady={listingReady}
    onPreview={async () => {
      const result = await convex.query(api.onboarding.previewPublication, { selections: [], shareAllConfirmed: true });
      return { ...result, sharedCount: result.sharedCount ?? 0, remainingCount: result.remainingCount ?? 0, skipped: result.skipped ?? [], updatedCount: result.updatedCount ?? 0, detailsChanged: result.detailsChanged ?? false };
    }}
    onPublish={async preview => {
      await publishSelected({ selections: [], shareAllConfirmed: true, expectedPublicationRevision: preview.revision, expectedPreviewHash: preview.previewHash });
      onPublished?.();
    }} />;
}

function failure(reason: unknown, fallback: string): ShareEvent<PublicProfile> {
  return { type: "failed", message: errorMessage(reason, fallback) };
}

function statusText(state: ShareState<PublicProfile>) {
  if (state.step === "previewed") return `Preview ready. ${previewSummary(state.preview)}`;
  return state.step === "published" ? publishedSummary(state) : "";
}

export function ShareAllStep({ identityClaimed, basis, profileUrl, onSetUpIdentity, onPreview, onPublish, searchListing, searchListingReady, onAddLines, previewRequest }: {
  identityClaimed: boolean | null; basis: string; profileUrl: string; onSetUpIdentity: () => void; searchListing?: ReactNode; searchListingReady?: boolean;
  onPreview: () => Promise<Preview>; onPublish: (preview: Preview) => Promise<void>;
  /** Opens the one-at-a-time walk on the cards this preview kept private for want of a line. */
  onAddLines?: (propIds: readonly string[]) => void;
  /** Each new value asks for a fresh preview, as the walk's last screen does once those lines are written. */
  previewRequest?: number;
}) {
  const [state, dispatch] = useReducer(shareFlow<PublicProfile>, identityClaimed === true, initialShareState<PublicProfile>);
  useEffect(() => {
    if (identityClaimed !== null) dispatch({ type: "identity", claimed: identityClaimed });
  }, [identityClaimed]);
  const previewAgain = useEffectEvent(() => {
    // Without a handle there is nothing to preview yet; a preview or publish already running finishes first.
    if (state.step !== "needsHandle" && state.step !== "previewing" && state.step !== "publishing") void preview();
  });
  useEffect(() => {
    if (previewRequest) previewAgain();
  }, [previewRequest]);

  async function preview() {
    dispatch({ type: "preview" });
    try {
      dispatch({ type: "previewLoaded", preview: await onPreview(), basis });
    } catch (reason) {
      dispatch(failure(reason, "The preview could not be prepared. Nothing was published; you can retry."));
    }
  }

  async function publish(current: Preview) {
    dispatch({ type: "publish" });
    try {
      await onPublish(current);
      dispatch({ type: "published" });
    } catch (reason) {
      dispatch(failure(reason, "Publishing failed. Your public page is unchanged; preview again to retry."));
    }
  }

  const shown = state.step === "previewed" || state.step === "publishing" ? state : null;
  const needsLine = shown ? shown.preview.skipped.filter(card => card.reason === "NEEDS_A_LINE") : [];
  const resolvedUrl = state.step === "published" ? new URL(profileUrl, window.location.origin).href : "";
  const liveUrl = isHttpUrl(resolvedUrl) ? resolvedUrl : null;

  return <section id="share-all" className={styles.share} aria-labelledby="share-all-title" tabIndex={-1}>
    <h3 id="share-all-title" className="visually-hidden">Share your tools</h3>
    <p>See your page the way visitors will, then publish it. Nothing goes public before that.</p>
    {state.step === "needsHandle" && (identityClaimed === null
      ? <p>We couldn&apos;t check your page address. Reload before sharing.</p>
      : <>
        <p>Your page needs an address first. Your tools stay private while you pick one.</p>
        <button type="button" className="primary-action" onClick={onSetUpIdentity}>Pick your page address</button>
      </>)}
    {state.step !== "needsHandle" && <div className="action-row">
      <button type="button" className={state.step === "published" ? "secondary-action" : "primary-action"} disabled={state.step === "previewing" || state.step === "publishing"} onClick={() => void preview()}>
        {state.step === "previewing" ? "Preparing preview…" : state.step === "published" ? "Preview again" : "Preview your page"}
      </button>
    </div>}
    <p role="status" className={styles.status}>{statusText(state)}</p>
    <p role="alert" className={styles.error}>{state.step === "error" ? state.message : ""}</p>
    {state.step === "published" && liveUrl && <PageLive url={liveUrl} fresh />}
    {shown && <>
      {onAddLines && needsLine.length > 0 && <div className={styles.addLines}>
        <p>{needsLine.length === 1 ? "1 tool has" : `${needsLine.length} tools have`} no line yet, so {needsLine.length === 1 ? "it stays" : "they stay"} private. A card shows only with a line in your own words.</p>
        <button type="button" className={canApproveShare(shown.preview) ? "secondary-action" : "primary-action"} disabled={state.step === "publishing"}
          onClick={() => onAddLines(needsLine.map(card => card.propId))}>Add lines now</button>
      </div>}
      {shown.preview.skipped.length > 0 && <div className={styles.skipped}>
        <h4>Staying private</h4>
        <ul>{skippedByReason(shown.preview.skipped).map(({ reason, names }) => <li key={reason}><strong>{names.join(", ")}</strong> {names.length === 1 ? "stays" : "stay"} private: {skipReasonText(reason, names.length)}</li>)}</ul>
      </div>}
      {canApproveShare(shown.preview) && <SharingPreview key={shown.preview.previewHash} profile={shown.preview.profile} refreshAccounts={[...shown.preview.refreshAccounts ?? []]}
        current={shown.basis === basis} busy={state.step === "publishing"} searchListing={searchListing} searchListingReady={searchListingReady} onPublish={() => void publish(shown.preview)} />}
    </>}
  </section>;
}
