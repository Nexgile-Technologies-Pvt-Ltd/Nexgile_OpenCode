/**
 * The page "Public agents" (#2177): an administrator opens an agent for people without an account, says anew what it may, closes it at once and sees how it
 * goes, while real visitors talk with it. What each of its buttons does when the network fails is in `buttons.e2e.ts`.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { looksRight } from './support/looks-right.ts'
import { answer, expect, fromNewNetwork, inWindow, opener, type Talk, test, type VisitorsBench, write } from './support/visitors.ts'

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')

/** Somebody of the company, with these roles in the area of the shop. */
async function inConsole(context: BrowserContext, bench: VisitorsBench, roles: string[], path = '/public-agents'): Promise<Page> {
  const { cookie } = await bench.tell('person', { name: 'Adam Admin', roles: { finance: roles } })
  await context.addCookies([cookie])
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance${path}`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  return page
}
/** A visitor in a browser of their own. */
async function visitor(page: Page): Promise<Page> {
  const context = await page.context().browser()!.newContext()
  await fromNewNetwork(context)
  return context.newPage()
}

/** Whoever asks the same again had no answer that helped. The agent says the same words again, so they must not end like a question of its own. */
async function askTwice(talk: Talk, text: string, answered = text): Promise<void> {
  for (const times of [1, 2]) {
    await write(talk, text)
    await expect(talk.locator('.turns .answer')).toHaveCount(times)
    await expect(answer(talk)).toHaveText(`You said: ${answered}`)
  }
}

test('an administrator opens an agent, and says first what is missing', async ({ context, bench }) => {
  await bench.tell('forget', { agent: 'bulbs' })
  const page = await inConsole(context, bench, ['administrator'])
  await main(page).getByRole('button', { name: 'Open an agent …' }).click()
  const form = dialog(page)
  await expect(form.getByText('All about bulbs (Help for the shop)')).toBeVisible()
  await form.getByRole('button', { name: 'Open it' }).click()
  // the first that is missing gets the keyboard, and the words beside it are its own
  const sites = form.getByLabel('Websites that may show the window')
  await expect(sites).toBeFocused()
  await expect(sites).toHaveAccessibleDescription(/Name at least one website\./)
  await sites.fill('shop')
  await form.getByLabel('Name in its address').fill('help')
  await form.getByLabel('US dollars in a day').fill('ten')
  await form.getByLabel('Reason, for the record').fill('People ask us about bulbs.')
  await form.getByRole('button', { name: 'Open it' }).click()
  await expect(form.getByText('shop is no website such as https://shop.example.')).toBeVisible()
  await expect(form.getByText('An amount such as 10.00.')).toBeVisible()
  await expectAccessible(page)
  await form.getByLabel('US dollars in a day').fill('1.500')
  await form.getByRole('button', { name: 'Open it' }).click()
  await expect(form.getByText('This can be read in two ways.')).toBeVisible()
  await sites.fill(`${bench.shop}\nhttps://*.lamps.example`)
  await form.getByLabel('US dollars in a day').fill('7,50')
  await form.getByRole('checkbox', { name: 'On a page of its own, with a link' }).check()
  await form.getByRole('button', { name: 'Open it' }).click()
  // only the Runtime knows that a name is taken, and nothing of the rest has to be written again
  await expect(form.getByLabel('Name in its address')).toBeFocused()
  await expect(form.getByText('Another agent of this area has this name already.')).toBeVisible()
  await expect(form.getByLabel('Reason, for the record')).toHaveValue('People ask us about bulbs.')
  await form.getByLabel('Name in its address').fill('bulbs-2027')
  await expect(form.getByText(`${bench.address}/talk/finance/bulbs-2027`)).toBeVisible()
  await form.getByRole('button', { name: 'Open it' }).click()

  // its own page has what the company needs next
  await expect(main(page).getByRole('heading', { level: 1, name: 'All about bulbs' })).toBeFocused()
  await expect(main(page).getByText('closes at 7.5 USD a day')).toBeVisible()
  await expect(main(page).getByText(`<script async src="${bench.address}/talk/finance/bulbs-2027/window.js"></script>`)).toBeVisible()
  await expect(main(page).getByText('Reason: People ask us about bulbs.')).toBeVisible()
  await expect(main(page).getByRole('listitem').filter({ hasText: 'https://*.lamps.example' })).toBeVisible()
  await looksRight(page)
  const link = main(page).getByRole('link', { name: 'Open the page' })
  const guest = await visitor(page)
  await guest.goto((await link.getAttribute('href'))!)
  await write(guest, 'Hello')
  await expect(answer(guest)).toHaveText(/You said: Hello/)
  // it is in the list now, and there is nothing left to open
  await main(page).getByRole('link', { name: 'Back to all public agents' }).click()
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(['All about bulbs', 'Help for the shop'])
  await expect(main(page).getByRole('button', { name: 'Open an agent …' })).toHaveCount(0)
  await guest.context().close()
  await bench.tell('forget', { agent: 'bulbs' })
})

