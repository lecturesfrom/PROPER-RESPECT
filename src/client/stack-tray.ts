import { LINES_TO_SHARE } from "./setup-steps";
import { suggestedHeadline } from "@/src/domain/suggested-headline";
import { DEFAULT_STACK_LEVEL, levelStatus, RELATIONSHIP_LEVELS, type RelationshipLevel, type RelationshipStatus } from "@/src/domain/relationship-level";

export type TrayStatus = RelationshipStatus;

export const TRAY_LEVELS = RELATIONSHIP_LEVELS;

/**
 * What the owner chose for one tool. A level always travels with the status it implies. A list
 * saved before levels existed holds a status alone, so no level is chosen for it until the owner picks one.
 */
export type TrayChoice = Readonly<{ status: TrayStatus; level?: RelationshipLevel; /** What it does for them, in their words. */ use?: string }>;

export function levelChoice(level: RelationshipLevel): TrayChoice {
  return { status: levelStatus(level), level };
}

// Matches MAX_STACK_PICKS in convex/stack.ts, which refuses anything larger.
export const TRAY_LIMIT = 100;
// normalizeProductName in convex/manualProducts.ts refuses a longer name, and one refusal fails the whole save.
export const TYPED_NAME_MAX = 160;

export type TrayEntry = Readonly<{ slug: string; name: string; domain: string }>;

/**
 * What the server would make of a typed name and website: a directory product, the owner's own
 * product (one per normalized name and website domain, "" without a website), or a refusal.
 */
export type TypedResolution =
  | Readonly<{ kind: "directory"; entry: TrayEntry }>
  | Readonly<{ kind: "typed"; domain: string }>
  | Readonly<{ kind: "refused"; message: string }>;

export type TrayItem =
  | (Readonly<{ key: string; kind: "directory"; slug: string; name: string; domain: string }> & TrayChoice)
  | (Readonly<{ key: string; kind: "typed"; name: string; website?: string }> & TrayChoice);

export type TrayAdded = Readonly<{ added: number; alreadySaved: number; alreadyListed: number; overLimit: number; /** Of a list added at once, how many joined by the name typed. */ byName?: number }>;

export type SavedSummary = Readonly<{ saved: number; created: number; confirmed: number; unchanged: number; /** How many of them were saved with no line. */ withoutLine?: number }>;

export type Tray = Readonly<{
  items: readonly TrayItem[];
  lastAdded: TrayAdded | null;
  saved: SavedSummary | null;
}>;

/** What the server did with each pick, in the order they were sent. A tool saved before stays as it was. */
export type SavedResult = Readonly<{ created: number; confirmed: number; unchanged: number; items?: readonly Readonly<{ outcome: string }>[] }>;

export type TrayAction =
  | { type: "addMany"; picks: readonly ListPick[]; held: readonly string[] }
  | { type: "addEntry"; entry: TrayEntry; held: readonly string[] }
  | { type: "addTyped"; name: string; website?: string; resolution: Exclude<TypedResolution, { kind: "refused" }>; held: readonly string[] }
  | { type: "restore"; picks: readonly RestoredPick[]; held: readonly string[] }
  | { type: "setLevel"; key: string; level: RelationshipLevel }
  | { type: "setUse"; key: string; use: string }
  | { type: "remove"; key: string }
  | { type: "saved"; result: SavedResult };

/** One tool from a list typed or pasted all at once: "Notion, Figma, Spotify". */
export type ListPick = Readonly<{ kind: "directory"; entry: TrayEntry }> | Readonly<{ kind: "typed"; name: string; domain: string }>;

export type StackPick =
  | { kind: "directory"; slug: string; status: TrayStatus; level?: RelationshipLevel; use?: string }
  | { kind: "typed"; name: string; website?: string; status: TrayStatus; level?: RelationshipLevel; use?: string };

/** A pick as the server saves it: the line its owner read on the list in place of the words it was made from. */
export type SavePick = StackPick extends infer Pick ? Pick extends StackPick ? Omit<Pick, "use"> & { headline?: string } : never : never;

/** A stored pick resolved again against the directory, ready to rejoin the tray with its choice. */
export type RestoredPick =
  | (Readonly<{ kind: "directory"; entry: TrayEntry }> & TrayChoice)
  | (Readonly<{ kind: "typed"; name: string; website?: string; domain: string }> & TrayChoice);

