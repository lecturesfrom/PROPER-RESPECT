"use client";

import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useId, useRef, useState, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { inventoryViews, inInventoryView, isRelationshipConfirmed, type InventoryView } from "@/src/domain/inventory";
import { privateCardPrimaryLink } from "@/src/domain/product-destination";
import { productUseLabels, productUseOptions, USE_OTHER_MAX, type ProductUses } from "@/src/domain/product-uses";
import { headlineField, headlineHelp, initialOwnerHeadline } from "@/src/client/headline-suggestion";
import { CREDIT_INPUT_MAX, CREDIT_OTHER_PLATFORM_MAX, CREDIT_PLATFORMS, creditPlatform, listedCredit, normalizeCredit, type CreditPlatform } from "@/src/domain/props-credit";
import { cardStatusLabel, isRelationshipLevel, levelDefinition, levelStatus, RELATIONSHIP_LEVELS } from "@/src/domain/relationship-level";
import { AccountEvidence } from "./account-evidence";
import { ProductCard } from "./product-card";
import { ProductCardSkeleton } from "./product-card-skeleton";
import { PrivateEvidencePanel } from "./private-evidence-panel";
import { StartProofField, useStartProof, type StartProofSource } from "./start-proof-field";
import { ProductBrandControls } from "./product-brand-controls";
import { DiscoveryReview } from "./discovery-review";
import { StartDateInput } from "./start-date-input";
import styles from "./private-inventory.module.css";
import { errorMessage } from "@/src/domain/user-error";

export type InventoryData = {
  cards: FunctionReturnType<typeof api.inventory.list>["page"];
  hasMore: boolean;
  loadingMore?: boolean;
};
type Item = InventoryData["cards"][number];
export type InventoryEvidence = FunctionReturnType<typeof api.inventory.evidence>["page"];
type SaveInput = FunctionArgs<typeof api.inventory.save>;
type SaveResult = FunctionReturnType<typeof api.inventory.save>;

type HistoryEvent = FunctionReturnType<typeof api.inventory.history>["page"][number];

/** One save in plain words: what the level became, and the go-to mark when it moved. */
export function changeSummary({ before, after }: { before: Pick<HistoryEvent["before"], "confirmed" | "status" | "level" | "goTo">; after: Pick<HistoryEvent["after"], "status" | "level" | "goTo"> }): string {
  const was = cardStatusLabel(before), is = cardStatusLabel(after);
  const level = !before.confirmed ? `Saved as ${is}` : was === is ? "Edited" : `${was} to ${is}`;
  if (Boolean(before.goTo) === Boolean(after.goTo)) return level;
  return `${level} · ${after.goTo ? "made a go-to" : "no longer a go-to"}`;
}

function History({ propId }: { propId: Id<"props"> }) {
  const { results, status, loadMore } = usePaginatedQuery(api.inventory.history, { propId }, { initialNumItems: 10 });
  return <div>
    <ol>{results.map(event => <li key={event._id}>
      <time dateTime={event.recordedAt}>{new Date(event.recordedAt).toLocaleString()}</time>
      {` · ${changeSummary(event)}`}
      {event.before.activityEvidenceId && !event.after.activityEvidenceId && " · supporting snapshot removed"}
      {event.after.activityEvidenceId && event.after.activityEvidenceId !== event.before.activityEvidenceId && " · supporting snapshot selected"}
      {event.after.headline && <p>{event.after.headline}</p>}
      {event.after.note && <p>{event.after.note}</p>}
      {event.after.supportingUrl && <a href={event.after.supportingUrl} target="_blank" rel="noreferrer">Selected work sample or workflow ↗</a>}
    </li>)}</ol>
    {status === "CanLoadMore" && <button type="button" className="secondary-action" onClick={() => loadMore(10)}>Earlier decisions</button>}
    {status === "Exhausted" && !results.length && <p>Nothing saved yet.</p>}
  </div>;
}

// The uses as the form holds them now, ticked or typed but not yet saved.
function formUses(form: HTMLFormElement): ProductUses | undefined {
  const data = new FormData(form);
  const picks = data.getAll("usePicks").map(String), other = String(data.get("useOther") ?? "").trim();
  return picks.length || other ? { picks, ...(other ? { other } : {}) } : undefined;
}

