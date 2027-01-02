/**
 * What everybody used themself and what is left (CTL-12, docs/cloud/budgets.md, "What a person used") in the browser, without a workspace that runs; with one
 * it is `own-use-in-a-workspace.e2e.ts`. What people spent is made up by `support/budgets.ts`; everything else is the real platform.
 *
 * - the normal way: what is used today and what is left, the most expensive chat first, where it went by day, kind of work, model and workspace, earlier
 *   months; the same sum as the administrator reads; light and dark, 1440, 1280, 390 and 360 pixels wide, axe;
 * - the sign where one writes: from the warning on, with the way to the page; switched off, it is there again near the end; nothing left;
 * - who sees what: nobody reads another person's numbers, another organisation gets 404, an organisation that shows nobody what single people do lists nobody;
 * - numbers that cannot be read, that are late, that take five seconds;
 * - names of every kind, a deleted workspace, a model without a price, no budget, a budget of zero, a personal space;
 * - 1,000 chats: shown in under a second, more of them, and searched; 500 people on the page of the budgets;
 * - with the keyboard only, at a zoom of 200 %; Back, reload, two tabs;
 * - the switch off: as before.
 */
import type { Locator, Page } from '@playwright/test'
import { OWN_USE_LIMITS, type Budget } from '@nexgile/platform-client'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { budgetsOn, seedPeople, seedSpend, type MadeUpUse } from './support/budgets.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { deletedForGood, madeUpWorkspaces } from './support/made-up-workspaces.ts'
import { localStack } from './support/notifications.ts'
import { leaveToTheTest } from './support/parts.ts'
import { signedInRequestContext } from './support/people.ts'
import { budgetCounts, percentile, pressToShown } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { asOwner } from './support/workspace.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switch and make up what people spent')

// Account reads the switches of all of a person's organisations, and other tests delete theirs meanwhile
test.beforeEach(({ consoleGuard }) => { consoleGuard.allow(/\/api\/v1\/orgs\/[^/]+\/flags$/) })

const u = (key: string, values?: Record<string, string | number>) => en(`web.account.usage.${key}`, values)
const b = (key: string, values?: Record<string, string | number>) => en(`web.budgets.${key}`, values)
const own = (page: Page, org: TestOrg) => page.locator(`[data-account-usage-of="${org.slug}"]`)
const now = (page: Page) => page.locator('[data-own-places]')
const by = (page: Page, what: 'day' | 'work' | 'model' | 'workspace') => page.locator(`[data-use-by="${what}"]`)
const places = (page: Page) => page.locator('[data-use-places]')
const line = (within: Locator, name: string | RegExp) => within.locator('[data-use-line]').filter({ hasText: name })
const amount = (found: Locator) => found.locator('[data-use-usd]')
const sign = (page: Page) => page.locator('[data-use-sign]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

async function openUse(page: Page, org: TestOrg, more = ''): Promise<void> {
  await expect(async () => {
    await page.goto(`/account/usage?space=${org.slug}${more}`)
    await expect(own(page, org)).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 40_000 })
}

const setBudget = (org: TestOrg, amountUsd: number, rest: Partial<Pick<Budget, 'period' | 'work' | 'warnPercent'>> = {}): Promise<Budget> =>
  asOwner(org, async client => (await client.call('budgets.create', { params: { orgId: org.id }, body: { scope: 'each_person', work: 'all', period: 'day', warnPercent: 80, ...rest, amountUsd } })).budget)

const fits = async (page: Page): Promise<void> => expect(await sideways(page)).toEqual([])

/** Tab until `wanted` has the focus. */
async function tabTo(page: Page, wanted: Locator): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if (await wanted.evaluate(el => el === document.activeElement).catch(() => false)) return
    await page.keyboard.press('Tab')
  }
  await expect(wanted).toBeFocused()
}

