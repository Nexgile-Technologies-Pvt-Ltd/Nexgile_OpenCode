/**
 * Tokens that may only ask numbers of the company map (USE-9, docs/cloud/company-map-as-code.md), on the local stack with the made-up shop as the source:
 *
 * - An editor makes a token for Turnover, split by the state of an order. What a program gets with it is what the database counts, and nothing else opens with it.
 * - Somebody approves another meaning of the number: the token gets nothing until somebody has looked at it under **Numbers** and saved it again.
 * - The one who looks after the tokens of the organisation makes one there, and takes over the numbers of a colleague.
 * - Without the switch there is no such permission. On a phone, in the dark, with the keyboard alone.
 */
import type { Page } from '@playwright/test'
import { setCompanyMap, askable } from './support/company-map-ask.ts'
import { approveAll, asPerson, ORDER, readEntry, sendDrafts, TURNOVER } from './support/company-map.ts'
import { ask, closeShop, setDatabases, type Shop } from './support/databases.ts'
import { inBothThemes, shot } from './support/databases-page.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { STAGING_DIR } from './support/people.ts'
import { onPhone } from './support/phone.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const SECOND = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const words = (key: string, values?: Record<string, string | number>): string => en(`web.apiTokens.${key}`, values)
const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const scope = (page: Page, name: string) => dialog(page, 'create-token').locator(`[data-create-token-scope="${name}"] input[type="checkbox"]`)
const number = (page: Page, id: string) => page.locator(`[data-token-number="${id}"]`)
const box = (page: Page, id: string) => number(page, id).locator('[data-token-number-box]')
const split = (page: Page, id: string, by: string) => number(page, id).locator(`[data-token-number-split="${by}"]`)

let shop: Shop | undefined
let connectionId = ''
test.beforeEach(async ({ page, org, addMember, browser }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  ;({ shop, connectionId } = await askable(page, org))
  await page.setViewportSize({ width: 1440, height: 900 })
  await addMember(org, SECOND, 'admin')
  await addMember(org, EDITOR, 'editor')
  await asPerson(browser, org, EDITOR, async (hers) => {
    await sendDrafts(hers, org, [{ kind: 'object', content: ORDER }, { kind: 'number', content: TURNOVER }, { kind: 'number', content: ORDERS }])
    await asPerson(browser, org, SECOND, (theirs) => approveAll(theirs, org, ['object/shop-order', 'number/turnover', 'number/orders']))
  })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/account')
  await Promise.all([setCompanyMap(page, org, false), setDatabases(page.request, org, false)])
  if (shop) await closeShop(shop).catch(() => {})
  shop = undefined
})

const ORDERS = { id: 'orders', title: 'Orders', description: 'How many orders there are.', object: 'shop-order', formula: 'count()', day: 'ordered_at' }

/** What a program gets with the token, and nothing of a browser. */
async function asProgram(org: TestOrg, token: string, path: string): Promise<{ status: number; body: any }> {
  const answer = await fetch(`${stack.web}/api/v1/orgs/${org.id}/company-map${path}`, { headers: { authorization: `Bearer ${token}` } })
  return { status: answer.status, body: await answer.json() }
}
/** The dialog with a name and the permission for numbers ticked. */
async function begin(page: Page, name: string, role?: 'editor'): Promise<void> {
  const open = dialog(page, 'create-token')
  await expect(open).toBeVisible()
  // a token of the organisation has a role of its own, and a Viewer asks no database
  if (role) {
    await expect(scope(page, 'company_map:ask')).toBeDisabled()
    await open.locator('[data-create-token-role]').selectOption(role)
  }
  await open.getByLabel(words('create.name'), { exact: true }).fill(name)
  await scope(page, 'company_map:ask').check()
  await expect(number(page, 'turnover')).toBeVisible({ timeout: 30_000 })
}
/** Presses "Create token", reads the token that is shown once, and closes it. */
async function made(page: Page): Promise<string> {
  await dialog(page, 'create-token').getByRole('button', { name: words('create.submit'), exact: true }).click()
  const token = await dialog(page, 'token-reveal').locator('[data-token-reveal-value]').inputValue()
  await dialog(page, 'token-reveal').locator('[data-token-reveal-close]').click()
  await dialog(page, 'token-reveal-confirm').locator('[data-token-reveal-done]').click()
  return token
}
const mine = async (page: Page, org: TestOrg) => {
  await page.goto(`/account/api-tokens?org=${org.id}`)
  await expect(page.locator('[data-api-tokens]')).toBeVisible()
}

