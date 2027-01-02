/** Approvals, questions and tools in the middle of a conversation (#1985), with the real Runtime and a help desk whose model does what the message says. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { expectAccessible } from './support/axe.ts'
import { expectNeverBehindTheBar } from './support/bars.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { cutStreams, withStreamsToCut } from './support/streams.ts'
import { answerOf, invoice, read, talking, type TalkPage } from './support/talk.ts'

/** What an answer in one place takes at most until the other place says it. */
const SOON = { timeout: 2000 }
const main = (page: Page): Locator => page.getByRole('main')
const booked = async (bench: Bench, ...invoices: string[]): Promise<Array<{ invoiceId: string; amount: string }>> => (await bench.tell('booked', { invoices })).refunds
/** What stands on the page, in its order. */
const inOrder = async (page: Page, ...words: string[]) => {
  const text = (await main(page).innerText()).replaceAll('\u00a0', ' ')
  const places = words.map((one) => text.indexOf(one))
  expect(places).not.toContain(-1)
  expect(places).toEqual([...places].sort((a, b) => a - b))
}
const yes = (card: Locator): Locator => card.getByRole('button', { name: 'Yes, do it' })

/** A card for a small refund, which the person who talks may let happen. */
async function small(bench: Bench, context: BrowserContext, amount: string, more: Parameters<typeof talking>[3] = {}): Promise<TalkPage & { number: string; title: string }> {
  const number = invoice()
  const talk = await talking(bench, context, `Please pay ${amount} back for ${number}.`, { ...more, invoices: { [number]: amount } })
  return { ...talk, number, title: `Book a refund: EUR ${amount}` }
}

test('a yes on the card books exactly what stands on it, once, also when it is pressed twice and in two windows', async ({ bench, context }) => {
  await listen(context)
  const { page, card, number, title, ...talk } = await small(bench, context, '48.05')
  await expect(card(title)).toContainText('Waits for your yes')
  await expect(card(title).getByRole('term').filter({ hasText: 'Undo' })).toBeVisible()
  await expect(card(title)).toContainText('This cannot be undone.')
  await expect(card(title)).toContainText(number)
  await expect(yes(card(title))).toHaveAccessibleDescription('Exactly these values are used, once.')
  await inOrder(page, `Please pay 48.05 back for ${number}.`, 'I look at the invoice first.', title)
  await page.emulateMedia({ colorScheme: 'light' })
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)

  const other = await context.newPage()
  await other.goto(page.url())
  const there = main(other).getByRole('region', { name: title })
  await Promise.all([read(yes(card(title))), read(yes(there))])
  await Promise.all([yes(card(title)).dblclick(), yes(there).dblclick()])
  for (const one of [page, other]) {
    await expect(main(one).getByRole('region', { name: title })).toContainText('Done')
    await expect(main(one).getByRole('region', { name: title })).toContainText('Mia said yes.')
    await expect(main(one).getByText(`EUR 48.05 for ${number} is on its way.`)).toBeVisible()
    await expect(main(one).getByRole('button', { name: 'Yes, do it' })).toHaveCount(0)
  }
  expect(await booked(bench, number)).toEqual([{ invoiceId: number, amount: '48.05' }])
  // and a yes from a window that knew nothing of all this
  const approval = (await answerOf({ ...talk }, 1)).parts.find(({ kind }: { kind: string }) => kind === 'approval')
  const late = await context.request.post(`${bench.address}/api/v1/areas/talk-one/approvals/${approval.id}/decide`, { headers: { origin: new URL(bench.address).origin }, data: { answer: 'yes' } })
  expect((await late.json()).outcome).toBe('late')
  expect(await booked(bench, number)).toHaveLength(1)
  // whoever does not see the page heard the answer once
  await expect.poll(async () => (await heardOn(page)).filter(({ text }) => text.includes(`EUR 48.05 for ${number} is on its way.`)).length).toBe(1)
})

test('the file that came with the message stands behind the card, for whoever wants to know more before the yes', async ({ bench, context }) => {
  const number = invoice()
  const { page, card } = await talking(bench, context, 'Hello', { invoices: { [number]: '48.06' } })
  await page.locator('input[type=file]').setInputFiles({ name: 'letter.txt', mimeType: 'text/plain', buffer: Buffer.from('The lamp came broken.') })
  await expect(page.getByRole('list', { name: 'Files for this message' }).or(page.getByRole('group', { name: 'Files for this message' })).first()).toContainText('letter.txt')
  await page.getByRole('textbox', { name: /^Write to/ }).fill(`Please pay 48.06 back for ${number}.`)
  // the file has to be there first
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const one = card('Book a refund: EUR 48.06')
  await expect(one).toContainText('Waits for your yes')
  await one.getByText('More about it').click()
  await expect(one.getByRole('listitem').filter({ hasText: 'letter.txt' })).toBeVisible()
  await expect(yes(one)).toBeEnabled()
  await expectAccessible(page)
})

