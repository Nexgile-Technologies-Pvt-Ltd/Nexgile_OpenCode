import { existsSync } from 'node:fs'
import { alone } from '../../alone.ts'
import { BEGUN, LONG, sleep, test } from './quiet.ts'

test('a timing of seven seconds', async () => {
  test.setTimeout(60_000)
  while (!existsSync(BEGUN)) await sleep(20)
  await alone(() => sleep(7_000), { quietMs: 0 })
})

test('a timing that waits longer than its own time', async () => {
  const begun = Date.now()
  test.setTimeout(60_000)
  while (!existsSync(LONG)) await sleep(20)
  // four seconds from here, and the test beside it takes six more
  test.setTimeout(Date.now() - begun + 4_000)
  await alone(async () => {}, { quietMs: 0 })
})
