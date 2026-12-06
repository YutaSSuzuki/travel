#!/usr/bin/env bash
set -euo pipefail
test_state="$(mktemp -d)"
trap 'rm -rf -- "$test_state"' EXIT
export TABI_TEST_STATE="$test_state"
wrangler d1 migrations apply DB --local --persist-to "$test_state"
npm run db:seed
wrangler pages dev --ip 127.0.0.1 --port 8790 --inspector-port 0 --persist-to "$test_state" \
  --binding LOCAL_DEMO=true --binding OPENAI_API_KEY= --binding INVITE_RESEND_KEY=
