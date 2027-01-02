/**
 * WEB-18's Usage and Billing pages on the local stack, in Chromium, Firefox and WebKit, with PLT-16's `fake` billing
 * provider (OPS-01's `infra/.env.example` turns it on; its checkout and portal are pages of platform-api itself) and
 * PLT-16's test plans (`team-test`, $20.00 a month), loaded once per worker with `scripts/plans.ts upsert`.
 *
 * - Usage as the owner: the plan block is `plan.get`; one row per meter whose used, limit and percent are
 *   `usage.summary`'s (this period and the previous one); the day-by-day view asks `usage.daily` for its meter, days
 *   and split, and refuses a range that ends before it starts without a request; Export CSV downloads
 *   `usage-<slug>-<from>-<to>.csv` whose first line is `day,meter,dimension,quantity`; a 503 export (every attempt:
 *   the client retries a GET twice) shows the error with Retry, which then downloads.
 * - Usage as an editor: the plan block only.
 * - Billing as the owner: Choose a plan lists `billing.plans.list`; `default` (made purchasable in the list by
 *   `page.route`, the server unchanged) answers 409 `plan_not_purchasable`, worded, its button hidden; checkout of
 *   `team-test` goes to the fake checkout, Cancel comes back with "nothing changed", Pay comes back and the status shown
 *   becomes `billing.get`'s (`active`, Team) within 30 s; Manage billing goes to the fake portal, "Payment failed"
 *   comes back as `past_due` with its warning, "Update payment method" and Resume as `active` again; `team-test` shown
 *   as not current (by `page.route`) answers 409 `already_subscribed`, worded, the focus on Manage billing; the billing
 *   email is saved.
 * - A portal address on another origin (`page.route` on `billing.portal`) is not followed, says so, and is reported
 *   once to the web `CrashReporter` without the address. Billing turned off shows "managed by Nexgile" and no buttons.
 * - An admin does not see Billing (its address says not allowed). axe and screenshots at 1280 px and 390 px.
 */
