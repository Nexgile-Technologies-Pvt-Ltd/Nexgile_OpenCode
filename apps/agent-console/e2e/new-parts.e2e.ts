/** The page "New parts" (RDY-1, #2127): an administrator turns a part of the area on and off, and everybody has it at once, or it is gone at once, and nothing is lost. */
import type { BrowserContext, Page, Route } from '@playwright/test'
import { AREA_PART_NAMES, PART_FROM_START } from '@nexgile/agent-spec/parts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { seen } from './support/opens-in.ts'
import { phone } from './support/phone.ts'
import { answerOf, talking } from './support/talk.ts'
import { walkTo } from './support/walk.ts'

const ADMIN = ['administrator']
const WHY = 'Why? It goes into the record.'
/** Counted, not written down: a part is added by whoever builds it, and this page needs nothing new for it. */
const ALL = AREA_PART_NAMES.length
/** By then each open page has asked again which parts are on. */
const A_MINUTE = 61_000
const FROM_START = AREA_PART_NAMES.filter((name) => PART_FROM_START[name] === 1).length

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const row = (page: Page, name: string) => main(page).getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) })
const history = (page: Page) => main(page).getByRole('region', { name: /^Who turned/ })
/** Whoever does not see the page hears it. */
const hears = (page: Page, words: string) => expect(page.getByRole('status').first()).toContainText(words)

async function open(bench: Bench, context: BrowserContext, area: string, { name = 'Adam Admin', roles = ADMIN, path = 'new-parts' }: { name?: string; roles?: string[]; path?: string } = {}) {
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return { page, id }
}
const turnOn = async (page: Page, name: string, reason = 'We try it') => {
  await row(page, name).getByRole('button', { name: `Turn on … ${name}` }).click()
  await dialog(page).getByLabel(WHY).fill(reason)
  await dialog(page).getByRole('button', { name: 'Turn it on' }).click()
  await expect(dialog(page)).toHaveCount(0)
}
const switchOf = (page: Page, name: string) => main(page).getByRole('switch', { name: new RegExp(`: ${name}$`) })
/** `reads`: what stands still. What the page heard earlier can stand there for a moment, and whoever turned it off by that would rightly be asked once more. */
const turnOff = async (page: Page, name: string, reason = 'Enough for now', reads = 'Nothing is deleted') => {
  await switchOf(page, name).click()
  await expect(dialog(page)).toContainText(reads)
  await dialog(page).getByLabel(WHY).fill(reason)
  await dialog(page).getByRole('button', { name: 'Turn it off' }).click()
  await expect(dialog(page)).toHaveCount(0)
}

