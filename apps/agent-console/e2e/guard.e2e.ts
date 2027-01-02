/** Guardrails as a service (GRD-6): the page under "For programs", its policies with their versions, and the record of what programs asked. */
import type { Locator, Page } from '@playwright/test'
import { GUARD_EXAMPLE_KINDS, guardExample, guardInFront, PROGRAM_LIBRARIES, PROGRAM_LIBRARY_NAMES } from '@nexgile/agent-spec/program-libraries'
import { FULL } from '../src/guard/__tests__/drafts.ts'
import { FIRST_DRAFT, valueOf } from '../src/guard/form.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits } from './support/fits.ts'
import { saidIn } from './support/said.ts'
import { signInEnds } from './support/sign-in-ends.ts'

const main = (page: Page): Locator => page.getByRole('main')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const card = (page: Page, name: string | RegExp): Locator => main(page).getByRole('region', { name, exact: true })
const open = (page: Page, bench: Bench, area: string, rest = ''): Promise<unknown> => page.goto(`${bench.address}/areas/${area}/programs/guard${rest}`)
const press = (page: Page, name: string): Promise<void> => main(page).getByRole('button', { name, exact: true }).click()
/** A person reads a page before they press something there (`use-send.ts`). */
const read = (page: Page): Promise<void> => page.waitForTimeout(750)

const REASON = 'Reason, for the record'
async function keep(page: Page, button: string, reason: string): Promise<void> {
  await press(page, button)
  await dialog(page).getByLabel(REASON).fill(reason)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
}
/** What a program of the area asks, with a key of its own. */
const asks = async (bench: Bench, area: string, headers: Record<string, string>, body: object): Promise<{ status: number; answer: any }> => {
  const response = await fetch(`${bench.address}/api/v1/areas/${area}/guard`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: response.status, answer: await response.json() }
}
const SHOP = {
  title: 'Shop chat', rules: { data: [{ kinds: ['name', 'iban', 'card'], then: 'hide' }], orders_wait: true }, tools: [{ tool: 'pay', value: 'amount', moreThan: '1000', then: 'ask', reason: 'More than 1,000 EUR.' }],
}
/** A policy as an administrator makes it, without the pages. */
async function made(page: Page, bench: Bench, area: string, name: string, value: object, replaces: number | null = null): Promise<void> {
  const answer = await page.request.put(`${bench.address}/api/v1/areas/${area}/settings/guards.${name}`, { headers: { origin: new URL(bench.address).origin }, data: { value, replaces, reason: 'For the chat of the shop.' } })
  expect(await answer.json()).toMatchObject({ state: 'changed' })
}

