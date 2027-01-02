/**
 * Budgets in money (CTL-1, docs/cloud/budgets.md) in the browser, without a workspace; what happens in one is `budgets-in-a-workspace.e2e.ts`. What people
 * spent is made up by `support/budgets.ts`; everything else is the real platform.
 *
 * - the normal way: the page while nothing is there, a budget for each person, one for a person, for a kind of work and for the organisation, what is used
 *   of them, a change, a removal; light and dark, 1280, 390 and 360 pixels wide, axe;
 * - who sees what: the owner and an admin, an editor and a viewer their own use only, another organisation nothing;
 * - two people at one budget: the second is told and keeps what was typed; one that is there already; two presses make one;
 * - an answer that fails, and a line that is cut while saving;
 * - a name that is long, written from right to left or looks like HTML; a personal space;
 * - 1,000 people with an exception: shown in under a second, and searched; the names of every kind are in answers that are made here;
 * - with the keyboard only, at a zoom of 200 %;
 * - the price that an organisation agreed on, at a connection;
 * - the switch off: the page of the usage is as before, and nothing asks for budgets.
 */
import type { Locator, Page } from '@playwright/test'
import { BUDGET_PEOPLE_PAGE, type Budget, type BudgetList } from '@nexgile/platform-client'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { budgetsOn, seedPeople, seedSpend } from './support/budgets.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { localStack } from './support/notifications.ts'
import { leaveToTheTest } from './support/parts.ts'
import { signedInRequestContext } from './support/people.ts'
import { budgetCounts, percentile, pressToShown } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switch and make up what people spent')

const usagePage = (org: TestOrg) => `/o/${org.slug}/settings/usage`
const b = (key: string, values?: Record<string, string | number>) => en(`web.budgets.${key}`, values)
const card = (page: Page) => page.locator('[data-budgets]')
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="budget"]')
const removal = (page: Page) => page.locator('dialog[data-settings-dialog="budget-remove"]')
const month = (page: Page) => page.locator('[data-budget-month]')
const row = (page: Page, name: string) => page.locator('tr[data-budget]', { has: page.getByRole('rowheader', { name }) })
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

