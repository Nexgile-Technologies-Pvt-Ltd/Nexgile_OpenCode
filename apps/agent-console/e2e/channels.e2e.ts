/** The page "Channels" (CHN-1): where people talk with the agents of an area outside the Console, and who is who there. */
import type { Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { momentIn } from '../src/ui/time.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { saidIn } from './support/said.ts'

const region = (page: Page, name: string) => page.getByRole('main').getByRole('region', { name, exact: true })
const rows = (page: Page, name: string) => region(page, name).getByRole('listitem')
const ALL = 'The channels of this area'
const WHO = 'Who is who'
const OWN = 'Your own links'
const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString()
const somebody = async (bench: Bench, name: string, area: string): Promise<string> => (await bench.tell('person', { name, roles: { [area]: ['approver'] } })).id
/** No other test has written to a bot of `lagoon` under these names. */
const unique = (start: string): string => `${start}-${crypto.randomUUID().slice(0, 8)}`

test('an administrator sees how each channel is, who answers there, and who is who', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { lagoon: ['administrator'] })
  await bench.tell('channelIs', { area: 'lagoon', kind: 'telegram', fault: 'login' })
  const [mia, olivia, weber] = [unique('Mia M.'), unique('oowner'), unique('j.weber')]
  await bench.tell('channelPerson', { area: 'lagoon', kind: 'teams', name: mia, person: await somebody(bench, 'Mia Member', 'lagoon'), at: hoursAgo(2) })
  await bench.tell('channelPerson', { area: 'lagoon', kind: 'slack', name: olivia, person: await somebody(bench, 'Olivia Owner', 'lagoon'), at: hoursAgo(50) })
  await bench.tell('channelPerson', { area: 'lagoon', kind: 'teams', name: weber, at: hoursAgo(1) })
  await bench.tell('wrongEvent', { area: 'lagoon', kind: 'slack' })
  await page.goto(`${bench.address}/areas/lagoon/overview`)
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Channels' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Channels' })).toBeFocused()

  await expect(rows(page, ALL)).toHaveCount(3)
  const [teams, slack, telegram] = [0, 1, 2].map((n) => rows(page, ALL).nth(n)) as [ReturnType<typeof rows>, ReturnType<typeof rows>, ReturnType<typeof rows>]
  await expect(teams).toContainText('Microsoft Teams')
  await expect(teams).toContainText('Bot “Finance agents”, acme-dev')
  await expect(teams).toContainText('Works')
  await expect(teams).toContainText(/\d+ of \d+/)
  await expect(teams).toContainText('Help desk, Refunds')
  await expect(teams).toContainText(/hours? ago|minutes? ago|seconds? ago/)
  await expect(slack).toContainText(/1 message was refused, because it did not show who sent it\./)
  await expect(telegram).toContainText('The login of the bot is refused')
  await expect(telegram).toContainText('None yet')

  const row = (name: string) => rows(page, WHO).filter({ hasText: name })
  await expect(row(mia)).toContainText('(Microsoft Teams)')
  await expect(row(mia)).toContainText('Mia Member')
  await expect(row(mia)).toContainText('Linked')
  // by the clock of the area, and not of the browser
  const { links } = await (await page.request.get(`${bench.address}/api/v1/areas/lagoon/channel-links?${new URLSearchParams({ search: mia })}`)).json()
  await expect(row(mia)).toContainText(`Mia Member made this link on ${momentIn('en', Date.parse(links[0].linkedAt), 'Asia/Tokyo')}.`)
  await expect(row(olivia)).toContainText('(Slack)')
  await expect(row(weber)).toContainText('Nobody yet')
  await expect(row(weber)).toContainText('Gets no answers')
  await expect(row(weber).getByRole('button')).toHaveCount(0)
  await expect(rows(page, OWN)).toHaveCount(3)
  await expect(rows(page, OWN).first()).toContainText('Write anything to the bot there')
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
    await expectAccessible(page)
  }
})

