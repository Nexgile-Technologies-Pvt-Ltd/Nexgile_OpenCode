/**
 * Goals of workstreams that a number of the company map measures, on the page of that number (USE-6 #2470, docs/cloud/workstream-goals.md): how each one stands, who sees it, and what
 * it says when it has no value, means something else now, or waits. The rows are written as a workspace sends them, because a goal is set in its workspace:
 * apps/platform-api/src/company-map/watched-numbers/__tests__/goals.integration.ts sends them through the runner's own way.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { asPerson } from './support/company-map.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { deliveries, type Deliveries, openNumber, TITLE, watchCard, words } from './support/company-map-watched.ts'
import { inBothThemes, WIDE } from './support/databases-page.ts'
import { setDatabases } from './support/databases.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { layoutProblems } from './support/layout.ts'
import { STAGING_DIR } from './support/people.ts'
import { systemSql } from './specs/support/chat-turns.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

let source: Deliveries | undefined
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes two switches and writes rows, which the staging run may not')
  test.slow()
  await page.setViewportSize(WIDE)
  source = await deliveries(page, org)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  await source?.close()
  source = undefined
})

const text = (value: string | null): string => (value === null ? 'null' : `'${value.replaceAll("'", "''")}'`)
/** A workspace that stands still, and one goal of it, as the service writes it when the workspace asks. */
async function goalOfWorkstream(org: TestOrg, workstream: string): Promise<{ id: string; workspace: string; set(columns: Record<string, string | number | boolean | null>): Promise<void> }> {
  const [id, workspace] = [randomUUID(), randomUUID()]
  await systemSql([
    `insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at) values ('${workspace}', '${org.id}', 'Returns', '${org.owner.userId}', 'interactive', 'stopped', 'stopped', now(), 'fake', now())`,
    `insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values ('${workspace}', '${org.id}', '${org.owner.userId}', 'owner', '${org.owner.userId}', now())`,
    `insert into company_map_number_goals (org_id, id, workspace_id, project_id, goal_id, version, workstream, slug, person_id, way, target, until, unit, is_paused, number_id, days, first_value, value, from_day, to_day, measured_at, created_at, updated_at)
      values ('${org.id}', '${id}', '${workspace}', 'p1', 'g1', 1, ${text(workstream)}, 'less-returns', '${org.owner.userId}', 'over', 95, '2027-03-31', '%', false, 'on-time', 30, '78.5', '91.4', '2026-12-02', '2026-12-31', now(), now(), now())`,
  ])
  return { id, workspace, set: async (columns) => { await systemSql([`update company_map_number_goals set ${Object.entries(columns).map(([name, value]) => `${name} = ${typeof value === 'string' || value === null ? text(value) : value}`).join(', ')} where id = '${id}'`]) } }
}
const card = (page: Page) => page.locator('[data-goal-card]')
const again = async (page: Page, org: TestOrg) => { await openNumber(page, org); await expect(card(page)).toHaveCount(1) }

test('the page of a number shows the goal that it measures: how it stands, whose rights, what is missing, and the way to the goal', async ({ page, org }) => {
  await openNumber(page, org)
  await expect(card(page)).toHaveCount(0)
  const name = 'Less returns'
  const goal = await goalOfWorkstream(org, name)
  await again(page, org)
  await expect(page.getByRole('region', { name: words('goal.title', { name }) })).toContainText(`“${TITLE}”`)
  await expect(card(page).locator('[data-goal-value]')).toHaveText('91.4%')
  await expect(card(page).locator('[data-goal-target]')).toContainText('over 95%')
  await expect(card(page).locator('[data-goal-share]')).toHaveAttribute('data-goal-share', '78')
  await expect(card(page).locator('[data-goal-rights]')).toHaveText(words('goal.rights', { name: 'Olivia Owner' }))
  await expect(card(page).locator('[data-goal-open]')).toHaveAttribute('href', new RegExp(`^/o/${org.slug}/.*${goal.workspace}.*less-returns`))
  // another number has none
  await openNumber(page, org, 'deliveries')
  await expect(card(page)).toHaveCount(0)

  // it is reached; it waits; it counts something else now; the last look said why there is no value
  await goal.set({ value: '96' })
  await again(page, org)
  await expect(card(page).locator('[data-goal-share]')).toHaveAttribute('data-goal-share', '100')
  await goal.set({ is_paused: true, value: '91.4' })
  await again(page, org)
  await expect(card(page).locator('[data-goal-paused]')).toHaveText(words('goal.paused'))
  await goal.set({ is_paused: false, message: 'The source “ERP” does not answer.' })
  await again(page, org)
  await expect(card(page).locator('[data-goal-message]')).toContainText('The source “ERP” does not answer.')
  await expect(card(page).locator('[data-goal-value]')).toHaveText('91.4%')
  await goal.set({ message: null, value: null, first_value: null, measured_at: null, from_day: null, to_day: null })
  await again(page, org)
  await expect(card(page).locator('[data-goal-value]')).toHaveText(words('goal.noValue'))
  await expect(card(page).locator('[data-goal-share]')).toHaveCount(0)
  // the workspace took the goal back
  await systemSql([`delete from company_map_number_goals where id = '${goal.id}'`])
  await openNumber(page, org)
  await expect(card(page)).toHaveCount(0)
})

test('only who may be in the workspace sees its goal, and a name that holds code stays a name', async ({ page, browser, org, addMember }) => {
  await addMember(org, 'admin@acme.test', 'admin')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const name = '<img src=x onerror=alert(1)> “{{name}}” \u202Eabc'
  const goal = await goalOfWorkstream(org, name)
  await again(page, org)
  await expect(card(page).getByRole('heading')).toContainText('<img src=x onerror=alert(1)>')
  await asPerson(browser, org, 'admin@acme.test', async (admin) => {
    await openNumber(admin, org)
    await expect(card(admin)).toHaveCount(0)
    await systemSql([`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) select '${goal.workspace}', '${org.id}', id, 'viewer', '${org.owner.userId}', now() from users where primary_email = 'admin@acme.test'`])
    await again(admin, org)
    await systemSql([`delete from workspace_access where workspace_id = '${goal.workspace}' and user_id <> '${org.owner.userId}'`])
    await openNumber(admin, org)
    await expect(card(admin)).toHaveCount(0)
  })
})

test('goals that cannot be read say so and can be read again, and the card fits each width, light and dark', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/company-map\/numbers\/on-time\/goals/)
  await goalOfWorkstream(org, 'Less returns of lamps that arrive broken, in every country to which we deliver'.padEnd(190, ' and more'))
  let isBroken = true
  await page.route('**/company-map/numbers/*/goals', async (route) => (isBroken ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"away"}}' }) : route.continue()))
  await openNumber(page, org)
  await expect(page.locator('[data-goal-card="failed"]')).toBeVisible()
  await expect(watchCard(page)).toBeVisible()
  isBroken = false
  await page.locator('[data-goal-card="failed"]').getByRole('button').click()
  await expect(card(page).locator('[data-goal-value]')).toHaveText('91.4%')
  for (const width of [WIDE.width, 390, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await card(page).scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `the card, ${width}`)
    expect(await layoutProblems(page)).toEqual([])
  }
  await expectNoSeriousViolations(page)
  await inBothThemes(page)
})
