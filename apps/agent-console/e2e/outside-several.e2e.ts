/**
 * Several people outside the company of whom enough have to say yes (STP-3): the card "Who has to say yes" with how it stands, one more person, another
 * address, the reminder at once, and the page of somebody who can also say that they do not answer.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { saidIn } from './support/said.ts'
import { askedOnceMore, settled } from './support/settled.ts'
import { walkTo } from './support/walk.ts'

const AREA = 'envoy'
const PRICE = {
  title: 'Is the new price right?',
  text: 'Is the price of order PO-2291 right for a supplier of this part?',
  form: { type: 'object', properties: { answer: { type: 'string', enum: ['yes', 'no'], title: 'Your answer' }, note: { type: 'string', maxLength: 1000, title: 'What do you want to tell us?' } }, required: ['answer'] },
  details: { answer: { options: { yes: 'Yes, it is right', no: 'No, something is wrong' } } },
}
const RULE = { enough: 3, yes: { field: 'answer', is: 'yes' }, remindMs: 2 * 86_400_000, endMs: 5 * 86_400_000 }
const WORDS = {
  subject: 'Is this price right?',
  text: 'Please check the new price, so that we can order.',
  facts: [{ label: 'Price', value: '€4,200.00' }, { label: 'Order', value: 'PO-2291' }],
  button: 'Yes, it is right',
  no: 'No, something is wrong',
  page: 'Please check the new price for order PO-2291, so that we can order.',
}
interface Several {
  id: string
  run: string
  /** The address of the first, of the second and so on. */
  emails: string[]
  pages: string[]
  invitations: string[]
}
/** No other test has asked at these addresses. */
async function several(bench: Bench, count = 8, { rule = {}, person = {}, ...more }: { rule?: object; person?: object; area?: string; about?: string; groups?: string[]; [option: string]: unknown } = {}): Promise<Several> {
  const mark = crypto.randomUUID().slice(0, 6)
  const all = Array.from({ length: count }, (_, at) => ({ email: `offers-${at + 1}-${mark}@weber.test`, name: `Supplier ${at + 1}`, ...WORDS, ...person, ...(more.groups && { group: more.groups[at % more.groups.length] }) }))
  const about = more.about ?? 'question'
  const { id, run } = await bench.tell('outsider', { area: AREA, ...(about === 'question' && PRICE), ...more, from: 'Prices of suppliers', person: all[0], others: all.slice(1), rule: { ...RULE, ...(about === 'approval' && { yes: undefined }), ...rule } })
  const { links } = await bench.tell('outsiders', { area: more.area ?? AREA, about, id })
  return { id, run, emails: all.map(({ email }) => email), pages: links.map(({ page }: { page: string }) => page), invitations: links.map(({ invitation }: { invitation: string }) => invitation) }
}
const codeIn = async (bench: Bench, to: string): Promise<string> => /\b(\d{3} \d{3})\b/.exec((await bench.tell('mail', { to, words: 'Your code is' })).text)![1]!
const press = async (page: Page, name: string): Promise<void> => {
  const button = page.getByRole('button', { name, exact: true })
  await expect(button).toBeVisible()
  await settled(page)
  await button.click()
}
const PHONE = { width: 390, height: 844 }
const phoneOf = async (browser: Browser, options: Parameters<Browser['newContext']>[0] = {}): Promise<{ context: BrowserContext; page: Page }> => {
  const context = await browser.newContext({ viewport: PHONE, hasTouch: true, ...options })
  return { context, page: await context.newPage() }
}
const enter = async (page: Page, bench: Bench, address: string, email: string): Promise<void> => {
  await page.goto(address)
  await press(page, 'Send me the code')
  await page.getByLabel('The code from the email').fill(await codeIn(bench, email))
  await press(page, 'Open the page')
  await expect(page.getByRole('heading', { level: 1, name: /you are asked for an answer$/ })).toBeFocused()
}
const says = async (page: Page, answer: 'yes' | 'no'): Promise<void> => {
  await page.getByRole('radio', { name: answer === 'yes' ? 'Yes, it is right' : 'No, something is wrong' }).check()
  await press(page, 'Send the answer')
  await expect(page.getByRole('heading', { level: 1, name: 'Thank you' })).toBeFocused()
}
const card = (page: Page) => page.getByRole('region', { name: 'Who has to say yes' })
const row = (page: Page, name: string) => card(page).getByRole('listitem').filter({ has: page.getByRole('heading', { name: new RegExp(`^${name} `) }) })
const picture = async (page: Page, name: string): Promise<void> => void (process.env.PICTURES && (await page.screenshot({ path: `${process.env.PICTURES}/several-${name}.png`, fullPage: true })))

