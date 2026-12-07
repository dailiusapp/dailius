#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
command -v docker >/dev/null || { echo 'Docker is required for local Supabase.' >&2; exit 1; }
command -v supabase >/dev/null || { echo 'Supabase CLI is required.' >&2; exit 1; }

stack_dir=$(mktemp -d)
export DAILIUS_E2E_PROJECT="dailius-e2e-$(node -p 'crypto.randomBytes(8).toString("hex")')"
echo "Disposable Supabase workdir: $stack_dir"
mkdir "$stack_dir/supabase"
sed "s/dailius-e2e/$DAILIUS_E2E_PROJECT/" e2e/config.toml > "$stack_dir/supabase/config.toml"
cp -R supabase/migrations "$stack_dir/supabase/"
cleanup() {
  if supabase stop --workdir "$stack_dir" --no-backup; then
    rm -r -- "$stack_dir"
  else
    echo "Inspect leftover disposable stack in $stack_dir" >&2
  fi
}
trap cleanup EXIT
supabase start --workdir "$stack_dir"
NEXT_PUBLIC_SUPABASE_ANON_KEY=$(supabase status --workdir "$stack_dir" -o json | node -pe 'JSON.parse(require("fs").readFileSync(0)).ANON_KEY || ""')
export NEXT_PUBLIC_SUPABASE_ANON_KEY
test -n "$NEXT_PUBLIC_SUPABASE_ANON_KEY"
npx --no-install playwright test "$@"
