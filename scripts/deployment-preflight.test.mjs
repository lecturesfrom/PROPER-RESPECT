import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const validEnvironment = {
  PUBLIC_SITE_ORIGIN: "https://public.example",
  NEXT_PUBLIC_CONVEX_URL: "https://proper-respect.convex.cloud",
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_live_public_example",
  CLERK_SECRET_KEY: "sk_live_secret_example",
  NEXT_PUBLIC_CLERK_SIGN_IN_URL: "/sign-in",
  NEXT_PUBLIC_CLERK_SIGN_UP_URL: "/sign-up",
  NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL: "/onboarding",
  NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL: "/onboarding",
  CLERK_FRONTEND_API_URL: "https://clerk.proper-respect.example",
  CONNECTOR_ENCRYPTION_KEY: "example-key-that-is-at-least-32-characters",
};

test("deployment preflight requires an explicit HTTPS public origin", () => {
  for (const origin of ["", "http://public.example", "https://public.example/path", "https://secret@public.example", "https://public.example?secret=value"]) {
    const result = runPreflight({ ...validEnvironment, PUBLIC_SITE_ORIGIN: origin });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /PUBLIC_SITE_ORIGIN/);
    assert.doesNotMatch(result.stderr, /secret/);
  }
});

test("the Vercel build is frontend-only and no Git push deploys anything", () => {
  const configuration = JSON.parse(readFileSync("vercel.json", "utf8"));
  assert.equal(configuration.git?.deploymentEnabled, false);
  assert.match(configuration.buildCommand, /npm run deploy:check/);
  assert.match(configuration.buildCommand, /npm run build/);
  // The backend deploys only from the tagged release workflow (R10).
  assert.doesNotMatch(configuration.buildCommand, /convex\s+deploy/);
});

// The release workflow is read as text: these pin its safety checks (R10).
const releaseWorkflow = () => readFileSync(".github/workflows/release.yml", "utf8");

const releaseJobs = ["verify", "website-check", "backend", "frontend"];
function releaseJob(name) {
  const workflow = releaseWorkflow();
  const start = workflow.indexOf(`\n  ${name}:\n`);
  assert.ok(start > 0, `${name} is not a job in release.yml`);
  const next = releaseJobs.map(job => workflow.indexOf(`\n  ${job}:\n`)).filter(at => at > start);
  return workflow.slice(start, next.length > 0 ? Math.min(...next) : undefined);
}

// Reads a shell pattern assigned as name='...' in the workflow.
function workflowPattern(text, name) {
  const match = text.match(new RegExp(`\\b${name}='([^']+)'`));
  assert.ok(match, `${name} is not set in release.yml`);
  return match[1];
}

// Runs scripts/release-gate.sh with a stub curl that answers GitHub's API from `api`.
function runReleaseGate({ actor = "owner", triggeringActor = "owner", releaseOwner = "owner", api = {} } = {}) {
  const bin = mkdtempSync(join(tmpdir(), "release-gate-"));
  const tagOnly = { branch_policies: [{ type: "tag", name: "v*" }] };
  const responses = {
    "environments/production-backend": { deployment_branch_policy: { custom_branch_policies: true } },
    "environments/production-backend/deployment-branch-policies": tagOnly,
    "environments/production-frontend": { deployment_branch_policy: { custom_branch_policies: true } },
    "environments/production-frontend/deployment-branch-policies": tagOnly,
    "rulesets?includes_parents=false&per_page=100": [{ id: 7, target: "tag", enforcement: "active" }],
    "rulesets/7": releaseTagRuleset(),
    ...api,
  };
  writeFileSync(join(bin, "responses.json"), JSON.stringify(responses));
  writeFileSync(join(bin, "curl"), `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const path = args.at(-1).split("/repos/owner/repo/")[1];
const body = JSON.parse(readFileSync(${JSON.stringify(join(bin, "responses.json"))}, "utf8"))[path];
writeFileSync(args[args.indexOf("--output") + 1], JSON.stringify(body ?? {}));
process.stdout.write(body === undefined || body === null ? "404" : "200");
`, { mode: 0o755 });
  const result = spawnSync("bash", ["scripts/release-gate.sh"], {
    encoding: "utf8",
    env: {
      PATH: `${bin}:${process.env.PATH}`, TMPDIR: tmpdir(), ACTOR: actor, TRIGGERING_ACTOR: triggeringActor, GH_TOKEN: "stub",
      ...(releaseOwner === null ? {} : { RELEASE_OWNER: releaseOwner }),
      // The organization that owns the repository, which never releases.
      GITHUB_REPOSITORY_OWNER: "org", GITHUB_REPOSITORY: "owner/repo", GITHUB_API_URL: "https://api.github.test",
    },
  });
  rmSync(bin, { recursive: true, force: true });
  return { status: result.status, output: result.stdout + result.stderr };
}

const releaseTagRuleset = (change = {}) => ({
  target: "tag", enforcement: "active",
  conditions: { ref_name: { include: ["refs/tags/v*"], exclude: [] } },
  rules: [{ type: "creation" }, { type: "update" }, { type: "deletion" }],
  ...change,
});

