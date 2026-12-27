import { expect, test } from "vitest";
import { canApproveShare, initialShareState, previewSummary, publishedSummary, shareFlow, skippedByReason, skipReasonText, type ShareAllPreview, type ShareEvent, type ShareState } from "./share-all-flow";

const REVISION = 3;
const SHARED = 4;
const BATCH = 100;
const REMAINING = 7;
const preview: ShareAllPreview<string> = {
  profile: "synthetic profile", revision: REVISION, previewHash: "hash-1", sharedCount: SHARED, remainingCount: 0,
  skipped: [{ propId: "prop-bad-link", productName: "Bad Link Tool", reason: "LINK_NEEDS_REVIEW" }],
};

function run(state: ShareState<string>, events: readonly ShareEvent<string>[]) {
  return events.reduce(shareFlow<string>, state);
}

test("a person without a handle starts there and moves on only once one is claimed", () => {
  expect(initialShareState(false)).toEqual({ step: "needsHandle" });
  expect(initialShareState(true)).toEqual({ step: "ready" });
  expect(run(initialShareState(false), [{ type: "preview" }])).toEqual({ step: "needsHandle" });
  expect(run(initialShareState(false), [{ type: "identity", claimed: true }, { type: "preview" }])).toEqual({ step: "previewing" });
});

test("preview, publish and published carry the counts the preview promised", () => {
  const previewed = run(initialShareState(true), [{ type: "preview" }, { type: "previewLoaded", preview, basis: "basis-1" }]);
  expect(previewed).toEqual({ step: "previewed", preview, basis: "basis-1" });
  expect(run(previewed, [{ type: "publish" }])).toEqual({ step: "publishing", preview, basis: "basis-1" });
  expect(run(previewed, [{ type: "publish" }, { type: "published" }])).toEqual({ step: "published", sharedCount: SHARED, remainingCount: 0, updatedCount: 0 });
});

test("a server refusal while previewing or publishing becomes an error that can preview again", () => {
  const refused = run(initialShareState(true), [{ type: "preview" }, { type: "failed", message: "There are no confirmed cards left to share." }]);
  expect(refused).toEqual({ step: "error", message: "There are no confirmed cards left to share." });
  expect(run(refused, [{ type: "preview" }])).toEqual({ step: "previewing" });
  const stale = run(initialShareState(true), [{ type: "preview" }, { type: "previewLoaded", preview, basis: "b" }, { type: "publish" },
    { type: "failed", message: "The sharing preview changed. Open a fresh preview before publishing." }]);
  expect(stale).toEqual({ step: "error", message: "The sharing preview changed. Open a fresh preview before publishing." });
});

test("steps ignore events they do not accept, and losing the handle returns to the handle step", () => {
  const publishing = run(initialShareState(true), [{ type: "preview" }, { type: "previewLoaded", preview, basis: "b" }, { type: "publish" }]);
  expect(run(publishing, [{ type: "preview" }, { type: "identity", claimed: false }])).toBe(publishing);
  expect(run(initialShareState(true), [{ type: "publish" }, { type: "published" }])).toEqual({ step: "ready" });
  expect(run(initialShareState(true), [{ type: "identity", claimed: false }])).toEqual({ step: "needsHandle" });
});

test("the preview summary and skip reasons are plain sentences", () => {
  expect(previewSummary(preview)).toBe("4 cards will be shared. 1 will stay private until you fix it.");
  expect(previewSummary({ sharedCount: BATCH, remainingCount: REMAINING, skipped: [] })).toBe("100 cards will be shared. 7 more remain. Share them in another run after this one.");
  expect(skipReasonText("LINK_NEEDS_REVIEW")).toBe("its saved link is not a public web address. Fix the link in your collection.");
  expect(skipReasonText("NEEDS_A_LINE")).toBe("it has no line yet. Open it in your collection and add what it helps you do.");
  expect(skipReasonText("LINK_TOO_LONG")).toBe("its saved link or link label is too long to publish. Shorten it in your collection.");
  expect(skipReasonText("ALREADY_ON_PAGE_NEEDS_REVIEW")).toBe(
    "your page already shows an older card for this tool that can't be matched to one of yours. Open Choose card by card and tick all of its cards together.");
  expect(skipReasonText("NEEDS_A_LINE", 3)).toBe("they have no line yet. Open each in your collection and add what it helps you do.");
});

test("tools kept private for the same reason are named together, in the order they came", () => {
  expect(skippedByReason([
    { propId: "a", productName: "Clay", reason: "NEEDS_A_LINE" }, { propId: "b", productName: "Bad Link Tool", reason: "LINK_NEEDS_REVIEW" }, { propId: "c", productName: "Slack", reason: "NEEDS_A_LINE" },
  ])).toEqual([{ reason: "NEEDS_A_LINE", names: ["Clay", "Slack"] }, { reason: "LINK_NEEDS_REVIEW", names: ["Bad Link Tool"] }]);
});

test("an edit to a public card, or a new bio, can be approved with nothing new to share", () => {
  const edits = { sharedCount: 0, remainingCount: 0, skipped: [], updatedCount: 2, detailsChanged: true };
  expect(canApproveShare(edits)).toBe(true);
  expect(canApproveShare({ ...edits, updatedCount: 0 })).toBe(true);
  expect(canApproveShare({ ...edits, updatedCount: 0, detailsChanged: false })).toBe(false);
  expect(previewSummary(edits)).toBe("2 cards on your page will show your latest words. Your name, bio or links will be updated.");
  expect(previewSummary({ ...edits, sharedCount: 1, updatedCount: 1, detailsChanged: false })).toBe("1 card will be shared. 1 card on your page will show your latest words.");
});

test("the published line says what happened", () => {
  const published = (sharedCount: number, updatedCount: number, remainingCount = 0) => publishedSummary({ step: "published", sharedCount, updatedCount, remainingCount });
  expect(published(2, 0)).toBe("Shared 2 tools. Your public page is live.");
  expect(published(0, 1)).toBe("Your page is up to date.");
  expect(published(1, 1)).toBe("Shared 1 tool. Your page is up to date. Your public page is live.");
  expect(published(100, 0, 7)).toBe("Shared 100 tools. Your public page is live. 7 more remain; preview again to share them.");
});

test("a preview with nothing to share offers no approval and says so", () => {
  const nothing = { sharedCount: 0, remainingCount: 0, skipped: [] };
  expect(canApproveShare(nothing)).toBe(false);
  expect(previewSummary(nothing)).toBe("Nothing new can be shared.");
  expect(previewSummary({ ...nothing, skipped: preview.skipped })).toBe("Nothing new can be shared. 1 will stay private until you fix it.");
  expect(canApproveShare(preview)).toBe(true);
});