test('eight suppliers, three have to say yes: the links of the email choose the answer, the card says how it stands, and the third yes settles it', async ({ browser, context, page: inside, bench }) => {
  test.slow()
  const { id, emails, pages } = await several(bench)
  await bench.signInAs(context, 'Mia Member', { envoy: ['approver'] })
  await inside.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(card(inside)).toContainText('Rule: 3 of them have to say yes')
  await expect(card(inside)).toContainText('Yes: 0, no: 0. 3 more yes are missing.')
  await expect(card(inside)).toContainText('8 of up to 20 people. A reminder after 2 days, an end after 5 days.')
  // what can be done for one of them stands behind their line
  await expect(card(inside).getByRole('button')).toHaveText(['+ Person', 'Remind now'])
  await row(inside, 'Supplier 3').getByText('Steps, email and link').click()
  await expect(row(inside, 'Supplier 3').getByRole('button')).toHaveText(['Send a new link', 'Another address', 'Take back'])
  await expect(row(inside, 'Supplier 3')).toContainText('€4,200.00')
  // nobody of the area is asked for this one: the others can still settle it
  await row(inside, 'Supplier 3').getByRole('button', { name: 'Take back' }).click()
  await expect(row(inside, 'Supplier 3')).toContainText('People here are asked when too few others are left.')
  await row(inside, 'Supplier 3').getByRole('button', { name: 'Go back' }).click()
  await expectAccessible(inside)
  await picture(inside, 'card-begins')

  // the email has the facts, and a link for the yes and one for the no
  const { text } = await bench.tell('mail', { to: emails[0], words: `/answer/${AREA}#` })
  expect(text).toContain('Price: €4,200.00')
  expect(text).toContain(`${pages[0]}.yes`)
  expect(text).toContain(`${pages[0]}.no`)

  const phone = await phoneOf(browser)
  await enter(phone.page, bench, `${pages[0]}.yes`, emails[0]!)
  // the button of the email has only chosen: nothing counts before it is sent
  await expect(phone.page.getByRole('radio', { name: 'Yes, it is right' })).toBeChecked()
  await expect(phone.page.getByRole('definition').first()).toHaveText('€4,200.00')
  await expectAccessible(phone.page)
  await fits(phone.page)
  await picture(phone.page, 'page-yes')
  await phone.page.getByLabel('What do you want to tell us?').fill('Good until March.')
  await press(phone.page, 'Send the answer')
  await expect(phone.page.getByRole('heading', { level: 1, name: 'Thank you' })).toBeFocused()

  const other = await phoneOf(browser)
  await enter(other.page, bench, `${pages[1]}.no`, emails[1]!)
  await expect(other.page.getByRole('radio', { name: 'No, something is wrong' })).toBeChecked()
  await expect(other.page.getByRole('radio', { name: 'Yes, it is right' })).not.toBeChecked()
  // whoever changes their mind chooses the other one
  await says(other.page, 'no')

  await inside.reload()
  await expect(card(inside)).toContainText('Yes: 1, no: 1. 2 more yes are missing.')
  await expect(row(inside, 'Supplier 1')).toContainText('Said yes')
  await expect(row(inside, 'Supplier 1')).toContainText('Good until March.')
  await expect(row(inside, 'Supplier 2')).toContainText('Said no')
  await expect(row(inside, 'Supplier 3')).toContainText('Asked')
  await expectAccessible(inside)
  await picture(inside, 'card-half')

  // somebody has the page open, and has written, while the others settle it
  const slow = await phoneOf(browser)
  await enter(slow.page, bench, `${pages[6]}.yes`, emails[6]!)
  await slow.page.getByLabel('What do you want to tell us?').fill('Only from ten pieces.')
  // the page looks again every quarter of a minute and would say it by itself: here the press comes first
  await askedOnceMore(slow.page)
  const isPressed = Promise.withResolvers<void>()
  await slow.page.route('**/api/v1/outside/**', async (route) => {
    if (route.request().method() === 'GET') await isPressed.promise
    await route.continue()
  })

  for (const at of [2, 3]) {
    const one = await phoneOf(browser)
    await enter(one.page, bench, pages[at]!, emails[at]!)
    // without a button of the email nothing is chosen
    await expect(one.page.getByRole('radio', { checked: true })).toHaveCount(0)
    await says(one.page, 'yes')
    await one.context.close()
  }
  await inside.reload()
  await expect(card(inside)).toContainText('Yes: 3, no: 1. That is enough, so it is settled.')
  for (const name of ['Supplier 5', 'Supplier 8']) await expect(row(inside, name)).toContainText('Not needed any more')
  await expect(card(inside).getByRole('button', { name: /Person|Remind|Take back|new link/ })).toHaveCount(0)
  await expectAccessible(inside)
  await picture(inside, 'card-settled')
  // the others hear it, and their link says the same
  expect((await bench.tell('mail', { to: emails[7], words: 'Settled:' })).text).toContain('Is this price right?')
  const late = await phoneOf(browser)
  await late.page.goto(pages[7]!)
  await expect(late.page.getByRole('heading', { level: 1, name: 'No answer is needed any more' })).toBeVisible()
  await press(slow.page, 'Send the answer')
  isPressed.resolve()
  await expect(slow.page.getByRole('heading', { level: 1, name: 'No answer is needed any more' })).toBeVisible()
  await inside.reload()
  await expect(row(inside, 'Supplier 7')).toContainText('Not needed any more')
  await expect(card(inside)).toContainText('Yes: 3, no: 1.')
  await Promise.all([phone.context.close(), other.context.close(), late.context.close(), slow.context.close()])
})