test('how it goes stands there while people talk: talks, cost, who was refused, and what had no answer', async ({ context, bench }) => {
  await bench.tell('forget', { agent: 'bulbs' })
  await bench.open({ agent: 'bulbs', name: 'bulbs' })
  const guest = await visitor((await context.newPage()))
  await guest.goto(`${bench.shop}/lamps?names=bulbs`)
  await opener(guest, 'All about bulbs').click()
  const talk = inWindow(guest, 'All about bulbs')
  // what a model writes in HTML is read as it was meant (chat/markdown.ts), and what the visitor wrote stays as it is, here and in the list below
  await askTwice(talk, 'Tell me who repairs <b>old</b> lamps', 'Tell me who repairs old lamps')
  await expect(answer(talk).locator('strong')).toHaveText('old')
  await talk.getByRole('button', { name: 'Talk with a person' }).click()
  await talk.getByLabel('How can we reach you?').fill('nora@visitor.test')
  await talk.getByLabel('What is it about?').fill('An old lamp.')
  await talk.getByRole('button', { name: 'Send' }).click()
  await expect(talk.getByText(/^Your message is with the company\./)).toBeVisible()
  // a website that nobody has allowed, in another browser: this one has kept the script
  const other = await visitor(guest)
  await other.goto(`${bench.other}/lamps?names=bulbs`)
  await expect.poll(async () => (await bench.tell('list')).agents.find((one: { agent: string }) => one.agent === 'bulbs').refusedSites).toEqual([{ site: bench.other, times: 1 }])
  for (const one of [guest, other]) await one.context().close()
  await bench.tell('used', { agent: 'bulbs', usd: '2.1' })

  const page = await inConsole(context, bench, ['administrator', 'operator'])
  const card = main(page).getByRole('region', { name: 'All about bulbs' })
  await expect(card.getByText('1, of them 1 without an answer')).toBeVisible()
  await expect(card.getByText(/^2\.1\d of 10\.00 USD$/)).toBeVisible()
  await expect(card.getByText('1 website is not allowed')).toBeVisible()
  await expect(card.getByText('1 case in “Service”')).toBeVisible()
  await card.getByRole('link', { name: 'All about bulbs' }).click()
  await expect(main(page).getByText(`${bench.other}, 1 time`)).toBeVisible()
  const questions = main(page).getByRole('region', { name: 'Questions without an answer' })
  await expect(questions.getByText('The visitor asked the same once more.')).toBeVisible()
  // what somebody wrote is shown when it is asked for, as text
  await expect(questions.getByText('old')).toHaveCount(0)
  await questions.getByRole('listitem').filter({ hasText: 'The visitor asked the same once more.' }).getByRole('button', { name: /^Read it/ }).click()
  await expect(questions.getByText('Tell me who repairs <b>old</b> lamps', { exact: true })).toBeVisible()
  await expectAccessible(page)
  await bench.tell('forget', { agent: 'bulbs' })
})

test('whoever may not read talks sees that there is a question, and why they cannot read it', async ({ context, bench }) => {
  const guest = await visitor(await context.newPage())
  await guest.goto(`${bench.address}/talk/finance/help`)
  await askTwice(guest, 'Tell me who repairs lamps')
  await guest.context().close()
  const { agents } = await bench.tell('list')
  const page = await inConsole(context, bench, ['administrator'], `/public-agents/${agents.find((one: { agent: string }) => one.agent === 'help').id}`)
  const questions = main(page).getByRole('region', { name: 'Questions without an answer' })
  await questions.getByRole('button', { name: /^Read it/ }).first().click()
  await expect(questions.getByText(/^Nobody with your role may read talks in this area\./)).toBeVisible()
  await expect(questions.getByText('Tell me who repairs lamps')).toHaveCount(0)
})

