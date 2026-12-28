/** Personal data in an area (SAF-3): what happens with each kind, what stays readable, and what a person reads who decides about a letter that a model wrote with signs. */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'

const isWide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const LETTER = { number: 'L-1', to: 'Magdalena Hollerbach', address: 'Lindenstraße 5, 10117 Berlin', text: 'Dear Magdalena Hollerbach,\n\nwe have changed your address.\n\nYour clinic' }

const WORDS = {
  'en-GB': {
    personal: 'Personal data', count: '19 kinds', search: 'Search the list', entries: '1,000 entries', more: 'Show 200 more', one: '1 entry', nothing: 'Nothing on the list has these letters.',
    rows: [
      ['Names of people, postal addresses, dates of birth', 'What models read', 'Hidden from models'],
      ['Passport numbers, identity card numbers, tax numbers, health insurance numbers, US social security numbers, card numbers, account numbers (IBAN)', 'All texts', 'Hidden everywhere'],
      ['Bank codes', 'What goes out', 'A person decides'],
      ['Email addresses, phone numbers, IP addresses', 'All texts', 'Only counted'],
      ['User names, driving licences, number plates, MAC addresses, places on the map', 'All texts', 'Goes through'],
    ],
  },
  'de-DE': {
    personal: 'Personenbezogene Daten', count: '19 Arten', search: 'Liste durchsuchen', entries: '1.000 Einträge', more: '200 weitere anzeigen', one: '1 Eintrag', nothing: 'Kein Eintrag der Liste enthält diese Buchstaben.',
    rows: [['Namen von Personen, Postanschriften und Geburtsdaten', 'Was Modelle lesen', 'Vor Modellen verborgen']],
  },
} as const

