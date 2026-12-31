/** Forms and the own cases on the pages for employees (#1986), and how these pages look: the name, the colour and the sign of a company. */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'
import { invoice, read } from './support/talk.ts'
import { atWork, fits, heightOf, leadsOnlyToWork, WIDTHS } from './support/work.ts'

const AREA = 'desk-three'
const main = (page: Page): Locator => page.getByRole('main')
const unique = (start: string): string => `${start} ${crypto.randomUUID().slice(0, 8)}`
async function send(page: Page, name: string, days = '2'): Promise<void> {
  await main(page).getByLabel('What it is for').fill(name)
  await main(page).getByLabel('How many days').fill(days)
  await settled(page)
  await main(page).getByRole('button', { name: 'Send', exact: true }).click()
}

for (const width of WIDTHS) {
  test(`a form at ${width} pixels, the case that it begins, and what came of it`, async ({ bench, browser }) => {
    const context = await browser.newContext({ viewport: { width, height: heightOf(width) }, locale: 'en-GB', ...(width < 600 && { hasTouch: true, isMobile: true }) })
    const { page } = await atWork(bench, context, { area: AREA, isTwo: true, withForms: true, path: 'cases' })
    await expect(main(page)).toContainText('There is no case in your name yet. A case begins when you send a form.')
    await expect(page.getByRole('searchbox')).toHaveCount(0)
    await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Forms' }).click()
    // the other start of this workflow is not for employees, and nothing says that it is there
    await expect(main(page).getByRole('listitem')).toHaveCount(1)
    await expect(main(page)).not.toContainText('For somebody else')
    await expectAccessible(page)
    await main(page).getByRole('link', { name: 'Ask for time off' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Ask for time off' })).toBeVisible()
    await expect(main(page)).toContainText('This is done in your name, and with your rights.')
    await expectAccessible(page)
    await fits(page)
    const name = unique('A wedding')
    await send(page, name, '31')
    await expect(main(page).getByLabel('How many days')).toHaveAttribute('aria-invalid', 'true')
    await expect(main(page).getByLabel('What it is for')).toHaveValue(name)
    await send(page, name)
    await expect(page).toHaveURL(/\/cases\/[0-9a-f-]{36}$/)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    await expect(main(page)).toContainText('Waits for an answer of “finance lead”')
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectAccessible(page)
    }
    await fits(page)
    await leadsOnlyToWork(page, bench)

    // the one who is asked answers on the same pages
    const others = await browser.newContext({ viewport: { width, height: heightOf(width) }, locale: 'en-GB' })
    const olivia = await atWork(bench, others, { area: AREA, name: 'Olivia', roles: ['finance-lead'], path: 'cases' })
    await main(olivia.page).getByRole('listitem').filter({ hasText: name }).getByRole('link').click()
    await expect(olivia.page).toHaveURL(/\/work\/desk-three\/cases\/asked\//)
    await main(olivia.page).getByRole('radio', { name: 'Yes' }).check()
    await expectAccessible(olivia.page)
    await fits(olivia.page)
    await leadsOnlyToWork(olivia.page, bench)
    const answer = main(olivia.page).getByRole('button', { name: 'Send the answer' })
    await read(answer)
    await answer.click()
    await expect(olivia.page).toHaveURL(/\/work\/desk-three\/cases(\/asked.*)?$/)
    await expect(main(olivia.page).getByRole('listitem').filter({ hasText: name })).toHaveCount(0)
    await others.close()

    await expect(main(page)).toContainText('Done')
    await main(page).getByRole('link', { name: 'All my cases' }).click()
    const own = main(page).getByRole('region', { name: 'Cases in your name' })
    await expect(own.getByRole('listitem')).toHaveCount(1)
    await expect(own.getByRole('listitem')).toContainText('Done')
    await own.getByRole('combobox', { name: 'State' }).selectOption({ label: 'Not over yet' })
    await own.getByRole('button', { name: 'Find' }).click()
    await expect(main(page)).toContainText('No case fits.')
    await own.getByRole('combobox', { name: 'State' }).selectOption({ label: 'All' })
    await own.getByRole('searchbox', { name: 'Name or number of the case' }).fill(name)
    await own.getByRole('button', { name: 'Find' }).click()
    await expect(own.getByRole('listitem')).toHaveCount(1)
    await context.close()
  })
}

test('a case is there for its person alone, and a form that nobody opened to them is not there', async ({ bench, context, browser }) => {
  const { page, get } = await atWork(bench, context, { area: AREA, isTwo: true, withForms: true, path: 'forms' })
  const name = unique('A move')
  await main(page).getByRole('link', { name: 'Ask for time off' }).click()
  await send(page, name)
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  const [address, run] = [page.url(), page.url().split('/').at(-1)!]
  expect((await get('runs?own=cases')).runs).toHaveLength(1)

  const others = await browser.newContext({ locale: 'en-GB' })
  const tom = await atWork(bench, others, { area: AREA, name: 'Tom', path: 'cases' })
  await expect(main(tom.page)).toContainText('There is no case in your name yet.')
  await tom.page.goto(address)
  await expect(main(tom.page)).toContainText('This does not exist, or you may not see it.')
  await expect(tom.page.locator('body')).not.toContainText(name)
  expect((await others.request.get(`${bench.address}/api/v1/areas/${AREA}/runs/${run}`)).status()).toBe(404)
  await tom.page.goto(`${bench.address}/work/${AREA}/forms/holiday.time-off.for-somebody`)
  await expect(main(tom.page)).not.toContainText('What it is for')
  await expect(main(tom.page)).toContainText(/There is no such page|does not exist/)
  await others.close()

  // somebody of the other area hears of neither
  const strangers = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(strangers, 'Greta', { 'desk-four': ['employee'] })
  for (const path of [`runs/${run}`, 'work', 'chat-agents', 'conversations', 'inbox']) expect((await strangers.request.get(`${bench.address}/api/v1/areas/${AREA}/${path}`)).status()).toBe(404)
  await strangers.close()
})

test('a form that is sent twice begins one case, and what was written stays when the session is over', async ({ bench, context }) => {
  const { page, get } = await atWork(bench, context, { area: AREA, isTwo: true, withForms: true, path: 'forms/holiday.time-off.by-hand' })
  const name = unique('A dentist')
  await main(page).getByLabel('What it is for').fill(name)
  await main(page).getByLabel('How many days').fill('1')
  await settled(page)
  const signIn = await signInEnds(context)
  const button = main(page).getByRole('button', { name: 'Send', exact: true })
  await button.click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeHidden()
  await expect(main(page).getByLabel('What it is for')).toHaveValue(name)
  await button.dblclick()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  expect((await get('runs?own=cases')).runs).toHaveLength(1)
})

test('what waits for the person stands above their cases, with what it is about, and a yes there books it once', async ({ bench, context }) => {
  const number = invoice()
  const { page } = await atWork(bench, context, { area: 'desk-five', path: 'chat', invoices: { [number]: '12.50' } })
  const field = page.getByRole('textbox', { name: /^Write to/ })
  await field.fill(`Please pay 12.50 back for ${number}.`)
  await field.press('Enter')
  await expect(main(page).getByRole('region', { name: 'Book a refund: EUR 12.50' })).toBeVisible()
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'My cases' }).click()
  const waits = main(page).getByRole('region', { name: 'Waits for you' }).getByRole('listitem').filter({ hasText: 'EUR 12.50' })
  await expect(waits).toContainText('A conversation with an agent')
  await waits.getByRole('link').click()
  await expect(main(page)).toContainText(number)
  // its case is the conversation
  await main(page).getByRole('link', { name: 'A conversation with an agent' }).click()
  await expect(page).toHaveURL(/\/work\/desk-five\/chat\/[0-9a-f-]{36}$/)
  await expect(main(page).getByRole('region', { name: 'Book a refund: EUR 12.50' })).toBeVisible()
  await page.goBack()
  const yes = main(page).getByRole('button', { name: 'Book a refund: EUR 12.50' })
  await read(yes)
  await yes.dblclick()
  await expect(page).toHaveURL(/\/work\/desk-five\/cases/)
  await expect.poll(async () => (await bench.tell('booked', { invoices: [number] })).refunds).toEqual([{ invoiceId: number, amount: '12.50' }])
  // a turn of a conversation is no case
  await page.goto(`${bench.address}/work/desk-five/cases`)
  await expect(main(page)).toContainText('There is no case in your name yet.')
})