import { readFile, writeFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { savedAt } from './support/downloads.ts'
import { platformScript } from './support/admin.ts'
import { alone } from './support/alone.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { isDevelopmentVersion } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const usagePage = (org: TestOrg) => `/o/${org.slug}/settings/usage`
const billingPage = (org: TestOrg) => `/o/${org.slug}/settings/billing`
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The part of `usage.summary`'s answer the page shows. */
interface Summary {
  meters: Array<{ meter: string; used: number; limit: number | null; percent: number | null }>
}

test.beforeAll(async () => {
  // PLT-16's test plans; upsert is idempotent, so every worker may run it
  await platformScript(['scripts/plans.ts', 'upsert', '--file', 'test/fixtures/plans/dev-plans.json'])
})

/** The meters table's rows as the page shows them. */
async function shownMeters(page: Page): Promise<Array<{ meter: string; used: number; limit: number | null; percent: number | null; text: string }>> {
  return page.locator('[data-usage-meters] tbody tr').evaluateAll(rows => rows.map(row => {
    const el = row as HTMLElement
    const num = (v: string | undefined) => (v === undefined || v === '' ? null : Number(v))
    return { meter: el.dataset.usageMeter!, used: Number(el.dataset.usageUsed), limit: num(el.dataset.usageLimitValue), percent: num(el.dataset.usagePercent), text: el.textContent ?? '' }
  }))
}

/**
 * The owner's or an admin's Usage page has its meters and its lazily loaded chart, so the next page.goto cancels
 * no import (Firefox and WebKit report a cancelled import as an uncaught error).
 */
async function usageLoaded(page: Page): Promise<void> {
  await expect(page.locator('[data-usage-meters]')).toBeVisible()
  await expect(page.locator('[data-usage-chart]')).toBeVisible()
}

function expectMetersOf(shown: Awaited<ReturnType<typeof shownMeters>>, summary: Summary): void {
  expect(shown.map(({ meter, used, limit, percent }) => ({ meter, used, limit, percent }))).toEqual(summary.meters.map(({ meter, used, limit, percent }) => ({ meter, used, limit, percent })))
  for (const [i, m] of summary.meters.entries()) {
    if (m.percent !== null) expect(shown[i]!.text, m.meter).toContain(en('web.settings.usage.meters.percentValue', { percent: m.percent }))
    else expect(shown[i]!.text, m.meter).toContain(en('web.settings.usage.meters.noPercent'))
  }
}

test('Usage as the owner: the plan, every meter as usage.summary has it, the day-by-day view and the CSV export', async ({ page, org, addMember }, testInfo) => {
  await addMember(org, 'editor@acme.test', 'editor')
  const client = platformClient(page.request)
  const daily: URL[] = []
  page.on('request', r => { if (new URL(r.url()).pathname === `/api/v1/orgs/${org.id}/usage/daily`) daily.push(new URL(r.url())) })
  // The answer that the page itself got: a second one can differ, because a new organisation's skill is stored in its first second
  const summaryOf = async (period: 'current' | 'previous') => {
    const answer = await page.waitForResponse(r => {
      const url = new URL(r.url())
      return url.pathname === `/api/v1/orgs/${org.id}/usage/summary` && (url.searchParams.get('period') ?? 'current') === period && r.ok()
    })
    return await answer.json() as Summary & { period: { start: string } }
  }
  // The plan block. Timed with the machine to itself (support/alone.ts): the development server sends the page's modules one by one
  const plan = await client.call('plan.get', { params: { orgId: org.id } })
  const { value: opened } = await alone(async () => {
    const summary = summaryOf('current')
    const started = Date.now()
    await page.goto(usagePage(org))
    await expect(page.getByRole('heading', { level: 1, name: en('web.settings.usage.title') })).toBeVisible()
    await expect(page.locator(`[data-usage-plan="${plan.plan.id}"] [data-usage-plan-name]`)).toHaveText(plan.plan.name)
    return { ms: Date.now() - started, summary: await summary }
  })
  expect(opened.ms, 'the first data within a second or so of opening').toBeLessThan(5_000)
  // All of them but that of a part that is off here ('cloud.platform_code_index')
  const shown = Object.keys(plan.limits).filter((key) => key !== 'code_index.repositories.max')
  await expect(page.locator('[data-usage-limit]')).toHaveCount(shown.length)
  if ('members.max' in plan.limits) {
    await expect(page.locator('[data-usage-limit="members.max"]')).toContainText(plan.limits['members.max'] === null ? en('web.settings.usage.noLimit') : String(plan.limits['members.max']))
  }

  // The meters: this period, then the previous one
  const current = opened.summary
  await expect(page.locator('[data-usage-meters] tbody tr')).toHaveCount(current.meters.length)
  expectMetersOf(await shownMeters(page), current)
  const members = current.meters.find(m => m.meter === 'members')
  if (members) expect(members.used, 'the owner and the editor').toBe(2)
  await expectNoSeriousViolations(page)
  await shot(page, 'usage-owner-1280')

  const previousAnswer = summaryOf('previous')
  await page.locator('[data-usage-period="previous"]').check()
  const previous = await previousAnswer
  await expect(page.locator('[data-usage-period-range]')).toContainText(new Date(`${previous.period.start}T00:00:00Z`).toLocaleDateString('en', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }))
  expectMetersOf(await shownMeters(page), previous)
  await page.locator('[data-usage-period="current"]').check()

  // Day by day: the meter, the days and the split go to usage.daily
  await expect.poll(() => daily.length).toBeGreaterThan(0)
  const first = daily.at(-1)!
  expect(first.searchParams.get('meter')).toBe('runner.seconds')
  const from = first.searchParams.get('from')!
  const to = first.searchParams.get('to')!
  expect(to).toBe(new Date().toISOString().slice(0, 10))
  await expect(page.locator('[data-usage-daily], [data-usage-daily-empty]').first()).toBeVisible()
  const asked = daily.length
  await page.locator('[data-usage-daily-meter]').selectOption('members')
  // Members are recorded by nothing, so nothing is offered to split them by; the agent's jobs are, by member and project
  await expect(page.locator('[data-usage-daily-group] option')).toHaveText([en('web.settings.usage.daily.groupNone')])
  await expect.poll(() => daily.at(-1)?.searchParams.get('meter')).toBe('members')
  await page.locator('[data-usage-daily-meter]').selectOption('specs.agent_jobs')
  await page.locator('[data-usage-daily-group]').selectOption('project')
  await expect.poll(() => daily.at(-1)?.searchParams.get('groupBy')).toBe('project')
  expect(daily.at(-1)!.searchParams.get('meter')).toBe('specs.agent_jobs')
  await page.locator('[data-usage-daily-meter]').selectOption('members')
  await expect(page.locator('[data-usage-daily-group]')).toHaveValue('')
  // An end before the start: said, and nothing sent
  const before = daily.length
  expect(before).toBeGreaterThan(asked)
  const dayBefore = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  await page.locator('[data-usage-daily-to]').fill(dayBefore)
  await expect(page.getByText(en('web.settings.usage.daily.rangeOrder'))).toBeVisible()
  await expect(page.locator('[data-usage-daily-to]')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('[data-usage-daily], [data-usage-daily-empty]')).toHaveCount(0)
  expect(daily.length).toBe(before)
  await page.locator('[data-usage-daily-to]').fill(to)
  await expect(page.getByText(en('web.settings.usage.daily.rangeOrder'))).toHaveCount(0)

  // Export CSV: a file whose first line is PLT-11's header, with the mark and the ends of lines that a spreadsheet wants
  const download = page.waitForEvent('download')
  await page.locator('[data-usage-export]').click()
  const file = await download
  expect(file.suggestedFilename()).toBe(`usage-${org.slug}-${from}-${to}.csv`)
  const csv = await readFile(await savedAt(file), 'utf8')
  expect(csv.split('\n')[0]).toBe('\uFEFFday,meter,dimension,quantity\r')
  // Kept with the results: the closing comment quotes its first lines
  await writeFile(testInfo.outputPath('usage-export-head.csv'), csv.split('\n').slice(0, 6).join('\n'))
})