test('a no with a reason: nothing is booked, and the card says who said no', async ({ bench, context }) => {
  const { page, card, number, title } = await small(bench, context, '12.00')
  await read(yes(card(title)))
  await card(title).getByRole('button', { name: 'No', exact: true }).click()
  await card(title).getByRole('button', { name: 'Say no' }).click()
  await expect(card(title).getByLabel('Why not?')).toBeFocused()
  await card(title).getByLabel('Why not?').fill('It was paid before.')
  await expectAccessible(page)
  await card(title).getByRole('button', { name: 'Say no' }).click()
  await expect(card(title)).toContainText('Refused')
  await expect(card(title)).toContainText('It was paid before.')
  await expect(main(page).getByText(`Nothing was booked for ${number}.`)).toBeVisible()
  expect(await booked(bench, number)).toEqual([])
})

test('somebody else has to decide: the conversation says who, the person goes on talking, and what comes of it stands behind that', async ({ bench, context, browser }) => {
  const number = invoice()
  const area = 'talk-three'
  const { page, card, write } = await talking(bench, context, `Please pay 500.01 back for ${number}.`, { area, invoices: { [number]: '500.01' } })
  const own = card('Book a large refund')
  await expect(own).toContainText('Waits for “finance lead”')
  await expect(own.getByRole('button')).toHaveCount(0)
  await expect(own).not.toContainText('500.01')
  await expectAccessible(page)

  const theirs = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(theirs, 'Lena', { [area]: ['finance-lead'] })
  const inbox = await theirs.newPage()
  await inbox.goto(`${bench.address}/areas/${area}/inbox`)
  await main(inbox).getByRole('link', { name: /^Book a large refund: EUR\s500\.01/ }).click()

  await write('How long are you open?')
  await expect(main(page).getByText('We are open until six.')).toBeVisible()
  await expect(own).toContainText('Waits for “finance lead”')
  const button = main(inbox).getByRole('button', { name: /^Book a large refund: EUR\s500\.01/ })
  await read(button)
  await button.click()
  await expect(own).toContainText('Lena said yes.', SOON)
  await expect(main(page).getByText(`EUR 500.01 for ${number} is on its way.`)).toBeVisible()
  await inOrder(page, number, 'Book a large refund', 'How long are you open?', 'We are open until six.', `To your message “Please pay 500.01 back for ${number}.”`, `EUR 500.01 for ${number} is on its way.`)
  expect(await booked(bench, number)).toEqual([{ invoiceId: number, amount: '500.01' }])
  await theirs.close()
})

test('what is answered in the conversation is over in the inbox within two seconds, in the list and on its page', async ({ bench, context }) => {
  const { page, card, title } = await small(bench, context, '7.77', { area: 'talk-four' })
  await read(yes(card(title)))
  const [list, one] = [await context.newPage(), await context.newPage()]
  await list.goto(`${bench.address}/areas/talk-four/inbox`)
  const line = main(list).getByRole('listitem').filter({ hasText: /EUR\s7\.77/ })
  await expect(line).toBeVisible()
  await one.goto((await line.getByRole('link').evaluate((link: HTMLAnchorElement) => link.href)))
  const button = main(one).getByRole('button', { name: /^Book a refund: EUR\s7\.77/ })
  await expect(button).toBeVisible()
  // the pages of a browser that nobody looks at ask for nothing
  await page.bringToFront()
  await yes(card(title)).click()
  await expect(card(title)).toContainText('Mia said yes.')
  await Promise.all([expect(button).toHaveCount(0, SOON), expect(line).toContainText('Not open any more', SOON)])
})