test("the release gate passes for the owner's tag with tag-only environments and a v* tag ruleset", () => {
  assert.deepEqual(runReleaseGate(), { status: 0, output: "" });
  const everyTag = releaseTagRuleset({ conditions: { ref_name: { include: ["~ALL"], exclude: [] } } });
  assert.equal(runReleaseGate({ api: { "rulesets/7": everyTag } }).status, 0);
});

test("the release gate stops when a deploy environment accepts more than v* tags", () => {
  for (const name of ["production-backend", "production-frontend"]) {
    for (const [path, body] of [
      [`environments/${name}`, null],
      [`environments/${name}`, { deployment_branch_policy: null }],
      [`environments/${name}`, { deployment_branch_policy: { custom_branch_policies: false } }],
      [`environments/${name}/deployment-branch-policies`, null],
      [`environments/${name}/deployment-branch-policies`, { branch_policies: [] }],
      [`environments/${name}/deployment-branch-policies`, { branch_policies: [{ type: "tag", name: "v*" }, { type: "branch", name: "main" }] }],
      [`environments/${name}/deployment-branch-policies`, { branch_policies: [{ type: "tag", name: "*" }] }],
    ]) {
      const result = runReleaseGate({ api: { [path]: body } });
      assert.equal(result.status, 1, `${path} ${JSON.stringify(body)}`);
      assert.match(result.output, new RegExp(name));
    }
  }
});