test('Usage: a 503 export says so with Retry, and Retry downloads; the editor sees the plan block only', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of 503/)
  await page.goto(usagePage(org))
  const route = `**/api/v1/orgs/${org.id}/usage/export?**`
  let refused = 0
  // Every attempt: the platform client retries a GET's 503 twice before giving up
  await page.route(route, r => {
    refused++
    return r.fulfill({ status: 503, contentType: 'application/json', headers: { 'x-request-id': 'req_e2e_usage_503' }, body: JSON.stringify({ error: { code: 'unavailable', message: 'Try again.', requestId: 'req_e2e_usage_503' } }) })
  })
  await page.locator('[data-usage-export]').click()
  const failed = page.locator('[data-usage-export-failed]')
  await expect(failed).toBeVisible({ timeout: 15_000 })
  expect(refused).toBe(3)
  await expectNoSeriousViolations(page)
  await page.unroute(route)
  const download = page.waitForEvent('download')
  await failed.locator('[data-usage-export-retry]').click()
  expect((await download).suggestedFilename()).toMatch(new RegExp(`^usage-${escape(org.slug)}-\\d{4}-\\d{2}-\\d{2}-\\d{4}-\\d{2}-\\d{2}\\.csv$`))
  await expect(failed).toHaveCount(0)
  await usageLoaded(page)

  await addMember(org, 'editor@acme.test', 'editor')
  await signInAs(page, 'editor@acme.test', usagePage(org))
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.usage.title') })).toBeVisible()
  await expect(page.getByText(en('web.settings.usage.descriptionMember'))).toBeVisible()
  await expect(page.locator('[data-usage-plan] [data-usage-plan-name]')).toBeVisible()
  await expect(page.locator('[data-usage-meters]')).toHaveCount(0)
  await expect(page.locator('[data-usage-export]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'usage-editor-1280')
  // Billing is the owner's: its address says not allowed
  await page.goto(billingPage(org))
  await expect(page.getByText(en('web.settings.notAllowedOwner'))).toBeVisible()
  await shot(page, 'billing-editor-1280')
})