test('a person works, opens the page, finds each chat, thread and dictation with its sum, and reads the same as the administrator', async ({ page, org, addMember, signInAs, browser }) => {
  test.setTimeout(150_000)
  const mia = await addMember(org, 'member@acme.test', 'editor')
  const [shop, site] = await madeUpWorkspaces(org, mia, ['Web shop', 'Company site'])
  await budgetsOn(org)
  await setBudget(org, 25)
  await seedSpend(org, [
    { userId: mia, usd: 11.2, work: 'thread', model: 'big-model', chat: { workspaceId: shop!.id, sessionId: 't-1', threadId: 'th-1', title: 'Tests under a minute', seconds: 754 } },
    { userId: mia, usd: 6.4, model: 'big-model', chat: { workspaceId: shop!.id, sessionId: 's-1', title: 'Voucher makes the total 0.00', seconds: 185 } },
    { userId: mia, usd: 0.5, work: 'transcription', model: 'ears' },
    { userId: mia, usd: 1.3, model: 'small-model' },
    // another day, another month, another person
    { userId: mia, usd: 40, model: 'small-model', minutesAgo: 45 * 24 * 60, chat: { workspaceId: site!.id, sessionId: 's-9', title: 'Long ago', seconds: 60 } },
    { userId: null, usd: 77 },
  ])

  const context = await browser.newContext()
  const theirs = await context.newPage()
  await signInAs(theirs, 'member@acme.test')
  await openUse(theirs, org)
  const card = own(theirs, org)
  await expect(card.locator('[data-own-budget="all"] [data-own-used]')).toHaveText('19.40')
  await expect(card.locator('[data-own-budget="all"]')).toContainText(u('of', { amount: 25, left: '5.60' }))
  await expect(card.locator('[data-own-budget="all"]')).toHaveAttribute('data-own-state', 'ok')
  // the target picture: Today, and where it went, the largest first
  await expect(now(theirs).getByRole('heading')).toHaveText(u('today'))
  await expect(now(theirs).locator('[data-use-line]')).toHaveText([/Tests under a minute\s*11\.20/, /Voucher makes the total 0\.00\s*6\.40/, new RegExp(`${u('quickChats')}\\s*1\\.30`), /0\.50/])

  // the month beside it, in every way
  await expect(theirs.locator('[data-use-sum]')).toHaveText('19.40')
  await expect(amount(line(by(theirs, 'work'), b('work.thread')))).toHaveText('11.20')
  await expect(amount(line(by(theirs, 'work'), b('work.transcription')))).toHaveText('0.50')
  await expect(amount(line(by(theirs, 'model'), 'big-model'))).toHaveText('17.60')
  await expect(line(by(theirs, 'model'), 'big-model').locator('[data-use-time]')).toHaveText(u('time.minutes', { m: 16 }))
  await expect(amount(line(by(theirs, 'workspace'), 'Web shop'))).toHaveText('17.60')
  await expect(amount(line(by(theirs, 'workspace'), u('noWorkspace')))).toHaveText('1.80')
  await expect(by(theirs, 'day').locator('[data-use-line]')).toHaveCount(1)
  // the most expensive one opens where it was
  const dearest = places(theirs).locator('[data-use-line]').first()
  await expect(dearest).toContainText('Tests under a minute')
  await expect(dearest).toContainText('Web shop')
  await expect(dearest.locator('[data-use-time]')).toHaveText(u('time.minutes', { m: 13 }))
  await expect(dearest.getByRole('link')).toHaveAttribute('href', new RegExp(`^/o/${org.slug}/agents/w/${shop!.id}\\?`))
  await expect(card).not.toContainText('77')

  for (const colorScheme of ['dark', 'light'] as const) {
    await theirs.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(theirs)
    await theirs.setViewportSize({ width: 1440, height: 900 })
    await shot(theirs, `own-use-${colorScheme}-1440`)
    await theirs.setViewportSize({ width: 1280, height: 800 })
    await fits(theirs)
    await shot(theirs, `own-use-${colorScheme}-1280`)
  }
  for (const width of [390, 360]) {
    await theirs.setViewportSize({ width, height: 800 })
    await fits(theirs)
    await shot(theirs, `own-use-${width}`)
  }
  await expectNoSeriousViolations(theirs)
  await theirs.setViewportSize({ width: 1280, height: 800 })

  // one day; a month before: the address says which, so a reload and a second tab show the same
  await by(theirs, 'day').getByRole('button').first().click()
  await expect(theirs).toHaveURL(/period=day/)
  await expect(by(theirs, 'day')).toHaveCount(0)
  await expect(theirs.locator('[data-use-sum]')).toHaveText('19.40')
  await theirs.getByRole('radio', { name: u('period.month') }).click()
  await expect(async () => {
    await theirs.locator('[data-use-earlier]').click()
    await expect(places(theirs)).toContainText('Long ago', { timeout: 3_000 })
  }).toPass({ timeout: 20_000 })
  await expect(theirs.locator('[data-use-sum]')).toHaveText('40')
  const address = theirs.url()
  expect(address).toMatch(/at=\d{4}-\d{2}-\d{2}/)
  await theirs.reload()
  await expect(theirs.locator('[data-use-sum]')).toHaveText('40')
  const second = await context.newPage()
  await second.goto(address)
  await expect(second.locator('[data-use-sum]')).toHaveText('40')
  await expect(second.locator('[data-own-budget="all"] [data-own-used]')).toHaveText('19.40')
  await second.close()

  // the administrator reads the same sum, and nothing of what it was for
  await page.goto(`/o/${org.slug}/settings/usage`)
  const each = page.locator('[data-use-of-each]')
  await expect(each.locator(`[data-use-of="${mia}"]`)).toContainText('19.40')
  await expect(each.locator('[data-use-of]')).toHaveCount(1)
  for (const secret of ['Voucher', 'Tests under a minute']) await expect(page.locator('body')).not.toContainText(secret)
  await expectNoSeriousViolations(page)
  await shot(page, 'each-person')
  await context.close()
})