test('a link is undone after a second look, with the keyboard alone, and the row says that nobody is linked', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { lagoon: ['administrator'] })
  const name = unique('ludo')
  await bench.tell('channelPerson', { area: 'lagoon', kind: 'slack', name, person: await somebody(bench, 'Ludo Leaves', 'lagoon') })
  await page.goto(`${bench.address}/areas/lagoon/channels`)
  const row = rows(page, WHO).filter({ hasText: name })
  const undo = row.getByRole('button', { name: `Undo the link of ${name} in Slack` })
  await undo.focus()
  await page.keyboard.press('Enter')
  await expect(row).toContainText(`${name} gets no answers in Slack any more, also none that are on their way.`)
  await expect(row.getByRole('button', { name: 'Undo the link', exact: true })).toBeFocused()
  await expectAccessible(page)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(undo).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(row.getByRole('button', { name: 'Undo the link', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(saidIn(region(page, WHO))).toContainText(`${name} gets no answers in Slack any more.`)
  await expect(region(page, WHO).getByRole('heading')).toBeFocused()
  await expect(row).toContainText('Nobody yet')
  await expect(row).toContainText('Gets no answers')
  await expect(row.getByRole('button')).toHaveCount(0)
})

test('in two tabs: whoever comes second is not told anything wrong', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { lagoon: ['administrator'] })
  const name = unique('twice')
  await bench.tell('channelPerson', { area: 'lagoon', kind: 'teams', name, person: await somebody(bench, 'Tess Twice', 'lagoon') })
  const other = await context.newPage()
  for (const one of [page, other]) {
    await one.goto(`${bench.address}/areas/lagoon/channels`)
    await rows(one, WHO).filter({ hasText: name }).getByRole('button').click()
  }
  for (const one of [page, other]) {
    await rows(one, WHO).filter({ hasText: name }).getByRole('button', { name: 'Undo the link', exact: true }).click()
    await expect(saidIn(region(one, WHO))).toContainText(`${name} gets no answers in Microsoft Teams any more.`)
  }
})

test('a test message: to whoever the bot knows, and otherwise what to do first', async ({ page, context, bench }) => {
  const { id } = await bench.signInAs(context, 'Otto Operator', { lagoon: ['operator'] })
  await page.goto(`${bench.address}/areas/lagoon/channels`)
  // an operator looks after the channels, and who is who is not for them
  await expect(region(page, WHO)).toHaveCount(0)
  const test = page.getByRole('button', { name: 'Send a test message in Microsoft Teams' })
  await test.click()
  await expect(rows(page, ALL).first()).toContainText('The bot does not know you in Microsoft Teams yet. Write to it there first')
  await expectAccessible(page)
  const link = await bench.tell('channelPerson', { area: 'lagoon', kind: 'teams', name: 'otto', person: id })
  await test.click()
  await expect(rows(page, ALL).first()).toContainText('The message is on its way to you.')
  await expect.poll(async () => (await bench.tell('channelSays', { area: 'lagoon', kind: 'teams', link: link.id })).texts).toEqual(['This is a test message of the area Lagoon. Otto Operator has sent it from the Console.'])
  await page.reload()
  await expect(rows(page, OWN).first()).toContainText('Linked as otto since')
})

test('an approver sees and undoes their own link alone; whoever has only a role of a package does too', async ({ page, context, bench }) => {
  for (const role of ['approver', 'shop-lead']) {
    const { id } = await bench.signInAs(context, 'Paul', { lagoon: [role] })
    await bench.tell('channelPerson', { area: 'lagoon', kind: 'slack', name: 'paul.p', person: id })
    await page.goto(`${bench.address}/areas/lagoon/channels`)
    await expect(rows(page, OWN).nth(1)).toContainText('Linked as paul.p since')
    await expect(page.getByRole('main').getByRole('region')).toHaveCount(1)
    await page.getByRole('button', { name: 'Undo your link in Slack' }).click()
    await expect(rows(page, OWN).nth(1)).toContainText('You get no answers in Slack any more, also none that are on their way.')
    await page.getByRole('button', { name: 'Undo the link', exact: true }).click()
    await expect(saidIn(region(page, OWN))).toContainText('Your link in Slack is undone.')
    await expect(rows(page, OWN).nth(1)).toContainText('You are not linked yet.')
    // what the page does not show, its route refuses
    for (const path of ['channels', 'channel-links']) expect((await page.request.get(`${bench.address}/api/v1/areas/lagoon/${path}`)).status()).toBe(403)
    expect((await page.request.get(`${bench.address}/api/v1/areas/atoll/my-channel-links`)).status()).toBe(404)
  }
})

