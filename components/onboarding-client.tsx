"use client";

import { ProfileLinksFields } from "./profile-links-fields";
import { cardStatusLabel, statusFallbackLabel } from "@/src/domain/relationship-level";
import { convexAuthToken } from "@/src/domain/convex-auth-token";
import { classifyEvidenceUpload, EVIDENCE_UPLOAD_ACCEPT } from "@/src/domain/evidence-upload";
import {
  Show,
  UserButton,
  useUser,
  useAuth,
  useClerk,
} from "@clerk/nextjs";
import { useAction, useConvex, useConvexAuth, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionArgs } from "convex/server";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import type { PublicProfile } from "@/src/domain/public-profile";
import { defaultReview, explicitPublicationCards, githubRefreshConnector, isCurrentReview, reviewActivity, reviewUsageLink, setReviewCostVisibility, type ReviewEdit } from "@/src/domain/review";
import { buildExport, collectPages, downloadJson, exportFilename } from "@/src/client/export-data";
import { USAGE_LINK_LABELS, usageLinkLabelText } from "@/src/domain/usage-links";
import { isRelationshipConfirmed } from "@/src/domain/inventory";
import { privateCardPrimaryLink, offeredPrivatePublicationLink } from "@/src/domain/product-destination";
import { listedCredit } from "@/src/domain/props-credit";
import { costSchema, type CostVisibility } from "@/src/domain/cost";
import { ProductKnowledgePanel } from "./product-knowledge-panel";
import { PrivateEvidencePanel } from "./private-evidence-panel";
import { AccountEvidence } from "./account-evidence";
import { ProductCard } from "./product-card";
import { ProductBrandControls } from "./product-brand-controls";
import { CollectionIntake, OwnerCollection } from "./owner-collection";
import { Fold } from "./fold";
import { SetupSteps } from "./setup-steps";
import { PageLive } from "./page-live";
import { openRelationship, relationshipFromHash, subscribeRelationship } from "@/src/client/relationship-location";
import { MailboxManagement } from "./mailbox-management";
import { prepareCollectionBrands, type BrandPreparationItem } from "@/src/client/product-brand-preparation";
import { SharingPreview } from "./sharing-preview";
import { SearchListingChoice } from "./search-listing-choice";
import { chosenDisplayName } from "@/src/domain/display-name";
import { previewedUser } from "@/src/domain/search-listing";
import { StackPicker } from "./stack-builder";
import { ShareAllSection } from "./share-all-step";
import { useWholeCollection, Walkthrough, type LinesRequest } from "./walkthrough";
import { StartDateInput } from "./start-date-input";
import { MeasurementSharingChoices } from "./measurement-review";
import { FirstResultPanel, useFirstResultSource } from "./first-result";
import { SignedOutCollection } from "./signed-out-collection";
import { selectFirstResultSource } from "@/src/client/first-result-intent";
import { walkthroughLine } from "@/src/client/walkthrough";
import { errorMessage } from "@/src/domain/user-error";
import { AccountDeletion, DeleteAccountForm } from "./account-deletion";

type ManualProductInput = { name: string; website?: string; description?: string; status?: "ACTIVE" | "TESTING" | "ARCHIVED"; operationId: string };

function CollectionBrandPreparation({ propIds }: { propIds: Id<"props">[] }) {
  const convex = useConvex();
  const [attempt, setAttempt] = useState(0);
  const attemptedRetry = useRef(0);
  const [progress, setProgress] = useState<{ items: BrandPreparationItem[]; done: boolean }>({ items: [], done: false });
  const selection = JSON.stringify([...new Set(propIds)].sort());
  useEffect(() => {
    const controller = new AbortController();
    const retryFailed = attempt > attemptedRetry.current;
    attemptedRetry.current = attempt;
    void prepareCollectionBrands({
      propIds: JSON.parse(selection), signal: controller.signal,
      prepare: ids => convex.mutation(api.productBrands.prepareForProps, { propIds: ids as Id<"props">[], retryFailed }),
      read: ids => convex.query(api.productBrands.getPreparationForProps, { propIds: ids as Id<"props">[] }),
      report: (items, done) => setProgress({ items, done }),
    });
    return () => controller.abort();
  }, [convex, selection, attempt]);
  const waiting = progress.items.filter(item => ["PENDING", "RUNNING", "NOT_REQUESTED"].includes(item.status)).length;
  const failed = progress.items.filter(item => item.status === "FAILED").length;
  // A card shows the tool's initial until its logo arrives, so this speaks only while there is something to wait for or retry.
  if (!propIds.length || waiting + failed === 0) return null;
  return <div className="product-brand-controls" aria-label="Logos and colors">
    <p role="status">{progress.done ? `${waiting + failed} of your tools ${waiting + failed === 1 ? "has" : "have"} no logo yet, so ${waiting + failed === 1 ? "its card shows" : "their cards show"} a letter.` : "Getting your tools' logos and colors…"}</p>
    {progress.done && <button type="button" className="text-link" onClick={() => setAttempt(value => value + 1)}>Look for the logos again</button>}
  </div>;
}