test('what somebody else has changed in the meantime is not overwritten', async ({ context, bench }) => {
  const page = await inConsole(context, bench, ['administrator'])
  await main(page).getByRole('link', { name: 'Help for the shop' }).click()
  await main(page).getByRole('button', { name: /^Change …/ }).click()
  const form = dialog(page)
  await expect(form.getByLabel('Messages of one visitor in a day')).toHaveValue('200')
  await bench.open({ perVisitor: 77 })
  await form.getByLabel('Messages of one network in a day').fill('500')
  await form.getByLabel('Reason, for the record').fill('For a test')
  await form.getByRole('button', { name: 'Change it' }).click()
  await expect(form.getByText(/^Somebody has changed this in the meantime, so nothing was changed\./)).toBeVisible()
  await form.getByRole('button', { name: 'Go back' }).click()
  await expect(main(page).getByText('77 messages a day for a visitor')).toBeVisible()
  await expect(main(page).getByText('1,000 for a network')).toBeVisible()
  await main(page).getByRole('button', { name: /^Change …/ }).click()
  await expect(form.getByLabel('Messages of one visitor in a day')).toHaveValue('77')
  await form.getByLabel('Messages of one network in a day').fill('500')
  await form.getByLabel('Messages of all in a day').fill('4000')
  await form.getByLabel('Reason, for the record').fill('For a test')
  await form.getByRole('button', { name: 'Change it' }).click()
  await expect(main(page).getByText('500 for a network')).toBeVisible()
  await expect(main(page).getByText('4,000 for all together')).toBeVisible()
  await expect(main(page).getByText(/^Last changed by Adam Admin, /)).toBeVisible()
})

test('programs of others talk with an agent from the moment an administrator lets them, and no longer than that', async ({ context, bench }) => {
  await bench.tell('forget', { agent: 'bulbs' })
  await bench.open({ agent: 'bulbs', name: 'bulbs' })
  const page = await inConsole(context, bench, ['administrator'])
  const card = main(page).getByRole('region', { name: 'All about bulbs' })
  await expect(card.getByRole('listitem').filter({ hasText: 'A2A without a key: not chosen' })).toBeVisible()
  await card.getByRole('link', { name: 'All about bulbs' }).click()
  const at = `${bench.address}/talk/finance/bulbs/a2a`
  const cardOfAgent = async () => (await fetch(`${at}/.well-known/agent-card.json`)).status
  expect(await cardOfAgent()).toBe(404)

  const change = async (isOn: boolean) => {
    await main(page).getByRole('button', { name: /^Change …/ }).click()
    const door = dialog(page).getByRole('checkbox', { name: 'For programs of others, over A2A without a key' })
    await expect(door).toBeChecked({ checked: !isOn })
    await door.setChecked(isOn)
    await dialog(page).getByLabel('Reason, for the record').fill('For a test')
    if (isOn) await expectAccessible(page)
    await dialog(page).getByRole('button', { name: 'Change it' }).click()
    await expect(dialog(page)).toHaveCount(0)
  }
  await change(true)
  await expect(main(page).getByRole('listitem').filter({ hasText: 'A2A without a key ✓' })).toBeVisible()
  await expect(main(page).getByText(`${at}/.well-known/agent-card.json`)).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'How a program does it' })).toHaveAttribute('href', /public-agents\.md#for-programs-over-a2a$/)
  await looksRight(page)
  expect(await cardOfAgent()).toBe(200)
  const answered = await fetch(at, {
    method: 'POST', headers: { 'content-type': 'application/json', 'a2a-version': '1.0', 'x-forwarded-for': '198.51.100.77' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message: { messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [{ text: 'Hello from a program' }] } } }),
  })
  expect((await answered.json()).result.task).toMatchObject({ status: { state: 'TASK_STATE_COMPLETED' }, artifacts: [{ artifactId: 'answer', parts: [{ text: expect.stringContaining('You said: Hello from a program') }] }] })

  await change(false)
  await expect(main(page).getByText(`${at}/.well-known/agent-card.json`)).toHaveCount(0)
  expect(await cardOfAgent()).toBe(404)
  await bench.tell('forget', { agent: 'bulbs' })
})

