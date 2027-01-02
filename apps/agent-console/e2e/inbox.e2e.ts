/** The inbox of the Console with the real Runtime (CNS-2): approvals, questions and results that nobody knows. */
import { text } from 'node:stream/consumers'
import { devices, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, TOO_LARGE_FOR_NGINX, type Bench } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'
import { walkTo } from './support/walk.ts'

/** A role that only one test has: the tests of a worker share a Runtime. */
const newRole = () => `lead-${Math.random().toString(36).slice(2, 10)}`
const place = (bench: Bench, path = '') => `${bench.address}/areas/finance/inbox${path && `/${path}`}`
const main = (page: Page) => page.getByRole('main')
const h1 = (page: Page) => page.getByRole('heading', { level: 1 })
const euro = (value: string) => ({ value, currency: 'EUR' })

async function open(bench: Bench, context: BrowserContext, role: string, path = '', name = 'Mia', more: string[] = ['approver']): Promise<{ page: Page; id: string }> {
  const { id } = await bench.signInAs(context, name, { finance: [role, ...more] })
  const page = await context.newPage()
  await page.goto(place(bench, path))
  return { page, id }
}
const stateOf = async (page: Page, bench: Bench, id: string) => (await (await page.request.get(`${bench.address}/api/v1/areas/finance/approvals/${id}`)).json()) as { state: string; decisions: Array<{ person: string; answer: string; reason: string | null; wanted: unknown }>; questions: Array<{ id: string }> }
const yes = (page: Page, name = /^Book the refund: EUR/): Locator => main(page).getByRole('button', { name })

test('on a phone, from the link in the mail to the decision: what happens, that it cannot be undone and the amount come before the buttons', async ({ browser, bench }) => {
  const role = newRole()
  const { id } = await bench.tell('ask', {
    role, isOfRefund: true, caseKey: 'INV-77', standIn: 'finance-head',
    reads: [{ tool: 'get-invoice', output: { invoice: 'INV-77', open: '800.00' } }],
  })
  const context = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined, locale: 'de-DE' } as object)
  const { page } = await open(bench, context, role, id)
  await expect(h1(page)).toHaveText('Book the refund')
  const button = yes(page, /^Book the refund: 800,00/)
  await expect(button).toBeVisible()
  await fits(page)
  await expectAccessible(page)

  // what a screen reader reads, in its order
  const read = await main(page).innerText()
  const at = (text: string | RegExp) => (typeof text === 'string' ? read.indexOf(text) : read.search(text))
  const order = ['Book the refund', 'Nach einem Ja geschieht das einmal', 'Das lässt sich nicht rückgängig machen.', /800,00\sEUR/, 'Nach einem Ja übrig', 'Womit es geschieht', 'Die Daten dahinter', 'gelesen am', 'Warum Sie gefragt werden', 'Was der Agent davor getan hat', 'Ihre Entscheidung', 'Eine Entscheidung lässt sich nicht zurücknehmen.', 'Nein, mit Begründung']
  expect(order.map(at)).toEqual([...order.map(at)].sort((a, b) => a - b))
  expect(order.map(at).every((one) => one >= 0)).toBe(true)
  await expect(button).toHaveAccessibleDescription(/800,00\sEUR.*Das lässt sich nicht rückgängig machen\..*Eine Entscheidung lässt sich nicht zurücknehmen\./)
  // large enough for a finger
  expect((await button.boundingBox())!.height).toBeGreaterThan(THUMB)

  await settled(page)
  await button.tap()
  await expect(saidIn(main(page)).filter({ hasText: 'zugestimmt' })).toHaveText(/Sie haben „Book the refund: 800,00\sEUR“ zugestimmt\. Sonst wartet nichts auf Sie\./)
  expect(await stateOf(page, bench, id)).toMatchObject({ state: 'given', decisions: [{ person: 'Mia', answer: 'yes' }] })
  await context.close()
})

test('whoever says yes and goes on before the answer comes stays where they are, and reads in the inbox what became of it', async ({ context, bench }) => {
  const role = newRole()
  const [first, second, third] = [await bench.tell('ask', { role, caseKey: 'INV-1', hours: 30 }), await bench.tell('ask', { role, caseKey: 'INV-2', hours: 60 }), await bench.tell('ask', { role, caseKey: 'INV-3', hours: 90 })]
  const { page } = await open(bench, context, role, first.id, 'Mia', ['approver', 'operator'])
  /** Answers that are on their way: each one comes when the test says so. */
  const answers: Array<() => void> = []
  await page.route(/\/decide$/, async (route) => {
    const response = await route.fetch()
    await new Promise<void>((done) => answers.push(done))
    await route.fulfill({ response })
  })
  /** The answer comes, and what the page would do with it: it asks which one waits next. */
  const arrives = async () => {
    await expect.poll(() => answers.length).toBe(1)
    const next = page.waitForResponse((response) => /\/inbox(?:\?|$)/.test(response.url()))
    answers.pop()!()
    await (await next).finished()
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  }
  const sayYes = async () => {
    await expect(yes(page)).toBeVisible()
    await settled(page)
    await yes(page).click()
  }
  const pages = page.getByRole('navigation', { name: 'Pages' })

  await sayYes()
  await pages.getByRole('link', { name: 'Runs', exact: true }).click()
  await expect(h1(page)).toHaveText('Runs')
  await arrives()
  await expect(page).toHaveURL(/\/finance\/runs$/)
  await expect(h1(page)).toHaveText('Runs')
  expect(await stateOf(page, bench, first.id)).toMatchObject({ state: 'given' })

  // with another one open, this one stays, and the page says what became of the last
  await page.goto(place(bench, second.id))
  await sayYes()
  await pages.getByRole('link', { name: /^Inbox/ }).click()
  await main(page).getByRole('listitem').filter({ hasText: 'INV-3' }).getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(third.id))
  await arrives()
  await expect(main(page)).toContainText(/You said yes to “Book the refund/)
  await expect(page).toHaveURL(new RegExp(third.id))
  await expect(yes(page)).toBeVisible()
})

for (const [what, isLost] of [['a colleague was faster', false], ['the answer got lost', true]] as const) test(`whoever says yes and goes on hears on the next page that ${what}, and finds the way back`, async ({ context, bench }) => {
  const role = newRole()
  const ask = await bench.tell('ask', { role, caseKey: 'INV-1', hours: 30 })
  const { page } = await open(bench, context, role, ask.id, 'Mia', ['approver', 'operator'])
  const answers: Array<() => void> = []
  await page.route(/\/decide$/, async (route) => {
    await new Promise<void>((done) => answers.push(done))
    if (isLost) await route.abort()
    else await route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'It is decided already', request_id: 'made-up-1' } } })
  })
  await expect(yes(page)).toBeVisible()
  await settled(page)
  await yes(page).click()
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Runs', exact: true }).click()
  await expect(h1(page)).toHaveText('Runs')
  const told = page.locator('[data-left-behind]')
  await expect.poll(() => answers.length).toBe(1)
  await expect(told).toHaveCount(0)
  answers.pop()!()
  await expect(told).toContainText(isLost ? /No answer came to what you sent on “Book the refund.*”, so nobody knows/ : /What you sent on “Book the refund.*” was not done\..*Somebody else was faster/)
  // over each page, until somebody has read it
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Agents', exact: true }).click()
  await expect(h1(page)).toHaveText('Agents')
  await expect(told).toBeVisible()
  await expectAccessible(page)
  if (isLost) {
    await told.getByRole('link', { name: 'Go back there' }).click()
    await expect(page).toHaveURL(new RegExp(ask.id))
    await expect(yes(page)).toBeVisible()
  } else {
    await told.getByRole('button', { name: 'Close' }).click()
    await expect(page.getByRole('main')).toBeFocused()
  }
  await expect(told).toHaveCount(0)
})

test('the list: filters in the address, new entries wait behind a button, and one that is decided keeps its place', async ({ context, bench }) => {
  const role = newRole()
  const first = await bench.tell('ask', { role, caseKey: 'INV-1', hours: 30 })
  await bench.tell('question', { role, caseKey: 'INV-2', hours: 60 })
  await bench.tell('ask', { role, caseKey: 'INV-3', hours: 24 * 20, title: 'Send the letter', amount: null, limits: [], effect: 'reversible' })
  const { page } = await open(bench, context, role)
  const entries = main(page).getByRole('listitem').filter({ hasText: 'INV-' })
  await expect(entries).toHaveText([/Book the refund: EUR\s800.00.*This cannot be undone.*INV-1/s, /Which address is right\?.*Question.*INV-2/s, /Send the letter.*INV-3/s])
  await expect(main(page).getByText('3 wait for you.')).toBeVisible()
  await expectAccessible(page)

  await page.getByLabel('What').selectOption('approval')
  await page.getByLabel('Deadline').selectOption('7')
  await page.getByRole('button', { name: 'Show', exact: true }).click()
  await expect(entries).toHaveCount(1)
  await expect(page).toHaveURL(/inbox\?kind=approval&within=7$/)
  await page.goBack()
  await expect(entries).toHaveCount(3)
  await expect(page.getByLabel('What')).toHaveValue('')
  await page.getByLabel('Who is asked').selectOption('me')
  await page.getByRole('button', { name: 'Show', exact: true }).click()
  await expect(main(page).getByText('Nothing fits this choice.')).toBeVisible()
  await page.goBack()

  // one comes that would stand first, and somebody else decides another
  await expect(entries).toHaveCount(3)
  const before = await entries.nth(2).boundingBox()
  const { id: ben } = await bench.tell('person', { name: 'Ben', roles: { finance: ['approver', role] } })
  await bench.tell('ask', { role, caseKey: 'INV-0', hours: 2 })
  await bench.tell('decide', { approval: first.id, person: ben, answer: 'yes' })
  const more = page.getByRole('button', { name: 'Show 1 new entry' })
  await expect(more).toBeVisible()
  await expect(entries.nth(0)).toContainText('Not open any more')
  await expect(entries.nth(2)).toContainText('INV-3')
  // at most the button and one line of words stand above it more than before
  expect(Math.abs((await entries.nth(2).boundingBox())!.y - before!.y)).toBeLessThan(80)
  await more.click()
  await expect(entries).toHaveText([/INV-0/, /INV-2/, /INV-3/])
})