// Before the directory loads nothing can say which product a typed name is, and two
// spellings of one tool would both join the list and fail the whole save.
export type DirectoryLoad = "loading" | "failed";

/** A failed load never recovers on its own, so it must not offer anything that needs the list. */
export function directoryNote(load: DirectoryLoad) {
  return load === "failed" ? "The product list did not load. Reload the page to try again." : "Loading the product list…";
}

export function resolveTypedWhenReady(resolver: ((name: string, website?: string) => TypedResolution) | null,
  name: string, website?: string, load: DirectoryLoad = "loading"): TypedResolution {
  if (resolver) return resolver(name, website);
  return { kind: "refused", message: load === "failed" ? directoryNote("failed") : "The product list is still loading. Add this tool again in a moment." };
}

export const emptyTray: Tray = { items: [], lastAdded: null, saved: null };

// Collapses whitespace like normalizeProductName in convex/manualProducts.ts, so a pasted
// non-breaking space keys the same product the server sees.
function typedName(name: string) {
  return name.trim().replace(/\s+/g, " ");
}

/** The longest text the search box takes: room for a full list of the longest names. */
export const LIST_TEXT_MAX = TRAY_LIMIT * (TYPED_NAME_MAX + 2);
export const LIST_TOO_LONG = "That list is too long to add in one go. Paste part of it, then the rest.";
const LIST_BREAKS = /[,;\n\r\t\u2022]+/;
/** A line of a pasted list can start with its own bullet or number: "- Figma", "3. Figma". */
const LIST_MARKER = /^(?:[-*\u2013\u2014]\s+|\d{1,3}[.)]\s+)/;

/** The names in a typed or pasted list, once each, in order. Text without a comma, semicolon, tab or new line is one name, not a list. */
export function listedNames(text: string): string[] {
  if (!LIST_BREAKS.test(text)) return [];
  const names = text.split(LIST_BREAKS).map(part => typedName(part.trim().replace(LIST_MARKER, ""))).filter(name => name && name.length <= TYPED_NAME_MAX);
  const spellings = names.map(name => name.toLowerCase());
  return names.filter((_, index) => spellings.indexOf(spellings[index]) === index);
}

/**
 * The search box after a list is pasted over its selected text: the list on one line, a comma between it and what stays.
 * Undefined when the text is not a list, so the browser pastes it as it is.
 */
export function pasteList(current: string, start: number, end: number, text: string): string | undefined {
  const names = listedNames(text);
  // One name repeated on two lines is still a list: the box would drop the line break and run them together.
  if (names.length === 0 || (names.length === 1 && !/[\r\n]/.test(text.trim()))) return undefined;
  const kept = [current.slice(0, start), current.slice(end)].map(part => part.trim().replace(/^[,;\s]+|[,;\s]+$/g, ""));
  return [kept[0], names.join(", "), kept[1]].filter(Boolean).join(", ");
}

function choiceOf(choice: TrayChoice): TrayChoice {
  return { ...(choice.level ? levelChoice(choice.level) : { status: choice.status }), ...(choice.use?.trim() ? { use: choice.use } : {}) };
}

/** The longest answer to "I use it to". */
export const TRAY_USE_MAX = 120;
/** Someone who writes a whole sentence gets their sentence. https://regex101.com/?regex=%5E%28I%7CMy%7CWe%7COur%29%5Cb&testString=I%20live%20in%20it */
const OWN_SENTENCE = /^(I|My|We|Our)\b/;

/** What finishes the question on a tool's row: "I use it to", in the tense its level says. */
export function sentenceStart(item: TrayChoice): string {
  if (item.level === "TESTING" || item.status === "TESTING") return "I'm testing it to";
  return item.status === "ARCHIVED" ? "I used it to" : "I use it to";
}

