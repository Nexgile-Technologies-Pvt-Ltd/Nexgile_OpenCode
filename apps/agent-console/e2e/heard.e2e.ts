/** What a person hears who does not see the page, when something happens without a press of theirs or when two things come together. `buttons.e2e.ts` has it for each button. */
import { expect, test } from './support/bench.ts'
import { heardOn, listen } from './support/heard.ts'
import { STORIES } from './support/stories.ts'

for (const [name, { open, hears, not }] of Object.entries(STORIES)) {
  test(name, async ({ bench, context }) => {
    await listen(context)
    const { page, act } = await open(bench, context)
    const before = (await heardOn(page)).length
    // both of two that follow at once are given to the screen reader
    await act(async () => {})
    const said = async (): Promise<string[]> => (await heardOn(page)).slice(before).filter(({ by }) => by !== 'focus').map(({ text }) => text)
    const wanted = [...new Map(hears.map((one) => [one.source, one])).values()]
    await expect.poll(async () => (await said()).filter((text) => wanted.some((one) => one.test(text))).length).toBe(hears.length)
    expect((await said()).map((text) => wanted.find((one) => one.test(text))?.source ?? text)).toEqual(hears.map(({ source }) => source))
    if (not) expect((await said()).filter((text) => not.test(text))).toEqual([])
  })
}
