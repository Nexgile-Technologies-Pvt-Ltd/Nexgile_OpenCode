/** What a page does by itself, and two things that come together: a person who only hears the page hears each of them once, in the order in which they happened. */
import { expect, test } from '../support/bench.ts'
import { STORIES } from '../support/stories.ts'
import { heardFirst, said, saidSince } from './said.ts'

for (const [name, { open, hears, again, not }] of Object.entries(STORIES)) {
  test(name, async ({ bench, context }) => {
    const { act, from } = await heardFirst(() => open(bench, context))
    await act(() => saidSince(0))
    const wanted = (): string[] => {
      const all = said().slice(from).flatMap((sentence) => hears.find((one) => one.test(sentence))?.source ?? [])
      return all.filter((one, at) => one !== again?.source || all.indexOf(one) === at)
    }
    const comes = expect.poll(() => wanted().length, { timeout: 10_000 }).toBeGreaterThanOrEqual(hears.length)
    // the sentences that did come say more about a missing one than the number of them
    await comes.catch(() => {})
    const all = await saidSince(from)
    // for whoever wants to know how the page sounds
    console.log(`${name}: ${all.join(' | ')}`)
    expect(wanted(), all.join(' | ')).toEqual(hears.map(({ source }) => source))
    if (not) expect(all.filter((sentence) => not.test(sentence))).toEqual([])
  })
}
