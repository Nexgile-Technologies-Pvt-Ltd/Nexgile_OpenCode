/**
 * LST (#2305): pages that were there before Cowork got its new parts say nothing of a part that is off, and say it once the part is on. Found by looking at 120 pages
 * of the version before the plan beside today's with every switch off:
 *
 * - Account > Notifications, for the kinds of messages of a part;
 * - Settings > AI, for "Chats can be looked back at", as the owner changes it and as a viewer reads it;
 * - Settings > Usage, for the limit of the code index.
 */
import type { Page } from '@playwright/test'
import type { FlagKey } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { expect, test } from './support/fixtures.ts'
import { freshOwner, localStack, NEEDS_LOCAL_STACK } from './support/notifications.ts'
import { en } from './support/session-checks.ts'

test.use({ orgOwner: freshOwner('parts-off') })
test.skip(!localStack(), NEEDS_LOCAL_STACK)

/** One kind of message of each part, and its switch. */
const KINDS: readonly (readonly [type: string, key: FlagKey])[] = [
  ['workspace.task_asks', 'cloud.task_starts'],
  ['chat.shared', 'cloud.shared_chats'],
  ['budget.person', 'cloud.person_budgets'],
  ['customer_key.locked', 'cloud.customer_keys'],
  ['git.account_needed', 'cloud.repository_rights'],
  ['browser.sign_in_stopped', 'cloud.org_sign_ins'],
  ['security.findings.new', 'cloud.findings'],
  ['data.answer', 'cloud.data_agent'],
  ['machine.away', 'cloud.own_machines'],
  ['environment.builds_failing', 'cloud.environments'],
  ['plugins.trouble', 'cloud.plugin_rules'],
]
const LOOK_BACK: FlagKey = 'cloud.look_back'
const CODE_INDEX: FlagKey = 'cloud.platform_code_index'
const COMMITS: FlagKey = 'cloud.person_commits'

const kind = (page: Page, type: string) => page.locator(`[data-preference-switch="${type}:email"]`)

test('a part that is off is nowhere on the pages that were there before it, and there once it is on', async ({ page, browser, org, addMember, signInAs }) => {
  const viewer = 'viewer@acme.test'
  await addMember(org, viewer, 'viewer')
  await signInAs(page, org.owner.email, '/account/notifications')
  await expect(kind(page, 'thread.failed')).toBeVisible()
  // The limits of a task hold for each scheduled task, so these two are no part's
  await expect(kind(page, 'workspace.task_full')).toBeVisible()
  await expect(kind(page, 'workspace.task_off')).toBeVisible()
  for (const [type] of KINDS) await expect(kind(page, type), type).toHaveCount(0)

  const settings = `/o/${org.slug}/settings`
  await page.goto(`${settings}/ai`)
  await expect(page.locator('[data-ai-policy-field="allowWorkspaceConnections"]')).toBeVisible()
  await expect(page.getByText(en('web.settings.ai.allowLookBack'), { exact: true })).toHaveCount(0)
  await page.goto(`${settings}/usage`)
  await expect(page.locator('[data-usage-limit="members.max"]')).toBeVisible()
  await expect(page.locator('[data-usage-limit="code_index.repositories.max"]')).toHaveCount(0)

  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInAs(theirs, viewer, `${settings}/ai`)
  await expect(theirs.locator('[data-ai-policy="allowWorkspaceConnections"]')).toBeVisible()
  await expect(theirs.locator('[data-ai-policy="allowLookBack"]')).toHaveCount(0)

  // The parts are turned on for this organisation; the platform reads its switches again every few seconds
  for (const key of new Set([...KINDS.map(([, one]) => one), LOOK_BACK, CODE_INDEX])) await setFlag(key, '--enabled', 'true', '--allow-org', org.slug)
  const comes = (at: Page, address: string, what: string) =>
    expect(async () => {
      await at.goto(address)
      await expect(at.locator(what)).toBeVisible({ timeout: 4_000 })
    }, what).toPass({ timeout: 40_000 })
  await comes(page, `${settings}/usage`, '[data-usage-limit="code_index.repositories.max"]')
  await comes(page, `${settings}/ai`, '[data-ai-policy-field="allowLookBack"]')
  await comes(theirs, `${settings}/ai`, '[data-ai-policy="allowLookBack"]')
  await comes(page, '/account/notifications', `[data-preference-switch="${KINDS[0]![0]}:email"]`)
  for (const [type] of KINDS) await expect(kind(page, type), type).toBeVisible()

  // One of the two switches of "Link your Git account" is enough
  await setFlag('cloud.repository_rights', '--remove-allow-org', org.slug)
  await setFlag(COMMITS, '--enabled', 'true', '--allow-org', org.slug)
  await page.goto('/account/notifications')
  await expect(kind(page, 'git.account_needed')).toBeVisible()
  await context.close()
})
