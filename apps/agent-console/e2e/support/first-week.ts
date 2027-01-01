/**
 * The first week of a shop for lamps (END-1, #2211) in the Console, for `apps/web/e2e/studio/walk-first-week.e2e.ts`: from the release that Studio has signed to a line in the minutes. Three
 * systems and three knowledge bases, an agent on the website for whoever has no account, and an employee who goes on with the case. The company is company G of the acceptance
 * (docs/agents/acceptance.md), and what somebody types from a page of another company stands in `company.world.lampShop`.
 */
import { join } from 'node:path'
import type { Browser, BrowserContextOptions, Frame, Locator, Page } from '@playwright/test'
import { expectAccessible } from './axe.ts'
import { type Company, expect, type Person, REPOSITORY, type Step } from './company.ts'
import { guidePicture } from './guide-picture.ts'
import { settled } from './settled.ts'

export const AREA = '/areas/service'
const PACKAGE = 'lamp-desk'
/** What the company may give away, which only the desk knows. */
const GOODWILL = join(REPOSITORY, 'infra/acceptance/lamp-shop/documents/goodwill.md')
const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'de-DE', timezoneId: 'Europe/Berlin' }
/** A person who asks in German on a phone, and proves with a code that this order is theirs. */
const NORA = { order: 'L-2041', email: 'nora@visitor.test', wish: 'Meine Lampe kam kaputt an. Bekomme ich eine neue? 🙂' }

const main = (page: Page): Locator => page.getByRole('main')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const button = (page: Page, name: string | RegExp): Locator => main(page).getByRole('button', { name })
const said = (page: Page, words: string | RegExp): Promise<void> => expect(page.getByRole('status').filter({ hasText: words }).first()).toBeAttached({ timeout: 30_000 })

interface Walk {
  company: Company
  browser: Browser
  step: Step
  /** Both look after the area. */
  olivia: Person
  adam: Person
}

/** Everything after the release was signed in Studio. Answers what the minutes say at the end. */
export async function walkFirstWeek(walk: Walk): Promise<void> {
  const release = await installs(walk)
  await connects(walk, release)
  await fillsBases(walk, release)
  await activates(walk, release)
  await opensForVisitors(walk)
  await isAsked(walk)
  const mia = await walk.step('Mia, service', 'signs in for the first time', () => walk.company.signIn(walk.browser, 'Mia Member'))
  await answers(walk, mia)
  await worksWithTheAgent(walk, mia)
}

const at = ({ company }: Pick<Walk, 'company'>, path: string): string => `${company.world.address}${path}`

/** The page of the release out of Studio. */
export async function installs(walk: Walk): Promise<string> {
  const { step, adam: { page } } = walk
  return await step('Adam, administrator', 'installs the release that Studio has signed, without a file, and reads what the area still needs', async () => {
    const install = page.getByRole('button', { name: `Install ${PACKAGE} 1.0.0 from Studio` })
    await expect(async () => {
      await page.goto(at(walk, `${AREA}/releases`))
      await expect(install).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 90_000 })
    await settled(page)
    await install.click()
    await main(page).getByRole('link', { name: /See what is different/ }).click()
    await expect(main(page)).toContainText('It cannot be activated here now')
    await expect(main(page)).toContainText('The area has no knowledge base “handbook”.')
    await expectAccessible(page)
    await guidePicture(page, 'week-4-missing')
    return page.url()
  })
}

