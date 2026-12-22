// A converter that prints the names of the variables it was given (ingest-worker.test.ts: only PATH and TMPDIR).
await Bun.stdin.arrayBuffer()
process.stdout.write(JSON.stringify({ markdown: JSON.stringify(Object.keys(process.env).sort()), report: [], converterVersion: 1 }))
