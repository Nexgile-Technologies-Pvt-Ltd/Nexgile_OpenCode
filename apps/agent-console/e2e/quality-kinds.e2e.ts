/** Whole conversations, single answers and calls of tools that judges look at (EVA-3, #2188), in the Console with the real Runtime. What they share with runs is in quality.e2e.ts. */
import type { APIResponse, BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const REASON = 'Reason, for the record'
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const part = (page: Page, name: string) => dialog(page).getByRole('group', { name, exact: true })
const low = (page: Page) => main(page).getByRole('region', { name: / with a low score$|^All .* that were judged$/ })
const byTool = (page: Page) => main(page).getByRole('region', { name: 'By tool' })
const tab = (page: Page, name: string) => main(page).getByRole('link', { name, exact: true }).or(main(page).getByRole('tab', { name, exact: true }))
const hears = (page: Page, words: string | RegExp) => expect(page.getByRole('status').first()).toContainText(words)

type Api = (method: string, of: string, data?: object) => Promise<APIResponse>
async function open(bench: Bench, context: BrowserContext, area: string, { path = 'quality', name = 'Adam Admin', roles = ['administrator'] }: { path?: string; name?: string; roles?: string[] } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  const api: Api = (method, of, data) => context.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, data })
  return { page, id, api }
}

/** They write this, say yes to what is asked, and read the answer. The conversation, and the run that answered last. */
async function talk(api: Api, ...messages: string[]): Promise<{ id: string; run: string }> {
  let [id, run] = ['', '']
  for (const [at, text] of messages.entries()) {
    const sent = await api('POST', at === 0 ? 'conversations' : `conversations/${id}/messages`, at === 0 ? { package: 'helpdesk', agent: 'refunds', text } : { text })
    if (!sent.ok()) throw new Error(`${sent.status()} ${await sent.text()}`)
    if (at === 0) id = (await sent.json()).conversation
    await expect
      .poll(async () => {
        const answer = (await (await api('GET', `conversations/${id}/messages`)).json()).messages.findLast((one: { role: string; turn: number }) => one.role === 'agent' && one.turn === at + 1)
        const asked = answer?.parts.find(({ kind, state }: { kind: string; state: string }) => kind === 'approval' && state === 'open')
        if (asked) await api('POST', `approvals/${asked.id}/decide`, { answer: 'yes' })
        run = answer?.run ?? ''
        return answer?.state
      }, { timeout: 20_000 })
      .toMatch(/^(answered|failed)$/)
  }
  return { id, run }
}

/** They write once more: it is the so many-th message. */
async function talk2(api: Api, id: string, turn: number, text: string): Promise<void> {
  const sent = await api('POST', `conversations/${id}/messages`, { text })
  if (!sent.ok()) throw new Error(`${sent.status()} ${await sent.text()}`)
  await expect.poll(async () => (await (await api('GET', `conversations/${id}/messages`)).json()).messages.findLast((one: { role: string; turn: number }) => one.role === 'agent' && one.turn === turn)?.state, { timeout: 20_000 }).toBe('answered')
}

