/**
 * The walk of "Studio without gaps" (FIN-1, #2087): the IT service of a company gives its people an agent that answers from its own guides, opens tickets and orders devices, on their page
 * and in Teams. Everything is done on the pages of the Console, by the people whose work it is.
 *
 * It begins with the signed release: how the ready project "Help desk to talk with" becomes one in Studio is tested in `apps/web/e2e/studio`. Microsoft, the help site, the service desk and
 * the model are made up (`infra/acceptance/help-desk.ts`); the Runtime is the real program with a database of its own.
 *
 *   bun run test:e2e -- e2e/walk-help-desk.e2e.ts          in apps/agent-console, after `bun run build`
 */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Company, expect, type Person, REPOSITORY, type Step, test } from './support/company.ts'
import { settled } from './support/settled.ts'

test.use({ actionTimeout: 20_000, helpDesk: true })

const AREA = '/areas/it-service', BASE = `${AREA}/knowledge-bases/help-desk`
const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
/** The guide in SharePoint that is corrected, and later taken away from everybody but its owner. */
const GUIDE = 'Guides/Laptops/A lost laptop.md', TITLE = 'A lost laptop'
const lockedWithin = (minutes: number): string => `# ${TITLE}\n\nCall the IT service at once, also at night. It locks the laptop within ${minutes} minutes.\n\nA new one is there after two working days.\n`

/** What Mia writes and reads: in the one test in English on a phone, in the other one in German with the keyboard alone. */
const WORDS = {
  en: {
    lost: 'I have lost my laptop. What do I do?', guide: 'The guide "A lost laptop" says:', orders: 'Shall I order a new laptop for you?', stolen: 'I need a new laptop, mine was stolen.', ordered: 'The IT lead has agreed. The new laptop is ordered:',
    guests: 'How does a guest get into the wireless network?', guestsAnswer: 'A guest gets a word', printer: 'The coffee machine on floor 2 is broken', offers: 'Shall I open a ticket for you?', yes: 'yes', opened: 'Your ticket is open:', nothing: 'The guides say nothing about this.', nobody: 'There is no agent for you yet',
  },
  de: {
    lost: 'Ich habe meinen Laptop verloren. Was mache ich?', guide: 'In der Anleitung „A lost laptop“ steht:', orders: 'Soll ich ein neues Gerät für Sie bestellen?', stolen: 'Ich brauche einen neuen Laptop, meiner ist gestohlen.', ordered: 'Die Leitung der IT hat zugestimmt. Das neue Gerät ist bestellt:',
    guests: 'Wie kommt ein Gast in das WLAN?', guestsAnswer: 'A guest gets a word', printer: 'Die Kaffeemaschine im zweiten Stock ist kaputt', offers: 'Soll ich ein Ticket für Sie öffnen?', yes: 'ja', opened: 'Ihr Ticket ist offen:', nothing: 'Dazu steht nichts in den Anleitungen.', nobody: 'Es gibt noch keinen Agenten für Sie',
  },
} as const

const main = (page: Page): Locator => page.getByRole('main')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const button = (page: Page, name: string | RegExp): Locator => main(page).getByRole('button', { name })
/** What the page says aloud after a press. */
const said = (page: Page, words: string | RegExp): Promise<void> => expect(page.getByRole('status').filter({ hasText: words }).first()).toBeAttached({ timeout: 30_000 })

type Way = 'on a phone' | 'in German, with the keyboard alone, on a slow line'
for (const way of ['on a phone', 'in German, with the keyboard alone, on a slow line'] as const) test(`an IT service gives its people a help desk to talk with, ${way}`, ({ browser, company, step }) => walk({ browser, company, step, way }))

