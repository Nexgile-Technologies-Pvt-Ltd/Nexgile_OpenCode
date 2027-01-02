/**
 * Is this the test or the real thing (#2215)? An area that the settings call one for tests (`forTests`) says so on each of its pages, in the title of the window,
 * in its emails, and to people outside the company. In an area for real work no word of it stands anywhere.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

/** `rehearsal` has the setting, and as many parts as the two others together. */
const [TRIES, REAL, REAL_WITH_CHATS] = ['rehearsal', 'envoy', 'kiosk']
const PHONE = { width: 390, height: 844 }
const NOT_REAL = 'This area is for tests, not for real work.'
const ROLES = ['administrator', 'operator', 'approver', 'employee']
const mark = (page: Page) => page.locator('header').getByText('Test area', { exact: true })
const visitor = async (context: BrowserContext, bench: Bench): Promise<Page> => {
  await bench.signInAs(context, 'Tessa Tries', { [TRIES]: ROLES, [REAL]: ROLES, [REAL_WITH_CHATS]: ROLES })
  return await context.newPage()
}

test('each page of an area for tests says so beside its name and in the title of the window, and none of an area for real work does', async ({ context, bench }) => {
  const page = await visitor(context, bench)
  await page.goto(`${bench.address}/areas/${TRIES}/inbox`)
  await expect(mark(page)).toBeVisible()
  await expect(mark(page).locator('..')).toHaveAttribute('title', NOT_REAL)
  await expect(page).toHaveTitle(/^Test: .+ · Nexgile Console$/)
  await expectAccessible(page)
  const choice = page.getByLabel('Area', { exact: true })
  await expect(choice.locator('option')).toHaveText(['Envoy', 'Kiosk', 'Rehearsal (Test area)'])

  await choice.selectOption('Envoy')
  await expect(page).toHaveURL(new RegExp(`/areas/${REAL}/inbox`))
  await expect(page).toHaveTitle(/^(?!Test).+ · Nexgile Console$/)
  await expect(mark(page)).toHaveCount(0)

  // the pages for employees have a frame of their own
  await page.goto(`${bench.address}/work/${TRIES}/cases`)
  await expect(mark(page)).toBeVisible()
  await expect(page).toHaveTitle(/^Test: .+ · Rehearsal$/)
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await expect(mark(page)).toBeVisible()
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(page.locator('header').getByText('Testbereich', { exact: true })).toBeVisible()
  await fits(page)
  await page.goto(`${bench.address}/work/${REAL_WITH_CHATS}/cases`)
  await expect(page.getByRole('main')).toBeVisible()
  await expect(page.locator('header').getByText('Testbereich', { exact: true })).toHaveCount(0)
})

test('whoever decides or answers reads it beside the button too, and in the email that called them', async ({ browser, bench }) => {
  for (const area of [TRIES, REAL]) {
    const email = `tessa-${crypto.randomUUID().slice(0, 8)}@acme.test`
    const context = await browser.newContext()
    await bench.signInAs(context, 'Tessa Tries', { [area]: ['approver'] }, { email })
    const page = await context.newPage()
    const [approval, question] = [await bench.tell('ask', { area, role: 'approver', title: 'Send the letter', amount: null }), await bench.tell('question', { area, role: 'approver' })]
    const words = area === TRIES ? 1 : 0
    for (const { id } of [approval, question]) {
      await page.goto(`${bench.address}/areas/${area}/inbox/${id}`)
      await expect(page.getByRole('main').getByRole('button').first()).toBeVisible()
      await expect(page.getByRole('main').getByText(NOT_REAL)).toHaveCount(words)
    }
    await expectAccessible(page)
    const { text } = await bench.tell('mail', { to: email, words: 'waits for you' })
    expect(text).toMatch(area === TRIES ? /^Subject: Test: Rehearsal: /m : /^Subject: Envoy: /m)
    expect(text.includes('This comes from an area for tests, not from the real work.')).toBe(area === TRIES)
    await context.close()
  }
})

