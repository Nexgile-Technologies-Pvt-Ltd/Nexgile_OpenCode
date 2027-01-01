/** Runs, as people read them: the list with its search, one run in three depths, live, on paper, and what a role does not see (CNS-3). */
import { text } from 'node:stream/consumers'
import type { BrowserContext, Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { saidByFrame } from './support/said.ts'

type Event = { type: string; v: 1; [name: string]: unknown }
const begin = (step: string, kind: string): Event => ({ type: 'step.started', v: 1, step, kind })
const end = (step: string, output: unknown = null, problem: unknown = null): Event => ({ type: 'step.finished', v: 1, step, result: problem ? 'failed' : 'done', output, problem, observationIds: [] })
const started = (person = 'person-1'): Event => ({ type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: person }, input: { invoiceId: 'INV-1', customer: 'Ada Example' } })
const finished: Event = { type: 'run.finished', v: 1, result: 'done', output: { refundId: 'R-1' }, problem: null, costUsd: '0.0123' }

const main = (page: Page) => page.getByRole('main')
const open = async (page: Page, bench: Bench, run: string, depth = ''): Promise<void> => {
  await page.goto(`${bench.address}/areas/finance/runs/${run}${depth && `/${depth}`}`)
}
/** The sentences of the first depth. */
const story = (page: Page) => page.getByRole('main').locator('ol > li')
const reader = (bench: Bench, context: BrowserContext, role = 'auditor') => bench.signInAs(context, `Rita ${role}`, { finance: [role] })
const noSideways = async (page: Page): Promise<void> => {
  await fits(page)
}

test('a run that waits for an action worker names it, in a read and in a step of code, in both languages', async ({ page, context, bench }) => {
  await bench.asWritten('wharf')
  await bench.tell('withoutWorker', { area: 'wharf' })
  await bench.signInAs(context, 'Olga', { wharf: ['operator'] })
  await page.goto(`${bench.address}/areas/wharf/runs`)
  const row = (caseKey: string) => page.locator('main ul > li').filter({ has: page.getByRole('link', { name: caseKey }) })
  await expect(row('reads-1')).toContainText(/Waits for a worker of the connection “shop” that can do “getOrder”, since .+/)
  await expect(row('taxes-1')).toContainText(/Waits for a worker of the connection “shop” that can do “computeTax”, since .+/)
  await expectAccessible(page)
  await page.getByRole('link', { name: 'taxes-1' }).click()
  await expect(page.getByRole('main')).toContainText(/Waits for a worker of the connection “shop” that can do “computeTax”, since .+/)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(page.getByRole('main')).toContainText(/Wartet seit .+ auf einen Worker der Verbindung „shop“, der „computeTax“ ausführen kann/)
  await expectAccessible(page)
})

test('the list: from a search to a run and back, by hand and by keyboard', async ({ page, context, bench }) => {
  await bench.asWritten('finance')
  await reader(bench, context)
  const key = `CASE-${test.info().workerIndex}-${Date.now()}`
  const { id } = await bench.tell('run', { caseKey: key })
  const { id: waits } = await bench.tell('run', { caseKey: `${key}-open`, isOver: false, events: [started()] })
  await bench.tell('approval', { run: waits, role: 'finance-lead', standIn: 'finance-head' })
  await page.goto(`${bench.address}/areas/finance/runs`)
  await expect(page.getByRole('heading', { level: 1, name: 'Runs' })).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('searchbox', { name: 'Case, receipt or number of a run' }).fill(key.toLowerCase())
  await page.keyboard.press('Enter')
  const rows = page.locator('main ul > li').filter({ has: page.getByRole('link') })
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: `${key}-open` }).first()).toContainText('Under way')
  await expect(main(page).getByText(/^Waits for an approval by “finance lead” since /)).toBeVisible()
  // what is no person stands there too, with until when
  await bench.tell('waits', { run: waits, event: 'invoice-paid', key: 'INV-1' })
  await page.reload()
  await expect(main(page).getByText(/^Waits for the event “invoice-paid” with the key “INV-1” since .+, at the latest until .+$/)).toBeVisible()
  await expect(main(page).getByText(/^Goes on by itself on .+$/)).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'State' }).selectOption('Done')
  await page.getByRole('button', { name: 'Find' }).click()
  await expect(rows).toHaveCount(1)
  await page.getByRole('link', { name: key, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: key })).toBeVisible()
  await page.goBack()
  await expect(rows).toHaveCount(1)
  await expect(page.getByRole('searchbox')).toHaveValue(key.toLowerCase())
  await expect(page.getByRole('combobox', { name: 'State' })).toHaveValue('done')
  // the number of a run finds it too, and what fits nothing says what the search can find
  await page.getByRole('searchbox').fill(id)
  await page.getByRole('button', { name: 'Find' }).click()
  await expect(rows).toHaveCount(1)
  await page.getByRole('searchbox').fill('رقم 发票 🧾 "%_\\')
  await page.getByRole('button', { name: 'Find' }).click()
  await expect(main(page).getByText('No run fits.')).toBeVisible()
  await page.setViewportSize({ width: 320, height: 640 })
  await noSideways(page)
  await expectAccessible(page)
})

