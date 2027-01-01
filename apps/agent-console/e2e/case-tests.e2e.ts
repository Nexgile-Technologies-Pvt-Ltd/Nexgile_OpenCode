/** A real case becomes a test in the Console with the real Runtime (QUA-3, #2043): made, read, replaced, looked through by a second person, sent back, and found again. */
import type { BrowserContext, Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const LOOK = 'What goes into the test'
const RIGHT = 'What would have been right'
const REPLACE = 'Is something of a real person still in it?'
const SEND = 'Send for a second look'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const look = (page: Page) => main(page).getByRole('region', { name: LOOK })
const button = (page: Page, name: string | RegExp) => main(page).getByRole('button', { name, exact: true })
const heading = (page: Page, level: number, name: string | RegExp) => page.getByRole('heading', { level, name })
/** Whoever does not see the page hears it. */
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)
const WIDTHS = [1440, 1280, 640, 390, 320]

async function open(bench: Bench, context: BrowserContext, area: string, path: string, { name = 'Olga Operator', roles = ['operator'] }: { name?: string; roles?: string[] } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  const api = (method: string, of: string, data?: object) => context.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  return { page, id, api }
}

/** What a customer wrote, with everything that says who it is. */
const LETTER = 'My Mac does not find the printer. I am Clara Weißenfels, room 214, clara.weissenfels@firma-weissenfels.example, call me at +49 170 5551234. My customer number is 4711-88.'
const REAL = [/clara/i, /wei(ß|ss)enfels/i, '5551234', '4711-88']
const TOO_LOW = [{ judge: 'ready:answers-question@1', title: 'Answers the question', least: 1, most: 5, goodFrom: 4, result: 2, reason: 'Answered about Windows, asked about a Mac' }]
/** Runs of the help desk whose answer a judge found bad, the newest first. */
async function lowRuns(bench: Bench, area: string, numbers: string[], question = LETTER): Promise<string[]> {
  await bench.tell('service', { area })
  return (await bench.tell('judged', { area, runs: numbers.map((number, i) => ({ agent: 'help-desk', number, question, ago: i + 1, judges: TOO_LOW })) })).runs
}