test('two questions with their form at once: the second is answered first, one here and one in the inbox', async ({ bench, context }) => {
  const [first, second] = [invoice(), invoice()]
  const area = 'talk-five'
  const { page, card } = await talking(bench, context, `Look at the parcel of ${first} and the parcel of ${second}, please.`, { area })
  const cards = card('Is the parcel damaged?')
  await expect(cards).toHaveCount(2)
  // the form of a question comes a moment after its title, with what tells the two apart
  await expect(cards.getByRole('button', { name: 'Send the answer' })).toHaveCount(2)
  await expectAccessible(page)
  // both are asked at the same moment, and either can come first
  const [one, other] = [cards.filter({ hasText: first }), cards.filter({ hasText: second })]
  const send = other.getByRole('button', { name: 'Send the answer' })
  await read(send)
  await other.getByRole('radio', { name: 'broken' }).check()
  // a mistake keeps what was written
  await other.getByLabel(/^What is lost/).fill('900')
  await other.getByLabel(/^In your words/).fill('One corner is gone.')
  await send.click()
  await expect(other.getByLabel(/^What is lost/)).toHaveAttribute('aria-invalid', 'true')
  await expect(other.getByLabel(/^In your words/)).toHaveValue('One corner is gone.')
  await other.getByLabel(/^What is lost/).fill('90.50')
  await send.click()
  await expect(other).toContainText('Answered')
  await expect(other).toContainText('One corner is gone.')
  await expect(one).toContainText('Waits for your answer')

  const inbox = await context.newPage()
  await inbox.goto(`${bench.address}/areas/${area}/inbox`)
  await main(inbox).getByRole('link', { name: /Is the parcel damaged\?/ }).click()
  await main(inbox).getByRole('radio', { name: 'whole' }).check()
  await read(main(inbox).getByRole('button', { name: 'Send the answer' }))
  await main(inbox).getByRole('button', { name: 'Send the answer' }).click()
  await expect(one).toContainText('Answered', SOON)
  await expect(main(page).getByText('I have written down what you said: whole, broken.')).toBeVisible()
})

test('the field for the message lies over nothing that the keyboard comes to, wherever the page stands just now, and nothing moves while somebody writes in it', async ({ bench, context }) => {
  const { page, card } = await talking(bench, context, `Look at the parcel of ${invoice()} and the parcel of ${invoice()}, please.`, { area: 'talk-five' })
  const field = page.getByRole('textbox', { name: /^Write to/ })
  await expect(card('Is the parcel damaged?')).toHaveCount(2)
  const words = card('Is the parcel damaged?').first().getByLabel(/^In your words/)
  await expectNeverBehindTheBar(page, words)
  await words.evaluate((one) => window.scrollBy(0, one.getBoundingClientRect().top - 300))
  const stands = await page.evaluate(() => window.scrollY)
  await field.evaluate((one: HTMLElement) => one.focus())
  await field.pressSequentially('One more thing')
  await field.press('Shift+Enter')
  await field.pressSequentially('and another')
  expect(await page.evaluate(() => window.scrollY)).toBe(stands)
})

test('when the invoice has changed since the card came, a yes is not sent before the person has seen it, and nothing old is booked', async ({ bench, context, browserName }) => {
  const { page, card, number, title } = await small(bench, context, '33.00', { area: 'talk-six' })
  await read(yes(card(title)))
  await expect(card(title)).toContainText('33.00')
  await bench.tell('helpDesk', { area: 'talk-six', invoices: { [number]: '30.00' } })
  // the Runtime asks a business system once in ten seconds, for however many people look at the same thing
  await page.waitForTimeout(10_000)
  await yes(card(title)).click()
  await expect(card(title)).toContainText('Something has changed since you opened this')
  await expect(card(title)).toContainText('30.00')
  expect((await booked(bench, number)).length).toBe(0)
  await expectAccessible(page)
  // the conversation that is open says in the list that it waits, with a dot that is there with a contrast theme of the system too
  await expect(page.getByRole('link', { name: /Waits for an answer/ })).toBeVisible()
  if (browserName !== 'webkit') {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      expect(await lostInHighContrast(page, { stops: 0 })).toEqual([])
    }
  }
})

test('when others have used up the limit before the yes, nothing is booked, and the card says why', async ({ bench, context, browser }) => {
  const area = 'talk-seven'
  const { page, card, number, title } = await small(bench, context, '400.10', { area })
  await read(yes(card(title)))
  await Promise.all([1, 2, 3, 4].map(async () => {
    const [theirs, other] = [await browser.newContext({ locale: 'en-GB' }), invoice()]
    const talk = await talking(bench, theirs, `Please pay 480.00 back for ${other}.`, { area, name: 'Tom', invoices: { [other]: '480.00' } })
    await read(yes(talk.card()))
    await yes(talk.card()).click()
    await expect(main(talk.page).getByText(`EUR 480.00 for ${other} is on its way.`)).toBeVisible()
    await theirs.close()
  }))
  await yes(card(title)).click()
  await expect(card(title)).toContainText('Did not happen')
  await expect(card(title)).toContainText(/The limit does not leave this\. 80(\.00)? EUR of 2000\.00 is left for this day\./)
  expect(await booked(bench, number)).toEqual([])
  await expectAccessible(page)
})

