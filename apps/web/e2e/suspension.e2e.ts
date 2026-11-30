/**
 * OPS-13's suspension page on the local stack (WEB-11 cases), in Chromium, Firefox and WebKit: the owner of an
 * organisation an operator suspended (`bun run admin suspend --org`, run here as on-call runs it against the stack's
 * database) sees the suspension page instead of the organisation's pages. Its heading takes focus and its text is an
 * alert, so a screen reader announces it, and axe finds no violation at the failing impacts; `/` goes to an
 * organisation that is not suspended. Unsuspending brings the organisation's pages back. (A page left open reads the
 * session again on a 403 `org_suspended`: src/shell/__tests__/platform-calls.test.ts.) Operator commands reach only the
 * local stack, so the staging run skips.
 */
import { spawnSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { REPO_ROOT, STAGING_DIR } from './support/people.ts'
import { en } from './support/session-checks.ts'

const OPERATOR = 'e2e-operator@nexgile.test'

/** `bun run admin <args>` from the repository root, against the stack's database (infra/.env.local). */
function admin(...args: string[]): string {
  const r = spawnSync('bun', ['run', 'admin', ...args], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 60_000 })
  if (r.status !== 0) throw new Error(`bun run admin ${args[0]} exited ${r.status}: ${r.stderr.split('\n').filter(l => l.startsWith('admin:')).join(' ')}`)
  return r.stdout
}

const suspend = (org: TestOrg) => admin('suspend', '--org', org.slug, '--reason', 'web e2e: the suspension page', '--operator', OPERATOR)
const unsuspend = (org: TestOrg) => admin('unsuspend', '--org', org.slug, '--reason', 'web e2e over', '--operator', OPERATOR)

async function expectSuspensionPage(page: Page, org: TestOrg): Promise<void> {
  const heading = page.getByRole('heading', { level: 1 })
  await expect(heading).toHaveText(en('web.suspended.title', { orgName: org.name }))
  await expect(heading).toBeFocused()
  await expect(page.getByRole('alert')).toContainText(en('web.suspended.body'))
}

test.describe('a suspended organisation (OPS-13)', () => {
  test.beforeEach(() => {
    test.skip(!!STAGING_DIR(), 'operator commands run against the local stack only')
  })

  test('its owner sees the suspension page, announced and without serious axe violations; unsuspended, its pages come back', async ({ page, org, signInAs, consoleGuard }) => {
    // The browser reports the 403s of the calls the page made before the session was read again
    consoleGuard.allow(/status of 403/)
    expect(suspend(org)).toContain('suspended')
    try {
      await signInAs(page, org.owner.email, `/o/${org.slug}/agents`)
      await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents$`))
      await expectSuspensionPage(page, org)
      // The seeded Acme Dev of the same owner is not suspended: the page links it
      await expect(page.getByText(en('web.suspended.otherOrgs'))).toBeVisible()
      await expectNoSeriousViolations(page)
      // `/` takes the owner to an organisation that is not suspended
      await page.goto('/')
      await expect(page).not.toHaveURL(new RegExp(`/o/${org.slug}/`))
    } finally {
      // The fixture deletes the organisation after the test, which a suspended one refuses
      unsuspend(org)
    }
    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(en('web.suspended.title', { orgName: org.name }))
  })
})
