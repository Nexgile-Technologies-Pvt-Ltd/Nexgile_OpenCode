/** Documents with which agents may decide: their owner reads one, approves this version, hears of the next one, and takes the approval back (KDL-5). */
import type { BrowserContext, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { saidIn } from './support/said.ts'

// a role that no other test has: the documents of one test change what the Inbox of another says
const OWNER = 'returns-lead'
const open = async (bench: Bench, context: BrowserContext, path: string, roles = [OWNER], name = 'Lena'): Promise<{ page: Page; id: string }> => {
  const { id } = await bench.signInAs(context, name, { finance: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/finance/${path}`)
  return { page, id }
}
const main = (page: Page) => page.getByRole('main')
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const pathOf = ({ connection, page }: { connection: string; page: string }): string => `pages/${connection}/${encodeURIComponent(page)}`
const unique = (title: string): string => `${title} ${crypto.randomUUID().slice(0, 8)}`

test('the owner finds a document, reads it, approves this version for two countries, and withdraws it', async ({ context, bench }) => {
  const title = unique('Returns')
  await bench.tell('document', { owners: [OWNER], title, text: 'A customer can send goods back within 14 days.' })
  const { page } = await open(bench, context, 'pages')
  await expect(page.getByRole('heading', { name: 'Approved documents' })).toBeVisible()
  // nothing is sent without a word
  await page.getByRole('button', { name: 'Find' }).click()
  await expect(page.getByLabel('Words in the document')).toBeFocused()
  await page.keyboard.type(title)
  await page.keyboard.press('Enter')
  await expect(main(page).getByText('1 document found')).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: title })).toContainText('Not approved')
  await expectAccessible(page)
  await page.getByRole('link', { name: title }).click()

  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  await expect(page.getByRole('figure', { name: title })).toContainText('A customer can send goods back within 14 days.')
  await expect(page.getByLabel('Owner')).toHaveValue(OWNER)
  const [from, until] = [await page.getByLabel('First day').inputValue(), await page.getByLabel('Last day').inputValue()]
  expect(Number(until.slice(0, 4)) - Number(from.slice(0, 4))).toBe(1)
  await expectAccessible(page)

  // a mistake is said before anything is sent
  await page.getByRole('button', { name: 'Add a line' }).click()
  await page.getByLabel('Field', { exact: true }).fill('country')
  await page.getByRole('button', { name: 'Approve version 1.0' }).click()
  await expect(page.getByRole('alert')).toContainText('Write at least one value for each field.')
  await page.getByLabel('Values, with commas between them').fill('DE, AT')
  await page.getByLabel('Note (optional)').fill('Checked with the legal team.')
  await page.getByRole('button', { name: 'Approve version 1.0' }).dblclick()
  await expect(saidIn(page).filter({ hasText: 'It is approved. Agents may decide with it.' })).toBeVisible()
  const now = page.getByRole('region', { name: 'What holds now' })
  await expect(now).toContainText('Holds only for country: DE, AT')
  await expect(now).toContainText('Checked with the legal team.')
  await expect(now).toContainText('approved by Lena')
  await expect(page.getByRole('heading', { name: title })).toBeFocused()
  await expectAccessible(page)

  await now.getByRole('button', { name: 'Withdraw' }).click()
  await expect(now).toContainText('no agent decides with this document')
  await now.getByRole('button', { name: 'Go back' }).click()
  await expect(now.getByRole('button', { name: 'Withdraw', exact: true })).toBeVisible()
  await now.getByRole('button', { name: 'Withdraw' }).click()
  await expect(now.getByRole('button', { name: 'Withdraw the approval' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(saidIn(page).filter({ hasText: 'The approval is withdrawn.' })).toBeVisible()
  await expect(now).toHaveCount(0)
  await page.getByRole('link', { name: 'All approved documents' }).click()
  await expect(page.getByRole('heading', { name: 'Approved documents' })).toBeVisible()
  await expect(page.getByRole('link', { name: title })).toHaveCount(0)
})

test('a new version: the Inbox and the list say so, and the owner approves only what they have read', async ({ context, bench }) => {
  const title = unique('Bulky goods')
  const name = await bench.tell('approvedPage', { owner: OWNER, title, text: 'Within 30 days.' })
  await bench.tell('documentIs', { page: name.page, version: '2.0', text: 'Within 14 days.', isSeen: true })
  const { page } = await open(bench, context, 'inbox')
  await page.getByRole('link', { name: /approved documents? needs? you|approved documents need you/ }).click()
  const row = page.getByRole('region', { name: 'These need you' }).getByRole('listitem').filter({ hasText: title })
  await expect(row).toContainText('It has a new version. No agent decides with it')
  await row.getByRole('link', { name: title }).click()
  await expect(main(page).getByText('Within 14 days.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'What holds now' })).toContainText('Version 2.0 was seen on')

  // while they read, it changes once more
  await bench.tell('documentIs', { page: name.page, version: '3.0', text: 'Within 7 days.' })
  await page.getByRole('button', { name: 'Approve version 2.0' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'The document has changed since you read it. Nothing was approved.' })).toBeVisible()
  await expect(main(page).getByText('Within 14 days.')).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('button', { name: 'Read the new version' }).click()
  await expect(main(page).getByText('Within 7 days.')).toBeVisible()
  await page.getByRole('button', { name: 'Approve version 3.0' }).click()
  await expect(page.getByRole('region', { name: 'What holds now' })).toContainText('Agents decide with it until')
})

test('the last day is near: the Inbox and the list say so while agents still decide with it, and the owner approves it for another year', async ({ context, bench }) => {
  const title = unique('Warranty')
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  await bench.tell('approvedPage', { owner: OWNER, title, text: 'Within 2 years.', from: '2025-01-01', until: day(5), approvedAt: '2025-06-01T08:00:00.000Z' })
  const { page } = await open(bench, context, 'inbox')
  await page.getByRole('link', { name: /^\d+ approved documents? needs? you: .* last day is near or over$/ }).click()
  const row = page.getByRole('region', { name: 'These need you' }).getByRole('listitem').filter({ hasText: title })
  await expect(row).toContainText(/Agents decide with it only until .+\. Its owner can approve it for longer\./)
  await expectAccessible(page)
  await row.getByRole('link', { name: title }).click()
  await expect(page.getByRole('region', { name: 'What holds now' })).toContainText('Agents decide with it only until')
  // a year, and not the day that is near
  expect(await page.getByLabel('Last day').inputValue() > day(300)).toBe(true)
  await page.getByRole('button', { name: 'Approve version 1.0' }).click()
  await expect(saidIn(page).filter({ hasText: 'It is approved. Agents may decide with it.' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'What holds now' })).not.toContainText('only until')
})

test('without an account the owner is asked to connect one; a draft, a document that is gone and a stopped connection say why', async ({ context, bench }) => {
  const name = await bench.tell('document', { owners: [OWNER], title: unique('Warranty') })
  const { page, id } = await open(bench, context, 'pages')
  await bench.tell('documentsRefused', { person: id, code: 'no_person_access' })
  await page.goto(`${bench.address}/areas/finance/${pathOf(name)}`)
  await expect(main(page).getByText('Connect your own account first.')).toBeVisible()
  const link = page.getByRole('link', { name: 'Connect your account' })
  const to = new URL((await link.getAttribute('href'))!, page.url())
  expect(to.pathname).toBe('/agents/connect')
  expect(Object.fromEntries(to.searchParams)).toMatchObject({ area: 'finance', connection: name.connection, to: expect.stringContaining('pages/') })
  await expectAccessible(page)
  await bench.tell('documentsRefused', { person: id, code: 'busy' })
  await page.getByRole('button', { name: 'Read it again' }).click()
  await expect(main(page).getByText('The document system does not answer now.')).toBeVisible()
  await bench.tell('documentsRefused', { person: id })
  await bench.tell('documentIs', { page: name.page, why: 'draft' })
  await page.getByRole('button', { name: 'Read it again' }).click()
  await expect(main(page).getByText('This version is a draft.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Approve version/ })).toHaveCount(0)
  await bench.tell('documentIs', { page: name.page, isGone: true })
  await page.reload()
  await expect(main(page).getByText('There is no such document, or you may not read it.')).toBeVisible()
})

test('somebody without a role that owns documents sees none; an auditor sees what is approved, and an administrator can withdraw it', async ({ browser, bench }) => {
  const title = unique('Shipping')
  const name = await bench.tell('approvedPage', { owner: OWNER, title, text: 'The secret text.' })
  const clerk = await browser.newContext({ locale: 'en-GB' })
  const { page } = await open(bench, clerk, 'pages', ['invoice-clerk'], 'Kim')
  await expect(main(page).getByText('There is no document here that you may see or approve.')).toBeVisible()
  await expect(main(page).getByText(title)).toHaveCount(0)
  await page.goto(`${bench.address}/areas/finance/${pathOf(name)}`)
  await expect(main(page).getByText('There is no document here that you may see or approve.')).toBeVisible()
  await expect(main(page).getByText('The secret text.')).toHaveCount(0)
  await clerk.close()

  const auditor = await browser.newContext({ locale: 'en-GB' })
  const { page: reader } = await open(bench, auditor, 'pages', ['auditor'], 'Aki')
  await reader.getByRole('link', { name: title }).click()
  await expect(reader.getByRole('region', { name: 'What holds now' })).toContainText(`Owner: ${OWNER}`)
  await expect(reader.getByRole('button', { name: /Withdraw|Approve/ })).toHaveCount(0)
  await expect(reader.getByText('The secret text.')).toHaveCount(0)
  await auditor.close()

  const administrator = await browser.newContext({ locale: 'en-GB' })
  const { page: other } = await open(bench, administrator, pathOf(name), ['administrator'], 'Ada')
  await expect(other.getByRole('heading', { name: title })).toBeVisible()
  await expect(main(other).getByText('The secret text.')).toHaveCount(0)
  await expect(other.getByRole('button', { name: /^Approve/ })).toHaveCount(0)
  await other.getByRole('button', { name: 'Withdraw' }).click()
  await other.getByRole('button', { name: 'Withdraw the approval' }).click()
  await expect(saidIn(other).filter({ hasText: 'The approval is withdrawn.' })).toBeVisible()
  await administrator.close()
})

test('the text of a document is only text, and the longest one fits on a phone, in German too', async ({ browser, bench }) => {
  const title = `<img src=x onerror=alert(1)> ${'Langeswort'.repeat(18)}`
  const name = await bench.tell('approvedPage', { owner: OWNER, title, text: `<script>document.title = 'taken'</script>\n![x](https://evil.test/x.png) ${'y'.repeat(3000)} ‮umgekehrt`, until: '2026-01-31', from: '2026-01-01', holdsFor: { country: Array.from({ length: 40 }, (_, at) => `Land-${at}`) }, note: 'z'.repeat(1500) })
  const context = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 } })
  const { page } = await open(bench, context, 'pages')
  await expect(page.getByRole('region', { name: 'Diese brauchen Sie' })).toContainText('Sein letzter Tag war 31.01.2026.')
  await fits(page)
  await expectAccessible(page)
  await page.goto(`${bench.address}/areas/finance/${pathOf(name)}`)
  await expect(page.getByRole('heading', { name: 'Was ein Agent liest' })).toBeVisible()
  await expect(main(page).getByText(`<script>document.title = 'taken'</script>`)).toBeVisible()
  await expect(page.locator('main img')).toHaveCount(0)
  expect(await page.title()).not.toBe('taken')
  await fits(page)
  await expectAccessible(page)
  await context.close()
})