/** The line a tool's card will show, from their level and their words. Nothing typed, no line. */
export function trayLine(item: Pick<TrayItem, "name" | "level" | "status" | "use">): string {
  const words = (item.use ?? "").trim().replace(/\s+/g, " ").replace(/^to(\s+|$)/i, "").replace(/[.\s]+$/, "");
  if (!words) return "";
  if (OWN_SENTENCE.test(words)) return `${words}.`;
  // "Take notes" reads on in the middle of a sentence; "LinkedIn posts" and "SEO" keep their capitals.
  const [first] = words.split(" ");
  const rest = first.slice(1);
  const use = rest === rest.toLowerCase() ? words[0].toLowerCase() + words.slice(1) : words;
  const written = (uses: string[]) => suggestedHeadline({ productName: item.name, level: item.level, status: item.status, uses });
  const line = written([use]);
  // A very long name leaves no room for what they wrote. The card names the tool anyway, so their words stay.
  return line === written([]) ? `${sentenceStart(item)} ${use}.` : line;
}

function directoryItem(entry: TrayEntry, choice = levelChoice(DEFAULT_STACK_LEVEL)): TrayItem {
  return { key: `directory:${entry.slug}`, kind: "directory", slug: entry.slug, name: entry.name, domain: entry.domain, ...choiceOf(choice) };
}

function typedItem(name: string, website: string | undefined, domain: string, choice = levelChoice(DEFAULT_STACK_LEVEL)): TrayItem {
  const trimmed = website?.trim();
  return { key: `typed:${JSON.stringify([name.toLowerCase(), domain])}`, kind: "typed", name, ...(trimmed ? { website: trimmed } : {}), ...choiceOf(choice) };
}

function add(tray: Tray, candidates: readonly TrayItem[], held: readonly string[], fromList = false): Tray {
  const heldSlugs = new Set(held);
  const result = candidates.reduce((next, candidate) => {
    if (candidate.kind === "directory" && heldSlugs.has(candidate.slug)) return { ...next, alreadySaved: next.alreadySaved + 1 };
    if (next.items.some(item => item.key === candidate.key)) return { ...next, alreadyListed: next.alreadyListed + 1 };
    if (next.items.length >= TRAY_LIMIT) return { ...next, overLimit: next.overLimit + 1 };
    return { ...next, items: [...next.items, candidate], added: next.added + 1, byName: next.byName + (candidate.kind === "typed" ? 1 : 0) };
  }, { items: tray.items, added: 0, alreadySaved: 0, alreadyListed: 0, overLimit: 0, byName: 0 });
  const { items, byName, ...counts } = result;
  // One tool added by name had its name checked in the form; a list's names did not.
  const lastAdded: TrayAdded = { ...counts, ...(fromList && byName ? { byName } : {}) };
  return { items, lastAdded, saved: lastAdded.added > 0 ? null : tray.saved };
}

type Handlers = { [Type in TrayAction["type"]]: (tray: Tray, action: Extract<TrayAction, { type: Type }>) => Tray };

const handlers: Handlers = {
  addMany: (tray, action) => add(tray, action.picks.map(pick => pick.kind === "directory" ? directoryItem(pick.entry) : typedItem(pick.name, undefined, pick.domain)), action.held, true),
  addEntry: (tray, action) => add(tray, [directoryItem(action.entry)], action.held),
  addTyped: (tray, action) => {
    // A typed pick the server would resolve to a directory product joins as that
    // entry, so it is counted as saved or listed instead of saved twice.
    if (action.resolution.kind === "directory") return add(tray, [directoryItem(action.resolution.entry)], action.held);
    const name = typedName(action.name);
    return name && name.length <= TYPED_NAME_MAX ? add(tray, [typedItem(name, action.website, action.resolution.domain)], action.held) : tray;
  },
  restore: (tray, action) => add(tray, action.picks.flatMap((pick): TrayItem[] => {
    if (pick.kind === "directory") return [directoryItem(pick.entry, pick)];
    const name = typedName(pick.name);
    return name && name.length <= TYPED_NAME_MAX ? [typedItem(name, pick.website, pick.domain, pick)] : [];
  }), action.held),
  setLevel: (tray, action) => ({
    ...tray,
    items: tray.items.map(item => item.key === action.key ? { ...item, ...levelChoice(action.level) } : item),
  }),
  setUse: (tray, action) => ({
    ...tray,
    items: tray.items.map(item => item.key === action.key ? { ...item, use: action.use.slice(0, TRAY_USE_MAX) || undefined } : item),
  }),
  remove: (tray, action) => ({ ...tray, items: tray.items.filter(item => item.key !== action.key), lastAdded: null }),
  saved: (tray, { result: { created, confirmed, unchanged, items } }) => ({
    items: [], lastAdded: null,
    saved: {
      saved: created + confirmed + unchanged, created, confirmed, unchanged,
      withoutLine: tray.items.filter((item, index) => !trayLine(item) && items?.[index]?.outcome !== "UNCHANGED").length,
    },
  }),
};

