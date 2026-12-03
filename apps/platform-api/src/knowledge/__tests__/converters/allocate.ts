// A converter that holds more and more memory (ingest-worker.test.ts: the memory cap kills it).
await Bun.stdin.arrayBuffer()
const held: Uint8Array[] = []
for (let i = 0; i < 64; i++) {
  held.push(new Uint8Array(32 * 1024 * 1024).fill(i + 1))
  await Bun.sleep(50)
}
process.stdout.write(String(held.length))