test("the release checks the smoke-test handle before anything deploys", () => {
  const verify = releaseJob("verify");
  assert.match(verify, /PUBLIC_HANDLE: \$\{\{ vars\.PUBLIC_HANDLE \}\}/);
  assert.match(verify, /\[\[ "\$PUBLIC_HANDLE" =~/);
});

test("the release pins every action to a commit SHA", () => {
  const uses = releaseWorkflow().split("\n").filter(line => /^\s*(- )?uses:/.test(line));
  assert.ok(uses.length > 0);
  for (const line of uses) assert.match(line, /@[0-9a-f]{40} # v\d/);
});

test("release Convex commands never download an unlocked CLI", () => {
  for (const file of [".github/workflows/release.yml", "docs/releases/v0.2.0.md"]) {
    const text = readFileSync(file, "utf8");
    assert.match(text, /npx --no-install convex /, file);
    assert.doesNotMatch(text, /npx (?!--no-install )convex/, file);
  }
  assert.match(readFileSync("docs/releases/v0.2.0.md", "utf8"), /git checkout v0\.2\.0\nnpm ci\n/);
});

test("release secrets reach only the steps that run the CLI they authenticate", () => {
  const steps = job => releaseJob(job).split("\n      - ").slice(1);
  const holders = (job, secret) => steps(job).filter(step => step.includes(`secrets.${secret}`));
  const convex = holders("backend", "CONVEX_DEPLOY_KEY");
  assert.equal(convex.length, 2);
  for (const step of convex) assert.match(step, /npx --no-install convex /);
  // The key check runs inside the deploy step, before the CLI.
  assert.ok(convex[0].indexOf('"prod:${CONVEX_PRODUCTION_DEPLOYMENT}|"') < convex[0].indexOf("npx --no-install convex deploy"));
  // The website check holds the key in the one step that runs its script, which only reads Vercel's API.
  const check = holders("website-check", "VERCEL_TOKEN");
  assert.equal(check.length, 1);
  assert.match(check[0], /\n        run: bash scripts\/release-website-check\.sh\n/);
  const script = readFileSync("scripts/release-website-check.sh", "utf8");
  assert.deepEqual([...script.matchAll(/https:\/\/[a-z][^\s"'?]*/g)].map(m => m[0]), ["https://api.vercel.com/$2"]);
  assert.doesNotMatch(script, /--request|-X |--data|\bcat\b/);
  assert.equal(releaseWorkflow().split("secrets.VERCEL_TOKEN").length - 1, 3);
  assert.equal(releaseWorkflow().split("secrets.CONVEX_DEPLOY_KEY").length - 1, 2);
  const vercel = holders("frontend", "VERCEL_TOKEN");
  assert.equal(vercel.length, 2);
  // The deploy runs the pinned CLI; the domain check reads Vercel's API directly and sends the token nowhere else.
  assert.match(vercel[0], /release-tools\/node_modules\/\.bin\/vercel deploy/);
  // Each signs in first, the way the website check proved.
  for (const [step, use] of [[vercel[0], "/vercel deploy"], [vercel[1], "curl "]]) {
    const signIn = step.indexOf("\n          . scripts/vercel-sign-in.sh\n");
    assert.ok(signIn > 0 && signIn < step.indexOf(use), use);
    assert.match(step, /\n          SIGN_IN: \$\{\{ needs\.website-check\.outputs\.sign_in \}\}\n/);
  }
  assert.deepEqual([...vercel[1].matchAll(/https:\/\/[a-z][^\s"'?]*/g)].map(m => m[0]), ["https://api.vercel.com/v13/deployments/${host}"]);
});

test("only the two production-frontend jobs can ask GitHub to vouch for them, and only to Vercel", () => {
  for (const name of releaseJobs) {
    const trusted = ["website-check", "frontend"].includes(name);
    assert.equal(/\n      id-token: write\n/.test(releaseJob(name)), trusted, name);
    if (trusted) assert.match(releaseJob(name), /\n    environment:(?: production-frontend|\n      name: production-frontend)\n/, name);
  }
  // Not workflow-wide either: that would reach the backend job's installs.
  assert.doesNotMatch(releaseWorkflow().slice(0, releaseWorkflow().indexOf("\njobs:")), /id-token/);
  assert.match(releaseJob("frontend"), /\n    needs: \[verify, website-check, backend\]\n/);
  const script = readFileSync("scripts/vercel-sign-in.sh", "utf8").replace(/^ *#.*$/gm, "");
  assert.deepEqual([...script.matchAll(/https:\/\/[a-z][^\s"'?]*/g)].map(m => m[0]), ["https://api.vercel.com/login/oauth/token"]);
  // Any step in those jobs could ask, so none may run a package's install scripts.
  assert.doesNotMatch(releaseJob("website-check"), /npm /);
  for (const [install] of releaseJob("frontend").matchAll(/run: npm .*/g)) assert.match(install, /--ignore-scripts/);
});

test("the production-domain check reads the deployment's aliases and says why it fails", () => {
  // v0.2.0: `vercel inspect` exited non-zero under bash -e before its output was printed,
  // so a deployment that did hold proper-respect.com failed the release with no message.
  const workflow = releaseWorkflow();
  const start = workflow.indexOf("- name: Require the production domain on this deployment");
  const step = workflow.slice(start, workflow.indexOf("\n      - name:", start + 1));
  assert.ok(start > 0);
  assert.doesNotMatch(step, /vercel inspect/);
  assert.match(step, /https:\/\/api\.vercel\.com\/v13\/deployments\/\$\{?host\}?\?teamId=\$\{?VERCEL_ORG_ID\}?/);
  assert.match(step, /\.alias/);
  assert.match(step, /"proper-respect\.com"/);
  // Every failure path prints a reason before it exits.
  for (const exit of step.split("exit 1").slice(0, -1)) assert.match(exit.slice(-400), /echo "/);
});

test("the release gate stops unless the release owner pushed the tag and started this attempt", () => {
  // Required reviewers aren't offered on a private repository below Enterprise,
  // so the workflow doesn't read them: the gate has to hold without them (2026-11-12).
  assert.doesNotMatch(releaseWorkflow(), /required_reviewers/);
  assert.match(releaseWorkflow(), /\non:\n  push:\n    tags: \["v\*"\]\npermissions:/);
  const pushedByBot = runReleaseGate({ actor: "devin-ai-integration[bot]" });
  assert.equal(pushedByBot.status, 1);
  assert.match(pushedByBot.output, /Only owner can release\. This run was started by devin-ai-integration\[bot\]\./);
  const rerunByOther = runReleaseGate({ triggeringActor: "collaborator" });
  assert.equal(rerunByOther.status, 1);
  assert.match(rerunByOther.output, /started by collaborator\./);
});

test("the release gate checks the pinned release owner, not the organization that owns the repository", () => {
  // Since 2026-11-23 github.repository_owner is the lecturesfrom organization.
  const byOrganization = runReleaseGate({ actor: "org", triggeringActor: "org" });
  assert.equal(byOrganization.status, 1);
  assert.match(byOrganization.output, /Only owner can release\. This run was started by org\./);
  // null leaves RELEASE_OWNER out of the environment.
  for (const releaseOwner of [null, ""]) {
    const unpinned = runReleaseGate({ releaseOwner });
    assert.equal(unpinned.status, 1, JSON.stringify(releaseOwner));
    assert.match(unpinned.output, /RELEASE_OWNER is not set, so no one can release\./);
  }
  // Every gate step and both deploy conditions name the same account.
  const workflow = releaseWorkflow();
  assert.doesNotMatch(workflow, /\$\{\{[^}]*repository_owner/);
  assert.doesNotMatch(workflow, /\n    if:[^\n]*repository_owner/);
  assert.deepEqual([...workflow.matchAll(/\n          RELEASE_OWNER: (\S+)\n/g)].map(m => m[1]), releaseJobs.map(() => "keeganmoody33"));
});

test("every release job checks the gate itself, so re-running one deploy job can't skip it", () => {
  // A re-run of backend or frontend alone reuses verify's earlier result.
  // Every job the workflow has, so a new one can't arrive without the gate.
  const text = releaseWorkflow();
  assert.deepEqual([...text.slice(text.indexOf("\njobs:")).matchAll(/\n  ([a-z-]+):\n/g)].map(m => m[1]), releaseJobs);
  const jobs = Object.fromEntries(releaseJobs.map(name => [name, releaseJob(name)]));
  for (const [name, job] of Object.entries(jobs)) {
    assert.match(job, /actions: read/, name);
    const gate = job.indexOf("run: bash scripts/release-gate.sh");
    assert.ok(gate > 0, name);
    const step = job.slice(job.lastIndexOf("\n      - ", gate), gate);
    assert.match(step, /RELEASE_OWNER: keeganmoody33\n/, name);
    assert.match(step, /ACTOR: \$\{\{ github\.actor \}\}/, name);
    assert.match(step, /TRIGGERING_ACTOR: \$\{\{ github\.triggering_actor \}\}/, name);
    assert.match(step, /GH_TOKEN: \$\{\{ github\.token \}\}/, name);
    // Before anything is installed, and before any step that holds a secret or a deploy variable.
    for (const later of ["run: npm ci", "${{ secrets.", "${{ vars.VERCEL"]) {
      const at = job.indexOf(later);
      if (at >= 0) assert.ok(gate < at, `${name}: ${later}`);
    }
  }
  for (const name of ["website-check", "backend", "frontend"]) {
    assert.match(jobs[name], /\n    if: github\.actor == 'keeganmoody33' && github\.triggering_actor == 'keeganmoody33'\n/, name);
  }
});

test("the frontend smoke test uses the handle verify checked", () => {
  const workflow = releaseWorkflow();
  const frontend = workflow.slice(workflow.indexOf("\n  frontend:"));
  assert.doesNotMatch(frontend, /vars\.PUBLIC_HANDLE/);
  assert.match(frontend, /needs\.verify\.outputs\.public_handle/);
});

test("the backend deploys only with a key for the deployment in PUBLIC_CONVEX_URL", () => {
  const workflow = releaseWorkflow();
  const verify = releaseJob("verify");
  const backend = releaseJob("backend");
  // K02 sets PUBLIC_CONVEX_URL; the release derives the deployment name from it.
  assert.match(verify, /PUBLIC_CONVEX_URL: \$\{\{ vars\.PUBLIC_CONVEX_URL \}\}/);
  assert.doesNotMatch(workflow, /CONVEX_PRODUCTION_DEPLOYMENT: \$\{\{ vars/);
  assert.match(backend, /needs\.verify\.outputs\.convex_deployment/);
  assert.match(backend, /"prod:\$\{CONVEX_PRODUCTION_DEPLOYMENT\}\|"\?\*\)/);
  const pattern = new RegExp(workflowPattern(verify, "convex_url_pattern"));
  const deployment = url => url.match(pattern)?.[1] ?? null;
  assert.equal(deployment("https://striped-chicken-693.convex.cloud"), "striped-chicken-693");
  for (const bad of ["", "http://striped-chicken-693.convex.cloud", "https://striped-chicken-693.convex.site",
    "https://evil.com/striped-chicken-693.convex.cloud", "https://striped-chicken-693.convex.cloud/", "https://a.b.convex.cloud"]) {
    assert.equal(deployment(bad), null, bad);
  }
});

test("the release accepts only the pinned production Convex deployment", () => {
  const verify = releaseJob("verify");
  // verify has no environment, so vars can fall back to an org variable naming
  // another deployment; the deployment itself is pinned here.
  assert.match(verify, /expected_deployment='striped-chicken-693'/);
  assert.match(verify, /\[ "\$\{BASH_REMATCH\[1\]\}" != "\$expected_deployment" \]/);
});

test("nothing deploys until the website check and the backend key have passed", () => {
  // v0.3.6 (2027-01-01): the backend went out, then the frontend found a dead VERCEL_TOKEN.
  const check = releaseJob("website-check");
  assert.match(check, /\n    needs: verify\n/);
  // The key keeps its reviewer and its v* tag limit: same environment, no copy of the secret elsewhere.
  assert.match(check, /\n    environment:\n      name: production-frontend\n(?: +#.*\n)* {6}deployment: false\n/);
  assert.doesNotMatch(check, /convex|vercel deploy|continue-on-error|if: always/);
  const backend = releaseJob("backend");
  assert.match(backend, /\n    needs: \[verify, website-check\]\n/);
  // The key's own write permission is proved before the deploy, not after it.
  const write = backend.indexOf('convex env set RELEASING_SHA "$GITHUB_SHA"');
  assert.ok(write > backend.indexOf('"prod:${CONVEX_PRODUCTION_DEPLOYMENT}|"'));
  assert.ok(write < backend.indexOf("convex deploy -y"));
});

const VERCEL_TEAM = "team_MfB5K2Npy5oy5SFJ2g9nbL5W";
const VERCEL_PROJECT = "prj_yxsUnnPW0ka8mkFr7l66eUSzJgT8";
// A curl that answers Vercel's and GitHub's APIs from `answers`. Each is [status, body].
// It refuses a request that carries the wrong token.
function stubVercel(bin, { policy, project = {}, team = [200, { id: VERCEL_TEAM }], token = [200, { token: {} }] }) {
  const answers = {
    [`v9/projects/${VERCEL_PROJECT}?teamId=${VERCEL_TEAM}`]: Array.isArray(project) ? project : [200, { id: VERCEL_PROJECT, private: "account-detail", ...project }],
    [`teams/${VERCEL_TEAM}`]: team,
    "v5/user/tokens/current": token,
    "login/oauth/token": policy,
  };
  writeFileSync(join(bin, "answers.json"), JSON.stringify(answers));
  writeFileSync(join(bin, "curl"), `#!/usr/bin/env node
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const url = args.at(-1);
if (url === "https://github.example/id") {
  if (!readFileSync(0, "utf8").includes('"Authorization: bearer request-secret"')) process.exit(2);
  process.stdout.write(JSON.stringify({ value: "github-secret" }));
  process.exit(0);
}
const path = url.split("https://api.vercel.com/")[1];
if (path === undefined) process.exit(3);
const [status, body] = JSON.parse(readFileSync(${JSON.stringify(join(bin, "answers.json"))}, "utf8"))[path];
const text = typeof body === "string" ? body : JSON.stringify(body ?? "");
if (path === "login/oauth/token") {
  if (readFileSync(0, "utf8") !== "github-secret" || !args.includes("team_id_or_slug=${VERCEL_TEAM}")) process.exit(2);
  process.stdout.write(text + "\\n" + (status === 0 ? "000" : status));
  process.exit(status === 0 ? 7 : 0);
}
const bearer = args.find(arg => arg.startsWith("Authorization: Bearer "))?.slice(22);
if (!["saved-secret", "policy-secret"].includes(bearer)) process.exit(2);
appendFileSync(${JSON.stringify(join(bin, "used"))}, bearer + " " + path.split("?")[0] + "\\n");
if (status === 0) { process.stdout.write("000"); process.exit(7); }
writeFileSync(args[args.indexOf("--output") + 1], text);
process.stdout.write(String(status));
`, { mode: 0o755 });
}
const githubIdentity = { ACTIONS_ID_TOKEN_REQUEST_URL: "https://github.example/id", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request-secret" };
const POLICY_WORKS = [200, { access_token: "policy-secret", expires_in: 1800 }];
const POLICY_REFUSES = [400, { error: "invalid_grant", error_description: "Not authorized." }];
// GitHub hides what add-mask names, so only other lines count as shown.
const shown = output => output.replace(/^::add-mask::.*\n/gm, "");

// Runs scripts/release-website-check.sh. The policy works and no key is saved unless a test says otherwise.
function runWebsiteCheck({ policy = POLICY_WORKS, savedKey = "", env = {}, ...vercel } = {}) {
  const bin = mkdtempSync(join(tmpdir(), "website-check-"));
  stubVercel(bin, { policy, ...vercel });
  const result = spawnSync("bash", ["scripts/release-website-check.sh"], {
    encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}`, TMPDIR: tmpdir(), ...githubIdentity, VERCEL_TOKEN: savedKey, VERCEL_ORG_ID: VERCEL_TEAM, VERCEL_PROJECT_ID: VERCEL_PROJECT, GITHUB_OUTPUT: join(bin, "output"), ...env },
  });
  const read = name => existsSync(join(bin, name)) ? readFileSync(join(bin, name), "utf8") : "";
  const written = read("output");
  const used = [...new Set(read("used").split("\n").filter(Boolean).map(line => line.split(" ")[0]))];
  rmSync(bin, { recursive: true, force: true });
  const output = shown(result.stdout + result.stderr);
  assert.doesNotMatch(output + written, /-secret|account-detail/);
  // Only a pass says how long it counts and which way in it proved.
  const [, goodUntil, signIn] = /^good_until=(\d+)\nsign_in=(policy|key)\n$/.exec(written) ?? [];
  assert.equal(goodUntil !== undefined, result.status === 0);
  // It never mixes the two: what it proved is what it used.
  if (signIn) assert.deepEqual(used, [signIn === "policy" ? "policy-secret" : "saved-secret"]);
  return { status: result.status, output, signIn, hours: goodUntil && Math.round((goodUntil - Date.now() / 1000) / 360) / 10 };
}
// The saved key, for a release that runs before the policy exists.
const withKey = input => runWebsiteCheck({ policy: POLICY_REFUSES, savedKey: "saved-secret", ...input });
const inDays = days => [200, { token: { expiresAt: Date.now() + days * 86_400_000 } }];

test("the website check signs in with the OIDC policy and needs no saved key", () => {
  const ready = { status: 0, output: "Signed in to Vercel with the OIDC policy. No saved key was used.\nVercel is ready for the website deploy.\n", signIn: "policy", hours: 24 };
  assert.deepEqual(runWebsiteCheck(), ready);
  assert.deepEqual(runWebsiteCheck({ project: { paused: false, autoAssignCustomDomains: true } }), ready);
  // A saved key that is still there, even a dead one, changes nothing.
  assert.deepEqual(runWebsiteCheck({ savedKey: "saved-secret", token: inDays(-1) }), ready);
});

test("the website check warns when the policy's token could run out during a slow deploy", () => {
  const lasting = expires_in => runWebsiteCheck({ policy: [200, { access_token: "policy-secret", expires_in }] });
  const short = lasting(600);
  assert.equal(short.status, 0);
  assert.match(short.output, /::warning::The OIDC policy's token lasts 10 minutes, and a slow deploy can take 20\./);
  // The limit it compares with is the frontend job's own.
  assert.match(releaseJob("frontend"), /\n    timeout-minutes: 20\n/);
  for (const enough of [1200, 3600, undefined, "soon"]) assert.doesNotMatch(lasting(enough).output, /::warning::/, String(enough));
});

test("the website check uses the saved key only while the policy is refused, and says so", () => {
  const result = withKey();
  assert.equal(result.status, 0);
  assert.equal(result.signIn, "key");
  assert.match(result.output, /^::warning::Vercel refused the OIDC policy \(HTTP 400, Not authorized\.\), so this release uses the saved VERCEL_TOKEN\./);
  assert.match(withKey({ env: { ACTIONS_ID_TOKEN_REQUEST_URL: "" } }).output, /^::warning::GitHub gave this job no identity token, so/);
});

test("the website check stops, with a reason, on everything that would fail the deploy later", () => {
  const stops = (result, input, reason) => {
    assert.equal(result.status, 1, JSON.stringify(input));
    assert.match(result.output, reason);
    assert.match(result.output, /::error::[^\n]* Nothing was deployed\.\n/);
  };
  // A missing or wrong policy, with no saved key left.
  for (const [input, reason] of [
    [{ policy: POLICY_REFUSES }, /refused the OIDC policy \(HTTP 400, Not authorized\.\), and no VERCEL_TOKEN is saved/],
    [{ policy: [400, { error: { message: "Multiple OIDC policies matched.\n::error::x" } }] }, /\(HTTP 400, Multiple OIDC policies matched\.errorx\)/],
    [{ policy: [200, {}] }, /refused the OIDC policy \(HTTP 200\)/],
    [{ policy: [200, "<html>"] }, /refused the OIDC policy \(HTTP 200\)/],
    [{ policy: [0] }, /refused the OIDC policy \(HTTP 000\)/],
    [{ env: { ACTIONS_ID_TOKEN_REQUEST_URL: "" } }, /gave this job no identity token, and no VERCEL_TOKEN is saved/],
  ]) stops(runWebsiteCheck(input), input, reason);
  // A policy for another project, or without the deploy command, stops even beside a good key.
  for (const savedKey of ["", "saved-secret"]) {
    stops(runWebsiteCheck({ savedKey, project: [403, {}] }), savedKey, /The OIDC policy signs in, but can't read the proper-respect project \(HTTP 403\)/);
    stops(runWebsiteCheck({ savedKey, team: [403, {}] }), savedKey, /accepts the OIDC policy, but won't let it read the team \(HTTP 403\)/);
  }
  // The saved key's own ways to fail.
  for (const [input, reason] of [
    [{ project: [403, { error: { code: "forbidden", invalidToken: true } }] }, /Vercel refused VERCEL_TOKEN \(HTTP 403\)/],
    [{ project: [401, {}] }, /Vercel refused VERCEL_TOKEN \(HTTP 401\)/],
    [{ team: [403, {}] }, /accepts VERCEL_TOKEN, but won't let it read the team/],
    [{ token: inDays(0.5 / 24) }, /expires within the hour/],
    [{ token: inDays(-1) }, /expires within the hour/],
  ]) stops(withKey(input), input, reason);
  // The same whichever way it signed in.
  for (const run of [runWebsiteCheck, withKey]) {
    for (const [input, reason] of [
      [{ env: { VERCEL_ORG_ID: "team_other" } }, /VERCEL_ORG_ID must be/],
      [{ env: { VERCEL_PROJECT_ID: "" } }, /VERCEL_PROJECT_ID must be/],
      [{ project: [404, {}] }, /shows it no proper-respect project/],
      [{ project: [500, {}] }, /answered HTTP 500/],
      [{ project: [0] }, /answered HTTP 000/],
      [{ project: [200, "<html>"] }, /doesn't describe the proper-respect project/],
      [{ project: { id: "prj_other" } }, /doesn't describe the proper-respect project/],
      [{ project: { paused: true } }, /has paused the proper-respect project/],
      [{ project: { autoAssignCustomDomains: false } }, /don't take proper-respect\.com/],
    ]) stops(run(input), input, reason);
  }
});

test("the frontend signs in only the way the website check proved", () => {
  const signIn = ({ way, policy = POLICY_WORKS, savedKey = "saved-secret" }) => {
    const bin = mkdtempSync(join(tmpdir(), "sign-in-"));
    stubVercel(bin, { policy });
    const result = spawnSync("bash", ["-e", "-c", '. scripts/vercel-sign-in.sh\necho "way=$SIGN_IN token=$VERCEL_TOKEN"'], {
      encoding: "utf8",
      env: { PATH: `${bin}:${process.env.PATH}`, ...githubIdentity, SIGN_IN: way, VERCEL_TOKEN: savedKey, VERCEL_ORG_ID: VERCEL_TEAM },
    });
    rmSync(bin, { recursive: true, force: true });
    return [result.status, /^way=.*$/m.exec(result.stdout)?.[0]];
  };
  assert.deepEqual(signIn({ way: "policy" }), [0, "way=policy token=policy-secret"]);
  assert.deepEqual(signIn({ way: "key" }), [0, "way=key token=saved-secret"]);
  // The check never tried the key, so a refused policy stops here too.
  assert.deepEqual(signIn({ way: "policy", policy: POLICY_REFUSES }), [1, undefined]);
  assert.deepEqual(signIn({ way: "key", savedKey: "" }), [1, undefined]);
  assert.deepEqual(signIn({ way: "other" }), [1, undefined]);
});

test("a website check counts for a day, or until an hour before the key expires", () => {
  // The backend can wait for its approval while the key runs out.
  assert.equal(withKey({ token: inDays(5 / 24) }).hours, 4);
  assert.equal(withKey({ token: inDays(5) }).hours, 24);
  // A policy has no expiry of its own.
  assert.equal(runWebsiteCheck({ token: inDays(5 / 24) }).hours, 24);
  const backend = releaseJob("backend");
  assert.match(releaseJob("website-check"), /good_until: \$\{\{ steps\.vercel\.outputs\.good_until \}\}/);
  assert.match(backend, /GOOD_UNTIL: \$\{\{ needs\.website-check\.outputs\.good_until \}\}/);
  const start = backend.indexOf("- name: Require a website check that still counts");
  assert.ok(start > 0 && start < backend.indexOf("secrets.CONVEX_DEPLOY_KEY"));
  const script = backend.slice(backend.indexOf("run: |\n", start) + 7, backend.indexOf("      # The Convex CLI", start));
  const status = goodUntil => spawnSync("bash", ["-e", "-c", script], { env: { PATH: process.env.PATH, GOOD_UNTIL: goodUntil } }).status;
  const now = Math.floor(Date.now() / 1000);
  assert.equal(status(String(now + 60)), 0);
  for (const old of [String(now - 1), "", "soon", `${now + 60}\n1`]) assert.equal(status(old), 1, JSON.stringify(old));
});

test("the website check warns before the key expires, while it can still release", () => {
  const soon = withKey({ token: inDays(5.5) });
  assert.equal(soon.status, 0);
  assert.match(soon.output, /::warning::VERCEL_TOKEN stops working in 5 days\./);
  // A key with no expiry, or one Vercel won't describe, is no reason to warn.
  for (const token of [[200, { token: { expiresAt: null } }], [403, {}], [200, "<html>"], [0]]) {
    const result = withKey({ token });
    assert.deepEqual([result.status, result.hours], [0, 24], JSON.stringify(token));
    assert.doesNotMatch(result.output, /stops working/);
  }
});

test("the release gate requires an active ruleset that restricts v* tags", () => {
  // Without it, anyone with write access could tag a commit that rewrites the owner check.
  const refused = [
    releaseTagRuleset({ enforcement: "disabled" }),
    releaseTagRuleset({ enforcement: "evaluate" }),
    releaseTagRuleset({ target: "branch" }),
    releaseTagRuleset({ conditions: { ref_name: { include: ["refs/tags/release-*"], exclude: [] } } }),
    releaseTagRuleset({ conditions: { ref_name: { include: ["refs/tags/v*"], exclude: ["refs/tags/v0*"] } } }),
    releaseTagRuleset({ conditions: undefined }),
    releaseTagRuleset({ rules: [{ type: "update" }, { type: "deletion" }] }),
    releaseTagRuleset({ rules: [{ type: "creation" }, { type: "deletion" }] }),
    releaseTagRuleset({ rules: [{ type: "creation" }, { type: "update" }] }),
    releaseTagRuleset({ rules: undefined }),
  ];
  for (const ruleset of refused) {
    const result = runReleaseGate({ api: { "rulesets/7": ruleset } });
    assert.equal(result.status, 1, JSON.stringify(ruleset));
    assert.match(result.output, /No active tag ruleset restricts creating, updating and deleting v\* tags/);
  }
  assert.equal(runReleaseGate({ api: { "rulesets?includes_parents=false&per_page=100": [] } }).status, 1);
  assert.equal(runReleaseGate({ api: { "rulesets?includes_parents=false&per_page=100": null } }).status, 1);
  assert.equal(runReleaseGate({ api: { "rulesets/7": null } }).status, 1);
});

test("the frontend is built against the same Convex deployment the backend deployed", () => {
  const frontend = releaseWorkflow().slice(releaseWorkflow().indexOf("\n  frontend:"));
  assert.match(frontend, /CONVEX_URL: https:\/\/\$\{\{ needs\.verify\.outputs\.convex_deployment \}\}\.convex\.cloud/);
  assert.match(frontend, /--build-env NEXT_PUBLIC_CONVEX_URL="\$CONVEX_URL"/);
  assert.match(frontend, /--env NEXT_PUBLIC_CONVEX_URL="\$CONVEX_URL"/);
});

test("the frontend reads the Vercel IDs as K02's environment variables", () => {
  const workflow = releaseWorkflow();
  const frontend = workflow.slice(workflow.indexOf("\n  frontend:"));
  assert.match(frontend, /VERCEL_ORG_ID: \$\{\{ vars\.VERCEL_ORG_ID \}\}/);
  assert.match(frontend, /VERCEL_PROJECT_ID: \$\{\{ vars\.VERCEL_PROJECT_ID \}\}/);
  assert.doesNotMatch(frontend, /secrets\.VERCEL_(ORG|PROJECT)_ID/);
});

test("the frontend refuses Vercel IDs other than the proper-respect project's", () => {
  const frontend = releaseWorkflow().slice(releaseWorkflow().indexOf("\n  frontend:"));
  // A missing environment variable falls back to a repository or org one, so
  // non-empty isn't enough: the IDs must be exactly K02's.
  assert.match(frontend, /expected_org='team_MfB5K2Npy5oy5SFJ2g9nbL5W'/);
  assert.match(frontend, /expected_project='prj_yxsUnnPW0ka8mkFr7l66eUSzJgT8'/);
  assert.match(frontend, /\[ "\$VERCEL_ORG_ID" != "\$expected_org" \]/);
  assert.match(frontend, /\[ "\$VERCEL_PROJECT_ID" != "\$expected_project" \]/);
});

test("the deployment URL pattern accepts only a valid vercel.app hostname", () => {
  const pattern = new RegExp(workflowPattern(releaseWorkflow(), "url_pattern"));
  assert.ok(pattern.test("https://proper-respect-abc123-team.vercel.app"));
  for (const bad of ["https://-foo.vercel.app", "https://foo-.vercel.app", "https://evil.com/.vercel.app",
    "https://foo.vercel.app/", "http://foo.vercel.app", "https://Foo.vercel.app", "https://.vercel.app"]) {
    assert.equal(pattern.test(bad), false, bad);
  }
});

test("the release docs never run an unpinned Vercel CLI", () => {
  for (const file of ["docs/releases/TEMPLATE.md", "docs/releases/v0.2.0.md", "docs/DEPLOYMENT.md"]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /npx[^\n`]*vercel/, file);
  }
});

test("the release runs a pinned Vercel CLI, never one fetched at deploy time", () => {
  const workflow = releaseWorkflow();
  assert.doesNotMatch(workflow, /npx[^\n]*vercel/);
  assert.match(workflow, /npm ci --ignore-scripts --prefix release-tools/);
  const manifest = JSON.parse(readFileSync("release-tools/package.json", "utf8"));
  const pinned = manifest.dependencies?.vercel;
  assert.match(pinned ?? "", /^\d+\.\d+\.\d+$/);
  const lock = JSON.parse(readFileSync("release-tools/package-lock.json", "utf8"));
  assert.equal(lock.packages?.["node_modules/vercel"]?.version, pinned);
});

test("every runtime and CI job uses the same Node major (R13)", () => {
  // Vercel runs Node 24.x; CI, local development and Convex "use node" actions match it.
  assert.equal(readFileSync(".nvmrc", "utf8").trim(), "24");
  assert.equal(JSON.parse(readFileSync("package.json", "utf8")).engines?.node, "24.x");
  assert.equal(JSON.parse(readFileSync("convex.json", "utf8")).node?.nodeVersion, "24");
  const workflows = readdirSync(".github/workflows").filter(name => /\.ya?ml$/.test(name));
  assert.ok(workflows.length > 0);
  for (const name of workflows) {
    const text = readFileSync(`.github/workflows/${name}`, "utf8");
    assert.doesNotMatch(text, /node-version:/, `${name} pins a Node version itself`);
    const setups = text.match(/uses: actions\/setup-node@/g)?.length ?? 0;
    const pinned = text.match(/node-version-file: \.nvmrc/g)?.length ?? 0;
    assert.equal(pinned, setups, `${name} must read .nvmrc in every setup-node step`);
  }
});

function runPreflight(environment) {
  return spawnSync(
    process.execPath,
    ["scripts/deployment-preflight.mjs", "--strict", "--no-env-file"],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        ...environment,
      },
    },
  );
}

test("deployment preflight accepts a complete production configuration", () => {
  const result = runPreflight(validEnvironment);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Deployment configuration is ready/);
  assert.doesNotMatch(result.stdout, /secret_example/);
});

test("deployment preflight rejects placeholders and mismatched Clerk key modes", () => {
  const result = runPreflight({
    ...validEnvironment,
    NEXT_PUBLIC_CONVEX_URL: "https://your-deployment.convex.cloud",
    CLERK_SECRET_KEY: "sk_test_secret_example",
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /NEXT_PUBLIC_CONVEX_URL/);
  assert.match(result.stderr, /same Clerk environment/);
  assert.doesNotMatch(result.stderr, /secret_example/);
});

test("deployment preflight requires server-only Convex variables in strict mode", () => {
  const environment = { ...validEnvironment };
  delete environment.CLERK_FRONTEND_API_URL;
  delete environment.CONNECTOR_ENCRYPTION_KEY;
  const result = runPreflight(environment);

  assert.equal(result.status, 1);
  assert.match(result.stderr, /CLERK_FRONTEND_API_URL/);
  assert.match(result.stderr, /CONNECTOR_ENCRYPTION_KEY/);
});

test("deployment preflight rejects a deploy key for a different Convex deployment", () => {
  const result = runPreflight({
    ...validEnvironment,
    NEXT_PUBLIC_CONVEX_URL: "https://public-profile.convex.cloud",
    CONVEX_DEPLOY_KEY: "prod:different-backend|secret-value",
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /targets a different Convex deployment/);
  assert.doesNotMatch(result.stderr, /different-backend/);
  assert.doesNotMatch(result.stderr, /secret-value/);
});
