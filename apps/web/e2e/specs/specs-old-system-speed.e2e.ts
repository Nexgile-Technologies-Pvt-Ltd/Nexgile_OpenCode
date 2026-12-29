/**
 * QAL-2 (#1955), step 4: how long the pages of a project take to open that has an old system of real size in it (`oldSystemAtSize`:
 * 2,140 programs, 8,420 rules, 300 pages of the handbook, 2,000 work items). Each page is opened three times by its address, with a cold
 * app, in a window of 1440 x 900. Printed for each: when its largest part was drawn (Largest Contentful Paint), when its text was all
 * there, and its slowest answer.
 */
import type { Page } from '@playwright/test'
import { alone } from '../support/alone.ts'
import { onDevelopmentServer } from '../support/perf.ts'
import { oldSystemAtSize } from './support/old-system-at-size.ts'
import { expect, specsPaths, test } from './support/specs-fixtures.ts'

const EDDIE = 'editor@acme.test'
const PASSES = 3
const BUDGET_MS = 1_500

interface Opened {
  /** Milliseconds after the address was asked for. */
  largest: number
  /** When the text of the page changed for the last time. */
  whole: number
  slowest: { path: string; took: number }
}

/** Runs in the page from its first moment on: keeps when the largest part was drawn and when the text changed last. */
function watch(): void {
  const seen = { largest: 0, whole: 0 }
  Object.assign(window, { __opened: seen })
  // the app has more parts than the 250 files that a browser remembers
  performance.setResourceTimingBufferSize(2_000)
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) seen.largest = entry.startTime
  }).observe({ type: 'largest-contentful-paint', buffered: true })
  let was = ''
  const look = () => {
    const text = document.getElementById('root')?.textContent ?? ''
    if (text !== was) {
      was = text
      seen.whole = performance.now()
    }
    requestAnimationFrame(look)
  }
  requestAnimationFrame(look)
}

async function open(page: Page, address: string): Promise<Opened> {
  await page.goto(address)
  // the text stood still for a second and a half, and something is there
  await page.waitForFunction(() => {
    const seen = (window as unknown as { __opened: { largest: number; whole: number } }).__opened
    return seen.largest > 0 && seen.whole > 0 && performance.now() - seen.whole > 1_500
  }, null, { timeout: 60_000 })
  return page.evaluate(() => {
    const { largest, whole } = (window as unknown as { __opened: { largest: number; whole: number } }).__opened
    const answers = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
      .filter((r) => r.name.includes('/api/v1/') && r.responseEnd > 0 && r.responseEnd <= whole + 50)
      .map((r) => ({ path: new URL(r.name).pathname, took: Math.round(r.responseEnd - r.startTime) }))
      .sort((a, b) => b.took - a.took)
    return { largest: Math.round(largest), whole: Math.round(whole), slowest: answers[0] ?? { path: '', took: 0 } }
  })
}

const middle = (numbers: readonly number[]) => numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)]!

test('@perf an old system with 2,140 programs and 8,420 rules: each place, the map and the largest feature open in under 1.5 s (Chromium, built app)', async ({ browser, browserName, fakeGithub, page, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  test.skip(await onDevelopmentServer(page), 'the budget is the built app\'s: run it against `cloud:dev --web=dist`')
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
  await page.addInitScript(watch)
  const table = await alone(async () => {
    const lines: Array<{ name: string; opened: Opened[] }> = []
    for (const [name, address] of pages) {
      const opened: Opened[] = []
      for (let i = 0; i < PASSES; i++) opened.push(await open(page, address))
      lines.push({ name, opened })
      console.log(`${name.padEnd(24)} largest ${opened.map((o) => o.largest).join(', ').padEnd(18)} whole ${opened.map((o) => o.whole).join(', ').padEnd(18)} slowest ${middle(opened.map((o) => o.slowest.took))} ms ${opened[0]!.slowest.path.replace(/[0-9a-f-]{36}/g, ':id')}`)
      await page.screenshot({ path: test.info().outputPath(`${name.toLowerCase().replace(/[^a-z]+/g, '-')}.png`) })
    }
    return lines
  })
  for (const { name, opened } of table.value) expect.soft(middle(opened.map((o) => o.largest)), `${name}: its largest part`).toBeLessThan(BUDGET_MS)
})
