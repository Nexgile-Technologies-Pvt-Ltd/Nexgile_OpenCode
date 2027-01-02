/** The alerts of an area in the Console with the real Runtime (OBS-4): set up, tested, told, taken and over, who sees what, and what is said when something does not work. */
import type { BrowserContext, Page } from '@playwright/test'
import { AGAIN, emptyDraft, newName, newWay, NUMBERS, valueOf, withKind } from '../src/alerts/form.ts'
import { expectAccessible } from './support/axe.ts'
import { ALL_ON, expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const box = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const row = (page: Page, alert: string) => page.locator(`[data-alert="${alert}"]`)
const told = (page: Page) => main(page).getByRole('region', { name: 'Told in the last 7 days' })
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const REASON = 'Reason, for the record'
const FAILED = { kind: 'runs_failed', percent: 5 }
const secret = (text: string) => `whsec_${Buffer.from(text.padEnd(32, '.')).toString('base64')}`

async function open(bench: Bench, context: BrowserContext, area: string, { roles = ['administrator'], name = 'Adam Admin', path = 'alerts', email = undefined as string | undefined } = {}): Promise<{ page: Page; id: string; api(method: string, path: string, data?: object): Promise<{ status: number; body: any }> }> {
  const { id } = await bench.signInAs(context, name, { [area]: roles }, email ? { email } : {})
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return {
    page, id,
    async api(method, of, data) {
      const answer = await page.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data && { data }) })
      return { status: answer.status(), body: await answer.json().catch(() => null) }
    },
  }
}
type Api = Awaited<ReturnType<typeof open>>['api']
const alertOf = async (api: Api, alert: string) => (await api('GET', 'alerts')).body.alerts.find((one: { alert: string }) => one.alert === alert)
const save = async (api: Api, alert: string, rule: object, secrets: Record<string, string> = {}) =>
  expect((await api('PUT', `alerts/${alert}`, { rule, secrets, replaces: (await alertOf(api, alert))?.change ?? null, reason: 'For a test' })).status).toBe(200)
/** `meanwhile`: what happens while the person writes down why. */
async function keep(page: Page, name: string, reason = 'We want to know', meanwhile = async (): Promise<unknown> => null): Promise<void> {
  await settled(page)
  await box(page, name).getByRole('button', { name: 'Keep', exact: true }).click()
  await dialog(page).getByLabel(REASON).fill(reason)
  await meanwhile()
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it now' }).click()
}

