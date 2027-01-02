/** Somebody outside the company answers without an account (FLW-9): from the link of an email over the code to the answer, on a phone, and what the people of the area see and decide. */
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { seen } from './support/opens-in.ts'
import { saidIn } from './support/said.ts'
import { askedOnceMore } from './support/settled.ts'
import { walkTo } from './support/walk.ts'

interface Asked {
  run: string
  id: string
  invitation: string
  page: string
}

const PHONE = { width: 390, height: 844 }
/** No other test has asked at this address. */
const address = (): string => `jonas-${crypto.randomUUID().slice(0, 8)}@weber.test`
const ask = (bench: Bench, email: string, more: object = {}): Promise<Asked> => bench.tell('outsider', { area: 'envoy', ...more, person: { email, ...(more as { person?: object }).person } })
const codeIn = (mail: string): string => /\b(\d{3} \d{3})\b/.exec(mail)![1]!
/** The code of the newest email that is not `before`. */
const codeFor = async (bench: Bench, to: string, words = 'Your code is', not: string | null = null): Promise<string> => codeIn((await bench.tell('mail', { to, words, not })).text)
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name })
/** A form waits a moment after it came, so that the second click of a double click does nothing. */
const press = async (page: Page, name: string): Promise<void> => {
  const button = page.getByRole('button', { name, exact: true })
  await expect(button).toBeVisible()
  await page.waitForTimeout(750)
  await button.click()
}
const openWithCode = async (page: Page, bench: Bench, asked: Asked, email: string): Promise<void> => {
  await page.goto(asked.page)
  await press(page, 'Send me the code')
  await page.getByLabel('The code from the email').fill(await codeFor(bench, email))
  await press(page, 'Open the page')
}
/** As the phone of somebody who has never been here: no session of the Console, and nothing of another test. */
const phoneOf = async (browser: Browser, options: Parameters<Browser['newContext']>[0] = {}): Promise<{ context: BrowserContext; page: Page }> => {
  const context = await browser.newContext({ viewport: PHONE, hasTouch: true, ...options })
  return { context, page: await context.newPage() }
}

test('from the link to the answer on a phone: the link alone shows nothing of the case, wrong codes are counted, and the answer counts once', async ({ browser, bench }) => {
  const email = address()
  const asked = await ask(bench, email)
  const { context, page } = await phoneOf(browser)
  await page.goto(asked.page)
  await expect(heading(page, 'Envoy asks you for an answer')).toBeVisible()
  await expect(page).toHaveTitle(/Envoy/)
  await expect(page.getByRole('main').getByText(/j…\u2060@weber\.test/)).toBeVisible()
  await expect(page.locator('body')).not.toContainText(/4711|Jonas|address of|Sign in/i)
  await expectAccessible(page)
  await fits(page)

  await press(page, 'Send me the code')
  const field = page.getByLabel('The code from the email')
  await expect(field).toBeFocused()
  await press(page, 'Open the page')
  await expect(page.getByRole('alert')).toHaveText('Type the code from the email first.')
  await expect(field).toBeFocused()
  const code = await codeFor(bench, email)
  await field.fill(code === '111 111' ? '222222' : '111111')
  await press(page, 'Open the page')
  await expect(page.getByRole('alert')).toContainText('This is not the code')
  await expect(page.getByRole('alert')).toContainText('You have 9 more tries. After that, this link is closed.')
  await expect(field).toBeFocused()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expectAccessible(page)
  // somebody who asks for a second code at once hears when it can come
  await press(page, 'Send another code')
  await expect(saidIn(page).last()).toContainText(/A code is on its way already\. You can ask for another one in \d+ seconds\./)

  // with the spaces of the email, as a person copies it
  await field.fill(` ${code} `)
  await page.waitForTimeout(750)
  await field.press('Enter')
  await expect(heading(page, 'Jonas Weber, you are asked for an answer')).toBeFocused()
  await expect(page.getByText('Is our offer 4711 right for you?')).toBeVisible()
  await expect(page.getByText('Offers · Envoy')).toBeVisible()
  await expect(page.getByText(/You can answer until .+ Asia\/Tokyo|You can answer until .+\. .*Japan/)).toBeVisible()
  await expectAccessible(page)
  await fits(page)

  // the page stays open in this browser after it was loaded again; another browser has to ask for a code
  await page.reload()
  await expect(page.getByText('Is our offer 4711 right for you?')).toBeVisible()
  const other = await phoneOf(browser)
  await other.page.goto(asked.page)
  await expect(other.page.getByRole('button', { name: 'Send me the code' })).toBeVisible()

  // what is missing is said at its field, and what was written stays
  await page.getByLabel('From when?').fill('2027-02-01')
  await press(page, 'Send the answer')
  await expect(page.getByRole('main')).toContainText('This needs an answer.')
  await expect(page.getByLabel('From when?')).toHaveValue('2027-02-01')
  await page.getByRole('radio', { name: 'new' }).check()
  // nobody can choose a file while the answer before is still on its way, and a test does not wait for that by itself
  await expect(page.locator('input[type=file]')).toBeEnabled()
  await page.locator('input[type=file]').setInputFiles({ name: 'letter.txt', mimeType: 'text/plain', buffer: Buffer.from('Dear all') })
  // the sentence is read out too, from a place of its own
  await expect(page.getByRole('region').getByText('letter.txt')).toBeVisible()
  await press(page, 'Send the answer')
  await expect(heading(page, 'Thank you')).toBeFocused()
  await expect(page.getByRole('main')).toContainText('Your answer has arrived.')
  await expect(page.getByRole('button', { name: 'Send the answer' })).toHaveCount(0)
  await expectAccessible(page)

  // the other browser hears that there is nothing to do, without a word of the answer
  await other.page.reload()
  await expect(heading(other.page, 'This was answered')).toBeVisible()
  await expect(other.page.locator('body')).not.toContainText(/Jonas|letter\.txt|4711/)
  await Promise.all([context.close(), other.context.close()])
})