test('the small sign: from the warning on, with the way to the page; switched off, it is there again near the end; nothing left', async ({ page, org }) => {
  test.setTimeout(150_000)
  await budgetsOn(org)
  await setBudget(org, 25)
  const { user } = await platformClient(page.request).call('me.get', {})
  await seedSpend(org, [{ userId: user.id, usd: 19.4 }])
  const home = `/o/${org.slug}`
  const box = page.locator('[data-home-box]')
  const openHome = async () => {
    await page.goto(home)
    await expect(box).toBeVisible()
  }
  const answered = () => page.waitForResponse(answer => /\/budgets\/mine$/.test(new URL(answer.url()).pathname) && answer.ok())
  // 78 %: nothing is said
  const first = answered()
  await openHome()
  await first
  await expect(sign(page)).toHaveCount(0)
  await expect(page.locator('[data-home-start]')).toBeVisible()

  await seedSpend(org, [{ userId: user.id, usd: 1 }])
  await openHome()
  await expect(sign(page)).toHaveAttribute('data-use-sign', 'warned')
  await expect(sign(page)).toHaveText(b('sign.short', { left: '4.60' }))
  await expect(sign(page)).toHaveAccessibleName(b('sign.open', { words: b('sign.named', { shown: b('sign.short', { left: '4.60' }), words: b('sign.left.day', { left: '4.60', amount: 25 }) }) }))
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `sign-${colorScheme}`)
  }
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
    await expect(sign(page)).toBeInViewport()
    await shot(page, `sign-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  await sign(page).click()
  await expect(own(page, org).locator('[data-own-budget="all"]')).toHaveAttribute('data-own-state', 'warned')
  // off: kept by the account, not by this browser
  const choice = page.locator('[data-use-sign-choice]')
  await expect(choice).toHaveAttribute('data-use-sign-choice', 'warned')
  const saved = page.waitForResponse(answer => answer.request().method() === 'PATCH' && answer.ok())
  await choice.getByRole('switch').click()
  await saved
  await expect(choice).toHaveAttribute('data-use-sign-choice', 'late')
  await page.reload()
  await expect(choice).toHaveAttribute('data-use-sign-choice', 'late')
  try {
    const again = answered()
    await openHome()
    await again
    await expect(sign(page)).toHaveCount(0)
    // 95.2 %
    await seedSpend(org, [{ userId: user.id, usd: 3.4 }])
    await openHome()
    await expect(sign(page)).toHaveText(b('sign.short', { left: '1.20' }))
    await seedSpend(org, [{ userId: user.id, usd: 5 }])
    await openHome()
    await expect(sign(page)).toHaveAttribute('data-use-sign', 'end')
    await expect(sign(page)).toHaveText(b('sign.none'))
    await expectNoSeriousViolations(page)
    await shot(page, 'sign-end')
    await sign(page).click()
    await expect(own(page, org).locator('[data-own-budget="all"]')).toHaveAttribute('data-own-state', 'ended')
    await expect(own(page, org).locator('[data-own-budget="all"]')).toContainText(u('of', { amount: 25, left: 0 }))
  } finally {
    await platformClient(page.request).call('me.update', { body: { quietUseSign: false } })
  }
})

test('a choice that cannot be saved says so and stays as it was', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 503/)
  await budgetsOn(org)
  await setBudget(org, 25)
  await openUse(page, org)
  const choice = page.locator('[data-use-sign-choice]')
  const isMe = (url: URL) => url.pathname === '/api/v1/me'
  await page.route(isMe, route => (route.request().method() === 'PATCH' ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Not now.', requestId: 'r-1' } } }) : route.fallback()))
  await choice.getByRole('switch').click()
  await expect(choice.getByRole('alert')).toHaveText(u('sign.notSaved'))
  await expect(choice).toHaveAttribute('data-use-sign-choice', 'warned')
  await expect(choice.getByRole('switch')).toBeChecked()
  await page.unroute(isMe)
})

test('who sees what: everybody their own numbers, whatever their role; nobody those of others; another organisation nothing', async ({ page, org, addMember, signInAs, browser }) => {
  test.setTimeout(180_000)
  const people = {
    'admin@acme.test': await addMember(org, 'admin@acme.test', 'admin'),
    'editor@acme.test': await addMember(org, 'editor@acme.test', 'editor'),
    'member@acme.test': await addMember(org, 'member@acme.test', 'editor'),
    'viewer@acme.test': await addMember(org, 'viewer@acme.test', 'viewer'),
  }
  const [shared] = await madeUpWorkspaces(org, people['editor@acme.test'], ['Shared'], Object.values(people).slice(2, 3))
  await budgetsOn(org)
  await seedSpend(org, [
    { userId: people['editor@acme.test'], usd: 3, chat: { workspaceId: shared!.id, sessionId: 's-1', title: 'What Eddie asked', seconds: 60 } },
    { userId: people['member@acme.test'], usd: 2, chat: { workspaceId: shared!.id, sessionId: 's-1', title: 'What Eddie asked', seconds: 60 } },
  ])
  const sums: Record<string, string> = { 'admin@acme.test': '0', 'editor@acme.test': '3', 'member@acme.test': '2', 'viewer@acme.test': '0' }
  for (const [email, id] of Object.entries(people)) {
    const context = await browser.newContext()
    const theirs = await context.newPage()
    await signInAs(theirs, email)
    await openUse(theirs, org)
    await expect(theirs.locator('[data-use-sum]'), email).toHaveText(sums[email]!)
    await expect(theirs.locator(sums[email] === '0' ? '[data-use-empty]' : '[data-use-places]'), email).toBeVisible()
    const api = platformClient(theirs.request)
    const mayAll = email === 'admin@acme.test'
    const each = api.call('budgets.each', { params: { orgId: org.id }, query: {} })
    if (mayAll) expect((await each).items.map(e => [e.user.id, e.usedUsd])).toEqual([[people['editor@acme.test'], 3], [people['member@acme.test'], 2]])
    else await expect(each, email).rejects.toMatchObject({ status: 403 })
    // nothing in the address asks for somebody else
    const other = Object.values(people).find(one => one !== id)!
    expect((await theirs.request.get(`/api/v1/orgs/${org.id}/budgets/mine/use?userId=${other}`)).status(), email).toBe(400)
    await context.close()
  }
  const grace = await signedInRequestContext('owner@globex.test')
  for (const rest of ['mine', 'mine/use', 'mine/places', `mine/chat?workspaceId=${shared!.id}&sessionId=s-1`, 'each']) {
    const answer = await grace.request.get(`/api/v1/orgs/${org.id}/budgets/${rest}`)
    expect([rest, answer.status()]).toEqual([rest, 404])
    expect(await answer.text()).not.toMatch(/Eddie|Shared/)
  }
  await grace.request.dispose()

  // an organisation that shows nobody what single people do
  await page.goto(`/o/${org.slug}/settings/usage`)
  await expect(page.locator('[data-use-of-each] [data-use-of]')).toHaveCount(2)
  await platformClient(page.request).call('orgs.people.setShown', { params: { orgId: org.id }, body: { shown: false } }).catch(async () => {
    // the list of the members has a switch of its own
    const { setFlag } = await import('./support/admin.ts')
    await setFlag('studio.gaps.org', '--enabled', 'true', '--allow-org', org.slug)
    await expect(async () => { await platformClient(page.request).call('orgs.people.setShown', { params: { orgId: org.id }, body: { shown: false } }) }).toPass({ timeout: 40_000 })
  })
  await page.reload()
  await expect(page.locator('[data-use-of-each]')).toContainText(b('each.notShown'))
  await expect(page.locator('[data-use-of]')).toHaveCount(0)
})

test('numbers that cannot be read say so and can be asked again; late ones keep their time and are never zero; slow ones show that they come', async ({ page, org, consoleGuard }) => {
  test.setTimeout(150_000)
  consoleGuard.allow(/status of 50[03]/)
  await budgetsOn(org)
  const { user } = await platformClient(page.request).call('me.get', {})
  await seedSpend(org, [{ userId: user.id, usd: 4.2 }])
  const isMine = (url: URL) => url.pathname.startsWith(`/api/v1/orgs/${org.id}/budgets/mine`)
  const refuses = () => page.route(isMine, route => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Not now.', requestId: 'r-1' } } }))
  await refuses()
  await page.goto(`/account/usage?space=${org.slug}`)
  const failed = page.locator('[data-load-failed="account-usage"]')
  await expect(failed).toBeVisible({ timeout: 40_000 })
  await expect(page.locator('[data-load-failed="account-usage-where"]')).toBeVisible()
  await expect(page.locator('[data-use-sum], [data-own-used]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'own-use-failed')
  await page.unroute(isMine)

  // each answer takes five seconds
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route(isMine, async (route) => { await held; await route.continue() })
  await failed.getByRole('button').click()
  await expect(own(page, org).locator('[data-settings-loading], [aria-busy="true"], [role="status"]').first()).toBeVisible()
  await expect(page.locator('[data-own-used]')).toHaveCount(0)
  release()
  await expect(page.locator('[data-own-used]')).toHaveText('4.20')
  await page.locator('[data-load-failed="account-usage-where"]').getByRole('button').click()
  await expect(page.locator('[data-use-sum]')).toHaveText('4.20')
  await page.unroute(isMine)
  await expect(page.locator('[data-use-as-of=""]').first()).toContainText(/\d/)

  // the numbers are there, and the next try to read them again fails
  await refuses()
  await expect(page.locator('[data-use-as-of="late"]')).toHaveCount(2, { timeout: 60_000 })
  await expect(page.locator('[data-own-used]')).toHaveText('4.20')
  await expect(page.locator('[data-use-sum]')).toHaveText('4.20')
  await expectNoSeriousViolations(page)
  await shot(page, 'own-use-late')
  await page.unroute(isMine)
  await seedSpend(org, [{ userId: user.id, usd: 1 }])
  await page.locator('[data-use-as-of="late"]').first().getByRole('button').click()
  await expect(page.locator('[data-own-used]')).toHaveText('5.20')
})

test('names of every kind, a deleted workspace, a model without a price, no budget, a budget of zero', async ({ page, org }) => {
  test.setTimeout(120_000)
  await budgetsOn(org)
  const { user } = await platformClient(page.request).call('me.get', {})
  // nothing yet, and no budget
  await openUse(page, org)
  await expect(page.locator('[data-own-no-limit]')).toContainText(u('noLimit'))
  await expect(page.locator('[data-own-nothing]')).toHaveText(u('nothing'))
  await expect(page.locator('[data-use-empty]')).toContainText(u('emptyHint'))
  await expect(page.locator('[data-use-sign-choice]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'own-use-empty')

  const names = ['Zoë Größenwahn 🚀', 'שלום עולם', '<b>Bold</b> & Partner', 'A'.repeat(200)]
  const workspaces = await madeUpWorkspaces(org, user.id, [...names.slice(0, 3), 'Gone for good'])
  await seedSpend(org, [
    ...names.map((title, n): MadeUpUse => ({ userId: user.id, usd: 4 - n, chat: { workspaceId: workspaces[n % 3]!.id, sessionId: `s-${n}`, title } })),
    { userId: user.id, usd: 9, chat: { workspaceId: workspaces[3]!.id, sessionId: 's-gone', title: 'What was in it' } },
    { userId: user.id, usd: 0, priced: false, model: 'model-of-our-own', chat: { workspaceId: workspaces[0]!.id, sessionId: 's-free', title: 'Without a price' } },
  ])
  await deletedForGood(workspaces[3]!)
  await openUse(page, org)
  await expect(page.locator('[data-use-sum]')).toHaveText('19')
  for (const name of names.slice(0, 3)) await expect(line(places(page), name).getByText(name, { exact: true }).first()).toBeVisible()
  await expect(places(page).getByText('A'.repeat(200), { exact: true })).toBeVisible()
  const gone = line(places(page), 'What was in it')
  await expect(amount(gone)).toHaveText('9')
  await expect(gone).toContainText(u('goneNamed', { name: 'Gone for good' }).slice(-9))
  await expect(gone.getByRole('link')).toHaveCount(0)
  await expect(line(by(page, 'workspace'), 'Gone for good')).toContainText(u('gone'))
  await expect(line(by(page, 'model'), 'model-of-our-own')).toContainText(u('noPrice'))
  await fits(page)
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await shot(page, 'own-use-names-360')
  await page.setViewportSize({ width: 1280, height: 800 })
  await shot(page, 'own-use-names')

  // zero: nothing that costs may start, and it is at its end from the start
  await setBudget(org, 0, { work: 'automation' })
  await openUse(page, org)
  await expect(page.locator('[data-own-budget="automation"]')).toHaveAttribute('data-own-state', 'ended')
  await expect(page.locator('[data-own-budget="automation"]')).toContainText(u('of', { amount: 0, left: 0 }))
})

test('a personal space and an organisation: one at a time, with their own words and numbers; the address and a reload keep which', async ({ page, org, signInNew }) => {
  test.setTimeout(120_000)
  void org
  await signInNew(page, `own-use-${Date.now().toString(36)}@example.test`)
  const client = platformClient(page.request)
  const { user } = await client.call('me.get', {})
  const { org: personal } = await client.call('me.personalSpace.create', {})
  await budgetsOn(personal)
  await seedSpend(personal, [{ userId: user.id, usd: 2.75 }])
  await page.goto('/account')
  await page.getByRole('tab', { name: en('web.account.tabs.usage') }).click()
  await expect(page.locator(`[data-account-usage-of="${personal.slug}"]`)).toBeVisible()
  await expect(page.locator('[data-use-sum]')).toHaveText('2.75')
  // with one space there is nothing to choose
  await expect(page.locator('[data-usage-space]')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: u('title') })).toBeVisible()
  expect(await page.locator('[data-account-usage]').innerText()).not.toMatch(/organisation/i)
  await shot(page, 'own-use-personal-space')

  const { org: company } = await client.call('orgs.create', { body: { name: 'Second & more', slug: `e2e-own-use-${Date.now().toString(36)}` } })
  try {
    await budgetsOn(company)
    await seedSpend(company, [{ userId: user.id, usd: 1.5 }])
    await expect(async () => {
      await page.goto('/account/usage')
      await expect(page.locator('[data-usage-space]')).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 40_000 })
    await page.locator('[data-usage-space]').selectOption(company.slug)
    await expect(page).toHaveURL(new RegExp(`space=${company.slug}`))
    await expect(page.locator('[data-use-sum]')).toHaveText('1.50')
    await expect(page.getByRole('heading', { name: u('titleOf', { space: 'Second & more' }) })).toBeVisible()
    await page.reload()
    await expect(page.locator('[data-use-sum]')).toHaveText('1.50')
    await expectNoSeriousViolations(page)
    await page.locator('[data-usage-space]').selectOption(personal.slug)
    await expect(page.locator('[data-use-sum]')).toHaveText('2.75')
  } finally {
    await client.call('orgs.delete', { params: { orgId: company.id }, body: { confirmSlug: company.slug } }).catch(() => undefined)
  }
})

test('@speed 1,000 chats are shown in under a second; more of them on a press; one is found by its name', async ({ page, org }) => {
  test.setTimeout(240_000)
  await budgetsOn(org)
  const { user } = await platformClient(page.request).call('me.get', {})
  const workspaces = await madeUpWorkspaces(org, user.id, Array.from({ length: 10 }, (_, n) => `Workspace ${n}`))
  // all of them this month, also when it began today
  const minutes = Math.max(1, Math.min(9_000, (new Date().getUTCDate() - 1) * 24 * 60))
  for (let from = 0; from < 1_000; from += 250)
    await seedSpend(org, Array.from({ length: 250 }, (_, i): MadeUpUse => {
      const n = from + i
      return { userId: user.id, usd: 0.01 * (n + 1), model: `model-${n % 7}`, work: n % 3 === 0 ? 'thread' : 'chat', minutesAgo: n % minutes, chat: { workspaceId: workspaces[n % 10]!.id, sessionId: `s-${n}`, ...(n % 3 === 0 ? { threadId: `t-${n}` } : {}), title: `Chat number ${n}`, seconds: n } }
    }))
  await openUse(page, org)
  const rows = places(page).locator('[data-use-line]')
  await expect(rows).toHaveCount(OWN_USE_LIMITS.page)
  await expect(rows.first()).toContainText('Chat number 999')
  await expect(page.locator('[data-use-sum]')).toHaveText('5,005')
  await page.locator('[data-use-more]').click()
  await expect(rows).toHaveCount(2 * OWN_USE_LIMITS.page)
  const search = page.getByLabel(u('search'))
  // each word counts for itself, wherever it stands: 77, 177 … 977 and 770 to 779
  await search.fill('number 77')
  await expect(rows).toHaveCount(19)
  await search.fill('nothing like this')
  await expect(page.locator('[data-use-none-found]')).toHaveText(u('noneFound'))

  const { value: times } = await alone(async () => {
    // The press in the menu names no space: it opens the one that the person works in, and a test beside this one may have taken them to another
    await platformClient(page.request).call('me.currentOrg.set', { body: { orgId: org.id } })
    await openUse(page, org)
    const taken: number[] = []
    for (let i = 0; i < 20; i++) {
      await page.locator('#account-tab-profile').click()
      await expect(places(page)).toHaveCount(0)
      taken.push(await pressToShown(page, '#account-tab-usage', '[data-use-places] [data-use-line]', OWN_USE_LIMITS.page))
    }
    return taken
  })
  const p95 = percentile(times, 0.95)
  console.log(`[own use] 1,000 chats, from the press in the menu to the lines: p50 ${percentile(times, 0.5)} ms, p95 ${p95} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
})

