#!/usr/bin/env bash
# Run the whole app with nobody at the keyboard: a local Supabase stack, a
# production build of web/, and Playwright browsers that each hold a throwaway
# Testnet wallet. Nothing here reads or writes the hosted project.
#
#   scripts/self-run.sh         start the stack, build, run web/integration/self-run
#   scripts/self-run.sh v1      the same with milestone_proof_v2 off: the v1 flow only
#   scripts/self-run.sh batch   only anchoring a batch of 10 milestones on v2
#   scripts/self-run.sh invites  only inviting somebody who has no account
#   scripts/self-run.sh stop    stop this stack and delete its data
#
# The stack runs from a patched copy of supabase/ in .self-run/, on its own ports
# and under its own name, so it can sit beside another project's local stack.
# Needs Docker. Transactions are real ones on Stellar Testnet.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
work="$root/.self-run"
app_port=3210
# The first three digits of the stack's ports, for when another stack is on 553xx.
ports="${SELF_RUN_PORTS:-553}"

# The CLI version CI pins; see supabase_cli in scripts/ci-local.sh.
cli_version="$(awk '/supabase\/setup-cli/{f=1} f&&/version:/{print $2; exit}' "$root/.github/workflows/ci.yml")"
supabase_cli() { npx --yes "supabase@$cli_version" --workdir "$work" "$@"; }

if [[ "${1:-}" == "stop" ]]; then
  supabase_cli stop --no-backup
  exit
fi

mkdir -p "$work"
rm -rf "$work/supabase/migrations"
cp -R "$root/supabase" "$work/"
# 543xx are the CLI's default ports. Email sign-in is on, as it is in
# production; public signup stays off under [auth].
sed -E \
  -e 's/^project_id = .*/project_id = "qdit-self-run"/' \
  -e "s/(127\.0\.0\.1:|port = )543/\1$ports/" \
  -e "s/(127\.0\.0\.1|localhost):3000/\1:$app_port/g" \
  -e '/^\[auth\.email\]/,/^\[/ s/^enable_signup = false/enable_signup = true/' \
  "$root/supabase/config.toml" > "$work/supabase/config.toml"

if supabase_cli status >/dev/null 2>&1; then
  supabase_cli db reset
else
  supabase_cli start >/dev/null
fi

status="$(supabase_cli status -o env 2>/dev/null)"
value() { sed -nE "s/^$1=\"?([^\"]*)\"?$/\1/p" <<<"$status"; }

# Set here, these win over web/.env.local, which points at production.
export NEXT_PUBLIC_SUPABASE_URL="$(value API_URL)"
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$(value PUBLISHABLE_KEY)"
export SUPABASE_SECRET_KEY="$(value SECRET_KEY)"
export NEXT_PUBLIC_SITE_URL="http://127.0.0.1:$app_port"
export NEXT_PUBLIC_STELLAR_NETWORK=testnet
export NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID="$(sed -nE 's/^NEXT_PUBLIC_MILESTONE_PROOF_CONTRACT_ID="(.*)"/\1/p' "$root/web/.env.example")"
export SELF_RUN_PORT="$app_port"
# The v2 id comes from its generated bindings, so it can't drift from them.
export NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID=""
specs=(v1-flow)
if [[ "${1:-}" != "v1" ]]; then
  NEXT_PUBLIC_MILESTONE_PROOF_V2_CONTRACT_ID="$(sed -nE 's/^ *contractId: "(C[A-Z2-7]{55})".*/\1/p' "$root/web/src/lib/chain/bindings-v2.ts")"
  specs=(v1-flow v2-flow v2-approvals v2-batch)
fi
[[ "${1:-}" == "batch" ]] && specs=(v2-batch)
# On its own: with the other flows before it, the sign-ups come fast enough to be
# refused by the app's own rate limit.
[[ "${1:-}" == "invites" ]] && specs=(invites.spec)

[[ "$NEXT_PUBLIC_SUPABASE_URL" == http://127.0.0.1:* ]] || { echo "self-run: refusing a Supabase URL that is not local" >&2; exit 1; }
[[ -n "$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" && -n "$SUPABASE_SECRET_KEY" ]] || { echo "self-run: the local stack gave no API keys" >&2; exit 1; }

cd "$root/web"
export STELLAR_AUTH_SERVER_SECRET="$(node -e 'console.log(require("@stellar/stellar-sdk").Keypair.random().secret())')"
npx playwright test -c integration/self-run/playwright.config.ts "${specs[@]}"
