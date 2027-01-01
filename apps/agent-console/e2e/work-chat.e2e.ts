/** The page for employees (#1986): an agent to choose, a conversation with its sources and files, and the own conversations, with the real Runtime. */
import { writeFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { later } from './support/clock.ts'
import { heardOn, listen } from './support/heard.ts'
import { signInEnds } from './support/sign-in-ends.ts'
import { atWork, fits, heightOf, leadsOnlyToWork, PHOTO, WIDTHS } from './support/work.ts'

const main = (page: Page): Locator => page.getByRole('main')
const field = (page: Page): Locator => page.getByRole('textbox', { name: /^(Write to|An .* schreiben)/ })
const messages = (page: Page): Locator => main(page).getByRole('list', { name: /^(Messages|Nachrichten)$/ })
const ENDS = 'We are open until six.'
async function say(page: Page, text: string): Promise<void> {
  await field(page).fill(text)
  await field(page).press('Enter')
  await expect(field(page)).toHaveValue('')
}
const looksRight = async (page: Page): Promise<void> => {
  await fits(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
}

for (const width of WIDTHS) {
  test(`the normal way at ${width} pixels: a question in two presses, its source, a photo, and a thumb down with a reason`, async ({ bench, browser }) => {
    const context = await browser.newContext({ viewport: { width, height: heightOf(width) }, locale: 'en-GB', ...(width < 600 && { hasTouch: true, isMobile: true }) })
    await listen(context)
    const { page, get } = await atWork(bench, context, { area: width < 600 ? 'desk-two' : 'desk-one' })
    // whoever has only roles that a package names lands here, with one agent at once
    await expect(page).toHaveURL(/\/work\/desk-(one|two)\/chat$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Refunds' })).toBeVisible()
    await expect(main(page)).toContainText('Answers questions about invoices and returns, and books refunds.')
    await expect(main(page)).toContainText('runs these pages. What you write goes to the agent and to the language model that it works with. Conversations are kept for 30 days after the last message. You can delete them before. Nobody but you reads what you write here.')
    // the keyboard of a phone would hide half of the page
    if (width > 600) await expect(field(page)).toBeFocused()
    await looksRight(page)
    await leadsOnlyToWork(page, bench)

    await main(page).getByRole('button', { name: 'What are the rules?' }).click()
    await expect(field(page)).toBeFocused()
    await expect(field(page)).toHaveValue(/./)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/)
    const answer = messages(page).getByRole('listitem').filter({ hasText: 'Within 30 days.' }).first()
    await expect(answer.locator('strong')).toHaveText('Within 30 days.')
    await expect(answer.getByRole('listitem')).toHaveText(['A lamp comes back.', 'Money goes back.'])
    // whoever does not see it hears it once
    await expect.poll(async () => (await heardOn(page)).filter(({ text }) => text.includes('Within 30 days.')).length).toBe(1)
    await looksRight(page)

    // the source opens beside the text, or over it where there is no room, at the place that the agent has read
    const mark = answer.getByRole('button', { name: /Source 1.*Returns and refunds/ })
    await mark.click()
    const source = width >= 1280 ? page.getByRole('complementary', { name: 'Returns and refunds' }) : page.getByRole('dialog', { name: 'Returns and refunds' })
    await expect(source).toContainText('A lamp can be returned within 30 days.')
    await fits(page)
    await expectAccessible(page)
    await page.keyboard.press('Escape')
    await expect(source).toHaveCount(0)
    await expect(mark).toBeFocused()

    // a photo, as a phone sends it
    await page.locator('input[type=file]').setInputFiles({ name: 'lamp.png', mimeType: 'image/png', buffer: PHOTO })
    const files = page.getByRole('group', { name: 'Files for this message' }).or(page.getByRole('list', { name: 'Files for this message' }))
    await expect(files.first()).toContainText('lamp.png')
    await field(page).fill('This is how it came.')
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(messages(page).getByText(ENDS)).toBeVisible()
    await expect(messages(page)).toContainText('lamp.png')
    await expect(files).toHaveCount(0)

    const last = messages(page).getByRole('listitem').filter({ hasText: ENDS }).last()
    await last.getByRole('button', { name: 'This answer is not good' }).click()
    await expect(last.getByRole('button', { name: 'This answer is not good' })).toHaveAttribute('aria-pressed', 'true')
    const why = last.getByRole('textbox', { name: /^What was wrong/ })
    // the thumb counts already, so the keyboard stays with it
    await expect(last.getByRole('button', { name: 'This answer is not good' })).toBeFocused()
    await why.fill('It did not look at the photo')
    await expectAccessible(page)
    await why.press('Enter')
    await expect(why).toHaveCount(0)
    await expect(last.getByRole('button', { name: 'Say why' })).toBeFocused()
    // it stands there as what a person said, with the run that it is about
    const id = page.url().split('/').at(-1)!
    const { messages: said } = await get(`conversations/${id}/messages`)
    const marked = said.find((one: { turn: number; role: string }) => one.role === 'agent' && one.turn === 2)
    expect(marked.mark).toBe('bad')
    expect(await get(`runs/${marked.run}/quality`)).toMatchObject({ marks: [{ good: false, why: 'It did not look at the photo', isMine: true }] })
    // whoever looks after the quality sees the thumb and its run. The words belong to the conversation, which is not theirs
    const auditor = await browser.newContext()
    const area = width < 600 ? 'desk-two' : 'desk-one'
    await bench.signInAs(auditor, 'Audrey', { [area]: ['auditor'] })
    const scores = await (await auditor.request.get(`${bench.address}/api/v1/areas/${area}/runs/${marked.run}/quality`)).json()
    expect(scores.marks).toMatchObject([{ good: false, why: null, isMine: false }])
    await auditor.close()
    await fits(page)
    await context.close()
  })
}

test('several agents: the person chooses first, with the question that stands at one of them, and none leads into the Console', async ({ bench, context }) => {
  const { page, get } = await atWork(bench, context, { area: 'desk-three', isTwo: true, withForms: true })
  await expect(page.getByRole('heading', { level: 1, name: 'What do you need?' })).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Letters' })).toBeVisible()
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'Has the invoice inv-1001 been paid?' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Refunds' })).toBeVisible()
  await expect(field(page)).toHaveValue('Has the invoice inv-1001 been paid?')
  await field(page).press('Enter')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  // the other one, from the list beside it
  await page.getByRole('navigation', { name: 'My conversations' }).getByRole('link', { name: 'Letters' }).click()
  await say(page, 'Dear customer')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  expect((await get('conversations')).conversations.map(({ agent }: { agent: string }) => agent)).toEqual(['letters', 'refunds'])

  // everything that can be reached from here is a page for employees
  const [seen, open] = [new Set<string>(), await leadsOnlyToWork(page, bench)]
  while (open.length > 0) {
    const path = open.pop()!
    if (seen.has(path)) continue
    seen.add(path)
    await page.goto(`${bench.address}/${path}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(main(page)).not.toContainText(/There is no such page|Console|operator/)
    open.push(...(await leadsOnlyToWork(page, bench)))
  }
  expect([...seen].map((path) => path.split('/')[2])).toEqual(expect.arrayContaining(['chat', 'forms', 'cases']))
})

test('an address of the Console leads whoever works here to the same thing, and what they may not see says nothing about itself', async ({ bench, context, browser }) => {
  const { page } = await atWork(bench, context, { area: 'desk-three', isTwo: true, withForms: true })
  for (const [from, to] of [['', 'chat'], ['/runs?state=done', 'cases?state=done'], ['/starts', 'forms'], ['/inbox', 'cases/asked']] as const) {
    await page.goto(`${bench.address}/areas/desk-three${from}`)
    await expect(page).toHaveURL(`${bench.address}/work/desk-three/${to}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  }
  for (const path of ['areas/desk-three/agents', 'areas/desk-three/overview', 'work/desk-four/chat', 'work/nowhere/chat', 'work/desk-three/agents']) {
    await page.goto(`${bench.address}/${path}`)
    await expect(main(page)).toContainText('There is no such page')
  }
  // an operator begins in the Console, and has a way here
  const olga = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(olga, 'Olga', { 'desk-three': ['operator', 'employee'] })
  const theirs = await olga.newPage()
  await theirs.goto(`${bench.address}/`)
  await expect(theirs).toHaveURL(/\/areas\/desk-three\/overview$/)
  await theirs.getByRole('link', { name: 'Page for employees' }).click()
  await expect(theirs.getByRole('heading', { level: 1, name: 'What do you need?' })).toBeVisible()
  await olga.close()
})

test('no agent: a sentence says whom to ask. Nothing of the kind in an area where the part is switched off', async ({ bench, browser }) => {
  await bench.asWritten('desk-four', 'purchasing')
  const context = await browser.newContext({ locale: 'en-GB' })
  const { page } = await atWork(bench, context, { area: 'desk-four', roles: ['visitor'] })
  await expect(page.getByRole('heading', { level: 1, name: 'There is no agent for you yet' })).toBeVisible()
  await expect(main(page)).toContainText('Ask the people who look after Desk-four for one.')
  await expect(main(page).getByRole('link')).toHaveCount(0)
  await expectAccessible(page)
  await context.close()

  // somebody has an agent in another area: they are told, and are there with one press (#2087)
  const both = await browser.newContext({ locale: 'en-GB' })
  await bench.tell('helpDesk', { area: 'desk-three', isTwo: true, withForms: true, invoices: {} })
  await bench.signInAs(both, 'Bea', { 'desk-four': ['visitor'], 'desk-three': ['employee'] })
  const hers = await both.newPage()
  await hers.goto(`${bench.address}/work/desk-four/chat`)
  await expect(main(hers)).toContainText('in another area.')
  await expectAccessible(hers)
  await main(hers).getByRole('link', { name: 'Go to Desk-three' }).click()
  await expect(hers).toHaveURL(/\/work\/desk-three\/chat$/)
  await expect(hers.getByRole('heading', { level: 1, name: 'What do you need?' })).toBeVisible()
  await both.close()

  const other = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(other, 'Emma', { purchasing: ['employee'] })
  const theirs = await other.newPage()
  await theirs.goto(`${bench.address}/`)
  await expect(theirs).toHaveURL(/\/areas\/purchasing\/inbox$/)
  await theirs.goto(`${bench.address}/work/purchasing/chat`)
  await expect(main(theirs)).toContainText('There is no such page')
  await expect(theirs.getByRole('link', { name: 'Page for employees' })).toHaveCount(0)
  await other.close()
})

test('files dropped and pasted go along, a table of a spreadsheet stays a text, and a very long text is sent whole or says why not', async ({ bench, context }) => {
  const { page, get } = await atWork(bench, context, { area: 'desk-two' })
  await expect(field(page)).toBeFocused()
  const given = (kind: 'drop' | 'paste', name: string, texts: Record<string, string> = {}) =>
    field(page).evaluate((one, [kind, name, bytes, texts]) => {
      const data = new DataTransfer()
      if (name) data.items.add(new File([Uint8Array.from(atob(bytes), (sign) => sign.charCodeAt(0))], name, { type: 'image/png' }))
      for (const [type, text] of Object.entries(texts)) data.setData(type, text)
      // Firefox gives an event that a script makes an empty clipboard, whatever stands in its options
      if (kind === 'paste') return one.dispatchEvent(Object.defineProperty(new ClipboardEvent('paste', { bubbles: true, cancelable: true }), 'clipboardData', { value: data }))
      for (const event of ['dragenter', 'dragover', 'drop']) one.dispatchEvent(new DragEvent(event, { dataTransfer: data, bubbles: true, cancelable: true }))
      return true
    }, [kind, name, PHOTO.toString('base64'), texts] as const)
  await given('drop', 'dropped.png')
  await expect(main(page)).toContainText('dropped.png')
  await given('paste', 'pasted.png')
  await expect(main(page)).toContainText('pasted.png')
  // a spreadsheet gives a picture of the cells beside their text
  expect(await given('paste', 'cells.png', { 'text/plain': 'Number\tAmount\nINV-1\t120.00', 'text/html': '<table><tr><td>Number</td></tr></table>' })).toBe(true)
  await expect(main(page)).not.toContainText('cells.png')
  await field(page).fill('Number\tAmount\nINV-1\t120.00')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  const id = page.url().split('/').at(-1)!
  const [first] = (await get(`conversations/${id}/messages`)).messages
  expect(first.parts.find(({ kind }: { kind: string }) => kind === 'text').text).toBe('Number\tAmount\nINV-1\t120.00')
  expect(JSON.stringify(first.parts)).toMatch(/dropped\.png.*pasted\.png/)

  await field(page).fill('ä'.repeat(50_000))
  await field(page).press('Enter')
  // it is kept and shown as it is. Whether an agent may spend so much on one answer, its package says
  await expect(main(page)).toContainText('This answer would cost more than the agent may spend.')
  await expect(messages(page).getByText('ä'.repeat(50_000))).toBeAttached()
  await fits(page)
  await field(page).fill('x'.repeat(100_001))
  await field(page).press('Enter')
  await expect(main(page)).toContainText('This message is too long. 100,000 characters fit.')
  expect((await field(page).inputValue()).length).toBe(100_001)
})

test('a file that is dragged from another program: it goes along wherever it falls on the chat, and beside a form it does nothing', async ({ bench, context, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'only Chromium lets a test drag a file as another program does')
  const { page } = await atWork(bench, context, { area: 'desk-two' })
  const file = info.outputPath('outside.png')
  writeFileSync(file, PHOTO)
  const system = await context.newCDPSession(page)
  const letGo = async (where: Locator) => {
    const place = (await where.boundingBox())!
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await system.send('Input.dispatchDragEvent', { type, x: place.x + 10, y: place.y + 8, data: { items: [], files: [file], dragOperationsMask: 1 } })
  }
  await expect(field(page)).toBeFocused()
  await letGo(page.getByRole('heading', { level: 1 }))
  await expect(main(page)).toContainText('outside.png')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
  // where nothing takes a file, the browser would open it: in a new tab, or in the place of the page with what was written there
  await page.goto(`${bench.address}/work/desk-two/cases`)
  const heading = page.getByRole('heading', { level: 1, name: 'My cases' })
  await expect(heading).toBeVisible()
  await letGo(heading)
  await expect(heading).toBeVisible()
  expect(context.pages()).toHaveLength(1)
})

test('the first answer is read out also when it was there before the page of the conversation, once, and not again for whoever comes back', async ({ bench, context }) => {
  await listen(context)
  const { page, get } = await atWork(bench, context)
  const answers = async (): Promise<string[]> => (await heardOn(page)).filter(({ by, text }) => by === 'voice' && text.startsWith('Refunds:')).map(({ text }) => text)
  // a slow line: the page gets the conversation only when its answer is whole
  let release = (): void => {}
  const whole = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/conversations\/[0-9a-f-]{36}/, async (route) => {
    await whole
    await route.continue()
  })
  await field(page).fill('When do you close?')
  await field(page).press('Enter')
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/)
  const id = page.url().split('/').at(-1)!
  await expect.poll(async () => (await get(`conversations/${id}/messages`)).messages.at(-1)?.state).toBe('answered')
  expect(await answers()).toEqual([])
  release()
  await expect(main(page).getByText(ENDS)).toBeVisible()
  await expect.poll(answers).toEqual([`Refunds: ${ENDS}`])

  // whoever opens another page and comes back reads it, as every other conversation
  await page.getByRole('link', { name: 'My cases' }).click()
  await expect(page).toHaveURL(/\/cases$/)
  await page.goBack()
  await expect(main(page).getByText(ENDS)).toBeVisible()
  await say(page, 'And on Sunday?')
  await expect.poll(answers).toEqual([`Refunds: ${ENDS}`, `Refunds: ${ENDS}`])
})

test('the own conversations: found by what was said in them, with another name, saved, and deleted, and they are nobody else\'s', async ({ bench, context, browser }) => {
  const { page, get } = await atWork(bench, context, { area: 'desk-four' })
  await say(page, 'Where does the green parcel stand?')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  const address = page.url()
  await page.getByRole('link', { name: 'New conversation' }).click()
  await expect(field(page)).toBeFocused()
  await say(page, 'And the chairs?')
  await expect(messages(page).getByText(ENDS)).toBeVisible()

  const list = page.getByRole('navigation', { name: 'My conversations' })
  const talks = list.getByRole('list', { name: 'My conversations' })
  await expect(talks.getByRole('link')).toHaveText([/And the chairs\?/, /Where does the green parcel stand\?/])
  await list.getByRole('searchbox', { name: 'Search my conversations' }).fill('PARCEL green')
  await expect(talks.getByRole('link')).toHaveText([/green parcel/])
  await talks.getByRole('link').click()
  await expect(page).toHaveURL(address)

  await page.getByRole('button', { name: 'Rename' }).click()
  const name = page.getByRole('dialog').getByRole('textbox', { name: 'Name' })
  await name.fill('<b>Ärger</b> mit 📦 ' + 'Schrank'.repeat(20))
  await name.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^<b>Ärger<\/b> mit 📦/)
  await fits(page)
  await list.getByRole('searchbox').fill('')
  await expect(talks.getByRole('link').filter({ hasText: '<b>Ärger</b>' })).toBeVisible()

  await page.getByText('Export', { exact: true }).click()
  const saved = page.waitForEvent('download')
  await page.getByRole('link', { name: 'To read (Markdown)' }).click()
  expect((await saved).suggestedFilename()).toMatch(/\.md$/)
  await page.keyboard.press('Escape')

  // somebody else finds nothing of it, by its address and by a search
  const others = await browser.newContext({ locale: 'en-GB' })
  await bench.signInAs(others, 'Tom', { 'desk-four': ['employee', 'operator'] })
  const theirs = await others.newPage()
  await theirs.goto(address)
  await expect(main(theirs)).toContainText('This does not exist, or you may not see it.')
  await expect(theirs.locator('body')).not.toContainText('parcel')
  expect((await (await others.request.get(`${bench.address}/api/v1/areas/desk-four/conversations?search=parcel`)).json()).conversations).toEqual([])
  await others.close()

  // whoever holds Enter down on "Delete" has not said yes to anything
  await page.getByRole('button', { name: 'Delete' }).focus()
  for (let press = 0; press < 9; press++) await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Go back' })).toBeFocused()
  expect((await page.request.get(`${bench.address}/api/v1/areas/desk-four/conversations/${address.split('/').at(-1)}`)).status()).toBe(200)
  await page.getByRole('dialog').getByRole('button', { name: 'Delete it for ever' }).click()
  await expect(page).toHaveURL(/\/work\/desk-four\/chat$/)
  await expect(talks.getByRole('link')).toHaveText([/And the chairs\?/])
  expect((await get('conversations')).conversations).toHaveLength(1)
})

