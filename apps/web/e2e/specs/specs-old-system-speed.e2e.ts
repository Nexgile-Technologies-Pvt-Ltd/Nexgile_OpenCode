/**
 * QAL-2 (#1955), step 4: how long the pages of a project take to open that has an old system of real size in it (`oldSystemAtSize`:
 * 2,140 programs, 8,420 rules, 300 pages of the handbook, 2,000 work items). Each page is opened three times by its address, with a cold
 * app, in a window of 1440 x 900. Printed for each: when its largest part was drawn (Largest Contentful Paint), when its text was all
 * there, and its slowest answer.
 */
import { alone } from '../support/alone.ts'
import { isDevelopmentVersion } from '../support/perf.ts'
import { oldSystemAtSize } from './support/old-system-at-size.ts'
import { openedIn, openingLine, watchOpening, type Opened } from './support/page-opens.ts'
import { expect, specsPaths, test } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const PASSES = 3
const BUDGET_MS = 1_500

const middle = (numbers: readonly number[]) => numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)]!

test('@perf an old system with 2,140 programs and 8,420 rules: each place, the map and the largest feature open in under 1.5 s (Chromium, built app)', async ({ browser, browserName, fakeGithub, page, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  test.skip(await isDevelopmentVersion(page), 'the budget is the built app\'s: run it against `cloud:dev --web=dist`')
  test.setTimeout(900_000)
  const team = await specsTeam(browser, [{ email: EDDIE, orgRole: 'editor' }])
  const old = await oldSystemAtSize(team, fakeGithub, 'POL', [[EDDIE, 'editor']])
  const base = specsPaths.project(team.orgSlug, 'POL')
  const system = `${base}/old-system?system=${old.systemId}`
  const pages: ReadonlyArray<readonly [name: string, address: string]> = [
    ['Home', base],
    ['Requirements', `${base}/requirements`],
    ['Designs: the map', `${base}/design`],
    ['Work', `${base}/items`],
    ['Tests', `${base}/tests`],
    ['Feedback', `${base}/feedback`],
    ['Knowledge', `${base}/knowledge`],
    ['Automations', `${base}/automations`],
    ['Skills', `${base}/skills`],
    ['Old system', system],
    ...(['sort', 'write', 'check', 'compare', 'experts', 'publish'] as const).map((step) => [`Old system: ${step}`, `${system}&step=${step}`] as const),
    ['The largest feature', `${base}/features/${old.largest.name}`],
    ['Its connections', `${base}/features/${old.largest.name}?sheet=links:document:${old.largest.id}`],
    ['Differences', `${base}/differences`],
    ['Open points', `${base}/open-points`],
  ]
  await page.setViewportSize({ width: 1440, height: 900 })
  await watchOpening(page)
  const table = await alone(async () => {
    const lines: Array<{ name: string; opened: Opened[] }> = []
    for (const [name, address] of pages) {
      const opened: Opened[] = []
      for (let i = 0; i < PASSES; i++) opened.push(await openedIn(page, address))
      lines.push({ name, opened })
      console.log(openingLine(name, opened))
      await page.screenshot({ path: test.info().outputPath(`${name.toLowerCase().replace(/[^a-z]+/g, '-')}.png`) })
    }
    return lines
  })
  for (const { name, opened } of table.value) expect.soft(middle(opened.map((o) => o.largest)), `${name}: its largest part`).toBeLessThan(BUDGET_MS)
})