function UsesQuestion({ productName, productSlug, uses, onChange }: { productName: string; productSlug: string; uses?: ProductUses; onChange: (uses: ProductUses | undefined) => void }) {
  const options = productUseOptions(productSlug);
  // A checkbox updates its form value after its click is handled, so the form is read once that has happened.
  const report = (fieldset: HTMLFieldSetElement) => { const { form } = fieldset; if (form) setTimeout(() => onChange(formUses(form))); };
  // The fieldset is the group, so the checkboxes sit in it directly: a group inside it would announce the question twice.
  return <fieldset className={styles.uses} onClick={event => report(event.currentTarget)} onInput={event => report(event.currentTarget)}>
    <legend>What does {productName} do for you?</legend>
    {!!options.length && <div className={styles.useChoices}>
      {options.map(option => <label key={option.id} className={styles.toggle}>
        <Checkbox name="usePicks" value={option.id} defaultChecked={uses?.picks.includes(option.id) ?? false} className={styles.useCheckbox}><CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator></Checkbox>
        {option.label}
      </label>)}
    </div>}
    <label>{options.length ? "Something else" : "In a few words"}<input name="useOther" placeholder={options.length ? undefined : "take notes"} maxLength={USE_OTHER_MAX} defaultValue={uses?.other ?? ""} /></label>
  </fieldset>;
}

// The saved credit as stored, so one saved under an older rule still shows for the owner to fix.
type SavedCredit = { platform: string; handle: string; platformName?: string };

