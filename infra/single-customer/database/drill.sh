#!/bin/sh
# The drill (docs/cloud/single-customer.md#backup-and-restore): the newest copy and the log come back in a place of their own, beside the installation, which goes on and notices nothing of it. Then
# the rows of every table are counted in both. It ends with 1 when a table is missing, or when more than one row in a hundred is.
set -eu
backup=/var/lib/postgresql/backup place=/tmp/drill
PGPASSWORD=$(cat /run/secrets/database-admin)
export PGPASSWORD PGUSER=cowork PGDATABASE=nexgile
live() { PGSSLMODE=verify-full PGSSLROOTCERT=/run/secrets/authorities psql -h db -qAtX -v ON_ERROR_STOP=1 "$@"; }
back() { psql -h /tmp -qAtX -v ON_ERROR_STOP=1 "$@"; }
ROWS="select format('select %L, count(*) from %I', relname, relname) from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace order by relname \\gexec"

copy=$(ls "$backup/base" | grep -E '^[0-9]{8}T[0-9]{6}Z$' | tail -n 1)
[ -n "$copy" ] || { echo 'There is no copy yet.' >&2; exit 1; }
began=$(date +%s)
# what was written until now comes along
piece=$(live -c 'select pg_walfile_name(pg_switch_wal())')
for _ in $(seq 60); do [ ! -e "$backup/wal/$piece.gz" ] || break; sleep 1; done
[ -e "$backup/wal/$piece.gz" ] || { echo "The log is not kept: $piece did not come within a minute." >&2; exit 1; }

install -d -m 700 "$place"
tar -xzf "$backup/base/$copy/base.tar.gz" -C "$place"
cat >> "$place/postgresql.auto.conf" <<EOF
restore_command = 'gunzip -c $backup/wal/%f.gz > %p'
recovery_target_time = ''
recovery_target_timeline = 'latest'
EOF
touch "$place/recovery.signal"
# it keeps nothing and nobody outside this container reaches it. The server says that it is there while it still reads the log, and answers only afterwards
fails() { tail -n 20 /tmp/drill.log >&2; exit 1; }
pg_ctl -D "$place" -s -w -t 3600 -l /tmp/drill.log -o "-c archive_mode=off -c hot_standby=off -c ssl=off -c listen_addresses= -c unix_socket_directories=/tmp" start || fails
until pg_isready -q -h /tmp; do pg_ctl -D "$place" status > /dev/null || fails; sleep 1; done
took=$(($(date +%s) - began))
echo "$ROWS" | back > /tmp/back
echo "$ROWS" | live > /tmp/live
pg_ctl -D "$place" -s -m immediate stop
for of in back live; do LC_ALL=C sort -o /tmp/$of /tmp/$of; done
LC_ALL=C join -t '|' -a 1 -e missing -o 0,1.2,2.2 /tmp/live /tmp/back | awk -F '|' -v copy="$copy" -v took="$took" '
  { tables++; live += $2; back += $3 }
  $3 == "missing" { bad++; print "  missing: " $1; next }
  $2 != $3 { differ++; off = $2 > $3 ? $2 - $3 : $3 - $2; if (off > 100 && off > $2 / 100) { bad++; print "  " $1 ": " $3 " of " $2 " rows" } }
  END {
    printf "The copy %s came back in %d s, with the log up to now: %d tables with %d rows, %d rows are there today. In %d tables something changed meanwhile.\n", copy, took, tables, back, live, differ
    exit bad > 0 || tables == 0
  }'
