# syntax=docker/dockerfile:1.7
# The relay of staging's database on port 443 (ADR 0015): Bun and one file, server.ts, which needs no package.
# Build from this folder (fly.toml's [build] does):
#
#   cd infra/fly/staging/db-relay && fly deploy --remote-only --ha=false
#
# The Bun release is the one the other cloud images use (scripts/__tests__/bun-version-pins.test.ts).
FROM oven/bun:1.4.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4

WORKDIR /app
COPY server.ts ./

ENV NODE_ENV=production
# The image's unprivileged user: the relay opens port 8080 and reads nothing but its own file
USER bun
EXPOSE 8080
CMD ["bun", "--no-env-file", "server.ts"]
