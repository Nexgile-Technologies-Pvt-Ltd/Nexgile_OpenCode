/**
 * QAL-1: an automation works alone, and nobody looks at its page.
 *
 * A colleague's work starts it five times, and it fails each time (the secret of its webhook is not there). Its owner reads of the first
 * failure in the inbox and by email, and the notice opens the run, which says why. The next three are silent, the fifth pauses it: told
 * again, and in the project's Recent activity. What the other notices say (a used up month, a call that waits, its last day) is read in the
 * inbox too, on a wide window and on a phone. Runs without runner containers.
 */
import { expectNoSeriousViolations } from '../support/axe.ts'
import { devNotify, localStack, NEEDS_LOCAL_STACK, waitForMail } from '../support/notifications.ts'
import { en } from '../support/session-checks.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'

test('nobody watches an automation: its owner hears of the first failure and of the pause, and each notice opens the page that says what to do', async ({ browser, specsTeam }) => {
  test.skip(!localStack(), NEEDS_LOCAL_STACK)
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  // a name of this run only: the mailbox keeps the emails of all of them
  const run = team.orgSlug.slice(-6)
  const NAME = `Tell the testers ${run}`
  const project = await createProject(team, { name: 'Night work', key: 'NWK', visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const owner = clientOf(team)
  const editor = clientOf(team, team.people[EDITOR]!)
  const params = { orgId: team.orgId, projectId: project.id }
  const { automation } = await owner.call('specs.automations.create', {
    params,
    body: {
      name: NAME,
      trigger: { type: 'test_case_created' },
      action: { type: 'webhook', url: { secretRef: 'TESTERS_CHANNEL' }, method: 'POST', headers: {}, bodyTemplate: '{"text":"{{event.text}}"}' },
      restrictions: { webhookAllowedHosts: ['hooks.slack.com'] },
    },
  })
  const runs = async () => (await owner.call('specs.automations.runs', { params: { orgId: team.orgId, automationId: automation.id }, query: { limit: 25 } })).items
  const start = async (n: number) => {
    await editor.call('specs.testCases.create', { params, body: { title: `Case ${n}`, steps: [{ action: 'Open the page', expected: 'It opens' }] } })
    await expect.poll(async () => (await runs()).map((r) => r.status), { timeout: 60_000 }).toEqual(Array.from({ length: n }, () => 'failed'))
  }
  const page = team.owner.page
  /** The inbox of this team: the person has more, and another test may have opened one of them last. */
  const openInbox = async () => {
    await page.goto('/inbox')
    await page.locator('[data-inbox-org]').selectOption(team.orgId)
  }
  const items = page.locator('[data-inbox-item]').filter({ hasText: NAME })

  // the first time it fails
  await start(1)
  const first = (await runs())[0]!
  await openInbox()
  await expect(items).toHaveCount(1)
  await expect(items).toContainText(en('web.notifications.types.automations.needs_look.title'))
  await expect(items.locator('[data-inbox-detail]')).toHaveText(en('web.notifications.inbox.automationFailed'))
  await expectNoSeriousViolations(page)
  await items.locator('[data-inbox-link]').click()
  await expect(page).toHaveURL(new RegExp(`/specs/NWK/automations/runs/${first.id}$`))
  await expect(page.locator('[data-automation-run-page]')).toContainText(en('specs.automations.runErrors.webhookSecretMissing'))
  const mail = async () => (await waitForMail(team.owner.email, /An automation in NWK did not do its work/)).Text
  await expect.poll(mail, { timeout: 60_000 }).toContain(`“${NAME}”`)
  expect(await mail()).toContain(`/specs/NWK/automations/runs/${first.id}`)

  // three more are silent, the fifth pauses it
  for (const n of [2, 3, 4]) await start(n)
  await openInbox()
  await expect(items).toHaveCount(1)
  await start(5)
  await expect(items).toHaveCount(2, { timeout: 30_000 })
  const paused = items.filter({ hasText: en('web.notifications.types.automations.paused.title') })
  await expect(paused.locator('[data-inbox-detail]')).toHaveText(en('web.notifications.inbox.automationPaused.failing'))
  await paused.locator('[data-inbox-link]').click()
  await expect(page).toHaveURL(new RegExp(`/specs/NWK/automations/${automation.id}$`))
  await expect(page.getByText(en('specs.automations.state.pausedFailing'), { exact: true }).first()).toBeVisible()
  await page.goto(specsPaths.project(team.orgSlug, project.key))
  await expect(page.locator('[data-activity-verb="specs.automation.paused_itself"]').first()).toContainText(en('specs.project.activity.automationPaused'))

  // what the other notices say, and where they lead
  const about = { automationId: automation.id, projectId: project.id, projectKey: project.key, runId: first.id }
  const others: Array<[string, Record<string, unknown>, string, RegExp]> = [
    ['automations.needs_look', { reason: 'month_limit', date: '2027-01-01' }, en('web.notifications.inbox.automationMonthLimit', { date: 'DATE' }), /\/automations\/[0-9a-f-]{36}$/],
    ['automations.needs_look', { reason: 'day_limit', date: '2027-01-01' }, en('web.notifications.inbox.automationDayLimit', { date: 'DATE' }), /\/automations\/[0-9a-f-]{36}$/],
    ['automations.run_waits', { kind: 'first', count: 2, date: '2027-01-01' }, en('web.notifications.inbox.automationWaits_other', { count: 2 }), /\/automations\/runs\/[0-9a-f-]{36}$/],
    ['automations.run_waits', { kind: 'last_day', count: 2, date: '2027-01-01' }, en('web.notifications.inbox.automationLastDay', { date: 'DATE' }), /\/automations\/runs\/[0-9a-f-]{36}$/],
  ]
  for (const [i, [type, more, words, leads]] of others.entries()) {
    const automationName = `Alone ${run} ${i}`
    expect(await devNotify({ id: team.orgId }, team.owner.email, type, { ...about, automationName, ...more })).toMatchObject({ created: 1, queuedEmails: 1 })
    await openInbox()
    const item = page.locator('[data-inbox-item]').filter({ hasText: automationName })
    const [before, after] = words.split('DATE')
    await expect(item.locator('[data-inbox-detail]')).toContainText(before!)
    if (after !== undefined) await expect(item.locator('[data-inbox-detail]')).toContainText('2027')
    await item.locator('[data-inbox-link]').click()
    await expect(page).toHaveURL(leads)
  }
  await page.setViewportSize({ width: 320, height: 800 })
  await openInbox()
  await expect(page.locator('[data-inbox-item]').filter({ hasText: `Alone ${run} 3` })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await expectNoSeriousViolations(page)
})