export function AddProductForm({ onAdd, onAdded }: { onAdd: (input: ManualProductInput) => Promise<unknown>; onAdded?: (propId: string, status?: ManualProductInput["status"]) => void }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "saved" | "error"; text: string } | null>(null);
  const retry = useRef<{ body: string; id: string } | null>(null);
  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const choice = String(data.get("relationship") ?? "");
    if (!["ACTIVE", "TESTING", "ARCHIVED", "LATER"].includes(choice)) return;
    const values = {
      name: String(data.get("name") ?? "").trim(),
      website: String(data.get("website") ?? "").trim() || undefined,
      description: String(data.get("description") ?? "").trim() || undefined,
      ...(choice === "LATER" ? {} : { status: choice as ManualProductInput["status"] }),
    };
    const body = JSON.stringify(values);
    if (retry.current?.body !== body) retry.current = { body, id: crypto.randomUUID() };
    setBusy(true);
    setNotice(null);
    try {
      const propId = await onAdd({ ...values, operationId: retry.current.id });
      if (typeof propId === "string") onAdded?.(propId, values.status);
      setNotice({ kind: "saved", text: choice === "LATER"
        ? "Saved privately. Review the card when you're ready to choose how you use this tool. Existing products keep their saved choices and notes."
        : "Saved privately. New tools keep your chosen relationship. Existing products keep their saved choices and notes. Your public page has not changed." });
      retry.current = null;
      form.reset();
    } catch (error) {
      setNotice({ kind: "error", text: errorMessage(error, "The product was not added. Your collection is unchanged; you can retry.") });
    } finally { setBusy(false); }
  }
  return <Fold title="Add one tool with a note" anchor="add-product"><div id="add-product" className="collection-add">
    <p>Name a tool, choose how you use it and keep a private note about it. You can also decide later.</p>
    <form onSubmit={event => { event.preventDefault(); void submit(event.currentTarget); }} className="form-grid">
      <label>Product name<input name="name" maxLength={120} required autoComplete="off" disabled={busy} /></label>
      <label>How do you use it?<select name="relationship" aria-label="How do you use it?" defaultValue="" required disabled={busy}>
        <option value="" disabled>Choose a relationship</option>
        {(["ACTIVE", "TESTING", "ARCHIVED"] as const).map(status => <option key={status} value={status}>{statusFallbackLabel(status)}</option>)}
        <option value="LATER">Decide later</option>
      </select></label>
      <details className="full"><summary>Website or a note (optional)</summary><div className="form-grid">
        <label>Website (optional)<input name="website" inputMode="url" placeholder="product.com" autoComplete="url" disabled={busy} /></label>
        <label className="full">What you want to remember (optional)<textarea name="description" rows={2} maxLength={4000} disabled={busy} /></label>
      </div></details>
      <div className="action-row full"><button className="secondary-action" disabled={busy}>{busy ? "Adding…" : "Save tool privately"}</button></div>
    </form>
    <p role="status">{notice?.text}</p>
    {notice?.kind === "saved" && <a href="#private-collection-title">See your tools</a>}
  </div></Fold>;
}

