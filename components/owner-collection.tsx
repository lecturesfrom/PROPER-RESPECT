"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { cardStatusLabel } from "@/src/domain/relationship-level";
import { openRelationship, relationshipFromHash, relationshipHref, subscribeRelationship } from "@/src/client/relationship-location";
import { InventoryDetails, RetainedEvidenceIntake, SavedRelationshipPreview } from "./private-inventory";
import { ToolMark } from "./tool-mark";
import { ProductCardSkeleton } from "./product-card-skeleton";
import { PrivateMeasurements } from "./measurement-review";
import { DiscoveryReview } from "./discovery-review";
import styles from "./private-inventory.module.css";

export type LocatedRelationship = FunctionReturnType<typeof api.inventory.locator>["page"][number];
const views = ["My tools", "Current", "Testing", "Go-to", "Used before", "Discoveries", "All"] as const;
type View = typeof views[number];
/** A collection this small is read at a glance; past it, a name search earns its place. */
const FINDER_FROM = 6;

function matchesView(row: LocatedRelationship, view: View) {
  switch (view) {
    case "All": return true;
    case "My tools": return row.confirmed;
    case "Discoveries": return !row.confirmed;
    case "Current": return row.confirmed && row.status === "ACTIVE";
    case "Testing": return row.confirmed && row.status === "TESTING";
    case "Used before": return row.confirmed && row.status === "ARCHIVED";
    case "Go-to": return row.confirmed && row.goTo && row.status !== "ARCHIVED";
  }
}

export function relationshipLabel(row: LocatedRelationship) {
  if (!row.confirmed) return "Needs your decision";
  return `${cardStatusLabel(row)}${row.goTo && row.status !== "ARCHIVED" ? " · Go-to" : ""}`;
}

export function RelationshipFinder({ records, complete, loading, onLoadMore }: {
  records: LocatedRelationship[]; complete: boolean; loading: boolean; onLoadMore: () => void;
}) {
  const [search, setSearch] = useState("");
  const [view, setView] = useState<View>("My tools");
  const query = search.trim().toLocaleLowerCase();
  useEffect(() => {
    if ((query || view !== "My tools") && !complete && !loading) onLoadMore();
  }, [query, view, complete, loading, onLoadMore]);
  const matches = records.filter(row => matchesView(row, view) && `${row.name} ${row.domain}`.toLocaleLowerCase().includes(query));
  // A view with nothing in it is left out, so a list of saved tools doesn't come with seven buttons. While part of the
  // collection is still unread, All stays: it reads the rest, and any view that turns out to hold something then shows.
  // One that would show just what My tools shows is left out too.
  const count = (option: View) => records.filter(row => matchesView(row, option)).length;
  const discoveries = count("Discoveries") > 0;
  const shownViews = views.filter(option => option === view || option === "My tools" || (!complete && option === "All") || (count(option) > 0 && (discoveries || count(option) < count("My tools"))));
  // Two records of one tool look alike, so only those carry their record's own mark.
  const twice = new Set(records.map(row => `${row.name}|${row.domain}`).filter((key, index, all) => all.indexOf(key) !== index));
  return <>
    {(records.length > FINDER_FROM || !complete) && <label className={styles.finder}>Find a tool
      <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Type its name" />
    </label>}
    {shownViews.length > 1 && <nav className={styles.views} aria-label="Show">{shownViews.map(option => <button key={option} type="button" className="secondary-action" aria-pressed={view === option} onClick={() => setView(option)}>{option}</button>)}</nav>}
    {discoveries && <p className={styles.hint}>Discoveries are tools found in your accounts. They stay private, and out of My tools, until you say how you use them.</p>}
    <p role="status">{complete ? `${matches.length} tool${matches.length === 1 ? "" : "s"}.` : loading ? `${matches.length} so far. Loading more…` : `Showing the first ${matches.length}.`}</p>
    {matches.length === 0 && <p>{!complete ? "Nothing here yet. The rest of your tools are still loading." : query || view !== "My tools" ? "Nothing matches. Try All or a different name." : "Your tools show up here once you save them."}</p>}
    <ul className={styles.results}>{matches.map(row => <li key={row.propId}>
      <a href={relationshipHref(row.propId)} className={styles.result}>
        <ToolMark name={row.name} slug={row.slug} domain={row.domain} />
        <span className={styles.resultText}><strong>{row.name}</strong>
          <span>{row.confirmed ? row.headline || "No line yet. Open it to add one." : "Open it and say how you use it."}</span>
          {twice.has(`${row.name}|${row.domain}`) && <small>Record {row.propId.slice(-8)}</small>}</span>
        <span className={styles.resultLevel}>{relationshipLabel(row)}</span>
      </a>
    </li>)}</ul>
    {!complete && <button type="button" className="secondary-action" disabled={loading} onClick={onLoadMore}>{loading ? "Loading…" : "Show more tools"}</button>}
  </>;
}

