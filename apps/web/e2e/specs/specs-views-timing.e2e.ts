/**
 * SPC-11's roadmap speed on the local stack (a fresh organisation, SPC-16's `specsTeam`): a roadmap of 5,000 dated
 * items (step 10's script) at month zoom, scrolled from the top left to the bottom right in 5 s, five times. Printed:
 * each pass's share of frames within one frame (16.7 ms at 60 Hz) of the previous one. The stack jobs run it in every
 * browser and hold it to drawing only the bars near the view; the `@perf` test holds the middle pass to 95 %, in
 * Chromium on the built app, one test at a time (CI's security job, `cloud:dev --web=dist`, `--workers=1`).
 * Five passes, not three: on an idle CI runner one pass swings by about 3 points (94.0, 97.6 and 94.8 % in one run,
 * 96.6, 95.8 and 96.2 % on its retry), and the middle of five is steadier than the middle of three.
 *
 * In a file of its own because it records no video: the web e2e config keeps a video of every test that fails, and
 * recording one copies and encodes every frame. On a 4-core machine with software compositing that made 2 to 8 % of
 * the roadmap's frames late, all on time without it. Video is a file-wide option in Playwright, not a test's.
 *
 * The passes run with the machine to themselves (`alone`): in CI the other worker's test shared the runner's four
 * cores and took 15 to 35 % of the frames (65 to 85 % on time, 100 % in a pass where it was idle). `alone` also waits
 * for the work the seeding left on the stack: right after it, alone, the passes kept 79 to 91 % here.
 *
 * The budget is the requirement's: 95 % on time on the CI machine, read with Playwright's trace, which is Chromium's.
 * Firefox and WebKit on a Linux runner draw with their software paths (about 25 and 4 frames a second in CI, page or
 * no page), so their numbers are printed and only the drawing of the bars near the view is held to. In the stack jobs'
 * Chromium, on the Vite development server, the middle pass kept 91.7 and 91.3 % (its retry) on ef15b71d1 and 94.0 and
 * 94.8 % on 816ec961a, `alone` each time (no other test running, the CPUs under 8 % busy): the 95 % is the `@perf`
 * test's, on the built app, as the other runtime budgets are.
 *
 * WRK-4 (#1891), the list By phase with 2,000 items in 12 phases: from the press on Work to its first row in under 700 ms, and a phase
 * folded or opened in under 100 ms.
 */
