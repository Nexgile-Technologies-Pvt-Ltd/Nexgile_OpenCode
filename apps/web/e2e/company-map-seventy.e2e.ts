/**
 * Seventy proposals, and ten of them are wrong (GRF-3, #2453): somebody who reads what stands beside each of them decides on all of them in the graph, and nothing comes in that they did not
 * see. How fast a person is cannot be tested here. How often they have to press and how many words they have to read can: that is what the page asks of them. Somebody who reads 238
 * words a minute and types 190 letters (the average of grown-ups), and needs three seconds for each press, has to be through in less than 20 minutes.
 */
import { box, graphPath } from './support/company-map-graph.ts'
import { approveAll, readEntry, sendDrafts } from './support/company-map.ts'
import { list, proposal, propose, together } from './support/company-map-proposals.ts'
import { keyOf, SEVENTY, TABLES, WRONG_ONES } from './support/company-map-seventy.ts'
import { askable, noMapTours, setCompanyMap } from './support/company-map-ask.ts'
import { bodyOf, closeShop, connect, setDatabases, type Shop } from './support/databases.ts'
import { expect, signInAs, test } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'

let shop: Shop | undefined
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop)
  shop = undefined
})

test('seventy proposals are decided with about one press for each that has to be read, and none of the ten wrong ones gets in', async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop } = await askable(page, org, { notes: false }))
  await noMapTours(page, org)
  // the five systems of Lumina Lamps. Nobody asks them anything here: that somebody may is what opens the keys and the counts
  for (const name of ['crm', 'erp', 'support', 'warehouse', 'salesforce']) await connect(page.request, org, bodyOf(shop!, { name, about: `The ${name} of Lumina Lamps.` }))
  await sendDrafts(page, org, TABLES)
  await approveAll(page, org, TABLES.map(keyOf))
  await propose(page, org, SEVENTY)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(graphPath(org))
  await expect(list(page)).toHaveAttribute('data-proposals', '70', { timeout: 30_000 })
  await expect(box(page, 'thing/customer')).toBeAttached()
  const wrong = new Set(WRONG_ONES.map(({ draft }) => keyOf(draft)))
  let [presses, words, typed] = [0, 0, 0]
  /** The words that stand there. The names of buttons are the same each time, and what is only for a screen reader nobody reads. */
  const read = async (what: ReturnType<typeof proposal>): Promise<void> => {
    words += await what.evaluate((place) => {
      const all: string[] = []
      for (const walk = document.createTreeWalker(place, NodeFilter.SHOW_TEXT); walk.nextNode();) {
        const on = walk.currentNode.parentElement!
        if (on.checkVisibility() && !on.closest('button, summary, [data-whole-entry], .sr-only')) all.push(walk.currentNode.textContent ?? '')
      }
      return all.join(' ').split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length
    })
  }
  const press = async (button: ReturnType<typeof proposal>) => { await button.click(); presses++ }
  const left = async () => Number(await list(page).getAttribute('data-proposals'))
  const inLists = new Set<string>()
  await test.step('the sure ones, after their list was read: the wrong ones among them are taken out of it', async () => {
    for (let more = true; more;) {
      const [before, sure] = [await left(), list(page).locator('[data-approve-sure]')]
      const offered = Number(await sure.getAttribute('data-approve-sure'))
      await press(sure)
      const entries = together(page).locator('[data-together-entry]')
      await expect(entries).toHaveCount(offered)
      await expect(together(page).locator('[data-together-all]')).toHaveCount(offered)
      const keys = await entries.evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.togetherEntry!))
      expect(keys.filter((one) => wrong.has(one) && inLists.has(one)), 'what was left out comes again').toEqual([])
      for (const key of keys) inLists.add(key)
      await read(together(page))
      for (const key of keys.filter((one) => wrong.has(one))) await press(together(page).locator(`[data-together-entry="${key}"] [data-together-out]`))
      // a number whose thing does not count yet waits for the next list
      if (await together(page).locator('[data-take-out-blocked]').isVisible()) await press(together(page).locator('[data-take-out-blocked]'))
      await press(together(page).locator('[data-approve-together]'))
      await expect(together(page)).toBeHidden()
      await expect.poll(left).toBeLessThan(before)
      more = await list(page).locator('[data-approve-sure]').isVisible()
    }
  })
  const [together_, pressed, waiting] = [inLists.size, presses, await left()]
  await test.step('each of the others by itself: the next one is open after each press', async () => {
    await press(page.locator('[data-proposal-line] [data-proposal-open]').first())
    for (let n = await left(); n > 0; n--) {
      const key = (await proposal(page).getAttribute('data-proposal'))!
      await expect(proposal(page).locator('[data-decide], [data-open="reject"]').first()).toBeVisible()
      await read(page.locator('[data-map-entry] h2'))
      await read(proposal(page))
      if (wrong.has(key)) {
        await press(proposal(page).getByRole('button', { name: en('studio.map.decide.reject'), exact: true }))
        const { why } = WRONG_ONES.find(({ draft }) => keyOf(draft) === key)!
        await proposal(page).getByRole('textbox').fill(why)
        typed += why.length
        await press(proposal(page).locator('[data-decide="reject"]'))
      } else await press(proposal(page).locator('[data-decide="approve"]'))
      await expect.poll(left, key).toBe(n - 1)
      if (n > 1) await expect(proposal(page)).not.toHaveAttribute('data-proposal', key)
    }
  })
  const minutes = words / 238 + (presses * 3) / 60 + typed / 190
  console.log(`[company map] ${words} words to read and ${typed} letters to type: about ${minutes.toFixed(1)} minutes`)
  console.log(`[company map] seventy proposals: ${together_} stood in a list for one press, ${pressed} presses for them; ${waiting} were read by themselves; ${presses} presses in all`)
  const states = Object.fromEntries(await Promise.all(SEVENTY.map(async (draft) => [keyOf(draft), (await readEntry(page, org, keyOf(draft))).state] as const)))
  expect(Object.entries(states).filter(([key, state]) => (state === 'approved') !== !wrong.has(key))).toEqual([])
  // five for a list at most, two for a wrong one, one for each of the rest
  expect(presses).toBeLessThan(70)
  expect(minutes).toBeLessThan(20)
})