test('who writes only a sign, such as “?”, finds the conversation in the list by it', async ({ bench, context }) => {
  const { page } = await atWork(bench, context, { area: 'desk-four', name: 'Quinn' })
  await say(page, '?')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('?')
  const talks = page.getByRole('list', { name: 'My conversations' })
  await expect(talks.getByRole('link')).toHaveText(['?'])
  await page.getByRole('link', { name: 'New conversation' }).click()
  await talks.getByRole('link', { name: '?', exact: true }).click()
  await expect(messages(page).getByText(ENDS)).toBeVisible()
})

test('a conversation says from which day its messages are, as soon as that is not today', async ({ bench, context }) => {
  const { page } = await atWork(bench, context, { area: 'desk-four', name: 'Dora' })
  await say(page, 'Where does the green parcel stand?')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  const day = messages(page).locator('[data-day-above]')
  await expect(day).toHaveCount(0)
  // the day of the message where the person is, whatever their clock says
  const today = await page.evaluate((now) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now), Date.now())
  // the same window on the next morning
  await later(page, 86_400_000)
  await page.reload()
  await expect(day).toHaveText([today])
  await expect(messages(page).getByRole('listitem').first()).toContainText(new RegExp(`^${today}Where does the green parcel stand`))
})

test('a conversation in two windows: what one says the other shows, and what is deleted in one leaves the words that wait in the other', async ({ bench, context }) => {
  const { page } = await atWork(bench, context, { area: 'desk-four' })
  await say(page, 'Where does the red parcel stand?')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  const other = await context.newPage()
  await other.goto(page.url())
  await expect(messages(other).getByText('Where does the red parcel stand?')).toBeVisible()
  await field(page).fill('It is heavy, and nobody has signed for it.')
  await say(other, 'And the blue one?')
  await expect(messages(page).getByText('And the blue one?')).toBeVisible()
  await expect(field(page)).toHaveValue('It is heavy, and nobody has signed for it.')

  await expect(messages(other).getByText(ENDS)).toHaveCount(2)
  await other.getByRole('button', { name: 'Delete' }).click()
  await other.getByRole('dialog').getByRole('button', { name: 'Delete it for ever' }).click()
  await expect(other).toHaveURL(/\/chat$/)
  // it says so by itself, and before somebody has sent into nothing
  await expect(main(page).getByRole('alert')).toContainText('This conversation is not here any more. It was deleted in another window, or its time was over. What you have written and not sent goes along to a new one.')
  await main(page).getByRole('button', { name: 'New conversation' }).click()
  await expect(field(page)).toHaveValue('It is heavy, and nobody has signed for it.')
  await field(page).press('Enter')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  await other.close()
})