test('an editor makes a token for Turnover: a program gets what the database counts, and nothing else', async ({ org, browser }) => {
  await asPerson(browser, org, EDITOR, async (hers) => {
    await mine(hers, org)
    await hers.locator('[data-api-tokens-create]').click()
    await begin(hers, 'Price board')
    await expect(dialog(hers, 'create-token').locator('[data-token-numbers-count]')).toHaveAttribute('data-token-numbers-count', '0')
    // no number, no token: the field says so, and the focus is there
    await dialog(hers, 'create-token').getByRole('button', { name: words('create.submit'), exact: true }).click()
    await expect(dialog(hers, 'create-token').locator('[data-token-numbers-error]')).toHaveText(words('numbers.required'))
    await hers.locator('[data-token-numbers-search]').fill('takings of nobody')
    await expect(hers.locator('[data-token-numbers-none]')).toHaveText(words('numbers.noHit'))
    await hers.locator('[data-token-numbers-search]').fill('turn')
    await expect(number(hers, 'orders')).toHaveCount(0)
    await box(hers, 'turnover').check()
    await expect(dialog(hers, 'create-token').locator('[data-token-numbers-error]')).toHaveCount(0)
    await split(hers, 'turnover', 'shop_order.state').check()
    // the number of an order would give a line for each one: it is no choice
    await expect(number(hers, 'turnover').locator('[data-token-number-split]')).toHaveCount(1)
    await shot(hers, 'token-numbers-new', false)
    await inBothThemes(hers)
    const token = await made(hers)

    const whole = (await ask(hers.request, org, connectionId, 'Counted by hand', 'select sum(total)::text as sum from shop.orders')).rows[0]![0]
    const all = await asProgram(org, token, '/numbers/turnover/value')
    expect([all.status, Number(all.body.value), all.body.number.unit]).toEqual([200, Number(whole), 'EUR'])
    const parts = await asProgram(org, token, '/numbers/turnover/value?by=shop_order.state')
    const { rows } = await ask(hers.request, org, connectionId, 'Counted by hand', 'select state, sum(total)::text as sum from shop.orders group by 1 order by 1')
    expect(Object.fromEntries(parts.body.lines.map(({ of, value }: { of: string[]; value: string }) => [of[0], Number(value)]))).toEqual(Object.fromEntries(rows.map(([state, sum]) => [state, Number(sum)])))
    for (const path of ['/numbers/orders/value', '/numbers/nobody-has-this/value']) expect([path, (await asProgram(org, token, path)).body.error.details.reason]).toEqual([path, 'not_chosen'])
    for (const path of ['', '/entries/number/turnover', '/versions', '/sources']) expect([path, (await asProgram(org, token, path)).status]).toEqual([path, 403])

    // under the same name stands the largest order from now on: that is not what was agreed to
    const { revision, content } = await readEntry(hers, org, 'number/turnover')
    await platformClient(hers.request).call('companyMap.change', { params: { orgId: org.id, kind: 'number', entryId: 'turnover' }, body: { revision, content: { ...content, formula: 'max(total)' }, note: '' } })
    await asPerson(browser, org, SECOND, (theirs) => approveAll(theirs, org, ['number/turnover']))
    const grew = await asProgram(org, token, '/numbers/turnover/value')
    expect([grew.status, grew.body.error.details.reason]).toEqual([409, 'grew'])

    await hers.locator('[data-api-token-numbers]').click()
    await expect(dialog(hers, 'token-numbers').locator('[data-token-numbers-lost]')).toContainText('adds up something else than when it was chosen')
    await expect(box(hers, 'turnover')).toBeChecked()
    await expect(split(hers, 'turnover', 'shop_order.state')).toBeChecked()
    await shot(hers, 'token-numbers-grew', false)
    await dialog(hers, 'token-numbers').locator('[data-token-numbers-save]').click()
    await expect(dialog(hers, 'token-numbers')).toHaveCount(0)
    expect((await asProgram(org, token, '/numbers/turnover/value')).status).toBe(200)
  })
})