test('Billing as the owner: plans, plan_not_purchasable, checkout cancelled and paid, the portal\'s failed payment and resume, already_subscribed, the billing email', async ({ page, org, signInAs, consoleGuard }) => {
  test.setTimeout(180_000)
  // The browser reports the refusals the test causes (409s, and the 400 of an email that is no address)
  consoleGuard.allow(/status of (400|409)/)
  const client = platformClient(page.request)
  const plansRoute = `**/api/v1/orgs/${org.id}/billing/plans`
  const billingRoute = `**/api/v1/orgs/${org.id}/billing`
  const shownPlans = (change: (items: Array<Record<string, unknown>>) => void) =>
    page.route(plansRoute, async r => {
      const answer = await r.fetch()
      const body = (await answer.json()) as { items: Array<Record<string, unknown>> }
      change(body.items)
      await r.fulfill({ response: answer, json: body })
    })

  await page.goto(billingPage(org))
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.billing.title') })).toBeVisible()
  await expect(page.locator('[data-billing-status]')).toHaveText(en('web.settings.billing.status.none'))
  const plans = await client.call('billing.plans.list', { params: { orgId: org.id } })
  expect(plans.items.map(p => p.id)).toEqual(expect.arrayContaining(['default', 'team-test']))
  await expect(page.locator('[data-billing-plan-card]')).toHaveCount(plans.items.length)
  await expect(page.locator('[data-billing-plan-card="team-test"] [data-billing-price]')).toHaveText(en('web.settings.billing.pricePerMonth', { price: '$20.00' }))
  // default is current and cannot be bought here: marked, without a button
  await expect(page.locator('[data-billing-plan-card="default"] [data-billing-current]')).toHaveText(en('web.settings.billing.currentPlan'))
  await expect(page.locator('[data-billing-choose="default"]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await shot(page, 'billing-owner-1280')

  // default shown as purchasable and not current (the server unchanged): its checkout is refused with the server's reason
  await shownPlans(items => { for (const p of items) if (p.id === 'default') Object.assign(p, { purchasable: true, current: false }) })
  await page.reload()
  await page.locator('[data-billing-choose="default"]').click()
  await expect(page.getByText(en('web.settings.billing.planNotPurchasable'))).toBeVisible()
  await expect(page.locator('[data-billing-choose="default"]')).toHaveCount(0)
  await page.unroute(plansRoute)

  // Checkout, cancelled at the provider: back with "nothing changed"
  await page.reload()
  await page.locator('[data-billing-choose="team-test"]').click()
  await expect(page).toHaveURL(/\/api\/v1\/dev\/billing\/fake-checkout\?session=/)
  await expect(page.getByRole('heading', { level: 1, name: 'Fake checkout' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page).toHaveURL(`${stack.web}${billingPage(org)}`)
  await expect(page.getByText(en('web.settings.billing.checkoutCancelled'))).toBeVisible()
  await expect(page.locator('[data-billing-status]')).toHaveText(en('web.settings.billing.status.none'))

  // Checkout, paid: back, and within 30 s the page shows what billing.get says
  await page.locator('[data-billing-choose="team-test"]').click()
  await expect(page).toHaveURL(/\/api\/v1\/dev\/billing\/fake-checkout\?session=/)
  await page.getByRole('button', { name: 'Pay', exact: true }).click()
  await expect(page).toHaveURL(`${stack.web}${billingPage(org)}`)
  await expect(page.locator('[data-billing-settled]')).toHaveText(en('web.settings.billing.settled', { status: en('web.settings.billing.status.active') }), { timeout: 30_000 })
  let view = await client.call('billing.get', { params: { orgId: org.id } })
  expect([view.status, view.plan.id]).toEqual(['active', 'team-test'])
  await expect(page.locator('[data-billing-status="active"]')).toHaveText(en('web.settings.billing.status.active'))
  await expect(page.locator('[data-billing-plan="team-test"]')).toHaveText(view.plan.name)
  await expect(page.locator('[data-billing-plan-card="team-test"] [data-billing-current]')).toBeVisible()
  await expect(page.locator('[data-billing-choose="team-test"]')).toHaveCount(0)

  // The portal: a failed payment comes back as past_due, with its warning
  await page.locator('[data-billing-manage]').click()
  await expect(page).toHaveURL(/\/api\/v1\/dev\/billing\/fake-portal\?session=/)
  await page.getByRole('button', { name: 'Payment failed', exact: true }).click()
  await expect(page).toHaveURL(`${stack.web}${billingPage(org)}`)
  await expect(page.locator('[data-billing-past-due]')).toContainText(/^The last payment failed\. Update the payment method by .+ \d{4} to keep this plan\./, { timeout: 30_000 })
  view = await client.call('billing.get', { params: { orgId: org.id } })
  expect(view.status).toBe('past_due')
  await expect(page.locator('[data-billing-status="past_due"]')).toHaveText(en('web.settings.billing.status.pastDue'))
  await expectNoSeriousViolations(page)
  await shot(page, 'billing-past-due')
  await page.locator('[data-billing-past-due]').getByRole('button', { name: en('web.settings.billing.updatePayment') }).click()
  await expect(page).toHaveURL(/\/api\/v1\/dev\/billing\/fake-portal\?session=/)
  await page.getByRole('button', { name: 'Resume', exact: true }).click()
  await expect(page).toHaveURL(`${stack.web}${billingPage(org)}`)
  await expect(page.locator('[data-billing-status="active"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-billing-past-due]')).toHaveCount(0)

  // With a subscription that goes on, another plan is taken in the portal: a checkout would start a second one
  await shownPlans(items => { for (const p of items) if (p.id === 'team-test') p.current = false })
  await page.reload()
  await page.locator('[data-billing-choose="team-test"]').click()
  await expect(page).toHaveURL(/\/api\/v1\/dev\/billing\/fake-portal\?session=/)

  // A page that still shows no subscription (it was paid in another tab): already_subscribed, and the focus on Manage billing
  await page.route(billingRoute, async r => {
    const answer = await r.fetch()
    await r.fulfill({ response: answer, json: { ...((await answer.json()) as object), status: null } })
  })
  await page.goto(billingPage(org))
  await page.locator('[data-billing-choose="team-test"]').click()
  await expect(page.getByText(en('web.settings.billing.alreadySubscribed'))).toBeVisible()
  await expect(page.locator('[data-billing-manage]')).toBeFocused()
  await page.unroute(plansRoute)
  await page.unroute(billingRoute)

  // The billing email
  const email = page.getByLabel(en('web.settings.billing.email'), { exact: true })
  await email.fill('not an address')
  await page.locator('[data-billing-email-save]').click()
  await expect(email).toHaveAccessibleDescription(new RegExp(escape(en('web.settings.billing.emailInvalid'))))
  await email.fill('invoices@acme.test')
  await page.locator('[data-billing-email-save]').click()
  await expect(page.getByText(en('web.settings.billing.emailSaved'), { exact: true })).toBeVisible()
  expect((await client.call('billing.get', { params: { orgId: org.id } })).billingEmail).toBe('invoices@acme.test')

  // Signed in again later, the page still shows the paid plan (nothing kept in the tab)
  await signInAs(page, org.owner.email, billingPage(org))
  await expect(page.locator('[data-billing-status="active"]')).toBeVisible()
})

test('Billing: a portal address on another origin is not followed and is reported once without it; billing off shows no buttons', async ({ page, org }) => {
  await page.route(`**/api/v1/orgs/${org.id}/billing/portal`, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: 'https://evil.example/portal?session=SECRET123' }) }))
  let leftForEvil = false
  page.on('request', r => { if (new URL(r.url()).hostname === 'evil.example') leftForEvil = true })
  await page.goto(billingPage(org))
  await page.locator('[data-billing-manage]').click()
  await expect(page.getByText(en('web.settings.billing.unexpectedRedirect'))).toBeVisible()
  await expect(page).toHaveURL(`${stack.web}${billingPage(org)}`)
  expect(leftForEvil).toBe(false)
  const reports = await page.evaluate(() => (window as unknown as { __nexgileSettingsReports?: unknown[] }).__nexgileSettingsReports ?? [])
  // the built app keeps no list of its reports (`SETTINGS_REPORTS_GLOBAL`)
  if (await isDevelopmentVersion(page)) expect(reports).toEqual([{ message: 'Settings page billing: UnexpectedBillingRedirect', tags: { area: 'settings', page: 'billing' }, extra: {} }])
  expect(JSON.stringify(reports)).not.toMatch(/evil\.example|SECRET123/)
  await expectNoSeriousViolations(page)

  // Billing turned off (PLT-16's provider `none`): said, and no button anywhere
  await page.route(`**/api/v1/orgs/${org.id}/billing`, async r => {
    const answer = await r.fetch()
    await r.fulfill({ response: answer, json: { ...(await answer.json()), enabled: false } })
  })
  await page.reload()
  await expect(page.locator('[data-billing-disabled]')).toHaveText(en('web.settings.billing.disabled'))
  await expect(page.locator('[data-billing-manage]')).toHaveCount(0)
  await expect(page.locator('[data-billing-choose]')).toHaveCount(0)
  await expect(page.locator('[data-billing-email-form]')).toHaveCount(0)
})