async function walk({ browser, company, step, way }: { browser: Browser; company: Company; step: Step; way: Way }): Promise<void> {
  test.setTimeout(8 * 60_000)
  const isPhone = way === 'on a phone'
  company.isSlow = !isPhone
  const words = WORDS[isPhone ? 'en' : 'de']
  const { world } = company
  const at = (path: string): string => `${world.address}${path}`

  const release = await step('An engineer', 'tests the package of the ready project and signs it', () => signed(company))
  await step('Olivia, administrator', 'trusts the key and starts the Runtime', () => company.tell('start', { publicKey: readFileSync(join(world.folder, 'engineer.pem.pub'), 'utf8') }))
  const [olivia, adam] = await step('Olivia and Adam', 'sign in', async () => [await company.signIn(browser, 'Olivia Owner'), await company.signIn(browser, 'Adam Admin')] as const)
  const mia = await step('Mia, employee', 'signs in, and there is no agent for them yet', async () => {
    const person = await company.signIn(browser, 'Mia Member', isPhone ? PHONE : { locale: 'de-DE' })
    await expect(person.page.getByRole('heading', { level: 1, name: words.nobody })).toBeVisible()
    return person
  })

  const pageOfRelease = await step('Adam, administrator', 'installs the release, and the page says what is missing', async () => {
    const { page } = adam
    await page.goto(at(`${AREA}/releases`))
    const install = main(page).getByRole('region', { name: 'Install a release from a file' })
    await install.getByLabel('A signed release, such as').setInputFiles(release)
    await settled(page)
    await install.getByRole('button', { name: 'Install' }).click()
    await install.getByRole('link', { name: 'See what is different, and activate it' }).click()
    await expect(main(page)).toContainText('The area has no knowledge base “help-desk”.')
    await expectAccessible(page)
    const here = page.url()
    await main(page).getByRole('link', { name: 'Make the knowledge base “help-desk”' }).click()
    return here
  })
  await step('Adam, administrator', 'makes the knowledge base for the people who will ask, from a folder of SharePoint and a website', async () => {
    const { page } = adam
    await expect(dialog(page)).toContainText('so they may search in it: employee.')
    await settled(page)
    await dialog(page).getByRole('button', { name: 'Make it' }).click()
    await page.waitForURL(at(BASE))
    await page.goto(at(`${BASE}/sources`))
    await main(page).getByRole('link', { name: 'Add a source' }).last().click()
    await main(page).getByRole('radio', { name: /^SharePoint/ }).check()
    const tree = main(page).getByRole('tree')
    for (const name of ['IT Service', 'Documents']) await tree.getByRole('treeitem', { name }).last().locator('[data-door]').click()
    await tree.getByRole('treeitem', { name: 'Guides' }).last().click()
    await expect(main(page)).toContainText('Chosen: IT Service / Documents / Guides')
    await expect(main(page).getByRole('radio', { name: 'As in SharePoint' })).toBeChecked()
    await button(page, 'Add and read it').click()
    await said(page, 'The source is added, and SharePoint is being read now.')
    await main(page).getByRole('link', { name: 'Add a source' }).last().click()
    await main(page).getByRole('radio', { name: /^A website/ }).check()
    await main(page).getByLabel('Address of the website').fill(world.helpDesk!.website)
    await main(page).getByLabel('Pages to take').fill('/guides/*')
    await button(page, 'Add and read it').click()
    await said(page, 'The website is added and is being read now.')
    await expect.poll(async () => (await adam.call('GET', `${BASE}/sources`)).sources.map((one: any) => [one.kind, one.open === null, one.last?.state]).sort(), { timeout: 90_000 }).toEqual([['sharepoint', true, 'done'], ['website', true, 'done']])
    await page.goto(at(`${AREA}/knowledge-bases`))
    await expect(main(page).getByRole('row').filter({ hasText: 'Help desk' })).toContainText(/SharePoint.*Website/)
  })
  await step('Adam, operator', 'activates the release, now that nothing is missing', async () => {
    const { page } = adam
    await page.goto(pageOfRelease)
    await expect(main(page)).not.toContainText('has no knowledge base')
    await button(page, /^Activate /).click()
    await dialog(page).getByRole('textbox').first().fill('The first version')
    await dialog(page).getByRole('button', { name: 'Activate now' }).click()
    await said(page, 'is active now')
  })
  await step('Olivia, administrator', 'says who answers for the agent', async () => {
    const { page } = olivia
    await page.goto(at(`${AREA}/access`))
    await main(page).getByRole('button', { name: /^Give access to “/ }).click()
    const form = main(page).getByRole('form', { name: /^Who answers for “/ })
    await form.getByLabel('Who answers for it?').selectOption({ label: 'Adam Admin (admin@acme.test)' })
    await settled(page)
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(form).toHaveCount(0)
  })

  // ── The chat ──────────────────────────────────────────────────────────────────────────

  const messages = main(mia.page).getByRole('list', { name: /^(Messages|Nachrichten)$/ })
  const write = async (text: string): Promise<void> => {
    const { page } = mia
    const field = page.getByRole('textbox', { name: /^(Write to|An .* schreiben)/ })
    if (isPhone) {
      await field.fill(text)
      return page.getByRole('button', { name: 'Send', exact: true }).click()
    }
    await field.focus()
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
  }
  /** The newest message with these words. */
  const answered = async (part: string): Promise<Locator> => {
    const last = messages.getByRole('listitem').filter({ hasText: part }).last()
    await expect(last).toBeVisible({ timeout: 45_000 })
    return last
  }
  /** Presses a button as this person does it. */
  const press = async (one: Locator): Promise<void> => {
    if (isPhone) return one.click()
    await one.focus()
    await mia.page.keyboard.press('Enter')
  }
  /** The conversation in which the guide was asked for first. */
  let talk = ''
  const desk = async (): Promise<{ tickets: string[]; orders: string[] }> => {
    const { servicely } = (await (await fetch(`${world.business}/_dev/state`)).json()) as { servicely: { tables: Record<string, Array<{ short_description: string }>> } }
    const of = (table: string): string[] => (servicely.tables[table] ?? []).map((one) => one.short_description)
    return { tickets: of('incident').filter((one) => /coffee|Kaffee/.test(one)), orders: of('sc_request').filter((one) => one.startsWith('A new ')) }
  }

  await step('Mia, employee', 'asks about a lost laptop, and reads where the answer stands', async () => {
    const { page } = mia
    await page.goto(at('/'))
    await expect(page.getByRole('heading', { level: 1, name: 'Help desk' })).toBeVisible()
    await write(words.lost)
    const answer = await answered(words.guide)
    await expect(answer).toContainText('within 15 minutes')
    await expect(answer).toContainText(words.orders)
    await press(answer.getByRole('button', { name: /^(Source|Quelle) 1/ }).first())
    const source = page.getByRole(isPhone ? 'dialog' : 'complementary', { name: TITLE })
    await expect(source).toContainText('It locks the laptop within 15 minutes.')
    await expectAccessible(page)
    await page.keyboard.press('Escape')
    talk = page.url()
  })
  await step('Mia, employee', 'asks what no guide says, and opens a ticket with their own yes', async () => {
    await write(words.printer)
    await answered(words.offers)
    await write(words.yes)
    const yes = messages.getByRole('button', { name: /^(Yes, do it|Ja, ausführen)/ }).last()
    await expect(yes).toBeVisible({ timeout: 45_000 })
    // the words of the agent are not a ticket: only the press of the person makes it
    expect((await desk()).tickets).toEqual([])
    await settled(mia.page)
    await press(yes)
    await answered(words.opened)
    expect((await desk()).tickets).toHaveLength(1)
  })
  await step('Mia, employee', 'writes while the model is away, and is answered once it is there again', async () => {
    await company.tell('model', { isThere: false })
    await write(words.guests)
    // nothing is lost, and nobody has to send it again
    await expect(messages.getByRole('listitem').last()).toContainText(/Is at work…|Arbeitet …/)
    await mia.page.waitForTimeout(3_000)
    await company.tell('model', { isThere: true })
    await answered(words.guestsAnswer)
  })
  await step('Mia, employee', 'needs a new laptop, and the order waits for the lead of the IT', async () => {
    await write(words.stolen)
    await expect(messages.getByRole('listitem').filter({ hasText: /(Waits for|Wartet auf) .it lead/ }).last()).toBeVisible({ timeout: 45_000 })
    // whoever asks for it cannot say yes to it
    await expect(messages.getByRole('button', { name: /^(Yes, do it|Ja, ausführen)/ })).toHaveCount(0)
    expect((await desk()).orders).toEqual([])
  })
  await step('The operator', 'starts the Runtime anew while the order waits', async () => {
    await company.tell('stop')
    await company.tell('start')
  })
  await step('Olivia, IT lead', 'finds the order in the Inbox and says yes', async () => {
    const { page } = olivia
    await page.goto(at(`${AREA}/inbox`))
    await main(page).getByRole('listitem').filter({ hasText: 'Order a device' }).getByRole('link').first().click()
    await expect(main(page)).toContainText('laptop')
    await settled(page)
    await main(page).getByRole('button', { name: /^Order a device/ }).click()
    await answered(words.ordered)
    expect((await desk()).orders).toHaveLength(1)
  })

  // ── In Teams ──────────────────────────────────────────────────────────────────────────

  const { bot } = world.helpDesk!
  interface Shown { id: string; words: string; buttons: string[]; links: string[] }
  const inTeams = async (person: string): Promise<Shown[]> => (await company.tell('inTeams', { person })).shown
  /** The newest message of the bot to this person has these words. */
  const botSays = async (person: string, part: string): Promise<Shown> => {
    await expect.poll(async () => (await inTeams(person)).at(-1)?.words ?? '', { timeout: 45_000 }).toContain(part)
    return (await inTeams(person)).at(-1)!
  }
  await step('Adam, administrator', 'connects the bot in Teams on the page Channels', async () => {
    const { page } = adam
    await page.goto(at(`${AREA}/channels`))
    await main(page).getByRole('link', { name: 'Add a channel' }).click()
    await main(page).getByRole('link', { name: 'Add Microsoft Teams' }).click()
    const adds = main(page).getByRole('region', { name: 'Add Microsoft Teams', exact: true })
    await expect(adds).toContainText(at('/api/v1/channels/teams/it-service'))
    await settled(page)
    await adds.getByLabel('Microsoft App ID').fill(bot.appId)
    await adds.getByLabel('Tenant').fill(bot.tenant)
    await adds.getByLabel('Name of the bot').fill('Help desk')
    await adds.getByLabel('Secret of the bot, never shown again').fill(bot.secret)
    await adds.getByRole('checkbox', { name: /^Help desk/ }).check()
    await adds.getByRole('radio', { name: 'All of them' }).check()
    await adds.getByLabel('Also what cannot be undone').click()
    await adds.getByRole('button', { name: 'Add it', exact: true }).click()
    await dialog(page).getByLabel('Reason, for the record').fill('Our people write in Teams')
    await dialog(page).getByRole('button', { name: 'Add it', exact: true }).click()
    await expect(main(page).getByRole('region', { name: 'The channels of this area' }).getByRole('listitem')).toContainText('Works', { timeout: 30_000 })
    await company.tell('nameTheTeamsBot')
  })
  const links = async (person: string, name: string, { page }: Person): Promise<void> => {
    await company.tell('say', { person, text: 'Hello' })
    const { links: [link] } = await botSays(person, 'First we have to know who you are.')
    await page.goto(link!)
    // the company says once more who sits there: the account of the browser alone does not link anybody
    await page.waitForURL((url) => url.href.startsWith(world.signIn))
    await page.getByRole('button', { name }).click()
    await expect(page.getByRole('heading', { level: 1, name: /^(Is this you\?|Sind Sie das\?)/ })).toBeVisible()
    await page.waitForTimeout(800)
    await page.getByRole('button', { name: /^(Yes, link both|Ja, beides verknüpfen)/ }).click()
    await company.tell('say', { person, text: await page.getByText(/^\d{3} \d{3}$/).innerText() })
    await expect.poll(async () => (await inTeams(person)).map((one) => one.words).join(' '), { timeout: 30_000 }).toContain('You are linked with the account of')
  }
  await step('Mia and Olivia', 'link their accounts in Teams with a link and a number', async () => {
    await links('mia', 'Mia Member', mia)
    await links('olivia', 'Olivia Owner', olivia)
  })
  await step('Mia, employee', 'asks in Teams, and orders a phone there', async () => {
    await company.tell('say', { person: 'mia', text: WORDS.en.lost })
    await botSays('mia', 'It locks the laptop within 15 minutes.')
    await company.tell('say', { person: 'mia', text: 'I need a new phone, mine was stolen.' })
    expect((await desk()).orders).toHaveLength(1)
  })
  await step('Olivia, IT lead', 'says yes on the card in Teams, and Mia hears of it there', async () => {
    const card = await botSays('olivia', 'Order a device')
    expect(card.words).toContain('A conversation with an agent')
    expect(card.words).toContain('phone')
    await company.tell('pressInTeams', { person: 'olivia', id: card.id, button: card.buttons.find((one) => /^Yes/.test(one))! })
    await botSays('mia', 'The IT lead has agreed. The new phone is ordered:')
    expect((await desk()).orders).toHaveLength(2)
  })
  await step('Mia, employee', 'orders a screen in Teams, which is away when Olivia says yes in the Inbox, and hears of it later', async () => {
    await company.tell('say', { person: 'mia', text: 'I need a new screen, mine is broken for good.' })
    await botSays('olivia', 'screen')
    await company.tell('teams', { isThere: false })
    const { page } = olivia
    await page.goto(at(`${AREA}/inbox`))
    await main(page).getByRole('listitem').filter({ hasText: 'Order a device' }).getByRole('link').first().click()
    await settled(page)
    await main(page).getByRole('button', { name: /^Order a device/ }).click()
    await expect.poll(async () => (await desk()).orders.length, { timeout: 45_000 }).toBe(3)
    await company.tell('teams', { isThere: true })
    await botSays('mia', 'The new screen is ordered:')
  })

  // ── The guides change ─────────────────────────────────────────────────────────────────

  /** Adam opens the source and has it read now, on its page. */
  const readNow = async (): Promise<void> => {
    const { page } = adam
    await page.goto(at(`${BASE}/sources`))
    await main(page).getByRole('link', { name: /^Settings: IT Service/ }).click()
    await expect(button(page, /^Read now/)).toBeEnabled()
    const before = (await adam.call('GET', `${BASE}/sources`)).sources.find((one: any) => one.kind === 'sharepoint').last.number
    await settled(page)
    await button(page, /^Read now/).click()
    await expect.poll(async () => { const { last, open } = (await adam.call('GET', `${BASE}/sources`)).sources.find((one: any) => one.kind === 'sharepoint'); return open === null && last.number > before ? last.state : null }, { timeout: 60_000 }).toBe('done')
    await expect.poll(async () => (await adam.call('GET', BASE)).waiting, { timeout: 60_000 }).toBe(0)
  }
  await step('Olivia', 'corrects the guide in SharePoint, and Adam reads the source again and sees what is different', async () => {
    await company.tell('guide', { path: GUIDE, content: lockedWithin(10) })
    await readNow()
    const { page } = adam
    await main(page).getByRole('link', { name: 'What is different' }).first().click()
    await expect(main(page).locator('del')).toContainText('15')
    await expect(main(page).locator('ins')).toContainText('10')
  })
  await step('Mia, employee', 'asks the same question again and gets the corrected answer', async () => {
    await mia.page.goto(talk)
    await write(words.lost)
    await expect(await answered(words.guide)).toContainText('within 10 minutes', { timeout: 45_000 })
  })
  await step('Olivia', 'takes the guide away from everybody else in SharePoint, and Mia finds it in no way', async () => {
    const { documents } = await olivia.call('GET', `${BASE}/documents?search=lost`)
    const [{ name }] = documents.filter((one: any) => one.title === TITLE)
    await company.tell('guide', { path: GUIDE, grants: [{ person: 'owner@acme.test', role: 'owner' }] })
    await readNow()
    const { page } = mia
    const hides = async (what: string): Promise<void> => expect(what, 'what Mia is shown').not.toMatch(/within 1[05] minutes|A lost laptop/)
    // in the old conversation: what was said there stays, and the source does not open any more
    await page.goto(talk)
    await press((await answered(words.guide)).getByRole('button', { name: /^(Source|Quelle) 1/ }).first())
    await expect(page.getByText(/This document is not there any more, or you may not open it any more\.|Dieses Dokument gibt es nicht mehr/)).toBeVisible()
    await page.keyboard.press('Escape')
    // in a new one
    await page.goto(at('/work/it-service/chat'))
    await write(words.lost)
    // another guide is about laptops too, and answers
    await answered(words.orders)
    await hides(await messages.innerText())
    // in the list, the search, by its name, as a file, and in an older version
    const asked = async (method: 'get' | 'post', path: string, data?: object): Promise<[number, string]> => {
      const answer = await page.request[method](`${world.address}/api/v1${path}`, { headers: { origin: world.address }, ...(data && { data }) })
      return [answer.status(), await answer.text()]
    }
    for (const [method, path, data] of [
      ['get', `${BASE}/documents`], ['get', `${BASE}/documents?search=lost`], ['get', `${BASE}/documents?version=1`], ['post', `${BASE}/search`, { query: 'lost laptop' }], ['get', `${BASE}/versions`],
      ...[1, 2, 3].flatMap((version) => [['get', `${BASE}/document?name=${encodeURIComponent(name)}&version=${version}`], ['get', `${BASE}/document/file?name=${encodeURIComponent(name)}&version=${version}`]]),
      ['get', `${BASE}/document?name=${encodeURIComponent(name)}`], ['get', `${BASE}/document/file?name=${encodeURIComponent(name)}`], ['get', `${BASE}/compare?from=1&to=2`], ['get', `${BASE}/changes`], ['get', `${BASE}/unreadable`],
      ['get', `${BASE}/sources`], ['get', `${BASE}/people`], ['get', `${BASE}/questions`],
    ] as Array<['get' | 'post', string, object?]>) {
      const [status, text] = await asked(method, path, data)
      expect(status, `${method} ${path}`).toBeLessThan(500)
      await hides(text)
      expect(text, `${method} ${path}`).not.toContain(encodeURIComponent(name))
    }
    // and in Teams
    const before = (await inTeams('mia')).length
    await company.tell('say', { person: 'mia', text: WORDS.en.lost })
    await expect.poll(async () => (await inTeams('mia')).length, { timeout: 45_000 }).toBeGreaterThan(before)
    await hides((await inTeams('mia')).slice(before).map((one) => one.words).join('\n'))
    // whoever may still open it is answered from it
    await company.tell('say', { person: 'olivia', text: WORDS.en.lost })
    await botSays('olivia', 'It locks the laptop within 10 minutes.')
  })
}