test('from an empty area to a policy that a program asks with, a second version, and the record of it, with the keyboard alone', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { gauntlet: ['administrator'] })
  await page.goto(`${bench.address}/areas/gauntlet/programs`)
  await main(page).getByRole('link', { name: 'Guardrails as a service' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Guardrails as a service' })).toBeFocused()
  await expect(card(page, 'Policies of this area')).toContainText('No policy yet')
  await expect(card(page, 'Used today')).toContainText('No program has asked today.')
  // without a policy there is nothing to try
  await expect(main(page).getByRole('button', { name: 'Try it' })).toHaveCount(0)
  await expectAccessible(page)

  await main(page).getByRole('link', { name: 'New policy' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'New policy' })).toBeFocused()
  await main(page).getByRole('button', { name: 'Keep the policy' }).press('Enter')
  await expect(main(page).getByLabel('Name in the request')).toBeFocused()
  await expect(main(page)).toContainText('Give it a name.')
  await page.keyboard.type('shop')
  await main(page).getByLabel('Title', { exact: true }).fill('Shop chat')
  await main(page).getByRole('button', { name: 'Add a rule for a tool' }).press('Enter')
  await expect(main(page).getByLabel('Tool', { exact: true })).toBeFocused()
  await page.keyboard.type('pay')
  await main(page).getByRole('button', { name: 'Keep the policy' }).press('Enter')
  await expect(main(page).getByLabel('Value', { exact: true })).toBeFocused()
  await page.keyboard.type('amount')
  // a thousand for one person, and one for another: nothing is saved before somebody has said which
  await main(page).getByLabel('This number').fill('1.000')
  await main(page).getByRole('button', { name: 'Keep the policy' }).press('Enter')
  await expect(main(page).getByLabel('This number')).toBeFocused()
  await expect(main(page).getByLabel('This number')).toHaveAccessibleDescription(/This can be read in two ways\./)
  await main(page).getByLabel('This number').fill('1000')
  await main(page).getByLabel('Sentence for the person').fill('More than 1,000 EUR.')
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Keep the policy' }).press('Enter')
  await dialog(page).getByLabel(REASON).fill('For the chat of the shop.')
  await dialog(page).getByRole('button', { name: 'Keep it' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Policy Shop chat' })).toBeFocused()
  await expect(saidIn(main(page))).toContainText('The policy is there.')
  await expect(main(page)).toContainText('pay: amount is more than 1,000')
  await expect(card(page, 'Versions')).toContainText('For the chat of the shop.')
  await expectAccessible(page)

  // a program asks with it
  const { id, headers } = await bench.tell('guardKey', { area: 'gauntlet' })
  const payment = { kind: 'tool_call', policies: ['shop'], tool: { name: 'pay', values: { amount: 4800, to: 'AT61 1904 3002 3457 3201' } } }
  await expect.poll(async () => (await asks(bench, 'gauntlet', headers, payment)).status, { timeout: 15_000 }).toBe(200)
  expect((await asks(bench, 'gauntlet', headers, payment)).answer).toMatchObject({ result: 'ask_a_person', ask: { question: 'More than 1,000 EUR.' }, policies: ['shop@1'] })
  expect((await asks(bench, 'gauntlet', headers, { kind: 'prompt', policies: ['shop'], text: 'I am Kim Schneider, and where is my money?' })).answer).toMatchObject({ result: 'changed', text: expect.stringMatching(/^I am \[person 1 \w+\], and/) })

  // the next version
  await main(page).getByRole('link', { name: 'Change', exact: true }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Change a policy' })).toBeFocused()
  await expect(main(page).getByLabel('This number')).toHaveValue('1000')
  await main(page).getByLabel('Names of people').selectOption('refuse')
  await main(page).getByRole('button', { name: 'Keep as the next version' }).press('Enter')
  await dialog(page).getByLabel(REASON).fill('No names at all.')
  await dialog(page).getByRole('button', { name: 'Keep it' }).press('Enter')
  await expect(saidIn(main(page))).toContainText('The new version is there')
  await expect(card(page, 'Versions').getByRole('row')).toHaveCount(3)
  const named = { kind: 'prompt', text: 'I am Kim Schneider.' }
  await expect.poll(async () => (await asks(bench, 'gauntlet', headers, { ...named, policies: ['shop'] })).answer.result, { timeout: 15_000 }).toBe('blocked')
  // whoever names the first version goes on with it
  expect((await asks(bench, 'gauntlet', headers, { ...named, policies: ['shop@1'] })).answer.result).toBe('changed')
  await card(page, 'Versions').getByRole('link', { name: 'Version 1' }).press('Enter')
  await expect(main(page)).toContainText('Version 1, not the newest one')

  // the record
  await main(page).getByRole('link', { name: 'Calls with this policy' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Questions of programs' })).toBeFocused()
  const calls = main(page).getByRole('table', { name: 'Each call' })
  await expect(calls).toContainText('Shop chat')
  await expect(calls).toContainText('A rule for tools of “shop”: 1')
  await expect(calls).toContainText('Account numbers (IBAN): 1')
  await expect(main(page)).not.toContainText('Schneider')
  await expect(main(page)).not.toContainText('AT61')
  await expectAccessible(page)
  await main(page).getByLabel('Result').selectOption('blocked')
  await main(page).getByRole('button', { name: 'Find' }).press('Enter')
  await expect(calls.getByRole('row').nth(1)).toContainText('blocked')
  await expect(calls).not.toContainText('ask a person')
  await main(page).getByRole('link', { name: 'Guardrails as a service' }).press('Enter')
  await expect(card(page, 'Used today by “Shop chat”')).toContainText('Calls')
  expect(id).not.toBe('')

  // and it goes away
  await card(page, 'Policies of this area').getByRole('link', { name: 'Shop chat' }).press('Enter')
  await main(page).getByRole('button', { name: 'Take it away' }).press('Enter')
  await dialog(page).getByLabel(REASON).fill('The chat is closed.')
  await dialog(page).getByRole('button', { name: 'Take the policy away' }).press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Guardrails as a service' })).toBeVisible()
  await expect(saidIn(main(page)).first()).toContainText('The policy is gone.')
  await expect.poll(async () => (await asks(bench, 'gauntlet', headers, { ...named, policies: ['shop'] })).status, { timeout: 15_000 }).toBe(400)
})

test('ready code for each kind and language, and “Try it” sends the request that stands there', async ({ page, context, bench }) => {
  await allowClipboard(context)
  await bench.signInAs(context, 'Bodo Builder', { gorget: ['builder'] })
  await page.goto(bench.address)
  const admin = await context.browser()!.newContext()
  await bench.signInAs(admin, 'Adam Admin', { gorget: ['administrator'] })
  const other = await admin.newPage()
  await other.goto(bench.address)
  await made(other, bench, 'gorget', 'shop', SHOP)
  await made(other, bench, 'gorget', 'a-first-one', { rules: { data: [{ kinds: ['email'], then: 'refuse' }] } })
  await admin.close()

  await open(page, bench, 'gorget')
  // a builder looks after nothing else on "For programs", and changes no policy
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'For programs' })).toHaveAttribute('aria-current', 'page')
  await expect(main(page).getByRole('link', { name: 'New policy' })).toHaveCount(0)
  const ask = card(page, 'How a program asks')
  await ask.getByLabel('Policy in the request').selectOption({ label: 'Policy “shop”, version 1' })
  const of = { area: 'gorget', policy: 'shop', address: bench.address }
  const NAMES = { prompt: 'A prompt', tool_call: 'A tool call', tool_answer: 'An answer of a tool', reply: 'A reply' }
  await expect(ask.getByRole('group', { name: 'The request in cURL' })).toHaveText(guardExample('curl', 'prompt', of).trimEnd())
  await ask.getByRole('button', { name: 'Copy' }).click()
  await expect(ask).toContainText('Copied.')
  expect(await pasted(page)).toBe(guardExample('curl', 'prompt', of).trimEnd())
  await read(page)

  await ask.getByRole('button', { name: 'Try it' }).click()
  const answer = ask.getByRole('group', { name: 'What has just come back' })
  await expect(answer).toContainText('"result": "changed"')
  await expect(answer).toContainText(/My name is \[person 1 \w+\], IBAN \[iban 1 \w+\]\./)
  await expect(answer).toContainText('"policies": ["shop@1"]')
  // which person it was, a builder does not see
  await expect(card(page, 'Used today by “People of the area”')).toBeVisible()

  for (const kind of GUARD_EXAMPLE_KINDS) {
    await ask.getByRole('radio', { name: NAMES[kind] }).check()
    for (const language of PROGRAM_LIBRARIES) {
      await ask.getByRole('radio', { name: PROGRAM_LIBRARY_NAMES[language], exact: true }).check()
      await expect(ask.getByRole('group', { name: `The request in ${PROGRAM_LIBRARY_NAMES[language]}` })).toHaveText(guardExample(language, kind, of).trimEnd())
    }
  }
  // the kind and the language stand in the address, for a link
  await page.reload()
  await expect(ask.getByRole('radio', { name: 'A reply' })).toBeChecked()
  await expect(ask.getByRole('radio', { name: 'C#' })).toBeChecked()
  await read(page)
  await ask.getByRole('button', { name: 'Try it' }).click()
  await expect(answer).toContainText('"text": "Dear Kim Schneider, your money is on its way."')
  await ask.getByRole('radio', { name: 'A tool call' }).check()
  await read(page)
  await ask.getByRole('button', { name: 'Try it' }).click()
  await expect(answer).toContainText('"question":"More than 1,000 EUR."')

  await ask.getByRole('button', { name: 'In front of a model' }).click()
  await expect(ask.getByRole('group', { name: 'In front of a model' })).toHaveText(guardInFront(of).trimEnd())
  await expect(ask).toContainText('http://127.0.0.1:8787/v1')
  await expectAccessible(page)
})

test('what one policy says in every field comes back in the form, and what has no field is written as text', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { greave: ['administrator'] })
  await open(page, bench, 'greave', '/new')
  await main(page).getByLabel('Name in the request').fill('front-desk')
  await main(page).getByLabel('Threats', { exact: true }).selectOption('refuse')
  await main(page).getByLabel('Threats, from which level on').selectOption('medium')
  await press(page, 'Add own words')
  await main(page).getByLabel('Name', { exact: true }).fill('Projects')
  await main(page).getByLabel('Words', { exact: true }).fill('Bluebird\nRed Kite')
  await main(page).getByRole('radio', { name: /^With the program, locked/ }).check()
  await main(page).getByLabel('For how long').fill('2')
  await main(page).getByLabel('Unit of the time').selectOption('hours')
  await main(page).getByLabel('Questions in a minute from one key').fill('600')
  // what is written stays while somebody looks at another page
  await main(page).getByRole('link', { name: 'Guardrails as a service' }).click()
  await main(page).getByRole('link', { name: 'New policy' }).click()
  await expect(main(page).getByLabel('Words', { exact: true })).toHaveValue('Bluebird\nRed Kite')
  await keep(page, 'Keep the policy', 'For the front desk.')
  await expect(main(page)).toContainText('They can be put back for 2 hours.')
  await expect(main(page)).toContainText('A key may ask 600 times in a minute with it.')
  await expect(main(page)).toContainText('Threats: from “medium”')

  await main(page).getByRole('link', { name: 'Change', exact: true }).click()
  await expect(main(page).getByLabel('For how long')).toHaveValue('2')
  await press(page, 'Write it as text')
  const text = main(page).getByLabel('The policy as text')
  const value = JSON.parse(await text.inputValue())
  expect(value).toMatchObject({ map: { kept: 'program', minutes: 120 }, perMinute: 600, rules: { own: [{ name: 'Projects', words: ['Bluebird', 'Red Kite'], then: 'hide' }], harm: [{ kinds: ['threats'], level: 'medium', then: 'refuse' }] } })
  await text.fill('{')
  await press(page, 'Keep as the next version')
  await expect(main(page)).toContainText('This is no JSON object.')
  await expect(text).toBeFocused()
  value.rules.data = [...value.rules.data.filter(({ then }: { then: string }) => then !== 'hide'), { kinds: ['iban'], places: ['to_model'], then: 'hide' }]
  await text.fill(JSON.stringify(value, null, 2))
  await press(page, 'Back to the fields')
  await expect(main(page)).toContainText('Something in this text has no field')
  // what only the Runtime can say of it stands in the dialog
  await text.fill(JSON.stringify({ ...value, tools: [{ tool: 'pay', then: 'maybe' }] }))
  await keep(page, 'Keep as the next version', 'Fewer kinds.')
  await expect(dialog(page).getByRole('alert')).toContainText('tools.0.then')
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await text.fill(JSON.stringify(value, null, 2))
  await keep(page, 'Keep as the next version', 'Fewer kinds.')
  // it hides less than before, so somebody else has to agree
  await expect(saidIn(main(page))).toContainText('It waits for another administrator. Nothing has changed yet.')
  await expect(main(page).getByRole('link', { name: 'A change of this policy waits for another administrator' })).toBeVisible()
  await expect(card(page, 'Versions').getByRole('row')).toHaveCount(2)
  await expectAccessible(page)
})