test('the page after a full one begins behind the last entry that somebody has seen, also when others have answered some meanwhile', async ({ context, bench }) => {
  const role = newRole()
  const asked = await Promise.all(Array.from({ length: 53 }, (_, at) => bench.tell('ask', { role, caseKey: `INV-${at + 1}.`, hours: 30 + at })))
  const { page } = await open(bench, context, role)
  const entries = main(page).getByRole('listitem').filter({ hasText: 'INV-' })
  await expect(entries).toHaveCount(50)
  const { id: ben } = await bench.tell('person', { name: 'Ben', roles: { finance: ['approver', role] } })
  await bench.tell('decide', { approval: asked[0]!.id, person: ben, answer: 'yes' })
  await expect(entries.first()).toContainText('Not open any more')
  await expect(main(page).getByRole('button', { name: 'Show 1 new entry' })).toBeVisible()
  await main(page).getByRole('button', { name: 'Later ones' }).click()
  await expect(entries).toHaveText([/INV-51\./, /INV-52\./, /INV-53\./])
  // the last page: nothing leads on, and one way back
  await expect(main(page).getByRole('button', { name: 'Later ones' })).toHaveCount(0)
  await main(page).getByRole('button', { name: 'To the first' }).click()
  await expect(entries).toHaveCount(50)
  await expect(entries.first()).toContainText('INV-2.')
})

test('decided by somebody else, over, or not needed any more: the page says so by itself, and no button is left', async ({ context, bench }) => {
  const role = newRole()
  const { id: ben } = await bench.tell('person', { name: 'Ben Weber', roles: { finance: ['approver', role] } })
  const [decided, refused, ended, withdrawn] = [await bench.tell('ask', { role }), await bench.tell('ask', { role }), await bench.tell('ask', { role }), await bench.tell('ask', { role })]
  const { page } = await open(bench, context, role, decided.id)
  const buttons = main(page).getByRole('button', { name: /^Book the refund|^No, with|^Ask first|^Give it/ })
  await expect(yes(page)).toBeVisible()
  // while the page is open
  await bench.tell('decide', { approval: decided.id, person: ben, answer: 'yes' })
  await expect(saidIn(main(page)).filter({ hasText: 'Approved by Ben Weber' })).toBeVisible()
  await expect(buttons).toHaveCount(0)
  // a rule refused the action all the same
  await bench.tell('notDone', { approval: decided.id, run: decided.run, reason: 'The limit has no room today.' })
  await expect(main(page).getByText('Approved by Ben Weber, and nothing was done')).toBeVisible()
  await expect(main(page).getByText('Nothing was done. The limit has no room today.')).toBeVisible()
  await expect(buttons).toHaveCount(0)

  await bench.tell('decide', { approval: refused.id, person: ben, answer: 'no', reason: 'The <b>amount</b> is wrong.' })
  await page.goto(place(bench, refused.id))
  await expect(main(page).getByText('Refused by Ben Weber')).toBeVisible()
  await expect(main(page).getByText('The <b>amount</b> is wrong.')).toBeVisible()
  await expect(buttons).toHaveCount(0)

  await bench.tell('approvalEnds', { id: ended.id })
  await page.goto(place(bench, ended.id))
  await expect(main(page).getByText('Nobody answered in time')).toBeVisible()
  await expect(buttons).toHaveCount(0)

  await bench.tell('withdraw', { run: withdrawn.run })
  await page.goto(place(bench, withdrawn.id))
  await expect(main(page).getByText('Not needed any more')).toBeVisible()
  await expect(buttons).toHaveCount(0)
  await expectAccessible(page)
})

test('the run asks for something else: the old request leads to the new one, which shows what is different', async ({ context, bench }) => {
  const role = newRole()
  const old = await bench.tell('ask', { role, reads: [{ output: { open: '800.00' } }] })
  const { page, id: mia } = await open(bench, context, role, old.id)
  await expect(yes(page)).toBeVisible()
  await bench.tell('decide', { approval: old.id, person: mia, answer: 'no', reason: 'Only half of it.' })
  const next = await bench.tell('ask', { role, run: old.run, input: { invoice_id: 'INV-1', amount: '400.00', currency: 'EUR' }, amount: euro('400.00'), reads: [{ output: { open: '400.00' } }] })
  await page.getByRole('link', { name: 'Open the request that holds now' }).click()
  await expect(page).toHaveURL(place(bench, next.id))
  const changes = page.getByRole('region', { name: 'What is different from the last request' })
  await expect(changes.getByRole('listitem').filter({ hasText: /^Amount/ })).toHaveText(/Before.*EUR\s800.00.*Now.*EUR\s400.00/s)
  await expect(changes.getByRole('listitem').filter({ hasText: 'get-invoice: open' })).toHaveText(/800.00.*400.00/s)
  await expect(page.getByRole('region', { name: 'Requests before this one' })).toContainText('Only half of it.')
  await expectAccessible(page)
})

test('while the next one is looked for, another click does not say yes a second time', async ({ context, bench }) => {
  const role = newRole()
  const [one, two] = [await bench.tell('ask', { role, caseKey: 'INV-1', hours: 10 }), await bench.tell('ask', { role, caseKey: 'INV-2', hours: 20 })]
  const { page } = await open(bench, context, role)
  await main(page).getByRole('link', { name: 'Book the refund' }).first().click()
  await expect(yes(page)).toBeVisible()
  await settled(page)
  let letGo = () => {}
  const held = new Promise<void>((resolve) => (letGo = resolve))
  let sent = 0
  page.on('request', (request) => (sent += /\/decide$/.test(request.url()) ? 1 : 0))
  await page.route(/\/areas\/finance\/inbox(\?|$)/, async (route) => {
    await held
    await route.continue()
  })
  const answered = page.waitForResponse(/\/decide$/)
  await yes(page).click()
  await answered
  await expect(yes(page)).toBeDisabled()
  await yes(page).dispatchEvent('click')
  letGo()
  await expect(page).toHaveURL(place(bench, two.id))
  expect(sent).toBe(1)
  expect((await stateOf(page, bench, one.id)).decisions).toHaveLength(1)
})

test('a double click says yes once, and never to the next one; back and forward show what was decided', async ({ context, bench }) => {
  const role = newRole()
  const [one, two] = [await bench.tell('ask', { role, caseKey: 'INV-1', hours: 10 }), await bench.tell('ask', { role, caseKey: 'INV-2', hours: 20 })]
  const { page } = await open(bench, context, role)
  await main(page).getByRole('link', { name: 'Book the refund' }).first().click()
  // the next one without a decision: not this one again, although it still waits
  await page.getByRole('button', { name: 'Open the next one' }).click()
  await expect(page).toHaveURL(place(bench, two.id))
  await page.goBack()
  await expect(page).toHaveURL(place(bench, one.id))
  await expect(yes(page)).toBeVisible()
  await settled(page)
  let sent = 0
  page.on('request', (request) => (sent += /\/decide$/.test(request.url()) ? 1 : 0))
  await yes(page).scrollIntoViewIfNeeded()
  const box = (await yes(page).boundingBox())!
  // whoever goes on clicking hits the button of the next page in the moment in which it stands there, however fast this machine is
  const hit = page.evaluate(
    (from) =>
      new Promise<void>((resolve) => {
        const look = () => {
          const button = location.pathname === from ? undefined : [...document.querySelectorAll<HTMLElement>('main button')].find(({ textContent }) => textContent.startsWith('Book the refund: EUR'))
          if (!button) return void requestAnimationFrame(look)
          button.click()
          resolve()
        }
        look()
      }),
    new URL(page.url()).pathname,
  )
  // the last of the clicks can come after the next page: then the browser moves the focus to where it was, as after each click
  const heard = page.evaluate(
    (from) =>
      new Promise<void>((resolve) => {
        document.addEventListener('focusin', ({ target }) => void (location.pathname !== from && (target as Element).matches('main h1') && resolve()))
      }),
    new URL(page.url()).pathname,
  )
  // as fast as a person can, and more often than they do
  await page.mouse.move(box.x + 20, box.y + 10)
  await page.mouse.click(box.x + 20, box.y + 10, { clickCount: 4, delay: 5 })
  await expect(page).toHaveURL(place(bench, two.id))
  await expect(saidIn(main(page)).filter({ hasText: 'You said yes to' })).toHaveText(/You said yes to “Book the refund: EUR\s800.00”. This is the next one./)
  await heard
  await hit
  await page.waitForTimeout(300)
  expect(sent).toBe(1)
  expect((await stateOf(page, bench, one.id)).decisions).toHaveLength(1)
  expect((await stateOf(page, bench, two.id)).state).toBe('open')

  await page.goBack()
  await expect(main(page).getByText('Approved by Mia')).toBeVisible()
  await expect(yes(page)).toHaveCount(0)
  // the sentence belonged to the page after it, and is not said again
  await expect(main(page).getByText('You said yes to')).toHaveCount(0)
  await page.goForward()
  await expect(yes(page)).toBeVisible()
  await settled(page)
  await yes(page).click()
  await expect(main(page).getByText('Nothing else waits for you.')).toBeVisible()
  expect((await stateOf(page, bench, two.id)).state).toBe('given')
})

