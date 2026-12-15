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
 */
import { cpus } from 'node:os'
import type { Browser, Page } from '@playwright/test'
import { alone } from '../support/alone.ts'
import { onDevelopmentServer } from '../support/perf.ts'
import { steady } from '../support/waits.ts'
import { expect, specsPaths, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'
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
})

test('@perf roadmap timing: 5,000 dated items at month zoom scrolled for 5 s, the middle of 5 passes 95 % on time (Chromium, built app)', async ({ browser, browserName, page, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  test.skip(await onDevelopmentServer(page), 'the budget is the built app\'s: run it against `cloud:dev --web=dist`')
  test.setTimeout(600_000)
  const { passes, median } = await roadmapPasses({ browser, browserName, page, specsTeam })
  for (const s of passes) expect(s.bars).toBeLessThan(1_000)
  for (const s of passes) expect(s.frames).toBeGreaterThan(100)
  expect(median.within).toBeGreaterThanOrEqual(0.95)
})