test('a run that went back, because the data had changed: the story says why, and the steps say which time it was', async ({ page, context, bench }) => {
  await reader(bench, context)
  const asks = (key: string): Event => ({ type: 'action.asked', v: 1, requestKey: key, step: key, tool: { kind: 'action', id: 'book-refund' }, agentId: null, forPerson: null, input: { invoiceId: 'INV-1' }, undoes: null })
  const problem = { code: 'data_changed', message: 'This has changed since it was read: INV-1 status.' }
  const { id } = await bench.tell('run', {
    caseKey: 'INV-back',
    events: [
      started(), begin('invoice', 'read'), end('invoice'), begin('book', 'action'), asks('book'),
      { type: 'action.refused', v: 1, requestKey: 'book', problem }, { ...end('book', null, { ...problem, details: { readAgain: ['invoice'] } }), result: 'canceled' },
      begin('invoice/back-1', 'read'), end('invoice/back-1'), begin('book/back-1', 'action'), asks('book/back-1'),
      { type: 'action.done', v: 1, requestKey: 'book/back-1', receipt: 'R-2', output: {}, allowedBy: [], saw: null }, end('book/back-1'), finished,
    ],
  })
  await open(page, bench, id)
  await expect(story(page).filter({ hasText: 'The run goes back, reads again what “book” rests on, and decides anew.' })).toContainText('INV-1 status')
  await expect(story(page).filter({ hasText: '“book-refund” was done. Receipt: R-2.' })).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('link', { name: 'Steps' }).click()
  const rows = page.getByRole('table').getByRole('row')
  await expect(rows).toHaveCount(5)
  await expect(rows.nth(2)).toContainText('Read again')
  await expect(rows.nth(4)).toContainText('done again, time 2')
  await expect(rows.nth(4)).toContainText('Done')
  await expectAccessible(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await noSideways(page)
})

test('who, what, why, when and with which data: all of it stands in the first depth', async ({ page, context, bench }) => {
  const olivia = await bench.signInAs(context, 'Olivia Owner', { finance: ['approver'] })
  await reader(bench, context)
  const { id } = await bench.tell('run', { caseKey: 'INV-4711' })
  // the approval of the made-up run was given by this person
  await bench.tell('changeEvent', { run: id, number: 8, details: { people: [olivia.id], decisions: [{ person: olivia.id, answer: 'yes', reason: 'Ada Example is right', wanted: null, at: '2026-12-30T10:00:00.000Z' }] } })
  await open(page, bench, id)
  await expect(page.getByRole('heading', { level: 1, name: 'INV-4711' })).toBeVisible()
  await expect(story(page).filter({ hasText: 'The rule “refund-allowed” decided by its row “over-250”.' })).toContainText('amount: 300.00')
  await expect(story(page).filter({ hasText: 'The rule “refund-allowed” decided' })).toContainText('refunds 1.4.0')
  await expect(story(page).filter({ hasText: 'needed an approval, because “refund-allowed” asks for one' })).toBeVisible()
  await expect(story(page).filter({ hasText: 'Olivia Owner approved “book-refund”.' })).toContainText('Ada Example is right')
  await expect(story(page).filter({ hasText: '“book-refund” was done. Receipt: R-1.' })).toBeVisible()
  await expect(story(page).last()).toContainText('The run is done.')
  await expectAccessible(page)

  await page.getByRole('link', { name: 'Steps' }).click()
  const table = page.getByRole('table')
  await expect(table.getByRole('row')).toHaveCount(3)
  await expect(table.getByRole('row').nth(2)).toContainText('Done')
  await expectAccessible(page)

  await page.getByRole('link', { name: 'Everything' }).click()
  await expect(story(page)).toHaveCount(11)
  await main(page).getByText('The run is done.').click()
  await expect(main(page).getByText('"costUsd": "0.01"')).toBeVisible()
  await expectAccessible(page)
  // the depth is in the address: it opens again, and "back" leaves it
  await page.reload()
  await expect(story(page)).toHaveCount(11)
  await page.goBack()
  await expect(table).toBeVisible()
  await page.setViewportSize({ width: 320, height: 640 })
  for (const name of ['What happened', 'Steps', 'Everything']) {
    await page.getByRole('link', { name }).click()
    await expect(page.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
    await noSideways(page)
  }
})

test('a role without the right to the values reads the same story without them, and the server never sends them', async ({ page, context, bench }) => {
  const { id } = await bench.tell('run', { caseKey: 'INV-hidden' })
  await reader(bench, context, 'approver')
  const answers: string[] = []
  page.on('response', async (response) => {
    if (response.url().includes('/runs/')) answers.push(await response.text().catch(() => ''))
  })
  await open(page, bench, id)
  await expect(main(page).getByText('Your role reads what happened, but not the values of the case.')).toBeVisible()
  await expect(story(page).filter({ hasText: '“book-refund” was done. Receipt: R-1.' })).toContainText('Your role does not see the values.')
  await page.getByRole('link', { name: 'Everything' }).click()
  await expect(story(page)).toHaveCount(11)
  for (const summary of await page.locator('main summary').all()) await summary.click()
  await expect(page.locator('main pre')).toHaveCount(11)
  expect(await page.content()).not.toContain('Ada Example')
  expect(answers.length).toBeGreaterThan(1)
  expect(answers.join()).not.toContain('Ada Example')
})

test.describe('the page to print', () => {
  // A recording of Playwright puts a script into each page, and the policy of this one refuses every script
  test.use({ isRefusal: /^Blocked script execution in '[^']*\/decision\/page\?/ })

  test('a decision about a person has a page to print, in both languages, for whoever may read it', async ({ page, context, bench }) => {
    const message = 'You do not get the money back. There is nothing to give back.'
    const events = [started(), begin('refused', 'end'), end('refused', { result: 'refused', message }), finished]
    const { id } = await bench.tell('run', { caseKey: 'INV-decided', isOfRefund: true, events })
    await reader(bench, context)
    await open(page, bench, id)
    await expect(main(page).getByText('Decision record')).toBeVisible()
    await expectAccessible(page)
    const pages: string[] = []
    for (const [language, question] of [['English', 'You can ask that a person looks at the decision again.'], ['Deutsch', 'Sie können verlangen, dass ein Mensch']] as const) {
      await page.getByRole('link', { name: language }).click()
      await expect(main(page).getByText(message).first()).toBeVisible()
      await expect(main(page).getByText(question).first()).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('lang', language === 'English' ? 'en' : 'de')
      await page.setViewportSize({ width: 320, height: 640 })
      await noSideways(page)
      await page.setViewportSize({ width: 1280, height: 720 })
      pages.push(await page.content())
      await page.goBack()
    }
    // a run that decides about nobody, and somebody who may not
    const { id: other } = await bench.tell('run', { caseKey: 'INV-other' })
    await open(page, bench, other)
    await expect(page.getByRole('heading', { level: 1, name: 'INV-other' })).toBeVisible()
    await expect(main(page).getByText('Decision record')).toHaveCount(0)
    await reader(bench, context, 'approver')
    await open(page, bench, id)
    await expect(story(page).last()).toContainText('The run is done.')
    await expect(main(page).getByText('Decision record')).toHaveCount(0)
    // nothing runs in the page where it lives, also not what checks it: so its text is checked in an empty one. It is a new one, because
    // WebKit keeps the policy of the page before
    const empty = await context.newPage()
    for (const html of pages) {
      await empty.setContent(html)
      await expectAccessible(empty)
    }
  })
})

test('live: a new step shows within two seconds, also after the Runtime was away, and the end changes the state', { tag: '@speed' }, async ({ page, context, bench }) => {
  const { id } = await bench.tell('run', { caseKey: 'INV-live', isOver: false, events: [started(), begin('check', 'read')] })
  await reader(bench, context)
  await open(page, bench, id)
  await expect(story(page).last()).toContainText('“check” is under way.')
  // the time from the write to the page, which the test measures in the page itself
  for (const step of ['one', 'two']) {
    await bench.tell('events', { run: id, events: [begin(step, 'agent')] })
    const written = Date.now()
    await expect(main(page).getByText(`“${step}” is under way.`)).toBeVisible({ timeout: 2000 })
    expect(Date.now() - written).toBeLessThan(2000)
  }
  await bench.tell('stop')
  await expect(saidByFrame(page).getByText('The Runtime has not answered since')).toBeVisible()
  await expect(main(page).getByText('“two” is under way.')).toBeVisible()
  await bench.tell('start')
  await bench.tell('events', { run: id, events: [end('check'), end('one'), end('two'), finished], to: 'done' })
  await expect(story(page).last()).toContainText('The run is done.', { timeout: 20_000 })
  await expect(page.locator('dl').first()).toContainText('Done')
  await expect(main(page).getByText('is under way')).toHaveCount(0)
})

test('a run with 2,000 steps, and 500 items in one line', { tag: '@speed' }, async ({ page, context, bench }) => {
  const steps = Array.from({ length: 2000 }, (_, n) => [begin(`s-${n + 1}`, 'agent'), end(`s-${n + 1}`)]).flat()
  const items = Array.from({ length: 500 }, (_, n) => [begin(`item/${n + 1}`, 'agent'), end(`item/${n + 1}`, null, n === 321 ? { code: 'x', message: 'made up' } : null)]).flat()
  const { id: long } = await bench.tell('run', { caseKey: 'INV-long', events: [started(), ...steps, finished] })
  const { id: each } = await bench.tell('run', { caseKey: 'INV-each', events: [started(), begin('orders', 'each'), ...items, end('orders'), finished] })
  await reader(bench, context)
  const began = Date.now()
  await open(page, bench, long)
  await expect(story(page).last()).toContainText('The run is done.')
  expect(Date.now() - began).toBeLessThan(5000)
  await expect(main(page).getByText('“s-1” is done.')).toBeVisible()
  await expect(main(page).getByText('“s-2000” is done.')).toBeVisible()
  await expect(main(page).getByText('more in between')).toContainText('1,782')
  await page.getByRole('button', { name: 'Show 200 more' }).click()
  await expect(main(page).getByText('“s-399” is done.')).toBeVisible()
  await page.getByRole('link', { name: 'Steps' }).click()
  await expect(page.getByRole('row').last()).toContainText('s-2000')
  await expectAccessible(page)
  await page.goBack()
  await expect(main(page).getByText('“s-399” is done.')).toBeVisible()

  await open(page, bench, each)
  const line = main(page).getByText('“orders”: 499 items done, 1 item failed.')
  await expect(line).toBeVisible()
  await expect(story(page).filter({ hasText: 'Item 3' })).toHaveCount(0)
  await line.click()
  await expect(main(page).getByText('Item 500', { exact: true })).toBeVisible()
})

test('a team of agents is a tree, and what was stopped or hangs says so', async ({ page, context, bench }) => {
  await reader(bench, context)
  const model = (step: string): Event => ({ type: 'model.called', v: 1, step, role: 'main', model: { connection: 'c', model: 'model-a', version: null }, usage: { input: 1200, output: 80, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: '0.0042', failure: null })
  const { id: team } = await bench.tell('run', { caseKey: 'INV-team', events: [started(), begin('assess', 'agent'), model('assess'), begin('assess/credit/1', 'agent'), model('assess/credit/1'), end('assess/credit/1'), begin('assess/law/1', 'agent'), end('assess/law/1'), end('assess'), finished] })
  await open(page, bench, team)
  await expect(main(page).getByText('“assess”: helpers of this agent.')).toBeVisible()
  await expect(main(page).getByText('The helper “credit”')).toBeVisible()
  await open(page, bench, team, 'steps')
  await expect(page.getByRole('row').nth(2)).toContainText('Inside, level 1: credit')
  await expect(page.getByRole('row').nth(2)).toContainText('0.0042')
  await open(page, bench, team, 'events')
  await main(page).getByText(/^The model .*model-a.* answered/).first().click()
  await expect(main(page).getByText('"input": 1200')).toBeVisible()

  const { id: ended } = await bench.tell('run', { caseKey: 'INV-stopped', isOver: false, events: [started(), begin('check', 'read'), { type: 'run.stopped', v: 1, stopId: 's', form: 'end', person: 'person-2', reason: 'Wrong prices' }] })
  await bench.tell('events', { run: ended, events: [{ ...finished, result: 'canceled', output: null }], to: 'canceled' })
  await open(page, bench, ended)
  await expect(main(page).getByText('person-2 ended the run.')).toBeVisible()
  await expect(main(page).getByText('Wrong prices')).toBeVisible()
  await expect(page.locator('dl').first()).toContainText('Broken off')

  const { id: hangs } = await bench.tell('run', { caseKey: 'INV-hangs', isOver: false, events: [started(), begin('check', 'read')] })
  for (const number of [1, 2]) await bench.tell('changeEvent', { run: hangs, number, at: new Date(Date.now() - 3 * 3_600_000 - 5_000).toISOString() })
  await open(page, bench, hangs)
  await expect(main(page).getByText(/^Nothing has happened since .*\(3 hours ago\)$/)).toBeVisible()
})

test('who asked whom, with what each agent did cost, also in the runs inside', async ({ page, context, bench }) => {
  await bench.asWritten('finance')
  await reader(bench, context, 'builder')
  const by = (id: string, calledBy?: string) => ({ kind: 'agent', id, ...(calledBy && { calledBy }) })
  const model = (step: string, id: string, costUsd: string | null, calledBy?: string) => [by(id, calledBy), { type: 'model.called', v: 1, step, role: 'main', model: null, usage: { input: 1200, output: 80, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd, failure: null }]
  const asks = (step: string, helper: string) => [[by('assessor'), { type: 'helper.asked', v: 1, step, helper, input: { customer: 'Ada Example' }, handsOver: [] }], [by(helper, 'assessor'), begin(step, 'helper')]]
  const { id: team } = await bench.tell('run', {
    caseKey: 'INV-asked', isOver: false,
    events: [started(), begin('assess', 'agent'), model('assess', 'assessor', '0.004'), ...asks('assess/credit/1', 'credit'), model('assess/credit/1', 'credit', '0.02', 'assessor'), end('assess/credit/1'), ...asks('assess/credit/2', 'credit'), end('assess/credit/2', null, { code: 'no_answer', message: 'x' }), ...asks('assess/law/1', 'law'), model('assess/law/1', 'law', null, 'assessor')],
  })
  await bench.tell('run', { parentRunId: team, events: [begin('remind', 'agent'), model('remind', 'writer', '0.1'), end('remind'), finished] })
  await open(page, bench, team)
  await page.getByRole('link', { name: 'Agents and costs' }).click()
  const rows = page.getByRole('table').getByRole('row')
  await expect(rows).toHaveCount(7)
  // WebKit writes no line end behind the words that only a screen reader says
  const texts = async () => (await rows.allInnerTexts()).slice(1).map((text) => text.replace(/^(Asked by \w+:)/, '$1\n').split(/\s*[\t\n]\s*/).filter(Boolean).join(' | '))
  expect(await texts()).toEqual([
    'refund · workflow | 1 | 1 under way | 0.124',
    'Asked by refund: | assessor · in the step “assess” | 1 | 1 under way | 1 | 0.004 | 0.024',
    'Asked by assessor: | credit · helper | 2 | 1 done, 1 failed | 1 | 0.02 | 0.02',
    'Asked by assessor: | law · helper | 1 | 1 under way | 1 | no price | 0.00',
    'Asked by refund: | refund · workflow | 1 | 1 done | 0.10',
    'Asked by refund: | writer · in the step “remind” | 1 | 1 done | 1 | 0.10 | 0.10',
  ])
  await expect(main(page).getByText('1 call has no price and is in none of the sums.')).toBeVisible()
  await expectAccessible(page)
  // a helper that ends shows by itself, and what was under way when the run ended was broken off
  await bench.tell('events', { run: team, events: [{ ...finished, result: 'canceled', output: null }], to: 'canceled' })
  await expect(rows.nth(4)).toContainText('1 broken off')
  await expect(rows.nth(2)).toContainText('1 broken off')
  await page.setViewportSize({ width: 320, height: 640 })
  await noSideways(page)
  await page.reload()
  await expect(rows).toHaveCount(7)

  const { id: none } = await bench.tell('run', { caseKey: 'INV-nobody' })
  await open(page, bench, none, 'agents')
  await expect(main(page).getByText('No agent worked in this run.')).toBeVisible()
})

test('the personal data of the case was deleted: its place says so', async ({ page, context, bench }) => {
  await reader(bench, context)
  const { id } = await bench.tell('run', { caseKey: 'INV-forgotten' })
  await bench.tell('deletePersonalData', { run: id })
  await open(page, bench, id)
  await expect(main(page).getByText('The personal data of this case was deleted.')).toBeVisible()
  await expect(story(page).filter({ hasText: '“book-refund” was done.' })).toContainText('The values were deleted with the personal data of the case.')
  expect(await page.content()).not.toContain('Ada Example')
})

test('the record is checked, saved as a file, and printed with everything open', async ({ page, context, bench, browserName }) => {
  await reader(bench, context)
  const items = Array.from({ length: 30 }, (_, n) => [begin(`item/${n + 1}`, 'agent'), end(`item/${n + 1}`)]).flat()
  const { id } = await bench.tell('run', { caseKey: 'INV-paper', events: [started(), begin('orders', 'each'), ...items, end('orders'), finished] })
  await open(page, bench, id)
  await page.getByRole('button', { name: 'Check the record' }).click()
  await expect(main(page).getByText(/^All 64 events are as they were written\./)).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Save as a file for programs (JSON)' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe(`run-${id}.json`)
  const saved = JSON.parse(await text(await file.createReadStream()))
  expect([saved.format, saved.run.id, saved.check.problem, saved.check.events]).toEqual(['nexgile.run-record/v1', id, null, 64])

  await page.getByRole('link', { name: 'For paper or PDF' }).click()
  await expect(main(page).getByText('Item 30', { exact: true })).toBeVisible()
  await expect(main(page).getByText(/^All 64 events are as they were written\./)).toBeVisible()
  await expect(main(page).getByText(/^Written down for Rita auditor on /)).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByRole('banner')).toBeHidden()
  await expect(page.getByRole('navigation')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeHidden()
  if (browserName === 'chromium') {
    const pdf = await page.pdf({ format: 'A4' })
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  }
  await page.emulateMedia({ media: 'screen' })

  // somebody with every right on the database changes what was written
  await bench.tell('changeEvent', { run: id, number: 64, at: '2026-12-01T08:00:00.000Z' })
  await open(page, bench, id)
  await page.getByRole('button', { name: 'Check the record' }).click()
  await expect(main(page).getByText(/is not as it was written, from event 64 on/)).toBeVisible()

  // a signed list is wrong, and not the run: the title says so, and names no event
  const message = 'Area finance, signed list 1: it was signed with 3 runs and has 2 now. Nobody can say whether this run was one of them.'
  await page.route('**/check', (route) => route.fulfill({ json: { events: 64, notListed: 0, isDeleted: false, problem: { code: 'list_changed', number: null, message }, checkedAt: '2026-12-01T08:00:00.000Z' } }))
  await page.getByRole('button', { name: 'Check the record' }).click()
  await expect(main(page).getByText(/^A signed list is not as it was, so nobody can say whether the record of this run is\./)).toBeVisible()
  await expect(main(page).getByText(message)).toBeVisible()
  await expect(main(page).getByText(/from event/)).toBeHidden()
  await page.unroute('**/check')

  // a yes that somebody wrote into the database: the record is as it was, and nobody had decided
  const paid = { type: 'action.done', v: 2, requestKey: 'pay', receipt: 'R-1', output: {}, allowedBy: ['small-refund', crypto.randomUUID()], saw: null, notes: [] }
  const forged = await bench.tell('run', { caseKey: 'INV-forged', events: [started(), begin('pay', 'action'), paid, end('pay'), finished] })
  await open(page, bench, forged.id)
  await page.getByRole('button', { name: 'Check the record' }).click()
  await expect(main(page).getByText(/^Event 3: an action was sent without the yes of everybody who had to give it\./)).toBeVisible()
  await expect(main(page).getByText(/is not as it was written/)).toBeHidden()
})

test('an answer of 8 MB: the pages open at once and say how large it is, and it is saved as a file', { tag: '@speed' }, async ({ page, context, bench }) => {
  await reader(bench, context)
  const read: Event = { type: 'action.done', v: 1, requestKey: 'bills/1', receipt: 'R-large', output: { rows: 'x'.repeat(8_000_000) }, allowedBy: [], saw: null }
  const small: Event = { ...read, requestKey: 'bills/2', receipt: 'R-small', output: { rows: 'three bills' } }
  const { id } = await bench.tell('run', { caseKey: 'INV-large', events: [started(), begin('bills', 'read'), read, small, end('bills'), finished] })
  const pages: number[] = []
  page.on('response', async (response) => {
    if (response.url().includes(`/runs/${id}/events?`)) pages.push((await response.body()).length)
  })
  const from = Date.now()
  await open(page, bench, id)
  await expect(page.getByRole('main')).toContainText('These values are too large for this page (8.0 MB).')
  await expect(page.getByRole('main')).toContainText('three bills')
  expect(Date.now() - from).toBeLessThan(3_000)
  expect(Math.max(...pages)).toBeLessThan(20_000)
  await expectAccessible(page)

  await page.getByRole('link', { name: 'Event 3 under “Everything”' }).click()
  // the row of the event says how large it is only when somebody opens it, as it does with everything else
  const row = page.locator('details').filter({ hasText: 'R-large' })
  await row.locator('summary').click()
  await expect(row).toContainText('These values are too large for this page (8.0 MB).')
  const link = page.getByRole('link', { name: 'Save this event as a file (JSON)' })
  await expect(link).toHaveCount(1)
  await expectAccessible(page)
  const download = page.waitForEvent('download')
  await link.click()
  const file = await download
  expect(file.suggestedFilename()).toBe(`run-${id}-event-3.json`)
  const saved = JSON.parse(await text(await file.createReadStream()))
  expect([saved.events.length, saved.events[0].number, saved.events[0].event.output.rows.length]).toEqual([1, 3, 8_000_000])

  await page.setViewportSize({ width: 320, height: 640 })
  await noSideways(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(page.getByRole('link', { name: 'Dieses Ereignis als Datei speichern (JSON)' })).toBeVisible()
  await expect(page.getByRole('main')).toContainText('Diese Werte sind zu groß für diese Seite (8,0 MB).')
  await expectAccessible(page)
  await noSideways(page)
  // on paper there is nothing to click on
  await open(page, bench, id, 'print')
  await expect(page.getByRole('main')).toContainText('Diese Werte sind zu groß für diese Seite (8,0 MB).')
  await expect(page.getByRole('link', { name: 'Ereignis 3 unter „Alles“' })).toHaveCount(0)
})

test('a run in which a newer version of the Runtime wrote: the pages show what is known, and the check raises no alarm', async ({ page, context, bench }) => {
  await reader(bench, context)
  const { id } = await bench.tell('run', { caseKey: 'INV-newer', events: [started(), begin('pay', 'action')] })
  await bench.tell('newer', { run: id, type: 'action.done', v: 9, fields: { requestKey: 'pay' }, personal: { output: 'Ada Example' } })
  await bench.tell('newer', { run: id, type: 'weather.asked', v: 1, fields: { town: 'Exampletown' }, more: 'on a train' })
  await open(page, bench, id)
  await expect(story(page).filter({ hasText: 'A newer version of the Runtime wrote this event (action.done). This version does not know what it says.' })).toBeVisible()
  await expect(story(page).filter({ hasText: '(weather.asked)' })).toBeVisible()
  await page.getByRole('button', { name: 'Check the record' }).click()
  await expect(main(page).getByText(/^Only a newer version of the Runtime can check this record, from event 4 on\./)).toBeVisible()
  await expect(main(page).getByText('Nothing says that somebody changed the record.')).toBeVisible()
  await expect(main(page).getByText(/is not as it was written/)).toBeHidden()
  await expectAccessible(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await noSideways(page)
  await page.goto(`${bench.address}/areas/finance/runs/${id}/events`)
  const row = page.locator('details').filter({ hasText: 'weather.asked' })
  await row.click()
  await expect(row.locator('pre')).toContainText('Exampletown')
  expect(await page.locator('main').innerText()).not.toContain('Ada Example')
})

test('each person reads the times of their own zone, also over the change to winter time', async ({ browser, bench }) => {
  const { id } = await bench.tell('run', { caseKey: 'INV-times', at: '2026-10-25T00:30:00.000Z', events: [started(), begin('a', 'agent'), end('a'), finished] })
  // in Berlin, 02:30 comes twice in this night
  for (const [number, at] of ['2026-10-25T00:30:00.000Z', '2026-10-25T00:31:00.000Z', '2026-10-25T01:30:00.000Z', '2026-10-25T08:00:00.000Z'].entries()) await bench.tell('changeEvent', { run: id, number: number + 1, at })
  for (const { timezoneId, times } of [
    { timezoneId: 'Europe/Berlin', times: ['02:30 (GMT+2)', '02:30 (GMT+1)', '09:00 (GMT+1)'] },
    { timezoneId: 'America/New_York', times: ['20:30', '21:30', '04:00'] },
  ]) {
    const context = await browser.newContext({ locale: 'en-GB', timezoneId })
    await reader(bench, context)
    const page = await context.newPage()
    await open(page, bench, id)
    await expect(main(page).getByText(`All times in the time zone ${timezoneId}.`)).toBeVisible()
    await expect(page.locator('main ol time')).toHaveText(times)
    await context.close()
  }
})

test('runs that a run has started for each bill are told apart: in the list, by the search, and on the way there and back', async ({ page, context, bench }) => {
  await bench.asWritten('finance')
  await reader(bench, context)
  const word = `Bill${Date.now()}`
  const { id: round } = await bench.tell('run', { caseKey: `Round of ${word}`, events: [started(), finished] })
  const startedBy = { kind: 'workflow', id: 'refund' }
  const inside = (subject: string) => bench.tell('run', { parentRunId: round, subject, startedBy, events: [{ ...started(), startedBy }, finished] })
  await inside(`${word}-1`)
  await inside(`${word}-2`)
  await page.goto(`${bench.address}/areas/finance/runs`)
  await page.getByRole('searchbox').fill(word.toUpperCase())
  await page.keyboard.press('Enter')
  const rows = page.locator('main ul > li').filter({ has: page.getByRole('link') })
  await expect(rows).toHaveText([new RegExp(`^${word}-2refund · refunds · part of Round of ${word}Done`), new RegExp(`^${word}-1refund · refunds · part of Round of ${word}Done`)])
  await expectAccessible(page)
  await page.getByRole('searchbox').fill(`round of ${word}`)
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(3)
  await expect(rows.last()).toHaveText(new RegExp(`^Round of ${word}refund · refundsDone`))
  await page.getByRole('link', { name: `${word}-1`, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: `${word}-1`, exact: true })).toBeVisible()
  const head = page.locator('main dl').first()
  await expect(head).toContainText(`CaseRound of ${word}`)
  await expectAccessible(page)
  // the run that started it, and back
  await head.getByRole('link', { name: 'Another run' }).click()
  await expect(page.getByRole('heading', { level: 1, name: `Round of ${word}`, exact: true })).toBeVisible()
  await expect(head.getByRole('listitem')).toHaveText([`${word}-1refundDone`, `${word}-2refundDone`])
  await expect(head.getByText('Case', { exact: true })).toHaveCount(0)
  await expectAccessible(page)
  await head.getByRole('link', { name: `${word}-1`, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: `${word}-1`, exact: true })).toBeVisible()
  // in German, on a phone
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(`${bench.address}/areas/finance/runs?search=${word}`)
  await expect(rows.first()).toContainText(`gehört zu Round of ${word}`)
  await noSideways(page)
})

test('no such run, a run of another area, and a strange address', async ({ page, context, bench }) => {
  await reader(bench, context)
  const { id } = await bench.tell('run', { area: 'sales', caseKey: 'SALE-1' })
  for (const run of ['nothing', id, '%00', encodeURIComponent('<img src=x onerror=alert(1)>')]) {
    await page.goto(`${bench.address}/areas/finance/runs/${run}`)
    await expect(page.getByRole('alert').first()).toBeVisible()
  }
})

test('the list of 100,000 runs opens in under a second', { tag: '@speed' }, async ({ page, context, bench }) => {
  await bench.tell('manyRuns', { area: 'sales', count: 100_000 })
  await bench.signInAs(context, 'Rita', { sales: ['auditor'] })
  await page.goto(`${bench.address}/areas/sales/overview`)
  await expect(page.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible()
  const began = Date.now()
  await page.getByRole('link', { name: 'Runs' }).click()
  await expect(page.getByRole('main').getByRole('listitem').first()).toBeVisible()
  const opened = Date.now() - began
  await page.getByRole('searchbox').fill('order-54321')
  const asked = Date.now()
  await page.getByRole('button', { name: 'Find' }).click()
  await expect(page.getByRole('link', { name: 'ORDER-54321' })).toBeVisible()
  const found = Date.now() - asked
  test.info().annotations.push({ type: 'speed', description: `opened in ${opened} ms, found in ${found} ms` })
  console.log(`100,000 runs: opened in ${opened} ms, found in ${found} ms`)
  expect(opened).toBeLessThan(1000)
  expect(found).toBeLessThan(1000)
})

test('names in every script and as long as can be, on a phone, in two tabs, and until the person signs out', async ({ page, context, bench }) => {
  const mia = await bench.signInAs(context, 'ميا 王 🧾', { finance: ['auditor'], sales: ['auditor'] })
  await page.setViewportSize({ width: 320, height: 640 })
  for (const caseKey of ['فاتورة رقم ٤٧١١', '发票-4711-退款', '🧾👩🏽‍💼 4711', `${'Donaudampfschifffahrt'.repeat(9)}-1`, '<b>INV</b> & "4711" {{who}}']) {
    const { id } = await bench.tell('run', { caseKey, events: [started(caseKey), finished] })
    await page.goto(`${bench.address}/areas/finance/runs`)
    await page.getByRole('searchbox').fill(caseKey.slice(0, 6))
    await page.keyboard.press('Enter')
    await noSideways(page)
    await page.getByRole('link', { name: inItsPlace(caseKey), exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: inItsPlace(caseKey), exact: true })).toBeVisible()
    await expect(page.locator('main ol')).toContainText(caseKey.slice(0, 40))
    await noSideways(page)
    expect(page.url()).toContain(id)
  }
  // each tab has its own area
  const { id } = await bench.tell('run', { area: 'sales', caseKey: 'SALE-2' })
  const second = await context.newPage()
  await second.goto(`${bench.address}/areas/sales/runs/${id}`)
  await expect(second.getByRole('heading', { level: 1, name: 'SALE-2' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: '<b>INV</b>' })).toBeVisible()
  await bench.tell('endSessions', mia)
  await second.reload()
  await expect(second.getByRole('link', { name: /Sign in/ }).or(second.getByRole('button', { name: /Sign in/ }))).toBeVisible()
  expect(await second.content()).not.toContain('SALE-2')
})
