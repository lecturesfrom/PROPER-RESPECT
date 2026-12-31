#!/usr/bin/env node
// Keeps the next release filled in and waiting (docs/DEPLOYMENT.md, "The
// release button"). Finds the newest commit on main that passed Verify
// application since the last v* tag, picks the next version, writes the notes,
// and saves them as one GitHub draft release. A draft has no tag, so this never
// starts a release: GitHub creates the tag when the owner presses Publish.
//
// Usage: GH_TOKEN=... GITHUB_REPOSITORY=owner/name node scripts/release-draft.mjs

import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Only this workflow writes releases as the Actions token, so the author alone
// says which draft is its own, even after the owner rewrites the notes.
const DRAFT_AUTHOR = "github-actions[bot]";
const TAG_PATTERN = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** The highest vX.Y.Z tag, compared as numbers, or null. Other tags don't count. */
export function latestTag(tags) {
  const versions = tags
    .map(tag => TAG_PATTERN.exec(tag))
    .filter(match => match !== null)
    .map(match => ({ tag: match[0], parts: match.slice(1).map(Number) }))
    .sort((a, b) => a.parts[0] - b.parts[0] || a.parts[1] - b.parts[1] || a.parts[2] - b.parts[2]);
  return versions.at(-1)?.tag ?? null;
}

/** Always the next patch. The owner can type a bigger number before publishing. */
export function nextTag(tag) {
  const [, major, minor, patch] = TAG_PATTERN.exec(tag);
  return `v${major}.${minor}.${Number(patch) + 1}`;
}

/** One line of notes from a commit on main: its pull request's title and number. */
function noteLine({ subject, body }) {
  const merge = /^Merge pull request #(\d+) /.exec(subject);
  const mergedTitle = merge ? body.split("\n").find(line => line.trim() !== "")?.trim() : undefined;
  const title = mergedTitle ?? subject;
  const prefix = /^([a-z]+)(?:\([^)]*\))?!?:\s+/.exec(title);
  const words = prefix ? title.slice(prefix[0].length) : title;
  const text = (words.charAt(0).toUpperCase() + words.slice(1))
    // Titles are other people's text: no mentions, HTML comments or links out of them.
    .replace(/[\\`*_[\]<>]/g, "\\$&")
    .replaceAll("@", "@\u200b");
  return { type: prefix?.[1] ?? null, text: mergedTitle ? `${text} (#${merge[1]})` : text };
}

const SECTIONS = [
  { heading: "New and improved", holds: type => type === null || type === "feat" || type === "perf" },
  { heading: "Fixed", holds: type => type === "fix" },
  { heading: "Behind the scenes", holds: () => true },
];

/** Short notes, newest change first in each section. */
export function releaseNotes(commits, sha) {
  let lines = commits.map(noteLine);
  const sections = [];
  for (const { heading, holds } of SECTIONS) {
    const mine = lines.filter(line => holds(line.type));
    lines = lines.filter(line => !mine.includes(line));
    if (mine.length > 0) sections.push(`## ${heading}\n\n${mine.map(line => `- ${line.text}`).join("\n")}`);
  }
  return [...sections, `Built from ${sha}.`].join("\n\n");
}

/** Saves the draft and returns a line saying what happened. */
export async function draftRelease({ repository, git, api }) {
  const tag = latestTag(git("tag", "--list", "v*").split("\n"));
  if (tag === null) throw new Error("There is no vX.Y.Z tag to count from.");

  const findDraft = async () => (await api("GET", `/repos/${repository}/releases?per_page=100`))
    .find(release => release.draft === true && release.author?.login === DRAFT_AUTHOR);

  // First-parent: only commits that were themselves the tip of main.
  const unreleased = git("rev-list", "--first-parent", `${tag}..origin/main`).split("\n").filter(Boolean);
  if (unreleased.length === 0) {
    // Everything was released another way, such as a tag pushed by hand, so a
    // draft still waiting would offer the same code again.
    const leftover = await findDraft();
    if (leftover) await api("DELETE", `/repos/${repository}/releases/${leftover.id}`);
    return `Everything on main is already in ${tag}.`;
  }
  const { workflow_runs: runs } = await api(
    "GET",
    `/repos/${repository}/actions/workflows/verify.yml/runs?branch=main&event=push&status=success&per_page=100`,
  );
  // Asked for above and checked again here, because this is what makes a commit releasable.
  const passed = new Set(runs
    .filter(run => run.conclusion === "success" && run.event === "push" && run.head_branch === "main")
    .map(run => run.head_sha));
  const sha = unreleased.find(commit => passed.has(commit));
  if (sha === undefined) return `Nothing new on main has passed its checks since ${tag}.`;

  const commits = git("log", "--first-parent", "--format=%s%x00%b%x1e", `${tag}..${sha}`)
    .split("\x1e")
    .map(entry => entry.replace(/^\n/, ""))
    .filter(Boolean)
    .map(entry => {
      const [subject, body] = entry.split("\0");
      return { subject, body };
    });
  const version = nextTag(tag);
  const release = {
    tag_name: version,
    name: version,
    target_commitish: sha,
    body: releaseNotes(commits, sha),
  };

  const draft = await findDraft();
  try {
    if (draft) {
      // An update never sends `draft`, so it can't take down a release the owner
      // published a moment ago. It could still rewrite that release's notes, so
      // put them back: they describe the commit that was published.
      const saved = await api("PATCH", `/repos/${repository}/releases/${draft.id}`, release);
      if (saved.draft === false) {
        await api("PATCH", `/repos/${repository}/releases/${draft.id}`, { name: draft.name, body: draft.body });
        return `${draft.tag_name} was just published. The next merge starts a new draft.`;
      }
    } else {
      await api("POST", `/repos/${repository}/releases`, { ...release, draft: true });
    }
  } catch (error) {
    // GitHub refuses this token a draft on a commit whose workflow files differ
    // from main's. That happens only while a newer commit is still being checked,
    // and that commit's own run writes the draft.
    if ((error.status === 403 || error.status === 404) && sha !== unreleased[0]) {
      return `${version} waits for the newest commit on main to pass its checks.`;
    }
    throw error;
  }
  return `${version} is ready to publish, built from ${sha}.`;
}

function githubApi(token) {
  return async (method, path, body) => {
    const response = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      const message = `GitHub answered ${response.status} to ${method} ${path}: ${await response.text()}`;
      throw Object.assign(new Error(message), { status: response.status });
    }
    return response.status === 204 ? null : response.json();
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL = "https://github.com", GITHUB_STEP_SUMMARY } = process.env;
  const result = await draftRelease({
    repository: GITHUB_REPOSITORY,
    git: (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }),
    api: githubApi(GH_TOKEN),
  });
  console.log(result);
  if (GITHUB_STEP_SUMMARY) {
    appendFileSync(GITHUB_STEP_SUMMARY, `${result}\n\n[Open Releases](${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/releases)\n`);
  }
}
