/**
 * CTL-8 (#2388): **Your secrets** at Account, Secrets and at Connected apps, and what the organisation says to them on its page Secrets, in the browser.
 * `own-secrets-in-a-workspace.e2e.ts` has what the commands of two people in one workspace get.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { SetPersonalSecretRulesBody, Workspace } from '@nexgile/platform-client'
import { literal, systemSql } from './specs/support/agents.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInNew, test, type FakeGithubHelpers, type TestOrg } from './support/fixtures.ts'
import { gotoReady } from './support/load.ts'
import { addOwnSecret, ownSecretsAre, turnOwnSecretsOn } from './support/own-secrets.ts'
import { budgetCounts } from './support/perf.ts'
import { browserStorageText, en } from './support/session-checks.ts'
import { grant } from './support/sources.ts'
import { openAs, tooLowForAThumb } from './support/ticket-desk.ts'
import { asOwner, createSettledWorkspace, deleteWorkspaces } from './support/workspace.ts'

const words = (key: string, values?: Record<string, string | number>) => en(`web.ownSecrets.${key}`, values)
const ofOrg = (key: string, values?: Record<string, string | number>) => en(`web.settings.ownSecrets.${key}`, values)
const card = (page: Page) => page.locator('[data-own-secrets]')
const row = (page: Page, name: string) => page.locator('[data-settings-table="own-secrets"] tr', { has: page.locator(`[data-own-secret="${name}"]`) })
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="own-secret"]')
const field = (page: Page, name: string) => dialog(page).locator(`[data-own-secret-field="${name}"]`)
const rules = (page: Page) => page.locator('[data-personal-secret-rules]')
const list = (page: Page) => page.locator('[data-personal-secrets]')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const madeUp = () => `made-up-${randomBytes(9).toString('hex')}`
const open = (page: Page, org: Pick<TestOrg, 'id'>, tab = 'secrets') => gotoReady(page, `/account/${tab}?org=${org.id}`, () => expect(page.locator('[data-own-secrets="ready"]')).toBeVisible())
const openRules = (page: Page, org: TestOrg) => gotoReady(page, `/o/${org.slug}/settings/secrets`, () => expect(page.locator('[data-personal-secrets="ready"]')).toBeVisible())

async function shopDemo(org: TestOrg, fakeGithub: FakeGithubHelpers): Promise<Workspace> {
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  return createSettledWorkspace(org, { name: 'shop-demo', repositoryIds: repositories.map(({ id }) => id) })
}

async function setRules(org: TestOrg, next: Partial<Omit<SetPersonalSecretRulesBody, 'expectedVersion'>>): Promise<void> {
  await asOwner(org, async (c) => {
    const params = { orgId: org.id }
    const { allowed, names, wins, version } = await c.call('personalSecrets.rules', { params })
    await c.call('personalSecrets.setRules', { params, body: { allowed, names, wins, ...next, expectedVersion: version } })
  })
}

/** In light and dark, on a phone, and with a zoom of 200 %. */
async function look(page: Page, name: string, include?: string): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page, include ? { include } : {})
    await shot(page, `${name}-${colorScheme}`)
  }
  for (const width of [640, 390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    expect([width, await sideways(page)]).toEqual([width, 0])
    if (width === 390) await expectNoSeriousViolations(page, include ? { include } : {})
    if (width === 390) expect(await tooLowForAThumb(page, include ?? '[data-own-secrets]')).toEqual([])
    await shot(page, `${name}-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

test.beforeEach(({ org }) => turnOwnSecretsOn(org))
test.afterEach(async ({ org }) => {
  await turnOwnSecretsOn(org, false)
  await deleteWorkspaces(org)
})

test('added with the keyboard, for one workspace and until a day, replaced and deleted; its value is nowhere afterwards', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 4\d\d/)
  test.setTimeout(180_000)
  await shopDemo(org, fakeGithub)
  await open(page, org)
  await expect(page.getByRole('tab', { name: en('web.account.tabs.secrets') })).toHaveAttribute('aria-selected', 'true')
  await expect(card(page)).toContainText(en('web.settings.secrets.empty'))
  await expectNoSeriousViolations(page)

  const values = [madeUp(), `${madeUp()}\nsecond line`]
  const carrying: string[] = []
  const answers: string[] = []
  page.on('request', (request) => { if (values.some((value) => (request.postData() ?? '').includes(value.split('\n')[0]!) || request.url().includes(value.split('\n')[0]!))) carrying.push(request.method()) })
  page.on('response', async (response) => { answers.push(await response.text().catch(() => '')) })

  const add = card(page).locator('[data-own-secrets-add]')
  await add.focus()
  await page.keyboard.press('Enter')
  await expect(field(page, 'name')).toBeFocused()
  // nothing typed: what is missing is said, and nothing goes out
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText(en('web.settings.secrets.nameRequired'))
  await expect(dialog(page)).toContainText(en('web.settings.secrets.valueRequired'))
  await field(page, 'name').fill('path')
  await expect(field(page, 'name')).toHaveValue('PATH')
  await expect(dialog(page)).toContainText(words('fault.nameReserved'))
  await field(page, 'name').fill('my_npm_token')
  await expect(field(page, 'value')).toHaveAttribute('type', 'password')
  await expect(field(page, 'value')).toHaveAttribute('autocomplete', 'new-password')
  await field(page, 'value').fill(values[0]!)
  await dialog(page).getByRole('radio', { name: words('some') }).check()
  await dialog(page).locator('[data-own-secret-save]').click()
  await expect(dialog(page).locator('[data-own-secret-fault="places"]')).toHaveText(words('fault.nowhere'))
  await dialog(page).getByRole('checkbox', { name: 'shop-demo' }).check()
  await expect(dialog(page).locator('[data-own-secret-places]')).toHaveAttribute('data-own-secret-places', '1')
  const year = new Date().getFullYear() + 1
  await field(page, 'ends').fill(`${year}-03-01`)
  await look(page, 'dialog', 'dialog[open]')
  // twice, as fast as it goes: it happens once
  await field(page, 'value').focus()
  await Promise.all([page.keyboard.press('Enter'), page.keyboard.press('Enter')])
  await expect(dialog(page)).toHaveCount(0)
  await expect(card(page)).toContainText(words('added', { name: 'MY_NPM_TOKEN' }))
  await expect(row(page, 'MY_NPM_TOKEN')).toContainText('shop-demo')
  await expect(row(page, 'MY_NPM_TOKEN')).toContainText(`Mar 1, ${year}`)
  expect(carrying).toEqual(['PUT'])

  // a second tab that looks at the same list changes it first: what was typed here stays, and nothing is overwritten in silence
  const other = await page.context().newPage()
  await open(other, org)
  await row(page, 'MY_NPM_TOKEN').getByRole('button', { name: words('replaceOf', { name: 'MY_NPM_TOKEN' }) }).click()
  await expect(field(page, 'value')).toHaveValue('')
  await field(page, 'multiline').click()
  await field(page, 'value').fill(values[1]!)
  await row(other, 'MY_NPM_TOKEN').locator('[data-own-secret-replace]').click()
  await dialog(other).getByRole('radio', { name: words('everywhere') }).check()
  await field(other, 'ends').fill('')
  await dialog(other).locator('[data-own-secret-save]').click()
  await expect(dialog(other)).toHaveCount(0)
  await dialog(page).locator('[data-own-secret-save]').click()
  await expect(dialog(page)).toContainText(words('problem.changedMeanwhile'))
  await expect(field(page, 'value')).toHaveValue(values[1]!)
  await dialog(page).locator('[data-own-secret-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  expect(await ownSecretsAre(org, org.owner.email)).toEqual([{ name: 'MY_NPM_TOKEN', version: 3, bytes: values[1]!.length }])

  // the name is there already
  await add.click()
  await field(page, 'name').fill('MY_NPM_TOKEN')
  await field(page, 'value').fill('x')
  await expect(dialog(page)).toContainText(words('fault.nameTaken'))
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)

  expect(answers.filter((text) => values.some((value) => text.includes(value.split('\n')[0]!)))).toEqual([])
  for (const value of values) {
    expect(await page.content()).not.toContain(value.split('\n')[0]!)
    expect(await browserStorageText(page)).not.toContain(value.split('\n')[0]!)
  }
  await page.reload()
  await row(page, 'MY_NPM_TOKEN').locator('[data-own-secret-delete]').click()
  await page.locator('dialog[data-settings-dialog="delete-own-secret"]').getByRole('button', { name: en('web.settings.secrets.deleteConfirm') }).click()
  await expect(card(page)).toContainText(en('web.settings.secrets.empty'))
  expect(await ownSecretsAre(org, org.owner.email)).toEqual([])
})

test('beside the sign-ins of one\'s own: the organisation has the name too, whose value wins, other names only, and turned off', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 4\d\d/)
  test.setTimeout(180_000)
  const workspace = await shopDemo(org, fakeGithub)
  await asOwner(org, (c) => c.call('secrets.org.put', { params: { orgId: org.id, name: 'NPM_TOKEN' }, body: { kind: 'env', value: madeUp(), shareWithWorkspaces: true } }))
  await asOwner(org, async (c) => {
    await addOwnSecret(c, org, 'NPM_TOKEN', madeUp(), { workspaceIds: [workspace.id], endsAt: new Date(new Date().getFullYear() + 1, 2, 2).toISOString() })
    await addOwnSecret(c, org, 'TEST_ACCOUNT_PASSWORD', madeUp())
  })
  await open(page, org, 'connected-apps')
  await expect(row(page, 'NPM_TOKEN')).toContainText(words('state.yoursWins'))
  await expect(row(page, 'TEST_ACCOUNT_PASSWORD')).toContainText(words('everywhere'))
  await expect(row(page, 'TEST_ACCOUNT_PASSWORD')).toContainText(en('web.settings.secrets.never'))
  await expect(card(page)).toContainText(words('neverShown', { mark: '[secret NAME]' }))
  await look(page, 'connected-apps')

  await setRules(org, { wins: 'organization', names: ['NPM_*'] })
  await open(page, org)
  await expect(row(page, 'NPM_TOKEN')).toContainText(words('state.organizationWins'))
  await expect(row(page, 'TEST_ACCOUNT_PASSWORD')).toContainText(words('state.nameNotAllowed'))
  await card(page).locator('[data-own-secrets-add]').click()
  await expect(dialog(page)).toContainText(words('nameHintOnly', { names: 'NPM_*' }))
  await field(page, 'name').fill('OTHER')
  await field(page, 'value').fill('x')
  await expect(dialog(page)).toContainText(words('fault.nameNotAllowed', { names: 'NPM_*' }))
  // the rule changes while the dialog is open: the platform says so, and what was typed stays
  await field(page, 'name').fill('NPM_OTHER')
  await setRules(org, { names: ['DEV_*'] })
  await dialog(page).locator('[data-own-secret-save]').click()
  await expect(dialog(page)).toContainText(words('fault.nameNotAllowed', { names: 'DEV_*' }))
  await expect(field(page, 'value')).toHaveValue('x')
  await setRules(org, { allowed: false })
  await field(page, 'name').fill('NPM_THIRD')
  await dialog(page).locator('[data-own-secret-save]').click()
  await expect(dialog(page)).toContainText(words('problem.notAllowed'))
  await open(page, org)
  await expect(card(page).locator('[data-own-secrets-off]')).toHaveText(words('offKept'))
  await expect(card(page).locator('[data-own-secrets-add], [data-own-secret-replace]')).toHaveCount(0)
  await expect(card(page).locator('[data-own-secret-delete]')).toHaveCount(2)
})

test('the list fails and is slow: it says so, and Try again brings it', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  await shopDemo(org, fakeGithub)
  const mine = (url: URL) => url.pathname === `/api/v1/orgs/${org.id}/me/secrets`
  await page.route(mine, (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'no', requestId: 'made-up' } }) }))
  await page.goto(`/account/secrets?org=${org.id}`)
  const again = card(page).getByRole('button', { name: en('cloud.common.retry') })
  await expect(again).toBeVisible({ timeout: 30_000 })
  await page.unroute(mine)
  let comes = () => {}
  const came = new Promise<void>((done) => { comes = done })
  await page.route(mine, async (route) => { await came; await route.fallback() })
  await again.click()
  await expect(card(page)).toHaveAttribute('data-own-secrets', 'loading')
  comes()
  await expect(card(page)).toHaveAttribute('data-own-secrets', 'ready')
  // the value stays in the dialog when the platform fails
  const put = `**/api/v1/orgs/${org.id}/me/secrets/*`
  await page.route(put, (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'no', requestId: 'req_made_up' } }) }) : route.fallback()))
  await card(page).locator('[data-own-secrets-add]').click()
  await field(page, 'name').fill('MINE')
  await field(page, 'value').fill('typed once')
  await dialog(page).locator('[data-own-secret-save]').click()
  await expect(dialog(page)).toContainText('req_made_up')
  await expect(field(page, 'value')).toHaveValue('typed once')
  await page.unroute(put)
  await dialog(page).locator('[data-own-secret-save]').click()
  await expect(row(page, 'MINE')).toBeVisible()
})

test('the sign-in ends while the dialog is filled in: what was chosen is there again, the value never was in the browser', async ({ page, org, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 4\d\d/)
  await shopDemo(org, fakeGithub)
  await open(page, org)
  await card(page).locator('[data-own-secrets-add]').click()
  // the first press goes where it was meant to, although the field that it leaves has something to say, and then says it
  await expect(field(page, 'name')).toBeFocused()
  await dialog(page).getByRole('radio', { name: words('some') }).check()
  await expect(dialog(page)).toContainText(en('web.settings.secrets.nameRequired'))
  await field(page, 'name').fill('BEGUN')
  const value = madeUp()
  await field(page, 'value').fill(value)
  await dialog(page).getByRole('checkbox', { name: 'shop-demo' }).check()
  const signedIn = await page.context().cookies()
  await page.context().clearCookies()
  await dialog(page).locator('[data-own-secret-save]').click()
  await expect(page).toHaveURL(/\/sign-in/)
  expect(await browserStorageText(page)).not.toContain(value)
  await page.context().addCookies(signedIn)
  await page.goto(new URL(page.url()).searchParams.get('returnTo')!)
  await expect(dialog(page).locator('[data-own-secret-again]')).toHaveText(words('valueAgain'))
  await expect(field(page, 'name')).toHaveValue('BEGUN')
  await expect(field(page, 'value')).toHaveValue('')
  await expect(dialog(page).locator('[data-own-secret-places]')).toHaveAttribute('data-own-secret-places', '1')
  await field(page, 'value').fill(value)
  await expect(dialog(page).locator('[data-own-secret-again]')).toHaveCount(0)
  await dialog(page).locator('[data-own-secret-save]').click()
  await expect(row(page, 'BEGUN')).toContainText('shop-demo')
  // saved: nothing waits for the next visit
  await open(page, org)
  await expect(dialog(page)).toHaveCount(0)
})

test('the administrator: what is allowed, who has which, and ending one; an editor and another organisation get none of it', async ({ page, browser, org, addMember, fakeGithub, consoleGuard }) => {
  consoleGuard.allow(/status of 4\d\d/)
  test.setTimeout(240_000)
  const workspace = await shopDemo(org, fakeGithub)
  await grant(org, workspace, await addMember(org, 'editor@acme.test', 'editor'), 'editor')
  const eddie = await openAs(() => browser.newContext(), 'editor@acme.test', `/account/secrets?org=${org.id}`)
  const grace = await openAs(() => browser.newContext(), 'owner@globex.test', '/account/profile')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const victor = await openAs(() => browser.newContext(), 'viewer@acme.test', `/account/secrets?org=${org.id}`)
  try {
    // who only looks on has none, and is told why
    await expect(card(victor.page).locator('[data-own-secrets-nowhere]')).toHaveText(words('problem.worksNowhere'), { timeout: 30_000 })
    await expect(card(victor.page).locator('[data-own-secrets-add]')).toHaveCount(0)
    const value = madeUp()
    await expect(card(eddie.page)).toHaveAttribute('data-own-secrets', 'ready', { timeout: 30_000 })
    await card(eddie.page).locator('[data-own-secrets-add]').click()
    await field(eddie.page, 'name').fill('EDDIES')
    await field(eddie.page, 'value').fill(value)
    await dialog(eddie.page).locator('[data-own-secret-save]').click()
    await expect(row(eddie.page, 'EDDIES')).toBeVisible()

    const answers: string[] = []
    page.on('response', async (response) => { answers.push(await response.text().catch(() => '')) })
    await openRules(page, org)
    await expect(list(page).locator('[data-personal-secret="EDDIES"]')).toBeVisible()
    await expect(list(page)).toContainText('Eddie Editor')
    await look(page, 'administrator', '[data-personal-secret-rules]')
    await page.locator('[data-personal-secrets]').screenshot({ path: test.info().outputPath('who-has-which.png') })
    expect(answers.filter((text) => text.includes(value))).toEqual([])
    // Olivia sees nothing of it as hers
    await open(page, org)
    await expect(card(page)).not.toContainText('EDDIES')

    await openRules(page, org)
    const save = rules(page).locator('[data-personal-secrets-save]')
    await expect(save).toBeDisabled()
    await rules(page).locator('[data-personal-secrets-names]').fill('dev-*')
    await expect(rules(page).locator('[data-personal-secrets-fault]')).toBeVisible()
    await expect(save).toBeDisabled()
    await rules(page).locator('[data-personal-secrets-names]').fill('DEV_*')
    // somebody else saves first: theirs is shown with this change done again, and the next press saves both
    await setRules(org, { wins: 'organization' })
    await save.click()
    await expect(rules(page).locator('[data-personal-secrets-said="changedMeanwhile"]')).toBeVisible()
    await expect(rules(page).getByRole('radio', { name: ofOrg('winsOrganisation') })).toBeChecked()
    await expect(rules(page).locator('[data-personal-secrets-names]')).toHaveValue('DEV_*')
    await save.click()
    await expect(rules(page).locator('[data-personal-secrets-said="saved"]')).toBeVisible()
    await expect(rules(page)).toContainText('Olivia Owner')
    await expect(list(page).locator('[data-personal-secret="EDDIES"]')).toHaveAttribute('data-state', 'name_not_allowed')

    await list(page).getByRole('button', { name: ofOrg('endOf', { name: 'EDDIES', person: 'Eddie Editor' }) }).click()
    const ask = page.locator('dialog[data-settings-dialog="end-personal-secret"]')
    await expect(ask).toContainText(ofOrg('endBody', { person: 'Eddie Editor' }))
    await ask.getByRole('button', { name: ofOrg('endConfirm') }).click()
    await expect(list(page)).toContainText(ofOrg('endedNotice', { name: 'EDDIES', person: 'Eddie Editor' }))
    await expect(list(page).locator('[data-personal-secret]')).toHaveCount(0)
    expect(await ownSecretsAre(org, 'editor@acme.test')).toEqual([])
    const events = await asOwner(org, (c) => c.call('audit.list', { params: { orgId: org.id }, query: { action: 'personal_secret.*', limit: 50 } }))
    expect(JSON.stringify(events)).not.toContain(value)
    expect(events.items.length).toBeGreaterThanOrEqual(3)

    for (const [who, status] of [[eddie, 403], [victor, 403], [grace, 404]] as const) {
      for (const path of ['personal-secrets', 'personal-secret-rules']) {
        expect([path, await who.page.evaluate(async (p) => (await fetch(p)).status, `/api/v1/orgs/${org.id}/${path}`)]).toEqual([path, status])
      }
    }
    await eddie.page.goto(`/o/${org.slug}/settings/secrets`)
    await expect(eddie.page.locator('main')).toBeVisible()
    await expect(rules(eddie.page)).toHaveCount(0)
  } finally {
    await eddie.context.close()
    await grace.context.close()
    await victor.context.close()
  }
})

test('@speed 1,000 secrets of people: there in under a second (p95), searched, and turned over', async ({ page, org }) => {
  test.setTimeout(240_000)
  await systemSql([
    `insert into personal_secrets (org_id, id, user_id, name, value_encrypted, value_bytes, everywhere, created_at, updated_at)
       select ${literal(org.id)}, gen_random_uuid(), m.user_id, 'KEY_' || lpad(i::text, 4, '0'), '\\x00'::bytea, 1, true, now() - i * interval '1 hour', now() - i * interval '1 hour'
       from memberships m, generate_series(1, 1000) i where m.org_id = ${literal(org.id)} and m.role = 'owner'`,
  ])
  await openRules(page, org)
  await expect(list(page)).toHaveAttribute('data-personal-secrets-total', '1000')
  const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
  const times: number[] = []
  for (let run = 0; run < 20; run++) {
    await nav.getByRole('link', { name: en('web.settings.general.title') }).click()
    await expect(list(page)).toHaveCount(0)
    times.push(await nav.getByRole('link', { name: en('web.settings.secrets.title') }).evaluate(async (link: HTMLElement) => {
      const start = performance.now()
      link.click()
      while (!document.querySelector('[data-personal-secret]')) await new Promise(requestAnimationFrame)
      return performance.now() - start
    }))
  }
  times.sort((a, b) => a - b)
  const p95 = Math.round(times[Math.ceil(0.95 * times.length) - 1]!)
  test.info().annotations.push({ type: 'p95 of 1,000 secrets', description: `${p95} ms (p50 ${Math.round(times[9]!)} ms)` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await expect(list(page).locator('[data-personal-secret]')).toHaveCount(50)
  await list(page).getByRole('button', { name: en('web.settings.table.loadMore') }).click()
  await expect(list(page).locator('[data-personal-secret]')).toHaveCount(100)
  await list(page).getByRole('searchbox').fill('key_0987')
  await expect(list(page).locator('[data-personal-secret]')).toHaveCount(1)
  await list(page).getByRole('searchbox').fill('nobody has this')
  await expect(list(page)).toContainText(en('web.settings.table.noMatch'))
  await expectNoSeriousViolations(page)
})

test('with the switch off nothing of it is there', async ({ page, browser, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  await turnOwnSecretsOn(org, false)
  // Somebody of their own: one organisation that has it is enough for the tab, and the owner is in those of the tests beside this one
  const context = await browser.newContext()
  const member = await context.newPage()
  try {
    const { email } = await signInNew(member, `no-secrets-${randomBytes(4).toString('hex')}@example.test`)
    await addMember(org, email, 'editor')
    await member.goto('/account/connected-apps')
    await expect(member.getByRole('tab', { name: en('web.account.tabs.connectedApps') })).toBeVisible()
    await expect(member.getByRole('tab', { name: en('web.account.tabs.secrets'), exact: true })).toHaveCount(0)
    await expect(card(member)).toHaveCount(0)
  } finally {
    await context.close()
  }
  await page.goto(`/o/${org.slug}/settings/secrets`)
  await expect(page.locator('[data-settings-table="secrets"]')).toBeVisible()
  await expect(page.locator('[data-personal-secret-rules], [data-personal-secrets]')).toHaveCount(0)
  for (const path of ['me/secrets', 'personal-secrets', 'personal-secret-rules']) {
    expect(await page.evaluate(async (p) => { const answer = await fetch(p); return [answer.status, (await answer.json()).error.code] }, `/api/v1/orgs/${org.id}/${path}`)).toEqual([403, 'feature_disabled'])
  }
})