test('the Runtime takes what the form makes of every field, and of none', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { cuisse: ['administrator'] })
  for (const [name, draft] of [['every-field', FULL], ['no-field', FIRST_DRAFT]] as const) {
    const written = valueOf(draft)
    if (!('value' in written)) throw new Error(JSON.stringify(written))
    await made(page, bench, 'cuisse', name, written.value)
  }
})

test('two administrators at once: the second one is told, and nothing is overwritten in silence', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { vambrace: ['administrator'] })
  await page.goto(bench.address)
  await made(page, bench, 'vambrace', 'shop', SHOP)
  await open(page, bench, 'vambrace', '/policies/shop/change')
  await main(page).getByLabel('Email addresses').selectOption('hide')
  const second = await context.newPage()
  await open(second, bench, 'vambrace', '/policies/shop/change')
  await second.getByLabel('Phone numbers').selectOption('hide')
  await keep(second, 'Keep as the next version', 'No phone numbers.')
  await expect(card(second, 'Versions').getByRole('row')).toHaveCount(3)

  await keep(page, 'Keep as the next version', 'No email addresses.')
  await expect(dialog(page).getByRole('alert')).toContainText(/Somebody|changed/)
  await expect(card(page, 'Versions')).toHaveCount(0)
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(main(page)).toContainText('Somebody else has made a new version since you began')
  // what they wrote is still there
  await expect(main(page).getByLabel('Email addresses')).toHaveValue('hide')
  await expectAccessible(page)
})

