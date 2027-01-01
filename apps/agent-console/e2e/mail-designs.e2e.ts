/** The design of the emails in which agents ask people (STP-3): which one an area uses, the page of the organisation in front of ours, and the page of somebody outside in its colours. */
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { looksRight } from './support/looks-right.ts'
import { saidIn } from './support/said.ts'
import { settled } from './support/settled.ts'

const FRONT = 'https://www.northwind.test/suppliers/answer'
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/mail-designs-${name}.png`, fullPage: true })
}
const block = (page: Page) => page.getByRole('region', { name: 'Design of emails' })
const row = (page: Page, title: string) => block(page).getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3, name: title }) })
const codeIn = (mail: string): string => /\b(\d{3} \d{3})\b/.exec(mail)![1]!
/** Opens a dialog, says why, and does it. A form waits a moment after it came, so that the second click of a double click does nothing. */
async function agree(page: Page, opens: string, does: string, reason = 'We write in our colours.'): Promise<void> {
  await block(page).getByRole('button', { name: opens }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Reason, for the record').fill(reason)
  await page.waitForTimeout(750)
  await dialog.getByRole('button', { name: does, exact: true }).click()
}
async function asAdmin(bench: Bench, context: BrowserContext, page: Page): Promise<void> {
  await bench.signInAs(context, 'Adam Admin', { letterhead: ['administrator'] })
  await page.goto(`${bench.address}/areas/letterhead/outside`)
  await settled(page)
}
const everywhere = async (bench: Bench, context: BrowserContext, areas: string[]): Promise<void> => void (await bench.signInAs(context, 'Olivia', Object.fromEntries(areas.map((area) => [area, ['administrator']]))))

test.beforeEach(async ({ bench }) => {
  await bench.tell('noDesign', {})
})
// the tests of other pages count on an installation without one
test.afterEach(async ({ bench }) => {
  await bench.tell('leaveStudio')
  await bench.tell('noDesign', {})
})

test('an area takes a design of the organisation into use, looks at it before, and goes back to plain emails', async ({ page, context, bench }) => {
  await asAdmin(bench, context, page)
  await expect(block(page)).toContainText('No design is here yet, and this Runtime is not connected with Studio.')
  await expect(block(page).getByRole('button')).toHaveCount(0)
  await expectAccessible(page)

  await bench.tell('design', { title: 'Suppliers', number: 3, fromStudio: true })
  await bench.tell('design', { name: 'claims', title: 'Claims', look: 'red' })
  await page.reload()
  await settled(page)
  await expect(row(page, 'Plain')).toContainText('Used here')
  await expect(row(page, 'Suppliers')).toContainText('Version 3 · from Studio')
  await expect(row(page, 'Suppliers')).toContainText('A package names it “suppliers”.')
  await expect(row(page, 'Claims')).toContainText('Version 1 · brought as a file by Dana Design')
  await expect(row(page, 'Suppliers')).not.toContainText('Used here')
  // who administers one area of many brings no file and takes none away
  await expect(block(page).getByRole('button', { name: /Take away|Bring it in/ })).toHaveCount(0)

  const look = block(page).getByRole('button', { name: 'Look at it: Suppliers' })
  await look.click()
  const frame = page.frameLocator('iframe[title="An email in the design “Suppliers”"]')
  await expect(frame.getByText('Northwind Purchasing').first()).toBeVisible()
  await expect(frame.getByText('Northwind Ltd, 1 Harbour Road').first()).toBeVisible()
  await expect(page.locator('iframe')).toHaveAttribute('sandbox', '')
  await looksRight(page)
  await picture(page, 'look')
  // whoever works with the keyboard sees when they are in the frame, where the arrows move the email
  const line = () => page.locator('iframe').evaluate((one) => ({ isIn: document.activeElement === one, outline: getComputedStyle(one).outlineStyle }))
  for (let i = 0; i < 12 && !(await line()).isIn; i++) await page.keyboard.press('Tab')
  expect(await line()).toEqual({ isIn: true, outline: 'solid' })
  await page.keyboard.press('Shift+Tab')
  expect(await line()).toEqual({ isIn: false, outline: 'none' })
  await block(page).getByRole('button', { name: 'Close it: Suppliers' }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect(look).toBeFocused()

  await block(page).getByRole('button', { name: 'Use here: Suppliers' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Emails that go out from now on look like this')
  await expectAccessible(page)
  await page.waitForTimeout(750)
  await dialog.getByRole('button', { name: 'Use it now' }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(row(page, 'Suppliers')).not.toContainText('Used here')
  await dialog.getByLabel('Reason, for the record').fill('Our suppliers know these colours.')
  await dialog.getByRole('button', { name: 'Use it now' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(row(page, 'Suppliers')).toContainText('Used here')
  await expect(row(page, 'Plain')).not.toContainText('Used here')
  await expect(block(page).getByRole('button', { name: 'Use here: Suppliers' })).toHaveCount(0)
  await expect(block(page)).toContainText(/Chosen by Adam Admin, .+: Our suppliers know these colours\./)
  await expect(block(page).getByRole('heading', { level: 2 })).toBeFocused()
  await picture(page, 'used')

  await agree(page, 'Send plain emails', 'Send them plain', 'The logo is being changed.')
  await expect(row(page, 'Plain')).toContainText('Used here')
  await expect(row(page, 'Suppliers')).not.toContainText('Used here')
  await expect(block(page)).toContainText(/Chosen by Adam Admin, .+: The logo is being changed\./)
})

test('the page of the organisation in front of ours: what a design wants is asked for, allowed, written by hand and forbidden again', async ({ page, context, bench }) => {
  await bench.tell('design', { title: 'Suppliers' })
  await asAdmin(bench, context, page)
  await expect(block(page)).toContainText('The design Suppliers wants to lead to this page first')
  await expect(block(page)).toContainText('No page is allowed.')
  await expectAccessible(page)
  await agree(page, `Allow this page: ${FRONT}`, 'Allow it', 'Our team for purchasing runs it.')
  await expect(block(page)).not.toContainText('wants to lead to this page first')
  const allowed = block(page).getByRole('listitem').filter({ hasText: FRONT })
  await expect(allowed).toContainText(/Adam Admin, .+: Our team for purchasing runs it\./)
  await expect(page.locator('#outside-fronts')).toBeFocused()
  await looksRight(page)

  await block(page).getByRole('button', { name: 'Allow a page' }).click()
  const dialog = page.getByRole('dialog')
  const address = dialog.getByLabel('Address of the page')
  await expect(address).toBeFocused()
  await dialog.getByLabel('Reason, for the record').fill('The other brand.')
  await page.waitForTimeout(750)
  for (const wrong of ['http://www.example.com/a', 'https://localhost/a', 'https://www.example.com/a?b=c', 'https://ann:secret@www.example.com/', 'www.example.com']) {
    await address.fill(wrong)
    await dialog.getByRole('button', { name: 'Allow it' }).click()
    await expect(dialog.getByRole('alert')).toContainText('This address cannot be used.')
  }
  await expectAccessible(page)
  // the end of an address without a path is not something that a person has to know
  await address.fill('  https://www.EXAMPLE.com ')
  await dialog.getByRole('button', { name: 'Allow it' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(block(page).getByRole('listitem').filter({ hasText: 'https://www.example.com/' })).toHaveCount(1)

  await agree(page, `Allow no more: ${FRONT}`, 'Allow it no more', 'The page is gone.')
  await expect(allowed).toHaveCount(0)
  await expect(block(page)).toContainText('The design Suppliers wants to lead to this page first')
})

test('a design that is gone, one whose file was changed, and somebody who was faster: the page says each, and nothing is overwritten', async ({ page, context, bench }) => {
  await bench.tell('design', { title: 'Suppliers', area: 'letterhead' })
  await bench.tell('design', { name: 'claims', title: 'Claims', look: 'red' })
  await listen(context)
  await asAdmin(bench, context, page)
  await expect(row(page, 'Suppliers')).toContainText('Used here')

  // somebody else goes back to plain while the dialog is open
  await block(page).getByRole('button', { name: 'Use here: Claims' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Reason, for the record').fill('For the claims.')
  const { choice } = await (await context.request.get(`${bench.address}/api/v1/areas/letterhead/mail-designs`)).json()
  const faster = await context.request.put(`${bench.address}/api/v1/areas/letterhead/mail-designs/choice`, { headers: { origin: new URL(bench.address).origin }, data: { design: null, seen: choice.setAt, reason: 'Plain for now.' } })
  expect(faster.status()).toBe(200)
  await page.waitForTimeout(750)
  await dialog.getByRole('button', { name: 'Use it now' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Somebody else has changed this')
  await expect(dialog.getByLabel('Reason, for the record')).toHaveValue('For the claims.')
  await page.keyboard.press('Escape')
  await expect(row(page, 'Plain')).toContainText('Used here')
  await expect(block(page)).toContainText('Plain for now.')
  await agree(page, 'Use here: Claims', 'Use it now')
  await expect(row(page, 'Claims')).toContainText('Used here')

  await bench.tell('spoilDesign', { name: 'claims' })
  await page.reload()
  await expect(row(page, 'Claims')).toContainText('This is no signed design for emails, or the file is damaged.')
  await expect(block(page).getByRole('button', { name: /: Claims$/ })).toHaveCount(0)
  await expectAccessible(page)

  // it goes while the dialog is open
  await block(page).getByRole('button', { name: 'Use here: Suppliers' }).click()
  await dialog.getByLabel('Reason, for the record').fill('Back to this one.')
  await bench.tell('noDesign', { name: 'suppliers' })
  await page.waitForTimeout(750)
  await dialog.getByRole('button', { name: 'Use it now' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(block(page)).toContainText('“Suppliers” is not here any more, so nothing was changed.')
  // it comes while the dialog closes: a screen reader hears it from the box itself or from the voice of the Console
  await expect.poll(async () => (await heardOn(page)).filter(({ by, text }) => (by === 'voice' || by === 'alert') && text.includes('“Suppliers” is not here any more')).length).toBeGreaterThan(0)
  await expect(block(page).getByRole('heading', { level: 2 })).toBeFocused()
  await expect(row(page, 'Suppliers')).toHaveCount(0)

  await bench.tell('noDesign', { name: 'claims' })
  await page.reload()
  await expect(block(page)).toContainText('The chosen design “claims” is not here any more')
  await expect(block(page)).toContainText('The emails of this area are plain until it is back or another one is chosen.')
  await expectAccessible(page)
})

test('who administers every area brings a design as its signed file and takes it away, and a wrong file says why', async ({ page, context, bench }) => {
  const file = async (options: object): Promise<Buffer> => Buffer.from((await bench.tell('design', { isHere: false, title: 'Suppliers', ...options })).file, 'base64')
  const { areas } = await bench.tell('design', { isHere: false })
  await everywhere(bench, context, areas)
  await page.goto(`${bench.address}/areas/letterhead/outside`)
  await settled(page)
  const bring = async (buffer: Buffer, name = 'design.json'): Promise<void> => {
    await block(page).getByLabel('Signed file of the design').setInputFiles({ name, mimeType: 'application/json', buffer })
    await block(page).getByRole('button', { name: 'Bring it in' }).click()
  }
  const alert = block(page).getByRole('alert')
  await block(page).getByRole('button', { name: 'Bring it in' }).click()
  await expect(alert).toHaveText('Choose a file first.')
  await expect(block(page).getByLabel('Signed file of the design')).toBeFocused()
  await expectAccessible(page)
  await bring(Buffer.alloc(0))
  await expect(alert).toHaveText('This file is empty.')
  await bring(Buffer.from('{"what":"else"}'))
  await expect(alert).toContainText('The file was not taken')
  await expect(alert).toContainText('This is no signed design for emails, or the file is damaged.')
  const two = await file({ number: 2 })
  const changed = JSON.parse(two.toString()) as { payload: string }
  changed.payload = Buffer.from(Buffer.from(changed.payload, 'base64').toString().replace('#0b3d2e', '#0b3d2f')).toString('base64')
  await bring(Buffer.from(JSON.stringify(changed)))
  await expect(alert).toContainText('Its signature is not right')
  await expect(row(page, 'Suppliers')).toHaveCount(0)
  await bring(two)
  await expect(saidIn(block(page))).toHaveText(['The design is here. Each area chooses for itself whether to use it.'])
  await expect(row(page, 'Suppliers')).toContainText('Version 2 · brought as a file by Olivia')
  await bring(two)
  await expect(saidIn(block(page))).toHaveText(['This version was here already.'])
  await bring(await file({ number: 1 }))
  await expect(alert).toContainText('This version or a newer one is here already.')
  await expect(saidIn(block(page))).toHaveCount(0)
  await bring(await file({ name: 'claims', title: 'Claims', other: true }))
  await expect(alert).toContainText('It belongs to another organisation')
  await bring(await file({ number: 3, look: 'red' }))
  await expect(row(page, 'Suppliers')).toContainText('Version 3')
  await looksRight(page)
  await picture(page, 'brought')

  await agree(page, 'Take away: Suppliers', 'Take it away', 'We use another one.')
  await expect(row(page, 'Suppliers')).toHaveCount(0)
  await bench.tell('design', { title: 'Of Studio', fromStudio: true })
  await page.reload()
  await expect(row(page, 'Of Studio')).toBeVisible()
  await expect(block(page).getByRole('button', { name: /Take away/ })).toHaveCount(0)
})

test('an operator sees which design is used and changes nothing; in German on a phone in the dark', async ({ browser, bench }) => {
  await bench.tell('design', { title: 'Lieferanten', area: 'letterhead' })
  const context = await browser.newContext({ viewport: { width: 320, height: 800 }, colorScheme: 'dark', locale: 'de-DE', reducedMotion: 'reduce' })
  const page = await context.newPage()
  await bench.signInAs(context, 'Otto Operator', { letterhead: ['operator'] })
  await page.goto(`${bench.address}/areas/letterhead/outside`)
  const german = page.getByRole('region', { name: 'Gestaltung der E-Mails' })
  await expect(german).toContainText('Hier benutzt')
  await expect(german).toContainText('Die Gestaltung Lieferanten möchte zuerst auf diese Seite führen')
  await expect(german.getByRole('button')).toHaveText(['Ansehen'])
  await german.getByRole('button').click()
  await expect(page.frameLocator('iframe').getByText('Northwind Einkauf').first()).toBeVisible()
  await fits(page)
  await expectAccessible(page)
  const refused = await context.request.put(`${bench.address}/api/v1/areas/letterhead/mail-designs/choice`, { headers: { origin: new URL(bench.address).origin }, data: { design: null, seen: null, reason: 'No.' } })
  expect(refused.status()).toBe(403)
  await context.close()
})

/** As the phone of somebody who has never been here. */
const phoneOf = async (browser: Browser, options: Parameters<Browser['newContext']>[0] = {}): Promise<{ context: BrowserContext; page: Page }> => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ...options })
  return { context, page: await context.newPage() }
}
const press = async (page: Page, name: string): Promise<void> => {
  const button = page.getByRole('button', { name, exact: true })
  await expect(button).toBeVisible()
  await page.waitForTimeout(750)
  await button.click()
}
const colourOf = (page: Page, name: string): Promise<string> => page.getByRole('button', { name, exact: true }).evaluate((one) => getComputedStyle(one).backgroundColor)

test('the page of somebody outside looks like the email: its colours, its logo, its footer, in light and dark, and the code protects it all the same', async ({ browser, bench }) => {
  await bench.tell('design', { area: 'stationery' })
  const email = `jonas-${crypto.randomUUID().slice(0, 8)}@weber.test`
  const asked = await bench.tell('outsider', { area: 'stationery', person: { email } })
  const { context, page } = await phoneOf(browser)
  await page.goto(asked.page)
  const header = page.getByRole('banner')
  await expect(header).toContainText('Northwind Purchasing')
  await expect(header.getByRole('img', { name: 'Northwind' })).toBeVisible()
  expect(await header.evaluate((one) => getComputedStyle(one).backgroundColor)).toBe('rgb(11, 61, 46)')
  expect(await colourOf(page, 'Send me the code')).toBe('rgb(31, 122, 77)')
  await expect(page.getByRole('contentinfo')).toContainText('Northwind Ltd, 1 Harbour Road')
  await expect(page.locator('body')).not.toContainText(/4711|Jonas/)
  await looksRight(page)
  await picture(page, 'page')
  await press(page, 'Send me the code')
  const code = await bench.tell('mail', { to: email, words: 'Your code is' })
  await page.getByLabel('The code from the email').fill(codeIn(code.text))
  await press(page, 'Open the page')
  await expect(page.getByRole('heading', { level: 1, name: /Jonas Weber/ })).toBeVisible()
  await expect(header).toContainText('Northwind Purchasing')
  await looksRight(page)
  await picture(page, 'question')

  // the design goes while the page is open: the page and the answer work without it
  await bench.tell('noDesign', { name: 'suppliers' })
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: /Jonas Weber/ })).toBeVisible()
  await expect(page.getByRole('banner')).toHaveCount(0)
  await context.close()
})

test('a header of 200 signs from right to left, light colours and no logo: the page fits a small phone, and every word can be read', async ({ browser, bench }) => {
  const long = 'مشتريات نورثويند '.repeat(12).trim().slice(0, 200)
  await bench.tell('design', { area: 'stationery', look: 'red', more: { colours: { header: '#fff3b0', button: '#ffe066' }, texts: { en: { header: long, footer: `${'Harbour'.repeat(20)}\n${long}` } } } })
  const asked = await bench.tell('outsider', { area: 'stationery', person: { email: `jonas-${crypto.randomUUID().slice(0, 8)}@weber.test` } })
  const { context, page } = await phoneOf(browser, { viewport: { width: 320, height: 700 }, colorScheme: 'dark' })
  await page.goto(asked.page)
  await expect(page.getByRole('banner')).toContainText(long.slice(0, 60))
  await expect(page.getByRole('banner').getByRole('img')).toHaveCount(0)
  await looksRight(page)
  await picture(page, 'right-to-left')
  await context.close()
})

test('the page of a release says which design it names and does not find, and where to look', async ({ page, context, bench }) => {
  await bench.tell('packageRules', { area: 'letterhead', name: 'offers', title: 'Offers', rules: null })
  await bench.signInAs(context, 'Adam Admin', { letterhead: ['administrator'] })
  const { releases } = await (await context.request.get(`${bench.address}/api/v1/areas/letterhead/releases`)).json()
  // everything else of the release is real. A package that names one is in releases.integration.ts
  let designs = ['spring']
  await context.route(`**/api/v1/areas/letterhead/releases/${releases[0].id}`, async (route) => {
    const answer = await route.fetch()
    return route.fulfill({ response: answer, json: { ...(await answer.json()), missingAsks: { isOff: false, kinds: [], domains: [], hasNoDomain: false, designs } } })
  })
  await page.goto(`${bench.address}/areas/letterhead/releases/${releases[0].id}`)
  const main = page.getByRole('main')
  await expect(main).toContainText('A design it names for its emails is not here')
  await expect(main).toContainText('It names the design spring for its emails. Until it comes from Studio, the emails look as this area has chosen.')
  await expect(main).not.toContainText('It wants more with emails than this area allows')
  await expectAccessible(page)
  designs = ['spring', 'summer']
  await page.reload()
  await expect(main).toContainText('It names the designs spring and summer for its emails.')
  await main.getByRole('link', { name: 'To “People outside”' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'People outside' })).toBeFocused()
})

test('a design in use in Studio whose key does not count here is named, with the way to the page where two people trust it', async ({ page, context, browser, bench }) => {
  const key = `Key ${test.info().project.name} ${test.info().repeatEachIndex}`
  const designs = [{ name: 'autumn', title: 'Autumn <b>2027</b>', number: 4 }]
  const { ids: [id], publicKeys: [publicKey], areas } = await bench.tell('studio', { keys: [key], code: 'ABCD-EFGH-JKMN-PQRS', designs })
  await everywhere(bench, context, areas)
  const change = async (of: BrowserContext, path: string, data: object) => {
    const answer = await of.request.post(`${bench.address}/api/v1/areas/letterhead/studio/${path}`, { headers: { origin: new URL(bench.address).origin }, data })
    expect(answer.status()).toBe(200)
    return answer.json()
  }
  await change(context, 'connection', { code: 'ABCD-EFGH-JKMN-PQRS' })
  await page.goto(`${bench.address}/areas/letterhead/outside`)
  await settled(page)
  // the Runtime hears of the designs a moment after it is connected
  await expect(async () => {
    await page.reload()
    await expect(block(page)).toContainText('Acme GmbH signs with a key that does not count here, so these designs are not here yet', { timeout: 1000 })
  }).toPass({ timeout: 20_000 })
  await expect(block(page).getByRole('listitem').filter({ hasText: 'Autumn' })).toHaveText('Autumn <b>2027</b>, Version 4')
  await expect(block(page)).toContainText('No design is here yet, so the emails are plain.')
  await expect(block(page)).toContainText('Two people who administer every area trust the key on the page “Studio”.')
  await expectAccessible(page)
  await picture(page, 'not-trusted')
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  // an auditor reads the same, without a link to a page that is not theirs
  const reads = await browser.newContext({ locale: 'de-DE' })
  await bench.signInAs(reads, 'Victor', { letterhead: ['auditor'] })
  const german = await reads.newPage()
  await german.goto(`${bench.address}/areas/letterhead/outside`)
  await expect(german.getByRole('region', { name: 'Gestaltung der E-Mails' })).toContainText('Acme GmbH signiert mit einem Schlüssel, der hier nicht zählt.')
  await expect(german.getByRole('link', { name: 'Zur Seite „Studio“' })).toHaveCount(0)
  await reads.close()

  await block(page).getByRole('link', { name: 'To the page “Studio”' }).click()
  await expect(page.getByRole('main')).toContainText(id)
  const { requests: [{ request }] } = await change(context, 'keys', { name: key, publicKey, reason: 'It is ours' })
  const second = await browser.newContext()
  await bench.signInAs(second, 'Adam Admin', Object.fromEntries(areas.map((area: string) => [area, ['administrator']])))
  await change(second, `keys/requests/${request}/agree`, { reason: 'I compared it' })
  await second.close()
  await expect(async () => {
    await page.goto(`${bench.address}/areas/letterhead/outside`)
    await expect(row(page, 'Autumn <b>2027</b>')).toContainText('Version 4 · from Studio', { timeout: 1000 })
  }).toPass({ timeout: 20_000 })
  await expect(block(page)).not.toContainText('does not count here')
})
