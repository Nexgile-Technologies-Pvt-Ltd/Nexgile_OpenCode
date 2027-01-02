/**
 * USE-6 (#2470, docs/cloud/workstream-goals.md): a goal that a number of the company map measures, in a real workspace: somebody finds the number, tries it and sets the goal; each round
 * asks the source with their rights; the page of the number shows how the goal stands; the number means something else and waits for a person; somebody comes who may not ask; and it ends.
 * What the card says in every state: `company-map-goals.e2e.ts`.
 */
import type { Locator, Page } from '@playwright/test'
import { lastUserText } from '../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { setCompanyMap } from './support/company-map-ask.ts'
import { approveAll, readEntry } from './support/company-map.ts'
import { deliveries, openNumber, TITLE, words } from './support/company-map-watched.ts'
import { setDatabases } from './support/databases.ts'
import { expect, signInAs, test as base } from './support/fixtures.ts'
import { goalAddress, type GoalWorkspace, makeWorkstream, withGoalWorkspace } from './support/goals.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner } from './support/workspace.ts'

const test = base.extend<object, { goals: GoalWorkspace }>({
  goals: [async ({ browser }, use, info) => withGoalWorkspace(browser, stack.web, info.workerIndex, { 'README.md': '# Returns\n' }, use), { scope: 'worker', timeout: 600_000 }],
})
test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.setTimeout(420_000)

const at = (page: Page, id: string): Locator => page.getByTestId(id)
const ROUND = 120_000

