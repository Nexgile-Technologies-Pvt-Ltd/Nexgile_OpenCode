/**
 * An action that an agent does while somebody talks with it goes through the same checks, limits, approvals and records as one in a case, and
 * nothing comes out in another way (#1985): the tests of the gateway run here once more, each of them with runs that answer a person.
 */
import { afterAll, describe } from 'bun:test'
import { FILES } from './talks-too.ts'
import { work } from './world.ts'

work.isTalk = true
// a file that runs behind this one in the same program has cases again
afterAll(() => void (work.isTalk = false))
for (const [name, tests] of Object.entries(FILES)) {
  describe(name, async () => {
    await tests()
  })
}
