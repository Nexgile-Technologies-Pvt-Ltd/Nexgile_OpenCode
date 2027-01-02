/** All files of an area (#2028): an operator finds old ones, deletes them with a reason and keeps others for a legal case, and an administrator says for how long they stay. */
import { readFileSync } from 'node:fs'
import type { BrowserContext, Download, Locator, Page } from '@playwright/test'
import { inItsPlace } from '@nexgile/ui/from-right'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'
import { walkTo } from './support/walk.ts'

interface CaseOfFiles { key: string; daysAgo?: number; isOpen?: boolean; files: Array<{ name: string; text?: string; by?: string; writtenBy?: 'agent' | 'workflow'; words?: 'all' | 'part'; personal?: string[] }> }
const bankList = (month: number, daysAgo: number): CaseOfFiles => ({ key: `payment-${month}`, daysAgo, files: [{ name: `bank-list-2026-0${month}.csv`, text: `iban;amount\nDE02120300000000202051;${month}0.00\n`, personal: ['iban', 'name'] }] })
const CONTRACT: CaseOfFiles = { key: 'contract-17', daysAgo: 20, files: [{ name: 'contract-weber.txt', text: 'The contract of the year 2024.' }] }

async function open(bench: Bench, context: BrowserContext, area: string, { cases = [] as CaseOfFiles[], many = 0, roles = ['operator'], name = 'Olga', path = '' } = {}): Promise<{ page: Page; made: Array<{ run: string; files: string[] }>; id: string }> {
  const made = cases.length === 0 ? [] : await bench.tell('filesOfArea', { area, cases, many })
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/files${path}`)
  return { page, made, id }
}
const list = (page: Page): Locator => page.getByRole('region', { name: /^(Files|Dateien)$/ })
const row = (page: Page, name: string | RegExp): Locator => list(page).getByRole('row').filter({ has: page.getByRole('rowheader', { name }) })
const chosen = (page: Page): Locator => page.getByRole('region', { name: /files? (chosen|deleted)|No file chosen/ })
const holds = (page: Page): Locator => page.getByRole('region', { name: 'Held for a legal case' })
const howLong = (page: Page): Locator => page.getByRole('region', { name: 'How long files are kept' })
const tick = (page: Page, name: string): Promise<void> => page.getByRole('checkbox', { name: `Choose: ${name}`, exact: true }).check()
const button = (page: Page, name: string): Locator => chosen(page).getByRole('button', { name, exact: true })
const choose = (page: Page, of: string, what: string): Promise<string[]> => page.getByRole('search').getByRole('combobox', { name: of }).selectOption({ label: what })
/** Asks the Runtime itself, with the session of the person. */
const ask = (bench: Bench, context: BrowserContext, area: string, method: string, path: string, data?: object) => context.request.fetch(`${bench.address}/api/v1/areas/${area}/${path}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data && { data }) })
const hears = (page: Page, text: string) => expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map((one) => one.text)).toContain(text)

