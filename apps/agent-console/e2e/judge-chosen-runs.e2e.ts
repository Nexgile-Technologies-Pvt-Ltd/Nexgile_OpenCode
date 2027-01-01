/**
 * Rounds of judging (EVA-4, #2189) in the Console with the real Runtime: runs that somebody chooses are judged now, compared with the daily sample, and saved. What a
 * press does when its answer goes wrong is in buttons.e2e.ts, and what the Runtime does with the runs in apps/agent-runtime/src/__tests__/quality-rounds*.integration.ts.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const title = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name })
const state = (page: Page) => main(page).locator('[data-state]')
const reasons = (page: Page) => main(page).getByRole('region', { name: 'Why marks were low' })
const low = (page: Page) => main(page).locator('[data-round-runs]')
const ofJudge = (page: Page, id: string) => main(page).locator(`[data-judge="${id}"]`)
/** Whoever does not see the page hears it. */
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)

async function open(bench: Bench, context: BrowserContext, area: string, { path = 'quality', name = 'Olga Operator', roles = ['operator'] }: { path?: string; name?: string; roles?: string[] } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  const api = async (method: string, of: string, data?: object) => {
    const answer = await context.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, data })
    const text = await answer.text()
    return { status: answer.status(), body: text.startsWith('{') ? JSON.parse(text) : text }
  }
  const over = async (round: string) => expect.poll(async () => (await api('GET', `quality/rounds/${round}`)).body.round.state, { timeout: 40_000 }).not.toBe('working')
  return { page, id, api, over }
}
test.afterEach(({ bench }) => bench.tell('judgeFinds'))

const SAMPLE = [{ ready: 'answers-question', version: 1 }, { ready: 'rests-on-sources', version: 1 }]
const INVOICE = 'The answer takes the amount of the whole invoice, and not the one of the line that the customer names'
const POINT = 'It reads 1.200 as one and a bit'
/** Letters about a parcel are answered well, and those about invoices in two ways badly. */
const FINDINGS = [{ has: 'invoice', level: 2, reason: INVOICE }, { has: '1.200', level: 1, reason: POINT }]
const letters = (agent: string, about: string, count: number, more: object = {}) => Array.from({ length: count }, (_, at) => ({ agent, number: `${about.replace(/\W+/g, '-')}-${at + 1}`, question: `${about}, number ${at + 1}`, ...more }))

