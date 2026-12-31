import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { draftRelease, latestTag, nextTag, releaseNotes } from "./release-draft.mjs";

// A real repository, so the git arguments are tested too: v0.3.9 is released,
// then `commits` land on main. Returns their full SHAs, oldest first.
function repositoryWith(commits, t) {
  const directory = mkdtempSync(join(tmpdir(), "release-draft-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: directory, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "Already released");
  for (const tag of ["v0.3.9", "v0.3.10", "v0.2.11", "nightly", "v9.0.0-beta"]) git("tag", tag);
  const shas = commits.map(message => {
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD").trim();
  });
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  return { git, shas };
}

// GitHub's API: which commits passed, which releases exist, and what was written.
function githubWith({ passed = [], releases = [], refuse, published = false } = {}) {
  const writes = [];
  const api = async (method, path, body) => {
    if (path.includes("/actions/workflows/verify.yml/runs")) {
      return { workflow_runs: passed.map(run => ({ conclusion: "success", event: "push", head_branch: "main", ...(typeof run === "string" ? { head_sha: run } : run) })) };
    }
    if (method === "GET") return releases;
    if (refuse) throw Object.assign(new Error(`GitHub answered ${refuse}`), { status: refuse });
    writes.push({ method, path, body });
    return { draft: !published };
  };
  return { api, writes };
}
const run = ({ git }, { api }) => draftRelease({ repository: "o/r", git, api });
const ownDraft = { id: 7, draft: true, author: { login: "github-actions[bot]" }, tag_name: "v0.3.11", name: "v0.3.11", body: "old notes" };

test("versions are compared as numbers and the next one is the next patch", () => {
  assert.equal(latestTag(["v0.3.9", "v0.3.10", "v0.2.11", "nightly", "v9.0.0-beta", ""]), "v0.3.10");
  assert.equal(latestTag(["nightly", ""]), null);
  assert.equal(nextTag("v0.3.10"), "v0.3.11");
  assert.equal(nextTag("v1.9.9"), "v1.9.10");
});

test("notes use pull request titles, grouped, without mentions or markup", () => {
  const notes = releaseNotes([
    { subject: "Merge pull request #12 from o/branch", body: "feat: search shows what people run\n\nmore" },
    { subject: "Merge pull request #11 from o/branch", body: "Let people sign up" },
    { subject: "fix(ui): stop @someone's <img> menu closing (#10)", body: "" },
    { subject: "Merge pull request #9 from o/branch", body: "ci: faster checks" },
    { subject: "Merge pull request #8 from o/branch", body: "" },
  ], "abc");
  assert.equal(notes, [
    "## New and improved",
    "- Search shows what people run (#12)\n- Let people sign up (#11)\n- Merge pull request #8 from o/branch",
    "## Fixed",
    "- Stop @\u200bsomeone's \\<img\\> menu closing (#10)",
    "## Behind the scenes",
    "- Faster checks (#9)",
    "Built from abc.",
  ].join("\n\n"));
});

test("the draft holds the newest commit that passed, and only what that commit holds", async t => {
  const repository = repositoryWith(["feat: one", "fix: two", "feat: still being checked"], t);
  const github = githubWith({ passed: [repository.shas[0], repository.shas[1]] });
  assert.equal(await run(repository, github), `v0.3.11 is ready to publish, built from ${repository.shas[1]}.`);
  assert.equal(github.writes.length, 1);
  const [{ method, path, body }] = github.writes;
  assert.deepEqual([method, path], ["POST", "/repos/o/r/releases"]);
  assert.deepEqual([body.draft, body.tag_name, body.name, body.target_commitish], [true, "v0.3.11", "v0.3.11", repository.shas[1]]);
  assert.match(body.body, /- One[\s\S]*- Two/);
  assert.doesNotMatch(body.body, /still being checked/i);
});

test("a commit that did not pass as a push to main is never drafted", async t => {
  const repository = repositoryWith(["feat: one"], t);
  const head_sha = repository.shas[0];
  for (const passed of [[], [{ head_sha, conclusion: "failure" }], [{ head_sha, event: "pull_request" }], [{ head_sha, head_branch: "other" }], ["f".repeat(40)]]) {
    const github = githubWith({ passed });
    assert.equal(await run(repository, github), "Nothing new on main has passed its checks since v0.3.10.");
    assert.deepEqual(github.writes, []);
  }
});

test("when everything is released, only its own leftover draft is removed", async t => {
  const repository = repositoryWith([], t);
  for (const [releases, expected] of [
    [[], []],
    [[{ ...ownDraft, draft: false }, { ...ownDraft, author: { login: "owner" } }], []],
    [[ownDraft], [["DELETE", "/repos/o/r/releases/7"]]],
  ]) {
    const github = githubWith({ passed: [repository.git("rev-parse", "HEAD").trim()], releases });
    assert.equal(await run(repository, github), "Everything on main is already in v0.3.10.");
    assert.deepEqual(github.writes.map(write => [write.method, write.path]), expected);
  }
});

test("its own draft is updated in place, without a draft field that could unpublish a release", async t => {
  const repository = repositoryWith(["feat: one"], t);
  const github = githubWith({ passed: repository.shas, releases: [{ ...ownDraft, id: 6, draft: false }, ownDraft] });
  await run(repository, github);
  assert.deepEqual(github.writes.map(write => [write.method, write.path]), [["PATCH", "/repos/o/r/releases/7"]]);
  assert.equal("draft" in github.writes[0].body, false);
});

test("a release published during the update gets its own notes back", async t => {
  const repository = repositoryWith(["feat: one"], t);
  const github = githubWith({ passed: repository.shas, releases: [ownDraft], published: true });
  assert.equal(await run(repository, github), "v0.3.11 was just published. The next merge starts a new draft.");
  assert.deepEqual(github.writes[1], { method: "PATCH", path: "/repos/o/r/releases/7", body: { name: "v0.3.11", body: "old notes" } });
});

test("a draft somebody else wrote is left alone", async t => {
  const repository = repositoryWith(["feat: one"], t);
  const github = githubWith({ passed: repository.shas, releases: [{ ...ownDraft, author: { login: "owner" } }] });
  await run(repository, github);
  assert.deepEqual(github.writes.map(write => write.method), ["POST"]);
});

test("a refused draft fails the run, except while a newer commit is still being checked", async t => {
  const repository = repositoryWith(["feat: one", "ci: change a workflow"], t);
  for (const refuse of [403, 404]) {
    assert.equal(await run(repository, githubWith({ passed: [repository.shas[0]], refuse })), "v0.3.11 waits for the newest commit on main to pass its checks.");
    await assert.rejects(run(repository, githubWith({ passed: repository.shas, refuse })), { status: refuse });
  }
  await assert.rejects(run(repository, githubWith({ passed: [repository.shas[0]], refuse: 500 })), { status: 500 });
});

test("the workflow runs main's own code after a passing push, and holds no key", () => {
  const workflow = readFileSync(".github/workflows/release-draft.yml", "utf8");
  // workflow_run matches on the workflow's name, so renaming Verify application would stop the button.
  const verifyName = /^name: (.+)$/m.exec(readFileSync(".github/workflows/verify.yml", "utf8"))[1];
  assert.ok(workflow.includes(`workflows: [${verifyName}]`));
  assert.match(workflow, /branches: \[main\]/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main' &&/);
  assert.match(workflow, /workflow_run\.event == 'push' && github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(workflow, /\npermissions:\n(?: +#.*\n)* +contents: write\n(?: +#.*\n)* +actions: read\nconcurrency:/);
  assert.doesNotMatch(workflow, /secrets\.|environment:|npm /);
  for (const line of workflow.split("\n").filter(text => /^\s*(- )?uses:/.test(text))) assert.match(line, /@[0-9a-f]{40} # v/);
});