test('eleven alerts with one press, one of them tells a chat and a webhook, somebody takes it, and it is over', async ({ context, bench }) => {
  test.slow()
  const { page, api } = await open(bench, context, 'penny')
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Alerts' })).toHaveAttribute('aria-current', 'page')
  await expect(main(page)).toContainText('Somebody is told when agents fail, cost too much or get worse.')
  await expect(box(page, 'Nobody is told yet. Begin with these 11').getByRole('listitem')).toHaveCount(11)
  await expect(told(page)).toContainText('Nobody was told of anything in this time.')
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Turn on all 11' }).click()
  await dialog(page).getByLabel(REASON).fill('We want to know')
  await expectAccessible(page)
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Turn on now' }).click()
  await hears(page, '11 alerts are on.')
  await expect(main(page).getByRole('switch', { checked: true })).toHaveCount(11)

  // one of them gets a chat and a signed webhook, and the email only if the webhook does not work
  await main(page).getByRole('link', { name: 'More than 5 % of runs fail' }).click()
  const form = box(page, 'More than 5 % of runs fail')
  await expect(form.getByRole('heading', { level: 2 })).toBeFocused()
  await form.getByLabel('More than').fill('2,5')
  await form.getByRole('switch', { name: 'Email' }).click()
  await form.getByRole('switch', { name: 'Teams or Slack' }).click()
  await form.getByLabel('Name of the chat').fill('Finance agents')
  await form.getByRole('switch', { name: 'Webhook' }).click()
  await form.getByLabel('Address', { exact: true }).fill('https://penny-oncall.acme.test/hook')
  await expect(form).toContainText(/whsec_[\w+/]{43}=/)
  await form.getByRole('button', { name: 'Send a test' }).click()
  await expect(form.getByLabel('Address that the chat has given')).toBeFocused()
  await expect(form.getByLabel('Address that the chat has given')).toHaveAccessibleDescription(/Give the address that the chat has given for this\./)
  await form.getByLabel('Address that the chat has given').fill('https://penny-chat.acme.test/workflows/1?sig=hidden')
  await form.getByRole('button', { name: 'Send a test' }).click()
  await hears(page, 'The test has arrived everywhere.')
  await expect(form.getByText('The test arrived: 200')).toHaveCount(2)
  const { texts: [card] } = await bench.tell('saidAt', { host: 'penny-chat.acme.test' })
  expect(JSON.parse(card).attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive')
  await expectAccessible(page)
  await keep(page, 'More than 5 % of runs fail')
  await hears(page, 'The alert is kept, and holds within five seconds.')
  await expect(row(page, 'runs-fail')).toContainText('More than 2.5 % of runs fail')
  await expect(row(page, 'runs-fail')).toContainText('Teams “Finance agents”')
  // nobody can read them here any more, and only the address of the webhook is no secret
  const { body } = await api('GET', 'alerts')
  expect(JSON.stringify(body)).not.toMatch(/whsec_|sig=hidden/)
  await expect(main(page)).not.toContainText('whsec_')

  // the good ones first: the alert looks at any moment, and would else see that all of them failed
  await bench.tell('endedRuns', { area: 'penny', state: 'done', count: 6 })
  await bench.tell('endedRuns', { area: 'penny', state: 'failed', count: 4 })
  await expect.poll(async () => (await alertOf(api, 'runs-fail')).now.length, { timeout: 20_000 }).toBe(1)
  await expect.poll(async () => (await bench.tell('saidAt', { host: 'penny-oncall.acme.test' })).texts.length).toBe(2)
  await page.reload()
  await expect(row(page, 'runs-fail').getByRole('link', { name: 'Now' })).toBeVisible()
  await expect(told(page)).toContainText('40 % of the runs failed')
  await expect(told(page)).toContainText('Webhook penny-oncall.acme.test: 200')
  await expectAccessible(page)
  const call = JSON.parse((await bench.tell('saidAt', { host: 'penny-oncall.acme.test' })).texts[1])
  expect(call).toMatchObject({ type: 'alert.open', data: { area: 'penny', alert: 'runs-fail', facts: {} } })

  // the link of the message leads to the page on which somebody takes it
  expect(call.data.link).toMatch(new RegExp(`^${bench.address}/areas/penny/alerts/[\\w-]+$`))
  await page.goto(call.data.link)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('40 % of the runs failed')
  await expect(main(page)).toContainText('Nobody has taken it. It is told again on')
  await settled(page)
  await main(page).getByRole('button', { name: 'I take it' }).press('Enter')
  await hears(page, 'You look after it. Nobody hears of it again before it is over.')
  await expect(main(page)).toContainText('Taken by Adam Admin')
  await expect(main(page).getByRole('button', { name: 'Give it back' })).toBeVisible()
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'To the runs that failed' }).click()
  await expect(page).toHaveURL(/\/areas\/penny\/runs\?state=failed$/)
  await page.goBack()

  await bench.tell('alertsCalm', { area: 'penny' })
  await expect.poll(async () => (await alertOf(api, 'runs-fail')).now.length, { timeout: 20_000 }).toBe(0)
  await expect.poll(async () => (await bench.tell('saidAt', { host: 'penny-oncall.acme.test' })).texts.length).toBe(3)
  expect(JSON.parse((await bench.tell('saidAt', { host: 'penny-oncall.acme.test' })).texts[2])).toMatchObject({ type: 'alert.over' })
  await page.reload()
  await expect(main(page)).toContainText('Over after')
  await expect(main(page).getByRole('button', { name: 'I take it' })).toHaveCount(0)
  await expect(main(page).getByRole('table', { name: 'Messages' }).getByRole('row')).toHaveCount(5)

  // taken away, with its secrets
  await main(page).getByRole('link', { name: /Alerts$/ }).click()
  await row(page, 'runs-fail').getByRole('link').first().click()
  await settled(page)
  await main(page).getByRole('button', { name: 'Take the alert away' }).click()
  await dialog(page).getByLabel(REASON).fill('Another one does it')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Take it away now' }).click()
  await hears(page, 'The alert is taken away.')
  await expect(row(page, 'runs-fail')).toHaveCount(0)
  await expect(box(page, '1 more alert that is worth having')).toContainText('More than 5 % of runs fail')
  await expect(told(page)).toContainText('40 % of the runs failed')
})

