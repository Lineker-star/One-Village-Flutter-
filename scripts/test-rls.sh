#!/usr/bin/env bash
# Builds a throwaway database from every migration and runs the RLS / storage / privilege tests.
# Needs psql and superuser access to a PostgreSQL 17 server (a local install or a CI service).
# Connection comes from the usual PGHOST / PGPORT / PGUSER / PGPASSWORD variables.
#   npm run test:rls        (or: PGPORT=54329 bash scripts/test-rls.sh)
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${RLS_TEST_DB:-ov_rls_test}"
PSQL=(psql -X -q -v ON_ERROR_STOP=1)

"${PSQL[@]}" -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" >/dev/null
"${PSQL[@]}" -d "$DB" -f supabase/tests/supabase-shim.sql >/dev/null
for f in supabase/migrations/*.sql; do
  # PostGIS is not installed here: drop the extension and map the geometry column to text.
  sed -E 's/CREATE EXTENSION IF NOT EXISTS postgis;//I; s/GEOMETRY\(POINT, *4326\)/text/I' "$f" \
    | "${PSQL[@]}" -d "$DB" -f - >/dev/null 2>/tmp/rls-migration-err.txt \
    || { echo "Migration failed: $(basename "$f")"; grep -m5 ERROR /tmp/rls-migration-err.txt; exit 1; }
done
echo "Applied $(ls supabase/migrations/*.sql | wc -l) migrations to $DB."

set +e
out=$("${PSQL[@]}" -d "$DB" -f supabase/tests/rls_security.sql 2>&1)
status=$?
set -e
printf '%s\n' "$out" | grep -E "(PASS|FAIL)" | sed -E 's/^.*NOTICE:  //'
printf '%s\n' "$out" | grep -E "RLS tests" | sed -E 's/^.*(ERROR|NOTICE):  //'
"${PSQL[@]}" -d postgres -c "DROP DATABASE IF EXISTS $DB" >/dev/null
exit $status
