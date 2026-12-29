# The machine of a trial (HST-1; docs/agents/trial-runtime-operators.md says how it is built and switched on): the
# Runtime, a PostgreSQL of its own and the made-up business system that packages use, started by infra/trial/index.ts.
#
# - The Runtime comes out of its own image (infra/Dockerfile.agent-runtime), which the build gets as the context
#   `agent-runtime`, by digest. Without that context the build ends: there is no image of that name anywhere.
# - PostgreSQL is the image that this one starts from, the same as staging's own database uses (infra/fly/staging/db).
# - The platform starts it as it starts a runner: the same user, the same command at the same place, a read-only root,
#   and the volume at /data. nftables and tini are for infra/runner/security/fly-init.sh, as in infra/Dockerfile.runner.
# - The gateway through which a machine reaches Studio, and nothing else, runs from this image too
#   (`GATEWAY_COMMAND` of infra/runner/security/docker-egress.ts). It is one file, bundled before the build.
#
#   bun build apps/cloud-runner/src/egress-gateway.ts --target=bun --outfile infra/trial/dist/egress-gateway.ts
#   docker build -f infra/trial/Dockerfile --build-context agent-runtime=docker-image://<image>@sha256:<digest> \
#     --build-arg GIT_SHA=$(git rev-parse HEAD) --build-arg VERSION=<version of apps/electron/package.json> .
FROM postgres:16.16@sha256:a58e0deb74f7f4e9241cabc21dc18b9ba9d1e6d311fe099edbfd52fc8692c811
RUN set -eu; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates nftables tini; \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb; \
    groupadd --gid 10001 nexgile; \
    useradd --uid 10001 --gid 10001 --home-dir /data/home --no-create-home --shell /usr/sbin/nologin nexgile; \
    install -d -m 0700 -o 10001 -g 10001 /data
COPY --from=agent-runtime /usr/local/bin/bun /usr/local/bin/bun
COPY --from=agent-runtime /app /app
COPY --from=agent-runtime /usr/share/doc/nexgile /usr/share/doc/nexgile
COPY packages/server-core/src/office/x509.ts /app/packages/server-core/src/office/x509.ts
COPY infra/dev/guard.ts infra/dev/certificates.ts infra/dev/fake-business.ts /app/infra/dev/
COPY infra/dev/fake-business /app/infra/dev/fake-business
COPY infra/trial/index.ts /app/infra/trial/index.ts
COPY infra/trial/dist/egress-gateway.ts /app/apps/cloud-runner/src/egress-gateway.ts
RUN echo "import '/app/infra/trial/index.ts'" > /app/apps/cloud-runner/src/index.ts

ARG GIT_SHA=unknown
ARG VERSION=0.0.0-dev
LABEL org.opencontainers.image.source="https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.vendor="Nexgile Technologies Pvt Ltd" \
      org.opencontainers.image.title="Nexgile trial Runtime"
ENV NODE_ENV=production \
    BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 \
    NEXGILE_AGENTS_VERSION=${VERSION}
USER 10001:10001
WORKDIR /app/apps/cloud-runner
# the platform looks at the machine through its port, not through Docker
HEALTHCHECK NONE
ENTRYPOINT ["/usr/bin/tini", "--", "bun", "run", "/app/apps/cloud-runner/src/index.ts"]
CMD []