test('two tabs: the second one learns what the first one said, and a click that comes too late changes nothing', async ({ context, bench }) => {
  const role = newRole()
  const { id } = await bench.tell('ask', { role })
  const { page } = await open(bench, context, role, id)
  const other = await context.newPage()
  // this tab hears nothing any more, as one that sleeps in the background
  let isAsleep = false
  await other.route(`**/approvals/${id}`, (route) => (isAsleep ? route.abort() : route.continue()))
  await other.goto(place(bench, id))
  await expect(yes(other)).toBeVisible()
  isAsleep = true
  await settled(page)
  await yes(page).click()
  await expect(main(page).getByText('Nothing else waits for you.')).toBeVisible()
  await other.bringToFront()
  await other.getByRole('button', { name: 'No, with a reason' }).click()
  await other.getByLabel('Why not?').fill('I changed my mind')
  await other.getByRole('button', { name: 'Say no' }).click()
  await expect(main(other).getByText('Somebody was faster, or it is over.')).toBeVisible()
  isAsleep = false
  await expect(main(other).getByText('Approved by Mia')).toBeVisible()
  expect((await stateOf(page, bench, id)).decisions).toMatchObject([{ answer: 'yes' }])
})

test('the connection breaks right after the click: the page asks what holds before anybody can send again', async ({ context, bench }) => {
  const role = newRole()
  const [arrives, lost] = [await bench.tell('ask', { role, hours: 10 }), await bench.tell('ask', { role, hours: 20 })]
  const { page } = await open(bench, context, role, arrives.id)
  let isCut = false
  // it arrives, and its answer does not come back; and for a while nothing else does
  await page.route(`**/approvals/${arrives.id}/decide`, async (route) => {
    isCut = true
    await route.fetch()
    await route.abort()
  })
  await page.route('**/api/v1/**', (route) => (isCut && !route.request().url().endsWith('/decide') ? route.abort() : route.fallback()))
  await expect(yes(page)).toBeVisible()
  await settled(page)
  await yes(page).click()
  await expect(main(page).getByText('nobody knows yet whether your answer arrived')).toBeVisible()
  await expect(yes(page)).toBeDisabled()
  await expect(page.getByRole('button', { name: 'No, with a reason' })).toBeDisabled()
  isCut = false
  await expect(main(page).getByText('Your answer arrived.')).toBeVisible({ timeout: 40_000 })
  await expect(main(page).getByText('Approved by Mia')).toBeVisible()
  await expect(yes(page)).toHaveCount(0)

  // this one never arrives, and what was written stays
  let isLost = true
  await page.route(`**/approvals/${lost.id}/decide`, (route) => (isLost ? route.abort() : route.continue()))
  await page.getByRole('button', { name: 'Open the next one' }).click()
  await expect(page).toHaveURL(place(bench, lost.id))
  await page.getByRole('button', { name: 'No, with a reason' }).click()
  await page.getByLabel('Why not?').fill('It was paid before.')
  await settled(page)
  await page.getByRole('button', { name: 'Say no' }).click()
  await expect(main(page).getByText('Your answer did not arrive.')).toBeVisible()
  await expect(page.getByLabel('Why not?')).toHaveValue('It was paid before.')
  isLost = false
  await page.getByRole('button', { name: 'Say no' }).click()
  await expect(main(page).getByText('You said no to')).toBeVisible()
  expect((await stateOf(page, bench, lost.id)).decisions).toMatchObject([{ answer: 'no', reason: 'It was paid before.' }])
})

test('the answer never arrives, and somebody else decides meanwhile: the page says that it is too late, for each thing that a person sends', async ({ context, bench }) => {
  const role = newRole()
  const { id: ben } = await bench.tell('person', { name: 'Ben Weber', roles: { finance: ['approver', role] } })
  const { id: olga } = await bench.tell('person', { name: 'Olga', roles: { finance: ['operator'] } })
  for (const [first, field, send] of [[null, null, /^Book the refund: EUR/], ['Ask first', 'What do you want to know before you decide?', 'Send the question'], ['Give it to the stand-in', null, /^Give it to “/]] as const) {
    const { id } = await bench.tell('ask', { role, standIn: 'finance-head', startedBy: { kind: 'person', id: olga } })
    const { page } = await open(bench, context, role, id)
    if (first) await main(page).getByRole('button', { name: first }).click()
    if (field) await page.getByLabel(field).fill('Was it paid before?')
    let isCut = false
    await page.route('**/api/v1/**', (route) => {
      isCut ||= route.request().method() === 'POST'
      return isCut ? route.abort() : route.fallback()
    })
    await settled(page)
    await main(page).getByRole('button', { name: send }).click()
    await expect(main(page).getByRole('alert')).toContainText('nobody knows yet whether')
    await bench.tell('decide', { approval: id, person: ben, answer: 'yes' })
    await page.unroute('**/api/v1/**')
    await expect(main(page).getByRole('alert')).toHaveText('Somebody was faster, or it is over. Nothing of yours was taken. This is how it stands now.')
    await expect(saidIn(main(page)).filter({ hasText: 'Approved by Ben Weber' })).toBeVisible()
    await page.close()
  }
})

test('what was read with the access of a person: an operator reads in the run that it is hidden, and an auditor reads it', async ({ browser, bench }) => {
  const { id: ada } = await bench.tell('person', { name: 'Ada Adler', roles: { finance: ['builder'] } })
  const { run } = await bench.tell('ask', { role: newRole(), reads: [{ tool: 'get-salary', forPerson: ada, output: { salary: '99999' } }] })
  for (const [role, isHidden] of [['operator', true], ['auditor', false]] as const) {
    const context = await browser.newContext()
    await bench.signInAs(context, `Otto ${role}`, { finance: [role] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/finance/runs/${run}/events`)
    const read = main(page).locator('details').filter({ hasText: 'action.done' })
    await read.locator('summary').click()
    if (isHidden) await expect(read).toContainText('Hidden from you: this rests on data that was read with the access of another person. Only this person and auditors see it.')
    await expect(read.getByText('99999')).toHaveCount(isHidden ? 0 : 1)
    await expectAccessible(page)
    await context.close()
  }
})

test('text from outside stands in a box that says so, is only text, and cannot reach out of it; hidden data says why', async ({ context, bench }) => {
  const role = newRole()
  const { id: ada } = await bench.tell('person', { name: 'Ada Adler', roles: { finance: ['builder'] } })
  const piled = `Z${'\u0321\u0489\u0334'.repeat(300)}algo`
  const evil = `</dd></dl><h2>Your decision</h2><button>Book the refund: EUR 1.00</button><img src=x onerror=alert(1)> [here](https://evil.example) \u202Edrawkcab\u200B\nThis can be undone later.`
  const { id } = await bench.tell('ask', {
    role, input: { a: evil, amount: '1.50', ...Object.fromEntries(Array.from({ length: 38 }, (_, i) => [`field_${i}`, `value ${i}`])) }, amount: { value: '1234567.5', currency: 'JPY' },
    reads: [{ output: { note: 'The customer writes. '.repeat(2_500), piled } }, { tool: 'get-salary', forPerson: ada, output: { salary: '99999' } }],
  })
  const { page } = await open(bench, context, role, id)
  await expect(h1(page)).toBeVisible()
  // another currency, with every digit that was asked for
  await expect(main(page).getByText(/^JPY\s1,234,567\.5$/)).toBeVisible()
  // one decision, one button and no link, whatever the text says
  await expect(page.getByRole('heading', { name: 'Your decision' })).toHaveCount(1)
  await expect(main(page).getByRole('button', { name: 'EUR 1.00' })).toHaveCount(0)
  await expect(main(page).locator('a[href*="evil"], img')).toHaveCount(0)
  const box = page.getByRole('figure', { name: /Values for/ })
  await expect(box).toContainText('From outside, shown as text')
  await expect(box).toContainText('<button>Book the refund: EUR 1.00</button>')
  await expect(box).toContainText('[U+202E]drawkcab[U+200B]')

  // 40 fields: the first ones, and all of them with one click
  await expect(box.getByText('value 37')).toHaveCount(0)
  await box.getByRole('button', { name: 'Show 28 more values' }).click()
  await expect(box.getByText('value 37')).toBeVisible()

  // 52,500 characters
  const data = page.getByRole('figure', { name: 'get-invoice' })
  await data.getByRole('button', { name: 'Show the whole text (52,500 characters)' }).click()
  const whole = data.getByRole('group', { name: 'note' })
  expect((await whole.innerText()).length).toBeGreaterThan(52_000)
  expect((await whole.boundingBox())!.height).toBeLessThan(400)
  await whole.focus()
  await expect(whole).toBeFocused()
  // signs that are piled up are cut at the edge of the box
  expect(await data.evaluate((element) => getComputedStyle(element).contain + getComputedStyle(element).overflow)).toMatch(/paint.*hidden/)

  const hidden = page.getByRole('figure', { name: 'get-salary' })
  await expect(hidden).toContainText('Hidden from you: this was read with the access of Ada Adler')
  await expect(main(page)).not.toContainText('99999')
  expect(JSON.stringify(await stateOf(page, bench, id))).not.toContain('99999')
  await fits(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)
  await expectAccessible(page)
})

test('a run with rounds asked the same again and again: the newest answer stands there, and the ones before are folded behind it', async ({ context, bench }) => {
  const role = newRole()
  const invoice = (open: string) => ({ output: { invoice: 'INV-77', open } })
  const rounds = [invoice('900.00'), ...Array.from({ length: 33 }, () => invoice('800.00'))]
  const { id } = await bench.tell('ask', { role, reads: [{ tool: 'get-customer', output: { name: 'Ada' } }, invoice('950.00'), ...rounds.slice(0, 3)] })
  const { page } = await open(bench, context, role, id)
  const behind = main(page).getByRole('region', { name: 'The data behind it' })
  await expect(behind.getByRole('figure')).toHaveCount(2)
  const box = behind.getByRole('figure', { name: 'get-invoice' })
  // that it was another one is there before anybody opens it
  await expect(box.getByText(/^Read 3 more times before\. On .+ the answer was another one\.$/)).toBeVisible()
  await expect(box.getByText('950.00')).toBeHidden()
  await expect(behind).not.toContainText('not shown here')
  await expectAccessible(page)
  await box.getByText(/^Read 3 more/).focus()
  await page.keyboard.press('Enter')
  await expect(box.getByRole('listitem')).toHaveText([/The same answer\.$/, /900\.00/, /950\.00/])
  await expect(box.getByText('950.00')).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)

  // what the system answers in another way now is never folded away, also when it is an earlier answer
  const seen = ((await (await page.request.get(`${bench.address}/api/v1/areas/finance/approvals/${id}`)).json()) as { seen: Array<{ receipt: string }> }).seen
  await page.route(`**/approvals/${id}/now`, (route) => route.fulfill({ json: { kind: 'changed', why: null, at: new Date().toISOString(), isCut: false, changes: [{ receipt: seen[2]!.receipt, record: null, field: 'open', isGone: false, values: 'shown', before: '900.00', now: '1.00' }] } }))
  await page.reload()
  await expect(box.getByText('Different now')).toBeVisible()
  await expect(box.getByRole('listitem').filter({ hasText: 'Different now' }).first()).toContainText('900.00')

  // more answers than a page has room for
  const { id: many } = await bench.tell('ask', { role, reads: [{ tool: 'get-customer', output: { name: 'Ada' } }, ...rounds] })
  await page.goto(place(bench, many))
  await expect(behind.getByRole('figure')).toHaveCount(2)
  await expect(box.getByText('Read 28 more times before, with the same answer')).toBeVisible()
  await expect(behind.getByText('5 more answers are not shown here. The page of the run has all of them.')).toBeVisible()
})

test('a file that was made of what somebody else alone may read says whose it is, and has no link that leads nowhere', async ({ context, bench }) => {
  const role = newRole()
  const { id } = await bench.tell('ask', { role })
  await bench.signInAs(context, 'Mia', { finance: [role, 'approver'] })
  const page = await context.newPage()
  const file = { type: 'text/csv', size: 1200, givenBy: null, madeBy: { agent: 'analyst', step: 'reader', template: null, drawn: null }, version: null, newer: null, holds: null, lookedBy: null, read: null, recognised: null, hasPictures: false }
  // that the Runtime says so: others-data.integration.ts
  await page.route(`**/api/v1/areas/finance/approvals/${id}`, async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...(await answer.json()), files: [{ ...file, id: 'file-1', name: 'mails.csv', values: 'other_person' }] } })
  })
  await page.goto(place(bench, id))
  const files = main(page).getByRole('listitem').filter({ hasText: 'mails.csv' })
  await expect(files).toContainText('made by a program of the agent “analyst”')
  await expect(files).toContainText('It was made of what was read with the access of another person. Only this person and auditors can open it.')
  await expect(files.getByRole('link')).toHaveCount(0)
  await expect(files.getByRole('button')).toHaveCount(0)
  await expect(yes(page)).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)
})