test('who sees what: every role on the pages and on their routes, and another area nothing', async ({ context, bench }) => {
  const browser = context.browser()!
  const as = async (roles: Record<string, string[]>): Promise<Page> => {
    const one = await browser.newContext()
    await bench.signInAs(one, `Person ${Object.values(roles).flat().join()}`, roles)
    const page = await one.newPage()
    await page.goto(bench.address)
    return page
  }
  const admin = await as({ sabaton: ['administrator'] })
  await made(admin, bench, 'sabaton', 'shop', SHOP)
  const routes = async (page: Page, area = 'sabaton'): Promise<Record<string, number>> => {
    const at = `${bench.address}/api/v1/areas/${area}`
    const headers = { origin: new URL(bench.address).origin }
    const all = {
      ask: await page.request.post(`${at}/guard`, { headers, data: { kind: 'prompt', policies: ['shop'], text: 'Hello' } }), policies: await page.request.get(`${at}/guard/policies`), use: await page.request.get(`${at}/guard/use`),
      calls: await page.request.get(`${at}/guard/calls`), change: await page.request.put(`${at}/settings/guards.shop`, { headers, data: { value: SHOP, replaces: 0, reason: 'x' } }),
    }
    return Object.fromEntries(Object.entries(all).map(([name, response]) => [name, response.status()]))
  }
  expect(await routes(admin)).toMatchObject({ ask: 200, policies: 200, use: 200, calls: 200 })
  for (const [role, ask] of [['builder', 200], ['operator', 200], ['auditor', 403]] as const) {
    const page = await as({ sabaton: [role] })
    await open(page, bench, 'sabaton')
    await expect(card(page, 'Policies of this area')).toContainText('Shop chat')
    await expect(main(page).getByRole('button', { name: 'Try it' })).toHaveCount(ask === 200 ? 1 : 0)
    await expect(main(page).getByRole('link', { name: 'New policy' })).toHaveCount(0)
    // the address of a form that they may not use shows the page and no form
    await open(page, bench, 'sabaton', '/new')
    await expect(main(page).getByRole('button', { name: 'Keep the policy' })).toHaveCount(0)
    await open(page, bench, 'sabaton', '/policies/shop')
    await expect(page.getByRole('heading', { level: 1, name: 'Policy Shop chat' })).toBeVisible()
    await expect(main(page).getByRole('link', { name: 'Change', exact: true })).toHaveCount(0)
    await expect(main(page).getByRole('button', { name: 'Take it away' })).toHaveCount(0)
    expect(await routes(page)).toEqual({ ask, policies: 200, use: 200, calls: 200, change: 403 })
  }
  const approver = await as({ sabaton: ['approver'] })
  expect(await routes(approver)).toEqual({ ask: 403, policies: 403, use: 403, calls: 403, change: 403 })
  const stranger = await as({ gorget: ['administrator'] })
  expect(await routes(stranger)).toEqual({ ask: 404, policies: 404, use: 404, calls: 404, change: 404 })
  await open(stranger, bench, 'sabaton', '/policies/shop')
  await expect(stranger.locator('body')).not.toContainText('Shop chat')
})