test('an administrator turns the chat on, an employee has an answer ten seconds later, and off again it waits with everything in it', async ({ context, browser, bench }) => {
  const area = 'switchyard'
  await bench.tell('helpDesk', { area })
  const { page } = await open(bench, context, area, { path: 'overview' })
  const pages = page.getByRole('navigation', { name: 'Pages' })
  await expect(pages.getByRole('link', { name: 'Page for employees' })).toHaveCount(0)
  await pages.getByRole('link', { name: 'New parts' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'New parts' })).toBeFocused()
  await expect(main(page)).toContainText(`0 of ${ALL} on`)
  await expect(history(page)).toContainText('Nobody has turned anything yet.')
  await expectAccessible(page)

  // an employee cannot talk with an agent yet, and the page says so as if there were none
  const theirs = await browser.newContext()
  await bench.signInAs(theirs, 'Mia', { [area]: ['employee'] })
  const conversations = `${bench.address}/api/v1/areas/${area}/conversations`
  const ask = () => theirs.request.post(conversations, { headers: { origin: new URL(bench.address).origin }, data: { package: 'helpdesk', agent: 'refunds', text: 'When do you open?' } })
  expect((await ask()).status()).toBe(404)

  // with the keyboard alone
  await row(page, 'Chat').getByRole('button', { name: 'Turn on … Chat' }).focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('Turn on “Chat”?')
  await expect(dialog(page)).toContainText('What people write goes to the model of the agent')
  await expect(dialog(page).getByLabel(WHY)).toBeFocused()
  await expectAccessible(page)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('Write a reason first.')
  await expect(dialog(page).getByLabel(WHY)).toBeFocused()
  await dialog(page).getByLabel(WHY).fill('The help desk <b>tries</b> it 🗓️')
  await page.keyboard.press('Tab')
  const pressed = Date.now()
  await page.keyboard.press('Enter')
  await hears(page, '“Chat” is on.')
  await expect(switchOf(page, 'Chat')).toBeChecked()
  // the row stays, and so does the keyboard
  await expect(row(page, 'Chat').getByRole('link', { name: 'Chat' })).toBeFocused()
  await expect(main(page)).toContainText(`1 of ${ALL} on`)
  await expect(pages.getByRole('link', { name: 'Page for employees' })).toBeVisible()
  await expect(history(page).getByRole('listitem').first()).toContainText(/Chat: on.*Adam Admin, .*Reason: The help desk <b>tries<\/b> it 🗓️/s)

  const { conversation, get } = await talking(bench, theirs, 'When do you open?', { area })
  await expect.poll(async () => (await answerOf({ get, conversation }, 1))?.state, { timeout: 10_000 }).toBe('answered')
  expect(Date.now() - pressed).toBeLessThan(10_000)

  // the employee has it open, with half a sentence in the field
  const hers = await theirs.newPage()
  await hers.clock.install()
  await hers.goto(`${bench.address}/work/${area}/chat/${conversation}`)
  const words = hers.getByRole('textbox', { name: /^Write to/ })
  await words.fill('And on Saturdays, do you')

  // before it goes off, the page says what waits
  await switchOf(page, 'Chat').focus()
  await page.keyboard.press('Space')
  await expect(dialog(page)).toContainText('1 conversation is open')
  await expect(dialog(page)).toContainText('All of it waits, and goes on when the part is on again. Nothing is deleted.')
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(switchOf(page, 'Chat')).toBeChecked()
  await expect(switchOf(page, 'Chat')).toBeFocused()
  await turnOff(page, 'Chat')
  await hears(page, '“Chat” is off.')
  await expect(row(page, 'Chat').getByRole('button', { name: 'Turn on … Chat' })).toBeVisible()
  await expect(pages.getByRole('link', { name: 'Page for employees' })).toHaveCount(0)
  expect((await ask()).status()).toBe(404)
  expect((await theirs.request.get(`${conversations}/${conversation}/messages`)).status()).toBe(404)
  // the open page says that nothing is lost, and never that the conversation is deleted
  await hers.clock.fastForward(A_MINUTE)
  await expect(hers.getByRole('heading', { level: 1, name: 'This page is turned off at the moment' })).toBeVisible()
  await expect(main(hers)).toContainText('Nothing is deleted because of that')
  await expectAccessible(hers)

  await turnOn(page, 'Chat', 'They miss it')
  expect((await get(`conversations/${conversation}/messages`)).messages).toHaveLength(2)
  // and it opens by itself, with the half sentence
  await hers.clock.fastForward(A_MINUTE)
  await expect(words).toHaveValue('And on Saturdays, do you')
  await expect(main(hers)).toContainText('When do you open?')
  // the page of the part has all of it: who, when, why, and how it was tried
  await row(page, 'Chat').getByRole('link', { name: 'Chat' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Chat' })).toBeFocused()
  await expect(main(page)).toContainText('With 20 whole conversations with real models of a vendor.')
  await expect(history(page).getByRole('listitem')).toHaveCount(3)
  await expect(main(page).getByRole('link', { name: 'Open the guide' })).toHaveAttribute('href', /docs\/agents\/conversations\.md$/)
  await expectAccessible(page)
  await theirs.close()
})

test('a part goes on with the parts under it, says what is missing, and what the settings file says stays with the file', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'siding')
  // the file names it
  await expect(row(page, 'Files')).toContainText('On, by the settings file')
  await expect(row(page, 'Files')).toContainText('Only the settings file turns it off.')
  await expect(row(page, 'The web')).toContainText('The settings file lets no page turn it.')
  for (const name of ['Files', 'The web']) {
    await expect(row(page, name).getByRole('button')).toHaveCount(0)
    await expect(row(page, name).getByRole('switch')).toHaveCount(0)
  }
  // also for whoever asks without the page
  for (const part of ['files', 'web']) {
    const answer = await page.request.post(`${bench.address}/api/v1/areas/siding/new-parts`, { headers: { origin: new URL(bench.address).origin }, data: { parts: [{ part, on: part === 'web', replaces: null }], reason: 'x' } })
    expect([part, answer.status(), (await answer.json()).error.reason]).toEqual([part, 403, 'locked'])
  }
  // the area has no model: the button does nothing, and says why, and where that is set up
  const asked = row(page, 'Questions about runs')
  await expect(asked).toContainText('Needs “Finding runs”')
  await expect(asked).toContainText('Needs a model for “main”, to understand a question and to put the answer into words.')
  await expect(asked.getByRole('link', { name: 'How to set it up' })).toHaveAttribute('href', /models\.md$/)
  const button = asked.getByRole('button', { name: 'Turn on … Questions about runs' })
  await expect(button).toHaveAttribute('aria-disabled', 'true')
  await expect(button).toHaveAccessibleDescription(/^Needs a model for “main”/)
  await button.click({ force: true })
  await expect(dialog(page)).toHaveCount(0)
  const answer = await page.request.post(`${bench.address}/api/v1/areas/siding/new-parts`, { headers: { origin: new URL(bench.address).origin }, data: { parts: ['runs', 'run_questions'].map((part) => ({ part, on: true, replaces: null })), reason: 'x' } })
  expect([answer.status(), JSON.stringify((await answer.json()).error.fields)]).toEqual([400, expect.stringContaining('needs a model for this work')])
  // with the page "Models" there is a place for it in the Console
  await turnOn(page, 'Several models for each role')
  await expect(asked.getByRole('link', { name: 'Set it up' })).toHaveAttribute('href', /areas\/siding\/models$/)

  await expect(row(page, 'Outside index')).toContainText('Needs “Knowledge bases”')
  await row(page, 'Outside index').getByRole('button').click()
  await expect(dialog(page)).toContainText('It stands on “Knowledge bases”, which goes on with it.')
  await expect(dialog(page)).toContainText('Data can leave your network:')
  await dialog(page).getByLabel(WHY).fill('x'.repeat(2000))
  await dialog(page).getByRole('button', { name: 'Turn it on' }).click()
  await expect(switchOf(page, 'Outside index')).toBeChecked()
  await expect(switchOf(page, 'Knowledge bases')).toBeChecked()
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Knowledge bases' })).toBeVisible()

  // and what stands on a part goes off with it, stays turned on, and is back with it
  await switchOf(page, 'Knowledge bases').click()
  await expect(dialog(page)).toContainText('1 other part stands on it and goes off too: “Outside index”')
  await dialog(page).getByLabel(WHY).fill('For a moment')
  await dialog(page).getByRole('button', { name: 'Turn it off' }).click()
  await expect(row(page, 'Outside index')).toContainText('Goes on with “Knowledge bases”')
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Knowledge bases' })).toHaveCount(0)
  await turnOn(page, 'Knowledge bases')
  await expect(switchOf(page, 'Outside index')).toBeChecked()
})