/** The release of the ready project, tested and signed with a key of an engineer, as `nexgile-agents` makes one. */
async function signed(company: Company): Promise<string> {
  const { world } = company
  const folder = join(world.folder, 'help-desk')
  mkdirSync(folder)
  cpSync(join(REPOSITORY, 'packages/agent-spec/ready/help-desk'), folder, { recursive: true })
  const ok = async (args: string[], env: Record<string, string> = {}): Promise<string> => {
    const { exit, said: words } = await company.command(args, folder, env)
    expect(exit, words).toBe(0)
    return words
  }
  writeFileSync(join(folder, '.nexgile-dev.yaml'), `connections:
  desk:
    kind: servicenow
    settings: { url: "${world.business}/servicely", sign_in: { basic: { user: svc.agents } } }
    secret: { env: DESK_PASSWORD }
    test: { worlds: "${world.business}/_dev/worlds", system: servicely }
models:
  connections:
    played: { kind: openai-compatible, address: "${world.model}", key: none }
  roles:
    main: { connection: played, model: scripted, prices: { input: "0", output: "0" } }
    judge: { connection: played, model: scripted-judge, prices: { input: "0", output: "0" } }
`)
  await ok(['test', '.', '--report', '../report.json', '--by', 'person:engineer@acme.test', '--database', 'TEST_DATABASE_URL', '--program', join(REPOSITORY, 'apps/agent-runtime/src/main.ts')], { ...company.testing(), DESK_PASSWORD: 'made-up-servicely-svc-password' })
  await ok(['keygen', '../engineer.pem'])
  const words = await ok(['sign', '.', '--released-by', 'person:engineer@acme.test', '--key-file', '../engineer.pem', '--report', '../report.json'])
  return join(folder, words.split('\n').find((line) => line.trim().endsWith('.release.tar.gz'))!.trim())
}
