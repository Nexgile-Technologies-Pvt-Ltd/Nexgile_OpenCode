/** The page "Evidence" (GRD-1): what the record of an area shows for a time, where the runs are, who changed what, and the files for an auditor. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { phone } from './support/phone.ts'

const [AREA, FULL, QUIET] = ['chronicle', 'testimony', 'affidavit']
/** The clock of the bench is that of the computer, and these areas are in Tokyo. */
const today = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/evidence-${name}.png`, fullPage: true })
}
const main = (page: Page): Locator => page.getByRole('main')
const table = (page: Page, name: string): Locator => main(page).getByRole('table', { name, exact: true })
const open = async (page: Page, bench: Bench, area: string, query = ''): Promise<void> => {
  await page.goto(`${bench.address}/areas/${area}/evidence${query}`)
  await expect(table(page, 'What the record counts').or(table(page, 'Was das Protokoll zählt'))).toBeVisible()
}
let hasHappened: Promise<void> | null = null
/** What happened in the first area, once for all tests of this file. */
const happened = (bench: Bench, context: BrowserContext): Promise<void> =>
  (hasHappened ??= (async () => {
    const { id: ada } = await bench.signInAs(context, 'Ada Okoro', { [AREA!]: ['administrator'] })
    const { id: max } = await bench.tell('person', { name: 'Max Bauer', roles: { [AREA!]: ['auditor'] } })
    await bench.tell('unknown', { area: AREA, caseKey: 'INV-2041' })
    await bench.tell('areaEvents', {
      area: AREA,
      events: [
        { type: 'settings_file.changed', details: { file: 'a', before: 'b', changed: ['session_hours', 'plain_lines'] } },
        { type: 'role.given', by: ada, details: { person: max, role: 'operator', source: 'hand', reason: 'Stands in for Lea' } },
        { type: 'connection.secret_stored', by: ada, details: { connection: 'ledgerly', version: 2 } },
        { type: 'setting.changed', by: ada, details: { number: 7, name: 'observationDays', value: 'digest-of-the-value', reason: 'We look back for longer' } },
        { type: 'organization_rules.taken', details: { number: 4, organization: 'Acme', digest: 'x', by: 'studio', reason: 'Approved in Studio' } },
      ],
    })
  })())

test('an auditor sees how often something happened, goes to the run of an exception, and reads who changed what', async ({ browser, bench }) => {
  const context = await browser.newContext({ locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
  await happened(bench, context)
  await bench.signInAs(context, 'Rita Reader', { [AREA!]: ['auditor'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/overview`)
  await page.getByRole('navigation').getByRole('link', { name: 'Evidence', exact: true }).first().click()
  const counts = table(page, 'What the record counts')
  await expect(counts.getByRole('row')).toHaveCount(1 + 16)
  // this month, as nobody has asked for another time
  await expect(page.getByLabel('From', { exact: true })).toHaveValue(`${today().slice(0, 7)}-01`)
  await expect(page.getByLabel('To', { exact: true })).toHaveValue(today())
  await expect(counts.getByRole('row', { name: /^Roles given and taken/ })).toContainText('Nothing in the record could show one')
  await expect(counts.getByRole('row', { name: /^Settings that somebody changed/ })).toContainText('1 exception')
  await expect(counts.getByRole('row', { name: /^Signed lists over the record/ })).toContainText('None')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'wide')

  // to the exceptions of one kind: the list below has the keyboard, and only that kind
  await counts.getByRole('row', { name: /^Faults, and what followed/ }).getByRole('link', { name: '1 exception' }).click()
  await expect(page.locator(':focus')).toHaveText('What was not as the rule says')
  const exceptions = table(page, 'What was not as the rule says')
  await expect(exceptions.getByRole('row')).toHaveCount(2)
  await expect(exceptions).toContainText('Nobody knows whether this action happened')
  await expect(page.getByLabel('Kind')).toHaveValue('faults')
  await page.getByLabel('Kind').selectOption('Settings that somebody changed')
  await page.getByRole('button', { name: 'Find', exact: true }).click()
  await expect(exceptions).toContainText('Different since then: the hours of a sign-in, lines without encryption')
  await page.goBack()
  await expect(exceptions).toContainText('Nobody knows whether this action happened')

  // who changed what, by its kind
  const changes = table(page, 'Who changed what')
  await expect(changes.getByRole('row', { name: /^Setting changed: Days that/ }).or(changes.getByRole('row', { name: /^Setting changed/ }))).toContainText('We look back for longer')
  await expect(changes.getByRole('row', { name: /^Version 4 of the rules of the organization came in/ })).toContainText('Studio')
  await expect(changes).not.toContainText('digest-of-the-value')
  await main(page).getByRole('radio', { name: 'Roles', exact: true }).check()
  await expect(changes.getByRole('row')).toHaveCount(2)
  await expect(changes.getByRole('row').nth(1)).toContainText('Max Bauer got the role Operator')
  await expect(changes.getByRole('row').nth(1)).toContainText('Ada Okoro')
  await expect(changes.getByRole('row').nth(1)).toContainText('Stands in for Lea')

  await exceptions.getByRole('link', { name: 'Run INV-2041' }).click()
  await expect(page).toHaveURL(new RegExp(`/areas/${AREA}/runs/[\\da-f-]{36}$`))
  await expect(main(page)).toContainText('INV-2041')
  await page.goBack()
  // and the runs of a kind, with the time
  await counts.getByRole('link', { name: 'What each run did' }).click()
  await expect(page).toHaveURL(new RegExp(`/areas/${AREA}/runs\\?from=${today().slice(0, 7)}-01&to=${today()}$`))
  await context.close()
})

