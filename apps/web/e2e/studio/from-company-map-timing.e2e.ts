/**
 * How long a project with 1,000 copies of the company map takes (CMP-5, docs/agents/from-company-map.md), on the built app and with the machine to itself (`alone`).
 *
 * In a file of its own because it records no video: the configuration keeps one of every test that fails, and recording copies and encodes every frame, on the processors that are measured.
 */
import { alone } from '../support/alone.ts'
import { asPerson, sendDrafts } from '../support/company-map.ts'
import { setCompanyMap } from '../support/company-map-ask.ts'
import type { Erp } from '../support/company-map-changes.ts'
import { closeShop, setDatabases } from '../support/databases.ts'
import { WIDE } from '../support/databases-page.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile, pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { ADMIN, changeInMap, dialog, line, salesDesk, take, withMap } from './support/from-company-map.ts'
import { mapPath } from './support/map.ts'
import { closeStudio, openStudio } from './support/studio.ts'

test.use({ video: 'off' })

let erp: Erp | undefined
test.beforeEach(async ({ page, org, addMember }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true), openStudio(page.request, org)])
  await page.setViewportSize(WIDE)
  await addMember(org, ADMIN, 'admin')
  erp = await withMap(page, org)
})
test.afterEach(async ({ page, org }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false), closeStudio(page.request, org)])
  if (erp) await closeShop(erp.shop)
  erp = undefined
})

test('@speed with 1,000 entries somebody chooses, sees what is newer and looks at the difference within a second', async ({ page, browser, org }) => {
  test.setTimeout(300_000)
  const source = { kind: 'person', ref: 'someone' }
  await asPerson(browser, org, ADMIN, async (hers) => { await sendDrafts(hers, org, Array.from({ length: 1_000 }, (_, n) => ({ kind: 'word', content: { id: `word-${n}`, title: `Word ${n}`, description: 'A word of the shop.', source } }))) })
  const client = platformClient(page.request), params = { orgId: org.id }
  const entries = []
  for (let after: string | null | undefined; after !== null;) {
    const found = await client.call('companyMap.list', { params, query: { limit: 100, state: 'draft', ...(after !== undefined && { after }) } as never })
    entries.push(...found.entries.map(({ kind, id, digest, revision }) => ({ kind, id, seen: digest!, revision })))
    after = found.next
  }
  expect(entries).toHaveLength(1_000)
  for (let at = 0; at < entries.length; at += 50) await client.call('companyMap.decideMany', { params, body: { decision: 'approve', entries: entries.slice(at, at + 50) } })
  const project = await salesDesk(page.request, org)
  await take(page.request, org, project, entries.map(({ id }) => `word/${id}`))
  await changeInMap(page, org, 'word/word-7', { description: 'Another word of the shop.' })

  const times: Record<'choose' | 'page' | 'difference' | 'map', number[]> = { choose: [], page: [], difference: [], map: [] }
  const ready = (shown: string) => page.evaluate(async (wanted) => {
    while (!document.querySelector(wanted)) await new Promise(requestAnimationFrame)
    return Math.round(performance.now())
  }, shown)
  await alone(async () => {
    for (let n = 0; n < 20; n += 1) {
      await page.goto('about:blank')
      await page.goto(mapPath(org, project), { waitUntil: 'commit' })
      times.page.push(await ready('[data-company-map="newer"]'))
      await expect(line(page).locator('[data-map-difference][data-ready]')).toBeVisible({ timeout: 30_000 })
      times.choose.push(await pressToShown(page, '[data-map-choose]', '[data-choose-entries][data-ready]'))
      await page.keyboard.press('Escape')
      times.difference.push(await pressToShown(page, '[data-map-difference]', '[data-settings-dialog="take-from-map"] [data-map-effect][data-ready]'))
      await page.goto('about:blank')
      await page.goto(`/o/${org.slug}/map/versions`, { waitUntil: 'commit' })
      times.map.push(await ready('[data-map-project] [data-project-says]'))
    }
  })
  const p95 = Object.entries(times).map(([what, all]) => [what, percentile(all, 0.95)] as const)
  console.log(`[company map] 1,000 copies in a project: p95 in ms of 20 ${p95.map(([what, time]) => `${what} ${time}`).join(', ')}`)
  for (const [what, time] of p95) test.info().annotations.push({ type: `p95 in ms: ${what}`, description: String(time) })
  // all of it is found, and a long list stays one that somebody can use
  await page.goto(mapPath(org, project))
  // the files are checked right after the page stands, and then the map of the project is there
  await expect(page.locator('[data-map-row]').first()).toBeVisible({ timeout: 30_000 })
  await line(page).locator('[data-map-choose]').click()
  await dialog(page, 'choose-from-map').locator('[data-choose-search]').fill('Word 990')
  await expect(dialog(page, 'choose-from-map').locator('[data-choose-entries="1"]')).toBeVisible()
  if (await budgetCounts(page)) for (const [what, time] of p95) expect(time, what).toBeLessThan(1_000)
})
