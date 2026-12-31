import type { SkippedShare } from "@/src/domain/share-all";

export type SkipReason = SkippedShare<string>["reason"];

export type ShareAllPreview<Profile> = Readonly<{
  profile: Profile;
  revision: number;
  previewHash: string;
  sharedCount: number;
  remainingCount: number;
  skipped: readonly { propId: string; productName: string; reason: SkipReason }[];
  /** Cards already on the page that take on the owner's newly saved words. */
  updatedCount?: number;
  /** The name, bio or links on the page change. */
  detailsChanged?: boolean;
  refreshAccounts?: readonly { accountLabel: string }[];
}>;

export type ShareState<Profile> =
  | Readonly<{ step: "needsHandle" }>
  | Readonly<{ step: "ready" }>
  | Readonly<{ step: "previewing" }>
  | Readonly<{ step: "previewed"; preview: ShareAllPreview<Profile>; basis: string }>
  | Readonly<{ step: "publishing"; preview: ShareAllPreview<Profile>; basis: string }>
  | Readonly<{ step: "published"; sharedCount: number; remainingCount: number; updatedCount: number }>
  | Readonly<{ step: "error"; message: string }>;

export type ShareEvent<Profile> =
  | { type: "identity"; claimed: boolean }
  | { type: "preview" }
  | { type: "previewLoaded"; preview: ShareAllPreview<Profile>; basis: string }
  | { type: "publish" }
  | { type: "published" }
  | { type: "failed"; message: string };

export function initialShareState<Profile>(claimed: boolean): ShareState<Profile> {
  return claimed ? { step: "ready" } : { step: "needsHandle" };
}

type Transitions<Profile> = {
  [Step in ShareState<Profile>["step"]]: (state: Extract<ShareState<Profile>, { step: Step }>, event: ShareEvent<Profile>) => ShareState<Profile>;
};

function transitions<Profile>(): Transitions<Profile> {
  const unclaimed = (state: ShareState<Profile>, event: ShareEvent<Profile>) =>
    event.type === "identity" && !event.claimed ? { step: "needsHandle" as const } : state;
  return {
    needsHandle: (state, event) => event.type === "identity" && event.claimed ? { step: "ready" } : state,
    ready: (state, event) => event.type === "preview" ? { step: "previewing" } : unclaimed(state, event),
    previewing: (state, event) => {
      if (event.type === "previewLoaded") return { step: "previewed", preview: event.preview, basis: event.basis };
      if (event.type === "failed") return { step: "error", message: event.message };
      return state;
    },
    previewed: (state, event) => {
      if (event.type === "publish") return { step: "publishing", preview: state.preview, basis: state.basis };
      if (event.type === "preview") return { step: "previewing" };
      return unclaimed(state, event);
    },
    publishing: (state, event) => {
      if (event.type === "published") return { step: "published", sharedCount: state.preview.sharedCount, remainingCount: state.preview.remainingCount, updatedCount: state.preview.updatedCount ?? 0 };
      if (event.type === "failed") return { step: "error", message: event.message };
      return state;
    },
    published: (state, event) => event.type === "preview" ? { step: "previewing" } : unclaimed(state, event),
    error: (state, event) => event.type === "preview" ? { step: "previewing" } : unclaimed(state, event),
  };
}

/** Events a step does not accept leave the state unchanged. */
export function shareFlow<Profile>(state: ShareState<Profile>, event: ShareEvent<Profile>): ShareState<Profile> {
  const step = transitions<Profile>()[state.step] as (state: ShareState<Profile>, event: ShareEvent<Profile>) => ShareState<Profile>;
  return step(state, event);
}

const SKIP_REASONS: Record<SkipReason, { one: string; many: string }> = {
  NEEDS_A_LINE: { one: "it has no line yet. Open it in your collection and add what it helps you do.", many: "they have no line yet. Open each in your collection and add what it helps you do." },
  LINK_NEEDS_REVIEW: { one: "its saved link is not a public web address. Fix the link in your collection.", many: "their saved links are not public web addresses. Fix the links in your collection." },
  LINK_TOO_LONG: { one: "its saved link or link label is too long to publish. Shorten it in your collection.", many: "their saved links or link labels are too long to publish. Shorten them in your collection." },
  ALREADY_ON_PAGE_NEEDS_REVIEW: {
    one: "your page already shows an older card for this tool that can't be matched to one of yours. Open Choose card by card and tick all of its cards together.",
    many: "your page already shows older cards for these tools that can't be matched to yours. Open Choose card by card and tick each tool's cards together.",
  },
};

export function skipReasonText(reason: SkipReason, count = 1) {
  return SKIP_REASONS[reason][count === 1 ? "one" : "many"];
}

type Changes = Pick<ShareAllPreview<unknown>, "sharedCount" | "updatedCount" | "detailsChanged">;

/** The server refuses a share-all that changes nothing, so such a preview has nothing to approve. */
export function canApproveShare(preview: Changes) {
  return preview.sharedCount > 0 || (preview.updatedCount ?? 0) > 0 || preview.detailsChanged === true;
}

export function previewSummary(preview: Changes & Pick<ShareAllPreview<unknown>, "remainingCount" | "skipped">) {
  const { sharedCount, updatedCount = 0 } = preview;
  const parts: string[] = [];
  if (sharedCount) parts.push(`${sharedCount} card${sharedCount === 1 ? "" : "s"} will be shared.`);
  if (updatedCount) parts.push(`${updatedCount} card${updatedCount === 1 ? "" : "s"} on your page will show your latest words.`);
  if (preview.detailsChanged) parts.push("Your name, bio or links will be updated.");
  if (!parts.length) parts.push("Nothing new can be shared.");
  if (preview.remainingCount) parts.push(`${preview.remainingCount} more remain. Share them in another run after this one.`);
  if (preview.skipped.length) parts.push(`${preview.skipped.length} will stay private until you fix ${preview.skipped.length === 1 ? "it" : "them"}.`);
  return parts.join(" ");
}

/** What a publish did, for the line under it. */
export function publishedSummary({ sharedCount, remainingCount, updatedCount }: Extract<ShareState<unknown>, { step: "published" }>) {
  const did = [sharedCount ? `Shared ${sharedCount} tool${sharedCount === 1 ? "" : "s"}.` : "", updatedCount || !sharedCount ? "Your page is up to date." : "", sharedCount ? "Your public page is live." : ""].filter(Boolean).join(" ");
  return remainingCount ? `${did} ${remainingCount} more remain; preview again to share them.` : did;
}

/** The tools a preview keeps private, one line per reason. */
export function skippedByReason(skipped: ShareAllPreview<unknown>["skipped"]) {
  const reasons = [...new Set(skipped.map(card => card.reason))];
  return reasons.map(reason => ({ reason, names: skipped.filter(card => card.reason === reason).map(card => card.productName) }));
}