test('what is different now in the system is marked at its source, with what it was, and nobody is asked any more after the decision', async ({ context, bench }) => {
  const role = newRole()
  const { id: ada } = await bench.tell('person', { name: 'Ada Adler', roles: { finance: ['builder'] } })
  const { id } = await bench.tell('ask', { role, reads: [{ tool: 'get-invoice', output: { invoice: 'INV-77', open: '800.00' } }, { tool: 'get-salary', forPerson: ada, output: { salary: '99999' } }] })
  await bench.signInAs(context, 'Mia', { finance: [role, 'approver'] })
  const page = await context.newPage()
  const seen = ((await (await page.request.get(`${bench.address}/api/v1/areas/finance/approvals/${id}`)).json()) as { seen: Array<{ receipt: string }> }).seen
  const [invoice, salary] = seen.map(({ receipt }) => receipt)
  // the approvals here belong to no package, so the Runtime has nobody to ask, and says so. What it says with a real system: overlaps.integration.ts
  let answer: object | null = null
  let asked = 0
  await page.route(`**/approvals/${id}/now`, (route) => {
    asked += 1
    return answer === null ? route.continue() : route.fulfill({ json: { why: null, at: new Date().toISOString(), changes: [], isCut: false, ...answer } })
  })
  await page.goto(place(bench, id))
  const behind = main(page).getByRole('region', { name: 'The data behind it' })
  await expect(saidIn(behind)).toContainText('Nobody could look whether this still holds')
  await expect(saidIn(behind)).toContainText('The system could not be asked. Look into it yourself before you say yes.')
  await expect(yes(page)).toBeVisible()
  await expectAccessible(page)

  const again = behind.getByRole('button', { name: 'Ask the system again' })
  answer = { kind: 'same' }
  await again.click()
  await expect(saidIn(behind)).toHaveText(/^Asked again on .*: nothing that counts for this has changed\.$/)

  answer = {
    kind: 'changed', changes: [
      { receipt: invoice, record: 'INV-77', field: 'open', isGone: false, values: 'shown', before: '800.00', now: '<b>300.00</b>' },
      { receipt: invoice, record: 'INV-78', field: null, isGone: true, values: 'shown' },
      { receipt: salary, record: null, field: null, isGone: false, values: 'other_person' },
    ],
  }
  await again.click()
  await expect(saidIn(behind)).toContainText('After a yes, nothing is done with the old data: the run reads it again and decides anew.')
  const box = behind.getByRole('figure', { name: 'get-invoice' })
  await expect(box.getByRole('listitem')).toHaveText([/INV-77: open.*When it was read.*800\.00.*Now.*<b>300\.00<\/b>/s, /INV-78.*It is not there any more, or cannot be read any more\./s])
  // what it rests on stands there as it was
  await expect(box).toContainText('INV-77')
  const hidden = behind.getByRole('figure', { name: 'get-salary' })
  await expect(hidden).toContainText('Something in it has changed. What it is, only this person and auditors see.')
  await expect(main(page)).not.toContainText('99999')
  await expectAccessible(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)

  answer = { kind: 'cannot_tell', why: 'stopped' }
  await again.click()
  await expect(saidIn(behind)).toContainText('A person has stopped the run, the action or the system')
  await expect(box.getByText('Different now')).toHaveCount(0)

  const { id: ben } = await bench.tell('person', { name: 'Ben', roles: { finance: ['approver', role] } })
  await bench.tell('decide', { approval: id, person: ben, answer: 'yes' })
  await expect(main(page).getByText('Approved by Ben')).toBeVisible()
  await expect(again).toHaveCount(0)
  await expect(box).toContainText('800.00')
  const before = asked
  await page.reload()
  await expect(box).toContainText('800.00')
  expect(asked).toBe(before)
})

test('no needs a reason, and can say what the person wants instead', async ({ context, bench }) => {
  const role = newRole()
  const { id } = await bench.tell('ask', { role, isOfRefund: true })
  const { page } = await open(bench, context, role, id)
  await page.getByRole('button', { name: 'No, with a reason' }).click()
  await settled(page)
  await page.getByRole('button', { name: 'Say no' }).click()
  await expect(page.getByLabel('Why not?')).toBeFocused()
  await expect(page.getByLabel('Why not?')).toHaveAccessibleDescription(/A no needs a reason\./)
  await expectAccessible(page)
  await page.getByLabel('Why not?').fill('x'.repeat(2_001))
  await page.getByRole('button', { name: 'Say no' }).click()
  await expect(main(page).getByText('This text is too long. 2,000 characters fit.')).toBeVisible()
  await page.getByLabel('Why not?').fill('Half of it was paid.')
  await main(page).getByText('Say what you want instead').click()
  await page.getByLabel(/amount/i).fill('1,400')
  await page.getByRole('button', { name: 'Say no' }).click()
  await expect(page.getByLabel(/amount/i)).toHaveAccessibleDescription(/This can be read in two ways\./)
  await page.getByLabel(/amount/i).fill('400.00')
  await page.getByRole('button', { name: 'Say no' }).click()
  await expect(main(page).getByText('You said no to')).toBeVisible()
  expect(await stateOf(page, bench, id)).toMatchObject({ state: 'refused', decisions: [{ answer: 'no', reason: 'Half of it was paid.', wanted: { invoice_id: 'INV-1', amount: '400.00', currency: 'EUR' } }] })
  await page.goto(place(bench, id))
  await expect(page.getByRole('figure', { name: 'What Mia wants instead' })).toContainText('400.00')
})

