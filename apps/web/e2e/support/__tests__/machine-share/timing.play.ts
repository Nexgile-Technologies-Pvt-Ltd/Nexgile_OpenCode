import { alone } from '../../alone.ts'
import { sleep, test } from './quiet.ts'

test('a timing of seven seconds', async () => {
  test.setTimeout(60_000)
  await alone(() => sleep(7_000), { quietMs: 0 })
})