test('an administrator turns the connections on: the dialog, the page and a release say that nobody adds one before "Changing settings" is on, and lead there', async ({ context, browser, bench }) => {
  // it has no connection, and a release that needs one is installed there
  const area = 'logistics'
  await bench.asWritten(area)
  const { releaseId } = await bench.tell('bookingRelease', { area })
  const { page } = await open(bench, context, area)
  const release = `${bench.address}/areas/${area}/releases/${releaseId}`
  const closed = 'Nobody can add a connection on a page here, because the part “Changing settings” is switched off in this area.'
  await page.goto(release)
  await expect(main(page).getByRole('listitem').filter({ hasText: closed })).toHaveCount(1)
  await expectAccessible(page)
  // one link, also when the release needs other parts too
  await main(page).getByRole('link', { name: 'To the page “New parts”' }).click()

  await row(page, 'Connections').getByRole('button', { name: 'Turn on … Connections' }).click()
  await expect(dialog(page)).toContainText('It can do more with “Changing settings”, which is off in this area.')
  await expectAccessible(page)
  await dialog(page).getByLabel(WHY).fill('We connect our systems')
  await dialog(page).getByRole('button', { name: 'Turn it on' }).click()
  await expect(dialog(page)).toHaveCount(0)

  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Connections' }).click()
  await expect(main(page)).toContainText('There is no connection yet.')
  await expect(main(page)).toContainText('Pages may not change settings in this area. An administrator turns the part “Changing settings” on, on the page “New parts”.')
  await expect(main(page)).not.toContainText('An administrator of the area adds one.')
  await expect(main(page).getByRole('link', { name: 'Add a connection' })).toHaveCount(0)
  await expectAccessible(page)
  // the same at the form, for whoever kept its address, on the page of one system, where its accounts are, and on the page of the secrets
  for (const path of ['connections/new', 'connections?list=ready&system=todoist', 'connections/ready/todoist/accounts', 'secrets']) {
    await page.goto(`${bench.address}/areas/${area}/${path}`)
    await expect(main(page)).toContainText('Pages may not change settings in this area')
    await expect(main(page).getByRole('link', { name: 'New parts', exact: true })).toHaveAttribute('href', new RegExp(`/areas/${area}/new-parts$`))
    await expectAccessible(page)
  }
  // whoever may turn no part reads whom to ask, and gets no way that is closed to them
  const other = await browser.newContext()
  const { page: reads } = await open(bench, other, area, { name: 'Olga Operator', roles: ['operator'], path: 'connections' })
  await expect(main(reads)).toContainText('An administrator of the area adds one.')
  await expect(main(reads)).not.toContainText('Changing settings')
  await expect(main(reads).getByRole('link', { name: 'New parts', exact: true })).toHaveCount(0)
  await other.close()

  // on a telephone, in German
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto(`${bench.address}/areas/${area}/connections`)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(main(page)).toContainText('Die Verwaltung schaltet dafür den Teil „Einstellungen ändern“ auf der Seite „Neue Teile“ ein.')
  await fits(page)
  await expectAccessible(page)
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')
  await page.setViewportSize({ width: 1280, height: 800 })

  await main(page).getByRole('link', { name: 'New parts', exact: true }).click()
  await turnOn(page, 'Changing settings')
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Connections' }).click()
  await expect(main(page)).toContainText('Add the first one: a ready system, a service of your company, a database or an MCP server.')
  await expect(main(page).getByRole('link', { name: 'Add a connection' })).toBeVisible()
  await expect(main(page)).not.toContainText('Pages may not change settings')
  await page.goto(release)
  await expect(main(page)).toContainText('This area does not have these connections: ledgerly.')
  await expect(main(page)).not.toContainText(closed)
  // nothing is off beside it any more
  await page.goto(`${bench.address}/areas/${area}/new-parts`)
  await turnOff(page, 'Connections')
  await row(page, 'Connections').getByRole('button', { name: 'Turn on … Connections' }).click()
  await expect(dialog(page)).toContainText('An administrator connects business systems on a page')
  await expect(dialog(page)).not.toContainText('It can do more with')
})

