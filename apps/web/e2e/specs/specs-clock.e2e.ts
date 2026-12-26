/**
 * A person whose computer's clock is twelve minutes fast or slow (`apps/web/src/server-clock.ts`): what just happened
 * reads "now", not "12 minutes ago" or "in 12 minutes", because every page counts the server's times with the server's
 * clock.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'

/** From now on the page's own clock is `minutes` ahead of the right one; its timers run on. */
const wrongClock = (page: Page, minutes: number) => page.addInitScript((ahead) => {
  const Right = Date
  class Wrong extends Right {
    constructor(...of: [] | [number | string | Date]) {
      if (of.length === 0) super(Right.now() + ahead)
      else super(...of)
    }
    static override now() {
      return Right.now() + ahead
    }
  }
  globalThis.Date = Wrong as DateConstructor
}, minutes * 60_000)

for (const [name, minutes] of [['fast', 12], ['slow', -12]] as const) {
  test(`on a computer whose clock is ${name} what just happened is now`, async ({ page, browser, specsTeam }) => {
    const team = await specsTeam(browser, [])
    const project = await createProject(team, { name: 'Clock', key: 'CK' })
    const client = clientOf(team)
    const at = { orgId: team.orgId, projectId: project.id }
    await client.call('specs.testCases.create', { params: at, body: { title: 'The label is printed', steps: [{ action: 'Print', expected: 'A label' }] } })
    await client.call('specs.openPoints.create', { params: at, body: { kind: 'assumption', title: 'The shop prints the label', assumed: 'On the day of the order', howToCheck: 'Ask Sales', ifWrong: 'The label comes late' } }, { idempotencyKey: randomUUID() })
    await wrongClock(page, minutes)

    const base = specsPaths.project(team.orgSlug, 'CK')
    for (const [path, shown] of [
      [base, 'OP-1'],
      [`${base}/tests`, 'The label is printed'],
      [`${base}/tests/cases/1`, 'The label is printed'],
      [`${base}/open-points/OP-1`, 'The shop prints the label'],
      [specsPaths.home(team.orgSlug), 'Clock'],
      [`/o/${team.orgSlug}/settings/activity`, 'Olivia Owner'],
    ] as const) {
      await page.goto(path)
      const main = page.getByRole('main')
      await expect(main, path).toContainText(shown)
      // innerText keeps the words of two cells apart
      await expect.poll(() => main.innerText(), path).toMatch(/\b(?:now|1 minute ago)\b/)
      expect(await main.innerText(), path).not.toMatch(/\bin \d+ (?:second|minute|hour)s?\b|\b(?:[2-9]|\d\d) (?:second|minute|hour)s? ago\b/)
    }
  })
}
