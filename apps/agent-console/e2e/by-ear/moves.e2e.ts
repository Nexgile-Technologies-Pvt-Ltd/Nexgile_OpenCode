/** A press that moves the focus: a person who only hears the page hears where they are now, and what they are asked. */
import { expect, test } from '../support/bench.ts'
import { isHeardInOrder } from '../support/heard.ts'
import { MOVES } from '../support/moves.ts'
import { heardFirst, said, saidSince } from './said.ts'

for (const [name, open] of Object.entries(MOVES)) {
  test(name, async ({ bench, context }) => {
    const { steps } = await heardFirst(() => open(bench, context))
    for (const { press, hears } of steps) {
      await saidSince(0)
      const from = said().length
      await press()
      const isHeard = expect.poll(() => isHeardInOrder(said().slice(from), hears), { timeout: 10_000 }).toBe(true)
      await isHeard.catch(() => {})
      const all = await saidSince(from)
      // for whoever wants to know how the page sounds
      console.log(`${name}: ${all.join(' | ')}`)
      expect(isHeardInOrder(all, hears), `${hears.join(' ')} in: ${all.join(' | ')}`).toBe(true)
    }
  })
}