test('where nothing says that the system behind an approval is one for tests too, nobody reads that it is no real work', async ({ browser, bench }) => {
  const REAL_SYSTEM = 'This area is for tests. But nothing says that the system behind “ledgerly” is one for tests too: after a yes it can happen for real.'
  for (const area of [TRIES, REAL]) {
    const context = await browser.newContext({ viewport: PHONE, hasTouch: true })
    await bench.signInAs(context, 'Tessa Tries', { [area]: ['approver'] })
    const page = await context.newPage()
    const { id } = await bench.tell('ask', { area, role: 'approver', isOfRefund: true })
    // in the settings of both, the connection "ledgerly" has no `test: true`
    await page.goto(`${bench.address}/areas/${area}/inbox/${id}`)
    await expect(page.getByRole('main').getByRole('button', { name: 'No, with a reason' })).toBeVisible()
    await expect(page.getByRole('main').getByText(REAL_SYSTEM)).toHaveCount(area === TRIES ? 1 : 0)
    await expect(page.getByRole('main').getByText(NOT_REAL)).toHaveCount(0)
    await expectAccessible(page)
    await fits(page)
    await context.close()
  }
})

/** A workflow that pays money back in the system of finance, which a person starts by hand and the clock each night, and one that only looks there. */
const tool = (id: string, title: string, more: string): string => `id: ${id}\ntitle: ${title}\nconnection: ledgerly\ninput: { type: object, properties: { order: { type: string, maxLength: 40 } }, required: [order] }\n${more}\nstate: approved\nsource: { kind: code, ref: ledgerly }\nowner: role:shop-lead\nvalid: { from: 2026-01-01, until: null }\n`
const flow = (id: string, title: string, step: string): string => `id: ${id}\ntitle: ${title}\ntime_zone: Europe/Berlin\ncase: { key: "\${input.order}" }\ntriggers:\n  - { id: by-hand, kind: manual }\n  - { id: nightly, kind: schedule, title: "${title} each night", cron: "30 2 * * *", case_key: "\${run.id}", input: { order: "1" } }\ninput: { type: object, properties: { order: { type: string, maxLength: 40, title: Order } }, required: [order] }\nsteps:\n  - { ${step}, with: { order: "\${input.order}" } }\n  - { id: over, title: Over, kind: end, result: taken }\ndeadline: 1d\n`
const PAYS = {
  'workflows/pays.yaml': flow('pays', 'Pay back', 'id: pay, title: Pay, kind: action, action: pay-back, on_failure: stop'),
  'workflows/looks.yaml': flow('looks', 'Look it up', 'id: look, title: Look, kind: read, read: payment'),
  'policies/payments.cedar': 'permit (principal == Workflow::"pays", action == Action::"pay-back", resource);\npermit (principal == Workflow::"looks", action == Action::"payment", resource);\n',
  'connections.yaml': 'connections:\n  ledgerly: { kind: http, access: itself }\n',
  'ontology/objects/order.yaml': 'id: order\ntitle: Order\ndescription: What a customer has ordered.\nkey: [order]\nfields: { order: { type: string } }\nstate: approved\nsource: { kind: code, ref: ledgerly }\nowner: role:shop-lead\nvalid: { from: 2026-01-01, until: null }\n',
  'ontology/reads/payment.yaml': tool('payment', 'Look at a payment', 'call: { method: GET, path: /payments }\noutput: { type: object, properties: { state: { type: string, enum: [none, paid] } }, required: [state] }'),
  'ontology/actions/pay-back.yaml': tool('pay-back', 'Pay money back', 'object: order\ncall: { method: POST, path: /payments }\noutput: { type: object, properties: {} }\neffect: final\nundo: null\nkey: ["${input.order}"]\nkey_sent_as: { header: Idempotency-Key }\ncheck: { read: payment, expect: "${output.state} == \'paid\'" }\nlimit: { count_of: actions, max: 9, per: day, for: area }\napproval: { when: never, reason: It is small }'),
}