test('from the filter of the runs to judges that look at them now, with the keyboard alone, over a reload and another page, and to the reasons, the runs and a file', async ({ context, bench }) => {
  test.slow()
  const area = 'aubade'
  await bench.tell('service', { area, version: '1.8.0' })
  await bench.tell('scores', { area, days: Array.from({ length: 10 }, (_, at) => ({ ago: at + 1, agent: 'help-desk', version: '1.8.0', runs: 40, judged: 5, average: 4.5 })) })
  const { id: admin } = await bench.tell('person', { name: 'Anna', roles: { [area]: ['administrator'] } })
  await bench.tell('settings', { area, by: admin, changes: [{ name: 'quality.help-desk', value: { package: 'service', agent: 'help-desk', judges: SAMPLE, percent: 5, atMost: 20, money: '1.00', warnUnder: 4 }, reason: 'For a test' }] })
  await bench.tell('judged', { area, runs: [...letters('help-desk', 'a parcel', 9), ...letters('help-desk', 'an invoice', 6), ...letters('help-desk', '1.200 boxes', 3), ...letters('goodwill', 'a parcel', 2)] })
  await bench.tell('judgeFinds', { findings: FINDINGS, ms: 900 })
  const { page, api } = await open(bench, context, area, { path: 'runs?last=7d&agent=help-desk&package=service' })
  // the daily sample, before and after
  const sample = async () => (await api('GET', 'quality')).body.agents
  const before = await sample()

  await expect(main(page).getByRole('link', { name: 'Judge these runs' })).toBeVisible()
  await main(page).getByRole('link', { name: 'Judge these runs' }).press('Enter')
  await expect(title(page, 'Judge these 18 runs')).toBeFocused()
  await expect(main(page).locator('[data-which]')).toHaveText(/^Out of the filter “.*Last 7 days.*”: 18 runs\.$/)
  const form = main(page).locator('[data-judges]')
  // those of the daily sample are on, and nobody has to know what the others do
  await expect(form.getByRole('group', { name: 'Those of the daily sample' }).getByRole('switch', { checked: true })).toHaveCount(2)
  await form.getByRole('switch', { name: 'Is short' }).press('Space')
  await expect(form.getByRole('switch', { checked: true })).toHaveCount(3)
  await expect(form.locator('[data-expected]')).toHaveText(/^Costs aboutUSD\s0\.0\d+Takes about\d+ secondsModelmade-up-judge, a program$/)
  await expect(form).toContainText('These marks stay apart from the daily sample.')
  await expect(main(page).locator('[data-money]')).toContainText(/Up to USD\s5\.00 a day\. USD\s5\.00 of it are left today\./)
  await expectAccessible(page)
  await form.getByLabel('Name of this round').fill('After the new form')
  await form.getByRole('button', { name: 'Judge them' }).press('Enter')

  await expect(title(page, 'After the new form')).toBeFocused()
  await hears(page, 'The judges have begun.')
  const address = page.url()
  expect(new URL(address).pathname).toMatch(new RegExp(`/areas/${area}/quality/rounds/[0-9a-f-]{36}$`))
  await expect(state(page)).toHaveText(/^\d+ of 18(, .+ more)?$/)
  const bar = main(page).getByRole('progressbar', { name: 'How much is judged' })
  const done = async (): Promise<number> => Number(await bar.getAttribute('aria-valuenow'))
  await expect.poll(done).toBeGreaterThan(0)
  await expectAccessible(page)
  // the tab is loaded anew in the middle, and then somebody goes away and comes back over the list of the rounds
  const middle = await done()
  await page.reload()
  await expect(title(page, 'After the new form')).toBeVisible()
  await expect.poll(done).toBeGreaterThanOrEqual(middle)
  await main(page).getByRole('link', { name: 'All rounds of judging' }).press('Enter')
  await expect(title(page, 'Rounds of judging')).toBeFocused()
  const line = main(page).getByRole('row').filter({ hasText: 'After the new form' })
  await expect(line).toContainText('Olga Operator')
  await line.getByRole('link', { name: 'After the new form' }).press('Enter')
  await expect(state(page)).toHaveText('All 18 judged', { timeout: 30_000 })
  expect(page.url()).toBe(address)
  await hears(page, 'All 18 judged')

  // what the judges say, beside the daily sample of the same agent
  await expect(main(page).getByLabel('Compare with')).toHaveValue('')
  await expect(main(page).locator('[data-compare]')).toContainText(/^Compare with.*The daily sample had 4\.5 on average, over \d+ judged\.$/)
  await expect(ofJudge(page, 'ready:answers-question@1')).toContainText(/^3\.\d Answers the question\s*daily sample 4\.5 · lower here/)
  await expect(ofJudge(page, 'ready:answers-question@1').getByRole('img')).toHaveAccessibleName('How often each mark was given: 1: 3, 2: 6, 3: 0, 4: 0, 5: 9')
  await expect(ofJudge(page, 'judge:service/short')).toContainText(/^100% Is short\s*new judge/)
  await expect(ofJudge(page, 'judge:service/short')).toContainText('No low mark')
  // the made-up judge gives marks from 1 to 5 only, which is no answer to a question for percent
  await expect(ofJudge(page, 'ready:rests-on-sources@1')).toContainText('No result for 18: The model that judges gave no clear answer.')
  // an operator reads why
  await expect(reasons(page).getByRole('row').nth(1)).toContainText(new RegExp(`${INVOICE}.*Answers the question.*6.*an-invoice-\\d, an-invoice-\\d`))
  await expect(reasons(page).getByRole('row').nth(2)).toContainText(new RegExp(`${POINT}.*3.*1-200-boxes-\\d`))
  await expect(low(page).getByRole('row')).toHaveCount(1 + 9)
  await expect(low(page).getByRole('row').nth(1)).toContainText(POINT)
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'light' })

  await reasons(page).getByRole('link', { name: INVOICE }).press('Enter')
  await expect(low(page)).toContainText('Runs with this reason')
  await expect(low(page).getByRole('row')).toHaveCount(1 + 6)
  await page.goBack()
  await expect(low(page).getByRole('row')).toHaveCount(1 + 9)
  await low(page).getByRole('link', { name: 'Show all runs' }).press('Enter')
  await expect(low(page).getByRole('row')).toHaveCount(1 + 18)

  await reasons(page).locator('summary').press('Enter')
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'For a program' }).press('Enter')])
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv.match(/^[0-9a-f-]{36},/gm)).toHaveLength(18 * 3)
  expect(csv).toContain(INVOICE)

  // the runs that were judged by hand are in no day of the sample
  expect(await sample()).toEqual(before)
  await page.goto(`${bench.address}/areas/${area}/quality`)
  await expect(main(page).locator('[data-newest-rounds]')).toContainText(/After the new form\s*All 18 judged/)
})