test('the lines of the tools: how much it was, how long it took and what was asked, for whoever opens them', async ({ bench, context }) => {
  const { page, number } = await small(bench, context, '5.00', { area: 'talk-two' })
  const line = main(page).getByText('looked up 1 thing')
  await expect(line).toBeVisible()
  await expect(main(page).getByText('What was asked', { exact: true })).toHaveCount(0)
  await line.click()
  await expect(main(page).getByRole('listitem').filter({ hasText: /^Book a refund · waits for an answer/ })).toBeVisible()
  await main(page).locator('summary', { hasText: 'Read an invoice' }).click()
  await expect(main(page).getByText('What was asked', { exact: true })).toBeVisible()
  await expect(main(page).getByRole('definition').filter({ hasText: number }).first()).toBeVisible()
  // the agent has read it with the access of the company
  await expect(main(page).getByText(/^You do not see this here/)).toBeVisible()
  await expectAccessible(page)
})

test('an answer that is written stops at once, what came until then stays, and the conversation goes on', async ({ bench, context }) => {
  const { page, write, ...talk } = await talking(bench, context, 'Write slowly, please.')
  await expect(main(page).getByText('Every parcel is looked at')).toBeVisible()
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(main(page).getByText('This answer was stopped.')).toBeVisible(SOON)
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
  expect((await answerOf(talk, 1)).parts[0].text).not.toContain('on its way')
  await write('When do you close?')
  await expect(main(page).getByText('We are open until six.')).toBeVisible()
})

test('an answer that failed and is tried again while this window has no network is read out when the network is back, once', async ({ bench, context }) => {
  const ENDS = 'Refunds: We are open until six.'
  await listen(context)
  await withStreamsToCut(context)
  // what was there before the page is not read out, so the answer that fails comes to a page that stands
  const talk = await talking(bench, context, 'When do you close?')
  await expect(main(talk.page).getByText('We are open until six.')).toBeVisible()
  await talk.write(`Break once: ${crypto.randomUUID()}`)
  const again = (page: Page): Locator => main(page).getByRole('button', { name: 'Try again' })
  const answers = async (): Promise<string[]> => (await heardOn(talk.page)).filter(({ by, text }) => by === 'voice' && text.startsWith('Refunds:')).map(({ text }) => text)
  await expect(again(talk.page)).toBeVisible()
  // the page shows it first, and says it a moment later
  await expect.poll(async () => (await answers()).some((text) => text !== ENDS)).toBe(true)
  const heard = await answers()
  await talk.page.route('**/api/**', (route) => route.abort())
  await cutStreams(talk.page)
  const other = await context.newPage()
  await other.goto(talk.page.url())
  await again(other).click()
  await expect(main(other).getByText('We are open until six.')).toHaveCount(2)
  await expect(again(talk.page)).toBeVisible()
  await talk.page.unroute('**/api/**')
  await expect(main(talk.page).getByText('We are open until six.')).toHaveCount(2, { timeout: 20_000 })
  await expect.poll(answers).toEqual([...heard, ENDS])
  // nothing of it a second time when the page looks again
  await talk.write('When do you close?')
  await expect.poll(answers).toHaveLength(heard.length + 2)
})