function CreditQuestion({ productName, credit }: { productName: string; credit?: SavedCredit }) {
  const id = useId();
  const [platform, setPlatform] = useState<CreditPlatform>(creditPlatform(credit?.platform) ?? "PROPER_RESPECT");
  return <fieldset className={styles.credit} aria-describedby={`${id}-hint`}>
    <legend>Who put you on {productName}? (optional)</legend>
    <p id={`${id}-hint`} className={styles.hint}>Give them props. A Proper Respect handle is best: it links to their page here. You can also paste a profile link.</p>
    <label>Platform<select name="creditPlatform" value={platform} onChange={event => setPlatform(creditPlatform(event.target.value) ?? "PROPER_RESPECT")}>
      {CREDIT_PLATFORMS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
    </select></label>
    <label>{platform === "OTHER" ? "Their name or handle" : "Their handle"}<input name="creditHandle" autoComplete="off" spellCheck={false} maxLength={CREDIT_INPUT_MAX} defaultValue={credit?.handle ?? ""} /></label>
    {platform === "OTHER" && <label>Where they are<input name="creditPlatformName" maxLength={CREDIT_OTHER_PLATFORM_MAX} defaultValue={credit?.platform === "OTHER" ? credit.platformName ?? "" : ""} /></label>}
  </fieldset>;
}

function RelationshipEditor({ item, evidence, onSave, startedAt, onStartDateChange, dateNotice, supportingContext, saveNotice, focused, startProof }: {
  item: Item; startProof?: StartProofSource; evidence: InventoryEvidence; onSave: (input: SaveInput) => Promise<SaveResult>;
  startedAt: string; onStartDateChange: (value: string) => void; dateNotice: string;
  supportingContext: ReactNode; saveNotice: string; focused: boolean;
}) {
  const formId = useId();
  const confirmed = isRelationshipConfirmed(item.prop);
  const version = item.prop.relationshipVersion ?? 0;
  // A card saved before levels has none selected; it keeps its fallback wording until the owner picks one.
  const [levelDraft, setLevelDraft] = useState({ version, level: item.prop.level ?? "" });
  const currentLevel = levelDraft.version === version ? levelDraft.level : item.prop.level ?? "";
  // The owner's line, or null while untouched. A suggestion shows in an untouched field but is saved only once kept or edited.
  const [headlineDraft, setHeadlineDraft] = useState({ version, owner: initialOwnerHeadline(confirmed ? item.prop.headline : "") });
  const ownerHeadline = headlineDraft.version === version ? headlineDraft.owner : initialOwnerHeadline(confirmed ? item.prop.headline : "");
  const chosenLevel = isRelationshipLevel(currentLevel) ? currentLevel : undefined;
  // The suggestion follows the uses as they are ticked, so a kept line never describes choices the owner just changed.
  const [usesDraft, setUsesDraft] = useState({ version, uses: item.prop.uses });
  const currentUses = usesDraft.version === version ? usesDraft.uses : item.prop.uses;
  const help = headlineHelp({ productName: item.product.name, productSlug: item.product.slug, confirmed,
    status: chosenLevel ? levelStatus(chosenLevel) : item.prop.status, level: chosenLevel, uses: productUseLabels(item.product.slug, currentUses), startedAt });
  const headline = headlineField(ownerHeadline, help.suggestion);
  // Whether its card shows the proof: as saved, until the owner changes it here.
  const [proofDraft, setProofDraft] = useState<{ version: number; shown: boolean }>();
  const proofShown = proofDraft?.version === version ? proofDraft.shown : startProof?.state.shown ?? false;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ version, text: "" });
  const retry = useRef<{ body: string; id: string } | null>(null);
  async function submit(form: FormData) {
    if (!isRelationshipLevel(currentLevel)) { setMessage({ version, text: "Choose how often you use this product." }); return; }
    const creditPlatformName = String(form.get("creditPlatformName") ?? "");
    const credit = normalizeCredit({ platform: creditPlatform(form.get("creditPlatform")) ?? "PROPER_RESPECT",
      handle: String(form.get("creditHandle") ?? ""), ...(creditPlatformName ? { platformName: creditPlatformName } : {}) });
    if (!credit.ok) { setMessage({ version, text: credit.message }); return; }
    setBusy(true);
    setMessage({ version, text: "" });
    const activityChoice = String(form.get("activityEvidenceId") ?? "");
    const usePicks = form.getAll("usePicks").map(String);
    const useOther = String(form.get("useOther") ?? "").trim();
    const fields = {
      propId: item.prop._id, expectedVersion: item.prop.relationshipVersion ?? 0,
      level: currentLevel, status: levelStatus(currentLevel), goTo: form.get("goTo") === "on",
      headline: headline.toSave, note: String(form.get("note") ?? ""),
      uses: usePicks.length || useOther ? { picks: usePicks, ...(useOther ? { other: useOther } : {}) } : undefined,
      credit: credit.credit,
      startedAt: String(form.get("startedAt") ?? "") || undefined,
      supportingUrl: String(form.get("supportingUrl") ?? "") || undefined,
      activityEvidenceId: (activityChoice === "__remove__" ? undefined : activityChoice || undefined) as Id<"rawEvidence"> | undefined,
      clearActivity: activityChoice === "__remove__" ? true : undefined,
      ...(startProof?.state.found ? { showStartProof: proofShown } : {}),
    };
    const body = JSON.stringify(fields);
    if (retry.current?.body !== body) retry.current = { body, id: crypto.randomUUID() };
    try {
      await onSave({ ...fields, operationId: retry.current.id });
      retry.current = null;
    } catch (error) {
      setMessage({ version, text: errorMessage(error, "Save failed. Your previous decisions remain intact.") });
    } finally { setBusy(false); }
  }
  return <><form key={version} id={formId} onSubmit={event => {
    event.preventDefault();
    void submit(new FormData(event.currentTarget));
  }} className={styles.editor}>
    <fieldset disabled={busy}>
      <legend>{confirmed ? "Your answers" : "Do you use it?"}</legend>
      <div className={styles.relationshipChoices}><label>How you use it
        <select name="level" value={currentLevel} aria-describedby={`${formId}-level`} onChange={event => setLevelDraft({ version, level: event.target.value })} required>
          <option value="" disabled>{confirmed ? `${cardStatusLabel(item.prop)}: choose how often` : "Choose how often"}</option>
          {RELATIONSHIP_LEVELS.map(level => <option key={level.key} value={level.key} title={level.definition}>{level.label}</option>)}
        </select>
      </label>
      <label className={styles.toggle}><input name="goTo" type="checkbox" defaultChecked={item.prop.goTo ?? false} />One of my go-to tools</label></div>
      <p id={`${formId}-level`} className={styles.hint}>{isRelationshipLevel(currentLevel) ? levelDefinition(currentLevel) : "Pick the level that matches how you use it now."}</p>
      <label>The line on its card (optional)<input name="headline" maxLength={240} value={headline.value} placeholder={help.placeholder}
        aria-describedby={headline.suggested ? `${formId}-suggested` : undefined} onChange={event => setHeadlineDraft({ version, owner: event.target.value })} /></label>
      {headline.suggested && <p id={`${formId}-suggested`} className={styles.hint}>Suggested from your answers. Make it yours before you save.{" "}
        <button type="button" className="secondary-action" onClick={() => setHeadlineDraft({ version, owner: headline.value })}>Use this line</button></p>}
      <UsesQuestion productName={item.product.name} productSlug={item.product.slug} uses={item.prop.uses} onChange={uses => setUsesDraft({ version, uses })} />
      <CreditQuestion productName={item.product.name} credit={item.prop.credit} />
      <label>A longer note (optional)<textarea name="note" rows={4} maxLength={4000} defaultValue={confirmed || item.prop.ownerEntered ? item.prop.note : ""} /></label>
      {item.prop.ownerEntered && !confirmed && item.prop.note && <p className={styles.hint}>The note you entered when adding this product is already filled in. Edit it if needed.</p>}
      <label className={styles.dateField}><span>Started using (optional)</span><StartDateInput name="startedAt" aria-label="Started using (optional)" value={startedAt} onChange={onStartDateChange} />
        {startedAt !== (item.prop.startedAt ?? "") && <span className={styles.draftLabel}>Unsaved</span>}
      </label>
      {dateNotice && <p className={styles.dateNotice} role="status">{dateNotice}</p>}
      <p className={styles.hint}>Leave it blank if you don’t know. The day you signed up isn’t always the day you started.</p>
      <StartProofField productName={item.product.name} source={startProof} startedAt={startedAt} shown={proofShown}
        onShownChange={shown => setProofDraft({ version, shown })} onUseDate={onStartDateChange} />
    </fieldset>
    {message.version === version && message.text && <p role="status">{message.text}</p>}
  </form>
    {supportingContext}
    <div className={styles.saveBoundary}>
      <button className={`primary-action ${styles.save}`} form={formId} type="submit" disabled={busy}>{busy ? "Saving…" : confirmed ? "Save privately" : "Confirm and save privately"}</button>
      <p>Saving is private. Your page changes when you share.</p>
      {saveNotice && <p className={styles.saveNotice} role="status">{saveNotice}</p>}
      {saveNotice && focused && <a className="secondary-action" href="#share-all">Go to sharing</a>}
    </div>
    <details key={`extras:${version}`} className={styles.extraFields}>
      <summary>Show your work (optional)</summary>
      <fieldset disabled={busy} onInvalid={event => { const details = event.currentTarget.closest("details"); if (details) details.open = true; }}>
      <label>Work sample or workflow link (optional)<input form={formId} name="supportingUrl" type="url" defaultValue={item.prop.supportingUrl ?? ""} placeholder="https://…" /></label>
      <p className={styles.hint}>Stays private unless you choose, when you review sharing, to show it on the back of your public card with a label like “See how I use it”.</p>
      {(item.prop.activity || item.prop.activityEvidenceId || evidence.some(source => source.suggestedActivity)) && <label>Supporting snapshot
        <select form={formId} name="activityEvidenceId" defaultValue={evidence.some(source => source.id === item.prop.activityEvidenceId && source.suggestedActivity) ? item.prop.activityEvidenceId : ""}>
          <option value="">{item.prop.activity || item.prop.activityEvidenceId ? "Keep saved supporting activity" : "Do not add a metric preview"}</option>
          {(item.prop.activity || item.prop.activityEvidenceId) && <option value="__remove__">Remove saved supporting snapshot</option>}
          {evidence.filter(source => source.suggestedActivity).map(source => <option key={source.id} value={source.id}>{source.sourceLabel} · {source.artifact?.sourceCapturedDate ?? source.capturedAt.slice(0, 10)}</option>)}
        </select>
      </label>}
      </fieldset>
    </details>
  </>;
}