test('ticked runs, what is left out and why, fewer of them by lot, one agent alone, and a run whose reason is a test', async ({ context, bench }) => {
  test.slow()
  const area = 'madrigal'
  await bench.tell('service', { area })
  const { runs } = await bench.tell('judged', { area, runs: [...letters('help-desk', 'an invoice', 3), ...letters('goodwill', 'a parcel', 3)] })
  await bench.tell('judgeFinds', { findings: FINDINGS })
  const { page, api, over } = await open(bench, context, area, { path: 'runs?last=7d' })
  const row = (run: string) => main(page).locator(`[data-row="${run}"]`)
  for (const run of runs.slice(0, 2)) await row(run).getByRole('checkbox').press('Space')
  await main(page).getByRole('link', { name: 'Judge these runs' }).last().press('Enter')
  await expect(title(page, 'Judge these 2 runs')).toBeFocused()
  await expect(main(page).locator('[data-which]')).toHaveText('2 runs that somebody has ticked.')
  // Back has the list again
  await page.goBack()
  await expect(title(page, 'Runs')).toBeVisible()

  await page.goto(`${bench.address}/areas/${area}/quality/judge-runs?last=7d`)
  await expect(title(page, 'Judge these 6 runs')).toBeVisible()
  await main(page).getByLabel('At most so many runs').fill('4')
  await expect(title(page, 'Judge these 4 runs')).toBeVisible()
  await expect(main(page).locator('[data-which]')).toHaveText('Out of the filter “Last 7 days”: 6 runs, 4 of them by lot.')
  await main(page).getByLabel('At most so many runs').fill('700')
  await expect(main(page)).toContainText('Write a whole number from 1 to 500.')
  await main(page).getByLabel('At most so many runs').fill('500')
  await main(page).getByRole('checkbox', { name: /^Goodwill/ }).uncheck()
  await expect(title(page, 'Judge these 3 runs')).toBeVisible()
  // the last one stays
  await expect(main(page).getByRole('checkbox', { name: /^Help desk/ })).toBeDisabled()
  await page.reload()
  await expect(title(page, 'Judge these 3 runs')).toBeVisible()
  // nothing is on, because nothing is judged here every day
  await main(page).getByRole('button', { name: 'Judge them' }).press('Enter')
  await expect(main(page).getByRole('alert')).toHaveText('Switch on at least one judge.')
  await main(page).getByRole('switch', { name: 'Speaks with respect' }).press('Space')
  await expect(main(page).getByRole('alert')).toHaveCount(0)
  await main(page).getByRole('button', { name: 'Judge them' }).press('Enter')
  await expect(title(page, /^Judged on /)).toBeFocused()
  await expect(state(page)).toHaveText('All 3 judged', { timeout: 20_000 })
  await expect(low(page).getByRole('row')).toHaveCount(1 + 3)
  await expect(main(page).locator('[data-compare]')).toContainText('The daily sample has nothing of these agents for those 30 days.')

  // the same runs once more, with another judge, beside the round before
  await main(page).getByRole('link', { name: 'Judge them again' }).press('Enter')
  await expect(title(page, 'Judge these 3 runs')).toBeVisible()
  // the judges of that round are on already, and no other one
  await expect(main(page).getByRole('switch', { name: 'Speaks with respect' })).toBeChecked()
  await expect(main(page).locator('[role=switch]:checked, [role=switch][aria-checked=true]')).toHaveCount(1)
  await main(page).getByRole('switch', { name: 'Is short' }).press('Space')
  await main(page).getByLabel('Name of this round').fill('Once more')
  await bench.tell('judgeFinds')
  await main(page).getByRole('button', { name: 'Judge them' }).press('Enter')
  await expect(state(page)).toHaveText('All 3 judged', { timeout: 20_000 })
  await main(page).getByLabel('Compare with').selectOption({ index: 1 })
  await expect(main(page).locator('[data-compare]')).toContainText('Both have judged 3 of the same: 5.0 here, 2.0 there.')
  await expect(ofJudge(page, 'judge:service/polite')).toContainText(/“Judged on .+” 2\.0/)
  await expect(ofJudge(page, 'judge:service/short')).toContainText('not in the other round')
  await expect(low(page)).toContainText('No run with a low mark.')

  // a new name, with the keys alone: they go on from the button that asked for it
  const rename = main(page).getByRole('button', { name: 'Rename' })
  await rename.press('Enter')
  await expect(main(page).getByLabel('Name of this round')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Once more, and shorter')
  await page.keyboard.press('Enter')
  await expect(title(page, 'Once more, and shorter')).toBeVisible()
  await expect(rename).toBeFocused()
  await main(page).getByRole('button', { name: 'Delete' }).press('Enter')
  await main(page).getByRole('button', { name: 'Go back' }).press('Enter')
  await expect(main(page).getByRole('button', { name: 'Delete' })).toBeFocused()
  const once = page.url()

  // the other round is deleted while somebody compares with it
  const first = new URL(once).searchParams.get('with')!
  expect((await api('DELETE', `quality/rounds/${first}`)).status).toBeLessThan(300)
  await page.reload()
  await expect(main(page)).toContainText('The round to compare it with was deleted')
  await main(page).getByRole('link', { name: 'Show it without the comparison' }).click()
  await expect(title(page, 'Once more')).toBeVisible()

  // a test out of the one with a low mark
  await bench.tell('judgeFinds', { findings: FINDINGS })
  const id = crypto.randomUUID()
  expect((await api('POST', 'quality/rounds', { id, runs: runs.slice(0, 1), name: 'One alone', judges: [{ package: 'service', judge: 'polite' }] })).status).toBe(201)
  await over(id)
  await page.goto(`${bench.address}/areas/${area}/quality/rounds/${id}`)
  await low(page).getByRole('button', { name: /^Make a test from an-invoice-1/ }).click()
  await expect(title(page, /^Make a test from an-invoice-1/)).toBeVisible()
})

test('the money of a day: the page says before when it is not enough, the round waits, and goes on when an administrator allows more', async ({ context, bench }) => {
  test.slow()
  const area = 'serenade'
  await bench.tell('service', { area })
  const { runs } = await bench.tell('judged', { area, runs: letters('help-desk', 'a parcel', 5) })
  const { page } = await open(bench, context, area, { path: `quality/judge-runs?runs=${runs.join()}`, name: 'Adam Admin', roles: ['administrator', 'operator'] })
  await main(page).getByRole('switch', { name: 'Speaks with respect' }).check()
  const missing = main(page).locator('[data-not-enough]')
  await expect(missing).toContainText('The money of today is not enough for all')
  await expect(missing).toContainText(/USD\s0\.\d+ are left today, which is enough for about \d of 5 runs\. The rest waits until tomorrow, or until an administrator allows more\./)
  await expectAccessible(page)
  await main(page).getByLabel('Name of this round').fill('With little money')
  await main(page).getByRole('button', { name: 'Judge them' }).click()
  await expect(state(page)).toHaveText(/^\d of 5, waits$/, { timeout: 20_000 })
  await expect(main(page).locator('[data-waits]')).toContainText('It waits, and goes on by itself')
  await expectAccessible(page)

  await page.getByRole('link', { name: '← Runs' }).or(main(page).getByRole('link', { name: 'Runs', exact: true })).first().click()
  await page.goto(`${bench.address}/areas/${area}/quality/judge-runs?runs=${runs.join()}`)
  await main(page).locator('[data-money]').getByRole('button', { name: 'Change the limit' }).click()
  await dialog(page).getByLabel('At most a day, in US dollars').fill('much')
  await dialog(page).getByLabel('Reason, for the record').fill('A new form')
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog(page).getByLabel('At most a day, in US dollars')).toHaveAttribute('aria-invalid', 'true')
  await expectAccessible(page)
  await dialog(page).getByLabel('At most a day, in US dollars').fill('2')
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page).locator('[data-money]')).toContainText(/Up to USD\s2\.00 a day\./)
  await main(page).getByRole('switch', { name: 'Speaks with respect' }).check()
  await expect(missing).toHaveCount(0)
  await main(page).getByRole('link', { name: 'All rounds of judging' }).click()
  await expect(main(page).getByRole('row').filter({ hasText: 'With little money' })).toContainText('All 5 judged', { timeout: 30_000 })
})