function RelatedRelationships({ propId }: { propId: Id<"props"> }) {
  const { results, status, loadMore } = usePaginatedQuery(api.inventory.related, { propId }, { initialNumItems: 25 });
  if (status === "LoadingFirstPage") return <p role="status">Checking other records for this product…</p>;
  if (status === "Exhausted" && results.length < 2) return null;
  return <div className={styles.source}>
    <label>Relationship record
      <select value={propId} onChange={event => openRelationship(event.target.value)}>
        {!results.some(row => row.propId === propId) && <option value={propId}>Selected record {propId.slice(-8)}</option>}
        {results.map(row => <option key={row.propId} value={row.propId}>{relationshipLabel(row)} · {row.headline || "No explanation recorded"} · Record {row.propId.slice(-8)}</option>)}
      </select>
    </label>
    <p>These records keep separate decisions and evidence. Selecting one does not merge or confirm them.</p>
    {status !== "Exhausted" && <button type="button" className="secondary-action" disabled={status === "LoadingMore"} onClick={() => loadMore(25)}>Check more records for this product</button>}
  </div>;
}

export function RelationshipFocus({ name, label, children }: { name: string; label: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section className={styles.focus} aria-labelledby="relationship-title">
    <a href="#private-collection-title" className="text-link">← Back to my collection</a>
    <p className="onboarding-kicker">ONLY YOU SEE THIS / {label}</p>
    <h2 ref={heading} tabIndex={-1} id="relationship-title">{name}</h2>
    <p>Change anything and save. Your page shows it once you preview and share again.</p>
    {children}
  </section>;
}

function SelectedRelationship({ propId, brandEnrichmentAvailable }: { propId: string; brandEnrichmentAvailable: boolean }) {
  const item = useQuery(api.inventory.detail, { propId });
  const save = useMutation(api.inventory.save);
  if (item === undefined) return <ProductCardSkeleton label="Opening your tool…" log="RELATIONSHIP · LOADING" />;
  if (item === null) return <div role="status"><p>This tool isn’t in your collection.</p><a href="#private-collection-title">Back to my collection</a></div>;
  return <RelationshipFocus name={item.product.name} label={item.prop.confirmedAt || item.prop.visibility !== "DRAFT" ? "Saved tool" : "Needs your decision"}>
    <RelatedRelationships propId={item.prop._id} />
    <PrivateMeasurements propId={item.prop._id} />
    <SavedRelationshipPreview item={item} initiallyOpen={item.product.slug === "github"} />
    {item.prop.visibility === "DRAFT" && !item.prop.confirmedAt && <p>Not sure this belongs? <a href="#private-collection-title">Leave it as an undecided discovery</a>. Opening or leaving this record does not confirm use.</p>}
    <InventoryDetails item={item} onSave={save} brandEnrichmentAvailable={brandEnrichmentAvailable} focused />
  </RelationshipFocus>;
}

/** Found tools waiting for an answer and packets of evidence: for people who bring in accounts and files. */
export function CollectionIntake() {
  const importPacket = useMutation(api.retainedEvidence.importPacket);
  return <>
    <details className={styles.intake}><summary>Tools found in your accounts</summary><DiscoveryReview /></details>
    <RetainedEvidenceIntake onImport={packet => importPacket({ packet })} />
  </>;
}

export function OwnerCollection({ brandEnrichmentAvailable = false, children }: { brandEnrichmentAvailable?: boolean; children?: ReactNode }) {
  const selected = useSyncExternalStore(subscribeRelationship, relationshipFromHash, () => "");
  const inventory = usePaginatedQuery(api.inventory.locator, {}, { initialNumItems: 25 });
  return <section className={styles.inventory} data-collection aria-labelledby="private-collection-title">
    <h2 id="private-collection-title">My collection</h2>
    {!selected && <p>Open a tool to change how you use it, its line, or who put you on it. Only you see this list.</p>}
    {selected ? <SelectedRelationship key={selected} propId={selected} brandEnrichmentAvailable={brandEnrichmentAvailable} /> : <>
      <RelationshipFinder records={inventory.results} complete={inventory.status === "Exhausted"} loading={inventory.status === "LoadingFirstPage" || inventory.status === "LoadingMore"} onLoadMore={() => inventory.loadMore(25)} />
      {children}
    </>}
  </section>;
}