test('whoever starts something, by hand or ahead of its schedule, reads when it can change something in a system that nobody has called one for tests', async ({ context, bench }) => {
  const page = await visitor(context, bench)
  const main = page.getByRole('main')
  const real = /can change something in the system behind “ledgerly”, and nothing says that it is one for tests/
  for (const area of [TRIES, REAL]) {
    await bench.tell('flows', { area, name: 'payments', files: PAYS })
    for (const [id, says] of [['pays', real], ['looks', NOT_REAL]] as const) {
      await page.goto(`${bench.address}/areas/${area}/starts/payments.${id}.by-hand`)
      await expect(main.getByRole('button', { name: 'Start the run', exact: true })).toBeVisible()
      await expect(main.getByText(says)).toHaveCount(area === TRIES ? 1 : 0)
      await expect(main.getByText(/for tests/)).toHaveCount(area === TRIES ? 1 : 0)
    }
  }
  await page.setViewportSize(PHONE)
  await page.goto(`${bench.address}/areas/${TRIES}/starts/payments.pays.by-hand`)
  await expect(main.getByText(real)).toBeVisible()
  await expectAccessible(page)
  await fits(page)
  await page.goto(`${bench.address}/areas/${TRIES}/starts/clock`)
  for (const [title, says] of [['Pay back each night', real], ['Look it up each night', 'One run begins at once.']] as const) {
    await main.getByRole('button', { name: `Start now: ${title}` }).click()
    const asks = page.getByRole('dialog')
    await expect(asks.getByText(says)).toBeVisible()
    await expect(asks.getByText(/real work/)).toHaveCount(0)
    await fits(page)
    await page.keyboard.press('Escape')
    await expect(asks).toBeHidden()
  }
})

test('somebody outside the company reads it in each email and on the page behind the link', async ({ browser, bench }) => {
  for (const area of [TRIES, REAL]) {
    const email = `jonas-${crypto.randomUUID().slice(0, 8)}@weber.test`
    const asked = await bench.tell('outsider', { area, person: { email } })
    const isTest = area === TRIES
    const mail = await bench.tell('mail', { to: email, words: '/answer/' })
    expect(/^Subject: Test: /m.test(mail.text)).toBe(isTest)
    expect(mail.text.includes('This is a test. It is about nothing real.')).toBe(isTest)
    const context = await browser.newContext({ viewport: PHONE, hasTouch: true })
    const page = await context.newPage()
    const said = page.getByRole('main').getByText('This is a test. It is about nothing real.')
    await page.goto(asked.page)
    const button = page.getByRole('button', { name: 'Send me the code', exact: true })
    await expect(button).toBeVisible()
    await expect(said).toHaveCount(isTest ? 1 : 0)
    await expect(page).toHaveTitle(isTest ? /^Test: / : /^(?!Test)/)
    await page.waitForTimeout(750)
    await button.click()
    const code = await bench.tell('mail', { to: email, words: 'Your code is' })
    expect(/^Subject: Test: /m.test(code.text)).toBe(isTest)
    await page.getByLabel('The code from the email').fill(/\b(\d{3} \d{3})\b/.exec(code.text)![1]!)
    await page.waitForTimeout(750)
    await page.getByRole('button', { name: 'Open the page', exact: true }).click()
    await expect(page.getByText('The page is open')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: /Jonas/ })).toBeVisible()
    await expect(said).toHaveCount(isTest ? 1 : 0)
    // of areas they have never heard
    await expect(page.locator('body')).not.toContainText(/area for tests|This area/)
    await expectAccessible(page)
    await fits(page)
    await context.close()
  }
})

test('a visitor without an account reads it before their first word', async ({ page, bench }) => {
  for (const area of [TRIES, REAL_WITH_CHATS]) {
    await bench.tell('publicAgent', { area, state: 'open' })
    await page.goto(`${bench.address}/talk/${area}/help`)
    await expect(page.getByLabel('Your message')).toBeVisible()
    await expect(page.getByText('This is a test. It is about nothing real.')).toHaveCount(area === TRIES ? 1 : 0)
    await expect(page).toHaveTitle(area === TRIES ? 'Test: Help for the shop' : 'Help for the shop')
    await expectAccessible(page)
  }
})
