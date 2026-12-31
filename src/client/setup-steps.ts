// Where a person is on the way to a live page, from what their collection already holds. Shown at the top of the
// collection so a newcomer sees four steps instead of every control the page has.

export type SetupProgress = Readonly<{
  /** Tools the owner has saved, and how many of those have no line in their own words yet. */
  tools: number;
  withoutLine: number;
  /** False while later pages of a long collection are still to be read, so the counts are at least these. */
  counted: boolean;
  hasAddress: boolean;
  published: boolean;
  /** Saved tools that are not on the published page. */
  offPage: number;
}>;

export type SetupStep = Readonly<{ id: "tools" | "lines" | "address" | "share"; title: string; detail: string; href: string; state: "done" | "now" | "later" }>;

/**
 * How many tools with a line make a page worth sharing. Someone who saved fifty is not asked for fifty answers before
 * their page exists: with these, the next step is the page, and the rest can follow whenever they like.
 */
export const LINES_TO_SHARE = 3;

const tools = (count: number, counted: boolean) => counted ? `${count} tool${count === 1 ? "" : "s"}` : `${count} or more tools`;

function shareDetail({ published, offPage, counted }: SetupProgress) {
  if (!published) return "Preview it, then publish";
  if (offPage === 0) return "Live";
  return `Live. ${tools(offPage, counted)} not on it yet`;
}

function linesDetail({ tools: saved, published }: SetupProgress, lined: number) {
  if (!saved) return "One line each";
  const done = `${lined} of ${saved} done`;
  if (published || lined === saved || saved <= LINES_TO_SHARE) return done;
  return lined < LINES_TO_SHARE ? `${done}. ${LINES_TO_SHARE} are enough to share` : `${done}. Enough to share, the rest can wait`;
}

export function setupSteps(progress: SetupProgress): SetupStep[] {
  const { hasAddress, published, counted } = progress;
  const lined = progress.tools - progress.withoutLine;
  const steps = [
    { id: "tools", title: "Add your tools", detail: progress.tools ? `${tools(progress.tools, counted)} saved` : "Search or paste a list", href: "#build-stack", done: progress.tools > 0 },
    { id: "lines", title: "Say what each one does for you", detail: linesDetail(progress, lined),
      href: progress.withoutLine > 0 || !counted ? "#walkthrough" : "#private-collection-title", done: counted && progress.tools > 0 && progress.withoutLine === 0 },
    { id: "address", title: "Pick your page address", detail: hasAddress ? "Picked" : "Your handle", href: "#collection-profile", done: hasAddress },
    { id: "share", title: "Share your page", detail: shareDetail(progress), href: "#share-all", done: published },
  ] as const;
  // The first unfinished step is the one to do now. A page can be live with a tool still waiting for its line, and with
  // enough lines for a page the rest wait until there is one.
  const now = steps.findIndex(step => !step.done && !(step.id === "lines" && !published && lined >= LINES_TO_SHARE));
  return steps.map(({ done, ...step }, index) => ({ ...step, state: done ? "done" : index === now ? "now" : "later" }));
}