test('bank lists older than 90 days are found and deleted with a reason, a contract is held for a legal case, and the record says who did it', async ({ context, bench }) => {
  await listen(context)
  const { page, made } = await open(bench, context, 'dresser', {
    cases: [bankList(5, 200), bankList(6, 170), bankList(9, 60), CONTRACT, { key: 'letter-1', daysAgo: 1, files: [{ name: 'order.txt' }, { name: 'Answer.docx', writtenBy: 'agent' }] }],
  })
  await expect(list(page).getByRole('rowheader')).toHaveText([/order\.txt/, /Answer\.docx.*Written by an agent/, /contract-weber\.txt/, /bank-list-2026-09\.csv/, /bank-list-2026-06\.csv/, /bank-list-2026-05\.csv.*Personal data/])
  await expect(page.getByRole('search')).toContainText(/6 files · \d+(\.\d)? k?B/)
  // nothing is chosen: the buttons say what to do first
  await expect(button(page, 'Delete now')).toHaveAccessibleDescription('Choose files in the list to save them, to hold their cases for a legal case, or to delete them.')
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'light' })

  await page.getByRole('searchbox', { name: 'Name, case or person' }).fill('BANK-list')
  await expect(list(page).getByRole('rowheader')).toHaveCount(3)
  await choose(page, 'Age', 'Older than 90 days')
  await choose(page, 'What is known about it', 'With bank data')
  await expect(list(page).getByRole('rowheader')).toHaveCount(2)
  await expect(page.getByRole('search')).toContainText('2 of them fit')
  await expect(page).toHaveURL(/\/files\?search=BANK-list&age=90&only=bank$/)
  await expect(row(page, /05\.csv/)).toContainText('200 days')
  await tick(page, 'bank-list-2026-05.csv')
  await page.getByRole('checkbox', { name: 'Choose all files on this page' }).check()
  await expect(chosen(page).getByRole('heading')).toHaveText('2 files chosen')
  await expectAccessible(page)

  await button(page, 'Delete now').click()
  const sure = page.getByRole('dialog', { name: 'Delete 2 files for ever?' })
  await expect(sure.getByRole('listitem')).toHaveCount(2)
  await expect(sure).toContainText('The files go for ever, with every copy of their text here. The record of each case stays.')
  await expectAccessible(page)
  await sure.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(sure.getByRole('alert')).toContainText('Write a reason first.')
  await sure.getByLabel(/^Why are they deleted\?/).fill('Older than we need.')
  await sure.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(sure).toBeHidden()
  await hears(page, '2 files deleted.')
  await expect(chosen(page)).toContainText('2 files deleted.')
  await expect(list(page)).toContainText('No file fits.')
  await list(page).getByRole('link', { name: 'Show all files' }).click()
  await expect(list(page).getByRole('rowheader')).toHaveCount(4)
  // the bytes are gone for whoever knows the address, and the record says who, what and why
  expect((await ask(bench, context, 'dresser', 'GET', `files/${made[0]!.files[0]}/content`)).status()).toBe(404)
  await page.goto(`${bench.address}/areas/dresser/runs/${made[0]!.run}`)
  await expect(page.getByRole('main')).toContainText('Olga deleted a file for ever')

  await page.goto(`${bench.address}/areas/dresser/files`)
  await tick(page, 'contract-weber.txt')
  await button(page, 'Hold').click()
  const hold = page.getByRole('dialog', { name: 'Hold this case for a legal case?' })
  await expectAccessible(page)
  await hold.getByLabel(/^Why does it have to stay\?/).fill('Court file 4 O 17/26')
  await hold.getByRole('button', { name: 'Hold', exact: true }).click()
  await expect(hold).toBeHidden()
  await hears(page, 'The case is held.')
  await expect(row(page, /contract-weber/)).toContainText('Held: legal case')
  await expect(row(page, /contract-weber/)).toContainText('Until the hold ends')
  await expect(holds(page).getByRole('listitem')).toHaveCount(1)
  await expect(holds(page)).toContainText('Court file 4 O 17/26')
  await expect(holds(page)).toContainText(/1 file · held by Olga on /)
  await expectAccessible(page)
  // it cannot be deleted by hand, also not beside others
  await tick(page, 'contract-weber.txt')
  await expect(button(page, 'Delete now')).toHaveAccessibleDescription('None of them can be deleted now. “Kept until” says why.')
  await tick(page, 'order.txt')
  await button(page, 'Delete now').click()
  await expect(page.getByRole('dialog', { name: 'Delete 1 file for ever?' })).toContainText('contract-weber.txt: It is held for a legal case.')
  await page.keyboard.press('Escape')
  const refused = await ask(bench, context, 'dresser', 'POST', 'files/deletions', { files: made[3]!.files, reason: 'By another way.' })
  expect((await refused.json()).left).toMatchObject([{ why: 'held' }])
  expect((await ask(bench, context, 'dresser', 'GET', `files/${made[3]!.files[0]}/content`)).status()).toBe(200)

  // the end of it: from then on it can go again
  await holds(page).getByRole('button', { name: 'End the hold: contract-17' }).click()
  const end = page.getByRole('dialog', { name: 'End the hold on “contract-17”?' })
  await expectAccessible(page)
  await end.getByLabel(/^Why does it end\?/).fill('The court has decided.')
  await end.getByRole('button', { name: 'End the hold' }).click()
  await hears(page, 'The hold has ended.')
  await expect(holds(page)).toContainText('Nothing is held now.')
  await expect(row(page, /contract-weber/)).not.toContainText('Held')
})

test('each role sees what it may, the routes refuse the rest, and a person of another area does not even hear that there is one', async ({ browser, bench }) => {
  const as = async (name: string, roles: string[], area = 'bureaus') => {
    const context = await browser.newContext({ locale: 'en-GB' })
    const { page } = await open(bench, context, 'bureaus', area === 'bureaus' ? { roles, name } : { roles: [], name })
    if (area !== 'bureaus') {
      await bench.signInAs(context, name, { [area]: roles })
      await page.reload()
    }
    const status = async (method: string, path: string, data?: object) => (await ask(bench, context, 'bureaus', method, path, data)).status()
    return { context, page, status }
  }
  // nothing there yet
  const olga = await as('Olga', ['operator'])
  await expect(list(olga.page)).toContainText('No file has come in yet, and none was written.')
  await expect(holds(olga.page)).toContainText('Nothing is held now.')
  await expect(olga.page.getByRole('button', { name: 'List as CSV' })).toBeDisabled()
  await expectAccessible(olga.page)
  const [made] = await bench.tell('filesOfArea', { area: 'bureaus', cases: [{ key: 'claim-1', daysAgo: 9, files: [{ name: 'only-one.txt' }] }] })
  // the sum of all may be some moments old, on a slow machine for longer
  await expect(async () => {
    await olga.page.reload()
    await expect(row(olga.page, 'only-one.txt')).toBeVisible()
    await expect(olga.page.getByRole('search')).toContainText('1 file ·', { timeout: 1000 })
  }).toPass()
  const file = made.files[0]
  const changes: Array<[string, string, object]> = [['POST', 'files/deletions', { files: [file], reason: 'No.' }], ['POST', 'holds', { case: 'nobody', reason: 'No.' }], ['POST', 'holds/nobody/end', { reason: 'No.' }]]

  const anna = await as('Anna', ['auditor'])
  await expect(row(anna.page, 'only-one.txt')).toBeVisible()
  await tick(anna.page, 'only-one.txt')
  await expect(button(anna.page, 'Download')).toBeVisible()
  await expect(anna.page.getByRole('button', { name: /^(Delete now|Hold)$/ })).toHaveCount(0)
  await expectAccessible(anna.page)
  for (const [method, path, data] of changes) expect(await anna.status(method, path, data), path).toBe(403)

  // whoever sets for how long files stay sees no name of one
  const adam = await as('Adam', ['administrator'])
  await expect(howLong(adam.page).getByRole('combobox')).toBeVisible()
  await expect(adam.page.getByRole('main')).toContainText('Operators and auditors see here which files there are.')
  await expect(adam.page.locator('body')).not.toContainText('only-one')
  await expectAccessible(adam.page)
  expect([await adam.status('GET', 'files'), await adam.status('GET', 'files-space'), await adam.status('GET', 'files-space?search=only'), await adam.status('GET', 'holds')]).toEqual([403, 200, 403, 403])
  for (const [method, path, data] of changes) expect(await adam.status(method, path, data), path).toBe(403)

  for (const [name, role] of [['Ben', 'builder'], ['Pia', 'approver'], ['Eve', 'employee'], ['Lea', 'bureaus-lead']] as const) {
    const { context, page, status } = await as(name, [role])
    await expect(page.getByRole('navigation').first()).toBeVisible()
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Files', exact: true })).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText('only-one')
    for (const path of ['files', 'files?format=csv', 'files-space', 'holds']) expect(await status('GET', path), `${role}: ${path}`).toBe(403)
    for (const [method, path, data] of changes) expect(await status(method, path, data), `${role}: ${path}`).toBe(403)
    await context.close()
  }
  const grace = await as('Grace', ['operator', 'administrator'], 'dresser')
  await expect(grace.page.getByRole('heading', { name: 'There is no such area, or you have no role in it' })).toBeVisible()
  await expect(grace.page.locator('body')).not.toContainText('only-one')
  for (const path of ['files', 'files-space', 'holds', `files/${file}/content`]) expect(await grace.status('GET', path), path).toBe(404)
  for (const [method, path, data] of changes) expect(await grace.status(method, path, data), path).toBe(404)
  // with the number of the file and the right in another area: it is not there
  const answer = await (await ask(bench, grace.context, 'dresser', 'POST', 'files/deletions', { files: [file], reason: 'Not mine.' })).json()
  expect(answer.left).toMatchObject([{ why: 'gone' }])
  expect(await olga.status('GET', `files/${file}/content`)).toBe(200)
  await Promise.all([olga, anna, adam, grace].map(({ context }) => context.close()))
})

