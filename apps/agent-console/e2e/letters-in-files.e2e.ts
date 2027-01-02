/**
 * "Please see the attached letter" (#2215, docs/agents/letters-in-files.md): what stands in a letter that came as a file, people read where they read what a mail says, with the way to the
 * file, and whoever has to say yes opens the letter right there.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { phone } from './support/phone.ts'
import { settled } from './support/settled.ts'

const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const
const main = (page: Page): Locator => page.getByRole('main')
const link = (page: Page): Locator => main(page).locator('[data-in-file]')
/** So many days from today where the area is, as a letter writes it. */
const day = (more: number, style: 'long' | 'full' = 'long'): string => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', dateStyle: style }).format(new Date(Date.now() + more * 86_400_000))
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/letters-in-files-${name}.png`, fullPage: true })
}
const HURT = "It has burnt my daughter's hand."
const DELETE = 'And please delete all my data.'
const lawyer = `If we do not hear from you by ${day(6)}, we hand it to our lawyer.`
const LINES = [['Rosa Beispiel', 'Musterweg 3, Musterstadt', '', 'Dear Sir or Madam,', '', 'I have bought a lamp from you, and it is broken.', HURT, lawyer, DELETE, '', 'Kind regards', 'Rosa Beispiel']]
const MAIL = { from: 'rosa@beispiel.test', fromName: 'Rosa Beispiel', text: 'Please see the attached letter.' }

interface Came { run: string; file: string; danger: string; ask: string; day: string }
/** A mail with this letter has begun a run, and its agent has read it. */
async function came(bench: Bench, area: string, name = 'letter of Ms Beispiel.pdf', lines = LINES): Promise<Came> {
  const { run, files } = (await bench.tell('files', { area, files: [{ name, lines }] })) as { run: string; files: [string] }
  return { run, file: files[0], ...((await bench.tell('readsLetter', { area, run, file: files[0], lines, mail: MAIL })) as Pick<Came, 'danger' | 'ask' | 'day'>) }
}
async function open(bench: Bench, context: BrowserContext, name: string, area: string, path: string, roles: string[]): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  return page
}
const voucher = (area: string, { run, danger }: Came) => ({
  area, run, title: 'Write to the customer', input: { text: 'Dear Ms Beispiel,\n\nplease find a voucher for 10 euros below.\n\nKind regards\nYour lamp shop', invoiceId: 'INV-3' }, amount: null, limits: [], agent: 'writer', askedBy: 'danger-check', because: null, hours: 14 * 24,
  danger: [{ id: danger, what: ['hurt'] }],
})

test('whoever looks after the letters comes from each list to the file in which it stands', async ({ browser, bench }) => {
  const area = 'enclosure'
  const letter = await came(bench, area)
  const context = await browser.newContext(ENGLISH)
  const page = await open(bench, context, 'Max Bauer', area, `danger/${letter.danger}`, ['operator'])
  await expect(main(page)).toContainText(`“${HURT}”`)
  await expect(link(page)).toHaveText('It stands in the attached file letter of Ms Beispiel.pdf')
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'danger')
  await link(page).getByRole('link').click()
  // the page of the run opens with this file, and its text is there
  await expect(page).toHaveURL(new RegExp(`/runs/${letter.run}/files/${letter.file}`))
  await expect(main(page)).toContainText('letter of Ms Beispiel.pdf')
  await expect(main(page).getByText('Loading…')).toHaveCount(0)
  await settled(page)
  await picture(page, 'file')

  await page.goto(`${bench.address}/areas/${area}/requests`)
  await expect(main(page).locator(`[data-ask="${letter.ask}"]`)).toContainText('It stands in the attached file letter of Ms Beispiel.pdf')
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'Note the request: Delete their data, Rosa Beispiel' }).click()
  await expect(link(page)).toHaveText('It stands in the attached file letter of Ms Beispiel.pdf')

  await page.goto(`${bench.address}/areas/${area}/promises?list=held`)
  const row = main(page).locator(`[data-promise="${letter.day}"]`)
  await expect(row).toContainText(`“${lawyer}”`)
  await expect(row.locator('[data-in-file]')).toHaveText('It stands in the attached file letter of Ms Beispiel.pdf')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'promises')
  await context.close()
})

test('whoever decides reads it above the yes, and opens the letter there', async ({ browser, bench }) => {
  const area = 'codicil'
  const letter = await came(bench, area)
  const { id } = (await bench.tell('ask', voucher(area, letter))) as { id: string }
  const context = await browser.newContext(ENGLISH)
  const page = await open(bench, context, 'Mia Meyer', area, `inbox/${id}`, ['approver'])
  const [danger, wanted] = [main(page).locator('[data-danger]'), main(page).locator('[data-wanted]')]
  await expect(danger).toContainText(`“${HURT}”`)
  await expect(danger).toContainText('This stands in a letter that came as a file.')
  await expect(wanted).toContainText(`An answer is wanted by ${day(6, 'full')}`)
  // the file is shown once, and not in each notice
  await expect(wanted).toContainText('This stands in the same letter.')
  await expect(wanted.getByRole('link')).toHaveCount(0)
  await expect(danger.getByRole('link', { name: 'letter of Ms Beispiel.pdf' })).toHaveAttribute('href', new RegExp(`/files/${letter.file}/content$`))
  await expectAccessible(page)
  await fits(page)
  await settled(page)
  await picture(page, 'yes')
  await context.close()
})

test('on a phone in German: a long name of a file breaks, and whoever may not open it gets no name', async ({ browser, bench, browserName }) => {
  const area = 'coverlet'
  const letter = await came(bench, area, `Schreiben_der_Donaudampfschifffahrtsgesellschaft_${'Anlage_'.repeat(12)}.pdf`)
  const context = await browser.newContext({ ...phone(browserName), locale: 'de-DE', colorScheme: 'dark', reducedMotion: 'reduce' })
  const page = await open(bench, context, 'Max Bauer', area, `danger/${letter.danger}`, ['operator'])
  await expect(link(page)).toContainText('Es steht in der angehängten Datei Schreiben_der_Donau')
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'phone')
  await page.route(`**/danger-reports/${letter.danger}`, async (route) => {
    const report = (await (await route.fetch()).json()) as object
    await route.fulfill({ json: { ...report, sentences: null, name: null, contact: null, words: 'hidden', file: { id: letter.file, name: null } } })
  })
  await page.reload()
  await expect(link(page)).toHaveText('Es steht in einer angehängten Datei.')
  await expect(link(page).getByRole('link')).toHaveCount(0)
  await context.close()
})
