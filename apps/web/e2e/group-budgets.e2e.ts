/**
 * Budgets for groups, and asking for more (CTL-2, docs/cloud/budgets.md) in the browser, without a workspace; what happens in one is
 * `budgets-in-a-workspace.e2e.ts`. What people spent is made up by `support/budgets.ts`; everything else is the real platform.
 *
 * - the normal way: a budget that a group shares and one for each of its people, the report beside it; somebody at the end asks, whoever looks after the
 *   budget gives less, the person sees it at once, reaches the end again and asks again; light and dark, 1440 to 360 pixels, axe;
 * - who sees what: an admin, an editor, a viewer, another organisation; nobody answers their own request; the rule gives without anybody;
 * - two people at one budget and at one request; a group and a budget that go meanwhile; two presses make one;
 * - an answer that fails or is slow, a line that is cut, and a sign-in that ends: what was typed is not lost;
 * - names that are long, written from right to left or look like HTML; 1,000 groups and 1,000 requests;
 * - with the keyboard only, at a zoom of 200 %; a personal space; the switch off.
 */
import type { Locator, Page } from '@playwright/test'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { budgetsOn, seedPeople, seedSpend } from './support/budgets.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { tabRound } from './support/keys.ts'
import { localStack } from './support/notifications.ts'
import { signedInRequestContext, signInEnds } from './support/people.ts'
import { budgetCounts, percentile, pressToShown } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { makeGroup, rolesOn } from './support/roles.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { steady } from './support/waits.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switch and make up what people spent')

const usagePage = (org: TestOrg) => `/o/${org.slug}/settings/usage`
const ownPage = (org: TestOrg) => `/account/usage?space=${org.slug}`
const b = (key: string, values?: Record<string, string | number>) => en(`web.budgets.${key}`, values)
const groups = (page: Page) => page.locator('[data-group-budgets]')
const row = (page: Page, name: string) => page.locator('tr[data-group-budget]', { has: page.getByRole('rowheader', { name }) })
const dialog = (page: Page, name: 'group-budget' | 'group-budget-remove' | 'ask-for-more' | 'budget' | 'budget-rule') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const requests = (page: Page) => page.locator('#budget-requests')
const request = (page: Page) => page.locator('[data-budget-request]')
const report = (page: Page) => page.locator('[data-budget-report]')
const own = (page: Page, org: TestOrg) => page.locator(`[data-account-usage-of="${org.slug}"]`)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const fits = async (page: Page) => expect(await sideways(page)).toEqual([])