test('the list is searched and filtered, the address remembers it, and it is made for the keyboard', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'siding')
  const rows = main(page).getByRole('row')
  await expect(rows).toHaveCount(ALL + 1)
  const search = main(page).getByRole('searchbox', { name: 'Find a part' })
  await search.fill('TEAMS slack')
  await expect(rows).toHaveCount(2)
  await expect(row(page, 'Channels')).toBeVisible()
  await hears(page, '1 part')
  await expect(page).toHaveURL(/search=TEAMS\+slack/)
  await search.fill('nothing like this %_\'"<x>')
  await expect(main(page)).toContainText('No part fits. Search for another word, or show all.')
  await expectAccessible(page)
  await search.fill('')
  await main(page).getByRole('radio', { name: /^Something is missing/ }).check({ force: true })
  await expect(row(page, 'Questions about runs')).toBeVisible()
  await expect(row(page, 'Chat')).toHaveCount(0)
  await expect(page).toHaveURL(/show=missing/)
  await row(page, 'Questions about runs').getByRole('link', { name: 'Questions about runs' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Questions about runs' })).toBeVisible()
  await page.goBack()
  await expect(main(page).getByRole('radio', { name: /^Something is missing/ })).toBeChecked()
  await expect(row(page, 'Questions about runs').getByRole('link', { name: 'Questions about runs' })).toBeFocused()
  // the link to this page in the navigation shows the whole list again
  await search.fill('runs')
  await expect(page).toHaveURL(/search=runs/)
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'New parts' }).click()
  await expect(rows).toHaveCount(ALL + 1)
  await expect(search).toHaveValue('')
  await expect(main(page).getByRole('radio', { name: /^All/ })).toBeChecked()
  await search.focus()
  await walkTo(page, row(page, 'Limits').getByRole('button'))
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('Turn on “Limits”?')
  await page.keyboard.press('Escape')
  await expect(row(page, 'Limits').getByRole('button')).toBeFocused()
  // an address that somebody has typed
  await page.goto(`${bench.address}/areas/siding/new-parts/no-such-part?before=abc`)
  await expect(main(page)).toContainText('There is no part with this name.')
  await expect(main(page).getByRole('link', { name: 'All new parts' })).toBeVisible()
})