test('a conversation in seven tabs: the seventh opens too, over the six lines that a browser has to a server, and each one in front shows what has come', async ({ bench, context }) => {
  // in a test, every tab is in front. So each one is told that another one is now
  await context.addInitScript(() => {
    let isSeen = true
    Object.defineProperty(document, 'visibilityState', { get: () => (isSeen ? 'visible' : 'hidden') })
    Object.assign(window, { look: (to: boolean) => ((isSeen = to), document.dispatchEvent(new Event('visibilitychange'))) })
  })
  const look = (tab: Page, to: boolean) => tab.evaluate((to) => (window as unknown as { look(to: boolean): void }).look(to), to)
  const { page } = await atWork(bench, context, { area: 'desk-four' })
  await say(page, 'Where does the red parcel stand?')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  let last = page
  for (let tab = 2; tab <= 7; tab++) {
    await look(last, false)
    last = await context.newPage()
    await last.goto(page.url())
    await expect(messages(last).getByText('Where does the red parcel stand?')).toBeVisible()
  }
  await say(last, 'And the blue one?')
  await expect(messages(last).getByText(ENDS)).toHaveCount(2)
  await look(last, false)
  await look(page, true)
  await expect(messages(page).getByText('And the blue one?')).toBeVisible()
})

test('what a model says is a text and nothing else: no script, no picture of another address, and no link', async ({ bench, context }) => {
  const asked: string[] = []
  context.on('request', (request) => void (new URL(request.url()).hostname !== '127.0.0.1' && asked.push(request.url())))
  const { page } = await atWork(bench, context, { area: 'desk-one' })
  await say(page, 'Say exactly: <img src=x onerror="document.title=1"><script>document.title=2</script> ![a picture](https://tracker.example.com/p.png) [our bank](https://evil.example.com/login) [odd](javascript:document.title=3) | a | b |')
  const answer = messages(page).getByRole('listitem').last()
  await expect(answer).toContainText('<script>document.title=2</script>')
  await expect(answer.locator('img, script')).toHaveCount(0)
  // a link of a model leads nowhere, and its whole address can be read
  await expect(answer).toContainText('our bank (https://evil.example.com/login) odd (javascript:document.title=3)')
  await expect(answer.getByRole('link')).toHaveCount(0)
  expect(await page.title()).not.toMatch(/^[123]$/)
  expect(asked).toEqual([])
})

