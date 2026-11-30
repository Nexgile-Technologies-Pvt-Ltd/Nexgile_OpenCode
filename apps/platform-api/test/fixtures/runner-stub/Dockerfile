# PLT-07 step 14: a stand-in for RUN-02's runner image in the Docker provider's tests and the manual check.
#   docker build -t nexgile/runner-stub:dev apps/platform-api/test/fixtures/runner-stub
# It answers /health and /ready on 9101, accepts TCP on 9100 and exits 0 on SIGTERM. PLT-15 extends it: it reads the
# bootstrap file, registers with NEXGILE_PLATFORM_URL and heartbeats (stub.ts); rebuild after a change. /data is created for uid 10001, as RUN-02's image does, so a new volume mounted there
# is writable by the runner. WORKDIR matters: the base image's /home/bun/app is closed to uid 10001, and Bun 1.3.10
# started in a folder it cannot read sees an empty process.env.
FROM oven/bun:1.3.10-slim
RUN mkdir -p /data/config /data/home /data/workspace && chown -R 10001:10001 /data
USER 10001:10001
WORKDIR /stub
COPY stub.ts /stub/
CMD ["bun", "/stub/stub.ts"]
