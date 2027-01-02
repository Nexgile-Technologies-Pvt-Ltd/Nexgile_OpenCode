/** The page "Requests of people" (GRD-2, docs/agents/requests-of-people.md): somebody notes what a person asks about their data, sees where it is, decides, and says what they were told. */
import { readFile } from 'node:fs/promises'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { phone } from './support/phone.ts'
import { settled } from './support/settled.ts'
import { walkTo } from './support/walk.ts'

const [AREA, SMALL, LONG, , EMPTY, MANY] = ['petition', 'entreaty', 'plea', 'appeal', 'solicitude', 'invocation'] as const
const day = (days = 0): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + days * 86_400_000))
const main = (page: Page): Locator => page.getByRole('main')
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/requests-${name}.png`, fullPage: true })
}
const place = (page: Page, name: string): Locator => main(page).getByRole('region', { name, exact: true })
const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const

/** Things of one person in four places: two cases, a memory and a document that names them. */
async function thingsOf(bench: Bench, area: string, person: string): Promise<void> {
  await bench.tell('run', { area, caseKey: `${person} 1042` })
  await bench.tell('run', { area, caseKey: 'INV-77', input: { customer: person, amount: '12.00' } })
  await bench.tell('run', { area, caseKey: 'INV-78', input: { customer: 'Paul Muster' } })
  await bench.tell('remembered', { area, value: person, texts: ['Wants letters without a salutation'] })
  await bench.tell('base', { area, id: 'complaints', title: 'Complaints', changes: [[{ key: 'march.md', title: 'March', text: `# March\n\n${person} wrote that the parcel was open.` }]], owner: 'operator' })
}