test('closed at once: whoever talks reads it, and an administrator opens it again as it was', async ({ context, bench }) => {
  const guest = await visitor(await context.newPage())
  await guest.goto(`${bench.address}/talk/finance/help`)
  await write(guest, 'Hello')
  await expect(answer(guest)).toHaveText(/You said: Hello/)
  const page = await inConsole(context, bench, ['administrator'])
  const card = main(page).getByRole('region', { name: 'Help for the shop' })
  // nobody has to say why
  await card.getByRole('button', { name: 'Close now: Help for the shop' }).press('Enter')
  await dialog(page).getByRole('button', { name: 'Close it' }).press('Enter')
  await expect(card.getByText(/^Closed by Adam Admin, /)).toBeVisible()
  await expect(card.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(card.getByText('What it may use')).toHaveCount(0)
  await looksRight(page)
  await write(guest, 'Are you still there?')
  await expect(guest.getByRole('alert')).toContainText('This agent is not here any more.')
  await card.getByRole('button', { name: 'Open it again …: Help for the shop' }).click()
  await expect(dialog(page).getByLabel('Websites that may show the window')).toHaveValue(bench.shop)
  await dialog(page).getByLabel('Reason, for the record').fill('It was a mistake')
  await dialog(page).getByRole('button', { name: 'Open it' }).click()
  await expect(card.getByRole('button', { name: 'Close now: Help for the shop' })).toBeVisible()
  await guest.reload()
  await write(guest, 'And now?')
  await expect(answer(guest)).toHaveText(/You said: And now\?/)
  await guest.context().close()
})

test('operators and auditors see it, and open and close nothing. Others have no such page', async ({ browser, bench }) => {
  for (const role of ['operator', 'auditor', 'builder']) {
    const context = await browser.newContext()
    const page = await inConsole(context, bench, [role], '/overview')
    const link = page.getByRole('navigation').getByRole('link', { name: 'Public agents' })
    if (role === 'builder') await expect(link).toHaveCount(0)
    else {
      await link.click()
      await expect(main(page).getByRole('region', { name: 'Help for the shop' }).getByText('What it may use')).toBeVisible()
      await expect(main(page).getByRole('button')).toHaveCount(0)
      await main(page).getByRole('link', { name: 'Help for the shop' }).click()
      await expect(main(page).getByText('On your website')).toBeVisible()
      await expect(main(page).getByRole('button', { name: /Close now|Change/ })).toHaveCount(0)
    }
    await context.close()
  }
})

test('before anybody has opened one, the page says how it begins', async ({ context, bench }) => {
  for (const agent of ['bulbs', 'help']) await bench.tell('forget', { agent })
  const page = await inConsole(context, bench, ['administrator'])
  await expect(main(page).getByText('2 agents of this area are made for it. Open one with the button above.')).toBeVisible()
  await looksRight(page)
  await main(page).getByRole('button', { name: 'Open an agent …' }).click()
  await dialog(page).getByLabel('Agent', { exact: true }).selectOption({ label: 'Help for the shop (Help for the shop)' })
  await expect(dialog(page).getByLabel('Name in its address')).toHaveValue('help')
  await looksRight(page)
  await page.keyboard.press('Escape')
  await expect(main(page).getByRole('button', { name: 'Open an agent …' })).toBeFocused()
  // and where no package says so
  await page.route('**/api/v1/areas/finance/public-agents', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), choices: [] } })
  })
  await page.reload()
  await expect(main(page).getByText('No agent of this area is made for it yet: its package has to say so.')).toBeVisible()
  await expect(main(page).getByRole('button')).toHaveCount(0)
})