test('a file of an open case, one that two cases have, one that is still being deleted, and one nobody may open: each says why it stays', async ({ context, bench }) => {
  const { page, made } = await open(bench, context, 'armoire', {
    cases: [
      { key: 'open-1', isOpen: true, files: [{ name: 'fresh.txt' }] }, { key: 'twin-1', daysAgo: 3, files: [{ name: 'terms.txt', text: 'The same terms.' }] },
      { key: 'twin-2', daysAgo: 4, files: [{ name: 'terms copy.txt', text: 'The same terms.' }] }, { key: 'slow-1', daysAgo: 5, files: [{ name: 'stubborn.txt' }] },
    ],
  })
  await expect(row(page, /^fresh/)).toContainText('While its case is open')
  await tick(page, 'fresh.txt')
  await expect(button(page, 'Delete now')).toHaveAccessibleDescription('None of them can be deleted now. “Kept until” says why.')
  // the browser clicks on it all the same, and nothing happens
  await button(page, 'Delete now').click({ force: true })
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // deleting one of the two leaves the other
  await expect(row(page, /^terms\.txt/)).toContainText('1 other case has the same file, as a copy of its own.')
  await tick(page, 'terms.txt')
  await button(page, 'Delete now').click()
  const sure = page.getByRole('dialog', { name: 'Delete 1 file for ever?' })
  await expect(sure).toContainText('fresh.txt: Its case is not over.')
  await sure.getByLabel(/^Why are they deleted\?/).fill('Twice.')
  await sure.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(chosen(page)).toContainText('1 file deleted.')
  await expect(row(page, /^terms copy/)).not.toContainText('has the same file')
  expect(await (await ask(bench, context, 'armoire', 'GET', `files/${made[2]!.files[0]}/content`)).text()).toBe('The same terms.')

  // the store does not let go of it: nobody can open it any more, and the page says so
  await page.route(/\/api\/v1\/areas\/armoire\/files(\?|$)/, async (route) => {
    const answer = await route.fetch()
    const json = await answer.json()
    for (const file of json.files) {
      if (file.name === 'stubborn.txt') Object.assign(file, { name: null, kept: { why: 'deleting', at: null }, mayOpen: false })
      // the terms of a company lie in many cases, and the Runtime counts a hundred of them
      if (file.name === 'terms copy.txt') Object.assign(file, { mayOpen: false, sameElsewhere: 100 })
    }
    await route.fulfill({ response: answer, json })
  })
  await page.reload()
  const going = row(page, 'Deleted file')
  await expect(going).toContainText('Still being deleted')
  await expect(going.getByRole('checkbox')).toHaveCount(0)
  await expect(row(page, /^terms copy/).getByRole('rowheader').getByRole('link')).toHaveCount(0)
  await expect(row(page, /^terms copy/)).toContainText('At least 100 other cases have the same file, each as a copy of its own.')
  await tick(page, 'terms copy.txt')
  await expect(button(page, 'Download')).toHaveAccessibleDescription(/You may not open 1 of the files/)
  await expectAccessible(page)
})

