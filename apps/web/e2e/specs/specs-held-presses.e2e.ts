/**
 * #2518: a press below a field counts, also when the field says something as it is left and its words push the button away from under the mouse
 * (`@nexgile/ui/press-that-moved`). Everything that opens on these pages is opened (`support/opened.ts`), each field in it is left by a press on a button
 * below it (`support/held-presses.ts`), and each press has to come to its button once.
 *
 * The window is high: in a low one the buttons of a long form stay at the lower edge. `NEXGILE_PAGES='/settings/terms, ~/settings/git'` takes these
 * addresses instead; one with `~` belongs to the organisation and not to the project.
 */
import { buildBigProject } from './support/big-project.ts'
import { heldPresses } from './support/held-presses.ts'
import { Opened } from './support/opened.ts'
import { expect, specsPaths, test } from './support/specs-fixtures.ts'

const LANES = 2
const PAGES = '~/settings/connections, ~/settings/git'

test('a press on a button that goes away from under the mouse, when the field above it says something, counts once', async ({ browser, specsTeam }) => {
  test.setTimeout(3_600_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { page: owner } = shop.team.owner
  const { origin } = new URL(owner.url())
  const storageState = { cookies: (await owner.context().storageState()).cookies, origins: [] }
  const left = (process.env.NEXGILE_PAGES ?? PAGES).split(',').map((one) => one.trim()).filter(Boolean)
  const lost = new Set<string>()
  let [all, moved] = [0, 0]
  await Promise.all(Array.from({ length: LANES }, async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 2200 }, storageState })
    const opened = await Opened.on(context)
    for (let path = left.shift(); path !== undefined; path = left.shift()) {
      const address = path.startsWith('~') ? `/o/${shop.team.orgSlug}${path.slice(1)}` : specsPaths.project(shop.team.orgSlug, shop.project.key) + path
      await opened.all(origin + address, async (page, pressed) => {
        const found = await heldPresses(page)
        all += found.all
        moved += found.moved
        for (const one of found.lost) lost.add(`${[path, ...pressed].join(' › ')}: ${one}`)
      })
    }
    await context.close()
  }))
  console.log(`[held presses] ${all} presses, ${moved} buttons went away from under the mouse, ${lost.size} lost`)
  expect([...lost]).toEqual([])
  // what is measured is there
  if (!process.env.NEXGILE_PAGES) expect(moved).toBeGreaterThan(2)
})