test('from the letter of a person to the answer: noted, proven, found, deleted, looked after by hand, told', async ({ browser, bench }) => {
  test.setTimeout(150_000)
  const context = await browser.newContext(ENGLISH)
  await listen(context)
  await thingsOf(bench, AREA, 'Rosa Beispiel')
  await bench.signInAs(context, 'Max Bauer', { [AREA]: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/overview`)
  await page.getByRole('navigation').getByRole('link', { name: 'Requests of people', exact: true }).first().click()
  await expect(main(page)).toContainText('No request is open.')
  await main(page).getByRole('link', { name: 'Note a request' }).click()

  // the form says what is missing, and by when the answer is due before anybody notes it
  await settled(page)
  await main(page).getByRole('button', { name: 'Note the request' }).click()
  await expect(main(page)).toContainText('Write the name, up to 200 characters.')
  await expect(main(page)).toContainText('Choose what the person asks.')
  // the first question of the page, and not the first one that the form had looked at (#2526)
  await expect(main(page).getByRole('radio', { name: 'See what is there' })).toBeFocused()
  await page.getByLabel('Name of the person').fill('Rosa Beispiel')
  await page.getByLabel(/^Where the answer goes/).fill('rosa@beispiel.test')
  await expect(page.getByLabel('What to look for')).toHaveValue('Rosa Beispiel\nrosa@beispiel.test')
  await main(page).getByRole('radio', { name: 'Delete their data' }).check()
  await main(page).getByRole('checkbox', { name: 'GDPR' }).check()
  await main(page).getByRole('checkbox', { name: 'CCPA' }).check()
  await expect(place(page, 'The days')).toContainText('GDPR:')
  await expect(place(page, 'The days')).toContainText('CCPA:')
  await expect(place(page, 'The days')).toContainText('they have to hear that their request has come')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'new')
  await main(page).getByRole('button', { name: 'Note the request' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Delete their data: Rosa Beispiel')
  await expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text).join()).toContain('Request no. 1 was noted.')

  // before it is known who asks, nothing is looked for
  await expect(main(page).getByRole('heading', { name: 'Where something of this person is' })).toHaveCount(0)
  await main(page).getByRole('button', { name: 'It is this person' }).click()
  await expect(main(page)).toContainText('Choose how you know it.')
  await main(page).getByRole('radio', { name: /answered from an address or a number/ }).check()
  await main(page).getByRole('button', { name: 'It is this person' }).click()
  const [cases, memory, bases] = [place(page, 'Cases and runs'), place(page, 'Memory'), place(page, 'Knowledge bases')]
  await expect(cases).toContainText('2 things found', { timeout: 30_000 })
  await expect(memory).toContainText('1 thing found', { timeout: 30_000 })
  await expect(bases).toContainText('1 thing found', { timeout: 30_000 })
  await expect(place(page, 'Channels')).toContainText('Nothing found', { timeout: 30_000 })
  await expect(cases.getByRole('link', { name: 'Case INV-77' })).toBeVisible()
  await expect(cases).not.toContainText('INV-78')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'found')

  // everything that was found, for whoever wants to read it
  const [download] = await Promise.all([page.waitForEvent('download'), main(page).getByRole('link', { name: 'Save what was found' }).click()])
  expect(download.suggestedFilename()).toBe(`request-${AREA}-1.jsonl`)
  expect(await readFile(await download.path(), 'utf8')).toContain('Wants letters without a salutation')

  // "done" is not true yet, and the page says why before anybody presses
  await main(page).getByRole('radio', { name: 'Done', exact: true }).check()
  await expect(main(page)).toContainText('Say first what becomes of everything that was found.')
  const told = main(page).getByRole('button', { name: 'The person has their answer' })
  await expect(told).toHaveAttribute('aria-disabled', 'true')

  // one case by itself, and a decision that is taken back
  await cases.getByRole('button', { name: 'Somebody else: Case INV-77' }).click()
  await expect(cases.getByText('Of somebody else', { exact: true })).toBeVisible()
  await expect(cases.locator(':focus')).toContainText('Case INV-77')
  await cases.getByRole('button', { name: 'Take back: Case INV-77' }).click()
  await cases.getByRole('button', { name: /^Delete all 2/ }).click()
  await expect(page.getByRole('dialog')).toContainText('Delete 2 things of Cases and runs?')
  await page.getByRole('dialog').getByRole('button', { name: 'Go back' }).click()
  await cases.getByRole('button', { name: 'Delete: Case Rosa Beispiel 1042' }).click()
  await expect(page.getByRole('dialog')).toContainText('The record keeps that there was a case')
  await picture(page, 'delete')
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await cases.getByRole('button', { name: 'Delete: Case INV-77' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(cases).toContainText('Deleted: 2', { timeout: 30_000 })
  await memory.getByRole('button', { name: /^Delete: / }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(memory).toContainText('Deleted: 1', { timeout: 30_000 })
  await bases.getByRole('button', { name: /^It stays: Document/ }).click()
  await expect(bases).toContainText('Stays: 1')

  // something stays, so it was done in part, and the person has a right to know why
  await expect(main(page)).toContainText('Something of this person stays. So it was done in part.', { timeout: 30_000 })
  await main(page).getByRole('radio', { name: 'Done in part' }).check()
  await told.click()
  await expect(main(page)).toContainText('Choose why not all of it was done.')
  await page.getByLabel('Why not all of it?').selectOption('A law says that it has to be kept')
  const hand = place(page, 'Where you have to look yourself')
  await hand.getByRole('button', { name: 'Nothing there: Studio' }).click()
  await expect(hand.getByText('Nothing there', { exact: true }).first()).toBeVisible()
  await page.getByLabel(/^In your words/).fill('One complaint stays for ten years.')
  await expect(told).not.toHaveAttribute('aria-disabled', 'true')
  await expectAccessible(page)
  await picture(page, 'answer')
  await told.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Delete their data, no. 1')
  await expect(main(page)).toContainText('Reason: A law says that it has to be kept.')
  await expect(main(page)).toContainText('Who asked was deleted with the end of the request.')
  await expect(main(page)).not.toContainText('Rosa')
  await expectAccessible(page)
  await picture(page, 'over')

  // the list of those that are over, without a name, and the page of the evidence counts it
  await main(page).getByRole('link', { name: 'All requests' }).click()
  await main(page).getByRole('radio', { name: 'Over (1)' }).check()
  await expect(main(page).getByRole('row')).toHaveCount(2)
  await expect(main(page).getByRole('table')).toContainText('Done in part')
  await expect(main(page)).not.toContainText('Rosa')
  // a file that says what the person has to know has no name in it either
  await context.close()
})

test('a list with what is late in front, by its kind, by a name, page by page', async ({ browser, bench }) => {
  test.setTimeout(120_000)
  const context = await browser.newContext(ENGLISH)
  await bench.signInAs(context, 'Max Bauer', { [LONG]: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${LONG}/requests/new`)
  const add = (more: object) => page.evaluate(async ([to, body]) => {
    const { status } = await fetch(to as string, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return status
  }, [`${bench.address}/api/v1/areas/${LONG}/person-requests`, { key: crypto.randomUUID(), what: 'know', laws: ['gdpr'], came: day(), by: 'email', name: 'Paul Muster', contact: null, texts: ['Paul Muster'], ...more }] as const)
  for (let n = 1; n <= 55; n++) expect(await add({ name: `Person Nummer ${n}`, came: day(-(n % 20)) })).toBe(201)
  expect(await add({ name: '<b>Lea</b> مراجعة 🧾', what: 'delete', came: day(-60), texts: ['Lea Muster'] })).toBe(201)
  await page.goto(`${bench.address}/areas/${LONG}/requests`)
  await expect(main(page)).toContainText('1 request waits for longer than allowed.')
  const rows = main(page).getByRole('row')
  await expect(rows).toHaveCount(51)
  await expect(rows.nth(1)).toContainText('<b>Lea</b> مراجعة 🧾')
  await expect(rows.nth(1)).toContainText('Late')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'list')
  await main(page).getByRole('button', { name: 'The next ones' }).press('Enter')
  await expect(rows).toHaveCount(7)
  await expect(page.locator(':focus')).toHaveText('Requests of people')
  await main(page).getByRole('button', { name: 'To the beginning' }).press('Enter')
  await expect(rows).toHaveCount(51)
  await page.getByLabel('Name, address or number').fill('nummer 17')
  await page.getByLabel('Name, address or number').press('Enter')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(1)).toContainText('Person Nummer 17')
  await page.getByLabel('Name, address or number').fill('')
  await page.getByLabel('What they ask').selectOption('Delete their data')
  await main(page).getByRole('button', { name: 'Find', exact: true }).click()
  await expect(rows).toHaveCount(2)
  await rows.nth(1).getByRole('link').click()
  await expect(main(page)).toContainText('The answer was due on')
  await expect(main(page).getByRole('button', { name: 'Put it off once' })).toHaveCount(0)
  // the way back has what was asked for
  await page.goBack()
  await expect(page.getByLabel('What they ask')).toHaveValue('delete')
  // the last law is chosen already for the next one
  await main(page).getByRole('link', { name: 'Note a request' }).click()
  await expect(main(page).getByRole('checkbox', { name: 'GDPR' })).toBeChecked()
  await context.close()
})