test('a thousand files are there in a second, are searched and leafed through, and two of them and the list come as files', { tag: '@speed' }, async ({ context, bench }) => {
  test.slow()
  const { page } = await open(bench, context, 'cubby', { cases: [{ key: 'evil', daysAgo: 1, files: [{ name: '=HYPERLINK(1).txt' }] }, { key: 'receipt', daysAgo: 2, files: [{ name: 'receipt.txt' }] }], many: 998 })
  await expect(list(page).getByRole('rowheader')).toHaveCount(50)
  await expect(page.getByRole('search')).toContainText('1,000 files ·')
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const began = Date.now()
    await page.goto(`${bench.address}/areas/cubby/files`)
    await expect(list(page).getByRole('rowheader').first()).toBeVisible()
    times.push(Date.now() - began)
  }
  times.sort((a, b) => a - b)
  test.info().annotations.push({ type: 'p95', description: `${times[18]} ms` })
  console.log(`1,000 files: median ${times[9]} ms, p95 ${times[18]} ms`)
  expect(times[18]!).toBeLessThan(1000)

  await tick(page, 'receipt.txt')
  await tick(page, '=HYPERLINK(1).txt')
  const saved: Download[] = []
  page.on('download', (download) => saved.push(download))
  await button(page, 'Download').click()
  await expect.poll(() => saved.length).toBe(2)
  expect((await Promise.all(saved.map(async (one) => readFileSync(await one.path(), 'utf8')))).sort()).toEqual(['The text of =HYPERLINK(1).txt', 'The text of receipt.txt'])
  expect(saved.map((one) => one.suggestedFilename())).toContain('receipt.txt')
  // what is ticked on one page stays ticked on the next one
  await page.getByRole('button', { name: 'The next ones' }).click()
  await expect(page).toHaveURL(/before=/)
  await tick(page, 'receipt 60.txt')
  await expect(chosen(page).getByRole('heading')).toHaveText('3 files chosen')
  await page.goBack()
  await expect(row(page, /^receipt\.txt/).getByRole('checkbox')).toBeChecked()

  const search = page.getByRole('searchbox', { name: 'Name, case or person' })
  await search.fill('receipt 77')
  await expect(list(page).getByRole('rowheader')).toHaveCount(11)
  // another look begins anew: nobody deletes what they do not see
  await expect(chosen(page).getByRole('heading')).toHaveText('No file chosen')
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'List as CSV' }).click()])
  expect(csv.suggestedFilename()).toMatch(/\.csv$/)
  expect(readFileSync(await csv.path(), 'utf8').trim().split('\n')).toHaveLength(12)
  await search.fill('hyperlink')
  await expect(list(page).getByRole('rowheader')).toHaveCount(1)
  const [evil] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'List as CSV' }).click()])
  expect(readFileSync(await evil.path(), 'utf8').trim().split('\n')[1]).toContain("'=HYPERLINK(1).txt")
  await search.fill('nothing of this kind')
  await expect(list(page)).toContainText('No file fits.')
  await expectAccessible(page)
  await page.reload()
  await expect(search).toHaveValue('nothing of this kind')
})

const LONG = `Größe 😀 <b>fett<b> שלום ${'sehr-langer-name-ohne-pause'.repeat(6)}.txt`.slice(0, 196) + '.txt'

test('on a phone in German, and at twice the size: nothing moves sideways, a long name breaks, and a thumb hits every button', async ({ browser, bench }) => {
  await bench.tell('filesOfArea', { area: 'wardrobe', cases: [{ key: 'Müller & Söhne', daysAgo: 12, files: [{ name: LONG, personal: ['iban', 'name', 'email'] }] }] })
  for (const [width, height, colorScheme] of [[390, 740, 'light'], [320, 740, 'dark'], [640, 450, 'light']] as const) {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, locale: 'de-DE', viewport: { width, height }, colorScheme, reducedMotion: 'reduce' })
    const { page } = await open(bench, context, 'wardrobe', { roles: ['operator', 'administrator'], name: 'Mia' })
    await expect(list(page)).toContainText(LONG)
    await expect(list(page).locator('b')).toHaveCount(0)
    await expect(list(page)).toContainText('12 Tage')
    await page.getByRole('checkbox', { name: `Auswählen: ${inItsPlace(LONG)}` }).tap()
    await expect(page.getByRole('heading', { name: '1 Datei ausgewählt' })).toBeVisible()
    await fits(page)
    await expectAccessible(page)
    for (const one of await page.getByRole('main').getByRole('button').all()) expect((await one.boundingBox())!.height, await one.innerText()).toBeGreaterThan(THUMB)
    await page.getByRole('button', { name: 'Jetzt löschen' }).tap()
    await expect(page.getByRole('dialog')).toContainText(LONG)
    await fits(page)
    await expectAccessible(page)
    expect(await page.evaluate(() => document.getAnimations().filter(({ playState }) => playState === 'running').length)).toBe(0)
    await context.close()
  }
})