test('a goal that a number of the company map measures, from the choice of the number to the end, on both pages', async ({ page, goals, addMember }, testInfo) => {
  const { org } = goals
  /** What the coordinator was told in each round: the value has to be in it, and it was asked once for each round. */
  const told: string[] = []
  goals.script((body) => {
    const text = lastUserText(body)
    if (askedBy(body) !== 'coordinator' || !/Round \d+ of the goal/.test(text)) return undefined
    told.push(text)
    return { content: 'I looked at it. Nothing to do yet.' }
  })
  page.setDefaultTimeout(60_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await signInAs(page, org.owner.email, '/account')
  const source = await deliveries(page, org)
  try {
    await page.goto(goalAddress(goals, goals.route.split('/').at(-1)!, false))
    await expect(at(page, 'project-workspace')).toBeVisible({ timeout: 90_000 })
    const slug = await makeWorkstream(page, 'Less returns')
    await page.goto(goalAddress(goals, slug))
    await expect(at(page, 'goal-set')).toBeVisible({ timeout: 90_000 })

    // the map was switched on while the workspace ran: it hears of that within a minute, and the form asks for it when it opens
    const dialog = at(page, 'goal-dialog')
    const ofTheMap = dialog.getByRole('radio', { name: en('projectGoal.form.map'), exact: true })
    await expect(async () => {
      if (await dialog.isVisible()) await page.keyboard.press('Escape')
      await at(page, 'goal-set').click()
      await expect(ofTheMap).toBeVisible({ timeout: 3_000 })
    }).toPass({ timeout: 90_000 })

    // the number is found by its name, and what is missing is said at the field
    await ofTheMap.click()
    await at(page, 'goal-form-title').fill('Deliveries arrive on time')
    await at(page, 'goal-form-target').fill('97')
    await at(page, 'goal-form-unit').fill('%')
    await dialog.getByRole('radio', { name: en('projectGoal.form.over'), exact: true }).first().click()
    await at(page, 'goal-form-save').click()
    await expect(at(page, 'goal-form-number')).toHaveAttribute('aria-invalid', 'true')
    await at(page, 'goal-form-number').click()
    await at(page, 'goal-number-find').fill('no such number')
    await expect(at(page, 'goal-number-none')).toHaveText(en('projectGoal.form.numberNotFound'))
    await at(page, 'goal-number-find').fill('on time')
    await expect(page.locator('[data-goal-number]')).toHaveCount(1)
    await page.keyboard.press('Enter')
    await expect(at(page, 'goal-form-number')).toHaveText(TITLE)
    await expect(dialog).toContainText(en('projectGoal.form.numberRights'))
    // at first the days of one round; a month says more here
    const over = (number: number) => en('projectGoal.days.last_other', { number })
    await dialog.getByRole('button', { name: `${en('projectGoal.form.numberDays')}: ${over(7)}` }).click()
    await page.getByRole('button', { name: over(30), exact: true }).click()

    // 20 each day, 19 of them on time
    await at(page, 'goal-form-try').click()
    await expect(at(page, 'goal-form-tried')).toContainText('95%', { timeout: 60_000 })
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: testInfo.outputPath('goal-form.png') })
    await at(page, 'goal-form-save').click()
    await expect(dialog).toHaveCount(0)
    await expect(at(page, 'goal-how')).toContainText(en('projectGoal.by.number', { name: TITLE, days: over(30) }))
    await expect(at(page, 'goal-now')).toContainText('95%', { timeout: ROUND })
    await expect.poll(() => told.length, { timeout: ROUND }).toBe(1)
    expect(told[0]).toContain('95')
    const roundNow = async () => { await expect(at(page, 'goal-round-now').first()).toBeEnabled({ timeout: ROUND }); await at(page, 'goal-round-now').first().click() }

    // the page of the number says the same, and leads back
    const card = page.locator('[data-goal-card]')
    await openNumber(page, org)
    await expect(card).toHaveCount(1)
    await expect(card.getByRole('heading')).toHaveText(words('goal.title', { name: 'Less returns' }))
    await expect(card.locator('[data-goal-value]')).toHaveText('95%')
    await expect(card.locator('[data-goal-rights]')).toHaveText(words('goal.rights', { name: 'Olivia Owner' }))
    await card.scrollIntoViewIfNeeded()
    await page.screenshot({ path: testInfo.outputPath('goal-card.png') })
    await card.locator('[data-goal-open]').click()
    await expect(at(page, 'goal-title')).toHaveText('Deliveries arrive on time', { timeout: 90_000 })

    // somebody approves another formula: the value does not count until a person looked at the target
    const { revision, content } = await readEntry(page, org, 'number/on-time')
    await platformClient(page.request).call('companyMap.change', { params: { orgId: org.id, kind: 'number', entryId: 'on-time' }, body: { revision, content: { ...content, formula: '100 * count(state == "late") / count()' } } })
    await approveAll(page, org, ['number/on-time'])
    await roundNow()
    await expect(at(page, 'goal-changed-meaning')).toContainText(TITLE, { timeout: ROUND })
    await expect(at(page, 'goal-state')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('goal-meaning.png') })
    await openNumber(page, org)
    await expect(card.locator('[data-goal-other]')).toHaveText(words('goal.other'))
    await card.locator('[data-goal-open]').click()
    await at(page, 'goal-count-from-now').click({ timeout: 90_000 })
    await expect(at(page, 'goal-changed-meaning')).toHaveCount(0)
    // it measures at once, and begins anew: 95% was a share of something else
    await expect(at(page, 'goal-now')).toHaveText('Now 5%. The goal is over 97%.', { timeout: ROUND })
    await expect(at(page, 'goal-round-now').first()).toBeEnabled({ timeout: ROUND })
    await at(page, 'goal-values-toggle').click()
    await expect(at(page, 'goal-values').locator('[data-goal-value="changed_meaning"]')).toContainText(en('projectGoal.not.changedMeaning', { name: TITLE }))
    await page.screenshot({ path: testInfo.outputPath('goal-anew.png') })

    // somebody comes into the workspace who may not ask for the number: no value, and the page says why
    const userId = await addMember(org, 'viewer@acme.test', 'viewer')
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: goals.workspace.id, userId }, body: { role: 'viewer' } }))
    await roundNow()
    await expect(at(page, 'goal-problem')).toBeVisible({ timeout: ROUND })
    await page.screenshot({ path: testInfo.outputPath('goal-may-not.png') })
    await asOwner(org, client => client.call('workspaces.access.remove', { params: { orgId: org.id, workspaceId: goals.workspace.id, userId } }))
    await roundNow()
    await expect(at(page, 'goal-problem')).toHaveCount(0, { timeout: ROUND })

    // it is over: the page of the number has no goal any more
    await at(page, 'goal-end').click()
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: en('projectGoal.end.confirm') }).click()
    await expect(at(page, 'goal-state')).toHaveText(en('projectGoal.over.ended'), { timeout: ROUND })
    await openNumber(page, org)
    await expect(card).toHaveCount(0)
  } finally {
    await page.goto('about:blank').catch(() => {})
    await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
    await source.close()
  }
})
