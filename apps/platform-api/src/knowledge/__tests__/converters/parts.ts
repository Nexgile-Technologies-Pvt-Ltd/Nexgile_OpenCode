// Stands in for `ingest-worker.ts … parts <number>` (long-files.test.ts): a file of `total` parts, each "part <n>", with the
// trouble that the first argument names: `{"total":5,"crash":[2],"sleep":[3],"flood":[4],"dies":2,"locked":true}`.
// `dies`: each process ends after it has read that many parts, as one whose memory fills up does.
const plan = JSON.parse(process.argv[2] ?? '{}') as { total: number; crash?: number[]; sleep?: number[]; flood?: number[]; dies?: number; locked?: boolean }
await Bun.stdin.arrayBuffer()
const print = (value: unknown) => Bun.write(Bun.stdout, `${JSON.stringify(value)}\n`)
if (plan.locked) process.exit(6)
const from = Number(process.argv[6])
await print({ personalData: [] })
await print({ total: plan.total, converterVersion: 14 })
for (let part = from; part <= plan.total; part++) {
  if (plan.crash?.includes(part) || part - from >= (plan.dies ?? Infinity)) process.kill(process.pid, 'SIGKILL')
  if (plan.sleep?.includes(part) || plan.crash?.includes(part)) await Bun.sleep(600_000)
  const markdown = plan.flood?.includes(part) ? 'x'.repeat(2000) : `part ${part}\n`
  await print({ part, markdown, notes: [], pictures: [], characters: 5, personalData: [] })
}