test('whoever looks after the tokens of the organisation makes one, and takes over the numbers of a colleague', async ({ page, org, browser, consoleGuard }) => {
  let token = ''
  await asPerson(browser, org, SECOND, async (theirs) => {
    await theirs.goto(`/o/${org.slug}/settings/api-tokens`)
    await theirs.locator('[data-org-tokens-create]').click()
    await begin(theirs, 'Board of the warehouse', 'editor')
    await box(theirs, 'orders').check()
    token = await made(theirs)
  })
  expect((await asProgram(org, token, '/numbers/orders/value')).status).toBe(200)
  await page.goto(`/o/${org.slug}/settings/api-tokens`)
  await page.locator('[data-org-token-numbers]').click()
  await expect(page.locator('[data-token-numbers-by]')).toContainText('When you save, the token asks in your name.')
  await box(page, 'orders').uncheck()
  await dialog(page, 'token-numbers').locator('[data-token-numbers-save]').click()
  await expect(page.locator('[data-token-numbers-error]')).toHaveText(words('numbers.required'))
  await box(page, 'turnover').check()
  await dialog(page, 'token-numbers').locator('[data-token-numbers-save]').click()
  await expect(dialog(page, 'token-numbers')).toHaveCount(0)
  expect([(await asProgram(org, token, '/numbers/orders/value')).status, (await asProgram(org, token, '/numbers/turnover/value')).status]).toEqual([403, 200])
  await page.locator('[data-org-token-numbers]').click()
  await expect(box(page, 'turnover')).toBeChecked()
  await expect(page.locator('[data-token-numbers-by]')).toHaveCount(0)

  // a colleague revokes the token while the dialog is open: nothing is saved, the dialog says why, and behind it the token is gone
  consoleGuard.allow(/status of 404/)
  await asPerson(browser, org, SECOND, async (theirs) => {
    const client = platformClient(theirs.request)
    const { items } = await client.call('orgs.apiTokens.list', { params: { orgId: org.id }, query: { limit: 10, kind: 'service' } })
    expect(items).toHaveLength(1)
    await client.call('orgs.apiTokens.revoke', { params: { orgId: org.id, tokenId: items[0]!.id } })
  })
  await box(page, 'orders').check()
  await dialog(page, 'token-numbers').locator('[data-token-numbers-save]').click()
  await expect(dialog(page, 'token-numbers').getByRole('alert')).toHaveText(words('numbers.tokenGone'))
  await expect(dialog(page, 'token-numbers').locator('[data-token-numbers-save]')).toBeDisabled()
  await dialog(page, 'token-numbers').getByRole('button', { name: en('common.close'), exact: true }).last().click()
  await expect(dialog(page, 'token-numbers')).toHaveCount(0)
  await expect(page.locator('[data-org-token-numbers]')).toHaveCount(0)
})

test('on a phone and with the keyboard; the list that does not come can be read again; and without the switch nothing of it is there', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/503|Failed to load resource/)
  await page.setViewportSize({ width: 390, height: 844 })
  let isAway = true
  await page.route('**/company-map/numbers?*', (route) => (isAway ? route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Away.', requestId: 'x' } } }) : route.fallback()))
  await mine(page, org)
  await page.locator('[data-api-tokens-create]').click()
  await dialog(page, 'create-token').getByLabel(words('create.name'), { exact: true }).fill('By hand')
  await scope(page, 'company_map:ask').check()
  const again = page.locator('[data-token-numbers]').getByRole('button', { name: en('cloud.common.retry') })
  await expect(again).toBeVisible({ timeout: 30_000 })
  isAway = false
  await again.click()
  await expect(number(page, 'turnover')).toBeVisible()
  const { wide, small } = await onPhone(page)
  expect([wide, small.filter((one) => /number/i.test(one))]).toEqual([[], []])
  await shot(page, 'token-numbers-phone', false)
  await page.locator('[data-token-numbers-search]').focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await expect(box(page, 'orders').or(box(page, 'turnover')).and(page.locator(':checked'))).toHaveCount(1)
  await page.keyboard.press('Escape')

  await setCompanyMap(page, org, false)
  await mine(page, org)
  await page.locator('[data-api-tokens-create]').click()
  await expect(scope(page, 'org:read')).toBeVisible()
  await expect(dialog(page, 'create-token').locator('[data-create-token-scope^="company_map"]')).toHaveCount(0)
})
