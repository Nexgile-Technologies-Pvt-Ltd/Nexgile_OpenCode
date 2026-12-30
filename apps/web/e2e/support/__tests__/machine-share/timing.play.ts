import { alone } from '../../alone.ts'
import { sleep, test } from './quiet.ts'

test('a timing of four seconds', async () => {
  test.setTimeout(60_000)
  await alone(() => sleep(4_000), { quietMs: 0 })
})