async function open(page: Page, address: string, shown: Locator): Promise<void> {
  await expect(async () => {
    await page.goto(address)
    await expect(shown).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
}
const openBudgets = (page: Page, org: TestOrg) => open(page, usagePage(org), groups(page))
const openOwn = (page: Page, org: TestOrg) => open(page, ownPage(org), own(page, org).locator('[data-own-budget]').first())

/** What each route that only reads asks for beside the organisation. */
const READS = { 'budgets.groups': {}, 'budgets.several': {}, 'budgets.report': { by: 'group' }, 'budgets.requests': {}, 'budgets.rule': null, 'budgets.asks': null, 'budgets.lookedAfter': null } as const
/** What the platform answers to whoever `request` is signed in as: 200, or why not. */
const statusOf = (request: Parameters<typeof platformClient>[0], org: TestOrg, route: keyof typeof READS): Promise<number> =>
  platformClient(request).call(route, { params: { orgId: org.id }, ...(READS[route] && { query: READS[route] }) } as never).then(() => 200, (error: { status: number }) => error.status)

/** A budget of a group through the API. */
const giveGroup = (page: Page, org: TestOrg, groupId: string, more: { share?: 'shared' | 'each'; amountUsd?: number; ownerId?: string | null } = {}) =>
  platformClient(page.request).call('budgets.groups.create', { params: { orgId: org.id }, body: { groupId, share: 'shared', work: 'all', period: 'month', amountUsd: 10, warnPercent: 80, ownerId: null, ...more } })

async function ask(page: Page, amount: string, reason: string): Promise<void> {
  await page.locator('[data-ask-for-more]').first().click()
  await dialog(page, 'ask-for-more').locator('[data-ask-amount]').fill(amount)
  await dialog(page, 'ask-for-more').locator('[data-ask-reason]').fill(reason)
  await dialog(page, 'ask-for-more').locator('[data-ask-send]').click()
  await expect(dialog(page, 'ask-for-more')).toHaveCount(0)
}

test('a group gets a budget, somebody reaches its end and asks, whoever looks after it gives less, and the person goes on until the end again', async ({ page, org, addMember, signInAs, browser }) => {
  test.setTimeout(240_000)
  const [mia, eddie, adam, victor] = [await addMember(org, 'member@acme.test', 'editor'), await addMember(org, 'editor@acme.test', 'editor'), await addMember(org, 'admin@acme.test', 'admin'), await addMember(org, 'viewer@acme.test', 'viewer')]
  await budgetsOn(org)
  const client = platformClient(page.request)
  await makeGroup(client, org, 'Mobile', [mia, eddie, victor])
  await makeGroup(client, org, 'Payments', [mia, adam])
  await openBudgets(page, org)

  // nothing yet: what to do first
  await expect(page.locator('[data-group-budgets-empty]')).toHaveText(b('groups.empty'))
  await expect(page.locator('[data-budget-requests-none]')).toHaveText(b('asks.nobody'))
  await expect(page.locator('[data-report-empty]')).toHaveText(b('report.empty'))
  await expectNoSeriousViolations(page)
  await shot(page, 'groups-empty')

  // what is missing is said at the field, and nothing is sent
  await groups(page).locator('[data-group-budget-add]').click()
  const form = dialog(page, 'group-budget')
  await expect(form.locator('[data-group-option]')).toHaveCount(2)
  await form.locator('[data-group-budget-save]').click()
  await expect(form).toContainText(b('groups.form.groupMissing'))
  await expect(form).toContainText(b('form.amountMissing'))
  await expect(form.locator('[data-group-option]').first()).toBeFocused()
  await form.locator('[data-group-option="Mobile"]').check()
  await form.locator('[data-group-amount]').fill('600')
  await form.locator('[data-person-input]').fill('Eddie')
  await form.locator('[role="listbox"] [role="option"]').first().click()
  await expectNoSeriousViolations(page)
  await shot(page, 'group-dialog')
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  await expect(groups(page).locator('[data-group-budget-add]')).toBeFocused()

  // the same from the dialog of all budgets, which hands over what was typed
  await page.locator('[data-budget-add]').click()
  await dialog(page, 'budget').locator('[data-budget-amount-field]').fill('600')
  await dialog(page, 'budget').locator('[data-budget-period-field]').selectOption('month')
  await dialog(page, 'budget').locator('[data-budget-scope-field]').selectOption('group')
  await expect(form.locator('[data-group-amount]')).toHaveValue('600')
  await expect(form.locator('[data-group-period]')).toHaveValue('month')
  expect(await form.evaluate(el => el.contains(document.activeElement)), 'the focus is in the dialog that took over').toBe(true)
  await form.locator('[data-group-option="Mobile"]').check()
  await form.locator('[data-person-input]').fill('Eddie')
  await form.locator('[role="listbox"] [role="option"]').first().click()
  await form.locator('[data-group-budget-save]').click()
  await expect(form).toHaveCount(0)
  await expect(row(page, 'Mobile')).toContainText(b('groups.shared.month', { amount: 600 }))
  await expect(row(page, 'Mobile')).toContainText('Eddie Editor')

  // one for each person of another group
  await groups(page).locator('[data-group-budget-add]').click()
  await form.locator('[data-group-option="Payments"]').check()
  await form.locator('[data-group-share-choice="each"]').check()
  await form.locator('[data-group-amount]').fill('40')
  await form.locator('[data-group-period]').selectOption('day')
  await form.locator('[data-group-budget-save]').click()
  await expect(row(page, 'Payments')).toContainText(b('groups.each.day', { amount: 40 }))
  await expect(row(page, 'Payments')).toContainText(b('groups.managers'))

  await seedSpend(org, [
    { userId: mia, usd: 30.25 },
    { userId: eddie, usd: 570.75, work: 'thread' },
    { userId: adam, usd: 12.5, work: 'review' },
    { userId: null, usd: 7, work: 'automation' },
    { userId: null, usd: 20, minutesAgo: 60 * 24 * 32 },
  ])
  await page.reload()
  await expect(row(page, 'Mobile')).toHaveAttribute('data-group-state', 'ended')
  await expect(row(page, 'Mobile').locator('[data-group-used]')).toHaveText('601')
  await expect(row(page, 'Payments').locator('[data-group-used]')).toHaveText('12.50')

  // Mia is in both: her use counts in the group that shares a budget, and somebody may choose
  const several = page.locator('[data-several-groups]')
  await several.locator('summary').click()
  await expect(several.locator(`[data-of-several="${mia}"]`)).toContainText('Mia Member')
  await expect(several.locator('[data-several-choice]').first()).toHaveValue('')
  await expect(several.locator('[data-several-choice] option').first()).toHaveText(b('several.byItself', { group: 'Mobile' }))

  // the report: the lines of each make one sum
  const total = async () => Number(await report(page).locator('[data-report-total]').getAttribute('data-report-total'))
  await expect(report(page).locator('[data-report-line]')).toHaveCount(3)
  await expect(report(page).locator('tr[data-report-line]', { hasText: 'Mobile' })).toContainText('601')
  await expect(report(page).locator('tr[data-report-kind="none"]')).toContainText(b('report.none.group'))
  expect(await total()).toBeCloseTo(620.5, 6)
  for (const [by, line, used] of [['person', 'Eddie Editor', '570.75'], ['repository', b('report.none.repository'), '620.50'], ['model', 'made-up-model', '620.50'], ['work', b('work.review'), '12.50']] as const) {
    await report(page).locator('[data-report-by]').selectOption(by)
    await expect(report(page).locator('tr[data-report-line]', { hasText: line })).toContainText(used)
    expect(await total(), by).toBeCloseTo(620.5, 6)
  }
  const [file] = await Promise.all([page.waitForEvent('download'), report(page).locator('[data-report-file]').click()])
  const lines = (await (await file.createReadStream()).toArray()).join('').split(/\r?\n/).filter(Boolean)
  expect(file.suggestedFilename()).toMatch(/\.csv$/)
  expect(lines.length).toBeGreaterThanOrEqual(5)
  expect(lines.join('\n')).toContain('570.75')

  // Mia at the end: what the group shares, and the way to ask
  const mias = await (await browser.newContext()).newPage()
  await signInAs(mias, 'member@acme.test')
  await openOwn(mias, org)
  const shared = own(mias, org).locator('[data-own-budget="all"][data-own-scope="group"]')
  await expect(shared).toHaveAttribute('data-own-state', 'ended')
  await expect(shared).toContainText('Mobile')
  await shared.locator('[data-ask-for-more]').click()
  const asking = dialog(mias, 'ask-for-more')
  await expect(asking.locator('[data-ask-decides]')).toHaveText(b('asks.form.decides', { names: 'Eddie Editor' }))
  await asking.locator('[data-ask-amount]').fill('0')
  await asking.locator('[data-ask-send]').click()
  await expect(asking.locator('[data-ask-amount]')).toHaveAttribute('aria-invalid', 'true')
  await asking.locator('[data-ask-amount]').fill('20')
  await asking.locator('[data-ask-reason]').fill('The release goes out today.')
  await expectNoSeriousViolations(mias)
  await shot(mias, 'ask')
  await asking.locator('[data-ask-send]').click()
  await expect(asking).toHaveCount(0)
  await expect(shared.locator('[data-ask-waits]')).toContainText(b('asks.waitsFor', { names: 'Eddie Editor' }))
  await expect(own(mias, org).locator('[data-own-ask]')).toHaveAttribute('data-own-ask-state', 'waiting')

  // Eddie looks after it: a message, and the request on a page of their own
  const eddies = await (await browser.newContext()).newPage()
  await signInAs(eddies, 'editor@acme.test')
  await open(eddies, ownPage(org), request(eddies))
  await expect(request(eddies)).toContainText(b('asks.who', { name: 'Mia Member' }))
  await expect(request(eddies).locator('[data-ask-words]')).toContainText('The release goes out today.')
  await expect(eddies.locator('[data-looked-after]')).toContainText('Mobile')
  // whoever comes to answer has the request first, before their own use
  await expect.poll(() => eddies.evaluate(() => {
    const [asked, own] = [document.querySelector('[data-budget-request]')!, document.querySelector('[data-account-usage-of]')!]
    return (asked.compareDocumentPosition(own) & Node.DOCUMENT_POSITION_FOLLOWING) > 0
  })).toBe(true)
  await expect(eddies.locator('[data-looked-after] button')).toHaveCount(0)

  // the owner of the organisation sees it too, as in the drawing
  await expect(async () => {
    await page.reload()
    await expect(request(page)).toHaveCount(1, { timeout: 5_000 })
  }).toPass({ timeout: 30_000 })
  await expect(request(page).locator('[data-ask-outcome]')).toHaveText(b('asks.outcome.waits'))
  await expect(request(page).locator('[data-ask-answer="less"]')).toHaveText(b('asks.less', { amount: 10 }))
  await expect(request(page).locator('[data-ask-first]')).toHaveText(b('asks.first', { name: 'Eddie Editor' }))
  for (const colorScheme of ['dark', 'light'] as const) {
    for (const [name, one] of [['budgets', page], ['looks-after', eddies], ['own', mias]] as const) {
      await one.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(one)
      await shot(one, `${name}-${colorScheme}`)
    }
  }
  for (const width of [1440, 390, 360]) {
    for (const [name, one] of [['budgets', page], ['looks-after', eddies], ['own', mias]] as const) {
      await one.setViewportSize({ width, height: 844 })
      await fits(one)
      if (width === 390) await expectNoSeriousViolations(one)
      await shot(one, `${name}-${width}`)
    }
  }
  for (const one of [page, eddies, mias]) await one.setViewportSize({ width: 1280, height: 800 })

  // less than was asked for
  await request(eddies).locator('[data-ask-answer="less"]').click()
  await expect(request(eddies)).toHaveCount(0)
  await eddies.locator('[data-budget-requests-answered] summary').click()
  await expect(eddies.locator('[data-budget-request-answered]')).toContainText(b('asks.outcome.less', { given: 10, asked: 20 }))
  // their own use, above it on the page, counts with the raised budget at once
  await expect(own(eddies, org).locator('[data-own-budget="all"][data-own-scope="group"]')).not.toHaveAttribute('data-own-state', 'ended')
  // Mia's page says so by itself
  await expect(own(mias, org).locator('[data-own-ask]')).toHaveAttribute('data-own-ask-state', 'granted', { timeout: 45_000 })
  await expect(own(mias, org).locator('[data-own-ask]')).toContainText(b('asks.outcome.less', { given: 10, asked: 20 }))
  await expect(shared).not.toHaveAttribute('data-own-state', 'ended')

  // and reaches the end again: a second request, this time a no
  await seedSpend(org, [{ userId: mia, usd: 9.5 }])
  await expect(async () => {
    await mias.reload()
    await expect(shared).toHaveAttribute('data-own-state', 'ended', { timeout: 5_000 })
  }).toPass({ timeout: 30_000 })
  await ask(mias, '5', 'Once more, for the last build.')
  await openBudgets(page, org)
  await expect(row(page, 'Mobile')).toContainText(b('groups.raised', { amount: 10 }))
  await request(page).locator('[data-ask-answer="no"]').click()
  await expect(request(page)).toHaveCount(0)
  await expect(own(mias, org).locator('[data-own-ask]').first()).toHaveAttribute('data-own-ask-state', 'refused', { timeout: 45_000 })

  // a change and a removal
  await row(page, 'Payments').locator('[data-group-budget-change]').click()
  await expect(form.locator('[data-group-option], [data-group-share-choice]')).toHaveCount(0)
  await form.locator('[data-group-amount]').fill('55')
  await form.locator('[data-group-budget-save]').click()
  await expect(row(page, 'Payments')).toContainText(b('groups.each.day', { amount: 55 }))
  // the request that was answered stands below it and names the budget as it is now
  await expect(page.locator('[data-budget-requests-answered]')).toContainText('of 55')
  await row(page, 'Payments').locator('[data-group-budget-remove]').click()
  await expect(dialog(page, 'group-budget-remove')).toContainText(b('groups.remove.each'))
  await expectNoSeriousViolations(page)
  await dialog(page, 'group-budget-remove').getByRole('button', { name: b('remove.confirm') }).click()
  await expect(row(page, 'Payments')).toHaveCount(0)

  // each step is in the audit log, without the reason
  const audit = await client.call('audit.list', { params: { orgId: org.id }, query: {} } as never) as { items: Array<{ action: string }> }
  const actions = audit.items.map(i => i.action)
  for (const action of ['budgets.raise_asked', 'budgets.raise_granted', 'budgets.raise_refused']) expect(actions, action).toContain(action)
  expect(JSON.stringify(audit)).not.toContain('release goes out')
  for (const one of [mias, eddies]) await one.context().close()
})

test('who may do what: nobody answers their own request, an editor and a viewer see only their own, another organisation nothing; the rule gives at once', async ({ page, org, addMember, signInAs, browser, consoleGuard }) => {
  test.setTimeout(200_000)
  consoleGuard.allow(/status of (403|404)/)
  const [adam, eddie, victor] = [await addMember(org, 'admin@acme.test', 'admin'), await addMember(org, 'editor@acme.test', 'editor'), await addMember(org, 'viewer@acme.test', 'viewer')]
  await budgetsOn(org)
  const client = platformClient(page.request)
  const group = await makeGroup(client, org, 'Quality', [adam, eddie, victor])
  await giveGroup(page, org, group, { amountUsd: 5 })
  await client.call('budgets.create', { params: { orgId: org.id }, body: { scope: 'each_person', work: 'all', period: 'month', amountUsd: 5, warnPercent: 80 } })
  await seedSpend(org, [{ userId: adam, usd: 5 }, { userId: victor, usd: 5.5 }])

  // Adam manages budgets, and still cannot answer their own request
  const adams = await (await browser.newContext()).newPage()
  await signInAs(adams, 'admin@acme.test')
  await openOwn(adams, org)
  await own(adams, org).locator('[data-own-scope="group"] [data-ask-for-more]').click()
  await expect(dialog(adams, 'ask-for-more').locator('[data-ask-decides]')).not.toContainText('Adam')
  await dialog(adams, 'ask-for-more').locator('[data-ask-send]').click()
  await expect(dialog(adams, 'ask-for-more')).toHaveCount(0)
  await openBudgets(adams, org)
  await expect(request(adams).locator('[data-ask-own]')).toHaveText(b('asks.own'))
  await expect(request(adams).locator('[data-ask-answer]')).toHaveCount(0)
  await expectNoSeriousViolations(adams)
  await shot(adams, 'own-request')
  const [waits] = (await platformClient(adams.request).call('budgets.requests', { params: { orgId: org.id }, query: {} })).items
  await expect(platformClient(adams.request).call('budgets.answer', { params: { orgId: org.id, requestId: waits!.id }, body: { answer: 'yes', amountUsd: 1 } })).rejects.toMatchObject({ status: 403 })
  // taken back, it is gone for everybody
  await openOwn(adams, org)
  await own(adams, org).locator('[data-ask-back]').click()
  await expect(own(adams, org).locator('[data-own-ask]')).toHaveAttribute('data-own-ask-state', 'withdrawn')
  await adams.context().close()

  // the rule: at once, once a week, for one's own budget
  await openBudgets(page, org)
  const rule = page.locator('[data-budget-rule]')
  await expect(rule).toHaveAttribute('data-budget-rule', 'off')
  await rule.locator('[data-budget-rule-change]').click()
  await dialog(page, 'budget-rule').getByRole('textbox').fill('15')
  await dialog(page, 'budget-rule').locator('[data-budget-rule-save]').click()
  await expect(rule).toContainText(b('rule.title', { amount: 15 }))
  await rule.getByRole('switch').click()
  await expect(rule).toHaveAttribute('data-budget-rule', 'on')

  const victors = await (await browser.newContext()).newPage()
  await signInAs(victors, 'viewer@acme.test')
  await openOwn(victors, org)
  const each = own(victors, org).locator('[data-own-scope="each_person"]')
  await expect(each).toHaveAttribute('data-own-state', 'ended')
  await each.locator('[data-ask-for-more]').click()
  await expect(dialog(victors, 'ask-for-more').locator('[data-ask-decides]')).toContainText(b('asks.form.atOnce', { amount: 15 }))
  await dialog(victors, 'ask-for-more').locator('[data-ask-send]').click()
  await expect(own(victors, org).locator('[data-own-ask]')).toHaveAttribute('data-own-ask-state', 'granted')
  await expect(each).not.toHaveAttribute('data-own-state', 'ended')
  // only once a week
  await each.locator('[data-ask-for-more]').click()
  await expect(dialog(victors, 'ask-for-more').locator('[data-ask-decides]')).toHaveText(/ decides\.$/)
  await victors.keyboard.press('Escape')

  // whoever manages no budgets sees no page of them, also not through the routes
  for (const one of [victors.request, (await signedInRequestContext('editor@acme.test')).request]) {
    const api = platformClient(one)
    for (const route of ['budgets.groups', 'budgets.several', 'budgets.report', 'budgets.rule'] as const) expect(await statusOf(one, org, route), route).toBe(403)
    await expect(api.call('budgets.groups.create', { params: { orgId: org.id }, body: { groupId: group, share: 'each', work: 'all', period: 'month', amountUsd: 1, warnPercent: 80, ownerId: null } })).rejects.toMatchObject({ status: 403 })
    await expect(api.call('budgets.rule.set', { params: { orgId: org.id }, body: { on: false } })).rejects.toMatchObject({ status: 403 })
    expect((await api.call('budgets.requests', { params: { orgId: org.id }, query: {} })).items).toEqual([])
  }
  await victors.context().close()
  const grace = await signedInRequestContext('owner@globex.test')
  for (const route of Object.keys(READS) as Array<keyof typeof READS>) expect(await statusOf(grace.request, org, route), route).toBe(404)
  await grace.request.dispose()
})

test('two people at one budget and at one request; a group that goes meanwhile; two presses make one', async ({ page, org, addMember, signInAs, browser, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/status of (400|404|409)/)
  const [mia] = [await addMember(org, 'member@acme.test', 'editor'), await addMember(org, 'admin@acme.test', 'admin')]
  await budgetsOn(org)
  const client = platformClient(page.request)
  const [data, games] = [await makeGroup(client, org, 'Data', [mia]), await makeGroup(client, org, 'Games', [])]
  const adam = await signedInRequestContext('admin@acme.test')
  const adams = platformClient(adam.request)
  const params = { orgId: org.id }
  await openBudgets(page, org)

  // two presses make one budget
  const form = dialog(page, 'group-budget')
  await groups(page).locator('[data-group-budget-add]').click()
  await form.locator('[data-group-option="Data"]').check()
  await form.locator('[data-group-amount]').fill('10')
  await form.locator('[data-group-budget-save]').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(form).toHaveCount(0)
  await expect(page.locator('tr[data-group-budget]')).toHaveCount(1)
  const [made] = (await client.call('budgets.groups', { params, query: {} })).items

  // the same again: that one is offered
  await groups(page).locator('[data-group-budget-add]').click()
  await form.locator('[data-group-option="Data"]').check()
  await form.locator('[data-group-amount]').fill('12')
  await expect(form.locator('[data-group-exists]')).toContainText(b('form.exists'))
  await expect(form.locator('[data-group-budget-save]')).toBeDisabled()
  await form.getByRole('button', { name: b('form.changeInstead') }).click()
  await expect(form.getByRole('heading')).toHaveText(b('groups.form.changeTitle'))
  await expect(form.locator('[data-group-amount]')).toHaveValue('10')
  // Adam saves first: nothing is overwritten, and what was typed stays
  await adams.call('budgets.groups.update', { params: { ...params, budgetId: made!.id }, body: { expectedVersion: made!.version, amountUsd: 40, warnPercent: 60 } })
  await form.locator('[data-group-amount]').fill('15')
  await form.locator('[data-group-budget-save]').click()
  await expect(form).toContainText(b('form.changedElsewhere'))
  await expectNoSeriousViolations(page)
  await form.locator('[data-group-reload]').click()
  await expect(form.locator('[data-group-reload]')).toHaveCount(0)
  await expect(form.locator('[data-group-amount]')).toHaveValue('15')
  await expect(form.locator('[data-group-warn]')).toHaveValue('60')
  await form.locator('[data-group-budget-save]').click()
  await expect(form).toHaveCount(0)
  expect((await client.call('budgets.groups', { params, query: {} })).items[0]).toMatchObject({ amountUsd: 15, warnPercent: 60 })

  // a group that is deleted while it is chosen here
  await groups(page).locator('[data-group-budget-add]').click()
  await form.locator('[data-group-option="Games"]').check()
  await form.locator('[data-group-amount]').fill('7')
  await adams.call('studio.groups.delete', { params: { ...params, groupId: games } })
  await form.locator('[data-group-budget-save]').click()
  await expect(form).toContainText(b('groups.form.groupGone'))
  await expect(form.locator('[data-group-amount]')).toHaveValue('7')
  await page.keyboard.press('Escape')

  // one request, two answers: the second is told what the first one said
  await seedSpend(org, [{ userId: mia, usd: 15 }])
  const mias = await (await browser.newContext()).newPage()
  await signInAs(mias, 'member@acme.test')
  await openOwn(mias, org)
  await mias.locator('[data-ask-for-more]').first().click()
  await dialog(mias, 'ask-for-more').locator('[data-ask-amount]').fill('8')
  await dialog(mias, 'ask-for-more').locator('[data-ask-send]').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(own(mias, org).locator('[data-ask-waits]')).toBeVisible()
  await expect(dialog(mias, 'ask-for-more')).toHaveCount(0)
  await expect(own(mias, org).locator('[data-own-ask]')).toHaveCount(1)
  await openBudgets(page, org)
  await expect(request(page)).toHaveCount(1)
  const id = (await request(page).getAttribute('data-budget-request'))!
  await page.route(url => url.pathname.endsWith('/budgets/requests') || url.pathname.endsWith(`/budgets`), route => (route.request().method() === 'GET' ? route.abort() : route.fallback()))
  consoleGuard.allow(/ERR_FAILED|NetworkError|access control checks|Load failed/i)
  await adams.call('budgets.answer', { params: { ...params, requestId: id }, body: { answer: 'yes', amountUsd: 3 } })
  await request(page).locator('[data-ask-answer="yes"]').click()
  await expect(request(page)).toContainText(b('asks.problem.answered'))
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await expect(request(page)).toHaveCount(0, { timeout: 30_000 })
  await page.locator('[data-budget-requests-answered] summary').click()
  await expect(page.locator('[data-budget-request-answered]')).toContainText(b('asks.outcome.less', { given: 3, asked: 8 }))
  await expect(page.locator('[data-budget-request-answered]')).toContainText('Adam Admin')
  expect((await client.call('budgets.groups', { params, query: {} })).items[0]).toMatchObject({ raisedUsd: 3 })

  // the group goes with its budget: the row is gone here, and the use of it is still in the report
  await adams.call('studio.groups.delete', { params: { ...params, groupId: data } })
  await page.reload()
  await expect(page.locator('[data-group-budgets-empty]')).toBeVisible()
  await expect(report(page).locator('tr[data-report-line]', { hasText: 'Data' })).toContainText(b('report.isGone'))
  await mias.context().close()
  await adam.request.dispose()
})

test('an answer that fails or is slow says so; a line that is cut and a sign-in that ends while somebody asks lose nothing', async ({ page, org, addMember, signInAs, browser, consoleGuard }) => {
  test.setTimeout(200_000)
  consoleGuard.allow(/status of (401|503)/)
  consoleGuard.allow(/ERR_FAILED|NetworkError|access control checks|Load failed/i)
  const mia = await addMember(org, 'member@acme.test', 'editor')
  await budgetsOn(org)
  const group = await makeGroup(platformClient(page.request), org, 'Data', [mia])
  await giveGroup(page, org, group)
  await seedSpend(org, [{ userId: mia, usd: 11 }])
  const path = (name: string) => (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/budgets/${name}`
  await openBudgets(page, org)
  for (const [route, failed] of [['groups', 'group-budgets'], ['requests', 'budget-requests'], ['report', 'budget-report'], ['rule', 'budget-rule']] as const) {
    const at = path(route)
    await page.route(at, r => r.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now.', requestId: 'r-1' } } }))
    await page.reload()
    const notice = page.locator(`[data-load-failed="${failed}"]`)
    await expect(notice, failed).toBeVisible({ timeout: 20_000 })
    // the rest of the page goes on
    await expect(page.locator('[data-budget-month]')).toBeVisible()
    if (route === 'groups') await expectNoSeriousViolations(page)
    await page.unroute(at)
    await notice.getByRole('button').click()
    await expect(notice).toHaveCount(0)
    await expect(route === 'groups' ? row(page, 'Data') : route === 'requests' ? requests(page) : route === 'report' ? report(page).locator('[data-report-line]').first() : page.locator('[data-budget-rule]')).toBeVisible()
  }
  // every answer takes its time: a waiting state, not an empty page that says nothing is there
  await page.route(path('groups'), async (r) => { await new Promise(done => setTimeout(done, 5_000)); await r.fallback() })
  await page.reload()
  await expect(groups(page).locator('[role="status"], [aria-busy="true"]').first()).toBeVisible()
  await expect(page.locator('[data-group-budgets-empty]')).toHaveCount(0)
  await expect(row(page, 'Data')).toBeVisible({ timeout: 20_000 })
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  const mias = await (await browser.newContext()).newPage()
  await signInAs(mias, 'member@acme.test')
  await openOwn(mias, org)
  const asking = dialog(mias, 'ask-for-more')
  const words = 'Two builds are missing for the release of the app.'
  await mias.locator('[data-ask-for-more]').first().click()
  await asking.locator('[data-ask-reason]').fill(words)
  const asks = path('requests')
  await mias.route(asks, r => (r.request().method() === 'POST' ? r.abort() : r.fallback()))
  await asking.locator('[data-ask-send]').click()
  await expect(asking.getByRole('alert')).toBeVisible({ timeout: 20_000 })
  await expect(asking.locator('[data-ask-reason]')).toHaveValue(words)
  await shot(mias, 'ask-failed')
  await mias.unroute(asks)

  await signInEnds(mias, asking.locator('[data-ask-send]'))
  await signInAs(mias, 'member@acme.test', ownPage(org))
  const kept = mias.locator('[data-kept-typing]')
  await expect(kept.locator('[data-kept-words]')).toHaveText([words])
  await mias.locator('[data-ask-for-more]').first().click()
  await expect(asking).toBeVisible()
  await shot(mias, 'ask-kept')
  await asking.locator('[data-ask-send]').click()
  await expect(asking).toHaveCount(0)
  await mias.context().close()

  // an answer that does not get through is said beside the request, and one presses again
  await openBudgets(page, org)
  const answers = (url: URL) => url.pathname.startsWith(`/api/v1/orgs/${org.id}/budgets/requests/`)
  await page.route(answers, r => r.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now.', requestId: 'r-2' } } }))
  const yes = request(page).locator('[data-ask-answer="yes"]')
  await yes.click()
  await expect(request(page).getByRole('alert')).toBeVisible({ timeout: 20_000 })
  await expect(yes).toBeEnabled()
  await page.unroute(answers)
  await yes.click()
  await expect(request(page)).toHaveCount(0)
})

test('@speed names of every kind are shown as they were typed, and a page of 1,000 groups and 1,000 requests opens in under a second', async ({ page, org }) => {
  test.setTimeout(200_000)
  await budgetsOn(org)
  const client = platformClient(page.request)
  const names = ['Zoë Größenwahn 🚀', 'צוות אנדרואיד', '<b>Bold</b> & Partner', 'A'.repeat(100)]
  for (const name of names) await giveGroup(page, org, await makeGroup(client, org, name, []), { amountUsd: 12 })
  await openBudgets(page, org)
  for (const name of names) await expect(row(page, name.slice(0, 60)), name).toBeVisible()
  await expect(groups(page).locator('b')).toHaveCount(0)
  await fits(page)
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 780 })
    await fits(page)
  }
  await shot(page, 'names-360')
  await page.setViewportSize({ width: 1280, height: 800 })

  await seedPeople(org, 1_000, undefined, 'viewer', 100)
  await openBudgets(page, org)
  await expect(groups(page)).toHaveAttribute('data-group-budgets', '1004')
  await expect(requests(page)).toHaveAttribute('data-budget-requests', '1000')
  const shown = await page.locator('tr[data-group-budget]').count()
  await groups(page).locator('[data-group-budgets-more]').click()
  await expect.poll(() => page.locator('tr[data-group-budget]').count()).toBeGreaterThan(shown)
  await groups(page).getByRole('searchbox', { name: b('groups.search') }).fill('group 0777')
  await expect(page.locator('tr[data-group-budget]')).toHaveCount(1)
  await requests(page).getByRole('searchbox', { name: b('asks.search') }).fill('release of 0555')
  await expect(request(page)).toHaveCount(1)
  await requests(page).getByRole('searchbox', { name: b('asks.search') }).fill('nobody at all')
  await expect(requests(page)).toContainText(b('asks.nothingFound'))
  // the choice of a group: the first ones, the others by their names
  await groups(page).locator('[data-group-budget-add]').click()
  await expect(dialog(page, 'group-budget')).toContainText(en('web.budgets.groups.form.more_other', { count: 20 }))
  await dialog(page, 'group-budget').getByRole('searchbox').fill('0999')
  await expect(dialog(page, 'group-budget').locator('[data-group-option]')).toHaveCount(1)
  await dialog(page, 'group-budget').getByRole('button', { name: en('cloud.common.cancel'), exact: true }).click()
  await expect(dialog(page, 'group-budget')).toHaveCount(0)

  const { value: times } = await alone(async () => {
    const taken: number[] = []
    for (let i = 0; i < 20; i++) {
      await page.locator(`a[href="/o/${org.slug}/settings/general"]`).first().click()
      await expect(groups(page)).toHaveCount(0)
      taken.push(await pressToShown(page, `a[href="${usagePage(org)}"]`, 'tr[data-group-budget], [data-budget-request]', shown + 10))
    }
    return taken
  })
  const p95 = percentile(times, 0.95)
  console.log(`[group-budgets] 1,004 groups and 1,000 requests, from the press in the menu to the rows: p50 ${percentile(times, 0.5)} ms, p95 ${p95} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
})

test('with the keyboard only, at a browser zoom of 200 %: give a group a budget, ask, answer; the focus is seen and never lost', async ({ page, org, addMember, signInAs, browser }) => {
  test.setTimeout(150_000)
  const mia = await addMember(org, 'member@acme.test', 'editor')
  await budgetsOn(org)
  await makeGroup(platformClient(page.request), org, 'Mobile', [mia])
  /** Tab until `wanted` has the focus. */
  const tabTo = async (on: Page, wanted: Locator) => {
    for (let i = 0; i < 90; i++) {
      if (await wanted.evaluate(el => el === document.activeElement).catch(() => false)) break
      await tabRound(on)
    }
    await expect(wanted).toBeFocused()
    await expect(on.locator(':focus')).toBeInViewport()
  }
  await page.setViewportSize({ width: 640, height: 400 })
  await openBudgets(page, org)
  await fits(page)
  await tabTo(page, groups(page).locator('[data-group-budget-add]'))
  await page.keyboard.press('Enter')
  const form = dialog(page, 'group-budget')
  await tabTo(page, form.locator('[data-group-option="Mobile"]'))
  await page.keyboard.press('Space')
  await tabTo(page, form.locator('[data-group-share-choice="shared"]'))
  await tabTo(page, form.locator('[data-group-amount]'))
  await page.keyboard.type('9')
  await page.keyboard.press('Enter')
  await expect(form).toHaveCount(0)
  await expect(row(page, 'Mobile')).toContainText(b('groups.shared.month', { amount: 9 }))
  await expect(groups(page).locator('[data-group-budget-add]')).toBeFocused()

  await seedSpend(org, [{ userId: mia, usd: 9 }])
  const mias = await (await browser.newContext()).newPage()
  await signInAs(mias, 'member@acme.test')
  await mias.setViewportSize({ width: 640, height: 400 })
  await openOwn(mias, org)
  await tabTo(mias, mias.locator('[data-ask-for-more]').first())
  await mias.keyboard.press('Enter')
  await tabTo(mias, dialog(mias, 'ask-for-more').locator('[data-ask-reason]'))
  await mias.keyboard.type('The last build.')
  await tabTo(mias, dialog(mias, 'ask-for-more').locator('[data-ask-send]'))
  await mias.keyboard.press('Enter')
  await expect(dialog(mias, 'ask-for-more')).toHaveCount(0)
  // the button that had the focus is gone: the focus is on something of the page
  await expect(mias.locator('body')).not.toBeFocused()
  await mias.context().close()

  await openBudgets(page, org)
  await tabTo(page, request(page).locator('[data-ask-answer="yes"]'))
  await tabTo(page, request(page).locator('[data-ask-other]'))
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-ask-other-amount]')).toBeFocused()
  await page.keyboard.type('4')
  await page.keyboard.press('Enter')
  await expect(request(page)).toHaveCount(0)
  await expect(row(page, 'Mobile')).toContainText(b('groups.raised', { amount: 4 }))
  await expect(page.locator('body')).not.toBeFocused()
})

test('the report shows the sum of the month that is chosen, also when the month chosen before answers last', async ({ page, org, addMember }) => {
  await budgetsOn(org)
  const mia = await addMember(org, 'member@acme.test', 'editor')
  await seedSpend(org, [{ userId: mia, usd: 41.5 }])
  await open(page, usagePage(org), report(page).locator('[data-report-total]'))
  const total = () => report(page).locator('[data-report-total]').getAttribute('data-report-total').then(Number)
  expect(await total()).toBeCloseTo(41.5, 6)

  let letGo = () => {}
  const held = new Promise<void>((done) => { letGo = done })
  await page.route(/\/budgets\/report\?.*month=/, async (route) => {
    await held
    await route.continue()
  })
  const month = report(page).locator('[data-report-month]')
  const asked = page.waitForRequest(/\/budgets\/report\?.*month=/)
  await month.selectOption({ index: 1 })
  await asked
  await month.selectOption({ index: 0 })
  await expect(report(page).locator('[data-report-line]')).toHaveCount(1)
  const came = page.waitForResponse(/\/budgets\/report\?.*month=/)
  letGo()
  await came
  await steady(total, 300)
  expect(await total()).toBeCloseTo(41.5, 6)
})

test('a personal space has no groups and nobody to ask, and a report in its own words', async ({ signInAs, browser, org }) => {
  void org // the stack has an organisation beside it
  const context = await browser.newContext()
  const mine = await context.newPage()
  await signInAs(mine, 'member@acme.test')
  const client = platformClient(mine.request)
  const { org: personal } = await client.call('me.personalSpace.create', {})
  const space = { id: personal.id, slug: personal.slug } as TestOrg
  await budgetsOn(space)
  await open(mine, usagePage(space), report(mine))
  await expect(groups(mine)).toHaveCount(0)
  await expect(requests(mine)).toHaveCount(0)
  await expect(mine.locator('[data-budget-rule]')).toHaveCount(0)
  await expect(report(mine).locator('[data-report-by] option')).toHaveText([b('report.by.repository'), b('report.by.model'), b('report.by.work')])
  expect(await mine.locator('[data-budgets]').innerText()).not.toMatch(/organisation|group/i)
  await expectNoSeriousViolations(mine)
  await shot(mine, 'personal-space')
  await context.close()
})

test('the switch off: no page and no route of it, and nothing asks for one', async ({ page, org, addMember }) => {
  const mia = await addMember(org, 'member@acme.test', 'editor')
  const asked: string[] = []
  page.on('request', (one) => { if (/^\/api\/.*\/budgets(\/|$)/.test(new URL(one.url()).pathname)) asked.push(one.url()) })
  const client = platformClient(page.request)
  // a group is there for another part, which is on
  await rolesOn(org)
  const group = await makeGroup(client, org, 'Mobile', [mia])
  await page.goto(usagePage(org))
  await expect(page.locator('[data-usage-meters]')).toBeVisible()
  await expect(groups(page)).toHaveCount(0)
  await expect(requests(page)).toHaveCount(0)
  await expect(report(page)).toHaveCount(0)
  expect(asked).toEqual([])
  for (const route of Object.keys(READS) as Array<keyof typeof READS>) expect(await statusOf(page.request, org, route), route).toBe(403)
  await expect(giveGroup(page, org, group)).rejects.toMatchObject({ status: 403 })
})
