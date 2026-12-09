#!/bin/bash
# Spins up a throwaway local Postgres, applies the shim + migrations, runs behaviour tests.
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
D=$(mktemp -d /tmp/rs-pg.XXXX); chown postgres "$D"
BIN=/usr/lib/postgresql/16/bin
su postgres -c "$BIN/initdb -D $D -A trust >/dev/null"
su postgres -c "$BIN/pg_ctl -D $D -o '-p 54329 -c listen_addresses=' -w start >/dev/null"
trap "su postgres -c '$BIN/pg_ctl -D $D -m immediate stop >/dev/null'; rm -rf $D" EXIT
P="psql -h /var/run/postgresql -p 54329 -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "create database rs" >/dev/null
for f in "$HERE/shim.sql" "$HERE"/../migrations/*.sql "$HERE/behaviour.sql"; do
  echo "== $(basename $f)"; $P -d rs -f "$f"
done
