# syntax=docker/dockerfile:1.7
# The program that measures from outside how often the hosted Runtimes of an installation are there (RDY-8). It runs at two places or more, away from the Runtimes and from the platform:
# docs/agents/hosted-runtime-operators.md#measure-from-two-places has the steps. It is one file without a package, opens no port, and only calls out.
#
#   docker build -t nexgile/hosted-measure:dev infra/hosted/measure
#
# Release rules (infra/tests/hosted-measure.test.ts): the image is named by tag and digest, runs as a numeric non-root uid, has a HEALTHCHECK, and carries the OCI labels.
FROM oven/bun:1.4.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4
# Debian's security and point-release updates, as in Dockerfile.api
RUN set -eu; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --no-install-recommends; \
    rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb; \
    install -d -m 700 -o 10001 -g 10001 /var/lib/nexgile-measure
COPY measure.ts /app/measure.ts
USER 10001:10001
WORKDIR /var/lib/nexgile-measure

# It has no port to be asked at, so its health is a file that it writes after every minute.
HEALTHCHECK --interval=60s --timeout=10s --start-period=150s --retries=2 \
  CMD ["bun", "--no-env-file", "/app/measure.ts", "health"]

ENTRYPOINT ["bun", "--no-env-file", "/app/measure.ts"]
CMD ["run"]

ARG GIT_SHA=dev
ARG VERSION=0.0.0-dev
LABEL org.opencontainers.image.source="https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode" \
      org.opencontainers.image.revision="${GIT_SHA}" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.vendor="Nexgile Technologies Pvt Ltd" \
      org.opencontainers.image.title="Nexgile Hosted Measure" \
      org.opencontainers.image.url="https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode" \
      org.opencontainers.image.description="Measures from outside how often the Runtimes that an installation of Nexgile runs for customers are there"