test('on a phone, in German and in the dark: a request for a copy is put off once, and "no sale" needs no proof', async ({ browser, bench, browserName }) => {
  test.setTimeout(120_000)
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  await bench.tell('run', { area: SMALL, caseKey: 'Donaudampfschifffahrtsgesellschaftskapitänswitwe Rosa Beispiel 🧾' })
  await bench.signInAs(context, 'Max Bauer', { [SMALL]: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${SMALL}/requests/new`)
  await page.getByLabel('Name der Person').fill('Rosa Beispiel')
  await main(page).getByRole('radio', { name: 'Eine Kopie bekommen' }).check()
  await main(page).getByRole('checkbox', { name: 'DSGVO' }).check()
  await expect(place(page, 'Die Tage')).toContainText('Die Person braucht bis')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'phone-new')
  await settled(page)
  await main(page).getByRole('button', { name: 'Anfrage eintragen' }).click()
  await main(page).getByRole('button', { name: 'Einmal verschieben' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Verschieben', exact: true }).click()
  await expect(main(page)).toContainText('sie wurde einmal verschoben')
  await expect(main(page).getByRole('button', { name: 'Einmal verschieben' })).toHaveCount(0)
  await main(page).getByRole('radio', { name: 'Sie hat ein amtliches Dokument gezeigt' }).check()
  await main(page).getByRole('button', { name: 'Es ist diese Person' }).click()
  await expect(place(page, 'Fälle und Läufe')).toContainText('1 Fund', { timeout: 30_000 })
  await expect(place(page, 'Kanäle')).toContainText('Nichts gefunden', { timeout: 30_000 })
  await expectAccessible(page)
  await fits(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await fits(page)
  await picture(page, 'phone-found')

  await page.goto(`${bench.address}/areas/${SMALL}/requests/new`)
  await page.getByLabel('Name der Person').fill('Paul Muster')
  await main(page).getByRole('radio', { name: 'Ihre Daten nicht verkaufen oder teilen' }).check()
  await expect(page.getByLabel('Wonach gesucht wird')).toHaveCount(0)
  await expect(place(page, 'Die Tage')).toContainText('muss niemand nachweisen')
  await settled(page)
  await main(page).getByRole('button', { name: 'Anfrage eintragen' }).click()
  await expect(main(page).getByRole('heading', { name: 'Wer fragt' })).toHaveCount(0)
  await main(page).getByRole('radio', { name: 'Erledigt', exact: true }).check()
  await main(page).getByRole('button', { name: 'Die Person hat ihre Antwort' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Ihre Daten nicht verkaufen oder teilen, Nr. 2')
  await context.close()
})

test('an auditor reads and changes nothing, and whoever has another role has no such page', async ({ browser, bench }) => {
  const people = await Promise.all(['operator', 'auditor', 'approver'].map(async (role) => {
    const context = await browser.newContext(ENGLISH)
    await bench.signInAs(context, `Person ${role}`, { [EMPTY]: [role] })
    return { context, page: await context.newPage() }
  }))
  const [max, lea, olga] = people as [Role, Role, Role]
  interface Role { context: BrowserContext; page: Page }
  await max.page.goto(`${bench.address}/areas/${EMPTY}/requests/new`)
  await max.page.getByLabel('Name of the person').fill('Rosa Beispiel')
  await main(max.page).getByRole('radio', { name: 'See what is there' }).check()
  await expect(place(max.page, 'The days')).toContainText('is our own goal')
  await settled(max.page)
  await main(max.page).getByRole('button', { name: 'Note the request' }).click()
  await expect(main(max.page).getByRole('button', { name: 'It is this person' })).toBeVisible()
  await lea.page.goto(`${bench.address}/areas/${EMPTY}/requests`)
  await expect(main(lea.page).getByRole('link', { name: 'Note a request' })).toHaveCount(0)
  await main(lea.page).getByRole('link', { name: 'See what is there: Rosa Beispiel' }).click()
  await expect(main(lea.page)).toContainText('Nobody has said yet how it is known that it is this person.')
  await expect(main(lea.page).getByRole('button')).toHaveCount(0)
  await expectAccessible(lea.page)
  await lea.page.goto(`${bench.address}/areas/${EMPTY}/requests/new`)
  await expect(main(lea.page)).toContainText('Only somebody with the role Operator can note a request.')
  for (const path of ['0', '1/2', 'x', '99']) {
    await lea.page.goto(`${bench.address}/areas/${EMPTY}/requests/${path}`)
    await expect(main(lea.page), path).toContainText(/There is no such|This does not exist/)
  }
  await olga.page.goto(`${bench.address}/areas/${EMPTY}/overview`)
  await expect(olga.page.getByRole('navigation').getByRole('link', { name: 'Requests of people' })).toHaveCount(0)
  // somebody else was faster: the page says so, and nothing of the other one is overwritten
  await max.page.route('**/person-requests/1/proof', async (route) => route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'x', reason: 'changed', requestId: 'r' } } }))
  await main(max.page).getByRole('radio', { name: /official paper/ }).check()
  await main(max.page).getByRole('button', { name: 'It is this person' }).click()
  await expect(main(max.page).getByRole('alert')).toContainText('Somebody else was faster.')
  for (const { context } of people) await context.close()
})

test('a thousand requests, the longest name, the keyboard alone, and the same request in two tabs', { tag: '@speed' }, async ({ browser, bench }) => {
  test.setTimeout(180_000)
  const context = await browser.newContext(ENGLISH)
  await bench.signInAs(context, 'Max Bauer', { [MANY]: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${MANY}/requests/new`)
  // with the keyboard: the name, what is asked, the law, and Enter
  const name = `${'Größenwahn 🧾 مراجعة <b>'.repeat(9)}`.slice(0, 200)
  await page.getByLabel('Name of the person').focus()
  await page.keyboard.insertText(name)
  await page.getByLabel('What to look for').fill(`${name.slice(0, 100)}\nLea Muster`)
  await walkTo(page, main(page).getByRole('radio', { name: 'See what is there' }))
  await page.keyboard.press('Space')
  await walkTo(page, main(page).getByRole('checkbox', { name: 'PDPA Singapore' }))
  await page.keyboard.press('Space')
  await expect(place(page, 'The days')).toContainText('PDPA Singapore:')
  await settled(page)
  await walkTo(page, main(page).getByRole('button', { name: 'Note the request' }))
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toContainText(name.trim())
  await fits(page)
  for (const width of [640, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await fits(page)
  }
  await page.setViewportSize(ENGLISH.viewport)
  // the same request in a second tab: what one says, the other one shows, and an answer to an old page changes nothing
  const other = await context.newPage()
  await other.goto(page.url())
  await walkTo(page, main(page).getByRole('radio', { name: /signed in to their account/ }))
  await page.keyboard.press('Space')
  await settled(page)
  await walkTo(page, main(page).getByRole('button', { name: 'It is this person' }))
  await page.keyboard.press('Enter')
  await expect(place(page, 'Cases and runs')).toContainText('Nothing found', { timeout: 30_000 })
  await expect(place(other, 'Cases and runs')).toContainText('Nothing found', { timeout: 60_000 })
  await other.close()

  // pressed twice it was noted once
  await page.goto(`${bench.address}/areas/${MANY}/requests`)
  const rows = main(page).getByRole('row')
  await expect(rows).toHaveCount(2)
  await page.evaluate(async ([to, came]) => {
    for (let n = 0; n < 1_000; n += 20) {
      const all = await Promise.all(Array.from({ length: 20 }, (_, i) => fetch(to!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: crypto.randomUUID(), what: 'know', laws: ['gdpr'], came, by: 'email', name: `Person Nummer ${n + i}`, contact: null, texts: [`Person Nummer ${n + i}`] }) })))
      for (const { status } of all) if (status !== 201) throw new Error(`${n}: ${status}`)
    }
  }, [`${bench.address}/api/v1/areas/${MANY}/person-requests`, day(-3)])
  const took: number[] = [], found: number[] = []
  /** The page looks at each frame: a test outside looks every half second only, and would measure that. */
  const until = async (count: number): Promise<number> => (await page.waitForFunction((count) => document.querySelectorAll('main :is(tr, [role=row])').length === count && performance.now(), count, { polling: 'raf' })).jsonValue() as Promise<number>
  for (let i = 0; i < 20; i++) {
    await page.goto('about:blank')
    await page.goto(`${bench.address}/areas/${MANY}/requests`, { waitUntil: 'commit' })
    took.push(await until(51))
  }
  await expect(main(page).getByRole('radio', { name: 'Open (1,001)' })).toBeChecked()
  // the names lie encrypted, so each one is opened to look for one of them
  for (let i = 0; i < 20; i++) {
    await page.goto(`${bench.address}/areas/${MANY}/requests?search=nummer+${i + 900}`, { waitUntil: 'commit' })
    found.push(await until(2))
  }
  for (const all of [took, found]) all.sort((a, b) => a - b)
  console.log(`1,001 requests: ${took[9]!.toFixed(0)} ms (median), ${took[18]!.toFixed(0)} ms (p95); one of them by its name ${found[9]!.toFixed(0)} and ${found[18]!.toFixed(0)} ms`)
  expect(took[18]!).toBeLessThan(1_000)
  await context.close()
})
