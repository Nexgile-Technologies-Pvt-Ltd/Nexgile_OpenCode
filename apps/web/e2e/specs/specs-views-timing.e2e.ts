/**
 * SPC-11's roadmap speed on the local stack (a fresh organisation, SPC-16's `specsTeam`): a roadmap of 5,000 dated
 * items (step 10's script) at month zoom, scrolled from the top left to the bottom right in 5 s, five times. Printed:
 * each pass's share of frames within one frame (16.7 ms at 60 Hz) of the previous one; the middle pass must reach 95 %.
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
 * no page), so their numbers are printed and only the drawing of the bars near the view is held to.
 */
import { cpus } from 'node:os'
import { alone } from '../support/alone.ts'
import { steady } from '../support/waits.ts'
import { expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { seedLarge } from './support/work-items.ts'

test.use({ video: 'off' })

const roadmapPath = (team: SpecsTeam, key: string, query = '') => `${specsPaths.project(team.orgSlug, key)}/items/roadmap${query}`

test('roadmap timing: 5,000 dated items at month zoom scrolled for 5 s', async ({ browser, browserName, page, specsTeam }) => {
  test.setTimeout(600_000)
  const team = await specsTeam(browser, [])
  await seedLarge(team, 'RL', 5_000)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.goto(roadmapPath(team, 'RL', '?zoom=month'))
  await expect(page.locator('[data-roadmap-bar]').first()).toBeVisible({ timeout: 30_000 })
  const region = page.locator('[data-roadmap-region]')
  // one pass from the top left to the bottom right in 5 s (about 1,400 px a second down and 430 across here), five
  // times; the share of frames within one frame (16.7 ms at 60 Hz, 17.5 with timer slack) of the previous one
  const timed = await alone(async () => {
    const passes: { frames: number; within: number; kept: number; p95: number; bars: number }[] = []
    for (let pass = 0; pass < 5; pass++) {
      await region.evaluate((el) => el.scrollTo(0, 0))
      // the tiles at the top are all drawn before the pass starts
      await steady(() => page.locator('[data-roadmap-bar]').count(), 300, { what: 'the bars drawn' })
      passes.push(
        await region.evaluate(
          (el) =>
            new Promise<{ frames: number; within: number; kept: number; p95: number; bars: number }>((resolve) => {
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
  // only the bars near the view are drawn
  for (const s of passes) expect(s.bars).toBeLessThan(1_000)
  if (browserName !== 'chromium') return
  for (const s of passes) expect(s.frames).toBeGreaterThan(100)
  expect(median.within).toBeGreaterThanOrEqual(0.95)
})
