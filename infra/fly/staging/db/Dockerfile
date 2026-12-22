# syntax=docker/dockerfile:1.7
# Staging's PostgreSQL on Fly.io (ADR 0015): the Docker official image, pinned by tag and digest, with this folder's
# settings, access rules and start script. Build from this folder (fly.toml's [build] does):
#
#   fly deploy --config infra/fly/staging/db/fly.toml --remote-only --ha=false
#
# The server version follows the image: 16.16 on 2026-12-17 (RDS ran 16.13; the same major, a newer patch level).
# A new minor needs only a new tag and digest here; a new major needs a dump and restore (docs/cloud/fly.md).
# pgvector (search by meaning, ADR 0021) comes from its own image of the same PostgreSQL major and Debian release, by
# digest: no package is downloaded while this image is built. Its files alone change nothing; the superuser creates the
# extension once (docs/cloud/fly.md, "Search by meaning").
FROM pgvector/pgvector:1.0.0-pg16-trixie@sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30 AS pgvector

FROM postgres:16.16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811

COPY --from=pgvector /usr/lib/postgresql/16/lib/vector.so /usr/lib/postgresql/16/lib/
COPY --from=pgvector /usr/share/postgresql/16/extension/vector.control /usr/share/postgresql/16/extension/vector--*.sql /usr/share/postgresql/16/extension/

COPY start.sh /usr/local/bin/nexgile-db-start
COPY postgresql.conf pg_hba.conf /etc/nexgile/
RUN chmod 0755 /usr/local/bin/nexgile-db-start && chmod 0644 /etc/nexgile/postgresql.conf /etc/nexgile/pg_hba.conf

# The volume holds the data folder and the TLS files; start.sh prepares both as root, and the official entrypoint
# then runs the server as the postgres user (uid 999).
ENV PGDATA=/data/pgdata
ENTRYPOINT ["nexgile-db-start"]
CMD ["postgres", "-c", "config_file=/etc/nexgile/postgresql.conf", "-c", "hba_file=/etc/nexgile/pg_hba.conf"]
