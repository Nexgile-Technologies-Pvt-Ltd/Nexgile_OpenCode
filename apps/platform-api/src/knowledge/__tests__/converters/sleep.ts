// A converter that never answers (ingest-worker.test.ts: the timeout kills it).
await Bun.stdin.arrayBuffer()
await Bun.sleep(600_000)
