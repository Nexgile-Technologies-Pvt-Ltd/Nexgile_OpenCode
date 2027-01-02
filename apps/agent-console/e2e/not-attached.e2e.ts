/** "The receipt is attached", and no receipt came (#2215, docs/agents/not-attached.md): whoever is asked reads that before they decide on what it would show. */
import { expectAccessible } from './support/axe.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const ENGLISH = { locale: 'en-GB', viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' } as const
const PHONE = { width: 390, height: 844 }
const AREA = 'finance'
const SENTENCE = 'I have attached a photo of the damage and the receipt.'
const SEES = 'Thank you for the photo, the crack is clear to see.'
const TEXT = `Dear Anna Miller,\n\n${SEES} We send you a new lamp today.\n\nKind regards\nYour lamp shop`
const MISSING = { sentences: [SENTENCE], more: 0, isTheirs: false, why: 'none' }
const TITLE = 'Something was to be attached, and it is not here'

test('a letter that thanks for a photo nobody has: whoever is asked reads both, and gives the agent another text', async ({ browser, bench }) => {
  const context = await browser.newContext(ENGLISH)
  const role = `writers-${crypto.randomUUID().slice(0, 8)}`
  const asked = await bench.tell('ask', {
    role, caseKey: 'P-7', title: 'Write to the customer P-7', input: { text: TEXT, invoiceId: 'INV-7' }, amount: null, limits: [], agent: 'writer', askedBy: 'letter-check', because: null,
    unfinished: [{ kind: 'not_attached', path: '/text', written: SEES }], notAttached: MISSING,
  })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${asked.id}`)
  await expect(main.getByText(TITLE, { exact: true })).toBeVisible()
  await expect(main.getByRole('blockquote').filter({ hasText: SENTENCE })).toBeVisible()
  await expect(main.getByText('No file came with this letter. Ask for it before you decide on what it would show.')).toBeVisible()
  const text = main.getByText('The text reads as if the file were here', { exact: true })
  await expect(text).toBeVisible()
  await expect(main.getByText(`text says “${SEES}”, and no file came with the letter.`)).toBeVisible()
  await expect(main.getByText('The text is not finished', { exact: true })).toHaveCount(0)
  const change = main.getByRole('button', { name: 'Change the text' })
  expect((await text.boundingBox())!.y).toBeLessThan((await change.boundingBox())!.y)
  await settled(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
    if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/not-attached-${colorScheme}.png`, fullPage: true })
  }
  await page.setViewportSize(PHONE)
  await fits(page)
  await page.getByLabel('Language').selectOption('de')
  await expect(main.getByText('Etwas sollte beiliegen, und es ist nicht hier', { exact: true })).toBeVisible()
  await expect(main.getByText('Der Text liest sich, als wäre die Datei hier', { exact: true })).toBeVisible()
  await fits(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/not-attached-phone.png`, fullPage: true })
  await page.getByLabel('Sprache').selectOption('en')

  await change.click()
  const right = TEXT.replace(SEES, 'No photo has reached us. Please send it to us once more.')
  await main.getByRole('textbox', { name: 'text', exact: true }).fill(right)
  await main.getByRole('button', { name: 'Give the agent this text' }).click()
  await expect(main.getByText('the agent has your text')).toBeVisible()
  const said = await page.request.get(`${bench.address}/api/v1/areas/${AREA}/approvals/${asked.id}`)
  expect(await said.json()).toMatchObject({ state: 'refused', notAttached: MISSING, decisions: [{ answer: 'no', wanted: { text: right, invoiceId: 'INV-7' } }] })
  await context.close()
})

test('a refund for which somebody is asked anyway: the address of a file, a system that says nothing of files, and the letter of somebody else', async ({ browser, bench }) => {
  const context = await browser.newContext(ENGLISH)
  const role = `payers-${crypto.randomUUID().slice(0, 8)}`
  const refund = { role, title: 'Book a refund', agent: 'payer', askedBy: 'action:book-refund', because: null, limits: [] }
  const link = await bench.tell('ask', { ...refund, caseKey: 'P-8', notAttached: { ...MISSING, why: 'link' } })
  const unknown = await bench.tell('ask', { ...refund, caseKey: 'P-9', notAttached: { ...MISSING, more: 2, why: 'unknown' } })
  const theirs = await bench.tell('ask', { ...refund, caseKey: 'P-10', notAttached: { ...MISSING, sentences: [], isTheirs: true } })
  await bench.signInAs(context, 'Mia Meyer', { [AREA]: ['approver', role] })
  const page = await context.newPage()
  const main = page.getByRole('main')
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${link.id}`)
  await expect(main.getByText(TITLE, { exact: true })).toBeVisible()
  await expect(main.getByText('Only the address of a file stands in the letter, and nobody here has opened it.')).toBeVisible()
  await settled(page)
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/not-attached-refund.png`, fullPage: true })
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${unknown.id}`)
  await expect(main.getByText('There are 2 more such sentences.')).toBeVisible()
  await expect(main.getByText('Look in the system that the letter came from before you decide on what the file would show.')).toBeVisible()
  // read with the access of somebody: nobody else reads a word of it, and it is only told here
  await page.goto(`${bench.address}/areas/${AREA}/inbox/${theirs.id}`)
  await expect(main.getByText(TITLE, { exact: true })).toBeVisible()
  await expect(main.getByText('One such sentence was read with the access of a person, so it is only for this person.')).toBeVisible()
  await expect(main.getByRole('blockquote')).toHaveCount(0)
  await fits(page)
  await context.close()
})
