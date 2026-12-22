// A converter that prints text instead of its JSON answer (ingest-worker.test.ts: that is a convert_error).
await Bun.stdin.arrayBuffer()
process.stdout.write('# Text of the file, not an answer')
