# Studio's test Runtime of staging on Fly.io ("the sandbox"; docs/cloud/fly.md, "Studio's test Runtime"): one image
# with the three programs that start.sh runs in one Machine. The commands are at the top of fly.toml.
#
# - The Runtime comes out of its own image (infra/Dockerfile.agent-runtime), built first into this app's registry.
#   The first FROM names it by digest.
# - PostgreSQL is the image the final stage starts from, the one staging's own database uses (infra/fly/staging/db).
# - The made-up business systems are one file, bundled before the build: the build context is this folder.
FROM registry.fly.io/nexgile-staging-studio-runtime:runtime-4a8cb8bea7e3@sha256:ecd7440d6bf7cafdf5840ac181a9aece530fcbf1b184259bb7a9b47c2f37e5ad AS runtime

FROM postgres:16.16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811
RUN set -eu; \
    groupadd --gid 10001 agents; \
    useradd --uid 10001 --gid 10001 --home-dir /var/lib/nexgile-agents --no-create-home --shell /usr/sbin/nologin agents; \
    groupadd --gid 10002 madeup; \
    useradd --uid 10002 --gid 10002 --home-dir /tmp --no-create-home --shell /usr/sbin/nologin madeup; \
    install -d -m 700 -o 10001 -g 10001 /var/lib/nexgile-agents; \
    install -d -m 755 /etc/nexgile-agents /etc/nexgile-sandbox /opt/made-up /usr/local/lib/nexgile-sandbox
COPY --from=runtime /usr/local/bin/bun /usr/local/bin/bun
COPY --from=runtime /usr/local/bin/nexgile-agent-runtime /usr/local/bin/nexgile-agent-runtime
COPY --from=runtime /app /app
COPY --from=runtime /usr/share/doc/nexgile /usr/share/doc/nexgile
COPY dist/fake-business.js /opt/made-up/fake-business.js
COPY runtime.yaml /etc/nexgile-agents/runtime.yaml
COPY pg_hba.conf /etc/nexgile-sandbox/pg_hba.conf
COPY env.sh /usr/local/lib/nexgile-sandbox/env.sh
COPY start.sh /usr/local/bin/nexgile-sandbox-start
COPY sandbox-runtime.sh /usr/local/bin/sandbox-runtime
COPY sandbox-ready.sh /usr/local/bin/sandbox-ready
RUN set -eu; \
    chmod 0755 /usr/local/bin/bun /usr/local/bin/nexgile-agent-runtime /usr/local/bin/nexgile-sandbox-start /usr/local/bin/sandbox-runtime /usr/local/bin/sandbox-ready; \
    chmod 0644 /opt/made-up/fake-business.js /etc/nexgile-agents/runtime.yaml /etc/nexgile-sandbox/pg_hba.conf /usr/local/lib/nexgile-sandbox/env.sh
ARG VERSION=0.0.0-dev
ENV NODE_ENV=production \
    BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 \
    NEXGILE_AGENTS_VERSION=${VERSION} \
    PGDATA=/data/pgdata
# start.sh begins as root (the volume, PostgreSQL's own user) and runs each program as a user of its own
ENTRYPOINT ["nexgile-sandbox-start"]