test('what an owner said about two documents, and the draft of a rule as a file', async ({ context, bench }) => {
  const { id: run } = await bench.tell('run')
  await bench.tell('sourceAnswer', { run, owner: OWNER, field: 'days' })
  const { page } = await open(bench, context, 'pages/answers')
  const answer = page.getByRole('region', { name: 'days' }).first()
  await expect(answer.getByRole('figure', { name: 'New' })).toContainText('this one is right')
  await expect(answer.getByRole('figure', { name: 'Old' })).toContainText('this one is not')
  await expect(answer).toContainText('It is newer.')
  await expectAccessible(page)
  const [file] = await Promise.all([page.waitForEvent('download'), answer.getByRole('button', { name: 'Save the draft' }).click()])
  expect(file.suggestedFilename()).toMatch(/\.yaml$/)
  await answer.getByRole('link', { name: 'To the run' }).click()
  await expect(page).toHaveURL(new RegExp(`/runs/${run}$`))

  // a builder reads who has said what, and not the words of documents that they perhaps may not open
  await bench.signInAs(context, 'Bea', { finance: ['builder'] })
  for (const [language, right, why, words] of [['English', 'this one is right', 'Only the owners of one of the two and auditors read the passages', 'Save the draft'], ['Deutsch', 'dieses stimmt', 'Die Textstellen und den Entwurf einer Regel lesen hier nur die Eigentümer', 'Entwurf speichern']] as const) {
    await page.goto(`${bench.address}/areas/finance/pages/answers`)
    await page.getByRole('combobox', { name: language === 'English' ? 'Language' : /^(Language|Sprache)$/ }).selectOption(language)
    await expect(answer.getByRole('figure', { name: 'New' })).toContainText(right)
    await expect(answer).toContainText(why)
    await expect(answer).toContainText('It is newer.')
    await expect(answer).not.toContainText('within')
    await expect(answer.getByRole('button', { name: words })).toHaveCount(0)
    await expectAccessible(page)
  }
})
