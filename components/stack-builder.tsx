"use client";

import { useEffect, useId, useReducer, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { useMutation } from "convex/react";
import { SignInButton } from "@clerk/nextjs";
import { makeFunctionReference } from "convex/server";
import type { SaveSelectionResult } from "@/convex/stack";
import {
  addedMessage, emptyTray, directoryNote, LIST_TEXT_MAX, LIST_TOO_LONG, listedNames, nextActiveOption, pasteList, resolveTypedWhenReady, saveAttempt, saveButtonLabel, savedMessage, savedNextStep, signInToSaveLabel, TRAY_LEVELS, TYPED_NAME_MAX, savePicks, trayReducer,
  type DirectoryLoad, type SaveAttempt, type SavePick, type TrayEntry, type TypedResolution,
  trayLine, TRAY_USE_MAX, sentenceStart,
} from "@/src/client/stack-tray";
import { levelDefinition, statusFallbackLabel, type RelationshipLevel } from "@/src/domain/relationship-level";
import { readPendingStack, restorablePicks, writePendingStack } from "@/src/client/pending-stack";
import { firstResultReturnUrl } from "@/src/client/first-result-intent";
import styles from "./stack-builder.module.css";
import { errorMessage } from "@/src/domain/user-error";
import { ToolMark } from "./tool-mark";

type DirectoryModule = typeof import("@/src/domain/product-directory") & typeof import("@/src/client/typed-pick");
type SaveArgs = { operationId: string; picks: SavePick[] };
type SaveResult = Pick<SaveSelectionResult, "created" | "confirmed" | "unchanged"> & Partial<Pick<SaveSelectionResult, "items">>;

// convex/_generated/api is regenerated only against a deployment, so this names the function directly.
const saveSelection = makeFunctionReference<"mutation", SaveArgs, SaveSelectionResult>("stack:saveSelection");

const RESULT_LIMIT = 8;

type EntryState = "available" | "saved" | "listed";

type Option =
  | { kind: "entry"; entry: TrayEntry; state: EntryState }
  | { kind: "typed"; name: string }
  | { kind: "list"; names: readonly string[] };

const STATE_NOTES: Record<Exclude<EntryState, "available">, string> = { saved: "Already saved", listed: "In your list" };

function entryState(slug: string, held: ReadonlySet<string>, listed: ReadonlySet<string>): EntryState {
  if (held.has(slug)) return "saved";
  return listed.has(`directory:${slug}`) ? "listed" : "available";
}

function resolve(directory: DirectoryModule | null, load: DirectoryLoad, name: string, website?: string): TypedResolution {
  return resolveTypedWhenReady(directory && directory.resolveTypedPick, name, website, load);
}

/**
 * Who is building the list. Before sign-in nothing is sent anywhere: the list lives in
 * this tab and its save button opens sign-in. "checking" is the moment before the
 * session is known, when the list can already be built but not yet saved.
 */
export type StackPickerMode =
  | Readonly<{ kind: "signed-out" }>
  | Readonly<{ kind: "checking" }>
  | Readonly<{ kind: "signed-in"; held: readonly string[]; /** They have no page address yet. */ needsAddress?: boolean }>;

type BuilderMode =
  | Exclude<StackPickerMode, { kind: "signed-in" }>
  | Readonly<{ kind: "signed-in"; held: readonly string[]; needsAddress?: boolean; onSave: (args: SaveArgs) => Promise<SaveResult> }>;

const NOTHING_HELD: readonly string[] = [];

export function StackPicker({ mode }: { mode: StackPickerMode }) {
  return mode.kind === "signed-in" ? <SavingStackPicker held={mode.held} needsAddress={mode.needsAddress} /> : <StackBuilder mode={mode} />;
}

function SavingStackPicker({ held, needsAddress }: { held: readonly string[]; needsAddress?: boolean }) {
  const save = useMutation(saveSelection);
  return <StackBuilder mode={{ kind: "signed-in", held, needsAddress, onSave: save }} />;
}

/** Past this many tools the save button would be screens away, so it stays at the foot of the screen. */
const LONG_LIST = 4;

export function StackBuilder({ mode }: { mode: BuilderMode }) {
  const held = mode.kind === "signed-in" ? mode.held : NOTHING_HELD;
  const ids = useId();
  const [directory, setDirectory] = useState<DirectoryModule | null>(null);
  const [directoryFailed, setDirectoryFailed] = useState(false);
  const [tray, dispatch] = useReducer(trayReducer, emptyTray);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [typedOpen, setTypedOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [restored, setRestored] = useState(false);
  const attempt = useRef<SaveAttempt | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const trayList = useRef<HTMLUListElement>(null);
  const nextStep = useRef<HTMLAnchorElement>(null);
  const typedName = useRef<HTMLInputElement>(null);
  const focusSave = useRef(false);

  const restoreInto = useRef({ held, signedIn: mode.kind === "signed-in" });
  useEffect(() => { restoreInto.current = { held, signedIn: mode.kind === "signed-in" }; });

  // The stored list comes back once the directory can drop unknown products, and is
  // written again only after that, so the first empty render never erases it.
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const [entries, typed] = await Promise.all([import("@/src/domain/product-directory"), import("@/src/client/typed-pick")]);
        if (!current) return;
        setDirectory({ ...entries, ...typed });
        const picks = restorablePicks(readPendingStack(), { entry: entries.directoryEntry, resolveTypedPick: typed.resolveTypedPick });
        if (picks.length) {
          dispatch({ type: "restore", picks, held: restoreInto.current.held });
          focusSave.current = restoreInto.current.signedIn;
        }
        setRestored(true);
      } catch {
        if (current) setDirectoryFailed(true);
      }
    })();
    return () => { current = false; };
  }, []);

  const signedIn = mode.kind === "signed-in";
  useEffect(() => {
    if (restored) writePendingStack(tray, signedIn);
  }, [restored, tray, signedIn]);

  useEffect(() => {
    if (!focusSave.current) return;
    // The request is spent on the restore itself, even when everything restored was already saved.
    focusSave.current = false;
    if (tray.items.length) saveButton.current?.focus();
  }, [tray]);

  const load: DirectoryLoad = directoryFailed ? "failed" : "loading";
  const heldSlugs = new Set(held);
  const listedKeys = new Set(tray.items.map(item => item.key));
  const trimmed = query.trim().replace(/[\s,;]+$/, "");
  // "Notion, Figma, Spotify" is a list: one option adds every tool in it.
  const names = listedNames(trimmed);
  const isList = names.length > 1;
  const found: TrayEntry[] = trimmed && !isList ? (directory?.searchDirectory(trimmed, RESULT_LIMIT) ?? []) : [];
  const typed = trimmed && !isList ? resolve(directory, load, trimmed) : null;
  const resolvedEntry = typed?.kind === "directory" && !found.some(entry => entry.slug === typed.entry.slug) ? [typed.entry] : [];
  const options: Option[] = isList ? (directory ? [{ kind: "list", names }] : []) : [
    ...[...found, ...resolvedEntry].map((entry): Option => ({
      kind: "entry", entry: { slug: entry.slug, name: entry.name, domain: entry.domain },
      state: entryState(entry.slug, heldSlugs, listedKeys),
    })),
    ...(typed?.kind === "typed" ? [{ kind: "typed", name: trimmed } as const] : []),
  ];
  const expanded = open && options.length > 0;
  const optionId = (index: number) => `${ids}-option-${index}`;

  useEffect(() => {
    if (expanded && active >= 0) document.getElementById(`${ids}-option-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [expanded, active, ids]);

  function choose(option: Option) {
    if (option.kind === "entry" && option.state !== "available") return;
    setQuery("");
    setActive(-1);
    setError("");
    if (option.kind === "list") {
      if (directory) dispatch({ type: "addMany", picks: option.names.map(name => directory.resolveListedName(name)), held });
      search.current?.focus();
      return;
    }
    if (option.kind === "typed") {
      // What was typed to search is rarely the product's name as its card should show it ("davinci resolve"), so the
      // name opens for the owner to check before it joins the list. Nothing is rewritten for them.
      // The form has to be on screen before its name field can take focus.
      flushSync(() => { setOpen(false); setTypedOpen(true); });
      if (typedName.current) {
        // A website typed into the form earlier belongs to whatever was being added then, not to this pick.
        typedName.current.form?.reset();
        typedName.current.value = option.name;
        typedName.current.focus();
        typedName.current.select();
      }
      return;
    }
    dispatch({ type: "addEntry", entry: option.entry, held });
    search.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!options.length) return;
      event.preventDefault();
      setOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(index => nextActiveOption(index, step, options.length));
    } else if (event.key === "Enter" && expanded) {
      event.preventDefault();
      const option = options[active < 0 ? 0 : active];
      if (option) choose(option);
    } else if (event.key === "Escape") {
      setOpen(false);
      setActive(-1);
    }
  }

  // A one-line box drops the line breaks of a pasted list, which would run its names together, so they become commas.
  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const { value, selectionStart, selectionEnd } = event.currentTarget;
    const list = pasteList(value, selectionStart ?? value.length, selectionEnd ?? value.length, event.clipboardData.getData("text"));
    if (!list) return;
    event.preventDefault();
    // Cutting it to fit could cut a name in half, so a list that long is left out whole.
    if (list.length > LIST_TEXT_MAX) return setError(LIST_TOO_LONG);
    setError("");
    setQuery(list);
    setOpen(true);
    setActive(-1);
  }

  function addTyped(form: HTMLFormElement) {
    const data = new FormData(form);
    const name = String(data.get("name") ?? "");
    const website = String(data.get("website") ?? "");
    const resolution = resolve(directory, load, name, website);
    if (resolution.kind === "refused") {
      setError(resolution.message);
      return;
    }
    setError("");
    dispatch({ type: "addTyped", name, website, resolution, held });
    form.reset();
    search.current?.focus();
  }

  // Enter moves down the list, so a whole list can be filled in without leaving the keyboard.
  useShortcut("enter", () => {
    const inputs = [...trayList.current?.querySelectorAll<HTMLInputElement>("[data-use]") ?? []];
    (inputs[inputs.findIndex(input => input === document.activeElement) + 1] ?? saveButton.current)?.focus();
  }, { allowInInput: true, description: "Next tool", when: () => document.activeElement?.matches("[data-use]") === true });

  async function saveTray(onSave: (args: SaveArgs) => Promise<SaveResult>) {
    const picks = savePicks(tray);
    attempt.current = saveAttempt(attempt.current, picks, () => crypto.randomUUID());
    setSaving(true);
    setError("");
    try {
      const result = await onSave({ operationId: attempt.current.operationId, picks });
      // The save button leaves with the list it saved, so focus moves on to the step that takes its place.
      flushSync(() => dispatch({ type: "saved", result }));
      nextStep.current?.focus();
      attempt.current = null;
    } catch (reason) {
      setError(errorMessage(reason, "Your tools were not saved. Your list is unchanged; you can retry."));
    } finally {
      setSaving(false);
    }
  }

  const savedStatus = tray.saved ? savedMessage(tray.saved) : "";
  const status = tray.lastAdded ? addedMessage(tray.lastAdded) : savedStatus;

  return <section id="build-stack" className={`onboarding-panel ${styles.builder}`} aria-labelledby={`${ids}-title`}>
    <p className="onboarding-kicker">YOUR STACK / PRIVATE FIRST</p>
    <h2 id={`${ids}-title`}>Build your stack</h2>
    <p className={styles.lede}>Search for a tool, or type or paste your whole list at once. Everything saves privately; sharing is a separate step.</p>

    <fieldset className={styles.controls} disabled={saving}>
      <legend className="visually-hidden">Your tools</legend>
      <label className={styles.searchLabel} htmlFor={`${ids}-search`}>Search products</label>
      <div className={styles.combo}>
        <input ref={search} id={`${ids}-search`} className={styles.search} type="text" role="combobox" autoComplete="off"
          aria-expanded={expanded} aria-controls={`${ids}-results`} aria-autocomplete="list"
          aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
          placeholder="Notion, Figma, Spotify" value={query} maxLength={LIST_TEXT_MAX} aria-describedby={`${ids}-how`}
          onChange={event => { setQuery(event.target.value); setOpen(true); setActive(-1); }}
          onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown} onPaste={onPaste} />
        {expanded && <ul id={`${ids}-results`} role="listbox" aria-label="Matching products" className={styles.results}>
          {options.map((option, index) => <li key={option.kind === "entry" ? option.entry.slug : option.kind} id={optionId(index)} role="option"
            aria-selected={index === active} aria-disabled={option.kind === "entry" && option.state !== "available"}
            className={styles.option} onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
            {option.kind === "list" ? <><strong>Add all {option.names.length}</strong><span>{option.names.join(", ")}</span></>
            : option.kind === "entry" ? <>
              <ToolMark name={option.entry.name} slug={option.entry.slug} domain={option.entry.domain} />
              <strong>{option.entry.name}</strong>
              <span>{option.state === "available" ? option.entry.domain : STATE_NOTES[option.state]}</span>
            </> : <><strong>Add “{option.name}”</strong><span>Not in the directory. Check its name, then add it.</span></>}
          </li>)}
        </ul>}
      </div>
      <p id={`${ids}-how`} className={styles.hint}>{directory ? "Several at once? Put a comma between them, or paste a list from your notes." : directoryNote(load)}</p>

      <Collapsible className={styles.typed} open={typedOpen} onOpenChange={setTypedOpen}>
        <CollapsibleTrigger className="collection-disclosure">Add a tool with its website</CollapsibleTrigger>
        <CollapsiblePanel keepMounted>
          <p className={styles.hint}>Write the name the way it should read on your card. Its website is optional.</p>
          <form className="form-grid" onSubmit={event => { event.preventDefault(); addTyped(event.currentTarget); }}>
            <label>Tool name<input ref={typedName} name="name" maxLength={TYPED_NAME_MAX} required autoComplete="off" /></label>
            <label>Website (optional)<input name="website" inputMode="url" placeholder="product.com" autoComplete="off" /></label>
            <div className="action-row full"><button type="submit" className="secondary-action">Add to list</button></div>
          </form>
        </CollapsiblePanel>
      </Collapsible>

      {(tray.items.length > 0 || !signedIn) && <h3 className={styles.trayTitle} id={`${ids}-tray`}>Your list ({tray.items.length})</h3>}
      {tray.items.length === 0 && !signedIn && <p className={styles.hint}>Nothing picked yet.</p>}
      {tray.items.length > 0 && <p className={styles.hint}>Finish the sentence for each one and its card is ready. Leave any blank and come back to it.</p>}
      {tray.items.length > 0 && <ul ref={trayList} className={styles.tray} aria-labelledby={`${ids}-tray`}>
        {tray.items.map((item, index) => {
          const definition = item.level ? levelDefinition(item.level) : "Choose how often you use it.";
          const line = trayLine(item);
          return <li key={item.key} className={styles.item}>
          <ToolMark name={item.name} {...(item.kind === "directory" ? { slug: item.slug, domain: item.domain } : {})} />
          <span className={styles.itemName}><strong>{item.name}</strong><small>{item.kind === "directory" ? item.domain : (item.website ?? "Added by name")}</small></span>
          <span className={styles.choice}>
            <select aria-label={`How you use ${item.name}`} aria-describedby={`${ids}-level-${index}`} title={definition} value={item.level ?? ""}
              onChange={event => dispatch({ type: "setLevel", key: item.key, level: event.target.value as RelationshipLevel })}>
              {!item.level && <option value="" disabled>{statusFallbackLabel(item.status)}</option>}
              {TRAY_LEVELS.map(option => <option key={option.key} value={option.key} title={option.definition}>{option.label}</option>)}
            </select>
            <small id={`${ids}-level-${index}`}>{definition}</small>
          </span>
          <button type="button" className={styles.remove} aria-label={`Remove ${item.name}`}
            onClick={() => { dispatch({ type: "remove", key: item.key }); search.current?.focus(); }}>Remove</button>
          <label className={styles.use}><span>{sentenceStart(item)}</span>
            <input data-use value={item.use ?? ""} maxLength={TRAY_USE_MAX} placeholder={index === 0 ? "take notes" : ""} autoComplete="off" enterKeyHint="next"
              aria-label={`${sentenceStart(item)}, for ${item.name} (optional)`} aria-describedby={line ? `${ids}-line-${index}` : undefined}
              onChange={event => dispatch({ type: "setUse", key: item.key, use: event.target.value })} /></label>
          {line && <p id={`${ids}-line-${index}`} className={styles.line}>Its card says: <strong>{line}</strong></p>}
        </li>;
        })}
      </ul>}
    </fieldset>

    <div className={`action-row ${tray.items.length > LONG_LIST ? styles.save : ""}`}>
      {mode.kind === "signed-in" ? <>
        {tray.items.length > 0 && <button ref={saveButton} type="button" className="primary-action" disabled={saving} onClick={() => void saveTray(mode.onSave)}>
          {saving ? "Saving…" : saveButtonLabel(tray.items.length)}
        </button>}
        {tray.saved && tray.items.length === 0 && <a ref={nextStep} className={`primary-action ${styles.next}`} href={savedNextStep(tray.saved, mode.needsAddress).href}>{savedNextStep(tray.saved, mode.needsAddress).label}</a>}
      </> : mode.kind === "signed-out" ? <SignInButton mode="modal" forceRedirectUrl={firstResultReturnUrl(null)} signUpForceRedirectUrl={firstResultReturnUrl(null)}>
        <button ref={saveButton} type="button" className="primary-action" disabled={tray.items.length === 0}>{signInToSaveLabel(tray.items.length)}</button>
      </SignInButton> : <button type="button" className="primary-action" disabled>Checking your session…</button>}
    </div>
    {mode.kind !== "signed-in" && <p className={styles.hint}>Your list stays in this browser tab until you sign in. Nothing is saved or shared before then.</p>}
    <p role="status" className={styles.status}>{status}</p>
    <p role="alert" className={styles.error}>{error}</p>
  </section>;
}
