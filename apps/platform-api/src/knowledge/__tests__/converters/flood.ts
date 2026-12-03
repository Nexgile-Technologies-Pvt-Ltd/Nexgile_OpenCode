// A converter whose text never ends (ingest-worker.test.ts: the character cap stops it).
await Bun.stdin.arrayBuffer()
const line = 'word '.repeat(200) + '\n'
for (;;) {
  process.stdout.write(line)
  await Bun.sleep(1)
}