test('in a low window a long question begins with its first sentence, and whoever writes at once or has only the keyboard misses nothing', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'siding')
  await page.setViewportSize({ width: 1093, height: 500 })
  const why = dialog(page).getByLabel(WHY)
  const first = dialog(page).getByText('An agent works in a browser of its own')
  const long = row(page, 'Computers for agents').getByRole('button')
  await long.click()
  await expect(dialog(page)).toContainText('Data can leave your network:')
  await expect(first).toBeInViewport({ ratio: 1 })
  await expect(why).toBeFocused()
  // with the keyboard alone: back to the text, which the arrow keys scroll, and on to the field
  await page.keyboard.press('Shift+Tab')
  await expect(why).not.toBeFocused()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(first).not.toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Tab')
  await expect(why).toBeFocused()
  await expect(why).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(long).toBeFocused()
  // whoever knows the question writes at once, and sees it
  await page.keyboard.press('Enter')
  await expect(first).toBeInViewport({ ratio: 1 })
  await page.keyboard.type('We try it')
  await expect(why).toHaveValue('We try it')
  await expect(why).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  // what has room is seen whole
  await row(page, 'Short tours').getByRole('button').click()
  await expect(why).toBeFocused()
  await expect(why).toBeInViewport({ ratio: 1 })
})

test('who has no right to turn a part sees the page without buttons or not at all', async ({ browser, bench }) => {
  const area = 'siding'
  const auditor = await browser.newContext()
  const { page } = await open(bench, auditor, area, { name: 'Vera', roles: ['auditor'] })
  await expect(row(page, 'Chat')).toContainText('Off')
  await expect(main(page).getByRole('switch')).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: /Turn/ })).toHaveCount(0)
  await expectAccessible(page)
  const post = (context: BrowserContext, at = area) => context.request.post(`${bench.address}/api/v1/areas/${at}/new-parts`, { headers: { origin: new URL(bench.address).origin }, data: { parts: [{ part: 'chat', on: true, replaces: null }], reason: 'x' } })
  expect((await post(auditor)).status()).toBe(403)
  await auditor.close()
  for (const role of ['operator', 'approver', 'builder', 'employee']) {
    const context = await browser.newContext()
    const { page: theirs } = await open(bench, context, area, { name: 'Otto', roles: [role] })
    await expect(theirs.getByRole('main')).not.toContainText('Turning off deletes nothing')
    await expect(theirs.getByRole('link', { name: 'New parts', exact: true })).toHaveCount(0)
    expect([role, (await post(context)).status(), (await context.request.get(`${bench.address}/api/v1/areas/${area}/new-parts`)).status()]).toEqual([role, 403, 403])
    // another area is not there for them, and nothing of it is said
    expect((await post(context, 'junction')).status()).toBe(404)
    await context.close()
  }
})

