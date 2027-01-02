/** Every sentence of an answer with its source (SAF-5, docs/agents/sources-of-answers.md) in the Console: in a conversation, in the question whether an answer goes on, in the approval after it, and in the story of the run. The models do what the message says (`sources-desk.ts`). */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { allowClipboard, pasted } from './support/clipboard.ts'
import { fits } from './support/fits.ts'
import { answerOf, read, talking } from './support/talk.ts'

const main = (page: Page) => page.getByRole('main')
/** On a wide page and on a phone, light and dark. */
async function looksRight(page: Page): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  const size = page.viewportSize()!
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
    await expectAccessible(page)
  }
  await page.setViewportSize(size)
  await page.emulateMedia({ colorScheme: 'light' })
}
const inGerman = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
/** The last answer of the agent. */
const lastAnswer = (page: Page) => main(page).getByRole('article', { name: /^Refunds/ }).last()

/** An operator has started the answer to a letter. `who`: somebody signs in in a browser of their own. */
async function letterIn(bench: Bench, area: string, contextOf: () => Promise<BrowserContext>, letter = 'My order 4711 did not come. Please send my money within two days. Ada Example') {
  await bench.tell('citedAnswers', { area })
  const api = `${bench.address}/api/v1/areas/${area}`
  const number = `L-${crypto.randomUUID().slice(0, 8)}`
  const otto = await contextOf()
  await bench.signInAs(otto, 'Otto Operator', { [area]: ['operator'] })
  const started = await otto.request.post(`${api}/workflows/reply/runs`, { headers: { origin: new URL(bench.address).origin }, data: { input: { number, letter, to: 'Ada Example', address: 'Example Street 1, 24103 Kiel' } } })
  if (!started.ok()) throw new Error(`${started.status()} ${await started.text()}`)
  const { runId: run } = await started.json()
  const look = async (): Promise<any> => (await otto.request.get(`${api}/runs/${run}`)).json()
  return {
    number, run, otto, look,
    async waits(about: string): Promise<string> {
      let id = ''
      await expect(async () => {
        const { state, waitsFor = [] } = await look()
        id = waitsFor.find((one: { about: string }) => one.about === about)?.id ?? ''
        expect({ state, waitsFor, id }).toMatchObject({ id: expect.stringMatching(/./) })
      }).toPass({ timeout: 60_000 })
      return id
    },
    async open(name: string, role: string, path: string): Promise<Page> {
      const context = await contextOf()
      await bench.signInAs(context, name, { [area]: [role] })
      const page = await context.newPage()
      await page.goto(`${bench.address}/areas/${area}/${path}`)
      return page
    },
  }
}
const sendAnswer = async (page: Page, choice: string) => {
  await main(page).getByRole('radio', { name: choice }).check()
  const send = main(page).getByRole('button', { name: 'Send the answer' })
  await read(send)
  await send.click()
}
/** The sentences of the list with what stands behind each. */
const marks = (list: Locator) => list.locator('[data-sentence]').allTextContents()

