/**
 * Which telephones agents reach (#2215, docs/agents/telephone-numbers.md): an administrator says where a number without a country is at home and which countries are
 * reached. Whoever is asked for a yes reads what nobody sees in a row of digits: the country, what the agent has made of it, and where it is from.
 */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { invoice, talking } from './support/talk.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const part = (page: Page, name = 'Which telephones agents reach'): Locator => page.getByRole('region', { name, exact: true })

test('an administrator says where a number without a country is at home, which countries are reached, and what may cost more', async ({ page, context, bench, browser }) => {
  test.setTimeout(90_000)
  const area = 'phone-exchange'
  await bench.signInAs(context, 'Ada of the exchange', { [area]: ['administrator'] })
  await page.goto(`${bench.address}/areas/${area}/access`)
  const home = part(page).getByLabel('A number without a country belongs to')
  await expect(home).toHaveValue('')
  await expect(home.locator('option').first()).toHaveText('Not said (Japan by the clock of this area)')
  await expect(part(page).getByLabel('A number that costs more than an ordinary call')).toHaveValue('ask')
  await expect(part(page).getByLabel('A number of another country')).toHaveCount(0)
  await looksRight(page)

  // without a country nothing would go out at all: it says so, and the field has the focus
  await part(page).getByRole('switch', { name: 'Agents reach only these countries' }).click()
  const numbers = part(page).getByLabel('Numbers that may be reached all the same')
  await numbers.fill('+49 180 1234567\n0180 7654321')
  await part(page).getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(part(page)).toContainText('Name at least one country, or let agents reach every one.')
  await expect(part(page)).toContainText('“0180 7654321” is no telephone number with its country, such as +49 180 1234567.')
  const add = part(page).getByLabel('Add a country')
  await expect(add).toBeFocused()
  await expectAccessible(page)

  await home.selectOption({ label: 'Germany' })
  await expect(part(page).getByRole('listitem').filter({ hasText: 'Germany (where a number without a country belongs)' })).toBeVisible()
  for (const country of ['Switzerland', 'Austria', 'France']) await add.selectOption({ label: country })
  // in the order of the alphabet, and one that is there already is no choice any more
  await expect(part(page).getByRole('group', { name: 'Countries' }).getByRole('listitem')).toHaveText([/^Germany/, /^Austria/, /^France/, /^Switzerland/])
  await expect(add.locator('option', { hasText: 'Austria' })).toHaveCount(0)
  await part(page).getByRole('listitem').filter({ hasText: 'France' }).getByRole('button', { name: 'Remove' }).click()
  await expect(add).toBeFocused()
  await part(page).getByLabel('A number of another country').selectOption({ label: 'Nothing goes out' })
  await numbers.fill('+49 180 1234567')
  await part(page).getByRole('button', { name: 'Save', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('Our customers are in these three')
  for (const line of ['A number without a country belongs to: Germany, before Not said', 'Countries: Austria, Germany and Switzerland, before Agents reach every country', 'A number of another country: Nothing goes out, before A person decides', 'Numbers that may be reached all the same: +49 180 1234567, before none'])
    await expect(dialog.getByRole('listitem').filter({ hasText: line })).toHaveCount(1)
  await expect(dialog).toContainText('It holds for the next message and the next call')
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(part(page)).toContainText('Which telephones agents reach is changed.')
  await page.reload()
  await expect(home).toHaveValue('DE')
  await expect(part(page).getByRole('group', { name: 'Countries' }).getByRole('listitem')).toHaveText([/^Germany/, /^Austria/, /^Switzerland/])
  // whoever takes another home keeps the one before among the countries
  await home.selectOption({ label: 'Austria' })
  await expect(part(page).getByRole('group', { name: 'Countries' }).getByRole('listitem')).toHaveText([/^Austria \(where/, /^Germany/, /^Switzerland/])

  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(part(page, 'Welche Telefone Agenten erreichen')).toContainText('Österreich (dorthin gehört eine Nummer ohne Land)')
  await fits(page)

  // whoever only looks reads what holds
  const others = await browser.newContext()
  const other = await others.newPage()
  await bench.signInAs(others, 'Victor of the exchange', { [area]: ['auditor'] })
  await other.goto(`${bench.address}/areas/${area}/access`)
  for (const line of ['A number without a country belongs to Germany, and agents are told so.', 'Agents reach only: Austria, Germany and Switzerland. To a number of another country nothing goes out.', 'About a number that costs more than an ordinary call a person decides.', 'One number may be reached all the same.'])
    await expect(part(other)).toContainText(line)
  await expect(part(other).getByRole('combobox')).toHaveCount(0)
  await others.close()
})

const text = (role: string, number: string, to: unknown, more: object) =>
  ({ role, caseKey: number, title: `Send the text message ${number}`, input: { to, text: 'Your lamps are on their way.' }, amount: null, limits: [], agent: 'writer', askedBy: 'phone-check', because: null, ...more })

test('whoever is asked reads that the agent has added the country, and gives it the right number with one press', async ({ context, bench }) => {
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const added = { path: '/to', address: '+441712345678', near: ['+491712345678'], phone: { is: 'added', country: 'GB', read: '0171 2345678' } }
  const asked = await bench.tell('ask', text(role, 'T-1', '+441712345678', { unread: [added], phones: [{ path: '/to', country: 'GB', kind: 'landline', from: { by: 'others' } }] }))
  const far = Array.from({ length: 40 }, (_, at) => `+269321${2000 + at}`)
  const many = await bench.tell('ask', text(role, 'T-2', far, {
    agent: null, phones: far.map((_, at) => ({ path: `/to/${at}`, country: 'KM', kind: null, from: { by: 'system', title: 'Read the form' } })),
    checks: [{ check: 'telephone numbers', says: 'ask', reason: 'It reaches a telephone in a country that this area has not named: Comoros (KM). A person decides.' }],
  }))
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  const title = main.getByText('to: the agent has put the country in front by itself')
  await expect(title).toBeVisible()
  await expect(main.getByText('It has read “0171 2345678”, without a country, and nothing beside it says that it is this one: United Kingdom. If it is wrong, a stranger gets the message. Most likely +491712345678 is meant.')).toBeVisible()
  await expect(main.getByRole('list', { name: 'The telephones that this reaches' }).getByRole('listitem')).toHaveText(['to: telephone, United Kingdom, landline. The number stands in what the case began with or in a file of it.'])
  await expect(page.getByRole('region', { name: 'Why you are asked' })).toContainText('A telephone number in this request costs more than an ordinary call, is in a country that this area has not named, or is not as the agent has read it.')
  const no = main.getByRole('button', { name: 'No, take +491712345678' })
  expect((await title.boundingBox())!.y).toBeLessThan((await no.boundingBox())!.y)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('to: Das Land hat der Agent von sich aus davorgesetzt')).toBeVisible()
  await expect(main.getByText('to: Telefon, Vereinigtes Königreich, Festnetz.')).toBeVisible()
  await fits(page)
  await page.getByLabel('Sprache').selectOption('en')
  await no.click()
  await expect(page.getByText('You said no to “Send the text message T-1”.')).toBeVisible()
  expect(await (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)).json()).toMatchObject({
    state: 'refused', decisions: [{ answer: 'no', reason: 'The number is +491712345678, not +441712345678.', wanted: { to: '+491712345678', text: 'Your lamps are on their way.' } }],
  })

  // forty numbers of a far country are one line, and the reason stands there in the words of the page
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${many.id}`)
  await expect(main.getByRole('list', { name: 'The telephones that this reaches' }).getByRole('listitem')).toHaveText(['40 telephones: Comoros. The numbers are from “Read the form”.'])
  const why = page.getByRole('region', { name: 'Why you are asked' })
  await expect(why).toContainText('It reaches a telephone in a country that this area has not named: Comoros (KM). A person decides.')
  await expectAccessible(page)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(page.getByRole('region', { name: 'Warum Sie gefragt werden' })).toContainText('Das erreicht ein Telefon in einem Land, das dieser Bereich nicht genannt hat: Komoren (KM). Ein Mensch entscheidet.')
})

test('the card in a conversation says it too', async ({ bench, context }) => {
  // a made-up refund reaches no telephone, so the answer about this request has one from here
  await context.route(/\/approvals\/[^/]+$/, async (route) => {
    const response = await route.fetch()
    const phone = { is: 'landline', country: 'DE', read: null }
    await route.fulfill({ response, json: { ...(await response.json()), unread: [{ path: ['to'], address: '+49 30 1234567', near: [], phone }], phones: [{ path: ['to'], country: 'DE', kind: 'landline', isHome: false, from: { by: 'person', title: null } }] } })
  })
  const number = invoice()
  const { page, card } = await talking(bench, context, `Please pay 48.09 back for ${number}.`, { invoices: { [number]: '48.09' } })
  const mine = card('Book a refund: EUR 48.09')
  await expect(mine.getByText('to: a text message goes to a landline')).toBeVisible()
  await expect(mine.getByText('to: telephone, Germany, landline. A person has written the number.')).toBeVisible()
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
})