test('an area without the pages that change settings, and without the other parts for programs', async ({ page, context, bench }) => {
  await bench.asWritten('tasset')
  await bench.signInAs(context, 'Adam Admin', { tasset: ['administrator'] })
  await page.goto(`${bench.address}/areas/tasset/programs`)
  await expect(page.getByRole('heading', { level: 1, name: 'For programs' })).toBeVisible()
  await expect(main(page).getByRole('region', { name: 'Webhooks of the area' })).toHaveCount(0)
  await main(page).getByRole('link', { name: 'Guardrails as a service' }).click()
  await expect(main(page)).toContainText('An administrator of the Runtime switches on “settings”.')
  await expect(main(page).getByRole('link', { name: 'New policy' })).toHaveCount(0)
  await expectAccessible(page)
})

test('while nothing answers: the page says so, and what somebody wrote is still there', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { vambrace: ['administrator'] })
  await page.goto(bench.address)
  await made(page, bench, 'vambrace', 'front', SHOP)
  await open(page, bench, 'vambrace', '?policy=front')
  const ask = card(page, 'How a program asks')
  await expect(ask.getByRole('group', { name: 'What comes back' })).toBeVisible()
  await read(page)
  const tryIt = ask.getByRole('button', { name: 'Try it' })
  // no answer at all, then a mistake of the Runtime, then one that takes long
  await page.route('**/areas/vambrace/guard', (route) => route.abort())
  await tryIt.click()
  await expect(ask.getByRole('alert')).toContainText('No answer came. Press again: a second request does no harm.')
  await page.unroute('**/areas/vambrace/guard')
  await page.route('**/areas/vambrace/guard', (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong here.', reason: null, fields: [], request_id: 'r-1' } } }))
  await tryIt.click()
  await expect(ask.getByRole('alert')).not.toHaveText('')
  await expect(ask).not.toContainText('No answer came.')
  await page.unroute('**/areas/vambrace/guard')
  let sent = 0
  await page.route('**/areas/vambrace/guard', async (route) => {
    sent += 1
    await new Promise((done) => setTimeout(done, 2_000))
    await route.fallback()
  })
  await tryIt.click()
  await expect(tryIt).toBeDisabled()
  await tryIt.click({ force: true })
  await expect(ask.getByRole('group', { name: 'What has just come back' })).toContainText('"result": "changed"')
  expect(sent).toBe(1)
  await expect(ask.getByRole('alert')).toHaveCount(0)

  // the Runtime is away while the page of the calls is open
  await open(page, bench, 'vambrace', '/calls')
  await expect(main(page).getByRole('table', { name: 'Each call' })).toBeVisible()
  await page.route('**/api/**', (route) => route.abort())
  await page.goto(`${bench.address}/areas/vambrace/programs/guard/policies/front`).catch(() => {})
  await expect(page.locator('body')).not.toBeEmpty()
  await page.unroute('**/api/**')
  await open(page, bench, 'vambrace', '/policies/front')
  await expect(page.getByRole('heading', { level: 1, name: 'Policy Shop chat' })).toBeVisible()
  // an address that nobody has made
  await open(page, bench, 'vambrace', '/policies/nobody')
  await expect(main(page)).toContainText('This does not exist, or you may not see it.')
})

