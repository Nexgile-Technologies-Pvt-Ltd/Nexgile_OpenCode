# syntax=docker/dockerfile:1.7
# Staging's PostgreSQL on Fly.io (ADR 0015): the Docker official image, pinned by tag and digest, with this folder's
# settings, access rules and start script. Build from this folder (fly.toml's [build] does):
#
#   fly deploy --config infra/fly/staging/db/fly.toml --remote-only --ha=false
#
# The server version follows the image: 16.16 on 2026-12-17 (RDS ran 16.13; the same major, a newer patch level).
# A new minor needs only a new tag and digest here; a new major needs a dump and restore (docs/cloud/fly.md).
FROM postgres:16.16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811

COPY start.sh /usr/local/bin/nexgile-db-start
COPY postgresql.conf pg_hba.conf /etc/nexgile/
RUN chmod 0755 /usr/local/bin/nexgile-db-start && chmod 0644 /etc/nexgile/postgresql.conf /etc/nexgile/pg_hba.conf

# The volume holds the data folder and the TLS files; start.sh prepares both as root, and the official entrypoint
# then runs the server as the postgres user (uid 999).
ENV PGDATA=/data/pgdata
ENTRYPOINT ["nexgile-db-start"]
CMD ["postgres", "-c", "config_file=/etc/nexgile/postgresql.conf", "-c", "hba_file=/etc/nexgile/pg_hba.conf"]