// Delete an original (R15): a second, explicit step before anything is removed.
export function DeleteOriginal({ sourceLabel, onDelete, onDeleted }: {
  sourceLabel: string; onDelete: () => Promise<unknown>; onDeleted: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await onDelete();
      setConfirming(false);
      onDeleted();
    } catch (reason) {
      setError(errorMessage(reason, "The original was not deleted. Try again."));
    } finally { setBusy(false); }
  }
  if (!confirming) return <button type="button" className="secondary-action" onClick={() => { setConfirming(true); setError(""); }}>Delete original</button>;
  return <div role="group" aria-label={`Confirm deleting the original from ${sourceLabel}`}>
    <p>Delete this original? Its file and retained text are removed and can&apos;t be restored. Your saved relationship and any published card stay as they are.</p>
    <div className="action-row">
      <button type="button" className="secondary-action" disabled={busy} onClick={() => void confirm()}>{busy ? "Deleting…" : "Delete permanently"}</button>
      <button type="button" className="secondary-action" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
    </div>
    {error && <p role="status">{error}</p>}
  </div>;
}

type RelationshipDetailsProps = {
  focused?: boolean; startProof?: StartProofSource;
  item: Item; evidence: InventoryEvidence; selectedEvidence?: InventoryEvidence[number] | null;
  hasMoreEvidence?: boolean; loadingMoreEvidence?: boolean; onLoadMoreEvidence?: () => void;
  onSave: (input: SaveInput) => Promise<SaveResult>;
  onDeleteEvidence?: (evidenceId: InventoryEvidence[number]["id"]) => Promise<unknown>;
  renderEvidence?: (item: Item, controls: { onUseStartDate: (date: string) => void; disabled: boolean }) => ReactNode;
  renderHistory?: (item: Item) => ReactNode;
};

