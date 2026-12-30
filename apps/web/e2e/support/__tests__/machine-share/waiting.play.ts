import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sleep, test } from './quiet.ts'

const timing = join(tmpdir(), `nexgile-web-e2e-${process.env.NEXGILE_E2E_RUN_ID}`, 'alone')

test('runs until the timing asks for the machine', async () => {
  test.setTimeout(60_000)
  while (!existsSync(timing)) await sleep(20)
})

test('waits for the timing, and has its own time after it', () => {})

test('has no more than its own time', async () => {
  await sleep(12_000)
})
