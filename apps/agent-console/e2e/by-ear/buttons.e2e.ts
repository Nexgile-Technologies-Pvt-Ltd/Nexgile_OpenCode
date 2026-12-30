/** Each button of the Console that changes something, pressed with the keyboard: a person who only hears the page hears what became of it, once, and at the end. */
import { expect, test } from '../support/bench.ts'
import { BUTTONS, isOf } from '../support/buttons.ts'
import { heardFirst, said, saidSince, timesHeard } from './said.ts'

for (const [name, { route: id, open, hears }] of Object.entries(BUTTONS)) {
  test(name, async ({ bench, context }) => {
    const { page, button, file, shows, made } = await heardFirst(() => open(bench, context))
    if (made) await page.route(/\/api\//, (route) => (isOf(id, route.request().method(), route.request().url()) ? route.fulfill({ json: made() }) : route.fallback()))
    await button().focus()
    await saidSince(0)
    const from = said().length
    if (file) await button().setInputFiles(file)
    else await page.keyboard.press('Enter')
    await shows()
    // another page is read from its top, or from its heading, which has the focus
    const wanted = hears ?? /^Finished loading|clickable\.$/
    await expect.poll(() => timesHeard(said().slice(from), wanted), { timeout: 10_000 }).toBeGreaterThan(0).catch(() => {})
    const all = await saidSince(from)
    // for whoever wants to know how the page sounds
    console.log(`${name}: ${all.join(' | ')}`)
    if (hears) expect(timesHeard(all, wanted), `${wanted} in: ${all.join(' | ')}`).toBe(1)
    else expect(timesHeard(all, wanted), `${wanted} in: ${all.join(' | ')}`).toBeGreaterThan(0)
    // where the keyboard is now comes first, because it would cut the sentence off
    if (hears) expect(all.slice(all.findIndex((sentence) => timesHeard([sentence], hears) > 0) + 1).filter((sentence) => /heading level|push button/.test(sentence)), all.join(' | ')).toEqual([])
  })
}