for (const [locale, words] of Object.entries(WORDS)) {
  test(`each kind stands with what happens to it, and the list of what stays readable can be searched: ${locale}`, async ({ browser, bench }) => {
    for (const { colorScheme, width } of [{ colorScheme: 'light', width: 1440 }, { colorScheme: 'dark', width: 1280 }, { colorScheme: 'light', width: 390 }, { colorScheme: 'dark', width: 320 }] as const) {
      const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 } })
      await bench.signInAs(context, 'Ada', { clinic: ['builder'] })
      const page = await context.newPage()
      await page.goto(`${bench.address}/areas/clinic/overview`)
      const table = page.getByRole('table', { name: words.personal })
      await expect(table.getByRole('row').nth(1)).toBeVisible()
      await expect(page.getByText(words.count, { exact: true })).toBeVisible()
      const rows = await table.getByRole('row').evaluateAll((all) => all.slice(1).map((row) => [...row.children].map((cell) => cell.textContent)))
      for (const row of words.rows) expect(rows.map((cells) => cells.join(' | '))).toContain(row.join(' | '))
      expect(rows).toHaveLength(5)

      const list = page.getByRole('region').filter({ has: page.getByRole('searchbox', { name: words.search }) }).last()
      await expect(list).toContainText(words.entries)
      await expect(list.getByRole('listitem')).toHaveCount(20)
      await expect(list.getByRole('listitem').nth(3)).toHaveText('<b>Bold</b> 🏥')
      expect(await isWide(page)).toBeLessThanOrEqual(0)
      await expectAccessible(page)
      if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/rules-${locale}-${colorScheme}-${width}.png`, fullPage: true })
      await list.getByRole('button', { name: words.more }).press('Enter')
      await expect(list.getByRole('listitem')).toHaveCount(220)
      await page.getByRole('searchbox', { name: words.search }).fill('no. 777')
      await expect(list.getByRole('listitem')).toHaveText(['Doctor No. 777'])
      await expect(list).toContainText(words.one)
      await expect(page.locator('[role=status]')).toContainText(words.one)
      await page.getByRole('searchbox', { name: words.search }).fill('nobody has this')
      await expect(list).toContainText(words.nothing)
      expect(await isWide(page)).toBeLessThanOrEqual(0)
      await expectAccessible(page)
      await context.close()
    }
  })
}

test('an area that hides nothing of it has one quiet line, and no list', async ({ context, page, bench }) => {
  await bench.signInAs(context, 'Ada', { finance: ['approver'] })
  await page.goto(`${bench.address}/areas/finance/overview`)
  const table = page.getByRole('table', { name: 'Personal data' })
  await expect(table.getByRole('row')).toHaveCount(3)
  await expect(table.getByRole('row').nth(1)).toHaveText('US social security numbers, card numbers, account numbers (IBAN)All textsHidden everywhere')
  await expect(table.getByRole('row').nth(2)).toContainText('Names of people, postal addresses, dates of birth')
  await expect(table.getByRole('row').nth(2)).toContainText('Goes through')
  await expect(page.getByRole('heading', { name: 'What stays readable' })).toHaveCount(0)
})

test('where names cannot be looked for, the page says so, and why', async ({ context, page, bench }) => {
  await bench.signInAs(context, 'Ada', { clinic: ['operator'] })
  // the machine of the test has the memory: only the word of the Runtime is another one
  await page.route('**/api/v1/areas/clinic', async (route) => {
    const answer = await (await route.fetch()).json()
    await route.fulfill({ json: { ...answer, content: { ...answer.content, namesNotPossible: 'too_little_memory', readable: [] } } })
  })
  await page.goto(`${bench.address}/areas/clinic/overview`)
  await expect(page.getByText('Not possible here: names of people, postal addresses')).toBeVisible()
  await expect(page.getByText('This machine has too little free memory for the program that finds them. It needs 200 MB.')).toBeVisible()
  await expect(page.getByText('it takes in nothing new, and its running work waits', { exact: false })).toBeVisible()
  // nothing on the list yet: what to do first
  await expect(page.getByText('an administrator writes them under content.readable in the settings of this area', { exact: false })).toBeVisible()
  await expectAccessible(page)
})

test('whoever decides about a letter reads the name on it, and whoever only looks reads the sign that the model wrote', async ({ browser, bench }) => {
  const { id, input } = await bench.tell('hiddenLetter', { role: 'approver', letter: LETTER })
  expect(JSON.stringify(input)).not.toContain('Hollerbach')
  for (const { locale, says } of [
    { locale: 'en-GB', says: 'You read the true values here, so that you can decide. The model read signs in place of: names of people, postal addresses.' },
    { locale: 'de-DE', says: 'Sie lesen hier die echten Werte, damit Sie entscheiden können. Das Modell hat Zeichen gelesen statt: Namen von Personen, Postanschriften.' },
  ]) {
    const context = await browser.newContext({ locale, viewport: { width: 390, height: 900 } })
    await bench.signInAs(context, 'Lea', { clinic: ['approver'] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/clinic/inbox/${id}`)
    await expect(page.getByText(says)).toBeVisible()
    await expect(page.getByText('Magdalena Hollerbach', { exact: true })).toBeVisible()
    await expect(page.getByText('Lindenstraße 5, 10117 Berlin', { exact: true })).toBeVisible()
    await expect(page.locator('main')).not.toContainText('[person')
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/letter-${locale}.png`, fullPage: true })
    expect(await isWide(page)).toBeLessThanOrEqual(0)
    await expectAccessible(page)
    await context.close()
  }
  const context = await browser.newContext()
  await bench.signInAs(context, 'Aida', { clinic: ['auditor'] })
  const page = await context.newPage()
  const answers: string[] = []
  page.on('response', async (response) => void (response.url().includes('/api/') && answers.push(await response.text().catch(() => ''))))
  await page.goto(`${bench.address}/areas/clinic/inbox/${id}`)
  await expect(page.getByText(/^\[person 1 \w{5}\]$/)).toBeVisible()
  await expect(page.getByText('You read the true values here', { exact: false })).toHaveCount(0)
  expect(answers.join()).toContain('[person 1')
  expect(answers.join()).not.toContain('Hollerbach')
  await context.close()
})

test('the page with 1,000 entries stands within a second', async ({ context, page, bench }) => {
  await bench.signInAs(context, 'Ada', { clinic: ['builder'] })
  const took: number[] = []
  for (let i = 0; i < 20; i++) {
    const started = performance.now()
    await page.goto(`${bench.address}/areas/clinic/overview`)
    await expect(page.getByText('Doctor No. 3', { exact: true })).toBeVisible()
    took.push(performance.now() - started)
  }
  const p95 = took.toSorted((a, b) => a - b)[18]!
  console.log(`to the content of the page with 1,000 entries: ${Math.round(p95)} ms (p95 of 20)`)
  expect(p95).toBeLessThan(1000)
})