test('a policy whose sign-in ends in the middle, and whose answer takes five seconds: what was typed stays, and there is one policy', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { sabaton: ['administrator'] })
  await open(page, bench, 'sabaton', '/new')
  await main(page).getByLabel('Name in the request').fill('front-desk')
  await main(page).getByLabel('Email addresses').selectOption('hide')
  await press(page, 'Keep the policy')
  await dialog(page).getByLabel(REASON).fill('For the front desk.')
  const signIn = await signInEnds(page)
  await dialog(page).getByRole('button', { name: 'Keep it' }).click()
  const signedOut = page.getByRole('dialog', { name: 'You are signed out' })
  await expect(signedOut).toBeVisible()
  await signIn()
  await expect(signedOut).toBeHidden({ timeout: 20_000 })
  await expect(main(page).getByLabel('Name in the request')).toHaveValue('front-desk')
  await expect(main(page).getByLabel('Email addresses')).toHaveValue('hide')

  let sent = 0
  await page.route('**/settings/guards.front-desk', async (route) => {
    if (route.request().method() === 'PUT') sent += 1
    await new Promise((done) => setTimeout(done, 5_000))
    await route.fallback()
  })
  if (!(await dialog(page).isVisible())) await press(page, 'Keep the policy')
  if ((await dialog(page).getByLabel(REASON).inputValue()) === '') await dialog(page).getByLabel(REASON).fill('For the front desk.')
  await read(page)
  const keepIt = dialog(page).getByRole('button', { name: 'Keep it' })
  await keepIt.dblclick()
  await dialog(page).getByLabel(REASON).press('Enter').catch(() => {})
  await expect(page.getByRole('heading', { level: 1, name: 'Policy front-desk' })).toBeVisible({ timeout: 20_000 })
  expect(sent).toBe(1)
  await expect(card(page, 'Versions').getByRole('row')).toHaveCount(2)
  await page.goBack()
  await page.goForward()
  await expect(card(page, 'Versions').getByRole('row')).toHaveCount(2)
})