/** From the page of the release to the form of each system, which asks for no more than the release needs, and back. */
export async function connects(walk: Walk, release: string): Promise<void> {
  const { company, step, adam: { page } } = walk
  const { orders, office, docs, wiki } = company.world.lampShop!.signIns as Record<'orders' | 'office' | 'docs' | 'wiki', Record<string, string>>
  const goesTo = async (name: string): Promise<void> => {
    await page.goto(release)
    await main(page).getByRole('link', { name: new RegExp(`“${name}”`) }).click()
    await expect(main(page).getByLabel('Name of the connection')).toHaveValue(name)
  }
  const saves = async (): Promise<void> => {
    await settled(page)
    await button(page, 'Connect it').click()
    await dialog(page).getByLabel('Reason, for the record').fill('Our desk begins this week')
    await settled(page)
    await dialog(page).getByRole('button', { name: 'Save now' }).click()
  }
  const goesBack = async (): Promise<void> => {
    await main(page).getByRole('link', { name: 'This connection is made. Go on with the release.' }).click()
    await expect(page).toHaveURL(release)
  }
  await step('Adam, administrator', 'connects the system with the orders by its key', async () => {
    await goesTo('shop')
    await main(page).getByLabel('Address', { exact: true }).fill(orders.url!)
    await main(page).getByRole('radio', { name: 'Key in a header' }).check()
    await main(page).getByLabel('Name of the header').fill(orders.header!)
    await main(page).getByLabel('Key, never shown again').fill(orders.key!)
    await saves()
    await goesBack()
    await expect(main(page)).not.toContainText('“shop”')
  })
  await step('Adam, administrator', 'connects Microsoft 365 with one account for the area, and gives it no right that the release does not need', async () => {
    await goesTo('microsoft-365')
    await main(page).getByLabel(/^Tenant of your company/).fill(office.tenant!)
    await main(page).getByLabel(/^Name of your company in the addresses of SharePoint/).fill('fabrikam')
    await main(page).getByRole('radio', { name: 'One account for the area' }).check()
    await main(page).getByLabel('Client ID, or application ID').fill(office.client!)
    await main(page).getByLabel('Client secret, never shown again').fill(office.secret!)
    // one of nearly two hundred actions: the release reads the rows of a workbook
    const actions = main(page).getByRole('group', { name: /^Actions \(1 of \d+\)$/ })
    await expect(actions.getByRole('checkbox')).toHaveCount(1)
    await expect(actions.getByText(/^\d+ more that the release does not need$/)).toBeVisible()
    await saves()
    // it is made, and does nothing yet
    await expect(main(page)).toContainText('No account is connected yet, and without one this connection does nothing.')
    await main(page).getByRole('link', { name: 'Connect an account' }).click()
    await page.getByRole('button', { name: 'Choose the account' }).click()
    const asked = page.locator('body')
    await expect(asked).toContainText('Files.ReadWrite')
    await expect(asked).not.toContainText('Mail.')
    await page.getByRole('link', { name: 'Adam Admin' }).click()
    await expect(page).toHaveURL(new RegExp(`${AREA}/connections/all/microsoft-365`))
    await expect(main(page)).not.toContainText('without one this connection does nothing')
    await goesBack()
  })
  await step('Adam, administrator', 'connects Google Docs, where each person works with their own account', async () => {
    await goesTo('google-workspace')
    await expect(main(page).getByRole('radio', { name: 'Each person’s own account' })).toBeChecked()
    await main(page).getByLabel('Client ID, or application ID').fill(docs.client!)
    await main(page).getByLabel('Client secret, never shown again').fill(docs.secret!)
    await saves()
    await goesBack()
  })
  await step('Adam, administrator', 'connects the handbook of the desk in Confluence', async () => {
    await page.goto(at(walk, `${AREA}/connections/new-connection`))
    await main(page).getByRole('link', { name: 'Documents for knowledge bases' }).click()
    await main(page).getByRole('radio', { name: /^Confluence Spaces/ }).check()
    await main(page).getByLabel('Address', { exact: true }).fill(wiki.url!)
    await main(page).getByLabel('Token, never shown again').fill(wiki.token!)
    await saves()
    await expect(page).toHaveURL(new RegExp(`${AREA}/connections/all/confluence`))
  })
}