test('a thousand of them with long names, everything that can be wrong, and a search', async ({ context, bench }) => {
  const long = `Hilfe für ${'Donaudampfschifffahrts'.repeat(4)}gesellschaften <b>&amp;</b> \u202eShop`
  const page = await inConsole(context, bench, ['administrator'], '/overview')
  await page.route('**/api/v1/areas/finance/public-agents', async (route) => {
    const response = await route.fetch()
    const said = await response.json()
    const [one] = said.agents
    const agents = Array.from({ length: 1000 }, (_, at) => ({
      ...one, id: `${one.id.slice(0, -4)}${String(at).padStart(4, '0')}`, name: `help-${at}`, release: at === 3 ? null : { ...one.release, name: at === 0 ? long : `Help ${at}`, tools: one.release.tools.map((tool: object) => ({ ...tool, title: at === 0 ? long : 'Search' })) },
      sites: at === 0 ? [`https://${'a'.repeat(60)}.${'b'.repeat(60)}.example`] : at === 1 ? ['https://a.example', 'https://b.example'] : at === 3 ? ['https://gone.example'] : one.sites, state: at === 2 || at === 3 ? 'closed' : 'open', reason: long,
      troubles: at === 0 ? ['gone', 'not_public', 'release_revoked', 'stopped', 'no_mail', 'no_harm_check', 'few_at_once', 'plain_http', 'proxy_unsaid'] : [], atOnce: 1, forAll: 1_000_000, perNetwork: 100_000, dayUsd: '100000', kept: 1,
      today: { talks: 123_456, unanswered: 1_234, usd: '100000.5', counts: Object.fromEntries(['too_fast', 'limit', 'site', 'riddle', 'money', 'content', 'wrong', 'handed_over'].map((what) => [what, { count: 12_345, who: 1_234 }])) },
    }))
    await route.fulfill({ response, json: { ...said, agents } })
  })
  await page.getByRole('navigation').getByRole('link', { name: 'Public agents' }).click()
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveCount(20)
  await main(page).getByRole('button', { name: 'Show more, 980 are left' }).press('Enter')
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveCount(40)
  await expect(main(page).getByRole('heading', { level: 2 }).nth(20)).toBeFocused()
  const first = main(page).getByRole('region').first()
  await expect(first.getByText('A proxy stands in front of this Runtime')).toBeVisible()
  await expect(first.getByText('only 1 answer can be written at the same time')).toBeVisible()
  await expect(main(page).getByText('Window in 2 websites')).toBeVisible()
  await looksRight(page)
  // one that no release has any more cannot be opened again
  await main(page).getByRole('searchbox').fill('gone.example')
  await main(page).getByRole('searchbox').press('Enter')
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(['help-3'])
  await expect(main(page).getByText('No active release has it for people without an account')).toBeVisible()
  await expect(main(page).getByRole('button', { name: /help-3/ })).toHaveCount(0)
  await main(page).getByRole('searchbox').fill('help 777')
  await main(page).getByRole('searchbox').press('Enter')
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(['Help 777'])
  await main(page).getByRole('searchbox').fill('nobody has this')
  await main(page).getByRole('searchbox').press('Enter')
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveCount(0)
  await expect(main(page).getByText('No agent has this in its name or its websites.')).toBeVisible()
})

test('the same in German, and an agent that is not there', async ({ context, bench }) => {
  const page = await inConsole(context, bench, ['administrator', 'operator'])
  await page.getByLabel('Language').selectOption('de')
  await expect(main(page).getByRole('heading', { level: 1, name: 'Öffentliche Agenten' })).toBeVisible()
  await main(page).getByRole('button', { name: 'Agenten öffnen …' }).click()
  await looksRight(page)
  await page.keyboard.press('Escape')
  await main(page).getByRole('link', { name: /Laden|shop/ }).click()
  await expect(main(page).getByRole('button', { name: /^Jetzt schließen/ })).toBeVisible()
  await looksRight(page)
  await page.goto(`${bench.address}/areas/finance/public-agents/${crypto.randomUUID()}`)
  await expect(main(page).getByText('Diesen Agenten gibt es hier nicht.')).toBeVisible()
  await main(page).getByRole('link', { name: 'Zurück zu allen öffentlichen Agenten' }).click()
  await expect(main(page).getByRole('heading', { level: 1, name: 'Öffentliche Agenten' })).toBeFocused()
})
