#!/bin/sh
# Starts PostgreSQL of an installation on one machine (../compose.yaml). Docker makes the folder of a new volume root's: the copies need one of the server's own.
set -eu
backup=/var/lib/postgresql/backup data=/var/lib/postgresql/data
install -d -o postgres -g postgres -m 700 "$backup" "$backup/wal" "$backup/base"
if [ -e "$data/restoring" ]; then
  echo "A restore ended half way. Say it again: docker compose run --rm restore '<time>' | latest | undo" >&2
  exit 1
fi
# a new database would write its log over the one that is kept of the old one
if [ ! -e "$PGDATA/PG_VERSION" ] && [ -n "$(ls "$backup/base")" ]; then
  echo 'The database is gone, and there are copies of it: docker compose run --rm restore latest. For a new and empty one, move the copies away first.' >&2
  exit 1
fi
# the first start ended while it made the database (`made.sh` is its last step): nobody has written into it, and what is there does not run. It is made again from the beginning
if [ ! -e "$PGDATA/made" ] && [ -n "$(ls -A "$PGDATA" 2> /dev/null)" ] && [ -z "$(ls "$backup/base")" ]; then
  echo 'The first start ended before the database was made, so it is made again. What was there lies beside it, in the folder "unfinished".' >&2
  rm -rf "$data/unfinished"
  mv "$PGDATA" "$data/unfinished"
fi
exec docker-entrypoint.sh "$@"