test('signed out while somebody writes, a line that is gone, and an answer without a stream: the text stays, and nothing is said twice', async ({ bench, context }) => {
  const { page, get } = await atWork(bench, context, { area: 'desk-five' })
  await expect(field(page)).toBeFocused()
  await field(page).fill('Is the shop open?')
  const signIn = await signInEnds(context)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeHidden()
  await expect(field(page)).toHaveValue('Is the shop open?')

  // the answer to the request gets lost once. The same message counts once
  let isLost = false
  await context.route(/\/conversations$/, async (route) => {
    if (route.request().method() !== 'POST' || isLost) return route.fallback()
    isLost = true
    await route.fetch()
    return route.abort()
  })
  // and the network lets no stream through
  await context.route(/\/events/, (route) => (route.request().headers().accept?.includes('text/event-stream') ? route.fulfill({ status: 502, body: '' }) : route.fallback()))
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  if (!/\/chat\/[0-9a-f-]{36}$/.test(page.url())) {
    await expect(main(page)).toContainText('No answer came, so it is not known whether this arrived. Send it again: it counts once.')
    await expect(field(page)).toHaveValue('Is the shop open?')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
  }
  await expect(messages(page).getByText(ENDS)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect((await get('conversations')).conversations).toHaveLength(1)
  expect((await get(`conversations/${page.url().split('/').at(-1)}/messages`)).messages).toHaveLength(2)
})

test('while a check of the company does not answer, the page says that nothing was done, keeps the text, and the same press sends it later (END-5)', async ({ bench, context }) => {
  const { page, get } = await atWork(bench, context, { area: 'desk-five' })
  const before = (await get('conversations')).conversations.length
  const [no, message] = [503, 'The company wants "Export control" to look at this first, and it does not answer now. Nothing was done. Try again in a moment.']
  let isAway = true
  await context.route(/\/conversations$/, (route) =>
    route.request().method() === 'POST' && isAway ? route.fulfill({ status: no, json: { error: { code: 'unavailable', reason: 'check_away', message, requestId: 'r-1' } } }) : route.fallback())
  await field(page).fill('Is the shop open on Sunday?')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: /./ })).toContainText('A check that your company wants did not answer, so nothing was done. Try it again in a moment.')
  await expect(main(page)).not.toContainText('not known whether this arrived')
  await expect(field(page)).toHaveValue('Is the shop open on Sunday?')
  isAway = false
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(messages(page).getByText(ENDS)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('alert').filter({ hasText: /./ })).toHaveCount(0)
  expect((await get('conversations')).conversations).toHaveLength(before + 1)
})