test('who may do what: a builder starts and reads no words, an auditor only looks, an employee and the area without this part have no such page', async ({ browser, context, bench }) => {
  await bench.asWritten('dossier', 'partita')
  test.slow()
  const area = 'partita'
  await bench.tell('service', { area })
  await bench.tell('judged', { area, runs: letters('help-desk', 'an invoice', 2) })
  await bench.tell('judgeFinds', { findings: FINDINGS })
  // this area has no filter for its runs, so the page itself begins with those of the last days
  const { page, api, over } = await open(bench, context, area, { name: 'Bea Builder', roles: ['builder'] })
  await main(page).getByRole('link', { name: 'Choose runs to judge' }).click()
  await expect(title(page, 'Judge these 2 runs')).toBeVisible()
  await main(page).getByRole('switch', { name: 'Speaks with respect' }).check()
  await main(page).getByRole('button', { name: 'Judge them' }).click()
  await expect(state(page)).toHaveText('All 2 judged', { timeout: 20_000 })
  await expect(low(page).getByRole('row')).toHaveCount(1 + 2)
  await expect(main(page)).not.toContainText('whole invoice')
  // what the result means says the judge itself
  await expect(reasons(page).getByRole('row').nth(1)).toContainText('It is cold.')
  await expect(low(page)).toContainText('Operators and auditors read it.')
  const round = new URL(page.url()).pathname.split('/').at(-1)!
  await over(round)
  expect(JSON.stringify((await api('GET', `quality/rounds/${round}/runs`)).body)).not.toContain('whole invoice')

  const others = async (name: string, roles: string[]) => open(bench, await browser.newContext(), area, { name, roles, path: `quality/rounds/${round}` })
  const auditor = await others('Vera Auditor', ['auditor'])
  await expect(auditor.page.getByRole('main')).toContainText('whole invoice')
  for (const name of ['Judge them again', 'Rename', 'Delete', 'Stop']) await expect(main(auditor.page).getByText(name, { exact: true })).toHaveCount(0)
  await auditor.page.goto(`${bench.address}/areas/${area}/quality/judge-runs?last=7d`)
  await expect(main(auditor.page)).toContainText('Your role shows what judges have said, and does not start them.')
  await expect(main(auditor.page).getByRole('switch')).toHaveCount(0)
  await expectAccessible(auditor.page)
  expect((await auditor.api('POST', 'quality/rounds', { filter: {}, judges: [{ package: 'service', judge: 'short' }] })).status).toBe(403)
  // another operator reads it and does not change what somebody else has asked for
  const operator = await others('Otto Operator', ['operator'])
  await expect(main(operator.page).getByRole('link', { name: 'Judge them again' })).toBeVisible()
  await expect(main(operator.page).getByRole('button', { name: 'Delete' })).toHaveCount(0)
  expect((await operator.api('DELETE', `quality/rounds/${round}`)).status).toBe(403)
  const employee = await others('Emil Employee', ['employee'])
  await expect(main(employee.page)).not.toContainText('whole invoice')
  expect((await employee.api('GET', `quality/rounds/${round}`)).status).toBe(403)
  for (const one of [auditor, operator, employee]) await one.page.context().close()

  // an area whose judges are switched off
  const off = await open(bench, await browser.newContext(), 'dossier', { path: 'runs', roles: ['administrator', 'operator'] })
  await expect(title(off.page, 'Runs')).toBeVisible()
  await settled(off.page)
  await expect(off.page.getByRole('link', { name: 'Judge these runs' })).toHaveCount(0)
  expect((await off.api('POST', 'quality/rounds/look', { filter: {} })).status).toBe(404)
  await off.page.context().close()
})

