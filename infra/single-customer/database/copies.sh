#!/bin/sh
# Keeps a whole copy of the database of each day (docs/cloud/single-customer.md#backup-and-restore), and of its log what came since the oldest of them:
#
#   copies.sh         the service `copies`: one at the first start, and then whenever the newest one is a day old
#   copies.sh now     one more, and the end
#   copies.sh fresh   whether the newest one is as new as it should be: the health of the service
set -eu
backup=/var/lib/postgresql/backup
export PGHOST=127.0.0.1 PGUSER=cowork
DAY=86400 LATE=7200

names() { ls "$backup/base" | grep -E '^[0-9]{8}T[0-9]{6}Z$' || true; }
age() {
  newest=$(names | tail -n 1)
  [ -n "$newest" ] || { echo 9999999999; return; }
  echo $(($(date +%s) - $(date -u -d "$(echo "$newest" | sed -E 's/(....)(..)(..)T(..)(..)(..)Z/\1-\2-\3 \4:\5:\6/')" +%s)))
}
copy() {
  rm -rf "$backup"/base/*.part
  # with the piece of the log that makes it whole by itself
  pg_basebackup -D "$backup/base/new.part" --format=tar --gzip --wal-method=fetch --checkpoint=fast --no-password || { rm -rf "$backup/base/new.part"; return 1; }
  sync
  # by its end: from then on a time can be restored with it
  name=$(date -u +%Y%m%dT%H%M%SZ)
  mv "$backup/base/new.part" "$backup/base/$name"
  echo "A copy of the database: $name, $(du -sh "$backup/base/$name" | cut -f 1)"
  names | head -n "-${COWORK_KEEP_COPIES:-7}" | while read -r old; do rm -rf "$backup/base/$old"; done
  first=$(tar -xzOf "$backup/base/$(names | head -n 1)/base.tar.gz" backup_label | sed -n 's/^START WAL LOCATION: .*(file \([0-9A-F]*\))$/\1/p')
  pg_archivecleanup -x .gz "$backup/wal" "$first"
}

case ${1:-} in
  now) copy ;;
  fresh) [ "$(age)" -lt $((DAY + LATE)) ] ;;
  *)
    trap 'exit 0' TERM INT
    while :; do
      if [ "$(age)" -ge $DAY ]; then copy || echo 'No copy was made: the next try is in ten minutes.' >&2; fi
      sleep 600 &
      wait $!
    done
    ;;
esac
