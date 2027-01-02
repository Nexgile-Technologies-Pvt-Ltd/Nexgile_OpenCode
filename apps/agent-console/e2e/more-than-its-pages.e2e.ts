/**
 * An offer goes to a customer, and more is in its files than their pages show (#2215). Whoever is asked reads that on the page, with what each file is called. Which file holds what, and
 * that a real mail waits for it, is tested with real files and the real database (`more-than-its-pages.integration.ts`).
 */
import type { BrowserContext } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const held = (what: string, count: number, names: string[] = [], inside: string | null = null) => ({ what, count, names, inside })
const inFiles = [
  { id: 'file-1', name: 'Offer Hill.docx', found: [], isUnread: false, beside: [held('open_changes', 7), held('comments', 1)] },
  { id: 'file-2', name: 'Prices 2027.xlsx', found: [], isUnread: false, beside: [held('hidden_sheets', 1, ['What we pay for it']), held('hidden_cells', 1, ['Prices'])] },
  { id: 'file-3', name: 'papers.zip', found: [], isUnread: false, beside: [held('speaker_notes', 12, [], 'Our product/<b>slides</b>.pptx')] },
]
/** A file with changes that are open is given to a run elsewhere, so the answer about this request has them from here. */
const say = (context: BrowserContext) =>
  context.route(/\/approvals\/[^/]+$/, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), inFiles } })
  })

test('an offer for a customer says what is in its files and stands on none of their pages, in both languages and on a telephone', async ({ context, bench }) => {
  const role = `offers-${crypto.randomUUID().slice(0, 8)}`
  const { id } = await bench.tell('ask', { role, caseKey: 'Hill', hours: 30, title: 'Send the offer', askedBy: 'content-check', because: null, actionId: 'send-letter', amount: null, limits: [], input: { letter: 'Here is our offer.' } })
  await say(context)
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${id}`)
  await expect(main.getByText('The file “Offer Hill.docx” goes to somebody outside, and more is in it than its pages show:')).toBeVisible()
  await expect(main.getByRole('listitem').filter({ hasText: '7 changes that nobody has accepted: the old words and the new ones are both there' })).toBeVisible()
  await expect(main.getByRole('listitem').filter({ hasText: /^1 comment$/ })).toBeVisible()
  await expect(main.getByText('A hidden sheet: “What we pay for it”')).toBeVisible()
  await expect(main.getByText('Hidden rows or columns on “Prices”')).toBeVisible()
  await expect(main.getByText('Notes of the speaker on 12 slides, in “Our product/<b>slides</b>.pptx”')).toBeVisible()
  // for all three files together
  await expect(main.getByText('Whoever gets it can open that. If they should not read it, say no and have a file without it sent.')).toHaveCount(1)
  await expectAccessible(page)
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Die Datei „Offer Hill.docx“ geht an jemanden außerhalb, und in ihr steht mehr, als ihre Seiten zeigen:')).toBeVisible()
  await expect(main.getByText('Ein ausgeblendetes Blatt: „What we pay for it“')).toBeVisible()
  await fits(page)
  await expectAccessible(page)
})

test('the page of an area says what follows when such a file goes out', async ({ context, bench }) => {
  await bench.signInAs(context, 'Ada', { [AREA]: ['administrator'] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/overview`)
  await expect(main.getByRole('heading', { name: 'Files that go to somebody outside' })).toBeVisible()
  const rows = main.locator('dl > div')
  for (const what of ['Changes that nobody has accepted', 'Comments', 'Hidden sheets, rows, slides and words', 'Notes of a speaker'])
    await expect(rows.filter({ has: page.getByText(what, { exact: true }) })).toContainText('A person decides first, and hears what is in the file.')
  await page.setViewportSize(PHONE)
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('de')
  await expect(main.getByRole('heading', { name: 'Dateien, die an jemanden außerhalb gehen' })).toBeVisible()
  await fits(page)
  await expectAccessible(page)
})
