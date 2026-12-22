// A converter whose text is 50,000 line breaks (ingest-worker.test.ts: JSON writes each as two characters, and the
// character cap counts the text, not the JSON).
await Bun.stdin.arrayBuffer()
process.stdout.write(JSON.stringify({ markdown: '\n'.repeat(50_000), report: [], converterVersion: 1 }))
