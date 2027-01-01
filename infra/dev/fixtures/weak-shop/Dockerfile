# The made-up weak shop (SCN-6), a target for attack-test runs in the test stack. Deliberately insecure; test use only.
FROM oven/bun:1-alpine
WORKDIR /app
COPY api.ts holes.ts server.ts ./
ENV PORT=8099
EXPOSE 8099
USER bun
CMD ["bun", "server.ts"]