test('an approval: a no needs a reason, which stands in the thanks and in the approval with the name; a yes of the area is still needed', async ({ browser, context, page: inside, bench }) => {
  const email = address()
  const asked = await ask(bench, email, { about: 'approval' })
  const phone = await phoneOf(browser, { locale: 'de-DE', viewport: { width: 320, height: 640 } })
  const { page } = phone
  await openWithCode(page, bench, asked, email)
  await expect(heading(page, 'Jonas Weber, you are asked for an answer')).toBeFocused()
  await press(page, 'Send the answer')
  await expect(page.getByRole('main')).toContainText('Choose yes or no.')
  await expect(page.getByRole('radio', { name: 'Yes' })).toBeFocused()
  await page.getByRole('radio', { name: 'No' }).check()
  await press(page, 'Send the answer')
  const reason = page.getByRole('textbox')
  await expect(reason).toBeFocused()
  await expect(reason).toHaveAttribute('aria-invalid', 'true')
  await expectAccessible(page)
  await fits(page)
  const words = 'The delivery comes too late for us. <b>Sorry</b>'
  await reason.fill(words)
  await press(page, 'Send the answer')
  await expect(heading(page, 'Thank you')).toBeFocused()
  await expect(page.getByRole('main')).toContainText('You said no, and it has arrived.')
  await expect(page.getByRole('main')).toContainText(words)
  await fits(page)

  await bench.signInAs(context, 'Mia Member', { envoy: ['approver'] })
  await inside.goto(`${bench.address}/areas/envoy/inbox/${asked.id}`)
  await expect(inside.getByRole('main')).toContainText('Jonas Weber')
  await expect(inside.getByRole('main')).toContainText(words)
  const section = inside.getByRole('region', { name: 'Asked outside the company' })
  await expect(section).toContainText('Answered')
  await expect(section).toContainText(email)
  await phone.context.close()
})

test('something else comes for the case while the page is open: a yes waits until they have heard of it, and the page shows nothing of what came', async ({ browser, bench }) => {
  const email = address()
  const asked = await ask(bench, email, { about: 'approval' })
  const phone = await phoneOf(browser)
  const { page } = phone
  const main = page.getByRole('main')
  await openWithCode(page, bench, asked, email)
  await expect(heading(page, 'Jonas Weber, you are asked for an answer')).toBeFocused()
  await expect(main).not.toContainText('Something else')
  await page.getByRole('radio', { name: 'Yes' }).check()
  await page.getByRole('textbox').fill('The parts are ready')
  await bench.tell('cameLater', { area: 'envoy', run: asked.run, input: { note: 'Only the lid was broken.' } })
  await press(page, 'Send the answer')
  await expect(main).toContainText('Something else has come since you were asked')
  await expect(main).toContainText('This page does not show what. If that could change your answer, ask Offers first.')
  await expect(main).toContainText('Something else came before your yes, so it was not taken.')
  await expect(main).not.toContainText('Only the lid was broken')
  await expect(heading(page, 'Thank you')).toHaveCount(0)
  // what they have chosen and written is still there
  await expect(page.getByRole('radio', { name: 'Yes' })).toBeChecked()
  await expect(page.getByRole('textbox')).toHaveValue('The parts are ready')
  await expectAccessible(page)
  await fits(page)
  await press(page, 'Send the answer')
  await expect(heading(page, 'Thank you')).toBeFocused()
  await phone.context.close()
})