export function trayReducer(tray: Tray, action: TrayAction): Tray {
  return (handlers[action.type] as (tray: Tray, action: TrayAction) => Tray)(tray, action);
}

export function trayPicks(tray: Tray): StackPick[] {
  return tray.items.map(item => {
    const choice = choiceOf(item);
    return item.kind === "directory"
      ? { kind: "directory", slug: item.slug, ...choice }
      : { kind: "typed", name: item.name, ...(item.website ? { website: item.website } : {}), ...choice };
  });
}

export function savePicks(tray: Tray): SavePick[] {
  const lines = tray.items.map(trayLine);
  return trayPicks(tray).map((pick, index) => {
    const { use, ...saved } = pick;
    return use && lines[index] ? { ...saved, headline: lines[index] } : saved;
  });
}

export type SaveAttempt = Readonly<{ body: string; operationId: string }>;

/** A retry of the same picks, in the same order, reuses its operation; any change starts a new one. */
export function saveAttempt(previous: SaveAttempt | null, picks: readonly SavePick[], newId: () => string): SaveAttempt {
  const body = JSON.stringify(picks);
  return previous?.body === body ? previous : { body, operationId: newId() };
}

/** The option an arrow key makes active among `count` options; a negative `current` means none is active yet. */
export function nextActiveOption(current: number, step: 1 | -1, count: number): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return step === 1 ? 0 : count - 1;
  return (current + step + count) % count;
}

export function saveButtonLabel(count: number) {
  return `Save ${count} tool${count === 1 ? "" : "s"} privately`;
}

export function signInToSaveLabel(count: number) {
  if (count === 0) return "Sign in to save your list";
  return `Sign in to save ${count} tool${count === 1 ? "" : "s"}`;
}

export function savedMessage(summary: SavedSummary) {
  // An unchanged tool may already be public, so the message speaks only for this save.
  const fresh = summary.created + summary.confirmed;
  const parts = [fresh ? `Saved ${fresh} tool${fresh === 1 ? "" : "s"} privately.` : "No new tools were saved.", "This save made nothing public."];
  if (summary.confirmed) parts.push(`${summary.confirmed} discover${summary.confirmed === 1 ? "y was" : "ies were"} confirmed.`);
  if (summary.unchanged) parts.push(`${summary.unchanged} already in your collection ${summary.unchanged === 1 ? "was left as it is" : "were left as they are"}, public or private.`);
  return parts.join(" ");
}

export function addedMessage(added: TrayAdded) {
  const parts: string[] = [];
  if (added.added) parts.push(`Added ${added.added} to your list.`);
  if (added.alreadySaved) parts.push(`${added.alreadySaved} already saved.`);
  if (added.alreadyListed) parts.push(`${added.alreadyListed} already in your list.`);
  if (added.byName) parts.push(`${added.byName} ${added.byName === 1 ? "isn't" : "aren't"} in our product list, so ${added.byName === 1 ? "its card shows" : "their cards show"} the name as you typed it.`);
  if (added.overLimit) parts.push(`Your list holds ${TRAY_LIMIT} tools. Save these first, then add the rest.`);
  return parts.join(" ");
}

/**
 * Where "Next" leads after a save. A tool saved with no line is waiting in the walkthrough. When every tool came with its
 * line, or the save added nothing, the walkthrough may have nothing to ask and no section on the page, so the next step is sharing.
 * So it is once enough of them have a line to make a page: the rest can wait until there is one. A page with no address
 * can't be shared yet, so someone without one is sent to pick it instead of to a share step that would send them back.
 */
export function savedNextStep(summary: SavedSummary, needsAddress = false): { href: string; label: string } {
  const added = summary.created + summary.confirmed;
  return added > 0 && summary.withoutLine !== 0 && !(summary.withoutLine !== undefined && added - summary.withoutLine >= LINES_TO_SHARE)
    ? { href: "#walkthrough", label: "Next: go through your tools one at a time" }
    : needsAddress ? { href: "#collection-profile", label: "Next: pick your page address" } : { href: "#share-all", label: "Next: share your page" };
}