test('where two people have to agree, one asks for it and another one says yes, also before something stops', async ({ context, browser, bench }) => {
  const area = 'junction'
  const { page } = await open(bench, context, area)
  const others = await browser.newContext()
  const { page: theirs } = await open(bench, others, area, { name: 'Max Müller' })
  await turnOn(page, 'Chat', 'For the help desk')
  await hears(page, 'It waits for a second administrator. Nothing has changed yet.')
  await expect(row(page, 'Chat')).toContainText('Waits for a second administrator')
  await expect(row(page, 'Chat').getByRole('button')).toHaveCount(0)
  const waits = (one: Page) => main(one).getByRole('region', { name: 'Waits for a second administrator' })
  await expect(waits(page)).toContainText(/Turn on “Chat”.*You asked for it on/s)
  await expect(waits(page).getByRole('button', { name: /^Agree/ })).toHaveCount(0)
  await expectAccessible(page)
  await theirs.reload()
  await expect(waits(theirs)).toContainText(/Adam Admin asked for it on .*Reason: For the help desk/s)
  await waits(theirs).getByRole('button', { name: 'Agree: Turn on “Chat”' }).click()
  await expect(dialog(theirs)).toContainText('Your name stands beside that of Adam Admin in the record.')
  await dialog(theirs).getByRole('button', { name: 'Agree now' }).click()
  await hears(theirs, 'You agreed. It holds within five seconds.')
  await expect(switchOf(theirs, 'Chat')).toBeChecked()
  await expect(history(theirs).getByRole('listitem').first()).toContainText('Max Müller agreed.')

  const { get, conversation } = await talking(bench, await browser.newContext(), 'When do you open?', { area })
  // what works with the part is still for as long as the dialog is open: else the page rightly asks to read it once more
  await expect.poll(async () => (await get(`conversations/${conversation}/messages`)).messages.length).toBe(2)
  await turnOff(theirs, 'Chat', 'Too early', '1 conversation is open')
  await page.reload()
  await waits(page).getByRole('button', { name: 'Agree: Turn off “Chat”' }).click()
  await expect(dialog(page)).toContainText('1 conversation is open')
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await waits(page).getByRole('button', { name: 'Refuse: Turn off “Chat”' }).click()
  await dialog(page).getByLabel(WHY).fill('They work with it')
  await dialog(page).getByRole('button', { name: 'Refuse now' }).click()
  await hears(page, 'It is refused. Everything stays as it is.')
  await expect(waits(page)).toHaveCount(0)
  await expect(switchOf(page, 'Chat')).toBeChecked()
  await others.close()
})

test('two turn the same part at the same moment, and more works with it than somebody has read: both hear what holds now', async ({ context, browser, bench }) => {
  const area = 'signalbox'
  const { page } = await open(bench, context, area)
  const others = await browser.newContext()
  const { page: theirs } = await open(bench, others, area, { name: 'Max Müller' })
  for (const [one, reason] of [[page, 'Mine'], [theirs, 'Theirs']] as const) {
    await row(one, 'Limits').getByRole('button').click()
    await dialog(one).getByLabel(WHY).fill(reason)
  }
  await dialog(page).getByRole('button', { name: 'Turn it on' }).click()
  await expect(switchOf(page, 'Limits')).toBeChecked()
  await dialog(theirs).getByRole('button', { name: 'Turn it on' }).click()
  // it is what both of them wanted: the page takes the button away and says how it is
  await expect(dialog(theirs)).toHaveCount(0)
  await expect(switchOf(theirs, 'Limits')).toBeChecked()
  await expect(history(theirs).getByRole('listitem')).toHaveCount(1)
  await expect(history(theirs)).toContainText('Mine')

  // somebody begins a conversation while another one reads that nothing works with it
  await turnOn(page, 'Chat')
  await switchOf(page, 'Chat').click()
  await expect(dialog(page)).toContainText('Nothing works with it at the moment.')
  await dialog(page).getByLabel(WHY).fill('Nobody needs it')
  const { get, conversation } = await talking(bench, await browser.newContext(), 'When do you open?', { area })
  // what works with the part is still for as long as the dialog is open: else the page rightly asks to read it once more
  await expect.poll(async () => (await get(`conversations/${conversation}/messages`)).messages.length).toBe(2)
  await dialog(page).getByRole('button', { name: 'Turn it off' }).click()
  await expect(dialog(page).getByRole('alert').last()).toContainText('More works with it now than before.')
  await expect(dialog(page)).toContainText('1 conversation is open')
  await expect(dialog(page).getByLabel(WHY)).toHaveValue('Nobody needs it')
  await dialog(page).getByRole('button', { name: 'Turn it off' }).click()
  await expect(row(page, 'Chat').getByRole('button', { name: 'Turn on … Chat' })).toBeVisible()
  await others.close()
})