test('a source in an index of the company leads to its page there, and has no version of ours (KBS-7)', async ({ bench, context }) => {
  // as the Runtime answers for a base whose documents another program keeps
  const changed = (path: string, change: (answer: any) => void) => context.route(path, async (route) => {
    const response = await route.fetch()
    const answer = await response.json()
    change(answer)
    await route.fulfill({ response, json: answer })
  })
  await changed('**/api/v1/me', ({ areas }) => areas.forEach((area: { features: string[] }) => area.features.push('knowledge')))
  await changed('**/messages?*', ({ messages }) => {
    for (const part of messages.flatMap(({ parts }: any) => parts)) if (part.kind === 'source') part.document = { ...part.document, page: 'knowledge/help-desk/5', address: 'https://help.example.test/returns', version: '1d3ca91d0a5e', changedAt: '2026-01-07T09:00:00.000Z' }
  })
  await context.route('**/knowledge-bases/help-desk/document?name=5', (route) => route.fulfill({ json: {
    name: '5', title: 'Returns and refunds', address: 'https://help.example.test/returns', changedOn: '2026-01-07T09:00:00.000Z', source: null, version: 0, type: 'text/plain', bytes: 84, parts: 1, words: 16, notes: [], noticed: [], isInPart: false,
    marks: [], fields: {}, said: [], inVersion: 0, texts: [{ place: '', address: 'https://help.example.test/returns', text: 'A lamp can be returned within 30 days.' }], hasFile: false,
  } }))
  const { page } = await atWork(bench, context, { area: 'desk-one' })
  await say(page, 'What are the rules for returns?')
  const mark = messages(page).getByRole('button', { name: /Source 1/ }).first()
  await expect(mark).toBeVisible()
  await page.reload()
  await mark.click()
  const source = page.getByRole('complementary', { name: 'Returns and refunds' })
  await expect(source).toContainText('A lamp can be returned within 30 days.')
  await expect(source).toContainText(/as of 7 Jan(uary)? 2026/)
  await expect(source).not.toContainText('Version')
  await expect(source.getByRole('link', { name: 'Open it at help.example.test' })).toHaveAttribute('href', 'https://help.example.test/returns')
  await expectAccessible(page)
})