test('a run with a low score becomes a test: made, replaced by hand, sent, agreed to by a second person and given to Studio, with the keyboard alone', async ({ context, browser, bench }) => {
  test.slow()
  const [run] = await lowRuns(bench, 'toccata', ['ticket-8807', 'ticket-8790'])
  const { page, api } = await open(bench, context, 'toccata', 'quality/tests')
  // nothing there yet: the page says what to do first
  await expect(main(page)).toContainText('No test was made of a case here yet. Press “Make a test” at a run with a low score')
  await expectAccessible(page)

  await page.goto(`${bench.address}/areas/toccata/quality/service/help-desk`)
  await button(page, 'Make a test from ticket-8807').press('Enter')
  await expect(heading(page, 2, 'Make a test from ticket-8807')).toBeFocused()
  await expect(main(page)).toContainText('Personal data is replaced by made-up data. Look through it before it goes to Studio.')
  await expect(look(page)).toContainText(/My Mac does not find the printer\. I am \S+ \S+/)
  for (const real of REAL) await expect(main(page)).not.toContainText(real)
  // what was replaced is marked, and not by its colour alone
  await expect(look(page).locator('mark').first()).toContainText('made up')
  await expect(main(page)).toContainText(/Replaced: .*1 name/)
  await expect(main(page).getByRole('link', { name: 'Draft: test from ticket-8807' })).toHaveAttribute('aria-current', 'true')
  await expectAccessible(page)

  // what no program can know is replaced by hand, everywhere
  const mark = main(page).getByLabel(REPLACE)
  await mark.fill('rooom 214')
  await page.keyboard.press('Enter')
  await expect(main(page)).toContainText('This does not stand in the text above, or it is made up already.')
  await expect(mark).toHaveValue('rooom 214')
  await mark.fill('room 214')
  await page.keyboard.press('Enter')
  await hears(page, 'It is replaced everywhere.')
  await expect(look(page)).not.toContainText('214')
  await expect(mark).toHaveValue('')

  // without a word of what would have been right it does not go
  await button(page, SEND).press('Enter')
  const right = main(page).getByLabel(RIGHT, { exact: true })
  await expect(right).toBeFocused()
  await expect(right).toHaveAccessibleDescription(/Say what would have been right\./)
  await page.keyboard.type('It names the page “Printers on a Mac”.')
  // Back and Forward lose nothing of it
  await page.goBack()
  await expect(button(page, 'Make a test from ticket-8790')).toBeVisible()
  await page.goForward()
  await expect(right).toHaveValue('It names the page “Printers on a Mac”.')
  await button(page, SEND).press('Enter')
  await hears(page, /^You sent it for a second look on .*\. Somebody else has to agree\./)
  await expect(heading(page, 2, 'Test from ticket-8807')).toBeFocused()
  await expect(button(page, 'Agree')).toHaveCount(0)
  await expect(main(page).getByRole('link', { name: 'Second look: test from ticket-8807' })).toBeVisible()
  await expectAccessible(page)
  const { caseTest } = await (await api('GET', `runs/${run}/quality`)).json()
  const address = `${bench.address}/areas/toccata/quality/tests/${caseTest.id}`
  await expect(main(page).getByLabel('The address of this test')).toHaveText(address)
  // nothing has left, and the one who asked cannot agree, also not without the page
  const { revision } = await (await api('GET', `case-tests/${caseTest.id}`)).json()
  expect((await api('POST', `case-tests/${caseTest.id}/agree`, { revision })).status()).toBe(403)

  const second = await browser.newContext()
  const other = await open(bench, second, 'toccata', 'quality', { name: 'Paul Second' })
  await main(other.page).getByRole('link', { name: 'Look through them' }).press('Enter')
  await expect(main(other.page).getByLabel('How far it is')).toHaveValue('asked')
  await main(other.page).getByRole('link', { name: 'ticket-8807' }).press('Enter')
  await expect(heading(other.page, 1, 'Test from ticket-8807')).toBeFocused()
  await expect(main(other.page)).toContainText(/^.*Olga Operator asks for a second look since /s)
  await expect(main(other.page)).toContainText('It names the page “Printers on a Mac”.')
  await main(other.page).getByText('The file that goes to Studio').press('Enter')
  const file = main(other.page).getByRole('region', { name: 'The file that goes to Studio' })
  await expect(file).toContainText('Printers on a Mac')
  for (const real of [...REAL, '214']) await expect(main(other.page)).not.toContainText(real)
  await expectAccessible(other.page)
  await button(other.page, 'Agree').press('Enter')
  await expect(dialog(other.page)).toContainText('The file leaves this Runtime and goes to Studio')
  await expectAccessible(other.page)
  await other.page.keyboard.press('Escape')
  await expect(button(other.page, 'Agree')).toBeFocused()
  await other.page.keyboard.press('Enter')
  await dialog(other.page).getByRole('button', { name: 'Agree, and send it' }).press('Enter')
  await hears(other.page, /made it, and Paul Second agreed on .*\. It goes to Studio by itself\./)
  await expect(heading(other.page, 1, 'Test from ticket-8807')).toBeFocused()

  // the record of the run says who gave out what
  await main(other.page).getByRole('link', { name: 'The run it was made of' }).press('Enter')
  await expect(main(other.page)).toContainText(/Paul Second agreed to a test out of this case that Olga Operator has made\./)
  await expect(main(other.page).getByRole('link', { name: 'Agreed: test from ticket-8807' })).toBeVisible()
  await expectAccessible(other.page)
  await other.page.goBack()

  // what came of it stands on both pages by itself
  await bench.tell('wayOfCase', { area: 'toccata', id: caseTest.id, problem: 'package_unknown' })
  await expect(main(other.page)).toContainText('It waits, because no project in Studio has made this package.', { timeout: 20_000 })
  await bench.tell('wayOfCase', { area: 'toccata', id: caseTest.id })
  await expect(main(page)).toContainText(/Studio has it since .*Paul Second agreed\. There somebody who may edit the project takes it over or declines it\./, { timeout: 20_000 })
  // the list beside it says the same, and not half a minute later
  await expect(main(page).getByRole('link', { name: 'In Studio: test from ticket-8807' })).toBeVisible({ timeout: 3_000 })
  await expect(button(page, 'Delete the test')).toHaveCount(0)
  await second.close()
})

