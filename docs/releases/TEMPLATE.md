# Release vX.Y.Z

Copy this file to `docs/releases/vX.Y.Z.md` for each release. The owner runs
every step. Setup (GitHub environments, secrets, `PUBLIC_HANDLE`) is in
[v0.2.0.md](v0.2.0.md#one-time-setup).

1. **Undo a rollback first.** If production was rolled back since the last
   release, promote the deployment you want live before tagging, or the new
   deployment won't take the production domain:

   Use the pinned CLI from `release-tools/`, the same version the release
   workflow runs, not one fetched at run time:

   ```sh
   npm ci --ignore-scripts --prefix release-tools
   release-tools/node_modules/.bin/vercel promote <deployment-url>
   ```

2. **Publish the waiting draft** from the repository's Releases page
   ([the release button](../DEPLOYMENT.md#the-release-button)), or tag a commit
   on `main` by hand with the commands below. Either one creates the tag, and
   the tag starts the release. While the repository is public, each deploy then waits for
   your approval ([who can release](../DEPLOYMENT.md#who-can-release)).
   If the repository is private, nothing waits: `frontend` starts as soon as
   `backend` passes. A migration that must run between them then needs its
   own plan in this file, written before you tag:

   ```sh
   git fetch origin && git checkout origin/main
   git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z
   ```

3. **Approve the website check** in the Actions run, under **Review
   deployments** (it shows as `production-frontend`). It reads Vercel and
   changes nothing. If it fails, nothing was deployed: fix what it names, then
   choose **Re-run failed jobs**. Its log says how it
   [signed in to Vercel](../DEPLOYMENT.md#signing-in-to-vercel).
4. **Approve `backend`** the same way, and watch it. It deploys Convex and
   records `DEPLOYED_SHA`.
5. **Run any migration this release lists** (none by default), dry run first,
   before you approve `frontend`. If nothing waited for your approval, follow
   this release's own migration plan instead.
6. **Approve `frontend`** and watch it. It deploys, checks the production
   alias, and smoke tests `/`, `/$PUBLIC_HANDLE` and `/sitemap.xml`.
7. **Verify** signed out, then signed in as the owner.
8. **Check the refresh receipt.** Decide whether this release restarts the
   30-day receipt count (brief Section 10) and note it here.

If the frontend fails, use Vercel Instant Rollback and keep the backend. Never
reseed or run a destructive backend rollback.
