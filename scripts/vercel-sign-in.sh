# shellcheck shell=bash
# Signs a release job in to Vercel. Source it from a job that runs in
# production-frontend with `id-token: write`:
#
#   . scripts/vercel-sign-in.sh
#
# Afterwards VERCEL_TOKEN works for this step alone, and SIGN_IN says which way
# it came: "policy" or "key".
#
# policy: GitHub vouches for this job, and Vercel's OIDC policy gives it a token
#   that lasts 30 minutes. Nothing is stored, so nothing expires between releases.
#   https://vercel.com/docs/cli/oidc
# key: the saved VERCEL_TOKEN secret, used only while it still exists and only
#   if Vercel refuses the policy. Deleting the secret ends this way for good.
#
# The website check leaves SIGN_IN empty to find the way that works. The
# frontend job passes the way the check proved, so it can't use another one.
# FAILURE_NOTE, if set, ends every reason for stopping.

vercel_sign_in() {
  local way="${SIGN_IN:-}" saved_key="${VERCEL_TOKEN:-}" note="${FAILURE_NOTE:+ $FAILURE_NOTE}" why="" id_token="" answer="" status="" reason="" lasts=""
  VERCEL_TOKEN=""
  SIGN_IN=""
  case "$way" in
    "" | policy | key) ;;
    *)
      echo "::error::SIGN_IN must be policy, key or empty.$note"
      return 1
      ;;
  esac

  if [ "$way" != "key" ]; then
    # Both answers hold a token, so neither is ever printed. curl reads the
    # tokens it sends from stdin, which keeps them out of the process list.
    id_token="$(printf 'header = "Authorization: bearer %s"\n' "${ACTIONS_ID_TOKEN_REQUEST_TOKEN:-}" |
      curl --silent --fail --retry 2 --max-time 30 --config - "${ACTIONS_ID_TOKEN_REQUEST_URL:-}" |
      jq -r '.value // empty' 2> /dev/null)" || id_token=""
    if [ -z "$id_token" ]; then
      why="GitHub gave this job no identity token"
    else
      echo "::add-mask::$id_token"
      # cl_HYyO... is Vercel CLI's public client ID, the same for every team.
      answer="$(printf '%s' "$id_token" |
        curl --silent --retry 2 --max-time 30 --write-out '\n%{http_code}' \
          --data "grant_type=urn:ietf:params:oauth:grant-type:token-exchange" \
          --data "client_id=cl_HYyOPBNtFMfHhaUn9L4QPfTZz6TP47bp" \
          --data "subject_token_type=urn:ietf:params:oauth:token-type:id_token" \
          --data "requested_token_type=urn:ietf:params:oauth:token-type:access_token" \
          --data-urlencode "team_id_or_slug=${VERCEL_ORG_ID:-}" \
          --data-urlencode "subject_token@-" \
          "https://api.vercel.com/login/oauth/token")" || true
      status="${answer##*$'\n'}"
      answer="${answer%$'\n'*}"
      if [ "$status" = "200" ]; then
        VERCEL_TOKEN="$(jq -r '.access_token // empty' <<< "$answer" 2> /dev/null)" || VERCEL_TOKEN=""
      fi
      if [ -n "$VERCEL_TOKEN" ]; then
        echo "::add-mask::$VERCEL_TOKEN"
        SIGN_IN="policy"
        echo "Signed in to Vercel with the OIDC policy. No saved key was used."
        # vercel deploy uses this one token until the site is live. The frontend
        # job may take 20 minutes, and a token that ends sooner fails a slow deploy.
        lasts="$(jq -r '.expires_in // empty | numbers | floor' <<< "$answer" 2> /dev/null)" || lasts=""
        if [ -n "$lasts" ] && [ "$lasts" -lt 1200 ]; then
          echo "::warning::The OIDC policy's token lasts $((lasts / 60)) minutes, and a slow deploy can take 20. Set the policy's token lifetime to 30 minutes. See docs/DEPLOYMENT.md, Signing in to Vercel."
        fi
        return 0
      fi
      # Only Vercel's short reason, and only plain characters from it.
      reason="$(jq -r '.error_description // .error.message // .error // empty | strings' <<< "$answer" 2> /dev/null | tr -cd 'A-Za-z0-9 ._-' | cut -c1-120)" || reason=""
      why="Vercel refused the OIDC policy (HTTP ${status:-000}${reason:+, $reason})"
    fi
  fi

  if [ "$way" = "policy" ]; then
    echo "::error::$why. See docs/DEPLOYMENT.md, Signing in to Vercel.$note"
    return 1
  fi
  if [ -z "$saved_key" ]; then
    echo "::error::${why:-The website check used the saved key}, and no VERCEL_TOKEN is saved to fall back on. See docs/DEPLOYMENT.md, Signing in to Vercel.$note"
    return 1
  fi
  if [ -n "$why" ]; then
    echo "::warning::$why, so this release uses the saved VERCEL_TOKEN. See docs/DEPLOYMENT.md, Signing in to Vercel."
  fi
  VERCEL_TOKEN="$saved_key"
  SIGN_IN="key"
}

vercel_sign_in || exit 1
export VERCEL_TOKEN SIGN_IN