function Builder({ publicOrigin, deletionProblem, onDeleteAccount, voice = false }: { publicOrigin?: string; deletionProblem?: string; onDeleteAccount: () => void; voice?: boolean }) {
  const source = useFirstResultSource();
  const convex = useConvex();
  const { user: clerkUser } = useUser();
  const { getToken, sessionClaims } = useAuth();
  const { openUserProfile } = useClerk();
  const ensureAccount = useMutation(api.onboarding.ensureAccount);
  const claimHandle = useMutation(api.onboarding.claimHandle);
  const beginUpload = useMutation(api.onboarding.beginUpload);
  const retainUpload = useMutation(api.onboarding.retainUpload);
  const addManualProduct = useMutation(api.onboarding.addManualProduct);
  const publishSelected = useMutation(api.onboarding.publishSelected);
  const revokeConnector = useMutation(api.connectors.revokeConnector);
  const connectDevin = useAction(api.connectors.connectDevin);
  const shell = useQuery(api.onboarding.getState, { includeCards: false, includeClaims: false, includeLegacyCollections: false, includeAccountEvidence: false });
  const sharing = usePaginatedQuery(api.onboarding.sharingCards, {}, { initialNumItems: 25 });
  const state = useMemo(() => shell && sharing.status !== "LoadingFirstPage" ? { ...shell, cards: sharing.results } : undefined, [shell, sharing.results, sharing.status]);
  const whole = useWholeCollection();
  const uploadAttempt = useRef<{ file: File; vendor: string; uploadUrl: string } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [listingReady, setListingReady] = useState(false);
  // The share preview hands the cards it kept private for want of a line to the walk, and the walk's last screen asks
  // the share preview to run again, so a person who saved tools without lines isn't left at "Nothing new can be shared".
  const [linesRequest, setLinesRequest] = useState<LinesRequest | null>(null);
  const [sharePreviewRequest, setSharePreviewRequest] = useState(0);
  const [identityOpen, setIdentityOpen] = useState(false);
  const [identityMoreOpen, setIdentityMoreOpen] = useState(false);
  const [measurementSelections, setMeasurementSelections] = useState<Record<string, Id<"rawEvidence">[]>>({});
  const [measurementReviewBasis, setMeasurementReviewBasis] = useState<Record<string, string>>({});
  const [reviewEdits, setReviewEdits] = useState<
    Record<string, ReviewEdit>
  >({});
  const [preview, setPreview] = useState<{
    profile: PublicProfile; revision: number; previewHash: string; selections: FunctionArgs<typeof api.onboarding.publishSelected>["selections"]; basis: string;
    removeAllCards?: boolean; refreshAccounts?: { accountLabel: string }[];
  } | null>(null);
  const previewBasis = useMemo(() => JSON.stringify({ edits: reviewEdits, measurementSelections, measurementReviewBasis, cards: state?.cards, user: previewedUser(state?.user), connectors: state?.connectors }), [reviewEdits, measurementSelections, measurementReviewBasis, state?.cards, state?.user, state?.connectors]);

  const [setupAttempt, setSetupAttempt] = useState(0);
  const [setupFailed, setSetupFailed] = useState(false);
  const [setupPending, setSetupPending] = useState(true);
  const clerkId = clerkUser?.id;
  const clerkName = clerkUser?.fullName;
  const clerkAvatar = clerkUser?.imageUrl;

  useEffect(() => {
    if (!clerkId) return;
    let active = true;
    void ensureAccount({
      displayName: clerkName ?? undefined,
      avatarUrl: clerkAvatar,
    }).then(() => {
      if (active) setSetupFailed(false);
    }).catch(() => {
      if (active) setSetupFailed(true);
    }).finally(() => {
      if (active) setSetupPending(false);
    });
    return () => { active = false; };
  }, [clerkId, clerkName, clerkAvatar, ensureAccount, setupAttempt]);

  async function run(label: string, operation: () => Promise<unknown>) {
    setBusy(true);
    setMessage("");
    try {
      await operation();
      setMessage(label);
    } catch (error) {
      setMessage(errorMessage(error, "Something went wrong."));
    } finally {
      setBusy(false);
    }
  }

  async function submitProfile(form: FormData) {
    if (!state || handleState === "unknown") return;
    await run("Saved. Visitors see it after your next preview and publish.", async () => {
      const urls = form.getAll("profileLinkUrl").map(String);
      const preferred = String(form.get("preferredProfileLink") ?? "");
      await claimHandle({
        handle: handleState === "published" ? state.user.handle : String(form.get("handle")),
        displayName: String(form.get("displayName")),
        bio: String(form.get("bio")),
        profileLinks: form.getAll("profileLinkLabel").map((label, index) => ({ label: String(label), url: urls[index] })),
        preferredLinkUrl: preferred === "" ? null : urls[Number(preferred)],
      });
    });
  }

  async function uploadEvidence(form: FormData) {
    const file = form.get("evidence");
    if (!(file instanceof File) || file.size === 0) {
      setMessage("Choose an export or screenshot first.");
      return;
    }
    await run("Original file retained privately. Review the product in your collection; add selected observations only if the original supports them.", async () => {
      const { sourceType } = classifyEvidenceUpload({ filename: file.name, mimeType: file.type, byteSize: file.size });
      const vendor = String(form.get("vendor"));
      const token = await convexAuthToken({ sessionClaims, getToken });
      if (!token) throw new Error("Sign in again before uploading evidence.");
      if (uploadAttempt.current?.file !== file || uploadAttempt.current.vendor !== vendor) {
        const { uploadUrl } = await beginUpload({ filename: file.name, mimeType: file.type || "application/octet-stream", byteSize: file.size, vendor });
        uploadAttempt.current = { file, vendor, uploadUrl };
      }
      const response = await fetch(uploadAttempt.current.uploadUrl, {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": file.type || "application/octet-stream", Authorization: `Bearer ${token}` },
        body: file,
      });
      if (!response.ok) {
        if (response.status === 404 || response.status === 409) uploadAttempt.current = null;
        throw new Error("Evidence upload failed. Retry the file; expired uploads start again.");
      }
      const { storageId } = (await response.json()) as {
        storageId: Id<"_storage">;
      };
      await retainUpload({
        storageId,
        filename: file.name,
        mimeType: file.type || "application/octet-stream",
        byteSize: file.size,
        sourceType,
        vendor,
      });
      uploadAttempt.current = null;
    });
  }

  async function connectGithub() {
    if (!clerkUser?.externalAccounts.some(account => account.provider === "github")) {
      setMessage("Add GitHub under Connected accounts, then return here and connect it to import activity.");
      openUserProfile();
      return;
    }
    await run("GitHub evidence retained privately. Review any new discovery or supporting update in your collection.", async () => {
      const token = await getToken();
      if (!token) throw new Error("Sign in again before connecting GitHub.");
      const response = await fetch("/api/connect/github", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const result: unknown = await response.json();
      const payload = result && typeof result === "object" ? result : {};
      if (!response.ok) {
        throw new Error("error" in payload && typeof payload.error === "string" ? payload.error : "GitHub connection failed.");
      }
      selectFirstResultSource(null);
      if ("propId" in payload && typeof payload.propId === "string") {
        openRelationship(payload.propId);
      } else {
        window.location.hash = "#private-collection-title";
      }
    });
  }

  async function submitDevin(form: FormData) {
    await run("Devin activity imported as an organization-scoped draft.", async () => {
      await connectDevin({
        organizationId: String(form.get("organizationId")),
        token: String(form.get("devinToken")),
      });
    });
  }

  function updateReview(
    propId: string,
    fallback: ReviewEdit,
    patch: Partial<ReviewEdit>,
  ) {
    setReviewEdits((current) => ({
      ...current,
      [propId]: { ...(current[propId]?.basis === fallback.basis ? current[propId] : fallback), ...patch },
    }));
  }

  function publicationSelections() {
    if (!state) return [];
    return explicitPublicationCards(
        state.cards.flatMap(card => card.product ? [{ ...card, product: card.product }] : []),
        reviewEdits, Boolean(state.privateInventoryAvailable),
      ).map(({ card, edit }) => {
        // Refresh is sent only while the card can still offer it (R09).
        const refreshConnector = edit.autoRefresh ? githubRefreshConnector(card, state.connectors, edit) : undefined;
        return {
          propId: card.prop._id,
          measurementEvidenceIds: edit.publish ? measurementSelections[card.prop._id] ?? [] : [],
          ...(state.privateInventoryAvailable ? { expectedRelationshipVersion: card.prop.relationshipVersion ?? 0 } : {}),
          publish: edit.publish,
          status: edit.status,
          level: edit.level,
          headline: edit.headline,
          note: edit.note,
          startedAt: edit.startedAt || undefined,
          startedAtSource: edit.startedAt
            ? ("USER_CONFIRMED" as const)
            : undefined,
          primaryLink: edit.linkUrl.trim() ? {
            type: edit.linkType,
            url: edit.linkUrl,
            label: edit.linkLabel,
          } : undefined,
          cost: edit.costAmount.trim() === "" ? undefined : costSchema.parse({
            amount: Number(edit.costAmount),
            currency: edit.costCurrency,
            cadence: edit.costCadence,
            basis: edit.costBasis,
            asOf: edit.costAsOf,
            period: edit.costPeriodStart || edit.costPeriodEnd
              ? { start: edit.costPeriodStart, end: edit.costPeriodEnd }
              : undefined,
          }),
          costVisibility: edit.costVisibility,
          activity:
            edit.publish && edit.approveActivity
              ? reviewActivity(card, { autoRefresh: Boolean(refreshConnector) })
              : undefined,
          usageLinkUrl: edit.publish && edit.includeUsageLink && reviewUsageLink(card) ? card.prop.supportingUrl : undefined,
          usageLinkLabel: edit.publish && edit.includeUsageLink && reviewUsageLink(card) ? edit.usageLinkLabel : undefined,
          autoRefresh: Boolean(refreshConnector),
          ...(refreshConnector ? { connectorId: refreshConnector._id, metricKey: "github.contributions" } : {}),
        };
      });
  }

  async function previewSharing() {
    if (!state) return;
    await run("Sharing preview is ready. Review it before deciding to publish.", async () => {
      const selections = publicationSelections();
      const result = await convex.query(api.onboarding.previewPublication, { selections });
      setPreview({ ...result, selections, basis: previewBasis });
    });
  }

  // Unpublish all (R15): the server removes every card, including older ones it
  // can't match to a relationship, after the same preview and approval.
  async function previewUnpublishAll() {
    if (!state) return;
    await run("Preview ready: no product cards would stay public. Your handle, name, bio and profile links stay public. Approve it to publish.", async () => {
      const result = await convex.query(api.onboarding.previewPublication, { selections: [], removeAllCards: true });
      setPreview({ ...result, selections: [], basis: previewBasis, removeAllCards: true });
    });
  }

  // Download my data (R15): every page of the owner-only export queries.
  async function downloadMyData() {
    await run("Your data was downloaded. Original files, retained original text and credentials are not included.", async () => {
      const exportedAt = new Date().toISOString();
      const [profile, relationships, evidence] = await Promise.all([
        convex.query(api.inventory.exportProfile, {}),
        collectPages(cursor => convex.query(api.inventory.exportRelationships, { paginationOpts: { numItems: 10, cursor } })),
        collectPages(cursor => convex.query(api.inventory.exportEvidence, { paginationOpts: { numItems: 10, cursor } })),
      ]);
      downloadJson(exportFilename(profile.handle, exportedAt), buildExport({ profile, relationships, evidence, exportedAt }));
    });
  }

  async function publish() {
    if (!preview || preview.basis !== previewBasis) {
      setMessage("Preview your current saved collection and sharing choices before publishing.");
      return;
    }
    await run("Your approved preview is now shared. Other private information remains private.", async () => {
      await publishSelected({ selections: preview.selections, expectedPublicationRevision: preview.revision, expectedPreviewHash: preview.previewHash,
        ...(preview.removeAllCards ? { removeAllCards: true } : {}) });
      setPreview(null);
      setReviewEdits({});
      setMeasurementSelections({});
    });
  }

  function setSelectedCostVisibility(visibility: CostVisibility) {
    if (!state) return;
    setReviewEdits(current => setReviewCostVisibility(
      state.cards.flatMap(card => card.product ? [{ ...card, product: card.product }] : []),
      current, visibility,
    ));
  }

  function connectorStatus(provider: "GITHUB" | "DEVIN") {
    return state?.connectors.filter(connector => connector.provider === provider).map(connector => <div className="connector-state" key={connector._id}>
      <p><strong>{connector.accountLabel}</strong> · {connector.status === "REVOKED" ? "Disconnected" : connector.status === "ERROR" ? "Needs attention" : "Connected"}</p>
      <p>{connector.lastSyncedAt ? `Last successful capture: ${new Date(connector.lastSyncedAt).toLocaleString()}.` : "No successful capture is recorded."} Earlier evidence and relationships remain retained.</p>
      {connector.lastError && <p role="status">The last refresh failed. Reconnect or retry; the previous capture is still available.</p>}
      {connector.status !== "REVOKED" && <button type="button" className="secondary-action" disabled={busy} onClick={() => void run("Disconnected. Retained evidence, private relationships, and previously approved public cards are unchanged.", () => revokeConnector({ connectorId: connector._id }))}>Disconnect {provider === "GITHUB" ? "GitHub" : "Devin"}</button>}
    </div>);
  }

  // With one tool open the page is about that tool: the steps, the list and the sharing are a link back, not a scroll past.
  const openTool = useSyncExternalStore(subscribeRelationship, relationshipFromHash, () => "") !== "";
  const toolWasOpen = useRef(false);
  useEffect(() => {
    const id = window.location.hash.slice(1);
    // A link out of the tool names a part that was hidden when the browser looked for it, so it is brought into view here.
    if (toolWasOpen.current && !openTool && id) document.getElementById(id)?.scrollIntoView({ block: "start" });
    toolWasOpen.current = openTool;
  }, [openTool]);

  if (!state) return <main className="onboarding-shell">
    {setupFailed ? <>
      <p role="alert">We could not prepare your private collection. Retry account setup to continue. Nothing has been published.</p>
      <button type="button" className="primary-action" disabled={setupPending} onClick={() => {
        setSetupPending(true);
        setSetupAttempt(attempt => attempt + 1);
      }}>Retry account setup</button>
      {setupPending && <p role="status">Preparing your private collection…</p>}
    </> : <p role="status">Loading your profile…</p>}
  </main>;

  const publicIdentityClaimed = typeof state.hasClaimedPublicIdentity === "boolean"
    ? state.hasClaimedPublicIdentity : null;
  const handleState = state.hasPublicationAtCurrentHandle === true ? "published"
    : state.hasPublicationAtCurrentHandle === false && publicIdentityClaimed !== null ? "draft" : "unknown";
  const publicProfilePath = `/${encodeURIComponent(state.user.handle)}`;
  const publicProfileUrl = publicOrigin ? new URL(publicProfilePath, publicOrigin).href : publicProfilePath;
  const heldSlugs = whole.cards.flatMap(card => card.product && isRelationshipConfirmed(card.prop) ? [card.product.slug] : []);
  const shareAllBasis = JSON.stringify({ cards: state.cards, user: previewedUser(state.user) });
  const hasAddress = handleState === "published" || publicIdentityClaimed === true;
  const firstResult = Boolean(state.privateInventoryAvailable && (source || state.cards.length === 0));
  const saved = whole.cards.filter(card => card.product && isRelationshipConfirmed(card.prop));
  const progress = {
    tools: saved.length, withoutLine: saved.filter(card => walkthroughLine(card) === "").length, counted: whole.collection === "read",
    hasAddress, published: handleState === "published", offPage: saved.filter(card => card.isPublishedAtCurrentHandle !== true).length,
  };
  const identityExtras = <>
    <label className="full">Short footer bio (optional)<textarea name="bio" defaultValue={state.user.bio} rows={2} /></label>
    <ProfileLinksFields links={state.user.profileLinks} preferredLinkUrl={state.user.preferredLinkUrl} />
  </>;
  // One form keeps every claimHandle field, and its folded panels stay mounted, so saving a handle never blanks the bio or
  // links below it. The browser can't point at a field it can't show, so a refused field opens the panel it sits in first.
  const identityForm = <form onSubmit={event => { event.preventDefault(); void submitProfile(new FormData(event.currentTarget)); }}
    onInvalidCapture={() => flushSync(() => setIdentityMoreOpen(true))} className="form-grid">
    <label>Handle<input key={`${handleState}:${state.user.handle}`} name="handle" defaultValue={handleState === "draft" && publicIdentityClaimed === false ? "" : state.user.handle} readOnly={handleState !== "draft"} aria-describedby="identity-handle-guidance" placeholder="your-handle" required /></label>
    <label>Display name<input name="displayName" defaultValue={chosenDisplayName(state.user.displayName ?? "") || clerkUser?.fullName || ""} required pattern={"[\\s\\S]*\\S[\\s\\S]*"} title="Enter a display name with at least one non-space character." placeholder="The name people see on your page" /></label>
    {hasAddress ? identityExtras : <Collapsible className="full identity-more" open={identityMoreOpen} onOpenChange={setIdentityMoreOpen}>
      <CollapsibleTrigger className="collection-disclosure">Add a bio and links (optional)</CollapsibleTrigger>
      <CollapsiblePanel className="form-grid" keepMounted>{identityExtras}</CollapsiblePanel>
    </Collapsible>}
    <div className="action-row full"><button className="secondary-action" disabled={busy || handleState === "unknown"}>Save your page details</button></div>
  </form>;
  const focusHandle = () => {
    flushSync(() => setIdentityOpen(true));
    document.querySelector<HTMLInputElement>("#collection-profile input[name='handle']")?.focus();
  };

  return (
    <main className="onboarding-shell" data-one-tool={openTool && state.privateInventoryAvailable ? "" : undefined}>
      <div className="onboarding-intro">
        <div>
          <p className="onboarding-kicker">PROPER RESPECT / YOUR COLLECTION</p>
          <h1>Your collection</h1>
        </div>
        <div>
          <UserButton appearance={{ elements: { avatarBox: { width: "3rem", height: "3rem" } } }} />
        </div>
        {handleState !== "published" && <p>Four steps to your own page. Everything stays private until the last one.</p>}
      </div>

      {handleState === "published" && publicOrigin && <PageLive url={publicProfileUrl} compact />}
      <SetupSteps progress={progress} />
      {message && <div className="collection-message"><p className="message" role="status">{message}</p><button type="button" className="secondary-action" onClick={() => setMessage("")}>Close</button></div>}
      <StackPicker mode={{ kind: "signed-in", held: heldSlugs, needsAddress: handleState !== "published" && publicIdentityClaimed === false }} />
      {state.privateInventoryAvailable && <Walkthrough {...whole} voice={voice} linesRequest={linesRequest} onPreview={() => setSharePreviewRequest(count => count + 1)} />}
      {state.privateInventoryAvailable ? <OwnerCollection brandEnrichmentAvailable={Boolean(state.brandEnrichmentAvailable)} /> : <p role="status">Your collection is temporarily unavailable. Existing evidence remains unchanged.</p>}
      {state.brandEnrichmentAvailable && <CollectionBrandPreparation key={state.user._id} propIds={[...new Map(state.cards.filter(card => card.product).map(card => [card.prop.productId, card.prop._id])).values()]} />}
      <AddProductForm onAdd={addManualProduct} onAdded={(propId, status) => { if (status === undefined) openRelationship(propId); }} />

      <section className="onboarding-panel collection-identity" id="collection-profile" aria-labelledby="collection-profile-title">
        <p className="onboarding-kicker">BEFORE YOU SHARE / YOUR ADDRESS</p>
        <h2 id="collection-profile-title">{hasAddress ? "Your page address" : "Pick your page address"}</h2>
        {!hasAddress && <p>Your handle is the last part of the link you share{publicOrigin ? <>: <strong>{new URL(publicOrigin).host}/your-handle</strong></> : null}. Everything stays private while you choose it.</p>}
        {handleState === "published" && <p className="identity-address">Your page: <a href={publicProfileUrl} target="_blank" rel="noreferrer">{publicProfileUrl}</a></p>}
        {hasAddress && handleState !== "published" && <p className="identity-address">Your page address: <strong>{publicProfileUrl}</strong>{handleState === "draft" ? ". Nothing is public there until you share." : ""}</p>}
        <p id="identity-handle-guidance">{handleState === "published"
          ? "The address of a published page stays put, so links to it keep working. You can change your name, bio and links here."
          : handleState === "unknown" ? "We couldn't check your page address. Reload before saving."
            : publicIdentityClaimed ? "Your page is not published yet. You can change this handle until you share."
              : "Pick one you are happy for people to see."}</p>
        {hasAddress ? <Collapsible className="identity-change" open={identityOpen} onOpenChange={setIdentityOpen}>
          <CollapsibleTrigger className="collection-disclosure">{handleState === "published" ? "Change your name, bio or links" : "Change your handle or name"}</CollapsibleTrigger>
          <CollapsiblePanel keepMounted>{identityForm}</CollapsiblePanel>
        </Collapsible> : identityForm}
      </section>

      <section className="onboarding-panel" id="collection-sharing" aria-labelledby="collection-sharing-title">
        <p className="onboarding-kicker">SHARING / YOUR CHOICE</p>
        <h2 id="collection-sharing-title">Share your page</h2>
        <ShareAllSection identityClaimed={publicIdentityClaimed} basis={shareAllBasis} profileUrl={publicProfileUrl} onSetUpIdentity={focusHandle}
          onAddLines={state.privateInventoryAvailable ? propIds => setLinesRequest({ propIds }) : undefined} previewRequest={sharePreviewRequest}
          // What the page said before publishing ("Visitors see it after your next publish") is out of date now.
          onPublished={() => setMessage("")} />
        <Fold title="Choose card by card: links, costs and usage" hint="For referral links, prices, dates and usage numbers, or to change a card that is already public.">
        <fieldset>
          <legend>Prices</legend>
          <p>Prices stay private unless you show them. This applies to the cards you tick below.</p>
          <div className="action-row">
            <button type="button" className="secondary-action" disabled={busy} onClick={() => setSelectedCostVisibility("PUBLIC")}>Show costs on selected cards</button>
            <button type="button" className="secondary-action" disabled={busy} onClick={() => setSelectedCostVisibility("PRIVATE")}>Keep selected costs private</button>
          </div>
        </fieldset>
        <div className="review-grid">
          {state?.cards.map((card, index) => {
            if (!card.product) return null;
            const savedCard = { ...card, product: card.product };
            const priorEdit = reviewEdits[card.prop._id];
            const edit = priorEdit && isCurrentReview(savedCard, priorEdit) ? priorEdit : defaultReview(savedCard);
            const confirmed = isRelationshipConfirmed(card.prop);
            return <AccountEvidence key={card.prop._id} propId={card.prop._id} productSlug={savedCard.product.slug}>{(evidence, progress) => {
              const destinationInput = {
                product: savedCard.product,
                links: card.links,
                associatedEvidence: evidence,
              };
              const privateDestination = privateCardPrimaryLink(destinationInput);
              const publicationOffer = offeredPrivatePublicationLink(destinationInput);
              return (
                <fieldset className="review-card" key={card.prop._id} disabled={busy} aria-label={`${savedCard.product.name} review`}>
                  <h3>{savedCard.product.name}</h3>
                  {progress}
                  <details>
                    <summary>See its card</summary>
                    <ProductCard audience="owner" index={index} relationshipConfirmed={confirmed} goTo={card.prop.goTo} card={{
                      product: savedCard.product,
                      status: card.prop.status,
                      level: card.prop.level,
                      headline: card.prop.headline,
                      uses: card.prop.uses,
                      credit: listedCredit(card.prop.credit),
                      note: card.prop.note,
                      startedAt: card.prop.startedAt,
                      startProof: card.startProof,
                      activity: card.prop.activity,
                      cost: card.prop.cost,
                      primaryLink: privateDestination,
                    }} />
                  </details>
                  <MeasurementSharingChoices propId={card.prop._id} selected={measurementSelections[card.prop._id] ?? []} disabled={busy || !edit.publish}
                    onChange={ids => setMeasurementSelections(current => ({ ...current, [card.prop._id]: ids }))}
                    onReviewBasisChange={basis => setMeasurementReviewBasis(current => (current[card.prop._id] ?? "[]") === basis ? current : { ...current, [card.prop._id]: basis })} />
                  <details><summary>Where its details come from</summary>
                    {state.brandEnrichmentAvailable && <ProductBrandControls propId={card.prop._id} />}
                    <ProductKnowledgePanel propId={card.prop._id} />
                    <PrivateEvidencePanel propId={card.prop._id} productName={savedCard.product.name} productSlug={savedCard.product.slug} disabled={busy}
                      onUseStartDate={state.privateInventoryAvailable ? undefined : date => updateReview(card.prop._id, edit, { startedAt: date })} />
                  </details>
                  {state.privateInventoryAvailable && <p>{confirmed
                    ? "To change what it says, open the tool in your collection above. Then update it here."
                    : "Open it in your collection above and say how you use it. Then it can go on your page."}</p>}
                  <label className="review-toggle">
                    <input
                      type="checkbox"
                      checked={edit.publish}
                      disabled={state.privateInventoryAvailable && !confirmed}
                      onChange={(event) =>
                        updateReview(card.prop._id, edit, {
                          publish: event.target.checked,
                        })
                      }
                    />
                      Show it on my page
                  </label>
                  {card.isPublishedAtCurrentHandle === true && <>
                    <p>Already on your page at /{state.user.handle}. Visitors keep seeing what you last shared until you update it.</p>
                    <button type="button" className="secondary-action" onClick={() => updateReview(card.prop._id, edit, { publish: true })}>Update it on my page</button>
                  </>}
                  <details><summary>Choose what shows</summary>
                  <label className="review-field">
                    Relationship
                    <select
                      value={edit.status}
                      disabled={state.privateInventoryAvailable}
                      onChange={(event) =>
                        updateReview(card.prop._id, edit, {
                          status: event.target.value as ReviewEdit["status"],
                        })
                      }
                    >
                      {(["ACTIVE", "TESTING", "ARCHIVED"] as const).map(status => <option key={status} value={status}>
                        {status === edit.status ? cardStatusLabel(edit) : statusFallbackLabel(status)}
                      </option>)}
                    </select>
                  </label>
                  <label className="review-field">
                    When you started using it (optional)
                    <StartDateInput
                      value={edit.startedAt}
                      readOnly={state.privateInventoryAvailable}
                      onChange={(startedAt) =>
                        updateReview(card.prop._id, edit, { startedAt })
                      }
                    />
                  </label>
                  <label className="review-field">
                    Headline
                    <input
                      value={edit.headline}
                      readOnly={state.privateInventoryAvailable}
                      onChange={(event) =>
                        updateReview(card.prop._id, edit, {
                          headline: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label className="review-field">
                    Public note
                    <textarea
                      value={edit.note}
                      readOnly={state.privateInventoryAvailable}
                      rows={3}
                      onChange={(event) =>
                        updateReview(card.prop._id, edit, {
                          note: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label className="review-field">
                    Primary link
                    <input
                      type="url"
                      value={edit.linkUrl}
                      onChange={(event) =>
                        updateReview(card.prop._id, edit, {
                          linkUrl: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label className="review-field">
                    Link purpose
                    <select value={edit.linkType} onChange={event => updateReview(card.prop._id, edit, { linkType: event.target.value as ReviewEdit["linkType"] })}>
                      <option value="CANONICAL">Product or account page</option>
                      {edit.linkType === "AFFILIATE" && <option value="AFFILIATE">My affiliate link</option>}
                      <option value="REFERRAL">My referral link</option>
                      <option value="INVITE">My invite link</option>
                    </select>
                  </label>
                  <p>Use your own referral or invite URL. It appears publicly only after you approve the sharing preview.</p>
                  {edit.linkType !== "AFFILIATE" && <Collapsible>
                    <CollapsibleTrigger className="collection-disclosure">More options</CollapsibleTrigger>
                    <CollapsiblePanel hiddenUntilFound>
                      <p>If this link pays you a commission, mark it. The card then shows the label Affiliate link.</p>
                      <button type="button" className="secondary-action" onClick={() => updateReview(card.prop._id, edit, { linkType: "AFFILIATE" })}>Mark this as my affiliate link</button>
                    </CollapsiblePanel>
                  </Collapsible>}
                  {publicationOffer && publicationOffer.url !== edit.linkUrl && <>
                    <p>Your private card opens {publicationOffer.url}. Visitors will use the primary link above until you choose otherwise and approve a preview.</p>
                    <button type="button" className="secondary-action" onClick={() => updateReview(card.prop._id, edit, {
                      linkUrl: publicationOffer.url,
                      linkType: publicationOffer.type,
                      linkLabel: publicationOffer.label,
                    })}>Use the private account page in this preview</button>
                  </>}
                  <fieldset>
                    <legend>Cost (optional)</legend>
                    <label className="review-field">
                      Amount
                      <input type="number" min="0" step="0.01" value={edit.costAmount}
                        onChange={event => updateReview(card.prop._id, edit, { costAmount: event.target.value })} />
                    </label>
                    <label className="review-field">
                      Currency
                      <input maxLength={3} value={edit.costCurrency}
                        onChange={event => updateReview(card.prop._id, edit, { costCurrency: event.target.value.toUpperCase() })} />
                    </label>
                    <label className="review-field">
                      Billing interval
                      <select value={edit.costCadence} onChange={event => updateReview(card.prop._id, edit, { costCadence: event.target.value as ReviewEdit["costCadence"] })}>
                        <option value="MONTHLY">Monthly</option><option value="ANNUAL">Annual</option><option value="ONE_TIME">One-time</option><option value="UNKNOWN">Unknown</option>
                      </select>
                    </label>
                    <label className="review-field">
                      Basis
                      <select value={edit.costBasis} onChange={event => updateReview(card.prop._id, edit, { costBasis: event.target.value as ReviewEdit["costBasis"] })}>
                        <option value="OWNER_REPORTED">Entered by me</option><option value="RECEIPT">From a receipt</option><option value="ESTIMATE">Estimate</option>
                      </select>
                    </label>
                    <label className="review-field">
                      Price as of
                      <input type="date" value={edit.costAsOf}
                        onChange={event => updateReview(card.prop._id, edit, { costAsOf: event.target.value })} />
                    </label>
                    <label className="review-field">
                      Billing period start (optional)
                      <input type="date" value={edit.costPeriodStart}
                        onChange={event => updateReview(card.prop._id, edit, { costPeriodStart: event.target.value })} />
                    </label>
                    <label className="review-field">
                      Billing period end (optional)
                      <input type="date" value={edit.costPeriodEnd}
                        onChange={event => updateReview(card.prop._id, edit, { costPeriodEnd: event.target.value })} />
                    </label>
                    <label className="review-toggle">
                      <input type="checkbox" checked={edit.costVisibility === "PUBLIC"}
                        onChange={event => updateReview(card.prop._id, edit, { costVisibility: event.target.checked ? "PUBLIC" : "PRIVATE" })} />
                      Show this cost publicly
                    </label>
                  </fieldset>
                  {card.prop.activity && (
                    <label className="review-toggle">
                      <input
                        type="checkbox"
                        checked={edit.approveActivity}
                        onChange={(event) =>
                          updateReview(card.prop._id, edit, {
                            approveActivity: event.target.checked,
                          })
                        }
                      />
                      Publish{" "}
                      {card.prop.activity.attributionScope.toLowerCase()} activity
                    </label>
                  )}
                  {githubRefreshConnector(savedCard, state.connectors, edit) && <>
                    <label className="review-toggle">
                      <input
                        type="checkbox"
                        checked={edit.autoRefresh}
                        onChange={(event) => updateReview(card.prop._id, edit, { autoRefresh: event.target.checked })}
                      />
                      Refresh daily from GitHub
                    </label>
                    <p>Updates this card&apos;s public GitHub contribution calendar once a day. To stop, uncheck this and publish again, or disconnect GitHub.</p>
                  </>}
                  {reviewUsageLink(savedCard) && <>
                    <label className="review-toggle">
                      <input
                        type="checkbox"
                        checked={edit.includeUsageLink}
                        onChange={(event) => updateReview(card.prop._id, edit, { includeUsageLink: event.target.checked })}
                      />
                      Show my work-sample link on the back of this card
                    </label>
                    <label className="review-field">
                      Link label
                      <select
                        value={edit.usageLinkLabel}
                        onChange={(event) => updateReview(card.prop._id, edit, { usageLinkLabel: event.target.value as ReviewEdit["usageLinkLabel"] })}
                      >
                        {USAGE_LINK_LABELS.map(label => <option key={label} value={label}>{usageLinkLabelText(label)}</option>)}
                      </select>
                    </label>
                    <p>Visitors open it on its own site, if its sharing settings let them. A screen recording can show other people’s data, like enriched contact rows in Clay, so check it first.</p>
                  </>}
                  </details>
                </fieldset>
              );
            }}</AccountEvidence>;
          })}
        </div>
        {sharing.status !== "Exhausted" && <div className="action-row">
          <p>Showing {state.cards.length} relationships for sharing. More remain to load; existing public cards stay unchanged.</p>
          <button type="button" className="secondary-action" disabled={sharing.status !== "CanLoadMore"} onClick={() => sharing.loadMore(25)}>Load more sharing choices</button>
        </div>}
        <div className="action-row">
          <button
            className="primary-action"
            type="button"
            onClick={previewSharing}
            disabled={busy || publicIdentityClaimed !== true}
          >
            Preview sharing
          </button>
          <span className="sharing-selection-count">{Object.keys(reviewEdits).length} card choice{Object.keys(reviewEdits).length === 1 ? "" : "s"} to review</span>
          {state.hasPublicationAtCurrentHandle === true && <a href={`/${state.user.handle}`} target="_blank" rel="noreferrer">Open current public page ↗</a>}
        </div>
        {publicIdentityClaimed === false && <p>Ready to preview a public page? <a href="#collection-profile" onClick={focusHandle}>Pick your page address</a> and the name people see. Links are optional.</p>}
        {publicIdentityClaimed === null && <p>We couldn&apos;t check your page address. Reload before previewing.</p>}
        {state.hasPublicationAtCurrentHandle === false && <p>{publicIdentityClaimed === true ? `Nothing is published at /${state.user.handle} yet.` : "Nothing is published yet."}</p>}
        </Fold>
        {state.hasPublicationAtCurrentHandle === true && <Fold title="Take every card down"><section className="unpublish-all" aria-labelledby="unpublish-all-title">
          <h3 id="unpublish-all-title">Remove every card</h3>
          <p>Unpublish all cards removes every product card from your public page after you preview and approve it. Your handle, display name, bio and profile links stay public. To take down the whole page, <a href="#collection-data">delete your account</a> or{" "}
            {/* A plain link: this component is also bundled without the Next router (tests/e2e/components.config.ts). */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/about/contact">ask through the contact page</a>.</p>
          <button type="button" className="secondary-action" onClick={() => void previewUnpublishAll()} disabled={busy}>Unpublish all cards</button>
        </section></Fold>}
        {/* A different preview (a new hash) starts unapproved. */}
        {preview && <SharingPreview key={`${preview.basis}:${preview.previewHash}`} profile={preview.profile} refreshAccounts={preview.refreshAccounts} current={preview.basis === previewBasis} busy={busy} onPublish={() => void publish()} searchListing={<SearchListingChoice onReady={setListingReady} />} searchListingReady={listingReady} />}
      </section>
      <section className="onboarding-panel" id="collection-sources" aria-labelledby="collection-sources-title">
        <p className="onboarding-kicker">USAGE / OPTIONAL</p>
        <h2 id="collection-sources-title">Bring in your usage</h2>
        <p>Connect an account or add a file, and a card can show how much you really use a tool. It all stays private until you share it.</p>
        <Fold title="Connect an account or add a file" anchor="collection-sources" wanted={source !== null || state.connectors.some(connector => connector.status === "ERROR")}>
        <p>Signing in with Google never opens your mailbox. Gmail discovery asks for its own read only access, and only when you turn it on. A signup or a receipt never counts as use: you always say how you use a tool.</p>
        {(firstResult || (!source && state.cards.length > 0)) && <FirstResultPanel mode={firstResult ? "first" : "additional"} source={firstResult ? source : null} busy={busy} onConnectGithub={connectGithub} />}
        <div className="connector-grid">
          <MailboxManagement available={state.mailboxAvailable === true} />
          <div className="connector-card">
            <strong>GitHub</strong>
            <p>Your contribution counts, from your own GitHub account, for the dates they cover. The day you opened the account is never shown as the day you started using GitHub.</p>
            {connectorStatus("GITHUB")}
            <button
              className="secondary-action"
              type="button"
              onClick={connectGithub}
              disabled={busy}
            >
              {state.connectors.some(connector => connector.provider === "GITHUB" && connector.status !== "REVOKED") ? "Refresh GitHub evidence" : "Connect GitHub"}
            </button>
          </div>
          <form className="connector-card" action={submitDevin}>
            <strong>Devin</strong>
            <p>Counts of sessions, searches and pull requests from your Devin organization.</p>
            {connectorStatus("DEVIN")}
            <label className="review-field">
              Organization ID
              <input name="organizationId" required />
            </label>
            <label className="review-field">
              Service token
              <input name="devinToken" type="password" required />
            </label>
            <button className="secondary-action" disabled={busy}>
              Connect Devin
            </button>
          </form>
          <form className="connector-card" action={uploadEvidence}>
            <strong>Upload an export or screenshot</strong>
            <p>Keep a file as private proof of how you use a tool: a screenshot, a PDF, a spreadsheet, a text file or a ZIP, up to 19 MB. Nothing is read out of it for you. Open the tool afterwards to add what the file shows.</p>
            <label className="review-field">
              Product
              <select name="vendor" required defaultValue="Wispr Flow">
                <option>Wispr Flow</option>
                <option>Gemini Notebook</option>
                <option value="Devin">Devin (cloud)</option>
                <option>Devin Desktop</option>
                <option>Windsurf</option>
                <option>Greptile</option>
              </select>
            </label>
            <label className="review-field">
              Evidence file
              <input
                name="evidence"
                type="file"
                accept={EVIDENCE_UPLOAD_ACCEPT}
                required
              />
            </label>
            <button className="secondary-action" disabled={busy}>
              Upload privately
            </button>
          </form>
        </div>
        {state.privateInventoryAvailable && <CollectionIntake />}
        </Fold>
      </section>

      <section className="onboarding-panel" id="collection-data" aria-labelledby="collection-data-title">
        <p className="onboarding-kicker">YOUR DATA</p>
        <h2 id="collection-data-title">Download your data</h2>
        <p>One file with your profile, your tools, their links and history, and the details of your usage records. Files you uploaded and account passwords are not in it, and the file lists what else it leaves out. To remove an uploaded file, open its tool in your collection.</p>
        <button type="button" className="secondary-action" onClick={() => void downloadMyData()} disabled={busy}>Download my data</button>
        <DeleteAccountForm problem={deletionProblem} onConfirmed={onDeleteAccount} />
      </section>
    </main>
  );
}

/** `voice` offers the rapid fire voice walkthrough; the server decides it (src/server/voice-onboarding.ts). */
export function OnboardingClient({ publicOrigin, voice = false }: { publicOrigin?: string; voice?: boolean }) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { isLoaded } = useAuth();
  // Held here, above the sign-in check, so the last screen stays once the sign-in itself is gone.
  const [deletion, setDeletion] = useState<{ running: boolean; problem?: string }>({ running: false });
  if (deletion.running) return <AccountDeletion onRefused={problem => setDeletion({ running: false, problem })} />;
  // Clerk renders nothing until it knows the session; the builder shell shows meanwhile.
  if (!isLoaded) return <SignedOutCollection session="checking" />;
  return (
    <Show when="signed-in" fallback={<SignedOutCollection session="signed-out" />}>
      {isAuthenticated ? <Builder publicOrigin={publicOrigin} voice={voice} deletionProblem={deletion.problem} onDeleteAccount={() => setDeletion({ running: true })} /> : <main className="system-message">
        <p role="status">{isLoading ? "Verifying your session…" : "Could not verify your session. Reload this page to retry."}</p>
      </main>}
    </Show>
  );
}