test('with the keyboard alone, from signing in to the next question', async ({ bench, context }) => {
  // a computer without a mouse says that it has no pointer, neither a fine nor a coarse one
  await context.addInitScript(() => {
    const ask = window.matchMedia.bind(window)
    window.matchMedia = (query) => ask(query.replace(/\(pointer: (fine|coarse)\)/, 'not all'))
  })
  const { page } = await atWork(bench, context, { area: 'desk-one' })
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('What are the rules for returns?')
  await page.keyboard.press('Enter')
  const answer = messages(page).getByRole('listitem').filter({ hasText: 'Within 30 days.' }).first()
  await expect(answer).toBeVisible()
  await expect(field(page)).toBeFocused()
  const mark = answer.getByRole('button', { name: /Source 1/ })
  for (let n = 0; n < 12 && !(await mark.evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press('Shift+Tab')
  await expect(mark).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('complementary', { name: 'Returns and refunds' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(mark).toBeFocused()
  await field(page).focus()
  await page.keyboard.type('One line')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('and one more')
  await expect(field(page)).toHaveValue('One line\nand one more')
  await page.keyboard.press('Enter')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
})

test('on a phone nothing that the keyboard is on lies behind the field, which grows with what is written, and writing moves nothing', async ({ bench, context }) => {
  const { page } = await atWork(bench, context, { area: 'desk-one', name: 'Phone' })
  await say(page, 'The first one')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  await bench.tell('longTalk', { area: 'desk-one', conversation: page.url().split('/').at(-1), turns: 12 })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(messages(page).getByText('Answer 12.')).toBeInViewport()
  await field(page).fill('One line\nand another\nand a third\nand a fourth')
  const seen = () => page.evaluate(() => {
    const on = document.activeElement!
    const box = on.getBoundingClientRect()
    const at = document.elementFromPoint(box.x + box.width / 2, box.y + Math.min(box.height / 2, 10))
    return (at !== null && (on.contains(at) || at.contains(on))) || `behind: ${on.outerHTML.slice(0, 160)}`
  })
  for (const [key, steps] of [['Shift+Tab', 24], ['Tab', 16]] as const) {
    for (let step = 0; step < steps; step++) {
      await page.keyboard.press(key)
      await expect.poll(seen).toBe(true)
    }
  }
  // somebody reads further above and writes on: what they read stays where it is
  await field(page).evaluate((one: HTMLElement) => one.focus({ preventScroll: true }))
  await page.evaluate(() => window.scrollTo(0, 300))
  const top = await page.evaluate(() => window.scrollY)
  await page.keyboard.type(' and more')
  expect(await page.evaluate(() => window.scrollY)).toBe(top)
})

test('the first word on a slow phone network is there within a second and a half', { tag: '@speed' }, async ({ bench, browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium can be slowed down')
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-GB' })
  const { page } = await atWork(bench, context, { area: 'desk-two' })
  await expect(field(page)).toBeFocused()
  const slow = await context.newCDPSession(page)
  await slow.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1_600_000 / 8, uploadThroughput: 750_000 / 8 })
  const took: number[] = []
  for (let n = 0; n < 5; n++) {
    await field(page).fill(`Say exactly: Word ${n}.`)
    const from = performance.now()
    await field(page).press('Enter')
    await expect(messages(page).getByText(`Word ${n}.`, { exact: true })).toBeVisible()
    took.push(performance.now() - from)
  }
  console.log(`first word on a slow network: ${took.map(Math.round).join(', ')} ms`)
  expect(Math.max(...took)).toBeLessThan(1500)
  await context.close()
})

test('a thousand conversations: the page is there within a second, and older ones come when they are wanted', { tag: '@speed' }, async ({ bench, context }) => {
  const { page } = await atWork(bench, context, { area: 'desk-six' })
  await say(page, 'The newest one')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  await bench.tell('manyTalks', { conversation: page.url().split('/').at(-1), count: 1000 })
  const talks = page.getByRole('navigation', { name: 'My conversations' }).getByRole('list', { name: 'My conversations' }).getByRole('link')
  const took: number[] = []
  for (let n = 0; n < 5; n++) {
    await page.goto('about:blank')
    const from = performance.now()
    await page.goto(`${bench.address}/work/desk-six/chat`)
    // looked at with each frame: `expect` looks again only after half a second
    await page.waitForFunction(() => document.querySelectorAll('nav[aria-label="My conversations"] ul a').length >= 40 && document.querySelector('textarea')?.checkVisibility())
    took.push(performance.now() - from)
    await expect(talks.nth(39)).toBeVisible()
    await expect(field(page)).toBeVisible()
  }
  console.log(`a thousand conversations: ${took.map(Math.round).join(', ')} ms`)
  expect(took.toSorted((a, b) => a - b).at(-1)).toBeLessThan(1000)
  await page.getByRole('button', { name: 'Older conversations' }).click()
  await expect(talks.nth(79)).toBeVisible()
})

test('whoever goes on from an older message and goes back is at that message again, after a reload too; a new visit begins at the end', async ({ bench, context }) => {
  const { page } = await atWork(bench, context, { area: 'desk-five', name: 'Long' })
  await say(page, 'The first one')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  await bench.tell('longTalk', { area: 'desk-five', conversation: page.url().split('/').at(-1), turns: 200 })
  await page.reload()
  const newest = messages(page).getByText('Answer 200.')
  await expect(newest).toBeInViewport()
  const older = page.getByRole('button', { name: 'Show earlier messages' })
  const questions = messages(page).getByText(/^Question \d+ about/)
  for (const _ of [1, 2]) {
    const count = await questions.count()
    await older.click()
    await expect.poll(() => questions.count()).toBeGreaterThan(count)
  }
  const shown = await questions.count()
  const read = questions.nth(4)
  const words = await read.innerText()
  await read.evaluate((one) => scrollBy(0, one.getBoundingClientRect().top - 200))
  const isThere = async (): Promise<void> => {
    await expect.poll(async () => Math.round((await messages(page).getByText(words, { exact: true }).boundingBox())?.y ?? -9999)).toBeGreaterThan(190)
    expect((await messages(page).getByText(words, { exact: true }).boundingBox())!.y).toBeLessThan(210)
    await expect(questions).toHaveCount(shown)
  }
  await isThere()
  // the page writes down what is read there once it stands still
  await page.waitForTimeout(400)
  const talk = page.url()
  await page.getByRole('link', { name: 'My cases', exact: true }).click()
  await expect(page).not.toHaveURL(talk)
  await page.goBack()
  await expect(page).toHaveURL(talk)
  await isThere()
  await page.reload()
  await isThere()
  // what the person does then counts, and nothing takes them back
  await page.mouse.move(600, 400)
  await page.mouse.wheel(0, 100_000)
  await expect(newest).toBeInViewport()
  await page.waitForTimeout(400)
  await page.reload()
  await expect(newest).toBeInViewport()
  await expect.poll(() => questions.count()).toBeLessThan(shown)
})

test('a conversation with 500 messages: it opens at its end, the older ones come above without moving what is read, and it scrolls smoothly', async ({ bench, context, browserName }) => {
  const { page } = await atWork(bench, context, { area: 'desk-six', name: 'Long' })
  await say(page, 'The first one')
  await expect(messages(page).getByText(ENDS)).toBeVisible()
  await bench.tell('longTalk', { area: 'desk-six', conversation: page.url().split('/').at(-1), turns: 250 })
  const from = performance.now()
  await page.reload()
  const newest = messages(page).getByText('Answer 250.')
  await expect(newest).toBeInViewport()
  await expect(field(page)).toBeInViewport()
  const took = performance.now() - from
  const older = page.getByRole('button', { name: 'Show earlier messages' })
  for (let presses = 0; (await older.count()) > 0; presses++) {
    expect(presses).toBeLessThan(20)
    const questions = messages(page).getByText(/^Question \d+ about/)
    await older.scrollIntoViewIfNeeded()
    const [words, before, count] = [await questions.first().innerText(), (await questions.first().boundingBox())!.y, await questions.count()]
    await older.click()
    await expect.poll(() => questions.count()).toBeGreaterThan(count)
    // what the person was reading stays where it was
    expect(Math.abs((await messages(page).getByText(words, { exact: true }).boundingBox())!.y - before)).toBeLessThan(60)
  }
  await expect(messages(page).getByText('The first one')).toBeVisible()
  await expect(messages(page).getByText(/^Answer \d+\.$/)).toHaveCount(249)
  const frames = await page.evaluate(async () => {
    const all: number[] = []
    const step = document.documentElement.scrollHeight / 120
    let last = await new Promise<number>(requestAnimationFrame)
    for (let n = 0; n <= 120; n++) {
      scrollTo(0, n * step)
      const now = await new Promise<number>(requestAnimationFrame)
      all.push(now - last)
      last = now
    }
    return all.sort((a, b) => a - b)
  })
  const [middle, nearly] = [frames[60]!, frames[114]!]
  console.log(`500 messages: there after ${Math.round(took)} ms, a frame takes ${Math.round(middle)} ms, 95 of 100 at most ${Math.round(nearly)} ms`)
  // WebKit draws here without a graphics card, which each Safari has: an empty page takes 17 ms there, and one with words alone up to 34
  expect(nearly).toBeLessThan(browserName === 'webkit' ? 100 : 50)
  await expect(newest).toBeInViewport()
  // and writing is not slow either
  const typed = performance.now()
  await field(page).pressSequentially('When will it come?')
  expect((performance.now() - typed) / 18).toBeLessThan(60)
})