test('in German: the page, the email with the code and the end of the link are in the language of the person', async ({ browser, bench }) => {
  const email = address()
  const asked = await ask(bench, email, { person: { email, language: 'de', page: 'Passt unser Angebot 4711 für Sie?' } })
  const { context, page } = await phoneOf(browser, { locale: 'en-US' })
  await page.goto(asked.page)
  await expect(heading(page, 'Envoy bittet Sie um eine Antwort')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await press(page, 'Code zuschicken')
  await page.getByLabel('Der Code aus der E-Mail').fill(await codeFor(bench, email, 'Ihr Code ist'))
  await press(page, 'Seite öffnen')
  await expect(heading(page, 'Jonas Weber, Sie werden um eine Antwort gebeten')).toBeFocused()
  await expect(page.getByText('Passt unser Angebot 4711 für Sie?')).toBeVisible()
  await expectAccessible(page)
  await context.close()
})

test('a link that is not whole, one of another area and one that is gone each say what to do, and no word of a case', async ({ browser, bench }) => {
  const email = address()
  const asked = await ask(bench, email)
  const { context, page } = await phoneOf(browser)
  for (const link of [asked.page.slice(0, -4), asked.page.replace('/answer/envoy#', '/answer/embassy#'), asked.page.replace(/#.*/, ''), `${bench.address}/answer/nowhere#a.1.b`]) {
    await page.goto('about:blank')
    await page.goto(link)
    await expect(heading(page, 'This link does not work')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(/4711|Jonas/)
  }
  await expectAccessible(page)
  // the full stop that a mail program takes into the link does no harm, and neither does one that writes the address anew
  for (const link of [`${asked.page}.`, asked.page.replace('#', '%23'), `${asked.page.replace('#', '%23')}%3E`]) {
    await page.goto('about:blank')
    await page.goto(link)
    await expect(page.getByRole('button', { name: 'Send me the code' })).toBeVisible()
  }
  await bench.tell('withdraw', { run: asked.run, area: 'envoy' })
  await page.reload()
  await expect(heading(page, 'No answer is needed any more')).toBeVisible()
  await context.close()
})

test('ten wrong codes close the link, and the people of the area see it and send a new one', async ({ browser, context, page: inside, bench }) => {
  const email = address()
  const asked = await ask(bench, email)
  const { text: first } = await bench.tell('mail', { to: email, words: '/answer/envoy#' })
  const { context: other, page } = await phoneOf(browser)
  await bench.tell('wrongCodes', { invitation: asked.invitation, times: 9 })
  await page.goto(asked.page)
  await press(page, 'Send me the code')
  await codeFor(bench, email)
  await page.reload()
  await press(page, 'I have a code already')
  await expect(page.getByLabel('The code from the email')).toBeFocused()
  await page.getByLabel('The code from the email').fill('000000')
  await press(page, 'Open the page')
  await expect(heading(page, 'This link is closed')).toBeVisible()
  await expectAccessible(page)

  await bench.signInAs(context, 'Mia Member', { envoy: ['approver'] })
  await inside.goto(`${bench.address}/areas/envoy/inbox/${asked.id}`)
  const section = inside.getByRole('region', { name: 'Asked outside the company' })
  await expect(section).toContainText('Closed after too many wrong codes')
  await expect(section.getByRole('button', { name: /^Take back/ })).toHaveCount(0)
  await inside.waitForTimeout(750)
  await section.getByRole('button', { name: 'Send a new link to Jonas Weber' }).click()
  await expect(saidIn(inside)).toContainText('A new link is on its way')
  const second = (await bench.tell('mail', { to: email, words: '/answer/envoy#', not: first })).text as string
  await page.goto('about:blank')
  await page.goto(/https?:\/\/\S+\/answer\/envoy#[\w.-]+/.exec(second)![0])
  await expect(page.getByRole('button', { name: 'Send me the code' })).toBeVisible()
  // the old one says where the new one is
  await page.goto('about:blank')
  await page.goto(asked.page)
  await expect(heading(page, 'There is a newer link')).toBeVisible()
  await expectAccessible(inside)

  // and taken back after a second look
  await section.getByRole('button', { name: 'Take back the question to Jonas Weber' }).click()
  await inside.waitForTimeout(750)
  await section.getByRole('button', { name: 'Take it back', exact: true }).click()
  await expect(section).toContainText(/Mia Member/)
  // whoever took it back by mistake sends a new link
  await expect(section.getByRole('button')).toHaveText(['Send a new link', 'Another address', '+ Person'])
  await page.goto('about:blank')
  await page.goto(second.match(/https?:\/\/\S+\/answer\/envoy#[\w.-]+/)![0])
  await expect(heading(page, 'No answer is needed any more')).toBeVisible()
  await other.close()
})

test('the browser of the person has no way into the Console, and the Runtime away is said without losing what was written', async ({ browser, bench }) => {
  const email = address()
  const asked = await ask(bench, email)
  const { context, page } = await phoneOf(browser)
  await openWithCode(page, bench, asked, email)
  await expect(page.getByText('Is our offer 4711 right for you?')).toBeVisible()
  await expect(page.getByRole('link')).toHaveCount(0)
  await expect(page.getByRole('navigation')).toHaveCount(0)
  const response = await page.request.get(`${bench.address}/api/v1/areas/envoy/questions/${asked.id}`)
  expect(response.status()).toBe(401)
  expect((await context.cookies()).map(({ name, httpOnly, sameSite, path }) => ({ name, httpOnly, sameSite, path }))).toEqual([
    { name: expect.stringMatching(/^nexgile-agents-\d+-outside$/), httpOnly: true, sameSite: 'Strict', path: `/agents/api/v1/outside/envoy/${asked.invitation}` },
  ])
  // nothing of it stays in the browser
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toMatch(/weber|4711|answer/i)

  await page.getByRole('radio', { name: 'new' }).check()
  await context.setOffline(true)
  await press(page, 'Send the answer')
  await expect(page.getByRole('main')).toContainText(/connection|line/i)
  await expect(page.getByRole('radio', { name: 'new' })).toBeChecked()
  await context.setOffline(false)
  await expect(page.getByRole('button', { name: 'Send the answer' })).toBeEnabled({ timeout: 40_000 })
  await press(page, 'Send the answer')
  await expect(heading(page, 'Thank you')).toBeVisible()
  await context.close()
})

test('after an hour the page asks for a code once more, and what was written is still there', async ({ browser, bench }) => {
  const email = address()
  const asked = await ask(bench, email, { about: 'approval' })
  const { context, page } = await phoneOf(browser)
  await openWithCode(page, bench, asked, email)
  await page.getByRole('radio', { name: 'No' }).check()
  await page.getByRole('textbox').fill('Too late for us.')
  const { text: first } = await bench.tell('mail', { to: email, words: 'Your code is' })
  await askedOnceMore(page)
  await bench.tell('pageEnds', { invitation: asked.invitation })
  await press(page, 'Send the answer')
  await expect(heading(page, 'Envoy asks you for an answer')).toBeFocused()
  await expect(page.getByRole('main')).toContainText('What you wrote is still here.')
  await expect(page.getByText('Is our offer 4711 right for you?')).toBeHidden()
  await expect(page.getByRole('textbox')).toHaveCount(0)
  await expectAccessible(page)
  await press(page, 'Send me the code')
  await page.getByLabel('The code from the email').fill(await codeFor(bench, email, 'Your code is', first))
  await press(page, 'Open the page')
  await expect(heading(page, 'Jonas Weber, you are asked for an answer')).toBeFocused()
  await expect(page.getByRole('textbox')).toHaveValue('Too late for us.')
  await expect(page.getByRole('radio', { name: 'No' })).toBeChecked()
  await expect(page.getByRole('main')).toContainText('The hour of this page was over, so nothing arrived. Send it once more.')
  await press(page, 'Send the answer')
  await expect(heading(page, 'Thank you')).toBeFocused()
  await expect(page.getByRole('main')).toContainText('Too late for us.')
  await context.close()
})

const rows = (page: Page) => page.getByRole('region', { name: 'Who outside may be asked' }).getByRole('listitem')

test('the rules of an area: nobody at first, a domain for some packages, changed, forbidden again, and what an email may say', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { consulate: ['administrator'] })
  await page.goto(`${bench.address}/areas/consulate/overview`)
  await page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'People outside' }).click()
  await expect(heading(page, 'People outside')).toBeFocused()
  const main = page.getByRole('main')
  await expect(main).toContainText('Nobody')
  await expectAccessible(page)

  await page.getByRole('button', { name: 'Allow a domain' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(/Reason/).fill('Customers answer our offers.')
  await page.waitForTimeout(750)
  const allow = dialog.getByRole('button', { name: 'Allow it' })
  await allow.click()
  await expect(dialog.getByRole('alert')).toContainText(/domain/i)
  await dialog.getByLabel('Domain').fill('anna@weber.test')
  await allow.click()
  await expect(dialog.getByRole('alert')).toContainText(/domain/i)
  await dialog.getByLabel('Domain').fill(' Weber.TEST ')
  await expectAccessible(page)
  await allow.click()
  await expect(dialog).toHaveCount(0)
  await expect(rows(page)).toHaveCount(1)
  await expect(rows(page)).toContainText('weber.test')
  await expect(rows(page)).toContainText('every package')
  await expect(rows(page)).toContainText('Adam Admin')
  await expect(rows(page)).toContainText('Customers answer our offers.')

  await page.getByRole('button', { name: 'Change what emails may say' }).click()
  await dialog.getByRole('checkbox', { name: /amount/i }).check()
  await dialog.getByLabel(/Reason/).fill('They know the price.')
  await page.waitForTimeout(750)
  await dialog.getByRole('button', { name: 'Change it' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(main).toContainText('They know the price.')
  await expectAccessible(page)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
    await expectAccessible(page)
  }

  await rows(page).getByRole('button', { name: 'Allow no more' }).click()
  await dialog.getByLabel(/Reason/).fill('They are no customer any more.')
  await page.waitForTimeout(750)
  await dialog.getByRole('button', { name: 'Allow it no more' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(rows(page)).toHaveCount(0)
  await expect(main).toContainText('Nobody')
})

test('an operator sees the rules and changes nothing, an auditor of an area without the part has no such page', async ({ page, context, bench }) => {
  await bench.asWritten('finance')
  await bench.signInAs(context, 'Otto Operator', { envoy: ['operator'], finance: ['administrator'] })
  await ask(bench, address())
  await page.goto(`${bench.address}/areas/envoy/outside`)
  await expect(rows(page)).toContainText('weber.test')
  await expect(page.getByRole('main').getByRole('button')).toHaveCount(0)
  await page.goto(`${bench.address}/areas/finance/overview`)
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Overview' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'People outside' })).toHaveCount(0)
})

test('a program that looks at emails opens the link, follows it and runs the page: nothing is answered, and nobody gets a code', async ({ browser, request, bench }) => {
  const email = address()
  const asked = await ask(bench, email)
  for (const method of ['HEAD', 'GET', 'OPTIONS', 'POST']) await request.fetch(asked.page, { method })
  const { context, page } = await phoneOf(browser)
  for (let times = 0; times < 3; times++) {
    await page.goto(asked.page, { waitUntil: 'networkidle' })
    await expect(page.getByRole('button', { name: 'Send me the code' })).toBeVisible()
  }
  // some write the whole address in small letters first. That is another link, and however often they open it, the one of the person stays open
  const [before, secret] = asked.page.split(/(?<=#.*\.)/) as [string, string]
  for (let times = 0; times < 12; times++) {
    await page.goto('about:blank')
    await page.goto(before + secret.toLowerCase())
    await expect(heading(page, 'This link does not work')).toBeVisible()
  }
  await page.close({ runBeforeUnload: true })
  expect(await bench.tell('outsideIs', { area: 'envoy', invitation: asked.invitation })).toMatchObject({ state: 'asked', link: 1, openedAt: null })
  expect((await bench.tell('mails', { to: email, words: 'Your code is' })).texts).toEqual([])
  await context.close()
})

test('among a thousand people outside: the page of one of them, the inbox and the domains come in less than a second, and a domain is found', { tag: '@speed' }, async ({ browser, page: inside, context, bench }) => {
  const email = address()
  const asked = await ask(bench, email, { area: 'legation' })
  await bench.tell('outsideCrowd', { area: 'legation', id: asked.id, count: 1000 })
  const { context: phone, page } = await phoneOf(browser)
  await listen(context)
  await openWithCode(page, bench, asked, email)
  await expect(heading(page, /Jonas Weber/)).toBeVisible()
  await bench.signInAs(context, 'Adam Admin', { legation: ['administrator', 'approver'] })
  const timed = async (what: string, open: () => Promise<unknown>): Promise<void> => {
    const took: number[] = []
    for (let n = 0; n < 10; n++) {
      const began = Date.now()
      await open()
      took.push(Date.now() - began)
    }
    took.sort((a, b) => a - b)
    console.log(`[FLW-9] ${what}: ${took.join(', ')} ms`)
    expect(took[8]).toBeLessThan(1000)
  }
  await timed('the page of somebody outside', async () => {
    await page.goto('about:blank')
    await page.goto(asked.page)
    await seen(heading(page, /Jonas Weber/))
  })
  await timed('what is asked, in the inbox', async () => {
    await inside.goto(`${bench.address}/areas/legation/inbox/${asked.id}`)
    await seen(inside.getByRole('main').getByText(email).first())
  })
  await timed('1,001 domains', async () => {
    await inside.goto(`${bench.address}/areas/legation/outside`)
    await seen(rows(inside).nth(49))
  })
  // the first fifty, and whoever wants more goes on reading at the first of them
  await expect(rows(inside)).toHaveCount(50)
  await inside.getByRole('button', { name: 'Show 951 more domains' }).click()
  await expect(rows(inside)).toHaveCount(100)
  await expect(rows(inside).nth(50).getByRole('heading')).toBeFocused()
  await expect(inside.getByRole('button', { name: 'Show 901 more domains' })).toBeVisible()
  const search = inside.getByRole('searchbox', { name: 'Domain, package or reason' })
  await search.fill(' CUSTOMER-0007 ')
  await inside.keyboard.press('Enter')
  await expect(rows(inside)).toHaveCount(1)
  await expect(inside).toHaveURL(/outside\?search=CUSTOMER-0007$/)
  await expect(search).toBeFocused()
  await expect.poll(async () => (await heardOn(inside)).filter(({ by }) => by === 'voice').map(({ text }) => text)).toEqual(['The list shows 1 entry.'])
  await search.fill('nowhere')
  await inside.keyboard.press('Enter')
  await expect(inside.getByRole('main')).toContainText('No domain fits.')
  await expectAccessible(inside)
  await inside.goBack()
  await expect(rows(inside)).toHaveCount(1)
  await phone.close()
})

test('the whole way with the keyboard alone, on 320 pixels in the dark, for a name of 200 characters in three alphabets', async ({ browser, context, page: inside, bench }) => {
  const email = address()
  const name = `Jörg <b>שלום</b> 🙂 ${'Ångström-Weißenbacher '.repeat(9)}`.slice(0, 199) + 'Z'
  const asked = await ask(bench, email, { about: 'approval', person: { name } })
  const { context: phone, page } = await phoneOf(browser, { viewport: { width: 320, height: 640 }, colorScheme: 'dark', reducedMotion: 'reduce' })
  const tabTo = async (role: 'button' | 'radio', words: string): Promise<void> => {
    const wanted = page.getByRole(role, { name: words, exact: true })
    await walkTo(page, wanted, { presses: 20, each: async () => expect(await page.evaluate(() => document.activeElement?.matches(':focus-visible'))).toBe(true) })
    await page.waitForTimeout(750)
  }
  await page.goto(asked.page)
  await tabTo('button', 'Send me the code')
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('The code from the email')).toBeFocused()
  await page.keyboard.type(await codeFor(bench, email))
  await page.waitForTimeout(750)
  await page.keyboard.press('Enter')
  await expect(heading(page, /you are asked for an answer$/)).toContainText(name)
  await expect(page.locator('h1 b')).toHaveCount(0)
  await fits(page)
  await expectAccessible(page)
  await tabTo('radio', 'Yes')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('radio', { name: 'No' })).toBeChecked()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('textbox')).toBeFocused()
  await page.keyboard.type('Zu spät 🙂 שלום <b>')
  await tabTo('button', 'Send the answer')
  await page.keyboard.press('Enter')
  await expect(heading(page, 'Thank you')).toBeFocused()
  await fits(page)

  await bench.signInAs(context, 'Adam Admin', { envoy: ['administrator', 'approver'] })
  await inside.setViewportSize({ width: 320, height: 640 })
  await inside.goto(`${bench.address}/areas/envoy/inbox/${asked.id}`)
  await expect(inside.getByRole('main')).toContainText(name)
  await expect(inside.getByRole('main')).toContainText('Zu spät 🙂 שלום <b>')
  await fits(inside)
  await phone.close()
})