async function openBudgets(page: Page, org: TestOrg): Promise<void> {
  await expect(async () => {
    await page.goto(usagePage(org))
    await expect(card(page)).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
}

/** The whole answer of the page, by the same person who is signed in on it. */
const listed = (page: Page, org: TestOrg) => platformClient(page.request).call('budgets.list', { params: { orgId: org.id } })

async function fits(page: Page): Promise<void> {
  expect(await sideways(page)).toEqual([])
}

async function add(page: Page, budget: { scope: 'each_person' | 'person' | 'organization'; person?: string; work?: string; amount: string; period: 'day' | 'week' | 'month' }): Promise<void> {
  await page.locator('[data-budget-add]').click()
  await dialog(page).locator('[data-budget-scope-field]').selectOption(budget.scope)
  if (budget.person) {
    await dialog(page).locator('[data-person-input], [role="combobox"]').fill(budget.person)
    await dialog(page).locator('[data-person-option], [role="option"]').first().click()
  }
  if (budget.work) await dialog(page).locator('[data-budget-work-field]').selectOption(budget.work)
  await dialog(page).locator('[data-budget-amount-field]').fill(budget.amount)
  await dialog(page).locator('[data-budget-period-field]').selectOption(budget.period)
  await dialog(page).locator('[data-budget-save]').click()
  await expect(dialog(page)).toHaveCount(0)
}

test('the owner sets budgets, sees what is used of them, changes one and removes one', async ({ page, org, addMember }) => {
  test.setTimeout(150_000)
  const [mia, eddie] = [await addMember(org, 'member@acme.test', 'editor'), await addMember(org, 'editor@acme.test', 'editor')]
  await budgetsOn(org)
  await openBudgets(page, org)

  // nothing yet: the month without a budget, and what to do first
  await expect(month(page)).toContainText(b('month.noBudget'))
  await expect(page.locator('[data-budgets-empty]')).toHaveText(b('table.empty'))
  await expect(page.locator('[data-budgets-preview]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'budgets-empty')

  await add(page, { scope: 'each_person', amount: '25', period: 'day' })
  await expect(row(page, b('eachPerson'))).toContainText(b('amount.day', { amount: 25 }))
  await expect(page.locator('[data-budgets-preview]')).toContainText('25')
  await add(page, { scope: 'person', person: 'Mia', amount: '60', period: 'day' })
  await expect(row(page, 'Mia Member')).toContainText(b('exception'))
  await add(page, { scope: 'organization', work: 'automation', amount: '300', period: 'month' })
  await page.locator('[data-budget-month-add]').click()
  await expect(dialog(page).locator('[data-budget-scope-field]')).toHaveValue('organization')
  await expect(dialog(page).locator('[data-budget-period-field]')).toHaveValue('month')
  // what is wrong is said at the field, and nothing is sent
  await dialog(page).locator('[data-budget-save]').click()
  await expect(dialog(page)).toContainText(b('form.amountMissing'))
  await expect(dialog(page).locator('[data-budget-amount-field]')).toBeFocused()
  await dialog(page).locator('[data-budget-amount-field]').fill('1,4,0')
  await expect(dialog(page)).toContainText(b('form.amountWrong'))
  await dialog(page).locator('[data-budget-amount-field]').fill('2000')
  await expectNoSeriousViolations(page)
  await shot(page, 'budget-dialog')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(month(page)).toContainText(b('month.of', { amount: '2,000' }))

  await seedSpend(org, [
    { userId: eddie, usd: 19.4 },
    { userId: eddie, usd: 1.1, work: 'thread' },
    { userId: mia, usd: 22.1, work: 'thread' },
    { userId: null, usd: 266, work: 'automation' },
    { userId: null, usd: 1103.4, work: 'review' },
    { userId: null, usd: 0, model: 'nobody-knows-its-price', priced: false },
  ])
  await page.reload()
  await expect(page.locator('[data-budget-used]')).toHaveText('1,412')
  await expect(month(page).locator('[data-budget-work]')).toHaveCount(4)
  await expect(month(page).locator('[data-budget-work="automation"]')).toContainText('266')
  await expect(row(page, b('eachPerson'))).toContainText(b('most', { amount: '20.50' }))
  await expect(row(page, b('eachPerson'))).toContainText(b('peopleNear', { warned: 1, ended: 0 }))
  await expect(row(page, 'Mia Member')).toContainText('22.10')
  await expect(row(page, b('work.automation'))).toHaveAttribute('data-budget-state', 'warned')
  await expect(row(page, b('work.automation'))).toContainText(b('state.warned'))
  await expect(page.locator(`[data-budget-near="${eddie}"]`)).toContainText('Eddie Editor')
  await expect(page.locator('[data-budgets-no-price]')).toContainText('nobody-knows-its-price')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `budgets-${colorScheme}`)
  }
  for (const width of [1440, 390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(card(page)).toBeVisible()
    await fits(page)
    // both buttons of a row are seen without moving the table
    await expect(page.locator('[data-budget-remove]').first()).toBeInViewport({ ratio: 0.99 })
    if (width === 390) await expectNoSeriousViolations(page)
    await shot(page, `budgets-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // a change: less than what is used ends it at once, and the dialog says so before
  await row(page, 'Mia Member').getByRole('button', { name: b('changeOf', { budget: 'Mia Member' }) }).click()
  await expect(dialog(page).locator('[data-budget-scope-field]')).toHaveCount(0)
  // what can be a thousand or one and a half is asked again, and 22,10 is 22.10
  await dialog(page).locator('[data-budget-amount-field]').fill('1.500')
  await dialog(page).locator('[data-budget-save]').click()
  await expect(dialog(page)).toContainText('“1.500” can be read in two ways. Write 1500 or 1.5.')
  await dialog(page).locator('[data-budget-amount-field]').fill('22,10')
  await expect(dialog(page).locator('[data-budget-used-already]')).toHaveText(b('form.usedAlready', { used: '22.10', amount: '22.10' }))
  await dialog(page).locator('[data-budget-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, 'Mia Member')).toHaveAttribute('data-budget-state', 'ended')
  await expect(page.locator('[data-budgets-near] li')).toHaveCount(2)

  await row(page, 'Mia Member').getByRole('button', { name: b('removeOf', { budget: 'Mia Member' }) }).click()
  await expect(removal(page)).toContainText(b('remove.exception'))
  await expectNoSeriousViolations(page)
  await removal(page).getByRole('button', { name: b('remove.confirm') }).click()
  await expect(removal(page)).toHaveCount(0)
  await expect(row(page, 'Mia Member')).toHaveCount(0)
  // from now on Mia has what each person has
  await expect(row(page, b('eachPerson'))).toContainText(b('peopleNear', { warned: 2, ended: 0 }))

  // each change is in the audit log
  const audit = await platformClient(page.request).call('audit.list', { params: { orgId: org.id }, query: { action: ['budgets.created', 'budgets.updated', 'budgets.deleted'] } } as never) as { items: Array<{ action: string }> }
  expect(audit.items.map(i => i.action).sort()).toEqual(['budgets.created', 'budgets.created', 'budgets.created', 'budgets.created', 'budgets.deleted', 'budgets.updated'])
})

test('an admin sets budgets too; an editor and a viewer see only their own use; another organisation sees nothing', async ({ page, org, addMember, signInAs, browser, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/status of (403|404)/)
  await addMember(org, 'admin@acme.test', 'admin')
  const eddie = await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  await budgetsOn(org)
  const client = platformClient(page.request)
  await client.call('budgets.create', { params: { orgId: org.id }, body: { scope: 'each_person', work: 'all', period: 'month', amountUsd: 25, warnPercent: 80 } })
  await client.call('budgets.create', { params: { orgId: org.id }, body: { scope: 'organization', work: 'all', period: 'month', amountUsd: 777, warnPercent: 80 } })
  await seedSpend(org, [{ userId: eddie, usd: 20.5 }, { userId: eddie, usd: 2, work: 'transcription' }])

  const admin = await (await browser.newContext()).newPage()
  await signInAs(admin, 'admin@acme.test')
  await openBudgets(admin, org)
  await expect(admin.locator('[data-budget-add]')).toBeVisible()
  await expect(row(admin, b('eachPerson'))).toBeVisible()
  await admin.context().close()

  for (const [email, used] of [['editor@acme.test', '22.50'], ['viewer@acme.test', '0']] as const) {
    const context = await browser.newContext()
    const theirs = await context.newPage()
    await signInAs(theirs, email)
    await theirs.goto(usagePage(org))
    await expect(theirs.getByRole('heading', { level: 1, name: en('web.settings.usage.title') })).toBeVisible()
    await expect(card(theirs)).toHaveCount(0)
    await theirs.getByRole('link', { name: b('ownUse') }).click()
    await expect(theirs).toHaveURL(new RegExp(`/account/usage\\?space=${org.slug}$`))
    const own = theirs.locator(`[data-account-usage-of="${org.slug}"]`)
    await expect(own.locator('[data-own-budget="all"] [data-own-used]')).toHaveText(used)
    // of the organisation's amount they learn nothing
    await expect(own).not.toContainText('777')
    if (email === 'editor@acme.test') {
      await expect(own.locator('[data-own-budget="all"]')).toHaveAttribute('data-own-state', 'warned')
      await expect(own.locator('[data-use-by="work"] [data-use-line="transcription"]')).toContainText('2')
      for (const colorScheme of ['dark', 'light'] as const) {
        await theirs.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(theirs)
      }
      await theirs.setViewportSize({ width: 360, height: 780 })
      await fits(theirs)
      await shot(theirs, 'own-use-360')
      await theirs.setViewportSize({ width: 1280, height: 800 })
      await shot(theirs, 'own-use')
    }
    // the routes say the same as the page
    const api = platformClient(theirs.request)
    await expect(api.call('budgets.list', { params: { orgId: org.id } })).rejects.toMatchObject({ status: 403 })
    await expect(api.call('budgets.create', { params: { orgId: org.id }, body: { scope: 'person', userId: eddie, work: 'all', period: 'month', amountUsd: null, warnPercent: 80 } })).rejects.toMatchObject({ status: 403 })
    await context.close()
  }

  const grace = await signedInRequestContext('owner@globex.test')
  for (const route of ['budgets.list', 'budgets.people', 'budgets.mine'] as const)
    await expect(platformClient(grace.request).call(route, { params: { orgId: org.id } } as never), route).rejects.toMatchObject({ status: 404 })
  await grace.request.dispose()
})

test('two people at one budget: the second is told, and what was typed stays; one that is there already is offered; two presses make one', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'admin@acme.test', 'admin')
  await budgetsOn(org)
  await openBudgets(page, org)
  // two presses at once
  await page.locator('[data-budget-add]').click()
  await dialog(page).locator('[data-budget-amount-field]').fill('10')
  await dialog(page).locator('[data-budget-save]').evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('tr[data-budget]')).toHaveCount(1)
  const [made] = (await listed(page, org)).budgets

  // the same again: said before anything is sent
  await page.locator('[data-budget-add]').click()
  await dialog(page).locator('[data-budget-amount-field]').fill('12')
  await expect(dialog(page).locator('[data-budget-exists]')).toContainText(b('form.exists'))
  await expect(dialog(page).locator('[data-budget-save]')).toBeDisabled()
  await dialog(page).getByRole('button', { name: b('form.changeInstead') }).click()
  await expect(dialog(page).getByRole('heading')).toHaveText(b('form.changeTitle'))
  await expect(dialog(page).locator('[data-budget-amount-field]')).toHaveValue('10')

  // Adam saves first
  const adam = await signedInRequestContext('admin@acme.test')
  await platformClient(adam.request).call('budgets.update', { params: { orgId: org.id, budgetId: made!.id }, body: { expectedVersion: made!.version, amountUsd: 40, warnPercent: 60 } })
  await dialog(page).locator('[data-budget-amount-field]').fill('15')
  await dialog(page).locator('[data-budget-save]').click()
  await expect(dialog(page).locator('[data-budget-conflict]')).toContainText(b('form.changedElsewhere'))
  await expectNoSeriousViolations(page)
  expect((await listed(page, org)).budgets[0]!.amountUsd).toBe(40)
  await dialog(page).getByRole('button', { name: b('form.reload') }).click()
  await expect(dialog(page).locator('[data-budget-conflict]')).toHaveCount(0)
  await expect(dialog(page).locator('[data-budget-amount-field]')).toHaveValue('15')
  await expect(dialog(page).locator('[data-budget-warn-field]')).toHaveValue('60')
  await dialog(page).locator('[data-budget-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await listed(page, org)).budgets[0]).toMatchObject({ amountUsd: 15, warnPercent: 60 })

  // Adam removes it while it is open here
  await row(page, b('eachPerson')).getByRole('button', { name: b('changeOf', { budget: b('eachPerson') }) }).click()
  await platformClient(adam.request).call('budgets.delete', { params: { orgId: org.id, budgetId: made!.id }, query: { expectedVersion: 3 } })
  await adam.request.dispose()
  consoleGuard.allow(/status of 404/)
  await dialog(page).locator('[data-budget-amount-field]').fill('16')
  await dialog(page).locator('[data-budget-save]').click()
  await expect(dialog(page)).toContainText(b('form.gone'))
})

test('an answer that fails says so and can be asked again; a line that is cut while saving loses nothing', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 503/)
  consoleGuard.allow(/ERR_FAILED|NetworkError|access control checks|Load failed/i)
  await budgetsOn(org)
  await openBudgets(page, org)
  const isList = (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/budgets`
  await page.route(isList, route => (route.request().method() === 'GET' ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now.', requestId: 'r-1' } } }) : route.fallback()))
  await page.reload()
  const failed = page.locator('[data-load-failed="budgets"]')
  await expect(failed).toBeVisible({ timeout: 20_000 })
  await expectNoSeriousViolations(page)
  await shot(page, 'budgets-failed')
  // the rest of the page goes on
  await expect(page.locator('[data-usage-meters]')).toBeVisible()
  await page.unroute(isList)
  await failed.getByRole('button').click()
  await expect(card(page)).toBeVisible()

  await page.locator('[data-budget-add]').click()
  await dialog(page).locator('[data-budget-amount-field]').fill('33')
  await page.route(isList, route => (route.request().method() === 'POST' ? route.abort() : route.fallback()))
  await dialog(page).locator('[data-budget-save]').click()
  await expect(dialog(page).getByRole('alert')).toBeVisible({ timeout: 20_000 })
  await expect(dialog(page).locator('[data-budget-amount-field]')).toHaveValue('33')
  await page.unroute(isList)
  await dialog(page).locator('[data-budget-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, b('eachPerson'))).toContainText('33')

  // the other half of such a line: the change is made, and nobody hears of it. Saved once more, it is not somebody else's
  const lost: (string | undefined)[] = []
  const isOne = (url: URL) => url.pathname.startsWith(`/api/v1/orgs/${org.id}/budgets/`)
  await page.route(isOne, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    lost.push((await route.request().allHeaders())['idempotency-key'])
    expect((await route.fetch()).status()).toBe(200)
    await route.abort()
  })
  await row(page, b('eachPerson')).locator('[data-budget-change]').click()
  await dialog(page).locator('[data-budget-amount-field]').fill('34')
  await dialog(page).locator('[data-budget-save]').click()
  await expect(dialog(page).getByRole('alert')).toBeVisible({ timeout: 20_000 })
  await expect(dialog(page).locator('[data-budget-amount-field]')).toHaveValue('34')
  await page.unroute(isOne)
  const again = page.waitForResponse((one) => one.request().method() === 'PATCH' && isOne(new URL(one.url())))
  await dialog(page).locator('[data-budget-save]').click()
  expect((await again).headers()['idempotent-replayed']).toBe('true')
  expect(lost).toEqual([await (await again).request().headerValue('idempotency-key')])
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, b('eachPerson'))).toContainText('34')
})

/** What the platform would answer for `count` people with an exception. */
function many(org: TestOrg, count: number): { list: BudgetList; people(q: string, cursor: string | null): { items: Budget[]; nextCursor: string | null } } {
  const at = new Date().toISOString()
  const soon = new Date(Date.now() + 86_400_000).toISOString()
  const id = (n: number) => `0190c000-0000-7000-8000-${String(n).padStart(12, '0')}`
  const names = ['Zoë Größenwahn 🚀', 'ראובן כהן', '<b>Bold</b> & Partner', 'A'.repeat(200)]
  const all: Budget[] = Array.from({ length: count }, (_, n) => ({ id: id(n), scope: 'person', user: { id: id(10_000 + n), name: names[n] ?? `Person ${n}` }, work: 'all', period: 'day', amountUsd: 10 + (n % 50), warnPercent: 80, usedUsd: n % 9, forecastUsd: null, state: 'ok', people: null, startedAt: at, resetsAt: soon, version: 1, updatedAt: at }))
  return {
    list: { budgets: [], exceptions: count, month: { usedUsd: 4_000, forecastUsd: 5_000, startedAt: at, resetsAt: soon, byWork: [{ work: 'chat', usedUsd: 4_000 }] }, near: all.slice(0, 20).map(p => ({ user: p.user!, budgetId: p.id, work: 'all', period: 'day', amountUsd: 10, usedUsd: 9, state: 'warned', resetsAt: soon })), withoutPrice: [], unreportedUsd: 0, timeZone: 'Europe/Berlin' },
    people(q, cursor) {
      const found = all.filter(p => p.user!.name.toLowerCase().includes(q.toLowerCase()))
      const from = Number(cursor ?? 0)
      return { items: found.slice(from, from + BUDGET_PEOPLE_PAGE), nextCursor: from + BUDGET_PEOPLE_PAGE < found.length ? String(from + BUDGET_PEOPLE_PAGE) : null }
    },
  }
}

test('@speed 1,000 people with an exception are shown in under a second and searched; names of every kind are shown as they are', async ({ page, org }) => {
  test.setTimeout(150_000)
  await budgetsOn(org)
  const made = many(org, 1_000)
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/budgets`, route => route.fulfill({ json: made.list }))
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/budgets/people`, (route) => {
    const query = new URL(route.request().url()).searchParams
    return route.fulfill({ json: made.people(query.get('q') ?? '', query.get('cursor')) })
  })
  await openBudgets(page, org)
  await expect(page.locator('tr[data-budget]')).toHaveCount(BUDGET_PEOPLE_PAGE)
  await expect(card(page)).toContainText(b('table.shown', { shown: BUDGET_PEOPLE_PAGE, total: '1,000' }))
  await expect(row(page, '<b>Bold</b> & Partner')).toBeVisible()
  await expect(row(page, 'A'.repeat(60)).getByTitle('A'.repeat(200), { exact: true })).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width: 360, height: 780 })
  await fits(page)
  await shot(page, 'budgets-names-360')
  await page.setViewportSize({ width: 1280, height: 800 })

  await page.locator('[data-budgets-more]').click()
  await expect(page.locator('tr[data-budget]')).toHaveCount(2 * BUDGET_PEOPLE_PAGE)
  const search = page.getByLabel(b('table.search'))
  await search.fill('person 777')
  await expect(page.locator('tr[data-budget]')).toHaveCount(1)
  await search.fill('nobody at all')
  await expect(card(page)).toContainText(b('table.nobody'))

  // the same with 1,000 people of the platform: answers made here would keep the browser from using what it has loaded before
  await page.unrouteAll()
  await seedPeople(org, 1_000, 10)
  await openBudgets(page, org)
  await expect(card(page)).toContainText(b('table.shown', { shown: BUDGET_PEOPLE_PAGE, total: '1,000' }))
  const { value: times } = await alone(async () => {
    const taken: number[] = []
    for (let i = 0; i < 20; i++) {
      await page.locator(`a[href="/o/${org.slug}/settings/general"]`).first().click()
      await expect(card(page)).toHaveCount(0)
      taken.push(await pressToShown(page, `a[href="${usagePage(org)}"]`, 'tr[data-budget]', BUDGET_PEOPLE_PAGE))
    }
    return taken
  })
  const p95 = percentile(times, 0.95)
  console.log(`[budgets] 1,000 people, from the press in the menu to the rows: p50 ${percentile(times, 0.5)} ms, p95 ${p95} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
})

test('a personal space has its own words, and only a budget for itself', async ({ page, signInAs, browser, org }) => {
  void org // the page's person is signed in and has one more space
  const context = await browser.newContext()
  const own = await context.newPage()
  await signInAs(own, 'member@acme.test')
  const client = platformClient(own.request)
  const { org: personal } = await client.call('me.personalSpace.create', {})
  const space = { id: personal.id, slug: personal.slug } as TestOrg
  await budgetsOn(space)
  await openBudgets(own, space)
  await expect(own.getByRole('heading', { name: b('month.title_personalSpace') })).toBeVisible()
  await own.locator('[data-budget-add]').click()
  await expect(dialog(own).locator('[data-budget-scope-field]')).toHaveCount(0)
  await dialog(own).locator('[data-budget-work-field]').selectOption('automation')
  await dialog(own).locator('[data-budget-amount-field]').fill('7')
  await dialog(own).locator('[data-budget-save]').click()
  await expect(dialog(own)).toHaveCount(0)
  await expect(own.locator('tr[data-budget]')).toHaveCount(1)
  expect(await card(own).innerText()).not.toMatch(/organisation/i)
  await shot(own, 'budgets-personal-space')
  const [made] = (await client.call('budgets.list', { params: { orgId: space.id } })).budgets
  await client.call('budgets.delete', { params: { orgId: space.id, budgetId: made!.id }, query: { expectedVersion: made!.version } })
  await context.close()
})

test('with the keyboard only, at a browser zoom of 200 %: add, change, leave with Escape and remove; the focus is seen and never lost', async ({ page, org, addMember }) => {
  await addMember(org, 'member@acme.test', 'editor')
  await budgetsOn(org)
  // 1280 by 800 at 200 %
  await page.setViewportSize({ width: 640, height: 400 })
  await openBudgets(page, org)
  await fits(page)
  const focused = page.locator(':focus')
  /** Tab until `wanted` has the focus. */
  const tabTo = async (wanted: Locator) => {
    for (let i = 0; i < 80; i++) {
      if (await wanted.evaluate(el => el === document.activeElement).catch(() => false)) return
      await page.keyboard.press('Tab')
    }
    await expect(wanted).toBeFocused()
  }
  await tabTo(page.locator('[data-budget-add]'))
  await expect(focused).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await fits(page)
  await tabTo(dialog(page).locator('[data-budget-scope-field]'))
  await page.keyboard.press('ArrowDown')
  await tabTo(dialog(page).locator('[data-budget-amount-field]'))
  await expect(focused).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-budget-add]')).toBeFocused()

  await page.keyboard.press('Enter')
  await tabTo(dialog(page).locator('[data-budget-amount-field]'))
  await page.keyboard.type('12.50')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, b('eachPerson'))).toContainText('12.50')
  await expect(page.locator('[data-budget-add]')).toBeFocused()

  await tabTo(page.locator('[data-budget-change]').first())
  await expect(focused).toBeInViewport()
  await page.keyboard.press('Enter')
  await tabTo(dialog(page).locator('[data-budget-amount-field]'))
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('30')
  await page.keyboard.press('Enter')
  await expect(row(page, b('eachPerson'))).toContainText('30')
  await expect(page.locator('[data-budget-change]').first()).toBeFocused()

  await page.keyboard.press('Tab')
  await expect(page.locator('[data-budget-remove]').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(removal(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-budget-remove]').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await tabTo(removal(page).getByRole('button', { name: b('remove.confirm'), exact: true }))
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-budgets-empty]')).toBeVisible()
  // what had the focus is gone: it is on something of the page, not lost
  await expect(page.locator('body')).not.toBeFocused()
})

test('the price that an organisation agreed on with a provider is entered at the connection, and is there after a reload', async ({ page, org }) => {
  await budgetsOn(org)
  const client = platformClient(page.request)
  const { connection } = await client.call('ai.connections.create', { params: { orgId: org.id }, body: { slug: 'contract', name: 'Our contract', presetId: 'openai', providerType: 'pi', apiKey: `made-up-${org.slug}`, workspaceScope: 'all' } })
  const edit = page.locator('dialog[data-settings-dialog="edit-ai-connection"]')
  const open = async () => {
    await page.goto(`/o/${org.slug}/settings/ai`)
    await page.locator('[data-settings-table="ai-connections"] [data-ai-control="edit"]').first().click()
    await expect(edit).toBeVisible()
    const more = edit.locator('[data-ai-more]')
    if (await more.count() > 0 && await edit.locator('[data-ai-contract-prices]').count() === 0) await more.click()
    await expect(edit.locator('[data-ai-contract-prices]')).toBeVisible()
  }
  await open()
  await edit.locator('[data-ai-contract-model]').fill('gpt-5.2')
  await page.keyboard.press('Enter')
  const price = (field: string) => edit.locator(`[data-ai-model-fold="gpt-5.2"] [data-ai-model-field="${field}"]`)
  await price('inputPrice').fill('1,5,0')
  await price('outputPrice').fill('8')
  await edit.locator('[data-ai-connection-save]').click()
  await expect(price('inputPrice')).toHaveAttribute('aria-invalid', 'true')
  await price('inputPrice').fill('0.9')
  await expectNoSeriousViolations(page)
  await shot(page, 'contract-prices')
  await edit.locator('[data-ai-connection-save]').click()
  await expect(edit).toHaveCount(0)
  await open()
  await expect(price('inputPrice')).toHaveValue('0.9')
  await expect(price('outputPrice')).toHaveValue('8')
  const { items } = await client.call('ai.connections.list', { params: { orgId: org.id } } as never) as { items: Array<{ id: string; modelDetails: unknown }> }
  expect(items.find(c => c.id === connection.id)?.modelDetails).toEqual({ 'gpt-5.2': { inputPrice: 0.9, outputPrice: 8 } })
})

test('the switch off: the page of the usage is as before, and nothing asks for budgets', async ({ page, org, signInNew }) => {
  const asked: string[] = []
  page.on('request', (request) => { if (/^\/api\/.*\/budgets(\/|$)/.test(new URL(request.url()).pathname)) asked.push(request.url()) })
  await page.goto(usagePage(org))
  await expect(page.locator('[data-usage-meters]')).toBeVisible()
  await expect(page.locator('[data-usage-chart]')).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByRole('link', { name: b('ownUse') })).toHaveCount(0)
  await expect(page.getByText(b('title'), { exact: true })).toHaveCount(0)
  await shot(page, 'usage-switched-off')
  await expect(platformClient(page.request).call('budgets.list', { params: { orgId: org.id } })).rejects.toMatchObject({ status: 403 })
  // Account is of all spaces of a person: somebody who has one alone, without the switch
  await signInNew(page, `budgets-off-${Date.now().toString(36)}@example.test`)
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  const asBefore = await leaveToTheTest(page.request, personal, test.info().file)
  await page.goto('/account')
  await expect(page.getByRole('tab', { name: en('web.account.tabs.notifications') })).toBeVisible()
  await expect(page.getByRole('tab', { name: en('web.account.tabs.usage') })).toHaveCount(0)
  expect(asked).toEqual([])
  await asBefore()
})