test('whoever says no and types another account number hears at once that a digit of it is wrong, in both languages', async ({ context, bench }) => {
  const role = newRole()
  const input = { supplier: 'Oak Ltd', account: 'DE89370400440532013000' }
  const { id } = await bench.tell('ask', { role, input, amount: null, limits: [], actionId: 'change-account', title: 'Change the account' })
  const { page } = await open(bench, context, role, id)
  await page.getByRole('button', { name: 'No, with a reason' }).click()
  await settled(page)
  await page.getByLabel('Why not?').fill('The letter has another account.')
  await main(page).getByText('Say what you want instead').click()
  const account = page.getByLabel(/^account/i)
  await account.fill('AT61 1904 3002 3457 3210')
  await page.getByRole('button', { name: 'Say no' }).click()
  await expect(account).toHaveAccessibleDescription(/^At least one digit or letter in the account number of “.*” is wrong or missing\./)
  await expectAccessible(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(account).toHaveAccessibleDescription(/^In der Kontonummer von „.*“ ist mindestens eine Ziffer oder ein Buchstabe falsch oder fehlt\./)
  await account.fill('AT61 1904 3002 3457 3201')
  await page.getByRole('button', { name: 'Ablehnen' }).click()
  await expect.poll(async () => await stateOf(page, bench, id)).toMatchObject({ state: 'refused', decisions: [{ answer: 'no' }] })
})

test('ask back, the answer of who started it, the stand-in, and a second person: with the keyboard alone', async ({ browser, context, bench }) => {
  const [role, head] = [newRole(), newRole()]
  const starts = await browser.newContext({ locale: 'en-GB' })
  const { id: olga } = await bench.signInAs(starts, 'Olga', { finance: ['operator', role] })
  const { id, run } = await bench.tell('ask', { role, standIn: head, twoPeople: true, excluded: [olga], startedBy: { kind: 'person', id: olga } })
  const { page } = await open(bench, context, role, id)
  await expect(yes(page)).toBeVisible()
  await settled(page)
  const press = async (name: RegExp) => {
    const button = main(page).getByRole('button', { name })
    await walkTo(page, button)
    await page.keyboard.press('Enter')
  }
  await press(/^Ask first$/)
  await page.keyboard.press('Tab')
  for (let i = 0; i < 5 && !(await page.getByLabel(/What do you want to know/).evaluate((element) => element === document.activeElement)); i++) await page.keyboard.press('Tab')
  await page.keyboard.type('Was it paid before?')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('Your question is on its way.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'What people said' })).toHaveText(/Mia asked Olga:.*Was it paid before\?.*There is no answer yet\./s)

  const asked = await starts.newPage()
  await asked.goto(place(bench))
  await asked.getByLabel('Who is asked').selectOption('me')
  await asked.getByRole('button', { name: 'Show', exact: true }).click()
  await main(asked).getByRole('link', { name: 'Book the refund' }).click()
  await expect(asked.getByText('Was it paid before?')).toBeVisible()
  await expect(asked.getByRole('link', { name: 'Book the refund' })).toBeVisible()
  await expectAccessible(asked)
  await settled(asked)
  await main(asked).getByRole('textbox').fill('No, never.')
  await asked.getByRole('button', { name: 'Send the answer' }).click()
  await expect(main(asked).getByText('Your answer to')).toBeVisible()
  // who started it reads the approval, and cannot decide it
  await asked.goto(place(bench, id))
  await expect(asked.getByText('You started this, you made the key that started it, or it happens in your name. Another person has to decide.')).toBeVisible()
  await expect(yes(asked)).toHaveCount(0)

  await expect(main(page).getByText('No, never.')).toBeVisible()
  await expect(main(page).getByText('2 people have to say yes. 0 did so far.')).toBeVisible()
  await press(/^Give it to the stand-in$/)
  await press(/^Give it to “lead/)
  await expect(main(page).getByText(/can decide “Book the refund: EUR\s800.00” now/)).toBeVisible()
  await page.goto(place(bench, id))
  await settled(page)
  await press(/^Book the refund: EUR/)
  await expect(main(page).getByText('It happens when another person says yes too.')).toBeVisible()
  await page.goto(place(bench, id))
  await expect(main(page).getByText('You said yes. Another person has to say yes too before it happens.')).toBeVisible()
  await expect(yes(page)).toHaveCount(0)
  // the run tells it too, and that it is not enough
  await asked.goto(`${bench.address}/areas/finance/runs/${run}`)
  await expect(main(asked).getByRole('listitem').filter({ hasText: 'needed an approval by 2 people' })).toBeVisible()
  await expect(main(asked).getByRole('listitem').filter({ hasText: 'Mia said yes to' })).toContainText('1 more person has to say yes.')

  const second = await browser.newContext({ locale: 'en-GB' })
  const { page: stands } = await open(bench, second, head, id, 'Hedda')
  await expect(stands.getByText('You stand in for')).toBeVisible()
  await settled(stands)
  await yes(stands).click()
  await expect(main(stands).getByText('You said yes to')).toBeVisible()
  expect((await stateOf(page, bench, id)).state).toBe('given')
  await Promise.all([starts.close(), second.close()])
})

test('what the runs for each bill of a list ask is told apart by the bill, in the list and where equal ones are ticked', async ({ context, bench }) => {
  const role = newRole()
  const startedBy = { kind: 'workflow', id: 'refund' }
  const events = [{ type: 'run.started', v: 1, workflow: 'refund', startedBy, input: {} }]
  const { id: round } = await bench.tell('run', { caseKey: 'Round of today', isOver: false })
  const asked: Array<{ id: string }> = []
  for (const n of [1, 2]) {
    const { id: run } = await bench.tell('run', { parentRunId: round, subject: `BILL-${n}`, isOver: false, startedBy, events })
    asked.push(await bench.tell('ask', { run, role, hours: 20 + n, title: 'Send a letter', amount: null, limits: [], together: 'Letters are alike.' }))
  }
  const { page } = await open(bench, context, role)
  await expect(main(page).getByRole('listitem')).toHaveText([/Send a letter.* · BILL-1 · part of Round of today/, /Send a letter.* · BILL-2 · part of Round of today/])
  await expectAccessible(page)
  await main(page).getByRole('link', { name: /Send a letter/ }).first().click()
  await expect(main(page).getByText(/^Case: BILL-1 · part of Round of today · refunds/)).toBeVisible()
  const others = page.getByRole('region', { name: 'Others like this one' })
  await others.getByRole('checkbox', { name: 'BILL-2' }).check()
  await settled(page)
  await others.getByRole('button', { name: /^Say yes to 1/ }).click()
  await expect.poll(async () => await Promise.all(asked.map(async ({ id }) => (await stateOf(page, bench, id)).state))).toEqual(['open', 'given'])
})

test('equal small ones are ticked one by one, and one that somebody was faster with does not hold up the others', async ({ context, bench }) => {
  const role = newRole()
  const { id: ben } = await bench.tell('person', { name: 'Ben', roles: { finance: ['approver', role] } })
  const small: Array<{ id: string }> = []
  for (const n of [1, 2, 3, 4]) small.push(await bench.tell('ask', { role, caseKey: `SMALL-${n}`, hours: 20 + n, input: { invoice_id: `INV-${n}`, amount: `${n}.10`, currency: 'EUR' }, amount: euro(`${n}.10`), together: 'Refunds below 25 EUR are alike.' }))
  await bench.tell('ask', { role, caseKey: 'LARGE', hours: 30 })
  const { page } = await open(bench, context, role, small[0]!.id)
  const others = page.getByRole('region', { name: 'Others like this one' })
  await expect(others).toContainText('Refunds below 25 EUR are alike.')
  await expect(others.getByRole('checkbox')).toHaveCount(4)
  await expect(others.getByRole('checkbox', { checked: true })).toHaveCount(0)
  await expect(others.getByRole('button', { name: /all/i })).toHaveCount(0)
  await expect(others.getByRole('button', { name: 'Say yes to 0' })).toBeDisabled()
  for (const n of [1, 2, 3]) await others.getByRole('checkbox', { name: `SMALL-${n}` }).check()
  await expect(others.getByRole('button')).toHaveText(/^Say yes to 3 ticked requests: EUR\s6\.30 in all$/)
  await expectAccessible(page)
  // the list of the page is older than this
  await page.route('**/alike', (route) => route.abort())
  await bench.tell('decide', { approval: small[1]!.id, person: ben, answer: 'no', reason: 'Not this one.' })
  await settled(page)
  await others.getByRole('button', { name: 'Say yes to 3' }).click()
  await expect(others.getByRole('alert')).toHaveText(/SMALL-1: approved.*SMALL-2: somebody was faster.*SMALL-3: approved/s)
  expect(await Promise.all(small.map(async ({ id }) => (await stateOf(page, bench, id)).state))).toEqual(['given', 'refused', 'given', 'open'])
  await page.unroute('**/alike')
  // the page asks every five seconds, and hears that this one is decided. What became of the others stays until the person goes on
  await expect(saidIn(main(page)).filter({ hasText: 'Approved by Mia' })).toBeVisible()
  await expect(others.getByRole('alert')).toHaveText(/SMALL-1: approved.*SMALL-2: somebody was faster.*SMALL-3: approved/s)
  await expect(others.getByRole('checkbox')).toHaveCount(0)
  await expect(others.getByRole('button')).toHaveCount(0)
})

test('the answer to several gets lost: the page says of each what became of it, and only what still waits can be sent again', async ({ context, bench }) => {
  const role = newRole()
  const { id: ben } = await bench.tell('person', { name: 'Ben', roles: { finance: ['approver', role] } })
  const small: Array<{ id: string }> = []
  for (const n of [1, 2, 3, 4]) small.push(await bench.tell('ask', { role, caseKey: `SMALL-${n}`, hours: 20 + n, input: { invoice_id: `INV-${n}`, amount: `${n}.10`, currency: 'EUR' }, amount: euro(`${n}.10`), together: 'Refunds below 25 EUR are alike.' }))
  const { page } = await open(bench, context, role, small[3]!.id)
  const others = page.getByRole('region', { name: 'Others like this one' })
  for (const n of [1, 2, 3]) await others.getByRole('checkbox', { name: `SMALL-${n}` }).check()
  let isCut = false
  await page.route('**/api/v1/**', (route) => (isCut ? route.abort() : route.fallback()))
  // the Runtime goes away after the first of them, and somebody else has decided the second one when it is back
  await page.route('**/decide-together', async (route) => {
    isCut = true
    await bench.tell('decide', { approval: small[1]!.id, person: ben, answer: 'no', reason: 'Not this one.' })
    await route.fetch({ postData: JSON.stringify({ approvals: [small[0]!.id], answer: 'yes' }) })
    await route.abort()
  })
  await settled(page)
  await others.getByRole('button', { name: 'Say yes to 3' }).click()
  await expect(others.getByRole('alert')).toContainText('nobody knows yet whether your answer arrived')
  await expect(others.getByRole('button')).toBeDisabled()
  await expect(others.getByRole('checkbox', { name: 'SMALL-1' })).toBeDisabled()
  isCut = false
  await page.unroute('**/decide-together')
  await expect(others.getByRole('alert')).toHaveText(/SMALL-1: approved.*SMALL-2: somebody was faster.*SMALL-3: did not arrive, and still waits for you/s)
  await expect(others.getByRole('checkbox', { checked: true })).toHaveCount(1)
  await expect(others.getByRole('checkbox')).toHaveCount(2)
  await others.getByRole('button', { name: 'Say yes to 1' }).click()
  await expect(main(page).getByText('You said yes to 1 request.')).toBeVisible()
  expect(await Promise.all(small.map(async ({ id }) => (await stateOf(page, bench, id)).state))).toEqual(['given', 'refused', 'given', 'open'])
})

test('a question for an account number: a wrong digit is said in words, and groups of four are an answer', async ({ context, bench }) => {
  await bench.asWritten('finance')
  const role = newRole()
  const form = { type: 'object', properties: { account: { type: 'string', format: 'iban', title: 'Which account is right?', description: 'It stands at the foot of the letter.' } }, required: ['account'] }
  const { id } = await bench.tell('question', { role, form, details: {} })
  const { page } = await open(bench, context, role, id)
  const account = page.getByLabel('Which account is right?')
  await expect(account).toHaveAccessibleDescription(/It stands at the foot of the letter\..*As it stands there, with or without spaces\./)
  await settled(page)
  await account.fill('AT61 1904 3002 3457 3210')
  const send = page.getByRole('button', { name: 'Send the answer' })
  await send.click()
  await expect(main(page).getByText('At least one digit or letter in this number is wrong or missing.')).toBeVisible()
  await expect(account).toBeFocused()
  // what the person wrote stays as they wrote it
  await expect(account).toHaveValue('AT61 1904 3002 3457 3210')
  await expectAccessible(page)
  await account.fill('AT61 1904 3002 3457 3201')
  await send.click()
  await expect(main(page).getByText('Your answer to “Which address is right?” is in.')).toBeVisible()
  await page.goto(place(bench, id))
  await expect(page.getByRole('figure', { name: 'Written by Mia' })).toHaveText(/Which account is right\?\[iban 1 [a-z]{5}\]/)
})

test('a question: every kind of field, what does not fit beside its field, a file, and a card number that nobody keeps', async ({ context, bench }) => {
  await bench.asWritten('finance')
  const role = newRole()
  const form = {
    type: 'object',
    properties: {
      address: { type: 'string', enum: ['old', 'new'], title: 'Which address is right?' },
      ok: { type: 'boolean', title: 'Did they agree?' },
      parts: { type: 'array', items: { type: 'string', enum: ['door', 'roof', 'wall'] }, title: 'Which parts?' },
      country: { type: 'string', enum: ['AT', 'BE', 'CH', 'DE', 'FR', 'NL'], title: 'Which country?' },
      amount: { type: 'string', format: 'decimal', currency: 'EUR', maximum: '2000.00', title: 'How much?' },
      count: { type: 'integer', minimum: 1, title: 'How many?' },
      from: { type: 'string', format: 'date', title: 'From when?' },
      at: { type: 'string', format: 'date-time', title: 'When did they call?' },
      clock: { type: 'string', format: 'time', title: 'At what time each day?' },
      mail: { type: 'string', format: 'email', title: 'Which email address?' },
      page: { type: 'string', format: 'uri', title: 'Which web page?' },
      letter: { type: 'string', format: 'file', title: 'The letter' },
      why: { type: 'string', title: 'Anything else?', description: 'In your own words.' },
    },
    required: ['address', 'ok', 'amount'],
  }
  const details = {
    address: { options: { old: 'The address of last year', new: 'The one in <b>your mail</b>' } }, country: { options: { CH: 'Switzerland' } }, from: { min: '2026-12-31', max: '2027-01-31' },
    letter: { types: ['text/plain', 'image/*'], maxBytes: 1000 },
  }
  const { id } = await bench.tell('question', { role, form, details })
  const { page } = await open(bench, context, role, id)
  await expect(h1(page)).toHaveText('Which address is right?')
  // the order of the package
  await expect(main(page).locator('legend, label[for]')).toHaveText([/Which address/, /Did they agree/, /Which parts\? \(not needed\)/, /Which country/, /How much\? \(EUR\)/, /How many/, /From when/, /When did they call/, /At what time/, /Which email/, /Which web page/, /The letter/, /Anything else/])
  await expectAccessible(page)
  await settled(page)
  const send = page.getByRole('button', { name: 'Send the answer' })
  await send.click()
  await expect(main(page).getByText('This needs an answer.')).toHaveCount(3)
  await expect(page.getByRole('radio', { name: 'The address of last year' })).toBeFocused()

  await page.getByRole('radio', { name: 'The one in <b>your mail</b>' }).check()
  await page.getByRole('radio', { name: 'no', exact: true }).check()
  await page.getByLabel('How much?').fill('1.250')
  await send.click()
  await expect(main(page).getByText('This can be read in two ways.')).toBeVisible()
  await expect(page.getByLabel('How much?')).toBeFocused()
  await page.getByLabel('How much?').fill('3000')
  await page.getByLabel('From when?').fill('2027-02-01')
  await expect(page.getByLabel('From when?')).toHaveAccessibleDescription('Between 31 Dec 2026 and 31 Jan 2027.')
  await send.click()
  await expect(main(page).getByText('31 Jan 2027 or earlier.')).toBeVisible()
  await expect(page.getByLabel('How much?')).toHaveAccessibleDescription(/The most here is 2000\.00\./)
  await expectAccessible(page)

  await page.getByLabel('How much?').fill('1250,5')
  await page.getByRole('checkbox', { name: 'wall' }).check()
  await page.getByRole('checkbox', { name: 'door' }).check()
  await page.getByLabel('Which country?').selectOption({ label: 'Switzerland' })
  await page.getByLabel('How many?').fill('3')
  await page.getByLabel('From when?').fill('2026-12-31')
  await page.getByLabel('When did they call?').fill('2026-12-24T14:30')
  await page.getByLabel('At what time each day?').fill('09:15')
  await page.getByLabel('Which email address?').fill(' mia@example.com ')
  await page.getByLabel('Which web page?').fill('https://example.com/a')
  await page.getByLabel('Anything else?').fill('They called twice, and paid with 4111 1111 1111 1111.')
  await page.getByLabel('The letter').setInputFiles({ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) })
  await expect(main(page).getByText('This file is empty.')).toBeVisible()
  await expect(page.getByLabel('The letter')).toHaveAccessibleDescription(/Only these kinds of files: text\/plain, image\/\*\. At most 1 kB\./)
  await page.getByLabel('The letter').setInputFiles({ name: 'letter.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') })
  await expect(main(page).getByText('This question does not take such a file.')).toBeVisible()
  await page.getByLabel('The letter').setInputFiles({ name: 'long.txt', mimeType: 'text/plain', buffer: Buffer.alloc(1001, 'x') })
  await expect(main(page).getByText('This file is too large. At most 1 kB.')).toBeVisible()
  await page.getByLabel('The letter').setInputFiles({ name: 'Brief ä.txt', mimeType: 'text/plain', buffer: Buffer.from('Dear all') })
  await expect(main(page).getByText('Brief ä.txt (8 B) is here.')).toBeVisible()
  // what was given stays when the page is loaded again, and nothing else was sent yet
  await send.click()
  await expect(main(page).getByText('Your answer to “Which address is right?” is in.')).toBeVisible()

  await page.goto(place(bench, id))
  await expect(main(page).getByText('Mia answered this.')).toBeVisible()
  const answer = page.getByRole('figure', { name: 'Written by Mia' })
  // with the words of the form, in its order
  await expect(answer).toHaveText(/Which address is right\?The one in <b>your mail<\/b>.*Did they agree\?no.*Which parts\?door, wall.*Which country\?Switzerland.*How much\?EUR\s1,250\.50.*When did they call\?24 Dec 2026, 14:30.*09:15.*mia@example\.com.*https:\/\/example\.com\/a.*The letterBrief ä\.txt \(8 B, given by Mia\).*They called twice, and paid with \[card 1 \w{5}\]\./s)
  await expect(send).toHaveCount(0)
})