test('the files for an auditor: an archive in which each file has its digest', async ({ browser, bench }) => {
  const context = await browser.newContext({ locale: 'en-GB', acceptDownloads: true })
  await happened(bench, context)
  await bench.signInAs(context, 'Rita Reader', { [AREA!]: ['auditor'] })
  const page = await context.newPage()
  await open(page, bench, AREA!)
  const run = await main(page).getByRole('link', { name: 'Run INV-2041' }).getAttribute('href')
  const [download] = await Promise.all([page.waitForEvent('download'), main(page).getByRole('link', { name: 'Save the files' }).click()])
  expect(download.suggestedFilename()).toBe(`evidence-${AREA}-${today().slice(0, 7)}-01-${today()}.zip`)
  const files = unzipSync(new Uint8Array(await readFile(await download.path())))
  const text = (name: string): string => new TextDecoder().decode(files[name])
  for (const line of text('SHA256SUMS').trim().split('\n')) {
    const [digest, name] = line.split('  ') as [string, string]
    expect(createHash('sha256').update(files[name]!).digest('hex'), name).toBe(digest)
  }
  expect(text('README.txt')).toContain('by Rita Reader')
  expect(text('exceptions.csv')).toContain(new URL(run!, bench.address).href)
  expect(text('changes.csv')).toContain('Role given,Max Bauer,operator,Ada Okoro,Stands in for Lea')
  await context.close()
})

test('on a phone, in German and in the dark: another time, a wrong one, and an area in which nothing happened', async ({ browser, bench, browserName }) => {
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  await happened(bench, context)
  await bench.signInAs(context, 'Ada', { [AREA!]: ['administrator'], [QUIET!]: ['administrator'] })
  const page = await context.newPage()
  await open(page, bench, AREA!)
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'phone')
  // a link of Studio for a time in which nothing was
  await open(page, bench, AREA!, '?from=2026-01-01&to=2026-01-31&kind=texts')
  await expect(page.getByLabel('Von', { exact: true })).toHaveValue('2026-01-01')
  await expect(main(page)).toContainText('Nichts in dieser Zeit.')
  await expect(main(page)).toContainText('Niemand hat in dieser Zeit etwas davon geändert.')
  // the last day before the first one: the page says so and keeps what was typed
  await page.getByLabel('Bis', { exact: true }).fill('2025-12-31')
  await page.getByRole('button', { name: 'Zeigen' }).click()
  await expect(main(page)).toContainText('Der erste Tag liegt nach dem letzten.')
  await expect(page.getByLabel('Bis', { exact: true })).toHaveValue('2025-12-31')
  await page.getByLabel('Von', { exact: true }).fill('2024-01-01')
  await page.getByRole('button', { name: 'Zeigen' }).click()
  await expect(main(page)).toContainText('Wählen Sie höchstens 400 Tage.')
  await page.getByLabel('Von', { exact: true }).fill('2025-12-01')
  await page.getByRole('button', { name: 'Zeigen' }).click()
  await expect(main(page).getByRole('table', { name: 'Was das Protokoll zählt' })).toBeVisible()
  await expect(page).toHaveURL(/\?from=2025-12-01&to=2025-12-31$/)
  await open(page, bench, QUIET!)
  await expect(main(page)).toContainText('Nichts in dieser Zeit.')
  await fits(page)
  await context.close()
})