test('an auditor sees everything and changes nothing', async ({ page, context, bench }) => {
  const name = unique('ada')
  await bench.tell('channelPerson', { area: 'lagoon', kind: 'slack', name, person: await somebody(bench, 'Ada', 'lagoon') })
  await bench.signInAs(context, 'Rita Auditor', { lagoon: ['auditor'] })
  await page.goto(`${bench.address}/areas/lagoon/channels`)
  await expect(rows(page, WHO).filter({ hasText: name })).toContainText('Linked')
  await expect(rows(page, ALL)).toHaveCount(3)
  await expect(region(page, WHO).getByRole('button')).toHaveCount(0)
  await expect(region(page, ALL).getByRole('button')).toHaveCount(0)
})

test('among a thousand people, somebody is found by name and by state, in less than a second', { tag: '@speed' }, async ({ page, context, bench }) => {
  await bench.tell('crowd', { area: 'atoll', people: 60 })
  await bench.tell('channelCrowd', { area: 'atoll', kind: 'teams', count: 1000, linked: 60 })
  await bench.signInAs(context, 'Adam Admin', { atoll: ['administrator'] })
  const took: number[] = []
  for (let n = 0; n < 10; n++) {
    const began = Date.now()
    await page.goto(`${bench.address}/areas/atoll/channels`)
    await expect(rows(page, WHO)).toHaveCount(50)
    took.push(Date.now() - began)
  }
  console.log(`[CHN-1] the page with 1,000 people: ${took.toSorted((a, b) => a - b).join(', ')} ms`)
  expect(took.toSorted((a, b) => a - b)[8]).toBeLessThan(1000)
  // other tests of this installation may have people there too
  await expect(rows(page, ALL)).toContainText(/60 of \d\d(?!\d)/)
  await expect(rows(page, WHO).first()).toContainText('person.1000')
  const search = region(page, WHO).getByRole('searchbox', { name: 'Name or address' })
  await search.fill(' PERSON.0007 ')
  await page.keyboard.press('Enter')
  await expect(rows(page, WHO)).toHaveCount(1)
  await expect(rows(page, WHO)).toContainText('Person 0007')
  await expect(search).toBeFocused()
  await search.fill('')
  await region(page, WHO).getByRole('combobox', { name: 'Which ones' }).selectOption('Linked')
  await region(page, WHO).getByRole('button', { name: 'Find' }).click()
  await expect(rows(page, WHO).first()).toContainText('person.0060')
  await region(page, WHO).getByRole('button', { name: 'The next ones' }).click()
  await expect(rows(page, WHO)).toHaveCount(10)
  await expect(region(page, WHO).getByRole('heading')).toBeFocused()
  await page.reload()
  await expect(rows(page, WHO)).toHaveCount(10)
  await page.goBack()
  await expect(rows(page, WHO)).toHaveCount(50)
  await page.goBack()
  await expect(search).toHaveValue('PERSON.0007')
  await search.fill('nobody at all')
  await page.keyboard.press('Enter')
  await expect(region(page, WHO)).toContainText('Nobody fits.')
  await expectAccessible(page)
})

test('names of 200 letters, with signs of another direction and of HTML, stand there as they are, and nothing overlaps', async ({ page, context, bench }) => {
  const id = unique('x')
  const names = [`<b>${id}</b> "Zoë" & Söhne 🎈`, `${id} مرحبا بالعالم`, `${id}${'w'.repeat(180)}`, `${id} \u202Egnp.exe`]
  for (const name of names) await bench.tell('channelPerson', { area: 'lagoon', kind: 'teams', name, person: await somebody(bench, name, 'lagoon') })
  await bench.signInAs(context, 'Adam Admin', { lagoon: ['administrator'] })
  await page.goto(`${bench.address}/areas/lagoon/channels?who=${id}`)
  await expect(rows(page, WHO)).toHaveCount(4)
  for (const name of names.slice(0, 3)) await expect(region(page, WHO).getByText(inItsPlace(name), { exact: true }).first()).toBeVisible()
  await expect(region(page, WHO)).toContainText('[U+202E]gnp.exe')
  for (const width of [1280, 1024, 700, 640, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
    expect(await rows(page, WHO).evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).length)).toBe(0)
  }
})

test('without a channel the page says what one is for, and where channels are off there is no page', async ({ page, context, bench }) => {
  await bench.asWritten('finance')
  await bench.signInAs(context, 'Adam Admin', { geyser: ['administrator'], finance: ['administrator'] })
  await page.goto(`${bench.address}/areas/geyser/channels`)
  await expect(region(page, ALL)).toContainText('This area has no channel yet.')
  await expect(region(page, WHO)).toContainText('Nobody has written to a bot of this area yet.')
  await expectAccessible(page)
  await page.goto(`${bench.address}/areas/finance/overview`)
  const pages = page.getByRole('navigation', { name: 'Pages' })
  await expect(pages.getByRole('link', { name: 'People and keys' })).toBeVisible()
  await expect(pages.getByRole('link', { name: 'Channels' })).toHaveCount(0)
  await page.goto(`${bench.address}/areas/finance/channels`)
  await expect(page.getByRole('main')).toContainText('There is no such page')
})