test('one more person and another address: what is wrong stands at its field, nobody is asked twice, and the new one answers', async ({ browser, context, page, bench }) => {
  const { id, emails, invitations } = await several(bench, 3)
  await bench.tell('mailRefused', { area: AREA, invitation: invitations[1] })
  await listen(context)
  await bench.signInAs(context, 'Mia Member', { envoy: ['approver'] })
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(row(page, 'Supplier 2')).toContainText('The email did not arrive')
  // two are left, and three are needed
  await expect(card(page)).toContainText('Those who can still answer are too few.')
  await picture(page, 'card-refused')

  const dialog = page.getByRole('dialog')
  await settled(page)
  await row(page, 'Supplier 2').getByRole('button', { name: 'Another address for Supplier 2' }).click()
  await expect(dialog.getByRole('heading', { name: 'Ask at another address in the place of Supplier 2' })).toBeVisible()
  await expect(dialog.getByLabel(/^Name/)).toHaveValue('Supplier 2')
  await expectAccessible(page)
  await settled(page)
  await dialog.getByRole('button', { name: 'Ask this person' }).click()
  await expect(dialog.getByLabel('Email address')).toBeFocused()
  await expect(dialog).toContainText('Write the address first.')
  const ask = async (email: string): Promise<void> => {
    await dialog.getByLabel('Email address').fill(email)
    await settled(page)
    await dialog.getByRole('button', { name: 'Ask this person' }).click()
  }
  await ask('not an address')
  await expect(dialog.getByRole('alert')).toContainText('This is not an email address')
  await ask(emails[0]!.toUpperCase())
  await expect(dialog.getByRole('alert')).toContainText('This address was asked already.')
  await ask('offers@elsewhere.test')
  await expect(dialog.getByRole('alert')).not.toBeEmpty()
  await picture(page, 'dialog-refused')
  await ask(` second-${emails[1]} `)
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text)).toEqual(['An email with a link is on its way.'])
  await expect(card(page)).not.toContainText('Those who can still answer are too few.')
  const instead = card(page).getByRole('listitem').filter({ hasText: `second-${emails[1]}` })
  await expect(instead).toContainText('Asked in the place of Supplier 2.')
  await expect(instead).toContainText('Added by Mia Member.')
  await expect(row(page, 'Supplier 2').getByRole('button')).toHaveCount(0)

  await settled(page)
  await card(page).getByRole('button', { name: '+ Person' }).click()
  await dialog.getByLabel(/^Name/).fill('Supplier 9')
  await ask(`ninth-${emails[0]}`)
  await expect(dialog).toHaveCount(0)
  await expect(row(page, 'Supplier 9')).toContainText('Added by Mia Member.')
  await expect(card(page)).toContainText('4 of up to 20 people.')
  await expectAccessible(page)

  const { links } = await bench.tell('outsiders', { area: AREA, id })
  const phone = await phoneOf(browser)
  await enter(phone.page, bench, `${links.at(-1).page}.yes`, `ninth-${emails[0]}`)
  await expect(phone.page.getByRole('heading', { level: 1 })).toHaveText('Supplier 9, you are asked for an answer')
  await press(phone.page, 'Send the answer')
  await expect(phone.page.getByRole('heading', { level: 1, name: 'Thank you' })).toBeFocused()
  await page.reload()
  await expect(row(page, 'Supplier 9')).toContainText('Said yes')
  await phone.context.close()
})