test('an error, an answer after five seconds and an impatient person: what somebody has written stays, and it is done once', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'signalbox')
  await row(page, 'More for the memory').getByRole('button').click()
  await dialog(page).getByLabel(WHY).fill('It is <b>needed</b> 🗓️')
  const go = dialog(page).getByRole('button', { name: 'Turn it on' })
  const isTurn = (url: URL) => url.pathname.endsWith('/new-parts')
  const turned = (answer: (route: Route) => Promise<void>) => page.route(isTurn, (route) => (route.request().method() === 'POST' ? answer(route) : route.fallback()))

  await turned((route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something went wrong.', requestId: 'r-42' } } }))
  await go.click()
  await expect(dialog(page).getByRole('alert').last()).toContainText('r-42')
  await expect(dialog(page).getByLabel(WHY)).toHaveValue('It is <b>needed</b> 🗓️')
  await page.unroute(isTurn)

  let sent = 0
  await turned(async (route) => {
    sent++
    await new Promise((done) => setTimeout(done, 5000))
    await route.fallback()
  })
  await go.dblclick()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toContainText('Being sent…')
  await expect(switchOf(page, 'More for the memory')).toBeChecked({ timeout: 10_000 })
  expect(sent).toBe(1)
  await expect(history(page).getByRole('listitem').filter({ hasText: 'It is <b>needed</b> 🗓️' })).toHaveCount(1)
})

test('on a telephone, in German, in the dark and with a thousand changes everything has its place and comes quickly', { tag: '@speed' }, async ({ browser, browserName, bench }) => {
  const area = 'roundhouse'
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark' })
  const { page, id } = await open(bench, context, area, { name: 'Adam '.repeat(39).trim() })
  await bench.tell('turnedOften', { area, by: id, part: 'chat', count: 1000 })
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Neue Teile' })).toBeVisible()
  const changes = main(page).getByRole('region', { name: 'Wer Teile ein- und ausgeschaltet hat' })
  await expect(changes.getByRole('listitem')).toHaveCount(25)
  await expect(changes.getByRole('listitem').first()).toContainText('Chat: aus')
  await expect(changes.getByRole('listitem').first()).toContainText('Grund: Turn number 1000')
  // 640: as a window of 1280 at a zoom of 200 %
  for (const width of [640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
    await expectAccessible(page)
  }
  await main(page).getByRole('button', { name: 'Einschalten … Kanäle' }).click()
  await expect(dialog(page)).toContainText('Es baut auf „Chat“ auf, und das geht mit an.')
  await fits(page)
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await changes.getByRole('button', { name: 'Ältere' }).click()
  await expect(changes.getByRole('listitem').first()).toContainText('Grund: Turn number 975')
  await expect(changes.getByRole('heading')).toBeFocused()
  await changes.getByRole('button', { name: 'Die neuesten' }).click()
  await expect(changes.getByRole('listitem').first()).toContainText('Grund: Turn number 1000')

  // 19 of 20 openings of the page are there within a second
  const took: number[] = []
  for (let i = 0; i < 20; i++) {
    await page.goto(`${bench.address}/areas/${area}/overview`)
    const from = Date.now()
    await page.goto(`${bench.address}/areas/${area}/new-parts`)
    await seen(changes.getByRole('listitem').first())
    took.push(Date.now() - from)
  }
  const p95 = took.sort((one, other) => one - other)[18]!
  console.log(`new parts with 1,000 changes: ${p95} ms for 19 of 20 openings`)
  expect(p95).toBeLessThan(1000)
  await context.close()
})

test('an area that began with parts says so, and an administrator turns one of them off like any other', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'seedling')
  await expect(main(page)).toContainText(`${FROM_START} of ${ALL} on`)
  await expect(main(page)).toContainText('This area began with some of the parts.')
  const card = main(page).getByRole('region', { name: 'On from the start in a new area' })
  await expect(card).toContainText(`${FROM_START} parts need nothing and send nothing away: “A run for each line of a table”, “Changing settings”, “Finding runs”, “Limits”, “Overview of the changes”, “Reports of the use of agents”, “Schedules on a page”, and “Short tours”.`)
  await expect(card).toContainText(`This area began with ${FROM_START} parts.`)
  await expect(card).toContainText(`${FROM_START} of ${ALL} · Prepared. A new area does not begin with them yet.`)
  await expect(row(page, 'Short tours')).toContainText('On from the start')
  await expectAccessible(page)

  // whoever is faster than the list of what stands still hears that nothing has happened yet
  const isStops = (url: URL) => url.pathname.endsWith('/new-parts/tours/stops')
  let go = () => {}
  const waits = new Promise<void>((done) => void (go = done))
  await page.route(isStops, async (route) => { await waits; await route.continue() })
  await switchOf(page, 'Short tours').click()
  await dialog(page).getByLabel(WHY).fill('Enough for now')
  await dialog(page).getByRole('button', { name: 'Turn it off' }).click()
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'Nothing is switched off yet: what stands still with it is still being read.' })).toBeVisible()
  go()
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'Read what stands still, and press once more.' })).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Turn it off' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await page.unroute(isStops)
  await hears(page, '“Short tours” is off.')
  await expect(row(page, 'Short tours')).toContainText('Off since')
  await expect(main(page)).toContainText(`${FROM_START - 1} of ${ALL} on`)
  await page.reload()
  await expect(row(page, 'Short tours').getByRole('button', { name: 'Turn on … Short tours' })).toBeVisible()
  // what it began with stays what it began with
  await expect(card).toContainText(`This area began with ${FROM_START} parts.`)
})

