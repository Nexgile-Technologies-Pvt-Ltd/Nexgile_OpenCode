/**
 * Somebody is faster than the server, and the answers overtake each other (QAL):
 * - two changes one after the other, and the page's reading after the first one answers last: the page shows the second one;
 * - one state is chosen and then another, and the answer for the first one comes last: the runs shown are of the second, and so are the
 *   numbers above the list of what waits;
 * - a page that reads again by itself keeps what it shows when that one reading fails, and the next one goes on.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { PlatformClient } from '@nexgile/platform-client'
import { holds } from '../support/waits.ts'
import { systemSql } from './support/chat-turns.ts'
import { expect, openShown, test, userIdOf } from './support/specs-fixtures.ts'
import { ADAM, both } from './support/two-people.ts'
import { makeWaits } from './support/waits.ts'

const FIRST = 'Named by Adam at nine'
const SECOND = 'Named by Adam a second later'

/** The next reading of `path` is answered by the server at once and reaches the page only with `release`. */
async function heldReading(page: Page, path: string) {
  let release = () => {}
  let isHeld = () => {}
  const letGo = new Promise<void>((resolve) => (release = resolve))
  const held = new Promise<void>((resolve) => (isHeld = resolve))
  let given = () => {}
  const arrived = new Promise<void>((resolve) => (given = resolve))
  await page.route((url) => url.pathname.endsWith(path), async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const answer = await route.fetch()
    isHeld()
    await letGo
    await route.fulfill({ response: answer })
    given()
  }, { times: 1 })
  return { held, release: async () => { release(); await arrived } }
}

interface Thing {
  what: string
  /** Where it stands, and the end of the address that its page reads. */
  place: string
  reads: string
  rename(title: string): Promise<unknown>
}

async function thingsOf(adam: PlatformClient, at: { orgId: string; projectId: string }): Promise<Thing[]> {
  const org = { orgId: at.orgId }
  const once = () => ({ idempotencyKey: randomUUID() })
  const item = await adam.call('specs.workItems.create', { params: at, body: { title: 'Show the basket' } }, once())
  const { testCase } = await adam.call('specs.testCases.create', { params: at, body: { title: 'The basket is shown', steps: [{ action: 'Open the shop', expected: 'The basket is there' }] } }, once())
  const { bug } = await adam.call('specs.testBugs.create', { params: at, body: { title: 'The basket is empty', description: 'It was full.' } }, once())
  let [ofItem, ofCase, ofBug] = [item.version, testCase.version, bug.version]
  return [
    { what: 'a work item', place: `items/${item.key}`, reads: `/work-items/${item.key}`, rename: async (title) => (ofItem = (await adam.call('specs.workItems.update', { params: { ...org, key: item.key }, body: { title, version: ofItem } })).version) },
    { what: 'a test case', place: `tests/cases/${testCase.number}`, reads: `/test-cases/${testCase.id}`, rename: async (title) => (ofCase = (await adam.call('specs.testCases.update', { params: { ...org, caseId: testCase.id }, body: { title, version: ofCase } })).testCase.version) },
    { what: 'a bug', place: `tests/bugs/${bug.number}`, reads: `/test-bugs/${bug.id}`, rename: async (title) => (ofBug = (await adam.call('specs.testBugs.update', { params: { ...org, bugId: bug.id }, body: { title, version: ofBug } })).bug.version) },
  ]
}

test('two changes one after the other: the page keeps the second one, also when the reading after the first one comes last', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  for (const { what, place, reads, rename } of await thingsOf(adam, at)) {
    await test.step(what, async () => {
      const named = (words: string) => page.locator('h1', { hasText: words })
      await openShown(page, team, `${base}/${place}`, named('basket'))
      const reading = await heldReading(page, reads)
      await rename(FIRST)
      await reading.held
      await rename(SECOND)
      await expect(named(SECOND), what).toBeVisible()
      await reading.release()
      await holds(() => named(SECOND).count(), 1, 700, what)
      await expect(named(FIRST), what).toHaveCount(0)
    })
  }
})