/** Three knowledge bases behind one search of the desk: the website, the handbook in Confluence, and a file. */
export async function fillsBases(walk: Walk, release: string): Promise<void> {
  const { company, step, adam } = walk
  const { page } = adam
  const { signIns: { wiki } } = company.world.lampShop!
  const makes = async (name: string): Promise<string> => {
    await main(page).getByRole('link', { name: `Make the knowledge base “${name}”` }).click()
    await settled(page)
    // the head of the desk answers for what the documents say, and has not signed in here before
    await dialog(page).getByLabel('Owner', { exact: true }).selectOption('service-head')
    await dialog(page).getByRole('button', { name: 'Make it' }).click()
    await page.waitForURL(at(walk, `${AREA}/knowledge-bases/${name}`))
    await expect(main(page)).toContainText('A release waits for this knowledge base.')
    return `${AREA}/knowledge-bases/${name}`
  }
  const goesBack = async (path: string): Promise<void> => {
    await page.goto(at(walk, path))
    await expect(main(page)).toContainText('The documents are here.')
    await main(page).getByRole('link', { name: 'Go on with the release' }).click()
    await expect(page).toHaveURL(release)
  }
  const isRead = (path: string): Promise<void> => expect.poll(async () => (await adam.call('GET', `${path}/sources`)).sources.map((one: any) => one.last?.state), { timeout: 90_000 }).toEqual(['done'])
  await step('Adam, administrator', 'lets the first knowledge base read the help pages of the website', async () => {
    await page.goto(release)
    const path = await makes('help-site')
    await main(page).getByRole('link', { name: 'Add a source' }).click()
    await main(page).getByRole('radio', { name: /^A website/ }).check()
    await main(page).getByLabel('Address of the website').fill(`${company.world.lampShop!.website}/help/`)
    await main(page).getByLabel('Pages to take').fill('/help/*')
    await settled(page)
    await button(page, 'Add and read it').click()
    await said(page, 'The website is added and is being read now.')
    await isRead(path)
    await goesBack(path)
  })
  await step('Adam, administrator', 'lets the second one read the handbook, for whoever may read it in Confluence', async () => {
    const path = await makes('handbook')
    await main(page).getByRole('link', { name: 'Add a source' }).click()
    await main(page).getByRole('radio', { name: /^Confluence/ }).check()
    await main(page).getByRole('tree').getByRole('treeitem', { name: 'Handbook of the desk' }).click()
    await expect(main(page).getByRole('radio', { name: /^As in Confluence/ })).toBeChecked()
    await settled(page)
    await button(page, 'Add and read it').click()
    await said(page, 'The source is added, and Confluence is being read now.')
    expect(wiki!.space).toBe('DESK')
    await isRead(path)
    await page.goto(at(walk, path))
    await expect(main(page).getByRole('row').nth(1)).toBeVisible()
    await guidePicture(page, 'week-4-base')
    await goesBack(path)
  })
  await step('Adam, administrator', 'drops a file into the third one', async () => {
    const path = await makes('goodwill')
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Add files').click()])
    await chooser.setFiles(GOODWILL)
    await expect(main(page).getByRole('row').filter({ hasText: 'goodwill.md' })).toContainText('Version 1', { timeout: 60_000 })
    await goesBack(path)
  })
}

export async function activates(walk: Walk, release: string): Promise<void> {
  const { step, olivia, adam: { page } } = walk
  await step('Adam, operator', 'activates the release, now that nothing is missing', async () => {
    await page.goto(release)
    await expect(main(page)).not.toContainText('It cannot be activated here now')
    await button(page, /^Activate /).click()
    await dialog(page).getByRole('textbox').first().fill('Our first week')
    await dialog(page).getByRole('button', { name: 'Activate now' }).click()
    await said(page, 'is active now')
  })
  await step('Olivia, administrator', 'answers for both agents, and gives each of them the systems that it needs', async () => {
    const { page: hers } = olivia
    const open = main(hers).getByRole('button', { name: /^Give access to “/ })
    await hers.goto(at(walk, `${AREA}/access`))
    for (let left = 2; left > 0; left--) {
      await expect(open).toHaveCount(left)
      await open.first().click()
      const form = main(hers).getByRole('form', { name: /^Who answers for “/ })
      await form.getByLabel('Who answers for it?').selectOption({ label: 'Olivia Owner (owner@acme.test)' })
      await settled(hers)
      await form.getByRole('button', { name: 'Save' }).click()
      await expect(form).toHaveCount(0)
    }
  })
}

/** Where customers see the window. Safari's engine shows nothing over http in a page with https, and this Runtime has no certificate. */
const siteOf = ({ company, browser }: Walk): string => company.world.lampShop![browser.browserType().name() === 'webkit' ? 'plainWebsite' : 'website']

