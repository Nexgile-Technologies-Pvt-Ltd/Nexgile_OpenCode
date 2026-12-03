// A converter that cannot read the file (exit 2, as ingest-worker.ts on a converter error).
await Bun.stdin.arrayBuffer()
process.stderr.write('convert_error: Error\n')
process.exit(2)