test('one state and then another: the runs of an automation stay those of the state that is chosen', async ({ browser, specsTeam }) => {
  test.setTimeout(90_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  const { automation } = await adam.call('specs.automations.create', {
    params: at,
    body: { name: 'Look at the shop', trigger: { type: 'schedule', cron: '0 3 * * *', timezone: 'UTC' }, action: { type: 'agent_prompt', instructions: 'Look at what changed.', tools: {} } },
  })
  const run = (status: 'succeeded' | 'failed', minutes: number) => `insert into automation_runs (id, org_id, automation_id, trigger_summary, chain_depth, effective_permissions, status, error_code, test, created_at, started_at, finished_at)
    select '${randomUUID()}', '${team.orgId}', '${automation.id}', '{"type":"schedule"}'::jsonb, 0, '{}'::jsonb, '${status}', ${status === 'failed' ? "'provider_error'" : 'null'}, false, at, at, at from (select now() - interval '${minutes} minutes' as at) as moment`
  await systemSql([run('succeeded', 9), run('failed', 8), run('succeeded', 7), run('failed', 6), run('succeeded', 5)])
  const runs = page.locator('[data-automation-run]')
  await openShown(page, team, `${base}/automations/${automation.id}`, runs.first())
  await expect(runs).toHaveCount(5)
  const state = page.locator('select', { has: page.locator('option[value="failed"]') })
  const reading = await heldReading(page, `/automations/${automation.id}/runs`)
  await state.selectOption('failed')
  await reading.held
  await state.selectOption('succeeded')
  await expect(runs).toHaveCount(3)
  await reading.release()
  await holds(() => runs.count(), 3, 700, 'the runs that ended well')
})

test('what was put off and then everything again: the numbers above the list are those of the list that is shown', async ({ browser, specsTeam }) => {
  test.setTimeout(90_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, at, base } = await both(team)
  await makeWaits({ ...at, person: team.owner.userId, other: userIdOf(team, ADAM) }, [['aBlockedItem', { title: 'Send the receipt' }], ['aBlockedItem', { title: 'Print the label' }], ['aBlockedItem', { title: 'Weigh the parcel' }]])
  const row = page.locator('[data-wait]')
  const all = page.locator('[data-waits-only="all"]')
  const count = () => all.locator('[data-waits-count]').getAttribute('data-waits-count')
  await openShown(page, team, `${base}/waits`, row.first())
  await expect(row).toHaveCount(3)
  await page.locator('[data-wait-put]').first().click()
  await expect(row).toHaveCount(2)
  await expect.poll(count).toBe('2')
  const reading = await heldReading(page, '/waits')
  await page.locator('[data-waits-only="put_off"]').click()
  await reading.held
  await all.click()
  await expect(row).toHaveCount(2)
  await reading.release()
  await holds(count, '2', 700, 'the number of what waits')
  await expect(page.locator('[data-waits-only="put_off"] [data-waits-count]')).toHaveAttribute('data-waits-count', '1')
})

test('a run that is still going: one reading that fails takes nothing off the page, and its end is shown by the next one', async ({ browser, specsTeam }) => {
  test.setTimeout(90_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const { page, adam, at, base } = await both(team)
  const { automation } = await adam.call('specs.automations.create', {
    params: at,
    body: { name: 'Look at the shop', trigger: { type: 'schedule', cron: '0 3 * * *', timezone: 'UTC' }, action: { type: 'agent_prompt', instructions: 'Look at what changed.', tools: {} } },
  })
  const id = randomUUID()
  await systemSql([`insert into automation_runs (id, org_id, automation_id, trigger_summary, chain_depth, effective_permissions, status, test, created_at, started_at)
    values ('${id}', '${team.orgId}', '${automation.id}', '{"type":"schedule"}'::jsonb, 0, '{}'::jsonb, 'waiting', false, now(), now())`])
  const run = page.locator(`[data-automation-run-page="${id}"]`)
  await openShown(page, team, `${base}/automations/runs/${id}`, run)
  await expect(page.locator('[data-run-status="waiting"]')).toBeVisible()
  let refused = 0
  team.owner.consoleGuard.allow('503')
  await page.route((url) => url.pathname.endsWith(`/automation-runs/${id}`), (route) => {
    refused += 1
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'busy' } }) })
  }, { times: 1 })
  await expect.poll(() => refused, { timeout: 15_000 }).toBe(1)
  await holds(() => run.count(), 1, 700, 'the run after a reading that failed')
  await systemSql([`update automation_runs set status = 'succeeded', finished_at = now() where id = '${id}'`])
  await expect(page.locator('[data-run-status="succeeded"]')).toBeVisible({ timeout: 15_000 })
})
