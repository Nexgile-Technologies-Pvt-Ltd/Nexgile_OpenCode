#!/bin/sh
# Runs as root when the Machine starts: prepares the volume and the server's TLS files, then hands over to the
# official entrypoint, which starts PostgreSQL as the postgres user.
#
# The certificate and key are app secrets (the base64 of each PEM file): PostgreSQL refuses a key file that anyone
# but its own user can read, so they are written here with the owner and mode it asks for, and then taken out of the
# environment the server inherits.
set -eu

mkdir -p /data/pgdata /data/tls
chown postgres:postgres /data/pgdata /data/tls
chmod 0700 /data/pgdata /data/tls

if [ -z "${NEXGILE_DB_TLS_CERT_B64:-}" ] || [ -z "${NEXGILE_DB_TLS_KEY_B64:-}" ]; then
  echo "nexgile-db-start: the secrets NEXGILE_DB_TLS_CERT_B64 and NEXGILE_DB_TLS_KEY_B64 are not set" >&2
  exit 1
fi
printf '%s' "$NEXGILE_DB_TLS_CERT_B64" | base64 -d > /data/tls/server.crt
(umask 077 && printf '%s' "$NEXGILE_DB_TLS_KEY_B64" | base64 -d > /data/tls/server.key)
chown postgres:postgres /data/tls/server.crt /data/tls/server.key
chmod 0644 /data/tls/server.crt
chmod 0600 /data/tls/server.key
unset NEXGILE_DB_TLS_CERT_B64 NEXGILE_DB_TLS_KEY_B64

exec docker-entrypoint.sh "$@"
