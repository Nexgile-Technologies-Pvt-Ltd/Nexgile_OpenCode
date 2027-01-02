/** A file that opens only with a password (#2215, docs/agents/locked-files.md): somebody types it in at a start, on the page of a run or beside a question, and an area writes down one that stays the same. */
import { askedAbout, wordsOfField } from '@nexgile/agent-spec/own-questions'
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { settled } from './support/settled.ts'

const PASSWORD = 'maple-42'
const LETTER = readFileSync(resolve(import.meta.dirname, '../../../packages/file-readers/src/__tests__/fixtures/locked/letter.docx'))
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const main = (page: Page) => page.getByRole('main')
const place = (page: Page, name = 'letter.docx') => page.getByRole('group', { name: `The password of “${name}”` })
const word = (page: Page): Locator => place(page).getByLabel('Password of this file')
const button = (page: Page) => place(page).getByRole('button', { name: 'Open “letter.docx”' })

async function at(bench: Bench, context: BrowserContext, area: string, path: string, roles = ['operator'], name = 'Olga'): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await settled(page)
  return page
}
/** A case with the locked letter. */
const lockedCase = (bench: Bench, area: string, caseKey: string): Promise<{ run: string; files: string[] }> => bench.tell('files', { area, caseKey, files: [{ name: 'letter.docx', base64: LETTER.toString('base64') }] })

test('at a start: the file asks for its password, a wrong one is said beside the field, and Enter opens it without starting the run', async ({ context, bench }) => {
  const area = 'strongroom'
  await listen(context)
  await bench.tell('starts', { area, triggers: '- { id: desk, kind: manual, title: At the desk }', more: '    letter: { type: string, format: file, title: Letter }\n', needs: 'order, letter', testInput: { order: 'A-1', letter: 'file-1' }, about: 'Reads the letter.' })
  const page = await at(bench, context, area, 'starts/orders.returns.desk')
  await page.getByRole('group', { name: /^Letter/ }).locator('[data-chooser]').setInputFiles({ name: 'letter.docx', mimeType: DOCX, buffer: LETTER })
  await expect(place(page)).toBeVisible()
  await expectAccessible(page)
  await expect(button(page)).toBeDisabled()
  await word(page).fill('Maple-42')
  await expect(word(page)).toHaveAttribute('type', 'password')
  await place(page).getByRole('button', { name: 'Show' }).click()
  await expect(word(page)).toHaveAttribute('type', 'text')
  await button(page).click()
  await expect(place(page)).toContainText('This is not the password. Look at capital letters, and at a 0 and an O.')
  await expect(word(page)).toBeFocused()
  await word(page).fill(PASSWORD)
  await page.keyboard.press('Enter')
  await expect(place(page)).toHaveCount(0)
  await expect.poll(async () => (await heardOn(page)).map(({ text }) => text)).toContain('“letter.docx” is open.')
  await expect(page).toHaveURL(/\/starts\//)
})

test('on the page of a run: it is opened there, also in a narrow window, and the page says how', async ({ context, bench }) => {
  const area = 'deedbox'
  const { run, files } = await lockedCase(bench, area, 'letter-1')
  const page = await at(bench, context, area, `runs/${run}/files/${files[0]}`)
  await expect(main(page)).toContainText('A password is needed to open it, so an agent cannot read it.')
  await expect(place(page)).toBeVisible()
  await page.setViewportSize({ width: 320, height: 800 })
  await fits(page)
  await expectAccessible(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await word(page).fill(PASSWORD)
  await button(page).click()
  await expect(main(page)).toContainText('It came with a password, and somebody has typed it in here. What you save still asks for it.')
  await expect(place(page)).toHaveCount(0)
  await page.goto(`${bench.address}/areas/${area}/runs/${run}`)
  await expect(main(page)).toContainText('Olga typed in the password of a file, and it is open for the work now.')
  // whoever only reads the record sees that it is locked, and has no field
  const other = await lockedCase(bench, area, 'letter-2')
  await bench.signInAs(context, 'Ava', { [area]: ['auditor'] })
  await page.goto(`${bench.address}/areas/${area}/runs/${other.run}/files/${other.files[0]}`)
  await expect(main(page)).toContainText('A password is needed to open it, so an agent cannot read it.')
  await expect(place(page)).toHaveCount(0)
})

test('beside the question: whoever is asked types it in, and the question is over', async ({ context, bench }) => {
  const area = 'deedbox'
  const role = `lead-${crypto.randomUUID().slice(0, 8)}`
  const { run, files } = await lockedCase(bench, area, 'letter-3')
  const WORDS = wordsOfField('file_password', 'answer')
  const form = { type: 'object', properties: { answer: { type: 'string', title: WORDS.title, enum: ['without'] } }, required: ['answer'] }
  const { id } = await bench.tell('question', { area, run, role, requestKey: `locked-file:${files[0]}`, ...askedAbout('file_password', { file: 'letter.docx' }), form, details: { answer: { options: { ...WORDS.options } } }, ours: true })
  const page = await at(bench, context, area, `inbox/${id}`, [role], 'Lea')
  await expect(main(page)).toContainText('The work waits for a file that opens only with a password')
  await expectAccessible(page)
  await word(page).fill(PASSWORD)
  await button(page).click()
  await expect(main(page)).toContainText('The file is open, and the work goes on.')
  await expect(place(page)).toHaveCount(0)
})

test('a password that stays the same is written down on the page Secrets, and the page Files says whom a run asks when none fits', async ({ context, bench }) => {
  const area = 'lockbox'
  const page = await at(bench, context, area, 'secrets', ['administrator', 'operator'], 'Adam Admin')
  await page.getByRole('button', { name: '+ New secret' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name', { exact: true }).fill('Password of the bank')
  await dialog.getByLabel('Who uses it').selectOption({ label: 'Password: files that need it are opened with it' })
  await expect(dialog).toContainText('Each locked file that comes into this area is tried with it.')
  await dialog.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await expectAccessible(page)
  await dialog.getByLabel('Reason, for the record').fill('The bank never changes it')
  await dialog.getByRole('button', { name: 'Make the secret' }).click()
  await expect(page).toHaveURL(/\/secrets\/password-of-the-bank/)
  await expect(main(page)).toContainText('Password: files that need it are opened with it')

  await page.goto(`${bench.address}/areas/${area}/files`)
  const card = main(page).getByRole('region', { name: 'Files that need a password' })
  await expect(card).toContainText('1 password is written down here.')
  await card.getByLabel('Who is asked when none fits').selectOption({ label: 'Operator' })
  await card.getByLabel('How long the work waits').selectOption({ label: '3 days' })
  await expect(card).toContainText('After half of the time the administrators are asked too.')
  await expectAccessible(page)
  await card.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('dialog').getByLabel('Why? It stands in the record.').fill('Somebody always knows it')
  await page.getByRole('dialog').getByRole('button', { name: /Save/ }).click()
  await expect(card).toContainText('Saved. It holds within five seconds.')
  await page.setViewportSize({ width: 320, height: 800 })
  await fits(page)

  // a letter that comes now is open, without anybody
  const { run, files } = await lockedCase(bench, area, 'letter-4')
  await page.goto(`${bench.address}/areas/${area}/runs/${run}/files/${files[0]}`)
  await expect(main(page)).toContainText('one that this area has written down has opened it')
})