test('a long list goes on page by page with the keyboard alone, and a screen reader hears what is there', async ({ browser, bench }) => {
  const context = await browser.newContext({ locale: 'en-GB', reducedMotion: 'reduce' })
  await listen(context)
  const { id: ada } = await bench.signInAs(context, 'Ada Busy', { [FULL!]: ['administrator'] })
  await bench.tell('areaEvents', { area: FULL, events: Array.from({ length: 120 }, (_, i) => ({ type: 'connection.secret_stored', by: ada, details: { connection: `system-${i + 1}`, version: 1 } })) })
  const page = await context.newPage()
  await open(page, bench, FULL!)
  const changes = table(page, 'Who changed what')
  await expect(changes.getByRole('row')).toHaveCount(1 + 50)
  await expect(changes.getByRole('row').nth(1)).toContainText('system-120')
  const on = main(page).getByRole('button', { name: 'The next ones' })
  await on.focus()
  await page.keyboard.press('Enter')
  await expect(changes.getByRole('row').nth(1)).toContainText('system-70')
  await expect(page.locator(':focus')).toHaveText('Who changed what')
  await expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').at(-1)?.text).toContain('50')
  await on.focus()
  await page.keyboard.press('Enter')
  await expect(changes.getByRole('row')).toHaveCount(1 + 20)
  await expect(on).toHaveCount(0)
  await main(page).getByRole('button', { name: 'The newest ones' }).press('Enter')
  await expect(changes.getByRole('row').nth(1)).toContainText('system-120')
  await context.close()
})

test('whoever has another role has no such page, neither in the navigation nor by its address', async ({ context, bench }) => {
  await bench.signInAs(context, 'Olga', { [AREA!]: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/overview`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Evidence', exact: true })).toHaveCount(0)
  await page.goto(`${bench.address}/areas/${AREA}/evidence`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  await expect(main(page).getByRole('table')).toHaveCount(0)
})

test('while the Runtime takes five seconds, gives no answer or makes a mistake, the page says so, and the days that somebody chose stay', async ({ browser, bench }) => {
  const context = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  await happened(bench, context)
  await bench.signInAs(context, 'Rita Reader', { [AREA!]: ['auditor'] })
  const page = await context.newPage()
  const evidence = new RegExp(`/api/v1/areas/${AREA}/evidence(?:\\?|$)`)
  let does: 'slow' | 'broken' | 'gone' | 'work' = 'slow'
  await page.route(evidence, async (route) => {
    if (does === 'broken') return route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'Something broke.', requestId: 'req-17' } } })
    if (does === 'gone') return route.abort()
    if (does === 'slow') await new Promise((done) => setTimeout(done, 5_000))
    return route.fallback()
  })
  await page.goto(`${bench.address}/areas/${AREA}/evidence`)
  const [counts, from] = [table(page, 'What the record counts'), page.getByLabel('From', { exact: true })]
  await expect(page.getByRole('main').locator('[data-not-yet]')).toBeVisible()
  await expect(counts).toBeHidden()
  await expect(counts).toBeVisible({ timeout: 10_000 })

  does = 'broken'
  const day = `${today().slice(0, 7)}-01`
  await page.getByLabel('To', { exact: true }).fill(day)
  await page.getByRole('button', { name: 'Show' }).click()
  await expect(page.getByRole('main')).toContainText('req-17')
  await expect(page.getByLabel('To', { exact: true })).toHaveValue(day)
  await expect(from).toHaveValue(day)
  await expectAccessible(page)
  does = 'work'
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(counts).toBeVisible()
  await expect(page.getByLabel('To', { exact: true })).toHaveValue(day)

  does = 'gone'
  await page.reload()
  await expect(page.getByRole('main')).not.toContainText('What the record counts')
  does = 'work'
  await expect(counts).toBeVisible({ timeout: 30_000 })
  await context.close()
})