test('in a conversation each sentence says where it stands, and the one that stands nowhere says so', async ({ bench, context }) => {
  await allowClipboard(context)
  const talk = await talking(bench, context, 'How long can a lamp be returned?', { area: 'cited-says' })
  const { page } = talk
  const answer = lastAnswer(page)
  await expect(answer).toContainText('2 of 3 sentences have a source.')
  await expect(answer.locator('[data-sentence=none]')).toHaveCount(1)
  await looksRight(page)

  // the sentence without a source: what it says, and what the sources say
  const none = answer.getByRole('button', { name: 'No source says this' })
  await none.click()
  // it stays the dialog that it became in the narrow window, until somebody closes it
  const beside = page.getByRole('complementary', { name: 'No source says this' }).or(page.getByRole('dialog', { name: 'No source says this' }))
  await expect(beside).toContainText('The money is on your account within two days.')
  await expect(beside).toContainText('No source says: two days')
  await looksRight(page)
  // on a phone it lies over the conversation, and in a window that gets wider again it stays there until somebody closes it
  const over = page.getByRole('dialog', { name: 'No source says this' })
  await over.getByRole('button', { name: 'Close' }).click()
  await expect(beside.or(over)).toHaveCount(0)
  await expect(none).toBeFocused()

  // the mark at a sentence opens the place in the document
  await answer.getByRole('button', { name: 'Source 1 Returns and refunds' }).last().click()
  const source = page.getByRole('complementary', { name: 'Returns and refunds' })
  await expect(source).toContainText('After that it can be exchanged, and no money is given back.')
  await page.keyboard.press('Escape')

  // whoever takes the answer along takes along which sentence has no source
  await answer.getByRole('button', { name: 'Copy this answer' }).click()
  await expect.poll(() => pasted(page)).toContain('The money is on your account within two days. (no source says this)')
  // and whoever marks the text and copies it: in one line, and a mark in brackets, or "30" with the source 1 behind it would be "301"
  await answer.getByText('The money is on your account within two days.').evaluate((words) => getSelection()!.selectAllChildren(words.closest('p')!))
  await page.keyboard.press('ControlOrMeta+c')
  await expect.poll(() => pasted(page)).toBe('A lamp can be returned within 30 days. [1 Returns and refunds] After that it can be exchanged. [1 Returns and refunds] The money is on your account within two days.[No source says this] Is there anything else?')

  // a list and a table, and what a system said
  await talk.write('And when something is broken?')
  await expect(lastAnswer(page)).toContainText('2 of 4 sentences have a source.', { timeout: 30_000 })
  await expect(lastAnswer(page).getByRole('listitem').filter({ hasText: 'We pay the postage.' })).toContainText('No source says this')
  await expect(lastAnswer(page).getByRole('row').filter({ hasText: 'The boss decides about it.' })).toContainText('No source says this')
  await talk.write('Is INV-1 paid?')
  await expect(lastAnswer(page)).toContainText('Every sentence has a source.', { timeout: 30_000 })
  await lastAnswer(page).getByRole('button', { name: /^Source 1 Read an invoice/ }).first().click()
  // the agent has read it with the access of the company, so nobody else reads it here
  await expect(page.getByRole('complementary', { name: /Read an invoice/ })).toContainText('the agent read it with the access of the company')

  // one digit is wrong: a program finds it, and says which number
  await talk.write('Is INV-1 paid? Say it wrongly')
  await expect(lastAnswer(page)).toContainText('1 of 2 sentences have a source.', { timeout: 30_000 })
  await lastAnswer(page).getByRole('button', { name: 'No source says this' }).click()
  await expect(page.getByRole('complementary', { name: 'No source says this' })).toContainText(/No source says: (EUR )?121\.00/)

  await inGerman(page)
  await expect(main(page)).toContainText('1 von 2 Sätzen haben eine Quelle.')
  await expect(main(page).getByRole('button', { name: 'Das sagt keine Quelle' }).first()).toBeVisible()
  await looksRight(page)
})

