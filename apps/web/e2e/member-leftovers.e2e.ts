/**
 * #2419 (LST-5): when an owner removes a member, the removal dialog shows what that person set up and still works on
 * its own after they leave — task-start addresses, pending invitations and feedback alarms — each with a Withdraw, so
 * the admin can decide at removal time. This drives the real page in Chromium: the owner opens the removal dialog on a
 * member and the "what they set up" panel is there, reaches the server and reads the right way, with no serious axe
 * violation. The loaded list, the withdrawals and the audit are covered by the component test
 * (`apps/web/src/settings/__tests__/member-leftovers.test.tsx`) and the API integration test
 * (`apps/platform-api/test/member-created-access.integration.ts`).
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { chooseForMember } from './support/member-row.ts'
import { en } from './support/session-checks.ts'

const membersPath = (org: { slug: string }) => `/o/${org.slug}/settings/members`
const memberRow = (page: Page, userId: string) => page.locator('[data-settings-table="members"]').locator(`tr[data-row-key="${userId}"]`)

test('the removal dialog shows what a member set up, to withdraw there (#2419)', async ({ page, signInAs, org, addMember }) => {
  const email = `leftover-${randomBytes(4).toString('hex')}@example.test`
  const memberId = await addMember(org, email, 'editor')

  await signInAs(page, org.owner.email, membersPath(org))
  const row = memberRow(page, memberId)
  await chooseForMember(row, 'remove', row.getByRole('button', { name: en('web.settings.members.remove') }))

  const dialog = page.locator('[data-settings-dialog="remove-member"]')
  await expect(dialog).toBeVisible()

  // the "what they set up" panel is in the removal dialog and reaches a terminal state (not stuck loading)
  const panel = dialog.locator('[data-member-leftovers]')
  await expect(panel).toBeVisible()
  await expect(panel).toHaveAttribute('data-member-leftovers', /empty|loaded/)
  // a member who just joined set up nothing yet, so it says so rather than lying about the list
  await expect(panel).toContainText('set up nothing that outlives their membership')

  await expectNoSeriousViolations(page)
  await page.screenshot({ path: '/tmp/claude-0/shots/2419-removal-leftovers.png' })
})