test('long and strange names on a phone and in German, a name that two people change, and a round that is deleted', async ({ browser, bench }) => {
  test.slow()
  const [area, name] = ['capriccio', 'Größe L '.repeat(3) + 'Donaudampfschifffahrt'.repeat(6) + ' شكرا <b>x</b> 🧾']
  await bench.tell('service', { area, name: 'long-names', title: name, agents: { 'long-one': name, 'other-one': 'Other' } })
  const { runs } = await bench.tell('judged', { area, runs: [{ agent: 'long-one', number: 'Rechnung '.repeat(20), question: 'an invoice' }, { agent: 'other-one', number: '=1+1', question: 'an invoice' }] })
  await bench.tell('judgeFinds', { findings: [{ has: 'invoice', level: 1, reason: `${'Unverständlich'.repeat(12)} <i>x</i> شكرا` }] })
  const { page, api, over } = await open(bench, await browser.newContext({ locale: 'de-DE', viewport: { width: 390, height: 844 }, colorScheme: 'dark' }), area, { path: `quality/judge-runs?runs=${runs.join()}` })
  await expect(title(page, 'Diese 2 Läufe beurteilen')).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await fits(page)
  }
  await expectAccessible(page)
  await main(page).getByRole('switch', { name: 'Speaks with respect' }).check()
  await main(page).getByLabel('Name dieser Beurteilung').fill(name)
  await main(page).getByRole('button', { name: 'Beurteilen', exact: true }).click()
  await expect(state(page)).toHaveText('Alle 2 beurteilt', { timeout: 20_000 })
  const round = new URL(page.url()).pathname.split('/').at(-1)!
  await over(round)
  await expect(low(page).getByRole('row')).toHaveCount(1 + 2)
  for (const width of [390, 320, 720]) {
    await page.setViewportSize({ width, height: 844 })
    await fits(page)
  }
  await expectAccessible(page)
  // a cell of a spreadsheet that begins with a sign is text there
  const csv = await api('GET', `quality/rounds/${round}/file?language=de&separator=semicolon`)
  expect(csv.status).toBe(200)
  expect(csv.body).not.toMatch(/(^|;)"?=1\+1/m)

  // somebody else gives it another name in the meantime
  await main(page).getByRole('button', { name: 'Umbenennen' }).click()
  await main(page).getByLabel('Name dieser Beurteilung').fill('Mein Name')
  expect((await api('PATCH', `quality/rounds/${round}`, { name: 'Von woanders', was: name })).status).toBe(200)
  await main(page).getByRole('button', { name: 'Namen speichern' }).click()
  await expect(main(page).getByRole('alert')).toContainText('Jemand hat den Namen inzwischen geändert, in „Von woanders“.')
  await expect(main(page).getByLabel('Name dieser Beurteilung')).toHaveValue('Mein Name')
  await main(page).getByRole('button', { name: 'Namen speichern' }).click()
  await expect(title(page, 'Mein Name')).toBeVisible()
  await main(page).getByRole('button', { name: 'Löschen' }).click()
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Beurteilung löschen' }).click()
  await expect(title(page, 'Beurteilungen')).toBeVisible()
  await hears(page, '„Mein Name“ ist gelöscht.')
  // its address says that it is not there any more
  await page.goBack()
  await page.goto(`${bench.address}/areas/${area}/quality/rounds/${round}`)
  await expect(main(page)).toContainText(/gibt es nicht/)
  await page.context().close()
})

