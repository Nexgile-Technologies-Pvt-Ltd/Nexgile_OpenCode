// Stands in for recognise/worker.ts (recognise.test.ts): answers "page <n>" for each page, except those the first
// argument names, `{"crash":[2],"sleep":[3],"allocate":[4],"flood":[5],"failed":[6],"other":[7],"slow":[8],"slower":[10]}`.
// `"late":[9],"mark":"/tmp/x"`: page 9 sleeps until the file "/tmp/x-9" is there, which it writes, so only once.
type Trouble = 'crash' | 'sleep' | 'allocate' | 'flood' | 'failed' | 'other' | 'slow' | 'slower'
const plan = JSON.parse(process.argv[2] ?? '{}') as Partial<Record<Trouble | 'late', number[]>> & { mark?: string }
const { pages } = JSON.parse(process.argv[4] ?? '') as { pages: number[] }
await Bun.stdin.arrayBuffer()
const print = (value: unknown) => Bun.write(Bun.stdout, `${JSON.stringify(value)}\n`)
const kept: Uint8Array[] = []
for (const page of pages) {
  const has = (trouble: Trouble) => plan[trouble]?.includes(page) ?? false
  // SIGKILL and not SIGSEGV: Ubuntu's crash collector may hold a process with that one longer than the page's limit
  if (has('crash')) process.kill(process.pid, 'SIGKILL')
  if (has('sleep') || has('crash')) await Bun.sleep(600_000)
  if (has('slow')) await Bun.sleep(700)
  if (has('slower')) await Bun.sleep(2_000)
  if (plan.late?.includes(page) && !(await Bun.file(`${plan.mark}-${page}`).exists())) {
    await Bun.write(`${plan.mark}-${page}`, '')
    await Bun.sleep(600_000)
  }
  while (has('allocate')) {
    kept.push(new Uint8Array(16 * 1024 * 1024).fill(1))
    await Bun.sleep(5)
  }
  while (has('flood')) await Bun.write(Bun.stdout, 'x'.repeat(100_000))
  if (has('other')) await print({ page: page + 100, text: 'not asked for', confidence: 90 })
  if (has('failed')) {
    await print({ page, failed: 'convert_error' })
    process.exit(0)
  }
  await print({ page, text: `page ${page}`, confidence: 90 })
}
