#!/usr/bin/env bash
# Checks everything the website deploy needs from Vercel, before the backend
# deploys. On 2027-01-01 v0.3.6 deployed its backend and only then found that
# VERCEL_TOKEN had died. The website-check job in release.yml runs this; it only
# reads. It signs in through scripts/vercel-sign-in.sh, which needs
# `id-token: write`, and uses the saved VERCEL_TOKEN only if that fails.
# Needs VERCEL_ORG_ID, VERCEL_PROJECT_ID and GITHUB_OUTPUT.
set -euo pipefail

# The groundskeep team and its proper-respect project (brief K02). A missing
# environment variable falls back to a repository or org one, so each ID must
# be exactly this.
expected_org='team_MfB5K2Npy5oy5SFJ2g9nbL5W'
expected_project='prj_yxsUnnPW0ka8mkFr7l66eUSzJgT8'
# Warn while there is still time to replace the key before the next release.
warn_days=14
# How long a pass counts. The backend can wait hours for its approval, and the
# key can die meanwhile, so the backend job refuses a pass that ran out.
pass_seconds=$((24 * 3600))
# A key this close to its end could die before the website has deployed.
margin_seconds=3600

stop() {
  # ::error:: puts the reason at the top of the run page, not only in the log.
  echo "::error::$1 Nothing was deployed."
  exit 1
}

if [ "${VERCEL_ORG_ID:-}" != "$expected_org" ]; then
  stop "VERCEL_ORG_ID must be $expected_org. Set it on the production-frontend environment."
fi
if [ "${VERCEL_PROJECT_ID:-}" != "$expected_project" ]; then
  stop "VERCEL_PROJECT_ID must be $expected_project. Set it on the production-frontend environment."
fi

# Finds the way in that works: the OIDC policy, or else the saved key.
SIGN_IN=""
FAILURE_NOTE="Nothing was deployed."
. scripts/vercel-sign-in.sh
if [ "$SIGN_IN" = "policy" ]; then
  signed_in_with="the OIDC policy"
  fix="See docs/DEPLOYMENT.md, Signing in to Vercel."
else
  signed_in_with="VERCEL_TOKEN"
  fix="See docs/DEPLOYMENT.md, When the Vercel key dies."
fi

work="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/website-check.XXXXXX")"
trap 'rm -rf "$work"' EXIT
cd "$work"
api() {
  # Prints the HTTP status, 000 if Vercel can't be reached. The body goes to the
  # file named first and is never printed: it can hold account details.
  curl --silent --retry 2 --max-time 30 --output "$1" --write-out '%{http_code}' \
    -H "Authorization: Bearer $VERCEL_TOKEN" "https://api.vercel.com/$2" || true
}

status="$(api project.json "v9/projects/$VERCEL_PROJECT_ID?teamId=$VERCEL_ORG_ID")"
case "$status" in
  200) ;;
  401 | 403)
    if [ "$SIGN_IN" = "policy" ]; then
      stop "The OIDC policy signs in, but can't read the proper-respect project (HTTP $status). Check the policy's project and commands. $fix"
    fi
    stop "Vercel refused VERCEL_TOKEN (HTTP $status): it expired, was revoked, or can't reach the team. $fix"
    ;;
  404) stop "Vercel accepts $signed_in_with, but shows it no proper-respect project (HTTP 404). Check its team and project. $fix" ;;
  *) stop "Vercel's API answered HTTP ${status:-000}, so the website deploy can't be checked. Try again when Vercel is back." ;;
esac
if ! jq -e --arg id "$expected_project" '.id == $id' project.json > /dev/null; then
  stop "Vercel's answer doesn't describe the proper-respect project."
fi
if jq -e '.paused == true' project.json > /dev/null; then
  stop "Vercel has paused the proper-respect project, usually over a bill. Unpause it in Vercel first."
fi
# After an Instant Rollback, Vercel stops giving new deployments the domain
# until one is promoted, so the website would deploy without going live.
if jq -e '.autoAssignCustomDomains == false' project.json > /dev/null; then
  stop "New deployments don't take proper-respect.com, usually because of a rollback. Promote the deployment you want live first. See docs/releases/TEMPLATE.md, step 1."
fi

# vercel deploy reads the team before it uploads anything, and gives up if it can't.
status="$(api team.json "teams/$VERCEL_ORG_ID")"
if [ "$status" != "200" ]; then
  stop "Vercel accepts $signed_in_with, but won't let it read the team (HTTP ${status:-000}), which vercel deploy needs. $fix"
fi

now="$(date +%s)"
good_until=$((now + pass_seconds))
# Only a saved key can die while the backend waits: the policy gives the
# frontend job a new token. A key that has no expiry, or one Vercel won't
# describe, keeps the plain limit.
if [ "$SIGN_IN" = "key" ] && [ "$(api token.json "v5/user/tokens/current")" = "200" ]; then
  expires="$(jq -r '.token.expiresAt // empty | tonumber / 1000 | floor' token.json 2> /dev/null || true)"
  if [ -n "$expires" ]; then
    last_start=$((expires - margin_seconds))
    if [ "$last_start" -le "$now" ]; then
      stop "VERCEL_TOKEN expires within the hour. Replace it first. See docs/DEPLOYMENT.md, When the Vercel key dies."
    fi
    if [ "$last_start" -lt "$good_until" ]; then
      good_until="$last_start"
    fi
    days=$(((expires - now) / 86400))
    if [ "$days" -lt "$warn_days" ]; then
      echo "::warning::VERCEL_TOKEN stops working in $days days. Replace it before the next release. See docs/DEPLOYMENT.md, When the Vercel key dies."
    fi
  fi
fi
{
  echo "good_until=$good_until"
  # The frontend job signs in this way and no other.
  echo "sign_in=$SIGN_IN"
} >> "$GITHUB_OUTPUT"
echo "Vercel is ready for the website deploy."