test('a thousand rounds: found by a name, only mine, page by page, and each page there within a second', { tag: '@speed' }, async ({ context, bench }) => {
  test.slow()
  const area = 'motet'
  await bench.tell('service', { area })
  const { runs } = await bench.tell('judged', { area, runs: letters('help-desk', 'a parcel', 1) })
  const { page, api, over } = await open(bench, context, area, { path: 'quality/rounds' })
  await expect(main(page)).toContainText('Nobody has chosen runs to judge yet')
  await expect(main(page)).toContainText('press “Judge these runs”.')
  await expectAccessible(page)
  const id = crypto.randomUUID()
  await api('POST', 'quality/rounds', { id, runs, name: 'Mine', judges: [{ package: 'service', judge: 'short' }] })
  await over(id)
  await bench.tell('manyRounds', { area, count: 1000 })
  const times: number[] = []
  const timed = async (go: () => Promise<unknown>, shows: () => Promise<unknown>): Promise<void> => {
    const began = Date.now()
    await go()
    await shows()
    times.push(Date.now() - began)
  }
  const row = (name: string) => main(page).getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) })
  for (let nth = 0; nth < 5; nth++) {
    await timed(() => page.goto(`${bench.address}/areas/${area}/quality/rounds`), () => expect(row('Round 49')).toBeVisible())
    await timed(() => main(page).getByRole('button', { name: 'Older ones' }).click(), () => expect(row('Round 99')).toBeVisible())
    await main(page).getByRole('searchbox', { name: 'Find a round by its name' }).fill('round 777')
    await timed(() => page.keyboard.press('Enter'), () => expect(row('Round 777')).toBeVisible())
    await expect(main(page).getByRole('row')).toHaveCount(2)
    await timed(() => page.goto(`${bench.address}/areas/${area}/quality/rounds/${id}`), () => expect(state(page)).toHaveText('1 judged'))
  }
  console.log(`pages with 1,001 rounds: ${times.toSorted((a, b) => a - b).at(-2)} ms (p95 of ${times.length})`)
  expect(times.toSorted((a, b) => a - b).at(-2)!).toBeLessThan(1_000)
  await page.goto(`${bench.address}/areas/${area}/quality/rounds?search=nothing-like-it`)
  await expect(main(page)).toContainText('No round has this in its name.')
  // the round to compare with is found among all of them
  await page.goto(`${bench.address}/areas/${area}/quality/rounds/${id}`)
  await main(page).getByRole('searchbox', { name: 'Find another round' }).fill('Round 777')
  await expect(main(page).getByLabel('Compare with').getByRole('option', { name: /^Round 777/ })).toBeAttached()
})