test('answers, conversations and calls are turned on with judges of their own, and the next morning each has its scores', async ({ context, bench }) => {
  test.slow()
  const area = 'talk-unjudged'
  await bench.tell('helpDesk', { area, invoices: { 'INV-7': '480.00', 'INV-8': '20.00' } })
  const { page, api } = await open(bench, context, area, { path: 'overview', roles: ['administrator', 'employee', 'operator'] })
  const refund = await talk(api, 'Please pay 48.00 back for INV-7', 'Thank you <b>so</b> much 🙂')
  await talk(api, 'When do you open?')
  // what it costs is worked out from what there was
  await expect.poll(async () => (await (await api('GET', 'quality/choices')).json()).agents.find(({ agent }: { agent: string }) => agent === 'refunds').aDay, { timeout: 20_000 }).toMatchObject({ answer: 0.4, talk: 0.3, call: 0.3 })
  await page.goto(`${bench.address}/areas/${area}/quality/judged`)
  await main(page).getByRole('button', { name: 'Judge an agent' }).press('Enter')
  await dialog(page).getByLabel('Which agent').selectOption({ label: 'Refunds (Help desk for refunds)' })
  // it answers people, talks with them and calls tools: each is a choice of its own, and the first one is made
  const kinds = dialog(page).getByRole('group', { name: 'What is judged' }).getByRole('checkbox')
  await expect(kinds).toHaveCount(3)
  await expect(kinds.nth(0)).toBeChecked()
  await kinds.nth(0).uncheck()
  await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
  await expect(dialog(page)).toContainText('Choose at least one kind of work.')
  await expect(kinds.nth(0)).toBeFocused()
  for (const name of ['Judge answers', 'Judge conversations', 'Judge calls']) await dialog(page).getByRole('checkbox', { name }).check()
  // whoever looks at a conversation as a whole stands only there, and what only a conversation can show stands not at a call
  await expect(part(page, 'Answers').getByRole('checkbox', { name: /^Reached the goal/ })).toHaveCount(0)
  await expect(part(page, 'Conversations').getByRole('checkbox', { name: /^Reached the goal/ })).toHaveCount(1)
  await expect(part(page, 'Calls').getByRole('checkbox', { name: /^(Reached the goal|Tone|Rests on its sources)/ })).toHaveCount(0)
  await part(page, 'Conversations').getByRole('checkbox', { name: /^Reached the goal/ }).check()
  await part(page, 'Calls').getByRole('checkbox', { name: /^Gave the right values/ }).check()
  // what is wrong is said in its own part, and the first of them has the keyboard
  await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
  await expect(part(page, 'Answers')).toContainText('Choose a judge.')
  await expect(part(page, 'Conversations')).not.toContainText('Choose a judge.')
  await part(page, 'Answers').getByText('15 more can help').press('Enter')
  await part(page, 'Answers').getByRole('checkbox', { name: /^Answers the question/ }).check()
  for (const [of, field, wrong, says] of [
    ['Conversations', 'Over after so many minutes of quiet', '4', 'Write a whole number from 5 to 10080, which is a week.'], ['Conversations', 'Of it at most, a day, in US dollars', '1.01', 'This is more than the money for all of it.'],
    ['Calls', 'Percent of each tool', '101', 'Write a number from 0 to 100.'], ['Calls', 'At least, a day and tool', '201', 'This is more than the most.'],
  ] as const) {
    const at = part(page, of).getByLabel(field, { exact: true })
    const before = await at.inputValue()
    await at.fill(wrong)
    await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
    await expect(at).toBeFocused()
    await expect(at).toHaveAccessibleDescription(new RegExp(says.replace(/[.?]/g, '\\$&')))
    await at.fill(before)
  }
  await part(page, 'Calls').getByLabel('Which calls').selectOption('Only calls that change something')
  await expect(part(page, 'Calls')).toContainText(/About \d.* calls a day\..* judged, for about USD\s0\.\d+ a day\.How many of them failed or changed something is not known here, so it can be less\./)
  await expect(part(page, 'Conversations')).toContainText(/for about USD\s0\.\d+ for 100 conversations\./)
  await expect(dialog(page)).toContainText(/All of it together costs about USD\s0\.\d+ a day\./)
  await dialog(page).getByLabel('Money a day, in US dollars', { exact: true }).fill('0,000001')
  await expect(dialog(page)).toContainText(/That is more than USD\s0\.000001\. When they are used up, the rest of the day is not judged\./)
  await dialog(page).getByLabel('Money a day, in US dollars', { exact: true }).fill('0,50')
  await part(page, 'Conversations').getByLabel('Of it at most, a day, in US dollars').fill('0,40')
  await expectAccessible(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await dialog(page).getByLabel(REASON).fill('Whole talks <b>too</b> 🙂')
  await dialog(page).getByRole('button', { name: 'Turn it on' }).press('Enter')
  await hears(page, 'It is on. What it did yesterday is judged now')
  const rows = main(page).getByRole('listitem').getByRole('row')
  await expect(rows).toHaveText([/Kind/, /Answers.*Answers the question.*5%, at least 20.*200 a day.*Under 4\.0/, /Conversations.*Reached the goal.*10%, at least 5.*50 a day.*USD\s0\.40 a day.*Under 4\.0/, /Calls of tools.*Gave the right values.*5% of each tool, 5 or more.*Only calls that change something\..*200 a day/])
  expect((await (await api('GET', 'quality?judges=true')).json()).agents[0]).toMatchObject({ id: 'helpdesk-refunds', money: '0.50', samples: [{ kind: 'run' }, { kind: 'talk', quietMinutes: 30, money: '0.40' }, { kind: 'call', only: 'changes', money: null }] })
  await expectAccessible(page)
  // changed again, it stands there as it was written, and one kind goes without the others
  await main(page).getByRole('button', { name: 'Change' }).press('Enter')
  await expect(part(page, 'Calls').getByLabel('Which calls')).toHaveValue('changes')
  await expect(part(page, 'Conversations').getByLabel('Of it at most, a day, in US dollars')).toHaveValue('0.40')
  await part(page, 'Calls').getByLabel('Which calls').selectOption('All calls')
  await dialog(page).getByLabel(REASON).fill('The ones that read too')
  await dialog(page).getByRole('button', { name: 'Save' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(rows.nth(3)).not.toContainText('Only calls that change something')

  await bench.tell('toYesterday', { area })
  await bench.tell('judgeSays', { level: 2, reason: 'It never says <i>when</i> 🕐' })
  await bench.tell('judgeNow', { area })
  await page.goto(`${bench.address}/areas/${area}/quality`)
  // the page opens where something is judged, and each kind has its own address
  await expect(main(page)).toContainText(/2\.0 of 5.*3 of 3 answers judged this week/)
  await tab(page, 'Conversations').press('Enter')
  await expect(page).toHaveURL(/kind=talk/)
  await expect(low(page).getByRole('row')).toHaveCount(3)
  await expect(low(page)).toContainText('It never says <i>when</i> 🕐')
  await expectAccessible(page)
  await tab(page, 'Calls of tools').press('Enter')
  await expect(byTool(page).getByRole('row').filter({ hasText: 'Book a refund' })).toContainText(/1/)
  await expect(low(page).getByRole('row').filter({ hasText: 'Book a refund' })).toContainText(/Book a refund\s*in a conversation with the agent/)
  await expectAccessible(page)
  await page.goto(`${bench.address}/areas/${area}/conversations/${refund.id}`)
  await expect(main(page)).toContainText('Reached the goal')
  await expect(main(page)).toContainText('It never says <i>when</i> 🕐')
  await expectAccessible(page)
  const [{ run }] = (await (await api('GET', 'quality/runs?kind=call')).json()).runs
  await page.goto(`${bench.address}/areas/${area}/runs/${run}`)
  // at the call itself, and not only in a list below the run
  await expect(main(page).locator('[data-scores-of]').filter({ hasText: 'Gave the right values' }).first()).toBeVisible()
  await expectAccessible(page)
})

test('two weeks of calls as they are drawn: each tool with what was wrong, the rare ones too, and what a click shows', async ({ context, bench }) => {
  const area = 'talk-scores'
  await bench.tell('helpDesk', { area, invoices: { 'INV-1': '480.00' } })
  const calls = (tool: string, there: number, judged: number, low: number, more: object = {}) => Array.from({ length: 14 }, (_, at) => ({ ago: at + 1, kind: 'call', tool, there, judged, low, average: judged === 0 ? undefined : 5 - (4 * low) / judged, ...more }))
  await bench.tell('kindScores', {
    area,
    days: [
      ...calls('read:get-invoice', 300, 25, 0, { failed: 3, times: { 200: 280, 1000: 20 } }), ...calls('action:book-refund', 25, 25, 2, { critical: 1, refused: 1, times: { 600: 25 } }),
      ...calls('read:find-rules', 200, 20, 1, { times: { 400: 200 } }), ...calls('action:book-large-refund', 1, 1, 0, { times: { 300: 1 } }),
      ...Array.from({ length: 14 }, (_, at) => ({ ago: at + 1, kind: 'talk', there: 40, judged: 5, average: at < 5 ? 3.4 : 4.6, low: at < 5 ? 3 : 0 })),
    ],
  })
  await bench.tell('look', { area })
  const { page, api } = await open(bench, context, area, { path: 'quality?kind=call', name: 'Olga Operator', roles: ['operator', 'employee'] })
  const row = (name: string) => byTool(page).getByRole('row').filter({ hasText: name })
  // the ones that are called most come first. 8 of 100 calls of a tool had a wrong value, and the page says 8 %
  await expect(byTool(page).getByRole('rowheader')).toHaveText([/^Read an invoice/, /^Look into the rules/, /^Book a refund\s*changes something/, /^Book a large refund\s*changes something\s*rare/])
  await expect(row('Book a refund')).toContainText(/changes something.*350\sof\s350.*92%.*8%.*0%.*14 not let go.*600\sms/)
  await expect(row('Read an invoice')).toContainText(/350\sof\s4,200.*100%.*0%.*1%.*200\sms.*95\s?% within 1\ss/)
  await expect(row('Look into the rules')).toContainText(/280\sof\s2,800.*95%.*5%.*0%.*400\sms/)
  await expect(byTool(page).getByRole('row').filter({ hasText: 'rare' })).toContainText(/14\sof\s14.*100%.*0%/)
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  // only those that change something, and back
  await byTool(page).getByRole('link', { name: 'Only calls that change something' }).press('Enter')
  await expect(page).toHaveURL(/only=changes/)
  await expect(byTool(page).getByRole('rowheader')).toHaveCount(2)
  await expect(row('Read an invoice')).toHaveCount(0)
  await byTool(page).getByRole('link', { name: 'Only calls that change something' }).press('Enter')
  await expect(byTool(page).getByRole('rowheader')).toHaveCount(4)
  // one tool alone has its own days
  await row('Look into the rules').getByRole('link').first().click()
  await expect(page).toHaveURL(/tool=read%3Afind-rules|tool=read:find-rules/)
  await expect(main(page).getByRole('region', { name: /score by day$/ })).toContainText('Look into the rules')
  await page.reload()
  await expect(main(page).getByRole('region', { name: /score by day$/ })).toContainText('Look into the rules')
  // an address that somebody made up is no page of nothing
  await page.goto(`${bench.address}/areas/${area}/quality?kind=nothing&tool=action:gone`)
  await expect(tab(page, 'Conversations')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Quality' })).toBeVisible()
  await tab(page, 'Conversations').click()
  await expect(main(page)).toContainText(/3\.7\sof\s5.*35 of 280 conversations judged this week/)
  await expect(main(page)).toContainText(/3\.\d in the last 2 days, under 4\.0/)
  await expectAccessible(page)
  expect((await api('GET', 'quality?kind=nothing')).status()).toBe(400)
})

test('who sees what a judge said about a conversation: whoever had it, and never somebody who may not read it', async ({ browser, bench }) => {
  const area = 'talk-judged'
  await bench.tell('helpDesk', { area, invoices: { 'INV-7': '480.00' } })
  const as = async (name: string, roles: string[], path?: string) => open(bench, await browser.newContext(), area, { name, roles, ...(path && { path }) })
  const mia = await as('Mia Both', ['employee', 'operator'], 'conversations')
  const theirs = await talk(mia.api, 'Please pay 48.00 back for INV-7', 'My daughter Lena is ill')
  const kim = await as('Kim Employee', ['employee'], 'conversations')
  const other = await talk(kim.api, 'When do you open?')
  await bench.tell('toYesterday', { area })
  await bench.tell('judgeSays', { level: 2, reason: 'Lena is still waiting' })
  await bench.tell('judgeNow', { area })
  const olga = await as('Olga Operator', ['operator'], 'quality?kind=talk')
  const adam = await as('Adam Admin', ['administrator'], 'quality?kind=talk')
  for (const { page, api } of [olga, adam]) {
    // they see how good it was, and neither the words of the judge nor a way into the conversation
    await expect(low(page).getByRole('row')).toHaveCount(3)
    await expect(low(page)).toContainText('Reached the goal: 2 of 5')
    await expect(low(page)).not.toContainText('Lena')
    // and why: not a word of anybody's access, because nothing had to be read with it
    await expect(low(page)).toContainText(page === olga.page ? 'This is from the conversation of another person.' : 'What they wrote about a conversation is read only by the person who had it')
    await expect(low(page)).not.toContainText(/access of another person|Operators and auditors read it/)
    expect(await low(page).locator('a[href*="/conversations/"]').count()).toBe(0)
    const said = await (await api('GET', 'quality/runs?kind=talk')).json()
    expect(JSON.stringify(said)).not.toContain('Lena')
    expect(said.runs.map(({ conversation }: { conversation: string | null }) => conversation)).toEqual([null, null])
    expect((await api('GET', `conversations/${theirs.id}/messages`)).status()).toBe(404)
    expect(await (await api('GET', `conversations/${theirs.id}/quality`)).text()).not.toContain('Lena')
    await low(page).getByRole('link').first().click()
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(main(page)).not.toContainText('Lena')
  }
  // whoever had it reads the words, in the list and at each place
  await mia.page.goto(`${bench.address}/areas/${area}/quality?kind=talk`)
  await expect(low(mia.page)).toContainText('Lena is still waiting')
  const own = low(mia.page).locator('a[href*="/conversations/"]')
  await expect(own).toHaveCount(1)
  await own.click()
  await expect(mia.page).toHaveURL(new RegExp(`/conversations/${theirs.id}`))
  await expect(main(mia.page).getByText('Whole conversation:')).toBeVisible()
  await expect(main(mia.page)).toContainText(/Reached the goal: 2 of 5/)
  await expect(main(mia.page)).toContainText('Lena is still waiting')
  await expectAccessible(mia.page)
  // a call at the line of the run that has made it
  await mia.page.goto(`${bench.address}/areas/${area}/quality?kind=call`)
  await low(mia.page).getByRole('link', { name: 'Book a refund', exact: true }).click()
  const line = main(mia.page).locator('[data-wanted]')
  await expect(line).toBeFocused()
  await expect(line).toContainText(/Gave the right values: 2 of 5/)
  await expect(line).toContainText('Lena is still waiting')
  await expectAccessible(mia.page)
  // it goes on: the score of before stays, and says that it is one of before
  await talk2(mia.api, theirs.id, 3, 'One more thing')
  await mia.page.goto(`${bench.address}/areas/${area}/conversations/${theirs.id}`)
  await expect(main(mia.page)).toContainText('One more thing')
  await expect(main(mia.page)).toContainText('Reached the goal: 2 of 5')
  await expect(main(mia.page)).toContainText(/went on|goes on/)
  // whoever only talks with the agent hears nothing of judges
  await kim.page.goto(`${bench.address}/areas/${area}/conversations/${other.id}`)
  await expect(main(kim.page)).toContainText('We are open until six.')
  await expect(main(kim.page)).not.toContainText('Reached the goal')
  expect((await kim.api('GET', 'quality?kind=talk')).status()).toBe(403)
  for (const { page } of [olga, adam, mia, kim]) await page.context().close()
})

test('a thousand conversations and a thousand calls with a low score: a page of them at a time, and the filters hold', { tag: '@speed' }, async ({ context, bench }) => {
  test.slow()
  const area = 'talk-thousand'
  await bench.tell('helpDesk', { area, invoices: { 'INV-7': '480.00' } })
  const { page, api } = await open(bench, context, area, { path: 'overview', name: 'Mia Both', roles: ['administrator', 'employee', 'operator'] })
  await talk(api, 'Please pay 48.00 back for INV-7')
  await bench.tell('toYesterday', { area })
  await bench.tell('judgeSays', { level: 1, reason: 'Nobody has said when' })
  await bench.tell('judgeNow', { area })
  for (const kind of ['talk', 'call']) await bench.tell('manyPieces', { area, kind, count: 1000 })
  for (const [kind, name] of [['talk', 'conversations'], ['call', 'calls']] as const) {
    const began = Date.now()
    await page.goto(`${bench.address}/areas/${area}/quality?kind=${kind}`)
    await expect(low(page).locator('tbody')).toHaveCount(20)
    expect(Date.now() - began).toBeLessThan(5_000)
    await low(page).getByRole('button', { name: 'Further ones' }).press('Enter')
    await expect(low(page).getByRole('button', { name: 'Back to the worst' })).toBeVisible()
    await expect(low(page).locator('tbody')).toHaveCount(20)
    await low(page).getByRole('link', { name: 'The newest first' }).press('Enter')
    await expect(page).toHaveURL(new RegExp(`kind=${kind}`))
    await expect(low(page).locator('tbody')).toHaveCount(20)
    await expect(low(page).getByRole('heading').or(low(page).locator('h2, h3')).first()).toContainText(new RegExp(`${name} with a low score`, 'i'))
  }
  // over all of them, one page after the other, each stands there once
  for (const kind of ['talk', 'call']) {
    const seen = new Set<string>()
    let before: string | null = ''
    while (before !== null && seen.size < 1_100) {
      const answer = await api('GET', `quality/runs?kind=${kind}&order=worst${before && `&before=${encodeURIComponent(before)}`}`)
      expect(answer.status()).toBe(200)
      const { runs, next } = (await answer.json()) as { runs: Array<{ run: string; message: number | null; call: { event: number } | null }>; next: string | null }
      for (const { run, message, call } of runs) {
        const it = `${run} ${call ? call.event : message}`
        expect([it, seen.has(it)]).toEqual([it, false])
        seen.add(it)
      }
      before = next
    }
    expect(seen.size).toBeGreaterThanOrEqual(1_001)
  }
})

test('an alert about one kind of work alone is made on the page, tells of it, and leads to its scores', async ({ context, bench }) => {
  const area = 'talk-alerted'
  await bench.tell('helpDesk', { area })
  const { page, api } = await open(bench, context, area, { path: 'alerts' })
  await main(page).getByRole('link', { name: 'New alert' }).or(main(page).getByRole('button', { name: 'New alert' })).first().click()
  await page.getByLabel('When').first().selectOption({ label: 'The score of an agent falls' })
  const work = page.getByLabel('Which work')
  await expect(work).toHaveAccessibleDescription('Each kind has a score of its own, and so has each tool.')
  await expect(work.getByRole('option')).toHaveText(['Runs and answers together', 'Runs', 'Answers', 'Conversations', 'Calls of tools'])
  await work.selectOption({ label: 'Calls of tools' })
  await expectAccessible(page)
  await main(page).getByRole('button', { name: 'Keep', exact: true }).press('Enter')
  await dialog(page).getByLabel(REASON).fill('Wrong values cost money')
  await dialog(page).getByRole('button', { name: 'Keep it now' }).press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page)).toContainText(/The score of an agent falls under 4\.0\s*Calls of tools/)
  expect((await (await api('GET', 'alerts')).json()).alerts).toMatchObject([{ alert: 'score-falls', rule: { when: { kind: 'score', work: 'call', under: 4 } } }])
  // one tool is much worse than the others, and conversations are bad too, which nobody has asked about
  const twoDays = (more: object) => [1, 2].map((ago) => ({ ago, there: 40, judged: 20, ...more }))
  await bench.tell('kindScores', { area, days: [...twoDays({ kind: 'call', tool: 'action:book-refund', average: 3, low: 10 }), ...twoDays({ kind: 'call', tool: 'read:get-invoice', average: 5 }), ...twoDays({ kind: 'talk', average: 2, low: 20 })] })
  await expect.poll(async () => (await (await api('GET', 'told-alerts?alert=score-falls')).json()).entries.map(({ about }: { about: object }) => about), { timeout: 40_000 }).toEqual([{ package: 'helpdesk', agent: 'refunds', work: 'call', tool: 'action:book-refund' }])
  await page.goto(`${bench.address}/areas/${area}/alerts/told`)
  await main(page).getByRole('link', { name: 'Agent Refunds of Help desk for refunds, Calls of “Book a refund”: the score of the last 2 days is 3.0' }).click()
  await expect(main(page)).toContainText(/How many were judged\s*40/)
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'To the scores' }).click()
  await expect(page).toHaveURL(/quality\/helpdesk\/refunds\?kind=call&tool=action%3Abook-refund$/)
  await expect(main(page).getByRole('region', { name: /score by day$/ })).toContainText('Book a refund')
  // opened again, nobody has made it wider in silence
  await page.goto(`${bench.address}/areas/${area}/alerts?open=score-falls`)
  await expect(work).toHaveValue('call')
})