test('a refund with an action, a person who was asked and a file of what came out: each of them can have been wrong, and whoever does not agree says why', async ({ context, browser, bench }) => {
  test.slow()
  await bench.tell('bookings', { area: 'prelude', looks: true, looksOnce: true, pays: true, sponsor: 'Sam' })
  const { runId } = await bench.tell('book', { area: 'prelude', workflow: 'mail', amount: '40.00' })
  const { page, api } = await open(bench, context, 'prelude', `runs/${runId}`)
  await button(page, /^Make a test from /).click()
  await expect(heading(page, 1, /^Make a test from /)).toBeFocused()
  await expect(look(page)).toContainText('What came out')
  const action = main(page).getByRole('combobox').first()
  await action.selectOption('Was right, with other values')
  await button(page, SEND).click()
  // the first field that is wrong has the keyboard, and what each one lacks stands at it
  const right = main(page).getByLabel(RIGHT, { exact: true })
  await expect(right).toBeFocused()
  await right.fill('Only half of it was asked for.')
  await button(page, SEND).click()
  const amount = main(page).getByLabel('amount')
  await expect(amount).toBeFocused()
  await expect(amount).toHaveAccessibleDescription(/Change at least one value, or choose “Was right”\./)
  await expectAccessible(page)
  await amount.fill('20.00')
  await button(page, SEND).click()
  await expect(main(page)).toContainText(/with other values \(amount: 20\.00\)/)
  const address = page.url()

  const second = await browser.newContext()
  const other = await open(bench, second, 'prelude', new URL(address).pathname.replace(/^.*\/areas\/prelude\//, ''), { name: 'Paul Second' })
  await expect(main(other.page)).toContainText(/with other values \(amount: 20\.00\)/)
  await button(other.page, 'Send it back').click()
  await expect(dialog(other.page).getByLabel('What is not right yet')).toBeFocused()
  await dialog(other.page).getByRole('button', { name: 'Send it back' }).click()
  await expect(dialog(other.page)).toContainText('Write a reason first.')
  await dialog(other.page).getByLabel('What is not right yet').fill('The letter asks for 15.00.\nLook at its second line <b>.')
  await expectAccessible(other.page)
  await dialog(other.page).getByRole('button', { name: 'Send it back' }).click()
  await expect(button(other.page, SEND)).toBeVisible()

  // the first one reads why, and finds everything as it was sent
  await expect(main(page)).toContainText(/Paul Second sent it back on /, { timeout: 20_000 })
  await expect(main(page)).toContainText('Look at its second line <b>.')
  await expect(amount).toHaveValue('20.00')
  await expect(right).toHaveValue('Only half of it was asked for.')
  await amount.fill('15.00')
  await button(page, SEND).click()
  await expect(main(page)).toContainText(/with other values \(amount: 15\.00\)/)
  // and takes it back, because a word is missing
  await button(page, 'Take it back').click()
  await expect(dialog(page)).toContainText('It is a draft again. Nothing has left this Runtime.')
  await dialog(page).getByRole('button', { name: 'Take it back' }).click()
  await expect(amount).toHaveValue('15.00')
  await main(page).getByRole('checkbox', { name: 'Everything was right, and has to stay so' }).check()
  await expect(amount).toHaveCount(0)
  await button(page, SEND).click()
  await expect(main(page)).toContainText('Everything was right, and has to stay so.')
  const id = address.split('/').at(-1)!
  const { open: { right: sent } } = await (await api('GET', `case-tests/${id}`)).json()
  expect(sent).toMatchObject({ asItWas: true, actions: [] })
  await second.close()
})

test('two people at the same test: the second one is told, and nobody agrees to what they have not seen', async ({ context, browser, bench }) => {
  test.slow()
  const [run] = await lowRuns(bench, 'fugue', ['ticket-1'])
  const { page, api } = await open(bench, context, 'fugue', `runs/${run}`)
  const second = await browser.newContext()
  const other = await open(bench, second, 'fugue', `runs/${run}`, { name: 'Paul Second' })
  // both press: there is one test, and both stand at it. Both are at the button before one presses, or it is gone for the slower one
  for (const one of [page, other.page]) await button(one, 'Make a test from ticket-1').focus()
  await Promise.all([page, other.page].map((one) => one.keyboard.press('Enter')))
  for (const one of [page, other.page]) await expect(heading(one, 1, 'Make a test from ticket-1')).toBeVisible()
  expect(page.url()).toBe(other.page.url())
  const id = page.url().split('/').at(-1)!

  await main(page).getByLabel(RIGHT, { exact: true }).fill('My words, not sent.')
  await main(other.page).getByLabel(RIGHT, { exact: true }).fill('It asks which printer it is.')
  await button(other.page, SEND).click()
  await expect(button(other.page, 'Take it back')).toBeVisible()
  await expect(main(page).getByRole('alert')).toContainText('Somebody else was faster and has sent it.', { timeout: 20_000 })
  await expect(main(page)).toContainText('It asks which printer it is.')

  // the dialog is open while the other one takes it back, changes it and sends it again
  await button(page, 'Agree').click()
  await button(other.page, 'Take it back').click()
  await dialog(other.page).getByRole('button', { name: 'Take it back' }).click()
  await main(other.page).getByLabel(RIGHT, { exact: true }).fill('It asks which Mac it is.')
  await button(other.page, SEND).click()
  await expect(button(other.page, 'Take it back')).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Agree, and send it' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Somebody has changed this test meanwhile.')
  expect((await (await api('GET', `case-tests/${id}`)).json()).state).toBe('asked')
  await page.keyboard.press('Escape')
  await expect(main(page)).toContainText('It asks which Mac it is.')

  // one deletes it while the other one reads it
  await button(page, 'Delete the test').click()
  await dialog(page).getByRole('button', { name: 'Delete it' }).click()
  await expect(heading(page, 1, 'Tests from real cases')).toBeVisible()
  await expect(main(other.page)).toContainText('This test is there no more. Somebody has deleted it, or the address is wrong.', { timeout: 20_000 })
  // and another one can be made of the same run
  await page.goto(`${bench.address}/areas/fugue/runs/${run}`)
  await button(page, 'Make a test from ticket-1').click()
  await expect(heading(page, 1, 'Make a test from ticket-1')).toBeVisible()
  expect(page.url()).not.toContain(id)
  await second.close()
})

test('what a person writes is looked through as well, and what they have marked with the mouse stands in the field', async ({ context, bench }) => {
  const [run] = await lowRuns(bench, 'fugue', ['ticket-2'])
  const { page } = await open(bench, context, 'fugue', `runs/${run}`)
  // pressed twice: it is made once
  await button(page, 'Make a test from ticket-2').dblclick()
  await expect(heading(page, 1, 'Make a test from ticket-2')).toBeVisible()
  await look(page).getByText('room 214').evaluate((element) => {
    const text = [...element.childNodes].flatMap((node) => (node.nodeType === Node.TEXT_NODE ? [node] : [...node.childNodes])).find((node) => node.textContent!.includes('room 214'))!
    const at = text.textContent!.indexOf('room 214')
    getSelection()!.setBaseAndExtent(text, at, text, at + 'room 214'.length)
  })
  await expect(main(page).getByLabel(REPLACE)).toHaveValue('room 214')
  await main(page).getByLabel(REPLACE).fill('')
  const right = main(page).getByLabel(RIGHT, { exact: true })
  await right.fill('Write to kurt.neumann@firma-neumann.example first, and leave room 214 alone.')
  // the last look of the Runtime finds something that it could not replace: this happens with no text that is known, so its answer is written here
  await page.route(/\/case-tests\/[^/]+\/ask$/, async (route) => {
    const { revision } = route.request().postDataJSON()
    await route.fulfill({ json: { id: page.url().split('/').at(-1), revision, state: 'draft', left: ['kurt.neumann@firma-neumann.example', 'My Mac', 'printer'] } })
  })
  await button(page, SEND).click()
  const alert = main(page).getByRole('alert').filter({ hasText: 'This still looks like data of a real person. Nothing was sent.' })
  await expect(alert.getByRole('listitem').first()).toContainText(/kurt\.neumann@firma-neumann\.example\s*It stands in what you wrote\. Change it there\./)
  await expect(alert.getByRole('button')).toHaveText(['Replace', 'Replace', 'Replace all of them'])
  await expectAccessible(page)
  await alert.getByRole('button', { name: 'Replace all of them' }).click()
  await hears(page, 'It is replaced everywhere.')
  await expect(alert.getByRole('listitem')).toHaveCount(1)
  for (const gone of ['My Mac', 'printer']) await expect(look(page)).not.toContainText(gone)
  await expect(right).toHaveValue(/leave room 214 alone/)
  await page.unroute(/\/case-tests\/[^/]+\/ask$/)
  await button(page, SEND).click()
  await expect(button(page, 'Take it back')).toBeVisible()
  await expect(alert).toHaveCount(0)
  // what they wrote about a person is made up now, too
  await expect(main(page)).toContainText(/Write to \S+@example-2\.test first, and leave room 214 alone\./)
  await expect(main(page)).not.toContainText('neumann')
})

test('who may make one, who reads one and who sees nothing of it, asked of the page and of the routes', async ({ browser, bench }) => {
  test.slow()
  const [run, untouched] = await lowRuns(bench, 'fugue', ['ticket-3', 'ticket-4'])
  const { id, revision } = await bench.tell('caseTest', { area: 'fugue', run, isAsked: true })
  const RIGHT_BODY = { text: 'x', asItWas: true, actions: [], unasked: [] }
  const writes: [string, string, object | undefined][] = [
    ['POST', `runs/${untouched}/case-test`, {}],
    ['POST', `case-tests/${id}/replace`, { revision, text: 'Mac' }],
    ['POST', `case-tests/${id}/ask`, { revision, right: RIGHT_BODY }],
    ['POST', `case-tests/${id}/agree`, { revision }],
    ['POST', `case-tests/${id}/return`, { revision, why: 'x' }],
    ['DELETE', `case-tests/${id}?revision=${revision}`, undefined],
  ]
  for (const [role, may] of [['operator', 'write'], ['auditor', 'read'], ['administrator', 'none'], ['approver', 'none'], ['builder', 'none']] as const) {
    const context = await browser.newContext()
    const { page, api } = await open(bench, context, 'fugue', `quality/tests/${id}`, { name: `Rolf ${role}`, roles: [role] })
    await expect(main(page)).toContainText(/ticket-3|asks for a second look since|Your role does not (allow this|show this page)/)
    const seen = await main(page).innerText()
    expect([role, (await api('GET', `case-tests/${id}`)).status(), /asks for a second look since/.test(seen)]).toEqual([role, may === 'none' ? 403 : 200, may !== 'none'])
    expect([role, await button(page, 'Agree').count(), await button(page, 'Delete the test').count()]).toEqual([role, may === 'write' ? 1 : 0, may === 'write' ? 1 : 0])
    if (may !== 'write') for (const [method, path, body] of writes) expect([role, path, (await api(method, path, body)).status()]).toEqual([role, path, 403])
    await page.goto(`${bench.address}/areas/fugue/quality/service/help-desk`)
    await expect(main(page)).toContainText(/ticket-4|Your role does not show this page/)
    expect([role, await button(page, 'Make a test from ticket-4').count()]).toEqual([role, may === 'write' ? 1 : 0])
    await context.close()
  }
  // somebody of another area gets the same answer as for what never was
  const stranger = await browser.newContext()
  const { page, api } = await open(bench, stranger, 'rhapsody', 'quality/tests', { name: 'Grace Other' })
  await bench.tell('service', { area: 'rhapsody' })
  const never = '00000000-0000-4000-8000-000000000000'
  const words = async (path: string) => (await (await api('GET', path)).json()).error.message
  expect(await words(`case-tests/${id}`)).toBe(await words(`case-tests/${never}`))
  const outside = (method: string, path: string, data?: object) => stranger.request.fetch(`${bench.address}/api/v1/areas/fugue/${path}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  for (const [method, path, body] of [['GET', 'case-tests', undefined], ['GET', `case-tests/${id}`, undefined], ...writes] as typeof writes) expect([path, (await outside(method, path, body)).status()]).toEqual([path, 404])
  await page.goto(`${bench.address}/areas/rhapsody/quality/tests/${id}`)
  await expect(main(page)).toContainText('This test is there no more. Somebody has deleted it, or the address is wrong.')
  await stranger.close()
})

test('where the area gives out no tests, no button offers one, the pages say why, and the route refuses it', async ({ context, bench }) => {
  const [run] = await lowRuns(bench, 'nocturne', ['ticket-5'])
  const { page, api } = await open(bench, context, 'nocturne', 'quality/service/help-desk')
  await expect(main(page)).toContainText('This area gives out no tests of its cases.')
  await expect(main(page).getByRole('button', { name: /Make a test/ })).toHaveCount(0)
  await page.goto(`${bench.address}/areas/nocturne/runs/${run}`)
  await expect(main(page).getByRole('region', { name: 'How good was it?' })).toBeVisible()
  await expect(main(page).getByRole('button', { name: /Make a test/ })).toHaveCount(0)
  await page.goto(`${bench.address}/areas/nocturne/quality/tests`)
  await expect(main(page)).toContainText('This area gives out no tests of its cases. An administrator can allow it on the page Changes, unless the settings file says no.')
  const refused = await api('POST', `runs/${run}/case-test`, {})
  expect([refused.status(), (await refused.json()).error.reason]).toEqual([409, 'off'])
})

test('a thousand tests: the list is there within a second, and one is found by its case and by how far it is', { tag: '@speed' }, async ({ context, bench }) => {
  test.slow()
  await bench.tell('service', { area: 'nocturne' })
  const { id: other } = await bench.tell('person', { name: 'Paul Many', roles: { nocturne: ['operator'] } })
  const { page, id } = await open(bench, context, 'nocturne', 'quality/tests', { name: 'Olga Many' })
  await bench.tell('manyCaseTests', { area: 'nocturne', by: id, other, count: 1000 })
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const from = Date.now()
    await page.goto(`${bench.address}/areas/nocturne/quality/tests`)
    await expect(main(page).getByRole('listitem').filter({ has: page.getByRole('heading', { level: 2 }) })).toHaveCount(50)
    times.push(Date.now() - from)
  }
  const p95 = times.toSorted((a, b) => a - b)[18]!
  test.info().annotations.push({ type: 'p95', description: `${Math.round(p95)} ms` })
  expect(p95).toBeLessThan(1000)
  await expectAccessible(page)
  const names = main(page).getByRole('heading', { level: 2 })
  const newest = await names.allTextContents()
  await main(page).getByRole('button', { name: 'Older tests' }).click()
  await expect(names.first()).not.toHaveText(newest[0]!)
  expect((await names.allTextContents()).filter((name) => newest.includes(name))).toEqual([])
  await main(page).getByRole('button', { name: 'The newest tests' }).click()
  await expect(names.first()).toHaveText(newest[0]!)
  await main(page).getByLabel('How far it is').selectOption('Waits for a second look (250)')
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(main(page).getByRole('listitem').filter({ hasText: 'Waits for a second look' })).toHaveCount(50)
  await main(page).getByRole('searchbox', { name: 'Case' }).fill('case-999')
  await page.keyboard.press('Enter')
  await expect(main(page)).toContainText('No test fits.')
  await main(page).getByLabel('How far it is').selectOption('')
  await main(page).getByRole('button', { name: 'Find' }).click()
  await expect(names).toHaveText(['case-999'])
})

test('light and dark, in both languages, on every width, with a name as people write them: nothing is wider than the page, and all of it can be read', async ({ context, bench }) => {
  test.slow()
  const long = `Hilfe für ältere Geräte 🧾 مكتب المساعدة <b>fett</b> ${'Donaudampfschifffahrtsgesellschaft'.repeat(4)}`.slice(0, 199)
  const [run] = await lowRuns(bench, 'fugue', [long], `${LETTER} ${'Donaudampfschifffahrtsgesellschaft'.repeat(5)}`)
  const { page, api } = await open(bench, context, 'fugue', `runs/${run}`)
  await button(page, `Make a test from ${inItsPlace(long)}`).click()
  await expect(heading(page, 1, `Make a test from ${inItsPlace(long)}`)).toBeVisible()
  const { caseTest } = await (await api('GET', `runs/${run}/quality`)).json()
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  const paths = [`quality/service/help-desk?test=${caseTest.id}`, `quality/tests/${caseTest.id}`, 'quality/tests']
  for (const state of ['draft', 'asked']) {
    if (state === 'asked') {
      await page.goto(`${bench.address}/areas/fugue/quality/tests/${caseTest.id}`)
      await main(page).getByLabel('Was richtig gewesen wäre', { exact: true }).fill(`Zuerst fragen. ${'Donaudampfschifffahrtsgesellschaft'.repeat(5)}`)
      await button(page, 'Für einen zweiten Blick abschicken').click()
      await expect(button(page, 'Zurücknehmen')).toBeVisible()
    }
    for (const path of paths) {
      await page.goto(`${bench.address}/areas/fugue/${path}`)
      await expect(main(page)).toContainText(long)
      if (path !== paths[2]) await settled(page)
      // its parts are below the title of the page where it stands alone, and below its own beside a list
      if (path === paths[1]) await expect(main(page).getByRole('heading', { level: 3 })).toHaveCount(0)
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        // 640: as a window of 1280 at a zoom of 200 %
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 800 })
          await fits(page)
          if (width === 1280 || width === 320) await expectAccessible(page)
        }
      }
    }
  }
})

test('every answer takes long, the server has a mistake, or the line is gone: the page says so, and what was typed is still there', async ({ context, bench }) => {
  test.slow()
  const [run] = await lowRuns(bench, 'fugue', ['ticket-6'])
  const { page } = await open(bench, context, 'fugue', `runs/${run}`)
  let answers: 'late' | 'broken' | 'gone' | 'well' = 'late'
  await page.route(/\/api\/v1\/areas\/fugue\/(case-tests|runs\/[^/]+\/case-test)/, async (route) => {
    if (answers === 'late') await new Promise((done) => setTimeout(done, 5000))
    if (answers === 'gone') return route.abort('connectionreset')
    return answers === 'broken' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something broke.', requestId: 'r-9' } } }) : route.fallback()
  })
  await button(page, 'Make a test from ticket-6').click()
  await expect(button(page, 'Making it…')).toBeDisabled()
  await expect(main(page)).toContainText('Loading', { timeout: 10_000 })
  await expect(heading(page, 1, 'Make a test from ticket-6')).toBeVisible({ timeout: 15_000 })
  answers = 'well'
  const right = main(page).getByLabel(RIGHT, { exact: true })
  await right.fill('Ask which printer it is.')
  // the step goes wrong, and the page still knows the test
  await page.route(/\/case-tests\/[^/]+\/ask$/, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something broke.', requestId: 'r-9' } } }), { times: 1 })
  await button(page, SEND).click()
  await expect(main(page).getByRole('alert').filter({ hasText: 'Something went wrong in the Runtime.' })).toBeVisible()
  await expect(right).toHaveValue('Ask which printer it is.')
  await expectAccessible(page)
  // nothing goes any more
  answers = 'gone'
  await button(page, SEND).click()
  await expect(main(page).getByRole('alert').filter({ hasText: 'It is not known whether it was done.' })).toBeVisible()
  await expect(right).toHaveValue('Ask which printer it is.')
  answers = 'broken'
  await expect(main(page).getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 20_000 })
  answers = 'well'
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(right).toHaveValue('Ask which printer it is.')
  answers = 'broken'
  await page.reload()
  await expect(main(page).getByRole('button', { name: 'Try again' })).toBeVisible()
  answers = 'well'
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(heading(page, 1, 'Make a test from ticket-6')).toBeVisible()
})
