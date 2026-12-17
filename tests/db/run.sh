#!/usr/bin/env bash
# Runs the migration and the RLS tests on a throwaway local Postgres (16+).
set -euo pipefail
BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"
DIR="$(mktemp -d)"
PORT="${PG_PORT:-54329}"
HERE="$(cd "$(dirname "$0")" && pwd)"
trap '"$BIN/pg_ctl" -D "$DIR" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$DIR"' EXIT
"$BIN/initdb" -D "$DIR" -U postgres >/dev/null
"$BIN/pg_ctl" -D "$DIR" -o "-p $PORT -k $DIR -c listen_addresses=''" -l "$DIR/log" start >/dev/null
PSQL=(psql -X -q -h "$DIR" -p "$PORT" -U postgres -v ON_ERROR_STOP=1)
"${PSQL[@]}" -c 'create database t' >/dev/null
"${PSQL[@]}" -d t -f "$HERE/auth_stub.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261215000000_afterstate_pilot.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261215000000_afterstate_pilot.sql" >/dev/null # runs twice safely
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261215120000_checkins_and_catalog.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261215120000_checkins_and_catalog.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261216100000_purchases.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261216100000_purchases.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261216130000_free_plan.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261216130000_free_plan.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261216170000_welcome_email.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261216170000_welcome_email.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261216190000_gifts_family.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261216190000_gifts_family.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261217090000_contact_profile_privacy.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261217120000_personal_messages.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/../../supabase/migrations/20261217120000_personal_messages.sql" >/dev/null
"${PSQL[@]}" -d t -f "$HERE/rls_test.sql"
"${PSQL[@]}" -d t -f "$HERE/checkin_test.sql"
"${PSQL[@]}" -d t -f "$HERE/purchases_test.sql"
"${PSQL[@]}" -d t -f "$HERE/free_plan_test.sql"
"${PSQL[@]}" -d t -f "$HERE/welcome_test.sql"
"${PSQL[@]}" -d t -f "$HERE/gifts_test.sql"
"${PSQL[@]}" -d t -f "$HERE/personal_messages_test.sql"