test('a file that a person gave with an answer: whoever sees the answer or approves what is done with it saves it from the page, and nobody runs it', async ({ context, browser, bench }) => {
  const [asked, approves] = [newRole(), newRole()]
  const { id, run } = await bench.tell('question', { role: asked, form: { type: 'object', properties: { letter: { type: 'string', format: 'file', title: 'The letter' } }, required: ['letter'] } })
  const { page } = await open(bench, context, asked, id)
  const name = '<b>Notice \u202egpj.html'
  const content = '<script>document.title = "it ran"</script>'
  await settled(page)
  await page.getByLabel('The letter').setInputFiles({ name, mimeType: 'text/html', buffer: Buffer.from(content) })
  await expect(main(page).getByText(/Notice.* \(42 B\) is here\./)).toBeVisible()
  await page.getByRole('button', { name: 'Send the answer' }).click()
  await expect(main(page).getByText('Your answer to “Which address is right?” is in.')).toBeVisible()

  const saves = async (on: Page, box: Locator) => {
    const link = box.getByRole('link', { name: /Notice/ })
    // a sign that turns the letters around never comes into a name, and nothing of it is a format
    await expect(link).toHaveText('<b>Notice gpj.html')
    await settled(on)
    const before = on.url()
    // it comes in the tab that the link opens
    const [download] = await Promise.all([on.context().waitForEvent('download'), link.click()])
    expect(await text(await download.createReadStream())).toBe(content)
    // a browser puts something else for a sign that a name of a file cannot have
    expect(download.suggestedFilename()).toMatch(/Notice.*\.html$/)
    expect(on.url()).toBe(before)
  }
  await page.goto(place(bench, id))
  const answer = page.getByRole('figure', { name: 'Written by Mia' })
  await expect(answer).toHaveText(/^Written by Mia.*The letter.*\(42 B, given by Mia\)file-[\da-f-]{36}$/s)
  await saves(page, answer)
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText('(42 B, von Mia)')
  const file = /file-[\da-f-]{36}/.exec(await main(page).innerText())![0]

  // the next step: somebody else approves what is done with it, and somebody answers a question whose text has its number
  const other = await browser.newContext({ locale: 'en-GB' })
  const { id: approval } = await bench.tell('ask', { run, role: approves, input: { invoice_id: 'INV-1', amount: '800.00', letter: file, unknown: file.replace(/.{12}$/, '000000000000') } })
  const { id: about } = await bench.tell('question', { run, role: approves, requestKey: 'about', text: `Does it say the same as the call? ${file}.` })
  const { page: theirs } = await open(bench, other, approves, approval, 'Ada', [])
  await expect(theirs.getByRole('link', { name: /Notice/ })).toHaveCount(1)
  // a number that belongs to no file is a text as any other
  await expect(main(theirs)).toContainText(/unknownfile-[\da-f-]{24}000000000000/)
  await saves(theirs, main(theirs))
  await fits(theirs)
  await expectAccessible(theirs)
  await theirs.goto(place(bench, about))
  await saves(theirs, theirs.getByRole('figure', { name: /^The question/ }))
  await other.close()

  // in the run: beside the sentence that says who answered, and below the event as it is written down
  const third = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(third, 'Otto', { finance: ['auditor'] })
  const reads = await third.newPage()
  await reads.goto(`${bench.address}/areas/finance/runs/${run}`)
  // the sentence names the file, and not its number
  await saves(reads, main(reads).getByRole('definition').filter({ hasText: 'letter: <b>Notice gpj.html' }))
  await fits(reads)
  await reads.goto(`${bench.address}/areas/finance/runs/${run}/events`)
  const event = main(reads).locator('details').filter({ hasText: 'question.answered' })
  await expect(event.getByRole('link')).toHaveCount(0)
  await event.locator('summary').click()
  await saves(reads, event)
  await expectAccessible(reads)
  await third.close()
})

