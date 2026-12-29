/** Personal data in an area (SAF-3): what happens with each kind, what stays readable, and what a person reads who decides about a letter that a model wrote with signs. */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { settled } from './support/settled.ts'

const isWide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const LETTER = { number: 'L-1', to: 'Magdalena Hollerbach', address: 'Lindenstraße 5, 10117 Berlin', text: 'Dear Magdalena Hollerbach,\n\nwe have changed your address.\n\nYour clinic' }

const WORDS = {
  'en-GB': {
    personal: 'Personal data', count: '19 kinds', search: 'Search the list', entries: '1,000 entries', more: 'Show 200 more', one: '1 entry', nothing: 'Nothing on the list has these letters.',
    rows: [
      ['Names of people, postal addresses, dates of birth', 'What models read', 'Hidden from models'],
      ['Passport numbers, identity card numbers, tax numbers, health insurance numbers, US social security numbers, card numbers, account numbers (IBAN)', 'All texts', 'Hidden everywhere'],
      ['Bank codes and account numbers', 'What goes out', 'A person decides'],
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
      await expect.poll(() => isWide(page)).toBeLessThanOrEqual(0)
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
      await expect.poll(() => isWide(page)).toBeLessThanOrEqual(0)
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
    await expect.poll(() => isWide(page)).toBeLessThanOrEqual(0)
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

test('each role sees what it may, its routes give no more, and the other area does not know that there is one', async ({ browser, bench }) => {
  const { id } = await bench.tell('hiddenLetter', { role: 'approver', letter: { ...LETTER, number: 'L-2' } })
  const at = `${bench.address}/api/v1/areas/clinic`
  const headers = { origin: new URL(bench.address).origin }
  // whoever has nothing to do with an approval is not told that it exists
  const WHO = { administrator: 404, operator: 200, approver: 200, builder: 404, auditor: 200, 'head-nurse': 404 } as const
  for (const [role, letter] of Object.entries(WHO)) {
    const context = await browser.newContext()
    await bench.signInAs(context, `One ${role}`, { clinic: [role] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/clinic/overview`)
    // a role that only a package knows has no overview
    const isOffered = role !== 'head-nurse'
    if (isOffered) await expect(page.getByRole('table', { name: 'Personal data' }).getByRole('row')).toHaveCount(6)
    else await expect(page.getByRole('heading', { name: 'There is no such page' })).toBeVisible()
    expect([role, (await context.request.get(at)).status()]).toEqual([role, isOffered ? 200 : 403])

    const answer = await context.request.get(`${at}/approvals/${id}`)
    expect([role, answer.status()]).toEqual([role, letter])
    const text = await answer.text()
    expect([role, text.includes('Hollerbach')]).toEqual([role, role === 'approver'])
    if (role !== 'approver') {
      const refused = await context.request.post(`${at}/approvals/${id}/decide`, { headers, data: { answer: 'yes' } })
      expect([role, refused.ok() ? (await refused.json()).outcome : refused.status()]).toEqual([role, letter === 200 ? 'refused' : 404])
      expect(await refused.text()).not.toContain('Hollerbach')
    }
    await context.close()
  }

  const context = await browser.newContext()
  await bench.signInAs(context, 'Grace', { finance: ['administrator', 'operator', 'approver', 'builder', 'auditor'] })
  for (const path of ['', '/inbox', `/approvals/${id}`]) {
    const answer = await context.request.get(at + path)
    expect([path, answer.status()]).toEqual([path, 404])
    expect(await answer.text()).not.toMatch(/Clinic|Hollerbach|person 1/)
  }
  expect((await context.request.get(`${at.replace('/clinic', '/finance')}/approvals/${id}`)).status()).toBe(404)
  expect((await context.request.post(`${at}/approvals/${id}/decide`, { headers, data: { answer: 'yes' } })).status()).toBe(404)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/clinic/overview`)
  await expect(page.getByRole('main')).not.toContainText('Personal data')
  await context.close()
})

test('a slow answer, a broken one and none: the page says so, and stands after the next try', async ({ context, page, bench }) => {
  test.setTimeout(180_000)
  await bench.signInAs(context, 'Ada', { clinic: ['builder'] })
  const table = page.getByRole('table', { name: 'Personal data' })
  let how: 'slow' | 'broken' | 'none' | 'well' = 'slow'
  await page.route('**/api/v1/areas/clinic', async (route) => {
    if (how === 'broken') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r-9' } }) })
    if (how === 'none') return route.abort('connectionrefused')
    if (how === 'slow') await new Promise((done) => setTimeout(done, 5_000))
    return route.continue()
  })
  await page.goto(`${bench.address}/areas/clinic/overview`)
  // what the page does not know yet, it does not say
  await expect(page.getByRole('main')).toContainText('Loading')
  await expect(table).toHaveCount(0)
  await expect(table.getByRole('row')).toHaveCount(6, { timeout: 10_000 })
  for (const next of ['broken', 'none'] as const) {
    how = next
    await page.reload()
    await expect(page.getByRole('main')).toContainText(next === 'broken' ? 'Something went wrong in the Runtime.' : 'Nothing came yet.')
    await expect(table).toHaveCount(0)
    // it asks again by itself
    how = 'well'
    await expect(table.getByRole('row')).toHaveCount(6, { timeout: 45_000 })
  }
})

test('the whole way with the keyboard, with the same letter in two tabs: one yes, and both say the same', async ({ context, page, bench }) => {
  const { id } = await bench.tell('hiddenLetter', { role: 'approver', letter: { ...LETTER, number: 'L-3' } })
  await bench.signInAs(context, 'Lea', { clinic: ['approver'] })
  await page.goto(`${bench.address}/areas/clinic/inbox/${id}`)
  const second = await context.newPage()
  await second.goto(`${bench.address}/areas/clinic/inbox/${id}`)
  for (const one of [page, second]) await expect(one.getByText('Magdalena Hollerbach', { exact: true })).toBeVisible()
  await page.bringToFront()
  await settled(page)
  const yes = page.getByRole('main').getByRole('button', { name: /^(Yes|Approve|Send)/ }).first()
  for (let i = 0; i < 60 && !(await yes.evaluate((element) => element === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(yes).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toContainText(/Nothing waits for you\.|This is the next one\./)
  // whoever decided still reads what they decided about
  for (const one of [page, second]) {
    await one.goto(`${bench.address}/areas/clinic/inbox/${id}`)
    await expect(one.getByText('Magdalena Hollerbach', { exact: true })).toBeVisible()
    await expect(one.getByRole('main').getByRole('button', { name: /^(Yes|Approve|Send)/ })).toHaveCount(0)
  }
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
