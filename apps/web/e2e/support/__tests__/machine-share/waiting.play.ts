import { existsSync, writeFileSync } from 'node:fs'
import { BEGUN, LONG, sleep, test, TIMING } from './quiet.ts'

test('runs until the timing asks for the machine', async () => {
  test.setTimeout(60_000)
  writeFileSync(BEGUN, '')
  while (!existsSync(TIMING)) await sleep(20)
})

test('waits for the timing, and has its own time after it', () => {})

test('has no more than its own time', async () => {
  await sleep(12_000)
})

test('runs on for six seconds beside a timing that waits for it', async () => {
  test.setTimeout(60_000)
  writeFileSync(LONG, '')
  while (!existsSync(TIMING)) await sleep(20)
  await sleep(6_000)
})