import { randomUUID } from 'node:crypto'
import { cpus } from 'node:os'
import type { Browser, Page } from '@playwright/test'
import type { WorkItemQueryPage } from '@nexgile/platform-client'
import { alone } from '../support/alone.ts'
import { budgetCounts, isDevelopmentVersion } from '../support/perf.ts'
import { steady } from '../support/waits.ts'
import { clientOf, expect, openShown, specsPaths, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'
import { seedLarge } from './support/work-items.ts'

test.use({ video: 'off' })

const roadmapPath = (team: SpecsTeam, key: string, query = '') => `${specsPaths.project(team.orgSlug, key)}/items/roadmap${query}`

interface Pass { frames: number; within: number; kept: number; p95: number; bars: number }

/** The five passes over a fresh roadmap of 5,000 dated items (printed), and the middle one by `within`. */
async function roadmapPasses({ browser, browserName, page, specsTeam }: { browser: Browser; browserName: string; page: Page; specsTeam: SpecsTeamBuilder }): Promise<{ passes: Pass[]; median: Pass }> {
  const team = await specsTeam(browser, [])
  await seedLarge(team, 'RL', 5_000)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.goto(roadmapPath(team, 'RL', '?zoom=month'))
  await expect(page.locator('[data-roadmap-bar]').first()).toBeVisible({ timeout: 30_000 })
  // The items without dates are read a page at a time, as far as the list of them is scrolled: all of them at once were 4,000 elements
  await expect(page.locator('[data-unscheduled]')).toHaveCount(50)
  const region = page.locator('[data-roadmap-region]')
  // one pass from the top left to the bottom right in 5 s (about 1,400 px a second down and 430 across here), five
  // times; the share of frames within one frame (16.7 ms at 60 Hz, 17.5 with timer slack) of the previous one
  const timed = await alone(async () => {
    const passes: Pass[] = []
    for (let pass = 0; pass < 5; pass++) {
      await region.evaluate((el) => el.scrollTo(0, 0))
      // the tiles at the top are all drawn before the pass starts
      await steady(() => page.locator('[data-roadmap-bar]').count(), 300, { what: 'the bars drawn' })
      passes.push(
        await region.evaluate(
          (el) =>
            new Promise<Pass>((resolve) => {
              const deltas: number[] = []
              const down = el.scrollHeight - el.clientHeight
              const across = el.scrollWidth - el.clientWidth
              let bars = 0
              let last = performance.now()
              const t0 = last
              const step = (now: number) => {
                deltas.push(now - last)
                last = now
                const f = Math.min(1, (now - t0) / 5_000)
                el.scrollTop = f * down
                el.scrollLeft = f * across
                if (deltas.length % 10 === 0) bars = Math.max(bars, el.querySelectorAll('[data-roadmap-bar]').length)
                if (f < 1) requestAnimationFrame(step)
                else {
                  const sorted = deltas.slice(1).sort((a, b) => a - b)
                  resolve({ frames: sorted.length, within: sorted.filter((d) => d <= 17.5).length / sorted.length, kept: sorted.filter((d) => d < 25).length / sorted.length, p95: sorted[Math.ceil(sorted.length * 0.95) - 1]!, bars })
                }
              }
              requestAnimationFrame(step)
            }),
        ),
      )
    }
    return passes
  })
  const passes = timed.value
  await expect(page.locator('[data-unscheduled]')).toHaveCount(50)
  const machine = `${cpus().length} × ${cpus()[0]?.model ?? 'unknown'}`
  const shown = passes.map((s) => ({ ...s, within: Math.round(s.within * 1000) / 10, kept: Math.round(s.kept * 1000) / 10, p95: Math.round(s.p95 * 10) / 10 }))
  const median = [...passes].sort((a, b) => a.within - b.within)[2]!
  console.log(`[timing] roadmap scroll, 5,000 dated items, month zoom, 5 passes of 5 s, ${browserName}: ${JSON.stringify({ passes: shown, medianWithin: Math.round(median.within * 1000) / 10, machine, waitedMs: timed.waitedMs, othersRunning: timed.othersRunning, busy: timed.busy })}`)
  return { passes, median }
}

test('roadmap timing: 5,000 dated items at month zoom scrolled for 5 s (frames logged; only the bars near the view drawn)', async ({ browser, browserName, page, specsTeam }) => {
  test.setTimeout(600_000)
  const { passes } = await roadmapPasses({ browser, browserName, page, specsTeam })
  // only the bars near the view are drawn
  for (const s of passes) expect(s.bars).toBeLessThan(1_000)
  // The end of the list without dates, once it is reached, asks for the next page
  await page.locator('[data-unscheduled]').last().scrollIntoViewIfNeeded()
  await page.locator('[data-more-cards]').scrollIntoViewIfNeeded()
  // The first of the two may have asked already, and the second asks for one page more; never for all of them
  await expect.poll(() => page.locator('[data-unscheduled]').count()).toBeGreaterThanOrEqual(100)
  expect(await page.locator('[data-unscheduled]').count()).toBeLessThanOrEqual(150)
})

test('@perf roadmap timing: 5,000 dated items at month zoom scrolled for 5 s, the middle of 5 passes 95 % on time (Chromium, built app)', async ({ browser, browserName, page, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  test.skip(await isDevelopmentVersion(page), 'the budget is the built app\'s: run it against `cloud:dev --web=dist`')
  test.setTimeout(600_000)
  const { passes, median } = await roadmapPasses({ browser, browserName, page, specsTeam })
  for (const s of passes) expect(s.bars).toBeLessThan(1_000)
  for (const s of passes) expect(s.frames).toBeGreaterThan(100)
  expect(median.within).toBeGreaterThanOrEqual(0.95)
})

test('@speed WRK-4: 2,000 items in 12 phases open By phase in under 700 ms, and a phase folds and opens in under 100 ms (the middle of five)', async ({ browser, browserName, page, specsTeam }) => {
  test.setTimeout(600_000)
  const team = await specsTeam(browser, [])
  await seedLarge(team, 'BIG', 2_000)
  const client = clientOf(team)
  const project = await client.call('specs.projects.getByKey', { params: { orgId: team.orgId, key: 'BIG' } })
  const params = { orgId: team.orgId, projectId: project.id }
  // The seed makes fewer phases: twelve, each with its share of the items
  const phases = (await client.call('specs.phases.list', { params })).items.map((p) => p.id)
  while (phases.length < 12) phases.push((await client.call('specs.phases.create', { params, body: { name: `Phase number ${phases.length + 1}` } })).id)
  const items: { key: string; version: number }[] = []
  let cursor: string | null = null
  do {
    const found: WorkItemQueryPage = await client.call('specs.workItems.list', { params, query: { limit: 200, ...(cursor ? { cursor } : {}) } })
    items.push(...found.items.map(({ key, version }) => ({ key, version })))
    cursor = found.nextCursor
  } while (cursor)
  expect(items).toHaveLength(2_000)
  for (const [n, phase] of phases.slice(0, 12).entries()) {
    await client.call('specs.workItems.bulk', { params, body: { items: items.filter((_, i) => i % 12 === n), set: { phase } } }, { idempotencyKey: randomUUID() })
  }

  const home = specsPaths.project(team.orgSlug, 'BIG')
  const link = `a[href$="${home}/items"]`
  const timed = await alone(async () => {
    const [first, folding]: [number[], number[]] = [[], []]
    for (let i = 0; i < 5; i++) {
      await openShown(page, team, home, page.locator(link).first())
      // From the press on Work to the first row drawn, as in specs-views.e2e.ts for the table
      first.push(
        await page.evaluate(
          (at) =>
            new Promise<number>((resolve) => {
              const t0 = performance.now()
              const check = () => (document.querySelector('[data-work-list] [data-work-item-row]') ? resolve(performance.now() - t0) : requestAnimationFrame(check))
              ;(document.querySelector(at) as HTMLElement).click()
              check()
            }),
          link,
        ),
      )
      await steady(() => page.locator('[data-work-item-row]').count(), 300, { what: 'the rows drawn' })
      // From the press on a heading to the frame that shows it folded, and opened again: its rows were read
      folding.push(
        ...(await page.evaluate(async () => {
          const list = document.querySelector('[data-work-list]')!
          const id = list.querySelector<HTMLElement>('[data-list-group]:has([aria-expanded=true])')!.dataset.listGroup!
          const heading = () => list.querySelector<HTMLElement>(`[data-list-fold="${id}"]`)!
          const press = async () => {
            const was = heading().getAttribute('aria-expanded')
            const t0 = performance.now()
            heading().click()
            while (heading().getAttribute('aria-expanded') === was) await new Promise((resolve) => requestAnimationFrame(resolve))
            await new Promise((resolve) => requestAnimationFrame(resolve))
            return performance.now() - t0
          }
          return [await press(), await press()]
        })),
      )
    }
    return { first, folding, rows: await page.locator('[data-work-item-row]').count() }
  })
  const { first, folding, rows } = timed.value
  const middle = (all: number[]) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)]!
  console.log(`[timing] By phase, 2,000 items in 12 phases, ${browserName}: first rows after ${first.map(Math.round).join(', ')} ms, folding ${folding.map(Math.round).join(', ')} ms, ${rows} rows drawn (waited ${Math.round(timed.waitedMs / 1000)} s for the machine, CPUs ${Math.round((timed.busy ?? 0) * 100)} % busy then)`)
  if (await budgetCounts(page)) expect(middle(first)).toBeLessThan(700)
  expect(middle(folding)).toBeLessThan(100)
  // Only what is near the window is drawn
  expect(rows).toBeLessThan(200)
})