test('the reminder at once goes to everybody who has not answered, and nobody gets a second one', async ({ browser, context, page, bench }) => {
  const { id, emails, pages } = await several(bench, 3)
  const phone = await phoneOf(browser)
  await enter(phone.page, bench, pages[0]!, emails[0]!)
  await says(phone.page, 'yes')
  await phone.context.close()
  await bench.signInAs(context, 'Mia Member', { envoy: ['approver'] })
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await press(page, 'Remind now')
  await expect(saidIn(page)).toContainText(['A reminder is on its way to 2 people. Nobody gets a second one.'])
  await expect(card(page).getByRole('button', { name: 'Remind now' })).toHaveCount(0)
  await expect(row(page, 'Supplier 2')).toContainText('Reminded once')
  await expect(row(page, 'Supplier 1')).not.toContainText('Reminded once')
  await expectAccessible(page)
  for (const email of emails.slice(1)) expect((await bench.tell('mail', { to: email, words: 'we have not heard from you yet' })).text).toContain('Is this price right?')
  await page.reload()
  await expect(card(page).getByRole('button', { name: 'Remind now' })).toHaveCount(0)
})

test('whoever cannot answer the form says no with a reason, from the link of the email, and the people here read why', async ({ browser, context, page: inside, bench }) => {
  const { id, emails, pages } = await several(bench, 2, { rule: { enough: 'one', yes: undefined }, person: { no: 'We do not make this part' } })
  const phone = await phoneOf(browser, { viewport: { width: 320, height: 640 }, colorScheme: 'dark' })
  const { page } = phone
  await enter(page, bench, `${pages[0]}.no`, emails[0]!)
  const decline = page.getByRole('group').filter({ hasText: 'We do not make this part' })
  await expect(decline.getByRole('textbox')).toBeVisible()
  await expectAccessible(page)
  await fits(page)
  await press(page, 'Send this no')
  await expect(decline.getByRole('textbox')).toBeFocused()
  await expect(decline.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true')
  await decline.getByRole('textbox').fill('We stopped in spring. <b>Sorry</b>')
  await picture(page, 'page-decline')
  await press(page, 'Send this no')
  await expect(page.getByRole('heading', { level: 1, name: 'Thank you' })).toBeFocused()
  await expect(page.getByRole('main')).toContainText('You said no, and it has arrived.')
  await phone.context.close()

  await bench.signInAs(context, 'Mia Member', { envoy: ['approver'] })
  await inside.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(card(inside)).toContainText('Rule: One of them has to say yes')
  await expect(row(inside, 'Supplier 1')).toContainText('We stopped in spring. <b>Sorry</b>')
  await expect(row(inside, 'Supplier 1')).toContainText('Said no')
  await expect(card(inside)).toContainText('1 more yes is missing.')
})

test('one of each group has to say yes to an action: the card names the groups that are missing, and whoever asks one more person cannot decide any more', async ({ browser, context, page: inside, bench }) => {
  const { id, emails, pages } = await several(bench, 4, { about: 'approval', groups: ['Works council', 'Data protection'], rule: { enough: 'each_group' } })
  await bench.signInAs(context, 'Mia Member', { envoy: ['approver'] })
  await inside.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(card(inside)).toContainText('Rule: One of each group has to say yes')
  await expect(card(inside)).toContainText('A yes is missing from: Works council and Data protection.')
  const phone = await phoneOf(browser)
  await enter(phone.page, bench, `${pages[0]}.yes`, emails[0]!)
  await expect(phone.page.getByRole('radio', { name: 'Yes, it is right' })).toBeChecked()
  await press(phone.page, 'Send the answer')
  await expect(phone.page.getByRole('heading', { level: 1, name: 'Thank you' })).toBeFocused()
  await phone.context.close()
  await inside.reload()
  await expect(card(inside)).toContainText('A yes is missing from: Data protection.')
  await expect(inside.getByRole('button', { name: 'Book the refund: EUR 800.00' })).toBeVisible()
  // the groups stand below each other, and so do the states, however long the words are
  for (const words of [/^(?:Works council|Data protection)$/, /^(?:Said yes|Asked|Not needed any more)$/]) {
    const lefts = await card(inside).getByRole('listitem').getByText(words).evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().left)))
    expect(lefts).toHaveLength(4)
    expect(new Set(lefts).size).toBe(1)
  }

  const dialog = inside.getByRole('dialog')
  await settled(inside)
  await card(inside).getByRole('button', { name: '+ Person' }).click()
  await expect(dialog).toContainText('After this you cannot decide it yourself any more.')
  await dialog.getByLabel('Email address').fill(`more-${emails[1]}`)
  await settled(inside)
  await dialog.getByRole('button', { name: 'Ask this person' }).click()
  await expect(dialog).toContainText('Choose the group for which this person speaks.')
  await expect(dialog.getByLabel('Group')).toBeFocused()
  await dialog.getByLabel('Group').selectOption('Data protection')
  await expectAccessible(inside)
  await settled(inside)
  await dialog.getByRole('button', { name: 'Ask this person' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(inside.getByRole('main')).toContainText('or you chose somebody outside who answers it. Another person has to decide.')
  await expect(inside.getByRole('button', { name: 'Book the refund: EUR 800.00' })).toHaveCount(0)
  await picture(inside, 'card-groups')
})

test('the card and its window fit a phone in the dark, in German, and the keyboard alone reaches everything', async ({ browser, bench }) => {
  const context = await browser.newContext({ locale: 'de-DE' })
  const page = await context.newPage()
  const long = 'Lieferantenvereinigung-Oberschwaben-Bodensee-'.repeat(4)
  const { id, invitations } = await several(bench, 3, { person: { name: `${long}<b>שלום</b>` } })
  await bench.tell('mailRefused', { area: AREA, invitation: invitations[0] })
  await bench.signInAs(context, 'Mia Member', { envoy: ['approver'] })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 640 })
    await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
    await expect(page.getByRole('region', { name: 'Wer Ja sagen muss' })).toBeVisible()
    await fits(page)
    await expectAccessible(page)
    await picture(page, `card-${width}-dark`)
  }
  const more = page.getByRole('button', { name: '+ Person' })
  await walkTo(page, more)
  await settled(page)
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await fits(page)
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(more).toBeFocused()
  await context.close()
})