/** Until the line of the window stands on the website, which is the work of whoever looks after that. */
export async function opensForVisitors(walk: Walk): Promise<void> {
  const { company, step, adam: { page } } = walk
  const line = await step('Adam, administrator', 'opens the agent for the website of the shop, and copies the line for it', async () => {
    await page.goto(at(walk, `${AREA}/public-agents`))
    await button(page, 'Open an agent …').click()
    const form = dialog(page)
    await form.getByLabel('Websites that may show the window').fill(siteOf(walk))
    await form.getByLabel('Reason, for the record').fill('Customers ask about bulbs and orders')
    await settled(page)
    await form.getByRole('button', { name: 'Open it' }).click()
    await expect(main(page).getByRole('heading', { level: 1, name: 'Help from Lampenhaus' })).toBeFocused()
    await expectAccessible(page)
    return await main(page).getByText(/^<script async src=/).innerText()
  })
  await company.tell('paste', { line })
}

/** Nora has no account anywhere. They ask in German on a phone, prove whose order it is, and want a person. */
export async function isAsked(walk: Walk): Promise<void> {
  const { company, browser, step } = walk
  const page = await (await company.newContext(browser, PHONE)).newPage()
  const talk = await step('Nora, a customer', 'finds the window on the website, in the language of the page, and asks about a bulb', async () => {
    await page.goto(`${siteOf(walk)}/?lang=de`)
    await page.getByRole('button', { name: /Hilfe vom Lampenhaus/ }).tap()
    const frame: Frame = await (await page.waitForSelector('iframe')).contentFrame().then((one) => one!)
    await expect(frame.getByText('Ein Programm antwortet. Es kann sich irren.')).toBeVisible()
    await frame.getByRole('button', { name: 'Wie wechsle ich eine Birne?' }).tap()
    await expect(frame.locator('main').getByText(/Switch the lamp off and wait ten minutes/)).toBeVisible({ timeout: 30_000 })
    return frame
  })
  const field = talk.getByRole('textbox', { name: 'Ihre Nachricht' })
  await step('Nora, a customer', 'asks for their order, and sees nothing of it before the code out of the email', async () => {
    await field.fill(`Wo ist meine Bestellung ${NORA.order}?`)
    await talk.getByRole('button', { name: 'Senden', exact: true }).tap()
    const code = talk.locator('input[autocomplete="one-time-code"]')
    await expect(code).toBeVisible({ timeout: 30_000 })
    await expect(talk.locator('main')).not.toContainText('2027-01-04')
    await code.fill((await company.tell('code', { to: NORA.email })).code)
    await talk.getByRole('button', { name: 'Weiter' }).tap()
    await expect(talk.locator('main').getByText(`Ihre Bestellung ${NORA.order} ist unterwegs. Sie kommt am 2027-01-04 an`)).toBeVisible({ timeout: 30_000 })
    await guidePicture(page, 'week-5-visitor', PHONE.viewport!)
  })
  await step('Nora, a customer', 'wants a person, and hears that somebody answers', async () => {
    await talk.getByRole('button', { name: 'Mit einem Menschen sprechen' }).tap()
    await talk.getByLabel('Wie erreichen wir Sie?').fill(NORA.email)
    await talk.getByLabel('Worum geht es?').fill(NORA.wish)
    await expect(talk.getByText('Was hier gesagt wurde, geht mit.')).toBeVisible()
    await talk.getByRole('button', { name: 'Senden', exact: true }).tap()
    await expect(talk.getByText(`Ihre Nachricht ist bei der Firma. Ein Mensch antwortet Ihnen: ${NORA.email}`)).toBeVisible()
    await expectAccessible(page)
  })
  await page.context().close()
}

const waiting = (page: Page): Locator => page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'My cases' })

/** Somebody of the desk, who is no administrator and has never seen the Console, goes on where the agent stopped. */
export async function answers({ step }: Walk, { page }: Person): Promise<void> {
  await step('Mia, service', 'sees that a customer waits, reads what was said before, and answers', async () => {
    await expect(waiting(page)).toHaveAccessibleDescription('1 waits for you')
    await waiting(page).click()
    await main(page).getByRole('link', { name: 'Answer them' }).click()
    await expect(main(page)).toContainText(NORA.wish)
    await button(page, /^Show the whole text/).click()
    // Nora has to tell nothing twice
    for (const words of [NORA.email, 'Besucher: Wie wechsle ich eine Birne?', `Besucher: Wo ist meine Bestellung ${NORA.order}?`, '2027-01-04']) await expect(main(page)).toContainText(words)
    await expectAccessible(page)
    await guidePicture(page, 'week-6-case')
    await main(page).getByRole('radio', { name: 'I have answered' }).check()
    await settled(page)
    await button(page, 'Send the answer').click()
    await said(page, 'Your answer to “Answer them” is in.')
    await expect(waiting(page)).not.toHaveAccessibleDescription(/wait/)
  })
}