test('"Stop" ends what is written and leaves alone what waits for somebody. That one has a button of its own, and then nobody is asked any more', async ({ bench, context, browser }) => {
  const number = invoice()
  const area = 'talk-three'
  const { page, card, write, ...talk } = await talking(bench, context, `Please pay 501.00 back for ${number}.`, { area, invoices: { [number]: '501.00' } })
  const own = card('Book a large refund')
  await expect(own).toContainText('Waits for “finance lead”')
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
  const theirs = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(theirs, 'Lena', { [area]: ['finance-lead'] })
  const inbox = await theirs.newPage()
  await inbox.goto(`${bench.address}/areas/${area}/inbox`)
  const line = main(inbox).getByRole('listitem').filter({ hasText: /EUR\s501\.00/ })
  await expect(line).toBeVisible()

  await write('Write slowly, please.')
  await expect(main(page).getByText('Every parcel is looked at')).toBeVisible()
  await page.getByRole('button', { name: 'Stop', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('This answer was stopped.', { exact: true })).toHaveCount(1, SOON)
  await expect(page.getByRole('textbox', { name: /^Write to/ })).toBeFocused()
  await expect(own).toContainText('Waits for “finance lead”')

  await page.getByRole('button', { name: 'Stop this answer' }).click()
  await expect(own).toContainText('Not needed any more', SOON)
  await expect(line).toContainText('Not open any more', SOON)
  await expect(main(page).getByText('This answer was stopped.', { exact: true })).toHaveCount(2)
  await expect(page.getByRole('button', { name: /^Stop/ })).toHaveCount(0)
  expect((await answerOf(talk, 1)).state).toBe('stopped')
  expect(await booked(bench, number)).toEqual([])
  await expectAccessible(page)
  await theirs.close()
})

test('on a phone in German, with a finger: the card fits, and a yes is large enough', async ({ bench, browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'de-DE' })
  const { page, card, number } = await small(bench, context, '19.90', { area: 'talk-two' })
  const own = card('Book a refund: 19,90 EUR')
  const button = own.getByRole('button', { name: 'Ja, ausführen' })
  await read(button)
  expect((await button.boundingBox())!.height).toBeGreaterThan(THUMB)
  await own.getByText('Mehr dazu').tap()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await fits(page)
    await expectAccessible(page)
  }
  await button.tap()
  await expect(own).toContainText('Mia hat zugestimmt.')
  await expect(main(page).getByText(`EUR 19.90 for ${number} is on its way.`)).toBeVisible()
  await context.close()
})

test('with the keyboard alone: from the field to the card, and the focus stays in the card after the yes', async ({ bench, context }) => {
  const { page, card, title } = await small(bench, context, '2.00', { area: 'talk-two' })
  const button = yes(card(title))
  await read(button)
  await page.getByRole('textbox', { name: /^Write to/ }).focus()
  for (let n = 0; n < 12 && !(await button.evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press('Shift+Tab')
  await expect(button).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(card(title)).toContainText('Mia said yes.')
  await expect(card(title).getByRole('heading')).toBeFocused()
})

test('a conversation is there for its person alone, and in no area that has the part switched off', async ({ bench, context, browser }) => {
  await bench.asWritten('finance')
  const { page, conversation } = await talking(bench, context, 'Hello')
  await expect(main(page).getByText('We are open until six.')).toBeVisible()
  const others = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(others, 'Tom', { 'talk-one': ['employee', 'operator'], finance: ['approver'] })
  const theirs = await others.newPage()
  await theirs.goto(`${bench.address}/areas/talk-one/conversations/${conversation}`)
  await expect(main(theirs)).toContainText('This does not exist, or you may not see it.')
  await expect(main(theirs)).not.toContainText('Hello')
  await theirs.goto(`${bench.address}/areas/finance/conversations/${conversation}`)
  await expect(theirs.getByRole('heading', { level: 1 })).not.toHaveText(/Hello|Conversation/)
  await others.close()
})

test('a thousand messages are drawn within a second, and the page stays at its end', { tag: '@speed' }, async ({ bench, context }) => {
  const { page, conversation } = await talking(bench, context, 'Hello')
  await expect(main(page).getByText('We are open until six.')).toBeVisible()
  await page.route(/\/messages\?/, async (route) => {
    const answer = await route.fetch()
    const said = await answer.json()
    const [person, agent] = said.messages
    const messages = Array.from({ length: 500 }, (_, index) => [person, agent].map((one, at) => ({ ...one, number: index * 2 + at + 1, turn: index + 1, parts: one.parts.map((part: { text?: string }) => (part.text === undefined ? part : { ...part, text: `${part.text} ${index + 1}` })) }))).flat()
    await route.fulfill({ response: answer, json: { ...said, messages } })
  })
  const took: number[] = []
  for (let n = 0; n < 3; n++) {
    await page.goto(`${bench.address}/areas/talk-one/conversations/${conversation}`)
    took.push(await page.evaluate(async () => {
      const { responseEnd } = await new Promise<PerformanceResourceTiming>((done) => {
        const look = (): void => {
          const one = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).find(({ name, responseEnd }) => /\/messages\?/.test(name) && responseEnd > 0)
          if (one) done(one)
          else setTimeout(look, 5)
        }
        look()
      })
      while (document.querySelectorAll('main ol > li').length < 1000) await new Promise((next) => requestAnimationFrame(next))
      await new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next)))
      return performance.now() - responseEnd
    }))
  }
  expect(Math.max(...took)).toBeLessThan(1000)
  await expect(main(page).getByText('We are open until six. 500')).toBeInViewport()
})