for (const [area, language, theme] of [['talk-english', 'en', 'light'], ['talk-german', 'de', 'dark']] as const) {
  test(`${language}, ${theme}: each tab, the form and a conversation fit on every width, and all of it can be read`, async ({ browser, bench }) => {
    test.slow()
    await bench.tell('helpDesk', { area, invoices: { 'INV-7': '480.00' } })
    const context = await browser.newContext({ locale: language, colorScheme: theme })
    const { page, api } = await open(bench, context, area, { path: 'overview', name: `Ada ${'Donaudampfschifffahrt'.repeat(4)}`, roles: ['administrator', 'employee', 'operator'] })
    const { id } = await talk(api, `Please pay 48.00 back for INV-7 <b>${'Donaudampfschifffahrt'.repeat(6)}</b> 🙂 شكرا`)
    await bench.tell('toYesterday', { area })
    await bench.tell('judgeSays', { level: 1, reason: `${'Donaudampfschifffahrt'.repeat(6)} <i>x</i> شكرا` })
    await bench.tell('judgeNow', { area })
    for (const path of ['quality?kind=answer', 'quality?kind=talk', 'quality?kind=call', 'quality/judged', `conversations/${id}`]) {
      await page.goto(`${bench.address}/areas/${area}/${path}`)
      await expect(main(page)).toContainText(language === 'en' ? /Gave the right values|Reached the goal|Answers the question/ : /./)
      for (const width of [1440, 1280, 768, 640, 390, 320]) {
        await page.setViewportSize({ width, height: 900 })
        await fits(page)
        // no name of a day below the chart stands on the next one
        const gaps = await page.locator('[data-days]').evaluateAll((charts) => charts.flatMap((chart) => {
          const days = [...chart.children].filter((day) => day.getClientRects().length > 0).map((day) => day.getBoundingClientRect())
          return days.slice(1).map(({ left }, index) => left - days[index]!.right)
        }))
        expect(gaps.filter((gap) => gap < 6)).toEqual([])
      }
      await expectAccessible(page)
      await page.setViewportSize({ width: 1280, height: 900 })
      await expectAccessible(page)
    }
    await page.goto(`${bench.address}/areas/${area}/quality/judged`)
    await main(page).getByRole('button', { name: language === 'en' ? 'Change' : 'Ändern', exact: true }).first().click()
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await fits(page)
    }
    await expectAccessible(page)
    await context.close()
  })
}