test('an administrator gives these pages a name, a colour and a sign, and employees see them, in both languages', async ({ bench, context, browser }) => {
  await bench.tell('helpDesk', { area: 'desk-six' })
  await bench.signInAs(context, 'Ada', { 'desk-six': ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/desk-six/overview`)
  const look = page.getByRole('region', { name: 'Pages for employees' })
  await look.getByRole('textbox', { name: 'Name', exact: true }).fill('x'.repeat(61))
  await look.getByRole('textbox', { name: 'Colour', exact: true }).fill('red')
  await look.getByRole('button', { name: 'Save' }).click()
  await expect(look.getByRole('textbox', { name: 'Name', exact: true })).toBeFocused()
  await expect(look).toContainText('This is too long. At most 60 characters fit.')
  await expect(look).toContainText('This is no colour.')
  await look.getByRole('textbox', { name: 'Name', exact: true }).fill('Acme <b>helps</b>')
  await look.getByRole('textbox', { name: 'Colour', exact: true }).fill('#FFD400')
  await look.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('no picture') })
  await expect(look).toContainText('This file is no picture that can be shown here.')
  const drawing = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="#333"/></svg>'
  await look.locator('input[type=file]').setInputFiles({ name: 'sign.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(drawing) })
  await expect(look.getByRole('button', { name: 'Remove the picture' })).toBeVisible()
  await look.getByRole('textbox', { name: 'Whom to ask' }).fill('it-help@acme.test')
  await look.getByRole('textbox', { name: 'German' }).fill('Die IT betreibt diese Seiten.\nSie hebt nichts länger auf als nötig.')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await look.getByRole('button', { name: 'Save' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('listitem')).toHaveCount(5)
  await expect(dialog).toContainText('Sign: a picture, before nothing')
  await dialog.getByRole('textbox').fill('Our own look')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(look).toContainText('Saved. It holds within five seconds.')

  const theirs = await browser.newContext({ locale: 'de-DE' })
  await bench.signInAs(theirs, 'Mia', { 'desk-six': ['visitor'] })
  const mia = await theirs.newPage()
  await expect(async () => {
    await mia.goto(`${bench.address}/`)
    await expect(mia.getByRole('banner')).toContainText('Acme <b>helps</b>', { timeout: 1000 })
  }).toPass({ timeout: 10_000 })
  await expect(mia.getByRole('banner').locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/)
  // the colour of the company is that of the page, and not only of the picture before it was saved
  await expect.poll(() => mia.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent-raw').trim().toLowerCase())).toBe('#ffd400')
  await expect(main(mia)).toContainText('Fragen Sie hier nach einem: it-help@acme.test')
  // yellow can be read too: what has words on it gets dark ones
  for (const colorScheme of ['dark', 'light'] as const) {
    await mia.emulateMedia({ colorScheme })
    await expectAccessible(mia)
  }
  await theirs.close()

  // the page with all changes shows no letters of the picture
  await page.goto(`${bench.address}/areas/desk-six/changes`)
  await expect(main(page)).toContainText('Our own look')
  await expect(main(page)).not.toContainText('iVBORw0KGgo')
})

test('an employee who owns an approved document is told that it needs them, and gets to it. Nobody else is told, and a page without one asks for nothing', async ({ bench, browser }) => {
  const document = (title: string, state: string, mayApprove: boolean) => ({
    connection: 'handbook', page: title, title, address: `https://handbook.example.com/${title}`, version: '1.0', owner: 'employee', from: '2026-01-01', until: '2027-01-01', holdsFor: {}, note: null,
    approvedBy: { id: 'somebody', name: 'Somebody' }, approvedAt: '2026-01-01T08:00:00.000Z', state, newerVersion: state === 'newer' ? '2.0' : null, newerAt: null, mayApprove, mayWithdraw: mayApprove,
  })
  const documents = (page: Page, pages: object[]) => page.route('**/api/v1/areas/desk-three/pages', (route) => route.fulfill({ json: { pages, connections: [], owners: ['employee'] } }))
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-GB' })
  const { page } = await atWork(bench, context, { area: AREA, isTwo: true, withForms: true, path: 'cases' })
  const needs = main(page).getByRole('link', { name: '2 approved documents need you: they have a new version, or their last day is near or over' })
  await expect(page.getByRole('heading', { level: 1, name: 'My cases' })).toBeVisible()
  await expect(needs).toHaveCount(0)
  await documents(page, [document('returns', 'newer', true), document('warranty', 'ends', true), document('travel', 'used', true), document('of-others', 'over', false)])
  for (const path of ['cases', 'cases/asked']) {
    await page.goto(`${bench.address}/work/${AREA}/${path}`)
    await expect(needs).toBeVisible()
    await expectAccessible(page)
    await fits(page)
  }
  await needs.press('Enter')
  await expect(page).toHaveURL(`${bench.address}/areas/${AREA}/pages`)
  await expect(page.getByRole('heading', { level: 1, name: 'Approved documents' })).toBeVisible()
  await context.close()

  // whoever looks after the area reads it in the inbox of the Console, and here sees what an employee sees
  const others = await browser.newContext({ locale: 'en-GB' })
  const olga = await atWork(bench, others, { area: AREA, name: 'Olga', roles: ['operator'], path: 'cases' })
  await documents(olga.page, [document('returns', 'newer', true)])
  await olga.page.reload()
  await expect(olga.page.getByRole('heading', { level: 1, name: 'My cases' })).toBeVisible()
  await expect(main(olga.page).getByText('approved document')).toHaveCount(0)
  await olga.page.goto(`${bench.address}/areas/${AREA}/inbox`)
  await expect(main(olga.page).getByRole('link', { name: '1 approved document needs you: it has a new version, or its last day is near or over' })).toBeVisible()
  await others.close()
})