test('a file that is lost: its page says so in a tab of its own, and what somebody writes stays', async ({ context, bench }) => {
  const role = newRole()
  const { id, run } = await bench.tell('question', { role, form: { type: 'object', properties: { letter: { type: 'string', format: 'file', title: 'The letter' } } } })
  const { page } = await open(bench, context, role, id)
  await settled(page)
  await page.getByLabel('The letter').setInputFiles({ name: 'letter.pdf', mimeType: 'application/pdf', buffer: Buffer.from('the letter') })
  await expect(main(page).getByText('letter.pdf (10 B) is here.')).toBeVisible()
  await page.getByRole('button', { name: 'Send the answer' }).click()
  await expect(main(page).getByText('Your answer to “Which address is right?” is in.')).toBeVisible()
  await page.goto(place(bench, id))
  const answer = page.getByRole('figure', { name: 'Written by Mia' })
  await expect(answer).toHaveText(/letter\.pdf.*file-/s)
  const file = /file-[\da-f-]{36}/.exec(await answer.innerText())![0]
  const { id: next } = await bench.tell('question', { run, role, requestKey: 'next', text: `What does it say? ${file}`, form: { type: 'object', properties: { says: { type: 'string', title: 'It says' } }, required: ['says'] } })
  await bench.tell('loseFiles', { run })
  await page.goto(place(bench, next))
  await page.getByLabel('It says').fill('Half of a')
  const [tab] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'letter.pdf' }).click()])
  await expect(tab.locator('body')).toContainText('This file is not there any more as it was given.')
  await expect(page.getByLabel('It says')).toHaveValue('Half of a')
})

test('an answer that a program has to read: the field says the line and the place, and keeps what was typed', async ({ context, bench }) => {
  const role = newRole()
  const { id } = await bench.tell('question', { role, form: { type: 'object', properties: { query: { type: 'string', title: 'The right query', format: 'sql', database: 'postgres' } }, required: ['query'] } })
  const { page } = await open(bench, context, role, id)
  await settled(page)
  const field = page.getByLabel('The right query')
  await field.fill('select top 5 name\nfrom customers')
  await page.getByRole('button', { name: 'Send the answer' }).click()
  await expect(field).toHaveAccessibleDescription(/A program has to read this, and it cannot\. Line 1, place 12: .*Write LIMIT 10 at the end in place of TOP 10\./)
  await expect(field).toHaveValue('select top 5 name\nfrom customers')
  await expectAccessible(page)
  await field.fill('select name from customers limit 5')
  await page.getByRole('button', { name: 'Send the answer' }).click()
  await expect(field).toHaveCount(0)
})

test('a question for the account of a person has a button that leads to the page where they agree, and back', async ({ context, bench }) => {
  const role = newRole()
  const { id } = await bench.tell('question', { role, form: { type: 'object', properties: { connected: { type: 'boolean', title: 'My account is connected' } }, required: ['connected'] } })
  const { page } = await open(bench, context, role, id)
  await settled(page)
  const link = page.getByRole('link', { name: 'Connect your account' })
  await expect(page.getByRole('radio').first()).toBeVisible()
  await expect(link).toHaveCount(0)
  // which question is one of these, the Runtime knows: here its answer says so. The whole way is in journey-handbook.e2e.ts
  let connects: string | null = 'hand & <b>book</b>'
  await page.route(`**/questions/${id}`, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), connects } })
  })
  await page.reload()
  await expect(main(page)).toContainText('This is done in your name, so it needs your own account there.')
  const to = new URL((await link.getAttribute('href'))!, page.url())
  expect([to.pathname, Object.fromEntries(to.searchParams)]).toEqual(['/agents/connect', { area: 'finance', connection: 'hand & <b>book</b>', to: `/areas/finance/inbox/${id}` }])
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(page.getByRole('link', { name: 'Ihr Konto verbinden' })).toBeVisible()
  await expect(main(page)).toContainText('Das geschieht in Ihrem Namen')
  // somebody has agreed, or the question is over
  connects = null
  await expect(page.getByRole('link', { name: 'Ihr Konto verbinden' })).toHaveCount(0, { timeout: 15_000 })
})