test('a new alert in German with the keyboard alone, on a phone in the dark: written, tested, kept, switched off and on', async ({ browser, bench }) => {
  test.slow()
  const context = await browser.newContext({ locale: 'de-DE', colorScheme: 'dark', viewport: { width: 390, height: 844 }, timezoneId: 'America/Los_Angeles' })
  const { page, api } = await open(bench, context, 'ducat', { name: 'Berta Boss', email: 'berta@acme.test' })
  const german = (name: string) => main(page).getByRole('region', { name, exact: true })
  await main(page).getByRole('link', { name: 'Neue Warnung' }).focus()
  await page.keyboard.press('Enter')
  const form = german('Neue Warnung')
  await expect(form.getByRole('heading', { level: 2 })).toBeFocused()
  await form.getByLabel('Wenn', { exact: true }).selectOption({ label: 'Modelle kosten zu viel' })
  await form.getByLabel('Wenn', { exact: true }).focus()
  // what is still missing is said where it has to be written, and nothing was sent
  await form.getByRole('button', { name: 'Behalten' }).focus()
  await settled(page)
  await page.keyboard.press('Enter')
  await expect(form.getByLabel('Mehr als')).toBeFocused()
  await expect(form.getByLabel('Mehr als')).toHaveAccessibleDescription(/Schreiben Sie eine Zahl\./)
  await expect(dialog(page)).toHaveCount(0)
  await page.keyboard.type('1.250,50')
  await page.keyboard.press('Tab')
  await expect(form.getByLabel('In welcher Zeit')).toBeFocused()
  await expectAccessible(page)
  await fits(page)
  await form.getByRole('button', { name: 'Einen Test senden' }).focus()
  await page.keyboard.press('Enter')
  await hears(page, 'Der Test ist überall angekommen.')
  await expect(form).toContainText('Der Test ging an Sie und an niemanden sonst.')
  const { text } = await bench.tell('mail', { to: 'berta@acme.test', words: 'This is a test, and nothing is wrong' })
  expect(text).toContain('/areas/ducat/alerts')
  await form.getByRole('button', { name: 'Behalten' }).focus()
  await settled(page)
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText(/1\.250,50\sUSD/)
  await expect(dialog(page).getByRole('textbox')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(form.getByRole('button', { name: 'Behalten' })).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('Der Monat ist lang')
  await settled(page)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await hears(page, 'Die Warnung')
  const [one] = (await api('GET', 'alerts')).body.alerts
  expect(one).toMatchObject({ rule: { when: { kind: 'cost', usd: '1250.50', per: 'day' }, tell: [{ by: 'email', roles: ['operator', 'administrator'] }], againMinutes: 240, on: true } })
  await expect(page).toHaveURL(new RegExp(`alerts\\?open=${one.alert}$`))
  for (const on of [false, true]) {
    await row(page, one.alert).getByRole('switch').focus()
    await settled(page)
    await page.keyboard.press('Space')
    await expect(dialog(page)).toBeVisible()
    await page.keyboard.type('Wir probieren es')
    await settled(page)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(dialog(page)).toHaveCount(0)
    await expect(row(page, one.alert).getByRole('switch')).toBeChecked({ checked: on })
    await expect(row(page, one.alert).getByRole('switch')).toBeFocused()
    expect((await alertOf(api, one.alert)).rule.on).toBe(on)
  }
  await context.close()
})

test('each one sees and does what the role may, whoever was told of one sees that one alone, and the route refuses the rest too', async ({ browser, bench }) => {
  test.slow()
  const first = await browser.newContext()
  const { api, page: admins } = await open(bench, first, 'groat', { name: 'Paul Prober' })
  await expect(main(admins).getByRole('link', { name: 'New alert' })).toBeVisible()
  // two people agree here, so the area without that gets what everybody looks at
  const second = await browser.newContext()
  const own = await open(bench, second, 'thaler', { name: 'Petra Prober' })
  await save(own.api, 'runs-fail', { when: FAILED, tell: [{ by: 'email', roles: ['finance-lead'] }] })
  const lead = await browser.newContext()
  const { page: leads, api: ofLead, id: leadId } = await open(bench, lead, 'thaler', { name: 'Lina Lead', roles: ['finance-lead'], email: 'lina@acme.test' })
  await expect(leads.getByRole('navigation').getByRole('link', { name: 'Alerts' })).toHaveCount(0)
  await bench.tell('pastAlerts', { area: 'thaler', alert: 'runs-fail', count: 1, person: leadId })
  await bench.tell('pastAlerts', { area: 'thaler', alert: 'others', count: 1 })
  const all = (await own.api('GET', 'told-alerts')).body.entries as Array<{ id: string; alert: string }>
  const [mine, others] = ['runs-fail', 'others'].map((alert) => all.find((one) => one.alert === alert)!.id)
  const rule = { when: FAILED, tell: [{ by: 'email', roles: ['operator'] }] }
  const tries: Array<[string, string, object?]> = [['PUT', 'alerts/mine', { rule, replaces: null, reason: 'I want it' }], ['POST', 'alerts/mine/test', { tell: rule.tell }], ['POST', 'alert-proposals', { reason: 'I want it' }], ['POST', 'settings/alerts.runs-fail/back', { to: 0, replaces: (await alertOf(own.api, 'runs-fail')).change, reason: 'I want it' }]]
  for (const role of ['operator', 'builder', 'approver', 'auditor']) {
    const context = await browser.newContext()
    const { page, api: ask } = await open(bench, context, 'thaler', { roles: [role], name: `Petra ${role}` })
    const sees = role !== 'approver'
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Alerts' })).toHaveCount(sees ? 1 : 0)
    if (sees) {
      await expect(row(page, 'runs-fail')).toContainText('More than 5 % of runs fail')
      await expect(main(page).getByRole('switch')).toHaveCount(0)
      await expect(main(page).getByRole('link', { name: 'New alert' })).toHaveCount(0)
      await row(page, 'runs-fail').getByRole('link').first().click()
      await expect(box(page, 'More than 5 % of runs fail')).toContainText('An administrator of the area changes alerts.')
      await expect(main(page).getByRole('button', { name: /Keep|test|away/ })).toHaveCount(0)
      await expectAccessible(page)
    }
    for (const [method, path, data] of tries) expect([role, path, (await ask(method, path, data)).status]).toEqual([role, path, 403])
    expect([role, (await ask('GET', `told-alerts/${others}`)).status]).toEqual([role, sees ? 200 : 404])
    await context.close()
  }
  await leads.reload()
  await expect(leads.getByRole('navigation').getByRole('link', { name: 'Alerts' })).toHaveCount(1)
  await expect(main(leads)).toContainText('6.1 % of the runs failed')
  await expect(main(leads).getByRole('table', { name: 'Alerts', exact: true })).toHaveCount(0)
  expect((await ofLead('GET', 'told-alerts')).body.entries.map(({ id }: { id: string }) => id)).toEqual([mine])
  expect((await ofLead('GET', `told-alerts/${others}`)).status).toBe(404)
  await expectAccessible(leads)
  // somebody of another area gets no hint that anything of it is there
  for (const path of ['alerts', 'told-alerts', `told-alerts/${mine}`]) expect((await admins.request.get(`${bench.address}/api/v1/areas/thaler/${path}`)).status()).toBe(404)
  expect((await api('GET', `told-alerts/${mine}`)).status).toBe(404)
  await admins.goto(`${bench.address}/areas/thaler/alerts/${mine}`)
  await expect(main(admins)).not.toContainText('runs failed')
  for (const one of [first, second, lead]) await one.close()
})

test('what goes wrong is said, and what was written stays: a mistake of the server, a slow answer, another person, another page and a sign-in that ends', async ({ context, browser, bench }) => {
  test.slow()
  const { page, api } = await open(bench, context, 'thaler', { path: 'alerts?new=yes' })
  const form = box(page, 'New alert')
  await form.getByLabel('When', { exact: true }).selectOption({ label: 'Many runs wait for their turn' })
  await form.getByLabel('More runs than').fill('7')
  await form.getByRole('switch', { name: 'Email' }).click()
  await form.getByRole('switch', { name: 'Webhook' }).click()
  await form.getByLabel('Address', { exact: true }).fill('https://10.0.0.7/hook')
  // another page and back: it is all there, and the browser asks before a reload throws it away
  await page.getByRole('navigation').getByRole('link', { name: 'Runs', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  await page.goBack()
  await expect(form.getByLabel('More runs than')).toHaveValue('7')
  await expect(form.getByLabel('Address', { exact: true })).toHaveValue('https://10.0.0.7/hook')
  // an address inside is not called, and not kept
  await form.getByRole('button', { name: 'Send a test' }).click()
  await expect(form).toContainText('The test did not arrive. Its address leads into your own network, and the settings of the installation do not allow that.')
  await keep(page, 'New alert')
  await expect(dialog(page).getByRole('alert')).toContainText(/own network/)
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(form.getByLabel('Address', { exact: true })).toHaveAccessibleDescription(/own network/)
  expect(await alertOf(api, 'many-wait')).toBeUndefined()
  await form.getByLabel('Address', { exact: true }).fill('https://thaler-hook.acme.test/hook')
  await expect(form.getByText('The test did not arrive.')).toHaveCount(0)

  // the program that is called refuses it
  await bench.tell('programSays', { host: 'thaler-hook.acme.test', status: 410 })
  await form.getByRole('button', { name: 'Send a test' }).click()
  await expect(form).toContainText('The test did not arrive. The other side answered 410.')
  await hears(page, 'This did not work: Webhook to thaler-hook.acme.test. The form says why.')
  await expectAccessible(page)

  // the server makes a mistake, then it answers after five seconds
  await page.route(/\/alerts\/[^/]+$/, (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-1' } } }) : route.fallback()))
  await keep(page, 'New alert')
  await expect(dialog(page).getByRole('alert')).toBeVisible()
  await expect(dialog(page).getByLabel(REASON)).toHaveValue('We want to know')
  await page.unroute(/\/alerts\/[^/]+$/)
  let isLate = false
  await page.route(/\/alerts\/[^/]+$/, async (route) => {
    isLate = true
    await new Promise((done) => setTimeout(done, 5_000))
    await route.fallback()
  })
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it now' }).click()
  await expect.poll(() => isLate).toBe(true)
  await expect(dialog(page).getByRole('button', { name: 'Keep it now' })).toHaveCount(0)
  await expect(dialog(page)).toHaveCount(0, { timeout: 15_000 })
  await page.unroute(/\/alerts\/[^/]+$/)
  const { alert } = (await api('GET', 'alerts')).body.alerts.find((one: any) => one.rule.when.kind === 'queue_long')
  await expect(row(page, alert)).toContainText('More than 7 runs wait for their turn')

  // two people at once: the second one is told, sees who it was, and decides
  const kept = box(page, 'More than 7 runs wait for their turn')
  await kept.getByLabel('More runs than').fill('8')
  const other = await browser.newContext()
  const { api: ofOther } = await open(bench, other, 'thaler', { name: 'Berta Boss' })
  const { rule } = await alertOf(ofOther, alert)
  await keep(page, 'More than 7 runs wait for their turn', 'We want to know', () => save(ofOther, alert, { ...rule, when: { kind: 'queue_long', runs: 9 } }))
  await expect(dialog(page).getByRole('alert')).toContainText('Berta Boss')
  expect((await alertOf(api, alert)).rule.when.runs).toBe(9)
  await dialog(page).getByRole('button', { name: 'Go back' }).click()
  await expect(main(page)).toContainText('Berta Boss has changed this alert in the meantime')
  await main(page).getByRole('button', { name: 'Show what holds now' }).click()
  await expect(main(page).getByLabel('More runs than')).toHaveValue('9')
  await other.close()

  // the way itself fails: the page Problems says so, with the way to the alerts
  await save(api, 'runs-fail', { when: FAILED, tell: [{ by: 'webhook', address: 'https://thaler-hook.acme.test/hook' }] }, { 0: secret('thaler') })
  await bench.tell('endedRuns', { area: 'thaler', state: 'failed', count: 4 })
  await expect.poll(async () => (await alertOf(api, 'runs-fail')).isFailing, { timeout: 20_000 }).toBe(true)
  await page.reload()
  await expect(row(page, 'runs-fail')).toContainText('One of its ways did not work the last time.')
  await expect(told(page)).toContainText('Webhook thaler-hook.acme.test: 410')
  await expectAccessible(page)
  await row(page, 'runs-fail').getByRole('link', { name: 'Problems' }).click()
  await expect(main(page)).toContainText('An alert did not reach anybody by one of its ways')
  await main(page).getByRole('link', { name: 'To the alerts' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Alerts' })).toBeVisible()

  // taken away, but the answer gets lost, and the list knows it before the dialog does
  await row(page, 'runs-fail').getByRole('link', { name: 'More than 5 % of runs fail' }).click()
  await box(page, 'More than 5 % of runs fail').getByRole('button', { name: 'Take the alert away' }).click()
  await dialog(page).getByLabel(REASON).fill('Nobody reads it')
  await page.route(/\/alerts\.runs-fail\/back$/, async (route) => {
    await route.fetch()
    await page.route(/\/settings$/, async (slow) => {
      await new Promise((then) => setTimeout(then, 1_500))
      await slow.fallback()
    })
    await route.abort()
  })
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Take it away now' }).click()
  await hears(page, 'The alert is taken away.')
  await expect(page).toHaveURL(/\/alerts$/)
  await expect(main(page).getByRole('alert')).toHaveCount(0)
  await expect(page.locator('body')).not.toBeFocused()
  await page.unroute(/\/settings$/)
  await page.unroute(/\/alerts\.runs-fail\/back$/)

  // the sign-in ends while the form is open
  await main(page).getByRole('link', { name: 'New alert' }).click()
  await form.getByLabel('And these people').fill('mia@acme.test')
  const signIn = await signInEnds(page)
  await keep(page, 'New alert')
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeHidden({ timeout: 20_000 })
  await expect(form.getByLabel('And these people')).toHaveValue('mia@acme.test')
})

test('the Runtime takes every kind of alert that the form can make, and proposes the same numbers', async ({ context, bench }) => {
  const { api } = await open(bench, context, 'doubloon', { name: 'Klara Kind' })
  const { kinds, proposals } = (await api('GET', 'alerts')).body as { kinds: Parameters<typeof withKind>[1][]; proposals: Array<{ rule: { when: { kind: string } } }> }
  // a run that failed at its last try, and calls of a schedule that are wrong, are told where the part "schedules" is on
  expect(kinds).toHaveLength(ALL_ON ? 20 : 15)
  const proposed = (kind: string) => proposals.find(({ rule }) => rule.when.kind === kind)?.rule.when
  expect(proposed('runs_failed')).toEqual({ kind: 'runs_failed', ...NUMBERS.failed })
  expect(proposed('budget')).toEqual({ kind: 'budget', percent: NUMBERS.budgetPercent })
  expect(proposed('score')).toEqual({ kind: 'score', under: NUMBERS.scoreUnder })
  expect(proposed('finding')).toEqual({ kind: 'finding', from: emptyDraft('finding', true).from })
  const made = new Set<string>()
  const tries = [...kinds.map((kind) => ({ kind, again: '240' })), ...AGAIN.map((again) => ({ kind: 'queue_long' as const, again }))]
  for (const { kind, again } of tries) {
    const ways = [newWay('email', { isOn: true, owner: true, people: 'a@acme.test b@acme.test' }), newWay('chat', { isOn: true, chat: 'slack', name: 'Ops', secret: 'https://chat.acme.test/2', onlyIfFailed: true }), newWay('webhook', { isOn: true, address: `https://doubloon.acme.test/${made.size}`, secret: secret(`kind ${made.size}`) })]
    const found = valueOf({ ...withKind(emptyDraft('runs_failed', true), kind), usd: '20', again, ways, quietFrom: '22:00', quietTo: '07:00', weekends: true })
    if ('problems' in found) throw new Error(JSON.stringify([kind, ...found.problems]))
    const name = newName(found.value.rule.when, made)
    made.add(name)
    const answer = await api('PUT', `alerts/${name}`, { ...found.value, replaces: null, reason: 'Each kind once' })
    expect([kind, again, answer.status, answer.body.error?.fields]).toEqual([kind, again, 200, undefined])
    // what the Runtime gives back is what the form has written
    expect((await alertOf(api, name)).rule).toEqual({ ...found.value.rule })
    expect((await api('POST', `settings/alerts.${name}/back`, { to: 0, replaces: (await alertOf(api, name)).change, reason: 'The next one' })).status).toBe(200)
  }
})

test('where two people have to agree, an alert and its secrets wait for the second one', async ({ context, browser, bench }) => {
  const { page, api } = await open(bench, context, 'groat', { path: 'alerts?new=yes' })
  const form = box(page, 'New alert')
  await form.getByRole('switch', { name: 'Email' }).click()
  await form.getByRole('switch', { name: 'Webhook' }).click()
  await form.getByLabel('Address', { exact: true }).fill('https://groat.acme.test/hook')
  await settled(page)
  await form.getByRole('button', { name: 'Keep', exact: true }).click()
  await expect(dialog(page)).toContainText('Another administrator has to agree')
  await expect(dialog(page)).toContainText('The secrets are not kept before that: give them again when the other administrator has agreed.')
  await dialog(page).getByLabel(REASON).fill('For the night')
  await settled(page)
  await dialog(page).getByRole('button', { name: 'Keep it now' }).click()
  await hears(page, 'It waits for another administrator. Nothing has changed yet.')
  await expect(main(page)).toContainText('1 new alert waits for another administrator.')
  expect((await api('GET', 'alerts')).body.alerts).toEqual([])
  await expectAccessible(page)

  // what waits stands among the settings. While they are on their way, the page does not offer the alerts that it proposes: one of them may wait already
  let comes = (): void => undefined
  const late = new Promise<void>((done) => { comes = done })
  const ofSettings = ({ pathname }: URL): boolean => pathname.endsWith('/areas/groat/settings')
  let asked = 0
  await page.route(ofSettings, async (route) => {
    asked += 1
    await late
    await route.fallback()
  })
  await page.reload()
  await expect(main(page)).toContainText('Told in the last 7 days')
  await expect.poll(() => asked).toBeGreaterThan(0)
  await expect(main(page).getByRole('button', { name: /^Turn/ })).toHaveCount(0)
  await expect(main(page)).not.toContainText('Nobody is told yet.')
  comes()
  await expect(main(page)).toContainText('1 new alert waits for another administrator.')
  await page.unroute(ofSettings)

  const second = await browser.newContext()
  const { page: other } = await open(bench, second, 'groat', { name: 'Berta Boss', path: 'changes' })
  await main(other).getByRole('region', { name: 'Waits for another administrator' }).getByRole('button', { name: 'Agree' }).click()
  await settled(other)
  await dialog(other).getByRole('button', { name: 'Agree now' }).click()
  await expect(dialog(other)).toHaveCount(0)
  await second.close()
  await page.reload()
  const [{ alert }] = (await api('GET', 'alerts')).body.alerts
  await expect(row(page, alert)).toContainText('One of its ways lacks its address or its secret, so nothing goes there.')
  await row(page, alert).getByRole('link').first().click()
  await expect(main(page)).toContainText('Secret that signs each call')
  await expectAccessible(page)
  // what was made before the second one agreed is gone, so there is nothing to copy: another one is made here
  const kept = box(page, 'More than 5 % of runs fail')
  await expect(kept).toContainText('There is none, so nothing goes to this address.')
  await expect(kept.getByRole('button', { name: 'Copy the secret' })).toHaveCount(0)
  await kept.getByRole('button', { name: 'Send a test' }).click()
  await expect(kept).toContainText('Make a secret that signs the calls.')
  await kept.getByRole('button', { name: 'Make a secret' }).click()
  await expect(kept).not.toContainText('Make a secret that signs the calls.')
  await expect(kept.getByRole('group', { name: 'Secret that signs each call' })).toHaveText(/^whsec_[A-Za-z0-9+/]{43}=$/)
  await keep(page, 'More than 5 % of runs fail')
  await expect(dialog(page)).toHaveCount(0)
  await expect(row(page, alert)).not.toContainText('lacks its address or its secret')
})

test('what the settings file holds is only shown', async ({ context, bench }) => {
  const { page, api } = await open(bench, context, 'sixpence', { path: 'alerts?open=runs-fail' })
  await expect(main(page)).toContainText('The settings file of the Runtime sets up the alerts of this area, and no page changes them.')
  await expect(box(page, 'More than 5 % of runs fail')).toContainText('The settings file of the Runtime says it, and no page changes it.')
  await expect(main(page).getByRole('switch')).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: /Keep|test|away|Turn/ })).toHaveCount(0)
  await expect(main(page).getByRole('link', { name: 'New alert' })).toHaveCount(0)
  await expectAccessible(page)
  expect((await api('PUT', 'alerts/runs-fail', { rule: { when: FAILED, tell: [{ by: 'email', roles: ['operator'] }] }, replaces: null, reason: 'I want it' })).status).toBe(403)
})

const LONG = 'Rückerstattungsbearbeitungsprogramm <b>der</b> Buchhaltung 🧾 حساب '.repeat(3).slice(0, 99).trim()
test('a thousand that were told and a hundred alerts: the page opens in less than a second, and everything is found. Long names are cut nowhere', { tag: '@speed' }, async ({ browser, bench }) => {
  test.slow()
  const context = await browser.newContext()
  const { page, api } = await open(bench, context, 'tuppence')
  // the most that an area can have, one of them with every kind of way and long names
  const tell = [{ by: 'email', roles: ['operator', 'finance-lead'], owner: true, people: ['bartholomaeus-maximilian.von-und-zu-hohenschwangau@buchhaltung.acme.test'] }, { by: 'teams', name: LONG }, { by: 'slack', name: '#agents', onlyIfFailed: true }, { by: 'webhook', address: `https://tuppence.acme.test/${'a'.repeat(300)}` }]
  await save(api, 'a-long-one', { when: { ...FAILED, package: 'refunds', withinMinutes: 1440 }, forMinutes: 90, tell, quiet: { from: '22:00', to: '06:30', weekends: true } }, { 1: 'https://chat.acme.test/1', 2: 'https://chat.acme.test/2', 3: secret('tuppence') })
  for (let i = 0; i < 99; i++) await save(api, `slow-${String(i).padStart(2, '0')}`, { when: { kind: 'run_slow', seconds: 3600 + i * 60 }, tell: [{ by: 'email', roles: ['operator'] }], on: i % 2 === 0 })
  expect((await api('PUT', 'alerts/one-more', { rule: { when: FAILED, tell: [{ by: 'email', roles: ['operator'] }] }, replaces: null, reason: 'One more' })).body.error.fields[0].message).toMatch(/more than 100 alerts/)
  await bench.tell('pastAlerts', { area: 'tuppence', alert: 'a-long-one', count: 1000, about: { package: 'refunds' } })

  await page.reload()
  await expect(told(page).getByRole('row')).toHaveCount(11)
  await expectAccessible(page)
  const took: number[] = []
  for (let i = 0; i < 20; i++) {
    const from = Date.now()
    await page.reload({ waitUntil: 'commit' })
    await expect(told(page).getByRole('row')).toHaveCount(11)
    await expect(main(page).getByRole('switch')).toHaveCount(100)
    took.push(Date.now() - from)
  }
  console.log(`alerts with 100 and 1,000 entries, p95: ${took.sort((a, b) => a - b)[18]} ms`)
  expect(took[18]).toBeLessThan(1000)
  await main(page).getByLabel('Look for an alert').fill('LONGER THAN 1 HOUR 7 MIN')
  await hears(page, '1 alert found')
  await expect(main(page).getByRole('switch')).toHaveCount(1)
  await main(page).getByLabel('Look for an alert').fill('')

  await main(page).getByRole('link', { name: 'Everything that was told' }).click()
  const list = main(page).getByRole('table', { name: 'What was told' })
  await expect(list.getByRole('row')).toHaveCount(51)
  await main(page).getByRole('button', { name: 'Older' }).or(main(page).getByRole('link', { name: 'Older' })).click()
  await expect(page).toHaveURL(/after=/)
  await expect(list.getByRole('row')).toHaveCount(51)
  await main(page).getByLabel('State').selectOption({ index: 1 })
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(main(page)).toContainText(/Nothing/)
  await expectAccessible(page)

  await page.getByRole('combobox', { name: /Language/ }).selectOption('de').catch(() => page.locator('header select').selectOption('de'))
  for (const path of ['alerts?open=a-long-one', 'alerts/told']) {
    await page.goto(`${bench.address}/areas/tuppence/${path}`)
    await expect(main(page).getByRole('table').first()).toBeVisible()
    for (const [scheme, width] of [['light', 1440], ['dark', 1280], ['light', 640], ['dark', 390], ['light', 320]] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 900 })
      await fits(page)
      await expectAccessible(page)
      expect(await main(page).evaluate((all) => [...all.querySelectorAll('*')].filter((one) => one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX !== 'visible' && !one.matches('input, select, textarea, .sr-only, thead')).map((one) => one.outerHTML.slice(0, 120)))).toEqual([])
      if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/${path.replace(/\W/g, '-')}-${width}.png` })
    }
  }
  await context.close()
})

test('in an area without the part, everything is as it was: no page, no route, nothing is asked', async ({ context, bench }) => {
  await bench.asWritten('garden')
  await bench.signInAs(context, 'Adam Admin', { garden: ['administrator'] })
  const page = await context.newPage()
  const asked: string[] = []
  page.on('request', (request) => asked.push(request.url()))
  await page.goto(`${bench.address}/areas/garden/overview`)
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Overview' })).toBeVisible()
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Alerts' })).toHaveCount(0)
  expect(asked.filter((url) => url.includes('alerts'))).toEqual([])
  for (const path of ['alerts', 'told-alerts']) expect((await page.request.get(`${bench.address}/api/v1/areas/garden/${path}`)).status()).toBe(404)
})