test('a thousand calls, a phone, German, and both themes', { tag: '@speed' }, async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { pauldron: ['administrator'] })
  await page.goto(bench.address)
  const long = `${'Größenwahn 🧾 مراجعة <b>'.repeat(4)}`.slice(0, 100)
  await made(page, bench, 'pauldron', 'shop', { ...SHOP, title: long })
  for (let i = 0; i < 12; i++) await made(page, bench, 'pauldron', `p-${i}`, { tools: [{ tool: '*', then: 'note' }] })
  const { id } = await bench.tell('guardKey', { area: 'pauldron', name: `${'Ersatzteilversorgung'.repeat(4)} مراجعة <b>` })
  await bench.tell('guardCalls', { area: 'pauldron', key: id, count: 1000 })
  await open(page, bench, 'pauldron', '/calls')
  const calls = main(page).getByRole('table', { name: 'Each call' })
  await expect(calls.getByRole('row')).toHaveCount(51)
  await expect(main(page).locator('[data-sum=calls]')).toContainText('1,000')
  await expect(main(page).locator('[data-sum=found]')).toContainText('100')
  await main(page).getByRole('button', { name: 'Older' }).click()
  await expect(main(page).getByRole('button', { name: 'The newest ones' })).toBeVisible()
  // from opening the page to what stands on it, 20 times
  const took: number[] = []
  for (let i = 0; i < 20; i++) {
    // not by way of an empty page: Safari's engine now and then never shows the page that comes after it, though the answer is there
    await page.goto(`${bench.address}/areas/pauldron/programs/guard/calls`, { waitUntil: 'commit' })
    // asked in the page with each frame: `expect` looks again only after half a second
    took.push(await (await page.waitForFunction(() => document.querySelectorAll('main [data-call]').length === 50 && performance.now(), null, { polling: 'raf' })).jsonValue() as number)
    await expect(calls.getByRole('row')).toHaveCount(51)
  }
  took.sort((a, b) => a - b)
  console.log(`1,000 calls: ${took[9]!.toFixed(0)} ms (median), ${took[18]!.toFixed(0)} ms (p95)`)
  expect(took[18]!).toBeLessThan(1_000)
  await main(page).getByLabel('Only where something was found').check()
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(calls.getByRole('row').nth(1)).toContainText('changed')
  await expect(calls).not.toContainText('go on')

  await open(page, bench, 'pauldron')
  await main(page).getByLabel('Find a policy').fill('größen')
  await expect(card(page, 'Policies of this area').getByRole('row')).toHaveCount(2)
  await expect(card(page, 'Policies of this area')).toContainText('<b>')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const [now, next] of [['Language', 'Deutsch'], ['Sprache', 'English']] as const) {
      for (const width of [1440, 1280, 390, 320]) {
        await page.setViewportSize({ width, height: 800 })
        for (const rest of ['', '?in=front', '/new', '/policies/shop', '/calls?days=30']) {
          await open(page, bench, 'pauldron', rest)
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
          await fits(page)
          if (width === 1280 || width === 390) await expectAccessible(page)
        }
      }
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.getByRole('combobox', { name: now }).selectOption(next)
    }
  }
})