test('with the keyboard alone: search, tick, delete, hold and the end of it, and the focus is never lost', async ({ context, bench }) => {
  const { page } = await open(bench, context, 'armoire', { cases: [{ key: 'keys-1', daysAgo: 6, files: [{ name: 'keys-a.txt' }] }, { key: 'keys-2', daysAgo: 7, files: [{ name: 'keys-b.txt' }] }], path: '?search=keys-' })
  await expect(list(page).getByRole('rowheader')).toHaveCount(2)
  await settled(page)
  const hasLine = () => page.evaluate(() => (({ outlineStyle, boxShadow }) => outlineStyle !== 'none' || boxShadow !== 'none')(getComputedStyle(document.activeElement!)))
  const to = (target: Locator) => walkTo(page, target, { each: async () => expect(await hasLine()).toBe(true) })
  await page.getByRole('searchbox', { name: 'Name, case or person' }).focus()
  await to(page.getByRole('checkbox', { name: 'Choose: keys-a.txt' }))
  await page.keyboard.press('Space')
  await to(button(page, 'Delete now'))
  await page.keyboard.press('Enter')
  const sure = page.getByRole('dialog', { name: 'Delete 1 file for ever?' })
  await expect(sure.getByRole('textbox')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(sure).toBeHidden()
  await expect(button(page, 'Delete now')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('With keys.')
  await to(sure.getByRole('button', { name: 'Delete for ever' }))
  await page.keyboard.press('Enter')
  await expect(chosen(page).getByRole('heading').first()).toBeFocused()
  await expect(list(page).getByRole('rowheader')).toHaveCount(1)
  await page.getByRole('searchbox', { name: 'Name, case or person' }).focus()
  await to(page.getByRole('checkbox', { name: 'Choose: keys-b.txt' }))
  await page.keyboard.press('Space')
  await to(button(page, 'Hold'))
  await page.keyboard.press('Enter')
  await page.keyboard.type('Court file.')
  await to(page.getByRole('dialog').getByRole('button', { name: 'Hold', exact: true }))
  await page.keyboard.press('Enter')
  await expect(chosen(page).getByRole('heading').first()).toBeFocused()
  await to(holds(page).getByRole('button', { name: 'End the hold: keys-2' }))
  await page.keyboard.press('Enter')
  await page.keyboard.type('Over.')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(holds(page)).toContainText('Nothing is held now.')
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
})

test('two people, two tabs and a second press: it happens once, and the second one is told', async ({ context, browser, bench }) => {
  const { page, made } = await open(bench, context, 'satchel', { cases: [{ key: 'both-1', daysAgo: 2, files: [{ name: 'both.txt' }, { name: 'left.txt' }] }], path: '?search=both-1' })
  const other = await browser.newContext({ locale: 'en-GB' })
  const { page: theirs } = await open(bench, other, 'satchel', { name: 'Adam', path: '?search=both-1' })
  const second = await context.newPage()
  await second.goto(page.url())
  for (const one of [page, theirs]) {
    await tick(one, 'both.txt')
    await button(one, 'Delete now').click()
    await one.getByLabel(/^Why are they deleted\?/).fill('We are two.')
  }
  await Promise.all([page, theirs].map((one) => one.getByRole('button', { name: 'Delete for ever' }).dblclick()))
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(theirs.getByRole('dialog')).toHaveCount(0)
  const said = (words: string) => expect.poll(async () => (await Promise.all([page, theirs].map((one) => chosen(one).innerText()))).filter((text) => text.includes(words)).length)
  await said('1 file deleted.').toBe(1)
  await said('both.txt: It is not there any more.').toBe(1)
  const events = async (type: string) => (await (await ask(bench, context, 'satchel', 'GET', `runs/${made[0]!.run}/events?limit=200`)).json()).events.filter(({ event }: any) => event.type === type)
  expect(await events('file.deleted')).toHaveLength(1)
  // the other tab of the same person shows it as soon as it is looked at
  await second.bringToFront()
  await second.reload()
  await expect(list(second).getByRole('rowheader')).toHaveCount(1)

  // both put a hold on the same case: there is one, and nobody hears of a mistake
  for (const one of [page, theirs]) {
    await one.bringToFront()
    await tick(one, 'left.txt')
    await button(one, 'Hold').click()
    await one.getByLabel(/^Why does it have to stay\?/).fill('Court file.')
  }
  await Promise.all([page, theirs].map((one) => one.getByRole('dialog').getByRole('button', { name: 'Hold', exact: true }).click()))
  for (const one of [page, theirs]) {
    await expect(one.getByRole('dialog')).toHaveCount(0)
    await expect(holds(one).getByRole('listitem')).toHaveCount(1)
  }
  // and both end it: the second one hears that somebody was faster
  for (const one of [page, theirs]) {
    await one.bringToFront()
    await holds(one).getByRole('button', { name: /^End the hold/ }).click()
    await one.getByLabel(/^Why does it end\?/).fill('Over.')
  }
  await page.getByRole('dialog').getByRole('button', { name: 'End the hold' }).click()
  await expect(holds(page)).toContainText('Nothing is held now.')
  await theirs.getByRole('dialog').getByRole('button', { name: 'End the hold' }).click().catch(() => {})
  await expect(holds(theirs)).toContainText('Nothing is held now.')
  expect(await (await ask(bench, context, 'satchel', 'GET', 'holds')).json()).toMatchObject({ holds: [] })
  await other.close()
})

test('answers take five seconds, the Runtime makes a mistake, the line is gone and the sign-in ends: one sentence, and what was written stays', async ({ context, bench }) => {
  test.slow()
  const { page } = await open(bench, context, 'satchel', { cases: [{ key: 'fault-1', daysAgo: 2, files: [{ name: 'fault.txt' }] }], path: '?search=fault-1' })
  await expect(row(page, /^fault/)).toBeVisible()
  const LIST = /\/api\/v1\/areas\/satchel\/files(\?|$)/
  await page.route(LIST, async (route) => {
    await new Promise((done) => setTimeout(done, 5000))
    await route.continue().catch(() => {})
  })
  await page.reload()
  await expect(list(page).getByText(/^Loading/)).toBeVisible()
  await expect(row(page, /^fault/)).toBeVisible({ timeout: 10_000 })
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await page.route(LIST, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No.', requestId: 'r-9' } } }))
  await page.reload()
  await expect(list(page).getByRole('button', { name: 'Try again' })).toBeVisible()
  await expectAccessible(page)
  await page.unrouteAll()
  await list(page).getByRole('button', { name: 'Try again' }).click()
  await tick(page, 'fault.txt')

  await button(page, 'Delete now').click()
  const sure = page.getByRole('dialog', { name: 'Delete 1 file for ever?' })
  const field = sure.getByLabel(/^Why are they deleted\?/)
  await field.fill('Not needed.')
  const DELETE = /\/files\/deletions$/
  await page.route(DELETE, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No.', requestId: 'r-10' } } }))
  await sure.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(sure.getByRole('alert')).toContainText('r-10')
  await expect(field).toHaveValue('Not needed.')
  await expectAccessible(page)
  await page.unrouteAll()
  const signIn = await signInEnds(page)
  await sure.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeVisible()
  await signIn()
  await expect(page.getByRole('dialog', { name: 'You are signed out' })).toBeHidden()
  await expect(field).toHaveValue('Not needed.')
  // done, but the answer gets lost: the page finds out by itself
  await page.unrouteAll()
  await page.route(DELETE, async (route) => {
    await route.fetch()
    await route.abort()
  })
  await sure.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(sure).toBeHidden()
  await expect(chosen(page)).toContainText('1 file deleted.')
})

test('the room gets tight and then full: the page says it, nobody can hand in a file, and after a deletion it goes on', async ({ context, bench }) => {
  const kilobytes = (count: number) => 'A line of a letter, over and over again. Its length is one hundred letters, with its end counted...\n'.repeat(count * 10)
  const { page } = await open(bench, context, 'hatbox', { cases: [{ key: 'large-1', daysAgo: 1, files: [{ name: 'large.txt', text: kilobytes(850) }] }] })
  await expect(page.getByRole('main')).toContainText('The files take 85% of the room that they have')
  await expect(page.getByRole('search')).toContainText('1 file · 850 kB of 1 MB')
  await expectAccessible(page)
  await bench.tell('filesOfArea', { area: 'hatbox', cases: [{ key: 'large-2', daysAgo: 1, files: [{ name: 'more.txt', text: kilobytes(149) }] }, { key: 'large-3', daysAgo: 1, files: [{ name: 'last.txt', text: 'x'.repeat(990) }] }] })
  await page.reload()
  await expect(page.getByRole('main')).toContainText('The files take 99% of the room that they have')
  const handIn = () => ask(bench, context, 'hatbox', 'POST', 'files?name=one-more.txt&size=2000')
  const refused = await handIn()
  expect(refused.status()).toBeGreaterThanOrEqual(400)
  expect(JSON.stringify(await refused.json())).toContain('area_full')
  await tick(page, 'large.txt')
  await button(page, 'Delete now').click()
  await page.getByLabel(/^Why are they deleted\?/).fill('Too large.')
  await page.getByRole('button', { name: 'Delete for ever' }).click()
  await expect(page.getByRole('search')).toContainText('2 files · 150 kB of 1 MB')
  await expect(page.getByRole('main')).not.toContainText('of the room that they have')
  expect((await handIn()).status()).toBeLessThan(400)
})

test('how large files can be: an administrator says it, a start then has a limit too, and who may not change it reads it', async ({ context, browser, bench }) => {
  const { page } = await open(bench, context, 'sideboard', { roles: ['administrator', 'operator'], name: 'Adam' })
  const card = page.getByRole('region', { name: 'How much this area takes' })
  await expect(card).toContainText('50 MB for a file, as before, when nobody changes it. A field of a form can ask for less, never for more.')
  const [file, start] = [card.getByRole('combobox', { name: 'One file' }), card.getByRole('combobox', { name: 'One start' })]
  await expect(file).toHaveValue('50')
  await expect(start.getByRole('option', { name: 'As much as its fields take' })).toHaveCount(1)
  await file.selectOption('100 MB')
  // files that are larger than usual do not come without a limit for all of them
  await expect(start).toHaveValue('500')
  await expect(start.getByRole('option')).toHaveText(['100 MB', '150 MB', '200 MB', '300 MB', '400 MB', '500 MB'])
  await start.selectOption('300 MB')
  await card.getByRole('button', { name: 'Save' }).click()
  const dialog = page.getByRole('dialog', { name: 'Change how large files can be' })
  await expect(dialog).toContainText('Until now: 50 MB for a file, and for one start as much as its fields take. From now on: 100 MB for a file, 300 MB for all files of one start.')
  await expect(dialog).toContainText('It holds within five seconds, for every file that comes from then on. Files that are here stay.')
  await expectAccessible(page)
  await dialog.getByLabel('Why? It stands in the record.').fill('Our plans are large.')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect(card).toContainText('Saved. It holds for every file that comes from now on.')
  // what it takes to read one, beside what the area takes now
  const kinds = page.getByRole('region', { name: 'Kinds and sizes' }).getByRole('table', { name: 'Kinds and sizes' })
  await expect(kinds.getByRole('row')).toHaveCount(9)
  await expect(kinds.getByRole('row', { name: 'PDF' })).toContainText('100 MB')
  await expect(kinds.getByRole('row', { name: 'PDF' })).toContainText('under 300 MB')
  await expect(kinds.getByRole('row', { name: 'Scan' })).toContainText('100 MB, 500 pages')
  await expect(kinds.getByRole('row', { name: 'ZIP' })).toContainText('100 MB, 1 GB inside')
  await expectAccessible(page)
  if (process.env.PICTURES) await page.getByRole('region', { name: 'Kinds and sizes' }).screenshot({ path: `${process.env.PICTURES}/files-kinds.png`, scale: 'css' })
  const kept = await ask(bench, context, 'sideboard', 'GET', 'files-space')
  expect((await kept.json()).sizes).toEqual({ file: 100 * 1024 * 1024, start: 300 * 1024 * 1024 })
  await page.goto(`${bench.address}/areas/sideboard/changes`)
  await expect(page.getByRole('main')).toContainText('How large files can be')

  const other = await browser.newContext({ locale: 'de-DE' })
  const { page: theirs } = await open(bench, other, 'sideboard', { roles: ['operator'], name: 'Olivia' })
  const shown = theirs.getByRole('region', { name: 'Wie viel dieser Bereich annimmt' })
  await expect(shown).toContainText('Eine Datei100 MBEin Start300 MB')
  await expect(shown.getByRole('combobox')).toHaveCount(0)
  await expect(theirs.getByRole('table', { name: 'Arten und Größen' })).toContainText('100 MB, 1 GB darin')
  await expectAccessible(theirs)
  await other.close()
})

test('for how long files stay: less holds after a week, more needs a second administrator, and what the settings file has locked cannot be changed', async ({ context, browser, bench }) => {
  const { page } = await open(bench, context, 'sideboard', { cases: [{ key: 'old-1', daysAgo: 100, files: [{ name: 'old.txt' }] }], roles: ['administrator', 'operator'], name: 'Adam' })
  await expect(howLong(page)).toContainText('Then they are deleted. A package may ask for less time, never for more.')
  const time = howLong(page).getByRole('combobox', { name: 'How long files are kept' })
  await expect(time.getByRole('option').last()).toHaveText('As long as the record of the case')
  const save = async (days: string, then: string) => {
    await time.selectOption(days)
    await howLong(page).getByRole('button', { name: 'Save' }).click()
    const dialog = page.getByRole('dialog', { name: 'Change how long files are kept' })
    await expect(dialog).toContainText(then)
    await expectAccessible(page)
    await dialog.getByLabel('Why? It stands in the record.').fill('Our rule.')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
  }
  await expect(row(page, 'old.txt')).toContainText('As long as the record')
  await save('90', 'It counts one week later. Until then nothing is deleted because of it, and you can take it back.')
  await expect(howLong(page)).toContainText(/From \d+ \w+ \d{4} on: 90 days after the case ended\./)
  // the list beside it knows it at once, without opening the page again
  await expect(row(page, 'old.txt')).toContainText(/\d+ \w+ \d{4}$/)
  await expect(row(page, 'old.txt')).not.toContainText('As long as the record')
  // it is past the new time already, and stays for a week all the same
  expect(await bench.tell('roundOfFiles', { area: 'sideboard' })).toEqual({ deleted: 0 })
  await expect(row(page, 'old.txt')).toBeVisible()
  await save('365', 'Files stay for longer than before. So another administrator has to agree first.')
  await expect(howLong(page)).toContainText('Until now: 90 days after the case ended. From now on: 1 year after the case ended.')
  await expect(time).toBeDisabled()
  const other = await browser.newContext({ locale: 'en-GB' })
  const { page: theirs } = await open(bench, other, 'sideboard', { roles: ['administrator'], name: 'Olivia' })
  await howLong(theirs).getByRole('button', { name: 'Agree' }).click()
  const agree = theirs.getByRole('dialog')
  if (await agree.getByRole('textbox').count()) await agree.getByRole('textbox').fill('Right.')
  await agree.getByRole('button', { name: /Agree/ }).click()
  await expect(howLong(theirs).getByRole('combobox')).toHaveValue('365')
  await other.close()

  const locked = await browser.newContext({ locale: 'en-GB' })
  const { page: shut } = await open(bench, locked, 'casket', { roles: ['administrator'], name: 'Lou' })
  await expect(howLong(shut)).toContainText('90 days after the case ended')
  await expect(howLong(shut)).toContainText('Only the settings file of this installation changes this.')
  await expect(howLong(shut).getByRole('combobox')).toHaveCount(0)
  await expectAccessible(shut)
  await locked.close()
})

test.describe('somebody has a file in their hand and asks whether one of our agents has written it', () => {
  const inHand = (page: Page): Locator => page.getByRole('region', { name: 'Did one of our agents write a file that you have?' })
  const give = (page: Page, name: string, buffer: Buffer): Promise<void> => page.locator('[data-in-hand] input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer })
  const bytesOf = async (bench: Bench, context: BrowserContext, area: string, file: string): Promise<Buffer> => {
    const answer = await context.request.get(`${bench.address}/api/v1/areas/${area}/files/${file}/content`)
    expect(answer.status()).toBe(200)
    return answer.body()
  }
  /** A program that saves it again writes it in another way. */
  const savedAgain = (bytes: Buffer): Buffer => Buffer.concat([bytes, Buffer.from('\n')])

  test('it is found by its bytes, and by the note in it after it was changed; the file stays on the computer', async ({ context, bench }) => {
    await listen(context)
    await bench.tell('filesOfArea', { area: 'credenza', cases: [{ key: 'returns-9', daysAgo: 1, files: [{ name: 'Goodbye.docx', writtenBy: 'agent', words: 'all' }] }] })
    const [{ files: [letter, offer, paper] }] = await bench.tell('filesOfArea', {
      area: 'commode', cases: [{ key: 'claim-7', daysAgo: 2, files: [{ name: 'Letter.docx', writtenBy: 'agent', words: 'all' }, { name: 'Offer.docx', writtenBy: 'workflow', words: 'part' }, { name: 'complaint.txt' }, { name: 'List.docx', writtenBy: 'workflow' }] }],
    }) as [{ files: [string, string, string] }]
    await bench.signInAs(context, 'Olga', { commode: ['operator', 'auditor'], credenza: ['operator', 'auditor'] })
    const page = await context.newPage()
    const sent: string[] = []
    page.on('request', (request) => void (request.postDataBuffer() && !request.url().includes('/tour') && sent.push(request.url())))
    await page.goto(`${bench.address}/areas/commode/files`)
    await expect(list(page).getByRole('rowheader')).toHaveText([/Letter\.docx.*Written by an agent/, /Offer\.docx.*Written by a workflow, with words of an agent/, /complaint\.txt/, /List\.docx.*Written by a workflow$/])
    await expect(inHand(page).getByRole('button', { name: 'Choose the file' })).toHaveAccessibleDescription('Did one of our agents write a file that you have? It stays on your computer.')
    const before = sent.length

    const bytes = await bytesOf(bench, context, 'commode', letter)
    await give(page, 'from the customer.docx', bytes)
    await expect(inHand(page)).toContainText('Yes. One of our agents wrote this file.')
    await expect(inHand(page)).toContainText('from the customer.docx')
    await expect(inHand(page)).toContainText('What you have is exactly the file in the list, sign for sign.')
    await hears(page, 'Yes. One of our agents wrote this file. from the customer.docx. What you have is exactly the file in the list, sign for sign. Show all files.')
    await expect(list(page).getByRole('rowheader')).toHaveText([/Letter\.docx/])
    await expect(page).toHaveURL(/\/files\?sha256=[0-9a-f]{64}$/)
    await expectAccessible(page)
    // a link to it, or a page that is loaded again, knows no name of a file, and says the same
    await page.reload()
    await expect(inHand(page)).toContainText('Yes. One of our agents wrote this file.')
    await expect(inHand(page)).not.toContainText('from the customer')

    await give(page, 'changed.docx', savedAgain(bytes))
    await expect(inHand(page)).toContainText('This began as a file that one of our agents or workflows wrote.changed.docxSomebody has changed it since, or saved it with another program.')
    await expect(list(page).getByRole('rowheader')).toHaveText([/Letter\.docx/])
    await expect(page).toHaveURL(/\/files\?mark=[\w-]+$/)
    await page.goBack()
    await expect(inHand(page)).toContainText('exactly the file in the list')

    await give(page, 'offer.docx', await bytesOf(bench, context, 'commode', offer))
    await expect(inHand(page)).toContainText('Yes. A workflow wrote this file, and words of an agent stand in it.')
    await give(page, 'complaint.txt', await bytesOf(bench, context, 'commode', paper))
    await expect(inHand(page)).toContainText('No. This file came from outside, and nobody here wrote it.')
    await inHand(page).getByRole('link', { name: 'Show all files' }).click()
    await expect(list(page).getByRole('rowheader')).toHaveCount(4)
    await expect(inHand(page)).not.toContainText('came from outside')

    await give(page, 'notes.txt', Buffer.from('A text of nobody'))
    await expect(inHand(page)).toContainText('Nobody can say it. None of your areas has this file')
    await expect(inHand(page)).toContainText('That proves nothing')
    await expect(list(page).getByRole('rowheader')).toHaveCount(4)
    await give(page, 'empty.txt', Buffer.alloc(0))
    await expect(inHand(page)).toContainText('empty.txt')
    await expect(inHand(page)).toContainText('Nobody can say it.')
    expect(sent.slice(before)).toEqual([])
  })

  test('another area of the person has it, one that is gone is still known as ours, and an answer that is lost is no "no"', async ({ context, bench }) => {
    const [{ files: [letter] }] = await bench.tell('filesOfArea', { area: 'credenza', cases: [{ key: 'returns-7', daysAgo: 1, files: [{ name: 'Elsewhere.docx', text: 'Only there', writtenBy: 'agent', words: 'all' }] }] }) as [{ files: [string] }]
    await bench.signInAs(context, 'Olga', { commode: ['operator', 'auditor'], credenza: ['operator', 'auditor'] })
    const bytes = await bytesOf(bench, context, 'credenza', letter)
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/commode/files`)
    await page.route(/\/files\?sha256=/, (route) => route.abort())
    await give(page, 'letter.docx', bytes)
    await expect(inHand(page)).toContainText('No answer came. Choose the file once more.')
    await page.unroute(/\/files\?sha256=/)
    await give(page, 'letter.docx', bytes)
    await expect(inHand(page)).toContainText('The file is in another area.')
    await inHand(page).getByRole('link', { name: /^Look at it in / }).click()
    await expect(page).toHaveURL(/\/areas\/credenza\/files\?sha256=/)
    await expect(inHand(page)).toContainText('Yes. One of our agents wrote this file.')
    await expect(list(page).getByRole('rowheader')).toHaveText([/Elsewhere\.docx/])

    // who may see one area alone hears that it is ours, and nothing of where it is
    await bench.signInAs(context, 'Otto', { commode: ['operator'] })
    await page.goto(`${bench.address}/areas/commode/files`)
    await give(page, 'letter.docx', bytes)
    await expect(inHand(page)).toContainText('The file says that one of our agents or workflows wrote it. None of your areas has it.')
    await expect(inHand(page)).not.toContainText('credenza')
    await page.setViewportSize({ width: 390, height: 844 })
    await fits(page)
  })
})