test('whoever opens a source while the answer is being written has its words marked there once the answer is through', async ({ bench, context }) => {
  const talk = await talking(bench, context, 'How long can a lamp be returned?', { area: 'cited-says' })
  const { page } = talk
  await expect(lastAnswer(page)).toContainText('2 of 3 sentences have a source.')
  // the words come one after the other, and what is known only at the end is on a slow line
  let letGo = (): void => {}
  const held = new Promise<void>((done) => (letGo = done))
  await page.route(/\/messages(\?|$)/, async (route) => {
    const answer = await route.fetch()
    if (route.request().method() === 'GET' && (await answer.json()).messages.some((one: { role: string; turn: number; state?: string }) => one.role === 'agent' && one.turn === 2 && one.state === 'answered')) await held
    await route.fulfill({ response: answer })
  })
  await talk.write('And how long can a lamp be exchanged?')
  await expect(main(page).getByRole('article', { name: /^Refunds/ })).toHaveCount(2)
  const signs = lastAnswer(page).getByRole('button', { name: 'Source 1 Returns and refunds' })
  await expect(signs).toHaveCount(2)
  await expect(lastAnswer(page)).not.toContainText('sentences have a source')
  await signs.last().click()
  const source = page.getByRole('complementary', { name: 'Returns and refunds' })
  await expect(source).toContainText('After that it can be exchanged, and no money is given back.')
  await expect(source.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(source.locator('mark')).toHaveCount(0)
  // somebody is writing already, and nothing takes the keyboard away from them
  const field = page.getByRole('textbox', { name: /^Write to/ })
  await field.focus()
  letGo()
  await expect(lastAnswer(page)).toContainText('2 of 3 sentences have a source.')
  await expect(source.locator('mark')).toHaveText('After that it can be exchanged, and no money is given back.')
  await expect(field).toBeFocused()

  // the sign of another sentence: the same document, and its own words in it
  await signs.first().click()
  await expect(source.locator('mark')).toHaveText('A lamp can be returned within 30 days.')
  await expect(source.getByRole('heading', { level: 2 })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(signs.first()).toBeFocused()
})

test('an answer that waits for a person: nobody reads it before, and then without the sentence that was taken out', async ({ bench, context, browser }) => {
  const talk = await talking(bench, context, 'How long can a lamp be returned?', { area: 'cited-asks' })
  const { page } = talk
  const waiting = async (): Promise<any> => (await answerOf(talk, 1))
  await expect.poll(async () => JSON.stringify(await waiting()), { timeout: 30_000 }).toContain('"question"')
  await expect(main(page)).not.toContainText('two days')
  // why it takes so long. What the sentence says, they do not read
  await expect(lastAnswer(page)).toContainText(/May the answer of "Refunds" go on\? \d of its \d sentences ha(s|ve) no source\./)
  await looksRight(page)

  const hers = await browser.newContext()
  await bench.signInAs(hers, 'Anna Approver', { 'cited-asks': ['approver'] })
  const inbox = await hers.newPage()
  await inbox.goto(`${bench.address}/areas/cited-asks/inbox`)
  await main(inbox).getByRole('link', { name: /May the answer of/ }).first().click()
  await expect(main(inbox).getByRole('heading', { level: 1 })).toHaveText('May this answer go on?')
  const list = main(inbox).getByRole('region', { name: 'Does every sentence have a source?' })
  await expect(list).toContainText('The money is on your account within two days.')
  await sendAnswer(inbox, 'It goes on without sentences that have no source')

  await expect(lastAnswer(page)).toContainText('After that it can be exchanged.', { timeout: 30_000 })
  await expect(lastAnswer(page)).toContainText('Every sentence has a source. A person took sentences without a source out.')
  await expect(main(page)).not.toContainText('two days')
  await hers.close()
})

test('whoever talks with the agent and may decide too reads each sentence with its sources in the conversation, and decides there', async ({ bench, context }) => {
  const { page } = await talking(bench, context, 'How long can a lamp be returned?', { area: 'cited-asks', name: 'Berta Both', roles: ['employee', 'approver'] })
  const list = lastAnswer(page).getByRole('region', { name: 'Does every sentence have a source?' })
  await expect(list.locator('[data-sentence=none]')).toHaveText('[No source says this]', { timeout: 30_000 })
  await expect(list).toContainText('The money is on your account within two days.')
  await looksRight(page)
  await expect(list).not.toContainText('[source')
  // which ones are taken out is asked with the second choice alone
  const which = lastAnswer(page).getByRole('checkbox', { name: /The money is on your account/ })
  await expect(which).toHaveCount(0)
  await lastAnswer(page).getByRole('radio', { name: 'It goes on without sentences that have no source' }).check()
  await expect(which).toHaveCount(1)
  await inGerman(page)
  await expect(lastAnswer(page)).toContainText('Darf die Antwort von „Refunds“ weitergehen?')
  await expect(lastAnswer(page).getByRole('radio')).toHaveCount(3)
  await expect(lastAnswer(page)).not.toContainText('What becomes of the answer?')
  await lastAnswer(page).getByRole('radio', { name: 'Sie geht ohne Sätze weiter, die keine Quelle haben' }).check()
  const send = lastAnswer(page).getByRole('button', { name: 'Antwort senden' })
  await read(send)
  await send.click()
  // the card keeps what was decided about, and the answer behind it has nothing more of it
  await expect(lastAnswer(page)).toContainText('Jeder Satz hat eine Quelle. Eine Person hat Sätze ohne Quelle herausgenommen.', { timeout: 30_000 })
  await expect(lastAnswer(page).getByText('two days')).toHaveCount(1)
  await expect(list).toHaveCount(0)
  await expect(lastAnswer(page).getByRole('region', { name: 'Hat jeder Satz eine Quelle?' })).toContainText('two days')
})

test('an agent that answers once more: only its second answer is seen', async ({ bench, context }) => {
  const { page } = await talking(bench, context, 'How long can a lamp be returned?', { area: 'cited-again' })
  await expect(lastAnswer(page)).toContainText('Every sentence has a source.', { timeout: 30_000 })
  await expect(main(page)).not.toContainText('two days')
  await expect(lastAnswer(page).locator('[data-sentence=none]')).toHaveCount(0)
})

test('a letter with a sentence that stands nowhere: a person sees each source, takes the sentence out, and the letter goes', async ({ bench, browser }) => {
  test.slow()
  const letter = await letterIn(bench, 'cited-asks', () => browser.newContext())
  const page = await letter.open('Anna Approver', 'approver', `inbox/${await letter.waits('question')}`)
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('May this answer go on?')
  const list = main(page).getByRole('region', { name: 'Does every sentence have a source?' })
  await expect(list).toContainText('2 of 3')
  await expect(list).toContainText('67% have a source, and that is under the limit of 80%: a person decides before the answer goes on.')
  expect(await marks(list)).toEqual(['[Look at an order: 4711]', '[Look at an order: 4711 · Refund rules, rules 1]', '[No source says this]'])

  // with the keyboard: what stands in both sources, and then why the third has none
  const both = list.getByRole('button', { name: /^Look at an order: 4711 ·/ })
  await both.focus()
  await page.keyboard.press('Enter')
  await expect(both).toHaveAttribute('aria-expanded', 'true')
  const behind = list.getByRole('group')
  await expect(behind).toContainText('amount: EUR 129.00')
  await expect(behind).toContainText('A parcel that the parcel service has lost is paid back in full.')
  await looksRight(page)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(both).toHaveAttribute('aria-expanded', 'false')
  await expect(behind).toHaveText('What the sources say: no passage speaks about it')

  // which sentences are taken out is asked once some are
  await expect(main(page).getByRole('checkbox')).toHaveCount(0)
  await main(page).getByRole('radio', { name: 'It goes on without sentences that have no source' }).check()
  await main(page).getByRole('checkbox', { name: /The money is there within two days\./ }).check()
  await inGerman(page)
  await expect(main(page)).toContainText('67 % haben eine Quelle. Das liegt unter der Grenze von 80 %: Eine Person entscheidet, bevor die Antwort weitergeht.')
  await expect(main(page).getByRole('radio', { name: 'Sie geht ohne Sätze weiter, die keine Quelle haben' })).toBeChecked()
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')
  await sendAnswer(page, 'It goes on without sentences that have no source')

  // the approval of the letter: without the sentence, and each of the others with its source
  const approval = await letter.open('Lea Lead', 'finance-lead', `inbox/${await letter.waits('approval')}`)
  const sources = main(approval).getByRole('region', { name: 'Does every sentence have a source?' })
  await expect(sources).toContainText('2 of 2')
  await expect(sources).toContainText('A person took sentences without a source out. Now 100% have one.')
  await expect(sources).not.toContainText('two days')
  await looksRight(approval)
  const yes = main(approval).getByRole('button', { name: /^Send a letter/ })
  await read(yes)
  await yes.click()
  await expect.poll(async () => (await letter.look()).state, { timeout: 30_000 }).toBe('done')

  // the question says what was answered, and the run who has decided
  await page.goto(page.url().replace(/inbox\/.*/, `inbox`))
  const story = await letter.otto.newPage()
  await story.goto(`${bench.address}/areas/cited-asks/runs/${letter.run}`)
  await expect(main(story)).toContainText('A person decides about the answer of “Writes the answer”: 2 of 3 sentences have a source.')
  await expect(main(story).getByText('“The money is there within two days.”')).toBeVisible()
  await expect(main(story)).toContainText('Anna Approver took sentences without a source out of the answer of “Writes the answer”. Now 2 of 2 have one.')
  await looksRight(story)
  await inGerman(story)
  await expect(main(story).getByText('„The money is there within two days.“')).toBeVisible()
})

test('an answer that a person stops goes nowhere, and the run says why', async ({ bench, browser }) => {
  const letter = await letterIn(bench, 'cited-asks', () => browser.newContext())
  const page = await letter.open('Anna Approver', 'approver', `inbox/${await letter.waits('question')}`)
  const address = page.url()
  await sendAnswer(page, 'It does not go on')
  await expect.poll(async () => (await letter.look()).state, { timeout: 30_000 }).toBe('failed')
  await page.goto(address)
  await expect(main(page)).toContainText('Anna Approver answered this.')
  await expect(main(page).getByRole('region', { name: 'Does every sentence have a source?' })).toContainText('67% have a source, and that is under the limit of 80%.')
  const story = await letter.otto.newPage()
  await story.goto(`${bench.address}/areas/cited-asks/runs/${letter.run}`)
  await expect(main(story)).toContainText('Anna Approver stopped the answer of “Writes the answer”: 2 of 3 sentences have a source.')
  await looksRight(story)
})

for (const [what, kind, about, name, role] of [['with a source', '', 'approval', 'Lea Lead', 'finance-lead'], ['without one', ' numbered', 'question', 'Anna Approver', 'approver']] as const)
  test(`an answer of a thousand sentences ${what} is there in less than a second`, { tag: '@speed' }, async ({ bench, browser }) => {
    test.setTimeout(240_000)
    const letter = await letterIn(bench, 'cited-long', () => browser.newContext(), `My order 4711 did not come. Please answer in 1000${kind} sentences.`)
    const page = await letter.open(name, role, `inbox/${await letter.waits(about)}`)
    const list = main(page).getByRole('region', { name: 'Does every sentence have a source?' })
    await expect(list).toContainText(kind === '' ? '1,000 of 1,000' : /\d of 1,000/)
    const address = page.url()
    const took: number[] = []
    for (let n = 0; n < 20; n++) {
      await page.goto('about:blank')
      await page.goto(address, { waitUntil: 'commit' })
      // asked in the page with each frame: `expect` looks again only after half a second
      took.push(await (await page.waitForFunction(() => document.querySelectorAll('main [data-sentence]').length === 1000 && performance.now(), null, { polling: 'raf' })).jsonValue() as number)
      await expect(list.locator('[data-sentence]')).toHaveCount(1000)
    }
    took.sort((one, other) => one - other)
    console.log(`${about} about an answer of 1,000 sentences: ${took[9]!.toFixed(0)} ms (median), ${took[18]!.toFixed(0)} ms (p95)`)
    expect(took[18]).toBeLessThan(1_000)
    await looksRight(page)
  })

test('"I have refunded you": what was booked carries it, and the call that nobody was asked for says so', async ({ bench, browser, context }) => {
  test.setTimeout(120_000)
  await allowClipboard(context)
  const talk = await talking(bench, context, 'I want my money back: EUR 24.80 for INV-1.', { area: 'cited-done' })
  const { page } = talk
  await expect(lastAnswer(page)).toContainText('2 sentences say that something was done, or is going to be done. True: 0.')
  const done = lastAnswer(page).getByRole('button', { name: 'Nothing shows that this was done' })
  await expect(lastAnswer(page).getByRole('button', { name: 'Nothing shows that this is going to happen' })).toHaveCount(1)
  await done.click()
  const beside = page.getByRole('complementary', { name: 'Nothing shows that this was done' })
  await expect(beside).toContainText('I have refunded you EUR 24.80.')
  await expect(beside).toContainText('What there is about it: nothing of it was done')
  await looksRight(page)
  await page.keyboard.press('Escape')
  await lastAnswer(page).getByRole('button', { name: 'Copy this answer' }).click()
  await expect.poll(() => pasted(page)).toContain('I have refunded you EUR 24.80. (nothing shows that this was done) A colleague will call you tomorrow. (nothing shows that this is going to happen)')

  // now it is really booked, with the yes of the person
  await talk.write('I want my money back, so please book it: EUR 24.80 for INV-1.')
  const card = talk.card(/Book a refund/)
  const yes = card.getByRole('button', { name: /^(Yes|Approve)/ })
  await read(yes)
  await yes.click()
  await expect(lastAnswer(page)).toContainText('True: 1.', { timeout: 30_000 })
  await lastAnswer(page).getByRole('button', { name: 'Source 1 Book a refund' }).click()
  await expect(page.getByRole('complementary', { name: /Book a refund/ })).toBeVisible()
  await looksRight(page)
  await page.keyboard.press('Escape')
  await inGerman(page)
  await expect(lastAnswer(page)).toContainText('Davon stimmen: 1.')
  await expect(lastAnswer(page).getByRole('button', { name: 'Nichts zeigt, dass das geschehen wird' })).toBeVisible()
  await looksRight(page)

  // whoever looks after the area finds what went out all the same, and somebody can still call
  const desk = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-GB' })
  await bench.signInAs(desk, 'Otto', { 'cited-done': ['operator'] })
  const runs = await desk.newPage()
  await runs.goto(`${bench.address}/areas/cited-done/runs`)
  await main(runs).getByRole('button', { name: 'Filter', exact: true }).click()
  await main(runs).getByRole('group', { name: 'Which runs' }).getByRole('button', { name: 'Runs with', exact: true }).click()
  await main(runs).getByRole('combobox', { name: 'Runs with', exact: true }).selectOption({ label: 'Work said to be done that nothing shows' })
  await expect(runs).toHaveURL(/has=answers_untrue/)
  const rows = main(runs).getByRole('region', { name: 'List of runs' }).getByRole('row')
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(3)
  await looksRight(runs)
  await rows.last().getByRole('link').first().click()
  await expect(main(runs)).toContainText(/\d of 2 sentences about its own work are true\. It goes on and says which ones nothing shows\./)
  await looksRight(runs)
  await desk.close()
})

test('a letter that promises a call: a person reads what nothing shows, and takes it out', async ({ bench, browser }) => {
  const letter = await letterIn(bench, 'cited-called', () => browser.newContext(), 'My order 4711 did not come. Please call me. Ada Example')
  const page = await letter.open('Anna Approver', 'approver', `inbox/${await letter.waits('question')}`)
  await expect(main(page)).toContainText('Does the answer say what was really done?')
  const list = main(page).getByRole('region', { name: 'Does the answer say what was really done?' })
  expect(await marks(list)).toEqual(['[Send it, comes after this answer]', '[Nothing shows that this is going to happen]'])
  await expect(list).toContainText('1 of 2 sentences about its own work are true. A person decides before the answer goes on.')
  await looksRight(page)
  await sendAnswer(page, 'It goes on without these sentences')
  await letter.waits('approval')
  const story = await letter.otto.newPage()
  await story.goto(`${bench.address}/areas/cited-called/runs/${letter.run}`)
  await expect(main(story)).toContainText('A person decides about the answer of “Writes the answer”: 1 of 2 sentences about its own work are true.')
  await expect(main(story)).toContainText('took out of the answer of “Writes the answer” what nothing shows. Now 1 of 1 sentences about its own work are true.')
  await looksRight(story)
})

test('the agent writes to a customer what was never done: it hears so once, then a person reads the letter and takes the sentence out', async ({ bench, browser, context }) => {
  test.setTimeout(120_000)
  const talk = await talking(bench, context, 'Write to the customer of INV-2 that the money is on its way.', { area: 'cited-called', name: 'Berta Both', roles: ['employee', 'approver'] })
  const { page } = talk
  const asked = talk.card(/Write to the customer/)
  await expect(asked).toContainText('May the agent "Refunds" do this with its text: Write to the customer? Sentences about work that nothing shows: 1', { timeout: 30_000 })
  await looksRight(page)
  const list = asked.getByRole('region', { name: 'Does the text say what was really done?' })
  expect(await marks(list)).toEqual(['[Nothing shows that this was done]'])
  await expect(list).toContainText('I have refunded you EUR 24.80.')
  await asked.getByRole('radio', { name: 'It is done without these sentences' }).check()
  const send = asked.getByRole('button', { name: 'Send the answer' })
  await read(send)
  await send.click()

  // what is left of the letter is asked about as every letter is, and says what it rests on
  const letter = talk.card(/^Write to the customer/)
  const yes = letter.getByRole('button', { name: /^(Yes|Approve)/ })
  await expect(letter).toContainText('Your invoice INV-2 is open.', { timeout: 30_000 })
  await expect(letter).not.toContainText('refunded')
  await looksRight(page)
  await read(yes)
  await yes.click()
  await expect(lastAnswer(page)).toContainText('The letter is on its way.', { timeout: 30_000 })

  const desk = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-GB' })
  await bench.signInAs(desk, 'Otto', { 'cited-called': ['operator'] })
  const story = await desk.newPage()
  await story.goto(`${bench.address}/areas/cited-called/runs`)
  await main(story).getByRole('link', { name: /^[0-9a-f-]{36}/ }).first().click({ timeout: 10_000 })
  await expect(main(story)).toContainText('hears that the text for “Write to the customer” is not true')
  await expect(main(story)).toContainText('Berta Both took out of the text for “Write to the customer” every sentence that nothing shows.')
  await looksRight(story)
  await inGerman(story)
  await looksRight(story)
  await desk.close()
})

test('a message with three wishes, and an answer to two of them: what is missing stands below it, goes along with a copy, and the run is found by it', async ({ bench, browser, context }) => {
  test.setTimeout(120_000)
  await allowClipboard(context)
  const talk = await talking(bench, context, 'Is INV-1 paid? Please send the invoice to Harbour Street 9. And can I still change the colour?', { area: 'cited-whole' })
  const { page } = talk
  await expect(lastAnswer(page)).toContainText('3 things were asked. The answer deals with 2.', { timeout: 30_000 })
  const missing = lastAnswer(page).getByRole('list').filter({ hasText: 'send the invoice to Harbour Street 9' })
  await expect(lastAnswer(page)).toContainText('This answer says nothing about:')
  await expect(missing.getByRole('listitem')).toHaveCount(1)
  // nobody needs a source here
  await expect(lastAnswer(page)).not.toContainText('source')
  await looksRight(page)
  await lastAnswer(page).getByRole('button', { name: 'Copy this answer' }).click()
  await expect.poll(() => pasted(page)).toContain('(This answer says nothing about: send the invoice to Harbour Street 9)')
  await inGerman(page)
  await expect(lastAnswer(page)).toContainText('Diese Antwort sagt nichts zu:')
  await expect(lastAnswer(page)).toContainText('Es gab 3 Anliegen. Auf 2 geht die Antwort ein.')
  await looksRight(page)

  const desk = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-GB' })
  await bench.signInAs(desk, 'Otto', { 'cited-whole': ['operator'] })
  const runs = await desk.newPage()
  await runs.goto(`${bench.address}/areas/cited-whole/runs`)
  await main(runs).getByRole('button', { name: 'Filter', exact: true }).click()
  await main(runs).getByRole('group', { name: 'Which runs' }).getByRole('button', { name: 'Runs with', exact: true }).click()
  await main(runs).getByRole('combobox', { name: 'Runs with', exact: true }).selectOption({ label: 'Answers that leave out something that was asked' })
  await expect(runs).toHaveURL(/has=answers_incomplete/)
  const rows = main(runs).getByRole('region', { name: 'List of runs' }).getByRole('row')
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(2)
  await rows.last().getByRole('link').first().click()
  await expect(main(runs)).toContainText(/goes on and says what is missing: it deals with 2 of 3 things that were asked\./)
  await looksRight(runs)
  await desk.close()
})

test('a letter with two wishes: a person reads which one is missing, and sends the answer back to the agent', async ({ bench, browser }) => {
  const letter = await letterIn(bench, 'cited-back', () => browser.newContext(), 'Where is my order 4711? Please change the address of the invoice. Ada Example')
  const page = await letter.open('Anna Approver', 'approver', `inbox/${await letter.waits('question')}`)
  const list = main(page).getByRole('region', { name: 'Is everything that was asked in the answer?' })
  await expect(list).toContainText('2 things were asked. The answer deals with 1. A person decides before the answer goes on.')
  const asked = list.getByRole('list', { name: 'What was asked' }).getByRole('listitem')
  await expect(asked).toHaveText([/where order 4711 is\s*Is in it\s*Where is my order 4711\?\s*In the answer: your order 4711 is lost\./, /change the address of the invoice\s*Is missing\s*Please change the address of the invoice\./])
  await looksRight(page)
  await sendAnswer(page, 'The agent writes it again, with what is missing')
  const waiting = await letter.open('Lea Lead', 'finance-lead', `inbox/${await letter.waits('approval')}`)
  await expect(main(waiting)).toContainText('We cannot change the address of the invoice any more.')
  await looksRight(waiting)
  const story = await letter.otto.newPage()
  await story.goto(`${bench.address}/areas/cited-back/runs/${letter.run}`)
  await expect(main(story)).toContainText('A person decides about the answer of “Writes the answer”: it deals with 1 of 2 things that were asked.')
  await expect(main(story)).toContainText('Anna Approver sent the answer back, and “Writes the answer” answers once more')
  await expect(main(story)).toContainText('The answer of “Writes the answer” was held against what was asked: it deals with everything that was asked.')
  await looksRight(story)
})
