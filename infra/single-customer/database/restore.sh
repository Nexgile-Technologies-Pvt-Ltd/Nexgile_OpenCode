#!/bin/sh
# Brings the database back to an earlier moment (docs/cloud/single-customer.md#backup-and-restore), while the installation is stopped:
#
#   restore.sh '2027-01-01 09:30'   to that time (UTC unless it says another zone)
#   restore.sh latest               to the last thing that is known, such as after a broken disk
#   restore.sh undo                 back to what was there before the last restore
#
# What was there stays beside it until the next restore. PostgreSQL reads the log up to that time when it starts again.
set -eu
backup=/var/lib/postgresql/backup data=/var/lib/postgresql/data
now=$data/now before=$data/before

if [ -z "${1:-}" ]; then
  echo "restore '<time>' | latest | undo. Copies: $(ls "$backup/base" | tr '\n' ' ')" >&2
  exit 2
fi
if pg_isready -q -h db -t 3; then
  echo 'The database runs: docker compose stop, then again.' >&2
  exit 1
fi

if [ "$1" = undo ]; then
  [ -d "$before" ] || { echo 'There was no restore.' >&2; exit 1; }
  touch "$data/restoring"
  rm -rf "$now"
  # what the restored one wrote is undone as well: otherwise the next restore would follow its log
  line=$(pg_controldata -D "$before" | sed -n "s/^Latest checkpoint's TimeLineID: *//p")
  for piece in "$backup"/wal/*.gz; do
    name=${piece##*/}
    [ ! -e "$piece" ] || [ "$((0x$(echo "$name" | cut -c 1-8)))" -le "$line" ] || rm -f "$piece"
  done
  for one in "$backup"/base/*; do
    [ "$(tar -xzOf "$one/base.tar.gz" backup_label | sed -n 's/^START TIMELINE: //p')" -le "$line" ] || rm -rf "$one"
  done
  mv "$before" "$now"
  rm -f "$data/restoring"
  echo 'The database is as it was before the restore. Next: docker compose up -d --wait'
  exit 0
fi

if [ "$1" = latest ]; then
  until='' upto=99999999T999999Z
else
  until=$(date -u -d "$1" '+%Y-%m-%d %H:%M:%S+00') && upto=$(date -u -d "$1" +%Y%m%dT%H%M%SZ) || { echo "\"$1\" is no time, such as '2027-01-01 09:30'" >&2; exit 2; }
  [ "$(date -u +%Y%m%dT%H%M%SZ)" \> "$upto" ] || { echo "$until is not over yet." >&2; exit 2; }
fi
copy=$(ls "$backup/base" | grep -E '^[0-9]{8}T[0-9]{6}Z$' | while read -r one; do [ "$one" \> "$upto" ] || echo "$one"; done | tail -n 1)
if [ -z "$copy" ]; then
  echo "No copy is as old as that. There is: $(ls "$backup/base" | tr '\n' ' ')" >&2
  exit 1
fi

if [ -e "$data/restoring" ] && [ -d "$before" ]; then
  # the one before this ended half way: what was there is kept already
  rm -rf "$now"
else
  rm -rf "$before"
  touch "$data/restoring"
  [ ! -d "$now" ] || mv "$now" "$before"
fi
install -d -m 700 "$now"
tar -xzf "$backup/base/$copy/base.tar.gz" -C "$now"
# the pieces of the log that were not finished when it stopped
if [ -d "$before/pg_wal" ]; then
  for piece in "$before"/pg_wal/[0-9A-F]*; do
    [ ! -f "$piece" ] || [ -e "$backup/wal/${piece##*/}.gz" ] || [ -e "$now/pg_wal/${piece##*/}" ] || cp "$piece" "$now/pg_wal/"
  done
fi
cat >> "$now/postgresql.auto.conf" <<EOF
restore_command = 'gunzip -c $backup/wal/%f.gz > %p'
recovery_target_time = '$until'
recovery_target_action = 'promote'
recovery_target_timeline = 'latest'
EOF
touch "$now/recovery.signal"
rm -f "$data/restoring"
echo "The copy $copy is in place. The next start reads the log ${until:-to its end}${until:+ at the latest}: docker compose up -d --wait"