test('in an area for tests somebody turns on every part that can go on, with one press and one reason', async ({ context, browser, bench }) => {
  const area = 'testbed'
  const { page } = await open(bench, context, area)
  await expect(main(page).getByRole('region', { name: 'On from the start in a new area' })).toContainText('In this area nothing went on by itself.')
  // one that somebody has turned on already is not in it
  await turnOn(page, 'Short tours')
  const all = main(page).getByRole('button', { name: 'All on, for this test area' })
  await all.click()
  await expect(dialog(page)).toContainText('Nobody does real work in this area. These go on: “A run for each line of a table”, “Addresses for events on a page”, “Alerts”, ')
  await expect(dialog(page)).not.toContainText('Short tours')
  const now = dialog(page).getByRole('button', { name: /^Turn on \d+ parts$/ })
  const count = Number(/\d+/.exec((await now.textContent())!)![0])
  expect(count).toBeGreaterThan(20)
  await expectAccessible(page)
  await now.click()
  await expect(dialog(page)).toContainText('Write a reason first.')
  await dialog(page).getByLabel(WHY).fill('We try an agent with everything')
  await now.dblclick()
  await hears(page, `${count} parts are on.`)
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page)).toContainText(`${count + 1} of ${ALL} on`)
  // nothing is left that it could turn on, so the button is gone, and the keyboard is at the heading
  await expect(all).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: 'New parts' })).toBeFocused()
  await expect(history(page)).toContainText('We try an agent with everything')
  // whoever may not turn a part does not see the button, and an area for real work has none for anybody
  const other = await browser.newContext()
  const { page: auditors } = await open(bench, other, area, { name: 'Aida', roles: ['auditor'] })
  await expect(main(auditors)).toContainText(`of ${ALL} on`)
  await expect(main(auditors).getByRole('button', { name: /^All on/ })).toHaveCount(0)
  await other.close()
  const real = await browser.newContext()
  const { page: work } = await open(bench, real, 'junction', { name: 'Adam Admin' })
  await expect(main(work)).toContainText(`of ${ALL} on`)
  await expect(main(work).getByRole('button', { name: /^All on/ })).toHaveCount(0)
  await real.close()
})