test('nothing to judge, a slow answer, one that is broken, and a price that nobody can say', async ({ context, bench }) => {
  const area = 'madrigal'
  await bench.tell('service', { area, name: 'night-desk', agents: { 'night-desk': 'Night desk' } })
  await bench.tell('judged', { area, runs: letters('night-desk', 'a parcel', 2) })
  const { page } = await open(bench, context, area, { path: 'quality/judge-runs?last=7d&search=nobody-wrote-this' })
  await expect(main(page)).toContainText('The filter finds no run')
  await expect(main(page).getByRole('button', { name: 'Judge them' })).toHaveCount(0)
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'Choose other runs' }).click()
  await expect(title(page, 'Runs')).toBeVisible()

  const isLook = (url: URL) => url.pathname.endsWith('/quality/rounds/look')
  const only = `${bench.address}/areas/${area}/quality/judge-runs?last=7d&agent=night-desk&package=night-desk`
  await page.route(isLook, async (route) => {
    await new Promise((done) => setTimeout(done, 5_000))
    await route.fallback()
  })
  await page.goto(only)
  await expect(main(page)).toContainText('Loading…')
  await expect(title(page, 'Judge these 2 runs')).toBeVisible()
  await page.unroute(isLook)
  await page.route(isLook, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-42' } } }))
  await page.goto(only)
  await expect(main(page).getByRole('alert')).toContainText('r-42')
  await page.unroute(isLook)
  await main(page).getByRole('button', { name: 'Try again' }).click()
  await expect(title(page, 'Judge these 2 runs')).toBeVisible()

  // whatever is chosen and written stays when the round cannot begin
  const isStart = (url: URL) => url.pathname.endsWith('/quality/rounds')
  await main(page).getByRole('switch', { name: 'Speaks with respect' }).check()
  await main(page).getByLabel('Name of this round').fill('At night')
  await page.route(isStart, (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-43' } } }) : route.fallback()))
  await main(page).getByRole('button', { name: 'Judge them' }).click()
  await expect(main(page).getByRole('alert')).toContainText('r-43')
  await expect(main(page).getByLabel('Name of this round')).toHaveValue('At night')
  await expect(main(page).getByRole('switch', { name: 'Speaks with respect' })).toBeChecked()
  await page.unroute(isStart)

  // a price that nobody can say is no reason not to begin
  await page.route(isLook, async (route) => {
    const answer = await route.fetch()
    const body = await answer.json()
    await route.fulfill({ response: answer, json: { ...body, judges: body.judges.map((one: any) => ({ ...one, costUsd: one.role === null ? 0 : null })) } })
  })
  await page.reload()
  await main(page).getByRole('switch', { name: 'Speaks with respect' }).check()
  await expect(main(page).locator('[data-expected]')).toContainText('Nobody knows it')
  await main(page).getByRole('button', { name: 'Judge them' }).click()
  await expect(state(page)).toHaveText('All 2 judged', { timeout: 20_000 })
})
