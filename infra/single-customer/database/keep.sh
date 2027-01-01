#!/bin/sh
# PostgreSQL calls this with each finished piece of its log: $1 its path, $2 its name. The piece is kept beside the base copies (docs/cloud/single-customer.md#backup-and-restore).
# Without a base copy no piece is of use, so none is kept before the first one.
set -eu
kept=/var/lib/postgresql/backup/wal
[ -n "$(ls -A /var/lib/postgresql/backup/base)" ] || exit 0
gzip -c "$1" > "$kept/$2.gz.part"
sync "$kept/$2.gz.part"
mv -f "$kept/$2.gz.part" "$kept/$2.gz"