export function InventoryRelationshipDetails(props: RelationshipDetailsProps) {
  return <RelationshipDetails key={props.item.prop._id} {...props} />;
}

function RelationshipDetails({ item, evidence, selectedEvidence, hasMoreEvidence = false, loadingMoreEvidence = false, onLoadMoreEvidence, onSave, onDeleteEvidence, renderEvidence, renderHistory, focused = false, startProof }: RelationshipDetailsProps) {
  const [saveNotice, setSaveNotice] = useState("");
  const [deleteNotice, setDeleteNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const version = item.prop.relationshipVersion ?? 0;
  const [dateDraft, setDateDraft] = useState<{ value: string; version: number; notice: string }>();
  const currentDraft = dateDraft?.version === version ? dateDraft : undefined;
  function useStartDate(date: string) {
    if (saving) return;
    setDateDraft({ value: date, version, notice: "Observed date copied to your draft. Edit or clear it, then save privately to confirm." });
    setSaveNotice("");
  }
  async function save(input: SaveInput) {
    setSaveNotice("");
    setSaving(true);
    try {
      const result = await onSave(input);
      setSaveNotice("Saved privately. Your page shows it once you share.");
      setDateDraft(current => current && { ...current, notice: "" });
      return result;
    } finally { setSaving(false); }
  }
  const sources = [...new Map([...(selectedEvidence ? [selectedEvidence] : []), ...evidence].map(source => [source.id, source])).values()];
  const supportingContext = <aside className={styles.evidencePanel} aria-label={`Evidence for ${item.product.name}`}>
      <h3>Where it comes from</h3>
      {deleteNotice && <p role="status">{deleteNotice}</p>}
      {item.prop.activityEvidenceId && !sources.some(source => source.id === item.prop.activityEvidenceId) && <p>The original for your saved supporting snapshot is unavailable. You can keep or remove the saved preview.</p>}
      {sources.length === 0 && <p>{hasMoreEvidence ? "No available sources in the loaded evidence pages. More sources may be available below." : "Nothing is connected or uploaded for this tool, so its card goes on your word."}</p>}
      {sources.map(source => <div className={styles.source} key={source.id}>
        <strong>{source.sourceLabel}</strong>
        {source.uploadedFile && <p>Original file: {source.uploadedFile.filename ?? "Filename unavailable"} · {source.uploadedFile.mimeType ?? "Format unavailable"} · {source.uploadedFile.byteSize === undefined ? "Size unavailable" : `${source.uploadedFile.byteSize.toLocaleString()} bytes`}. Retained privately; contents have not been parsed or authenticated. {source.uploadedFile.attribution === "VERIFIED_OWNER_SESSION" ? "Uploaded through your verified owner session; authorship and product usage are not verified." : "Legacy upload: stored account ownership is known, but the original uploader is unverified."}</p>}
        {source.id === item.prop.activityEvidenceId && <p>Saved supporting snapshot</p>}
        <p>{source.artifact ? `Static capture · source date ${source.artifact.sourceCapturedDate} · ${source.artifact.kind === "WISPR_OWNER_REVIEW" ? "recorded time retained in original" : "original time unknown"} · imported ${source.capturedAt.slice(0, 10)}.` : `Retained evidence · captured ${source.capturedAt}.`}</p>
        <p>{source.artifact ? "Refresh: manual import. This is not live usage tracking." : "This capture alone does not establish continuous source coverage."}</p>
        <p>{source.observationCount} extracted observations. Relationship decisions are separate.</p>
        {source.suggestedActivity && source.id !== item.prop.activityEvidenceId && <p>Supporting snapshot available for review; it has not replaced your saved card.</p>}
        {source.ownerStatementQuestion && <><p>Previously recorded question:</p><blockquote>{source.ownerStatementQuestion}</blockquote></>}
        {source.ownerStatement && <><p>Your recorded answer:</p><blockquote>{source.ownerStatement}</blockquote></>}
        {source.originalText && <details><summary>Retained snapshot original</summary><pre className="raw-evidence">{source.originalText}</pre></details>}
        {source.limitations.length > 0 && <details><summary>Coverage and limitations</summary><ul>{source.limitations.map(limit => <li key={limit}>{limit}</li>)}</ul></details>}
        {onDeleteEvidence && (source.uploadedFile || source.originalText) && <DeleteOriginal sourceLabel={source.sourceLabel}
          onDelete={() => onDeleteEvidence(source.id)}
          onDeleted={() => setDeleteNotice(`Deleted the original from ${source.sourceLabel}. Your saved relationship and any published card are unchanged.`)} />}
      </div>)}
      {hasMoreEvidence && <button type="button" className="secondary-action" disabled={loadingMoreEvidence} onClick={onLoadMoreEvidence}>{loadingMoreEvidence ? "Loading retained sources…" : "Load more retained sources"}</button>}
      {renderEvidence && <details className={styles.claims}><summary>See what was found, and correct it</summary>{renderEvidence(item, { onUseStartDate: useStartDate, disabled: saving })}</details>}
    </aside>;
  return <div className={focused ? `${styles.relationshipColumns} ${styles.focusedColumns}` : styles.relationshipColumns}>
      <RelationshipEditor item={item} evidence={sources} onSave={save} startProof={startProof}
        startedAt={currentDraft?.value ?? item.prop.startedAt ?? ""} dateNotice={currentDraft?.notice ?? ""}
        onStartDateChange={value => setDateDraft({ value, version, notice: "" })}
        supportingContext={supportingContext} saveNotice={saveNotice} focused={focused} />
    <div className={styles.savedDecisions}>
      <details><summary>What you changed, and when</summary>{renderHistory?.(item)}</details>
    </div>
  </div>;
}

export function InventoryDetails({ item, onSave, brandEnrichmentAvailable, focused = false }: { item: Item; onSave: (input: SaveInput) => Promise<SaveResult>; brandEnrichmentAvailable: boolean; focused?: boolean }) {
  const evidence = usePaginatedQuery(api.inventory.evidence, { propId: item.prop._id }, { initialNumItems: 10 });
  const selectedEvidence = useQuery(api.inventory.selectedActivity, { propId: item.prop._id });
  const startProof = useStartProof(item.prop._id);
  const deleteEvidence = useMutation(api.onboarding.deleteEvidence);
  if (evidence.status === "LoadingFirstPage" || selectedEvidence === undefined) {
    return <ProductCardSkeleton label="Loading relationship and supporting context…" log="EVIDENCE · LOADING" />;
  }
  return <><InventoryRelationshipDetails focused={focused} item={item} startProof={startProof} evidence={evidence.results} selectedEvidence={selectedEvidence}
    hasMoreEvidence={evidence.status !== "Exhausted"} loadingMoreEvidence={evidence.status === "LoadingMore"} onLoadMoreEvidence={() => evidence.loadMore(10)} onSave={onSave}
    onDeleteEvidence={evidenceId => deleteEvidence({ evidenceId })}
    renderEvidence={(current, controls) => <PrivateEvidencePanel propId={current.prop._id} productName={current.product.name} productSlug={current.product.slug} {...controls} />}
    renderHistory={current => <History propId={current.prop._id} />} />
    {brandEnrichmentAvailable && <details className={styles.brand}><summary>Logo and colors</summary><p>These come from the product, and say nothing about how you use it.</p><ProductBrandControls propId={item.prop._id} /></details>}
  </>;
}

function InventoryCard({ item, index, expandedActivity = false }: { item: Item; index: number; expandedActivity?: boolean }) {
  return <ProductCard audience="owner" index={index} expandedActivity={expandedActivity} relationshipConfirmed={isRelationshipConfirmed(item.prop)} goTo={item.prop.goTo} card={{
    product: item.product, status: item.prop.status, level: item.prop.level, headline: item.prop.headline, uses: item.prop.uses, credit: listedCredit(item.prop.credit), note: item.prop.note,
    startedAt: item.prop.startedAt, startProof: item.startProof, activity: item.prop.activity, cost: item.prop.cost,
    primaryLink: privateCardPrimaryLink({
      product: item.product,
      links: item.links,
      associatedEvidence: item.associatedAccountEvidence ?? [],
    }),
  }} />;
}

export function SavedRelationshipPreview({ item, initiallyOpen = false }: { item: Item; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return <details open={open} className={styles.savedPreview} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Preview its card</summary>
    {open && <AccountEvidence propId={item.prop._id} productSlug={item.product.slug}>{(evidence, progress) => <>
      <InventoryCard item={{ ...item, associatedAccountEvidence: evidence }} index={0} expandedActivity />
      {progress}
    </>}</AccountEvidence>}
  </details>;
}

export function PrivateInventoryView({ data, onSave, onImport, onLoadMore, renderDetails, renderHistory, renderCard }: {
  renderCard?: (item: Item, index: number) => ReactNode;
  data: InventoryData; onSave: (input: SaveInput) => Promise<SaveResult>;
  onImport: (packet: unknown) => Promise<unknown>;
  onLoadMore?: () => void; renderDetails?: (item: Item) => ReactNode; renderHistory?: (item: Item) => ReactNode;
}) {
  const [view, setView] = useState<InventoryView>("All");
  const [inspectedRecords, setInspectedRecords] = useState<Record<string, string>>({});
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  // usePaginatedQuery accumulates pages: regroup the whole loaded collection on
  // every update so a later page cannot create a second visible product card.
  const groups = new Map<string, Item[]>();
  for (const item of data.cards) {
    const key = `${item.prop.userId}:${item.prop.productId}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const cards = [...groups.entries()].filter(([, members]) => members.some(item => inInventoryView(view, item)));
  return <section className={styles.inventory} aria-labelledby="private-collection-title">
    <p className="onboarding-kicker">YOUR PRIVATE COLLECTION</p>
    <h2 id="private-collection-title">What you use, test, and come back to.</h2>
    <p>Your go-to stack is your choice. Evidence and work context support the story; saving here keeps it private.</p>
    <nav className={styles.views} aria-label="Collection views">{inventoryViews.map(option => <button type="button" className="secondary-action" key={option} aria-pressed={view === option} onClick={() => { setView(option); setInspectedRecords({}); }}>{option}</button>)}</nav>
    <p className={styles.hint}>Views can overlap. History preserves earlier decisions when a tool becomes go-to, moves to used before, or returns to your stack.</p>
    {!cards.length && <p>{data.hasMore ? "No matches among the products loaded so far." : "No products in this view yet."}</p>}
    <div className={styles.grid}>{cards.map(([groupId, members], index) => {
      const matching = members.filter(item => inInventoryView(view, item));
      const item = members.find(member => member.prop._id === inspectedRecords[groupId]) ?? matching[0];
      const confirmed = isRelationshipConfirmed(item.prop);
      const otherUsageRecords = members.filter(member => member.prop._id !== item.prop._id && member.prop.activity).length;
      return <section className={styles.item} key={groupId} aria-label={`${item.product.name} in your collection`}>
        {members.length > 1 && <div className={styles.source}>
          <label>Record to inspect for {item.product.name}
            <select value={item.prop._id} onChange={event => setInspectedRecords(current => ({ ...current, [groupId]: event.target.value }))}>
              {members.map((member, recordIndex) => <option key={member.prop._id} value={member.prop._id}>
                {`Record ${recordIndex + 1} · ${member.prop.activity ? "Usage snapshot" : member.prop.activityEvidenceId ? "Snapshot unavailable" : "No usage snapshot"} · ${isRelationshipConfirmed(member.prop) ? cardStatusLabel(member.prop) : "needs review"} · ${member.prop.headline || "No explanation recorded"}`}
              </option>)}
            </select>
          </label>
          <p>{members.length} retained records for this product. Inspect each record’s decisions and evidence here. Selecting a record does not merge, confirm, or publish it.</p>
        </div>}
        <div className={styles.usageSummary} aria-live="polite">
          <p>{item.prop.activity
            ? "This record has a saved usage snapshot. Open Details to see its source and coverage."
            : item.prop.activityEvidenceId
              ? "The selected usage snapshot is unavailable. Usage is unknown."
              : "No usage snapshot is selected for this record. Usage is unknown."}</p>
          {otherUsageRecords > 0 && <p>{otherUsageRecords} other loaded {otherUsageRecords === 1 ? "record has" : "records have"} a saved usage snapshot. Choose {otherUsageRecords === 1 ? "it" : "one"} above to inspect its own evidence.</p>}
        </div>
        {renderCard?.(item, index) ?? <InventoryCard key={item.prop._id} item={item} index={index} />}
        <details key={`details:${item.prop._id}`} onToggle={event => { const open = event.currentTarget.open; setOpened(current => ({ ...current, [item.prop._id]: open })); }}>
          <summary>{confirmed ? "Manage relationship and context" : "Review this discovery"}</summary>
          {opened[item.prop._id] && (renderDetails?.(item) ?? <InventoryRelationshipDetails item={item} evidence={[]} onSave={onSave} renderHistory={renderHistory} />)}
        </details>
      </section>;
    })}</div>
    {data.hasMore && <>
      <p>Views group the {data.cards.length} records loaded so far by product. More records, including other records for these products, may be available.</p>
      <button type="button" className="secondary-action" disabled={data.loadingMore} onClick={onLoadMore}>{data.loadingMore ? "Loading products…" : "Load more products"}</button>
    </>}
    <RetainedEvidenceIntake onImport={onImport} />
  </section>;
}

export function PrivateInventory({ brandEnrichmentAvailable = false }: { brandEnrichmentAvailable?: boolean }) {
  const inventory = usePaginatedQuery(api.inventory.list, { includeAccountEvidence: false }, { initialNumItems: 25 });
  const save = useMutation(api.inventory.save);
  const importPacket = useMutation(api.retainedEvidence.importPacket);
  if (inventory.status === "LoadingFirstPage") {
    return <ProductCardSkeleton label="Loading your private collection…" log="COLLECTION · LOADING" count={3} />;
  }
  return <><DiscoveryReview /><PrivateInventoryView data={{ cards: inventory.results, hasMore: inventory.status !== "Exhausted", loadingMore: inventory.status === "LoadingMore" }}
    renderCard={(item, index) => <AccountEvidence key={item.prop._id} propId={item.prop._id} productSlug={item.product.slug}>{(evidence, progress) => <><InventoryCard item={{ ...item, associatedAccountEvidence: evidence }} index={index} />{progress}</>}</AccountEvidence>}
    onLoadMore={() => inventory.loadMore(25)} onSave={save} onImport={packet => importPacket({ packet })}
    renderDetails={item => <InventoryDetails item={item} onSave={save} brandEnrichmentAvailable={brandEnrichmentAvailable} />} /></>;
}

export function RetainedEvidenceIntake({ onImport }: { onImport: (packet: unknown) => Promise<unknown> }) {
  const [notice, setNotice] = useState("");
  const [importing, setImporting] = useState(false);
  async function importFiles(form: FormData) {
    setImporting(true);
    try {
      const files = form.getAll("packets").filter((file): file is File => file instanceof File && file.size > 0);
      if (!files.length || files.length > 3 || files.some(file => file.size > 256_000)) throw new Error("Choose one to three prepared evidence files, each under 256 KB.");
      for (const file of files) await onImport(JSON.parse(await file.text()));
      setNotice("Retained evidence is ready for private review. No relationship or public profile was changed.");
    } catch { setNotice("Import did not complete. Successfully retained originals remain private; retrying the same files will not duplicate them."); }
    finally { setImporting(false); }
  }
  return (
    <details className={styles.intake}><summary>Import a proof file</summary>
      <p>Import prepared Wispr Insights, your retained explanation, or a GitHub response. Existing originals are reused; this does not connect or refresh a provider. You can also add a product without a file below.</p>
      <form onSubmit={event => { event.preventDefault(); void importFiles(new FormData(event.currentTarget)); }}><label>Prepared evidence files<input type="file" name="packets" accept=".json,application/json" multiple required /></label><button className="secondary-action" disabled={importing}>{importing ? "Retaining…" : "Retain privately"}</button></form>
      <p role="status">{notice}</p>
    </details>
  );
}