/** A chart beside the chat, its colour in words, three files, what the company may give away, and one line in the minutes after a yes. */
export async function worksWithTheAgent(walk: Walk, { page }: Person): Promise<void> {
  const { company, step } = walk
  const messages = main(page).getByRole('list', { name: 'Messages' })
  const field = main(page).getByRole('textbox', { name: /^Write to/ })
  const write = async (words: string): Promise<void> => {
    await field.fill(words)
    await field.press('Enter')
  }
  const sheet = main(page).getByRole('complementary', { name: /^Lamps that came back/ }).or(main(page).getByRole('region', { name: /^Lamps that came back/ })).first()
  await step('Mia, service', 'asks the agent of the desk for a chart, and it stands beside the chat', async () => {
    await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Chat' }).click()
    await main(page).getByRole('button', { name: 'Make me a chart of the lamps that came back, by month.' }).click()
    await expect(field).toHaveValue('Make me a chart of the lamps that came back, by month.')
    await field.press('Enter')
    await expect(messages).toContainText('December has the most.', { timeout: 60_000 })
    await expect(sheet).toContainText('Version 1 of 1')
    await expect(sheet.getByRole('row', { name: /^Dec 2026/ })).toHaveText(/11.*5.*5/)
  })
  await step('Mia, service', 'changes the chart in words, and no number of it', async () => {
    await write('Make the reading lamps blue, please.')
    await expect(messages).toContainText('I have changed the colour.', { timeout: 60_000 })
    await expect(sheet).toContainText('Version 2 of 2')
    await expect(sheet.getByRole('row', { name: /^Dec 2026/ })).toHaveText(/11.*5.*5/)
    await guidePicture(page, 'week-6-chart', { width: 1440, height: 900 })
  })
  await step('Mia, service', 'gets the result as a page for a browser, as JSON and as a workbook', async () => {
    await write('Give it to me as an HTML page, as JSON and as an Excel file.')
    for (const [name, begins] of [['Lamps that came back.html', '<!'], ['Returns by month and lamp.json', '{'], ['Lamps that came back.xlsx', 'PK']] as const) {
      const link = messages.getByRole('link', { name })
      await expect(link).toBeVisible({ timeout: 60_000 })
      // the link opens a tab, and in Safari's engine the file belongs to that one
      const [file] = await Promise.all([page.context().waitForEvent('download'), link.click()])
      expect(file.suggestedFilename()).toBe(name)
      const bytes = await (await file.createReadStream()).toArray()
      expect(Buffer.concat(bytes).subarray(0, 20).toString('latin1').toLowerCase().startsWith(begins.toLowerCase())).toBe(true)
    }
  })
  await step('Mia, service', 'asks what they may give the customer, which stands in one of three knowledge bases', async () => {
    await write('What may we give a customer whose lamp came broken?')
    await expect(messages).toContainText('A customer whose lamp came broken gets a new one', { timeout: 60_000 })
    await expect(messages).toContainText('What we may give away')
  })
  const line = 'Nora gets a new reading lamp.'
  await step('Mia, service', 'lets the agent write into the minutes, connects their own account for that, and says yes to exactly these words', async () => {
    await write(`Write into the minutes: ${line}`)
    await messages.getByRole('link', { name: 'Connect your account' }).click({ timeout: 60_000 })
    await page.getByRole('button', { name: 'Connect my account' }).click()
    await page.getByRole('button', { name: 'Mia Member' }).click()
    const yes = messages.getByRole('button', { name: 'Yes, do it' })
    // the page comes back where something waits
    await expect(yes).toBeInViewport({ timeout: 60_000 })
    expect((await company.tell('minutes')).text).not.toContain(line)
    await guidePicture(page, 'week-6-yes')
    await settled(page)
    await yes.click()
    await expect(messages).toContainText('It stands in the minutes now', { timeout: 60_000 })
    expect((await company.tell('minutes')).text).toContain(line)
    await expectAccessible(page)
  })
}
