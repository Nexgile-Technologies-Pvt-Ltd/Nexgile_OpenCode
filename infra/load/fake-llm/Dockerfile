# syntax=docker/dockerfile:1.7
# The load fake model of OPS-08 (step 2): an OpenAI-compatible model that answers named scripts, so runner load costs
# nothing and behaves the same every run. Staging only: OPS-02's `api-service` module runs it as an internal service
# with no public route, and production never deploys it (server.ts also exits 1 with NEXGILE_ENV=production).
#
#   docker build -f infra/load/fake-llm/Dockerfile --build-arg GIT_SHA=$(git rev-parse HEAD) -t nexgile/load-fake-llm:dev .
#   docker run --rm -p 127.0.0.1:8080:8080 nexgile/load-fake-llm:dev
#
# Build from the repository root; Dockerfile.dockerignore next to this file sends only what the bundle needs. The
# model has no dependencies beyond Bun, so the first stage bundles server.ts with OPS-01's script format
# (infra/dev/fake-llm.ts) into one file and the image holds that bundle and the scripts. It follows OPS-03's image
# rules (infra/image-rules.ts): the Bun base by tag and digest, a numeric non-root user, a HEALTHCHECK and the OCI labels.

FROM oven/bun:1.3.10-slim@sha256:5d5863f35ad9b3acceee8dc134fb2b89f07831129eaeec81af2b19a23dabe3e0 AS build
WORKDIR /src
COPY infra/dev/fake-llm.ts infra/dev/fake-llm-front.ts infra/dev/fake-llm-config.ts infra/dev/guard.ts infra/dev/
COPY apps/electron/e2e/support/fake-llm-server.ts apps/electron/e2e/support/scripted-llm-server.ts apps/electron/e2e/support/
COPY infra/load/fake-llm/model.ts infra/load/fake-llm/server.ts infra/load/fake-llm/
RUN bun build infra/load/fake-llm/server.ts --target bun --outfile /out/server.js

FROM oven/bun:1.3.10-slim@sha256:5d5863f35ad9b3acceee8dc134fb2b89f07831129eaeec81af2b19a23dabe3e0
# The base's Debian packages upgraded, as in Dockerfile.api, so the image scan finds no fixed CRITICAL finding.
RUN set -eu; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends; \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb
WORKDIR /app
ENV PORT=8080
COPY --from=build /out/server.js /app/server.js
# The bundle looks for its scripts next to itself (model.ts's SCRIPTS_DIR)
COPY infra/load/fake-llm/scripts /app/scripts

# The base image's unprivileged user `bun`, by number; nothing in /app is writable by it.
USER 1000:1000
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || '8080') + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bun", "server.js"]

ARG GIT_SHA=dev
ARG VERSION=0.0.0-dev
LABEL org.opencontainers.image.source="https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.title="Nexgile load fake model (staging only)"