test('while the Runtime does not answer or answers slowly, the page says so', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { lagoon: ['administrator'] })
  await page.route('**/channel*', async (route) => {
    await new Promise((done) => setTimeout(done, 1500))
    await route.continue()
  })
  await page.goto(`${bench.address}/areas/lagoon/channels`)
  await expect(page.getByRole('main').getByText('Loading').first()).toBeVisible()
  await expect(rows(page, ALL)).toHaveCount(3)
  await page.unroute('**/channel*')
  await page.route('**/areas/lagoon/channels', (route) => (route.request().resourceType() === 'fetch' ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r-7' } } }) : route.continue()))
  await page.reload()
  await expect(region(page, ALL).getByRole('alert')).toContainText('r-7')
  // the other parts of the page stand there all the same
  await expect(rows(page, OWN)).toHaveCount(3)
})

test('the whole way: Linda writes, signs in with the link, sees both names, writes the number, and is answered', async ({ page, bench }) => {
  const id = crypto.randomUUID()
  const chat = async (text: string) => bench.tell('writes', { area: 'lagoon', kind: 'slack', id, name: 'linda.l', text })
  const says = async (count: number): Promise<string> => {
    await expect.poll(async () => (await bench.tell('channelSays', { area: 'lagoon', kind: 'slack', link: id })).texts.length).toBe(count)
    return (await bench.tell('channelSays', { area: 'lagoon', kind: 'slack', link: id })).texts.at(-1)
  }
  await chat('What is open for ACME?')
  expect(await says(1)).toContain('First we have to know who you are.')
  const { link } = await bench.tell('channelSays', { area: 'lagoon', kind: 'slack', link: id })
  await page.goto(link)
  // the made-up service of the company lists its people
  await page.getByText('linda@acme.test').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Is this you?' })).toBeVisible()
  await expect(page.getByText('linda.l')).toBeVisible()
  await expect(page.getByText('Linda Lagoon')).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/chn1-link.png` })
  await page.getByRole('button', { name: 'Yes, link both' }).focus()
  await page.keyboard.press('Enter')
  const code = page.getByText(/^\d{3} \d{3}$/)
  await expect(code).toBeVisible()
  await expectAccessible(page)
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/chn1-number.png` })
  await chat(await code.innerText())
  // nobody asks a second time: the question from before the sign-in is answered
  expect(await says(3)).toContain('Who should answer?')
  expect((await bench.tell('channelSays', { area: 'lagoon', kind: 'slack', link: id })).texts[1]).toBe('You are linked with the account of Linda Lagoon. I am looking at your question now.')
  await chat('1')
  expect(await says(4)).toBe('About "What is open for ACME?"')
  await page.goto(`${bench.address}/areas/lagoon/channels`)
  await expect(rows(page, OWN).nth(1)).toContainText('Linked as linda.l since')
  // back to the page of the link, or a reload of it: it is over
  await page.goto(link)
  await expect(page.getByRole('heading', { level: 1, name: 'This link does not work any more' })).toBeVisible()
  await expectAccessible(page)
})

test('in German', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { lagoon: ['administrator'] })
  const name = unique('mia')
  await bench.tell('channelPerson', { area: 'lagoon', kind: 'teams', name, person: await somebody(bench, 'Mia Member', 'lagoon') })
  await page.goto(`${bench.address}/areas/lagoon/channels`)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kanäle')
  const row = page.getByRole('region', { name: 'Wer ist wer' }).getByRole('listitem').filter({ hasText: name })
  await expect(row).toContainText('Mia Member hat diese Verknüpfung am')
  // whoever may change a channel sends it from its settings, and an operator from the list
  await bench.signInAs(context, 'Otto Operator', { lagoon: ['operator'] })
  await page.reload()
  await page.getByRole('button', { name: 'Testnachricht in Slack senden' }).click()
  await expect(page.getByText('Der Bot kennt Sie in Slack noch nicht.').first()).toBeVisible()
  await page.setViewportSize({ width: 320, height: 700 })
  await fits(page)
})