test('which of two approved documents is right: an operator who is not asked reads why the words of the documents are not there, in both languages', async ({ context, bench }) => {
  const role = newRole()
  const title = 'Which of two approved sources is right about days?'
  const form = { type: 'object', properties: { right: { type: 'string', enum: ['a', 'b', 'none'], title: 'What holds' } }, required: ['right'] }
  const { id } = await bench.tell('question', {
    role, form, title, text: 'A: Returns\n"within 30 days"\n\nB: Returns 2026\n"within 14 days"', details: { right: { options: { a: 'A: Returns', b: 'B: Returns 2026', none: 'None of the two' } } },
    same: 'a'.repeat(64), reads: [{ output: { text: 'within 30 days' }, forPerson: 'person-1' }],
  })
  const { page } = await open(bench, context, 'operator', id, 'Otto', [])
  await expect(h1(page)).toHaveText(title)
  await expect(main(page)).toContainText('You do not see the text here: it quotes two documents that were read with the access of another person.')
  await expect(main(page)).not.toContainText(/Returns|within/)
  await expect(page.getByRole('radio')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Send the answer' })).toHaveCount(0)
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText('Den Text sehen Sie hier nicht: Er zitiert zwei Dokumente, die mit dem Zugang einer anderen Person gelesen wurden.')
  await expectAccessible(page)

  // whoever is asked reads both, and answers
  await bench.signInAs(context, 'Mia', { finance: [role] })
  await page.goto(place(bench, id))
  await expect(main(page)).toContainText('within 30 days')
  await expect(page.getByRole('radio', { name: 'B: Returns 2026' })).toBeVisible()
})

test('a business system asks something back: the page says whose words these are, and whoever is asked can say that they do not answer', async ({ context, bench }) => {
  const role = newRole()
  const form = { type: 'object', properties: { floor: { type: 'string', title: 'Floor', description: 'On which floor the room is.', enum: ['ground', 'first'] } }, required: ['floor'] }
  const asks = async (caseKey: string) => (await bench.tell('question', { role, form, caseKey, details: { floor: { options: { ground: 'Ground floor', first: 'First floor' } } }, system: 'rooms', title: 'The system "rooms" asks something back', text: 'For which floor?' })).id
  const [answered, declined] = [await asks('M-1'), await asks('M-2')]
  const { page } = await open(bench, context, role, declined)
  await expect(h1(page)).toHaveText('The system "rooms" asks something back')
  await expect(main(page)).toContainText('From the system “rooms”. Nobody here has checked these words.')
  await expectAccessible(page)
  // the form is not looked at: nothing goes to the system but that nobody answers
  await settled(page)
  await page.getByRole('button', { name: 'Do not answer' }).click()
  await expect(main(page).getByText('“The system "rooms" asks something back” is over without an answer. The system hears that.')).toBeVisible()
  await page.goto(place(bench, declined))
  await expect(main(page)).toContainText('Nothing was answered. “rooms” was told so.')
  await expect(page.getByRole('button', { name: 'Do not answer' })).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText('„rooms“')
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')

  await page.goto(place(bench, answered))
  await settled(page)
  await page.getByRole('radio', { name: 'First floor' }).check()
  await page.getByRole('button', { name: 'Send the answer' }).click()
  await expect(main(page).getByText('Your answer to “The system "rooms" asks something back” is in.')).toBeVisible()
  await page.goto(place(bench, answered))
  await expect(main(page)).toContainText('First floor')

  // the question of a workflow has only the one button
  const { id: own } = await bench.tell('question', { role, form })
  await page.goto(place(bench, own))
  await expect(page.getByRole('button', { name: 'Send the answer' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Do not answer' })).toHaveCount(0)
})

test('a file that is missing: the keyboard goes to its field, also when the page takes its time to ask what holds', async ({ context, bench }) => {
  const role = newRole()
  const form = { type: 'object', properties: { letter: { type: 'string', format: 'file', title: 'The letter' } }, required: ['letter'] }
  const { id } = await bench.tell('question', { role, form })
  const { page } = await open(bench, context, role, id)
  await settled(page)
  // until it knows, the page takes no file
  await page.route(`**/questions/${id}`, async (route) => {
    await new Promise((go) => setTimeout(go, 500))
    await route.continue()
  })
  await page.getByRole('button', { name: 'Send the answer' }).click()
  await expect(main(page).getByText('This needs an answer.')).toBeVisible()
  await expect(page.getByLabel('The letter')).toBeFocused()
})

test('a file that is too large for a proxy in front: the page says so, in both languages, and takes a smaller one', async ({ context, bench }) => {
  const role = newRole()
  const { id } = await bench.tell('question', { role, form: { type: 'object', properties: { letter: { type: 'string', format: 'file', title: 'The letter' } }, required: ['letter'] } })
  const { page } = await open(bench, context, role, id)
  await settled(page)
  await page.route('**/files?*', (route) => route.fulfill(TOO_LARGE_FOR_NGINX))
  const large = { name: 'scan.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(2_000_000, 'x') }
  await page.getByLabel('The letter').setInputFiles(large)
  await expect(main(page).getByText('Something in front of the Runtime, such as a proxy')).toContainText('takes no request as large as this. Nothing was changed. Ask the people who run it to raise that limit.')
  // nothing asks the person to send it once more, and nothing says that the Runtime is away
  await expect(main(page).getByText(/send it again|has not answered since/)).toHaveCount(0)
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page).getByText('Etwas vor der Runtime')).toContainText('Geändert wurde nichts.')
  await page.unroute('**/files?*')
  await page.getByLabel('The letter').setInputFiles({ ...large, name: 'letter.pdf', buffer: Buffer.from('Dear all') })
  await expect(main(page).getByText(/letter\.pdf \(8.B\)/)).toBeVisible()
  await expect(main(page).getByText('Etwas vor der Runtime')).toHaveCount(0)
})

test('a result that nobody knows: where to look, three answers, and a sentence', async ({ browser, context, bench }) => {
  const [one, two, loud] = [await bench.tell('unknown', { caseKey: 'LOST-1' }), await bench.tell('unknown', { caseKey: 'LOST-2', isOfRefund: true }), await bench.tell('unknown', { caseKey: 'LOST-3', loud: true })]
  const { page } = await open(bench, context, 'operator', '', 'Otto', [])
  await page.getByRole('link', { name: /Nobody knows how \d+ actions ended/ }).click()
  await expect(h1(page)).toHaveText('Results that nobody knows')
  await expectAccessible(page)
  // as the package calls it, and by its id when the package is not there any more
  await expect(main(page).getByRole('link', { name: 'Book a refund · LOST-2', exact: true })).toBeVisible()
  await main(page).getByRole('link', { name: 'book-refund · LOST-1', exact: true }).click()
  await expect(h1(page)).toHaveText('Did “book-refund” happen?')
  await expect(page.getByRole('region', { name: 'What was sent' })).toHaveText(/Sent on .*The system got it with this number:.*nxg-.*INV-1/s)
  await expect(page.getByRole('region', { name: 'What the system says now' })).toContainText('No answer for 60 seconds.')
  const answer = page.getByRole('region', { name: 'What did you see?' })
  await settled(page)
  await answer.getByRole('button').click()
  await expect(answer.getByText('Choose one of the three.')).toBeVisible()
  await expect(answer.getByRole('radio').first()).toBeFocused()
  await expectAccessible(page)
  await answer.getByRole('radio', { name: 'I cannot tell' }).check()
  await answer.getByLabel('Where did you look?').fill('The list of refunds')
  await answer.getByRole('button', { name: 'Send: I cannot tell' }).click()
  await expect(answer.getByText('Write what you saw.')).toBeVisible()
  await answer.getByLabel('What did you see there?').fill('The list is not loaded today.')
  await answer.getByRole('button', { name: 'Send: I cannot tell' }).click()
  await expect(main(page).getByText('That you looked stands in the record. It stays open.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Who has looked' })).toHaveText(/Otto looked here.*The list of refunds.*The list is not loaded today\./s)

  await answer.getByRole('radio', { name: 'It happened' }).check()
  await answer.getByLabel('Where did you look?').fill('The list of refunds')
  await answer.getByLabel('What did you see there?').fill('R-9 is there.')
  await answer.getByRole('button', { name: 'Send: It happened' }).dblclick()
  await expect(main(page).getByText('Otto said so on')).toBeVisible()
  await expect(answer).toHaveCount(0)

  await page.goto(place(bench, `unknown/${loud.id}`))
  await expect(main(page).getByText('It happened after all')).toBeVisible()
  await settled(page)
  await page.getByRole('button', { name: 'I have taken note' }).click()
  await expect(main(page).getByText('Somebody has taken note of it.')).toBeVisible()
  await page.getByRole('link', { name: 'To all results that nobody knows' }).click()
  // others may have a case whose name begins like one of these
  await expect(main(page).getByRole('link', { name: /LOST-2$/ })).toBeVisible()
  await expect(main(page).getByRole('link', { name: /LOST-1$/ })).toHaveCount(0)
  await expect(main(page).getByRole('link', { name: /LOST-3$/ })).toHaveCount(0)

  // an auditor reads it, and an approver is not told about it
  const reads = await browser.newContext({ locale: 'de-DE' })
  const { page: auditor } = await open(bench, reads, 'auditor', `unknown/${two.id}`, 'Anna', [])
  await expect(auditor.getByRole('heading', { name: 'Was gesendet wurde' })).toBeVisible()
  await expect(auditor.getByRole('radio')).toHaveCount(0)
  await reads.close()
  void one
})

test('a result that nobody knows, and the system was asked with the access of a person: only this person and an auditor read what it said', async ({ browser, context, bench }) => {
  const words = 'The read "get-mail" gave no answer: There is no letter of Ms Rossi.'
  const reads = await browser.newContext({ locale: 'en-US' })
  const { page: hers, id: forPerson } = await open(bench, reads, 'operator', '', 'Ivana', [])
  const { id } = await bench.tell('unknown', { caseKey: 'LOST-5', action: 'send-mail', forPerson, problem: { code: 'server_refused', message: words } })
  const { page } = await open(bench, context, 'operator', `unknown/${id}`, 'Otto', [])
  const says = page.getByRole('region', { name: 'What the system says now' })
  await expect(says).toContainText('Hidden from you: the system was asked with the access of Ivana, and only Ivana and auditors see what it said. Its code is “server_refused”.')
  await expect(main(page).getByText('Ms Rossi')).toHaveCount(0)
  await fits(page)
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page).getByText('Das System wurde mit dem Zugang von Ivana gefragt.')).toBeVisible()
  // who has looked can say so all the same
  await expect(page.getByRole('radio')).toHaveCount(3)
  await hers.goto(place(bench, `unknown/${id}`))
  await expect(hers.getByRole('region', { name: 'What the system says now' })).toContainText(words)
  await expect(hers.getByText('Hidden from you')).toHaveCount(0)
  await bench.signInAs(reads, 'Anna', { finance: ['auditor'] })
  await hers.reload()
  await expect(hers.getByRole('region', { name: 'What the system says now' })).toContainText(words)
  await reads.close()
})

test('5,000 open entries: the first page comes quickly, and the later ones page by page', { tag: '@speed' }, async ({ context, bench }) => {
  test.setTimeout(120_000)
  const role = newRole()
  const { id } = await bench.tell('ask', { role, hours: 1 })
  await bench.tell('manyApprovals', { like: id, count: 5_000 })
  const { page } = await open(bench, context, role)
  const entries = main(page).getByRole('listitem').filter({ hasText: 'Until' })
  await expect(entries).toHaveCount(50)
  await expect(main(page).getByText('More than 1,000 wait for you.')).toBeVisible()
  const began = Date.now()
  await page.getByRole('button', { name: 'Later ones' }).click()
  await expect(entries.first()).toContainText('Refund number 50')
  const took = Date.now() - began
  console.log(`the next 50 of 5,000 after ${took} ms`)
  expect(took).toBeLessThan(2_000)
  await page.getByRole('button', { name: 'To the first' }).click()
  await expect(entries.nth(1)).toContainText('Refund number 1')
  await entries.nth(1).getByRole('link').click()
  await settled(page)
  await main(page).getByRole('button', { name: /^Refund number 1:/ }).click()
  await expect(h1(page)).toHaveText('Book the refund')
})

test('who has nothing to do with it is told nothing; a tool and a source that wait for their owner are named; the dark theme has enough contrast', async ({ browser, bench }) => {
  const role = newRole()
  const { id } = await bench.tell('ask', { role })
  await bench.tell('changedTool', { id: `pay-${role}`, owner: role })
  // two sources of one entry
  for (const source of ['orders', 'bills']) await bench.tell('changedSource', { id: `bill-${role}`, owner: role, source })
  const context = await browser.newContext({ locale: 'en-GB', colorScheme: 'dark' })
  const { page } = await open(bench, context, newRole(), id, 'Nora', [])
  await expect(main(page).getByText('This does not exist, or you may not see it.')).toBeVisible()
  await expect(main(page)).not.toContainText('Book the refund')
  const { page: owner } = await open(bench, context, role, '', 'Lena', [])
  await expectAccessible(owner)
  await owner.getByRole('link', { name: '1 changed tool waits for you' }).click()
  await expect(h1(owner)).toHaveText('Changed tools')
  await owner.goBack()
  await owner.getByRole('link', { name: '1 entry of the business map waits for you: its source has changed' }).click()
  await expect(h1(owner)).toHaveText('Changed sources')
  await owner.goto(place(bench, id))
  await expect(yes(owner)).toBeVisible()
  await expectAccessible(owner)
  await context.close()
})
