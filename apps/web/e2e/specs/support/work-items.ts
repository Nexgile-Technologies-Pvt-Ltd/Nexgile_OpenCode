/** SPC-11's work item helper for the views journeys (`specs-views*.e2e.ts`), on SPC-16's `specs-fixtures.ts`. */
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Locator, Page } from '@playwright/test'
import { REPO_ROOT } from '../../support/people.ts'
import type { SpecsTeam } from './specs-fixtures.ts'

const entriesOf = (page: Page) => page.locator('[data-page-bar-entries]')
/**
 * What stands above a list of work items: a button of the page before, an entry behind the three dots on the new screens (WRK-4). The menu is
 * open after it: press the entry, or Escape.
 */
export async function aboveList(page: Page, selector: string): Promise<Locator> {
  const menu = page.locator('[data-page-bar-menu]')
  // the page may still be loading: which of the two screens it is shows by what comes first. A test that asks for something that is missing
  // on the screens of before waits these seconds
  await menu.or(page.locator(selector)).first().waitFor({ timeout: 5_000 }).catch(() => undefined)
  if ((await menu.count()) === 0) return page.locator(selector)
  if ((await entriesOf(page).count()) === 0) await menu.click()
  return entriesOf(page).locator(selector)
}

/** The grouping, the order and the fields of a view: in the line of the filters before, behind **Options** on the new screens. */
export async function inOptions(page: Page, selector: string): Promise<Locator> {
  const options = page.locator('[data-view-options]')
  if ((await options.count()) > 0) {
    if ((await options.getAttribute('open')) === null) await options.locator('summary').click()
  } else if ((await page.locator(selector).count()) > 0 && !(await page.locator(selector).first().isVisible())) await page.locator('[data-columns-menu] summary').click()
  return page.locator(selector)
}

/** Step 10's script for the test's own organisation (never "Acme Dev"): `n` items in a new project `key`. */
export async function seedLarge(team: SpecsTeam, key: string, n: number): Promise<void> {
  const run = promisify(execFile)
  await run('bun', ['--env-file=../../infra/.env.local', 'scripts/seed-work-items.ts', '--org', team.orgSlug, '--project', key, '--items', String(n), '--seed', '1'], {
    cwd: join(REPO_ROOT, 'apps', 'platform-api'),
    env: { ...process.env, NEXGILE_REPO_ROOT: REPO_ROOT },
    timeout: 240_000,
  })
}