test('500 people who used something: the page of the budgets shows those who used most, more of them on a press, and finds one by name', async ({ page, org }) => {
  test.setTimeout(150_000)
  await budgetsOn(org)
  await seedPeople(org, 500)
  const client = platformClient(page.request)
  const people: Array<{ id: string; name: string }> = []
  for (let cursor: string | undefined; ;) {
    const answer = await client.call('orgs.members.list', { params: { orgId: org.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    people.push(...answer.items.filter(member => member.displayName?.startsWith('Person ')).map(member => ({ id: member.userId, name: member.displayName! })))
    if (!answer.nextCursor) break
    cursor = answer.nextCursor
  }
  expect(people).toHaveLength(500)
  people.sort((x, y) => (x.name < y.name ? -1 : 1))
  await seedSpend(org, people.map(({ id }, i): MadeUpUse => ({ userId: id, usd: i + 1 })))
  await page.goto(`/o/${org.slug}/settings/usage`)
  const each = page.locator('[data-use-of-each]')
  const lines = each.locator('[data-use-of]')
  await expect(lines).toHaveCount(OWN_USE_LIMITS.page, { timeout: 40_000 })
  await expect(lines.first()).toContainText(people.at(-1)!.name)
  await expect(lines.first()).toContainText('500')
  await each.locator('[data-use-of-each-more]').click()
  await expect(lines).toHaveCount(2 * OWN_USE_LIMITS.page)
  await each.getByRole('searchbox').fill(people[76]!.name)
  await expect(lines).toHaveCount(1)
  await expect(lines).toContainText('77')
  await fits(page)
  await page.setViewportSize({ width: 360, height: 800 })
  await fits(page)
  await each.scrollIntoViewIfNeeded()
  await shot(page, 'own-use-500-people-360')
})

test('with the keyboard only, at a browser zoom of 200 %: the period, a month before, the chats, the sign and its switch', async ({ page, org }) => {
  test.setTimeout(120_000)
  await budgetsOn(org)
  await setBudget(org, 25)
  const { user } = await platformClient(page.request).call('me.get', {})
  await seedSpend(org, [{ userId: user.id, usd: 21 }, { userId: user.id, usd: 3, minutesAgo: 45 * 24 * 60 }])
  await page.setViewportSize({ width: 640, height: 400 })
  const focused = page.locator(':focus')
  await page.goto(`/o/${org.slug}`)
  await expect(sign(page)).toBeVisible()
  await tabTo(page, sign(page))
  await expect(focused).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(own(page, org)).toBeVisible()
  await fits(page)
  await tabTo(page, page.locator('[data-use-sign-choice] [role="switch"]'))
  await expect(focused).toBeInViewport()
  await tabTo(page, page.locator('[data-use-period] input:checked'))
  await page.keyboard.press('ArrowLeft')
  await expect(page).toHaveURL(/period=week/)
  await expect(page.locator('[data-use-period] input:checked')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(page).not.toHaveURL(/period=/)
  await tabTo(page, page.locator('[data-use-earlier]'))
  // what there is before is known once the month is read; the address changes before the page does, which still shows the week then
  await expect(page.locator('[data-use-period]')).toHaveAttribute('data-use-period', 'month')
  await expect(page.locator('[data-use-earlier]')).toHaveAttribute('aria-disabled', 'false')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-use-earlier]')).toBeFocused()
  await expect(page).toHaveURL(/at=/)
  await tabTo(page, page.locator('[data-use-later]'))
  await page.keyboard.press('Enter')
  // back in this month there is nothing later: the button keeps the focus and says so
  await expect(page.locator('[data-use-later]')).toHaveAttribute('aria-disabled', 'true')
  await expect(page.locator('[data-use-later]')).toBeFocused()
  await expect(page.locator('[data-use-sum]')).toHaveText('21')
  await expectNoSeriousViolations(page)
  await shot(page, 'own-use-zoom-200')
})

test('the switch off: no page, no sign, no part of a chat, and nothing asks for it', async ({ page, org, signInNew }) => {
  const asked: string[] = []
  page.on('request', (request) => { if (/^\/api\/.*\/budgets(\/|$)/.test(new URL(request.url()).pathname)) asked.push(request.url()) })
  await page.goto(`/o/${org.slug}`)
  await expect(page.locator('[data-home-start]')).toBeVisible()
  await expect(sign(page)).toHaveCount(0)
  for (const rest of ['mine', 'mine/use', 'mine/places', 'each']) {
    const answer = await page.request.get(`/api/v1/orgs/${org.id}/budgets/${rest}`)
    expect([rest, answer.status(), (await answer.json()).error.code]).toEqual([rest, 403, 'feature_disabled'])
  }
  // Account is of all spaces of a person: somebody who has one alone, without the switch
  await signInNew(page, `own-use-off-${Date.now().toString(36)}@example.test`)
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  const asBefore = await leaveToTheTest(page.request, personal, test.info().file)
  await page.goto('/account')
  await expect(page.getByRole('tab', { name: en('web.account.tabs.notifications') })).toBeVisible()
  await expect(page.getByRole('tab', { name: en('web.account.tabs.usage') })).toHaveCount(0)
  await page.goto('/account/usage')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('[data-account-usage]')).toHaveCount(0)
  expect(asked).toEqual([])
  await asBefore()
})