test('an admin does not see Billing; its address says not allowed, and the server refuses billing.get', async ({ page, org, addMember, signInAs }) => {
  await addMember(org, 'admin@acme.test', 'admin')
  await signInAs(page, 'admin@acme.test', usagePage(org))
  const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
  await expect(nav.getByRole('link', { name: en('web.settings.usage.title') })).toBeVisible()
  await expect(nav.getByRole('link', { name: en('web.settings.billing.title') })).toHaveCount(0)
  // An admin reads usage (usage.read)
  await usageLoaded(page)
  await page.goto(billingPage(org))
  await expect(page.getByText(en('web.settings.notAllowedOwner'))).toBeVisible()
  await expect(page.locator('[data-billing-view]')).toHaveCount(0)
  const answer = await page.request.get(`${stack.web}/api/v1/orgs/${org.id}/billing`, { failOnStatusCode: false })
  expect(answer.status()).toBe(403)
})

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('Usage and Billing as the owner and as an editor: axe passes and nothing is wider than the screen', async ({ page, org, addMember, signInAs }) => {
    for (const [path, name] of [[usagePage(org), 'usage-owner-390'], [billingPage(org), 'billing-owner-390']] as const) {
      await page.goto(path)
      if (path === usagePage(org)) await usageLoaded(page)
      else await expect(page.locator('[data-billing-plans]')).toBeVisible()
      await expectNoSeriousViolations(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name}: no sideways scroll`).toBeLessThanOrEqual(390)
      await shot(page, name)
    }
    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, 'editor@acme.test', usagePage(org))
    await expect(page.locator('[data-usage-plan]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await shot(page, 'usage-editor-390')
    await page.goto(billingPage(org))
    await expect(page.getByText(en('web.settings.notAllowedOwner'))).toBeVisible()
    await expectNoSeriousViolations(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'billing-editor-390: no sideways scroll').toBeLessThanOrEqual(390)
    await shot(page, 'billing-editor-390')
  })
})
