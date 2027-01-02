/**
 * Files that a step or an agent writes (FIL-4), on the local stack:
 *
 * - A step gets a first letter with a place for each of its values, in one change. A person downloads it, changes it in Word and puts it back: the
 *   form says which values nobody fills, takes those of the run with the same names, and lets the person choose the others.
 * - A file that is no template, one that is too large, a text in Markdown with places, a template in the panel of its own, and its new name.
 * - "Write a file" among the tools of an agent, with a template in which the agent writes one text.
 * - The keyboard alone, 390 and 320 px, both themes, a viewer, the organisation without the switch.
 */
import { readFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { readTemplate, writeText } from '@nexgile/agent-spec/file-templates'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { codePath, filesOf } from './support/code.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'fil', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'fil', false)
  await leaveStudio(page, org)
})

const FLOW = 'workflows/claim-delivery.yaml'
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const claims = example('supplier-claims')
const flow = claims.find(({ path }) => path === FLOW)!.content
const claimLetter = Buffer.from(bytesOfWords(claims.find(({ path }) => path === 'templates/claim.docx')!.content))
const withFlow = (content: string, ...more: TextFile[]): TextFile[] => [...claims.map((file) => (file.path === FLOW ? { ...file, content } : file)), ...more]
/** The letter has no template and no values yet. */
const NO_LETTER = flow.replace(/ {8}template: claim\.docx\n/, '').replace(/ {8}with:\n(?: {10}.*\n)+/, '')
const wordFile = (markdown: string): Buffer => {
  const written = writeText('docx', markdown, { timeZone: 'UTC' })
  if (!written.ok) throw new Error(written.message)
  return Buffer.from(written.bytes)
}

/** As Word saves it with “Save as, Word Template”. */
function savedAsTemplate(word: Buffer): Buffer {
  const parts = unzipSync(word)
  const change = (name: string, from: string, to: string) => {
    const text = strFromU8(parts[name]!)
    if (!text.includes(from)) throw new Error(`${name} has no ${from}`)
    parts[name] = strToU8(text.replace(from, to))
  }
  change('[Content_Types].xml', 'wordprocessingml.document.main+xml', 'wordprocessingml.template.main+xml')
  change('word/document.xml', '<w:sectPr>', '<w:p><w:fldSimple w:instr=" MERGEFIELD Contact "><w:r><w:t>«Contact»</w:t></w:r></w:fldSimple></w:p><w:sectPr>')
  return Buffer.from(zipSync(parts))
}

const step = (page: Page) => page.locator('[data-step-form]')
const field = (at: Locator, name: string) => at.locator(`[data-field="${name}"]`)
const places = (at: Locator) => at.locator('[data-template-places]')
const place = (at: Locator, name: string) => places(at).locator(`[data-place="${name}"]`)
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Add: Template' })
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const statesOf = (at: Locator) => places(at).locator('[data-place]').evaluateAll((rows) => Object.fromEntries(rows.map((row) => [row.getAttribute('data-place'), row.getAttribute('data-place-state')])))

async function open(page: Page, org: StudioOrg, files: TextFile[], at: Record<string, string> = { workflow: 'claim-delivery', step: 'letter' }) {
  const project = await makeProject(page.request, org, 'Claims', files)
  await page.goto(projectPath(org, project, at))
  return project
}
async function looksRight(page: Page, what: Locator): Promise<void> {
  const size = page.viewportSize()!
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await what.scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `at ${width} pixels`)
  }
  await page.setViewportSize(size)
}

test('a first letter with a place for each value, the letter that somebody made of it, and the values that it needs', async ({ page, org }) => {
  const project = await open(page, org, withFlow(NO_LETTER))
  const form = step(page)
  await form.locator('[data-more-field="template"]').click()
  await field(form, 'template').getByRole('combobox').selectOption({ label: 'New…' })
  await expect(dialog(page).getByRole('radio', { name: 'With a first one that has a place for each value' })).toBeChecked()
  await expect(dialog(page).locator('[data-new-thing-id]')).toHaveValue('write-the-letter.docx')
  await dialog(page).getByRole('combobox', { name: 'Kind of the file' }).selectOption('xlsx')
  await expect(dialog(page).locator('[data-new-thing-id]')).toHaveValue('write-the-letter.xlsx')
  await dialog(page).getByRole('combobox', { name: 'Kind of the file' }).selectOption('docx')
  await expectNoSeriousViolations(page)
  await dialog(page).getByRole('button', { name: 'Add it', exact: true }).dblclick()
  await expect(dialog(page)).toHaveCount(0)

  // the values that the workflow begins with, and each of them has a place
  await expect(field(form, 'template').getByRole('combobox')).toHaveValue('write-the-letter.docx')
  await expect(places(form)).toContainText('4 values stand in it, and all are filled in.')
  expect(await statesOf(form)).toEqual({ order: 'filled', delivered: 'filled', supplier: 'filled', lines: 'filled' })
  await expect(place(form, 'lines')).toContainText('for each entry: part, name, ordered, came, price, and note')
  await looksRight(page, places(form))
  await isSaved(page)
  const { files } = await filesOf(page, org, project)
  const made = readTemplate('docx', bytesOfWords(files.get('templates/write-the-letter.docx')!))
  expect(made.problems).toEqual([])
  expect(files.get(FLOW)).toContain('template: write-the-letter.docx')
  // one change: one step back takes the file, its name and the values away
  await page.locator('[data-undo]').click()
  await expect(field(form, 'template')).toHaveCount(0)
  await page.locator('[data-redo]').click()
  await expect(places(form)).toContainText('4 values stand in it')

  // out into Word, and back as the letter of the company
  const [download] = await Promise.all([page.waitForEvent('download'), places(form).getByRole('button', { name: 'Download' }).click()])
  expect(download.suggestedFilename()).toBe('write-the-letter.docx')
  expect(readTemplate('docx', new Uint8Array(await readFile(await savedAt(download)))).places.length).toBe(made.places.length)
  await places(form).locator('input[type=file]').setInputFiles({ name: 'our letter.docx', mimeType: WORD, buffer: claimLetter })
  await expect(places(form)).toContainText('5 of 8 values are not filled in yet.')
  expect(await statesOf(form)).toEqual({ supplier: 'filled', day: 'missing', order: 'filled', delivered: 'filled', lines: 'filled', total: 'missing', answer_by: 'missing', wish: 'missing' })
  await expect(places(form).getByRole('button', { name: 'Fill in 2 values with the same names' })).toHaveAccessibleDescription('“total” (Result of “Compare what came with the order”) and “answer_by” (Result of “Compare what came with the order”)')
  await looksRight(page, places(form))
  await places(form).getByRole('button', { name: 'Fill in 2 values with the same names' }).click()
  await expect(places(form)).toContainText('3 of 8 values are not filled in yet.')
  // the lines of the order are there, but they do not know what is missing
  await expect(place(form, 'lines')).toContainText('An entry of the value that fills it has no missing and value. Choose another value.')
  await place(form, 'lines').getByRole('combobox', { name: /lines/ }).selectOption('${steps.compare.output.short}')
  // nothing has the name of the others, so the person chooses
  await place(form, 'day').getByRole('combobox', { name: /day/ }).selectOption('${steps.compare.output.today}')
  await place(form, 'wish').getByRole('combobox', { name: /wish/ }).selectOption('${steps.sentence.output.value}')
  await expect(places(form)).toContainText('8 values stand in it, and all are filled in.')
  await isSaved(page)
  expect((await filesOf(page, org, project)).files.get(FLOW)).toMatch(/total: \$\{steps\.compare\.output\.total\}\n\s+answer_by: \$\{steps\.compare\.output\.answer_by\}\n\s+day: \$\{steps\.compare\.output\.today\}\n\s+wish: \$\{steps\.sentence\.output\.value\}/)
})

test('a file from this computer, one that is no template, and one that is too large', async ({ page, org }) => {
  await open(page, org, withFlow(NO_LETTER))
  const form = step(page)
  await form.locator('[data-more-field="template"]').click()
  await field(form, 'template').getByRole('combobox').selectOption({ label: 'New…' })
  await dialog(page).getByRole('radio', { name: 'With a file from this computer' }).check()
  await dialog(page).getByRole('button', { name: 'Add it', exact: true }).click()
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'A template of Word, Excel or PowerPoint is made in its program.' })).toBeVisible()
  await dialog(page).locator('input[type=file]').setInputFiles({ name: 'huge.docx', mimeType: WORD, buffer: Buffer.alloc(1_100_000) })
  await expect(dialog(page)).toContainText('huge.docx')
  await dialog(page).getByRole('button', { name: 'Add it', exact: true }).click()
  await expect(dialog(page)).toBeVisible()
  // the name is taken already, so this one gets another
  await dialog(page).locator('input[type=file]').setInputFiles({ name: 'Claim.DOCX', mimeType: WORD, buffer: wordFile('# Order {{order}}\n\n{{#missing}}{{part}} {{/missing}}') })
  await expect(dialog(page).locator('[data-new-thing-id]')).toHaveValue('claim-2.docx')
  await looksRight(page, dialog(page))
  await dialog(page).getByRole('button', { name: 'Add it', exact: true }).click()
  await expect(places(form)).toContainText('2 of 2 values are not filled in yet.')
  await expect(place(form, 'missing')).toContainText('for each entry: part')

  await places(form).locator('input[type=file]').setInputFiles({ name: 'letter.docx', mimeType: WORD, buffer: Buffer.from('%PDF-1.7 no letter') })
  await expect(places(form).locator('[data-template-problems]')).toContainText('No file can be written with it as it is:')
  await expect(places(form)).toContainText('This is no file of Word, Excel or PowerPoint, or it is locked with a password.')
  await places(form).locator('input[type=file]').setInputFiles({ name: 'letter.docx', mimeType: WORD, buffer: wordFile('Nothing to fill') })
  await expect(places(form)).toContainText('It has no places. Write {{order}} where a value belongs.')
  await places(form).locator('input[type=file]').setInputFiles({ name: 'letter.docx', mimeType: WORD, buffer: wordFile('One {{order') })
  await expect(places(form).locator('[data-template-problems]')).toBeVisible()
})

test('a letter that Word saved as a template, with what colleagues noted and a field of an old mail merge', async ({ page, org }) => {
  const project = await open(page, org, withFlow(NO_LETTER))
  const form = step(page)
  await form.locator('[data-more-field="template"]').click()
  await field(form, 'template').getByRole('combobox').selectOption({ label: 'New…' })
  await dialog(page).getByRole('radio', { name: 'With a file from this computer' }).check()
  await expect(dialog(page).locator('input[type=file]')).toHaveAttribute('accept', /\.docx,\.dotx,/)
  await dialog(page).locator('input[type=file]').setInputFiles({ name: 'Claim letter.dotx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template', buffer: savedAsTemplate(wordFile('Dear {{supplier.name}}, order {{order}}')) })
  await expect(dialog(page).locator('[data-new-thing-id]')).toHaveValue('claim-letter.docx')
  await dialog(page).getByRole('button', { name: 'Add it', exact: true }).click()
  await expect(places(form)).toContainText('2 of 2 values are not filled in yet.')
  await expect(places(form).locator('[data-template-problems]')).toHaveCount(0)
  await isSaved(page)
  // the check says what would go out with each letter
  await page.goto(codePath(org, project, 'templates/claim-letter.docx'))
  const findings = page.locator('[data-code-findings]')
  await expect(findings).toHaveAttribute('data-check-state', 'ready', { timeout: 30_000 })
  if (await findings.locator('[data-findings-list]').count() === 0) await findings.getByRole('button').first().click()
  await expect(findings.locator('[data-findings-list]')).toContainText('“Contact” is a field of a mail merge. Nobody fills it, and the files have what stands there now.')
})

test('a text in Markdown has places too, and a template has a panel of its own with a name that can be changed', async ({ page, org }) => {
  const project = await open(page, org, claims, { workflow: 'claim-delivery', step: 'note' })
  await expect(places(step(page))).toContainText('5 values stand in it, and all are filled in.')
  await expect(places(step(page)).getByRole('button', { name: 'Download' })).toHaveCount(0)

  await page.goto(projectPath(org, project, { workflow: 'claim-delivery', step: 'letter' }))
  await field(step(page), 'template').locator('[data-open-thing]').click()
  const panel = page.locator('[data-thing="templates/claim.docx"]')
  await expect(panel.locator('[data-place="supplier"]')).toContainText('with name, street, city, and contact')
  await expect(panel.getByRole('textbox')).toHaveCount(1)
  await looksRight(page, panel)
  await panel.getByRole('textbox', { name: 'Name in the files' }).fill('letter-to-supplier.docx')
  await panel.getByRole('textbox', { name: 'Name in the files' }).press('Enter')
  await expect(page.locator('[data-thing="templates/letter-to-supplier.docx"]')).toBeVisible()
  await isSaved(page)
  const { files } = await filesOf(page, org, project)
  expect([files.has('templates/claim.docx'), files.has('templates/letter-to-supplier.docx'), files.get(FLOW)!.includes('template: letter-to-supplier.docx')]).toEqual([false, true, true])
})

test('an agent writes files: the switch, a template that it fills, and the text that it writes in it', async ({ page, org }) => {
  const project = await open(page, org, example('refund'), { workflow: 'refund', thing: 'agents/letter-reader' })
  const panel = page.locator('[data-thing="agents/letter-reader"]')
  const row = panel.locator('[data-writes]')
  await expect(row).toContainText('Word, PDF, Excel, PowerPoint, HTML, JSON for programs, and pictures')
  await row.getByRole('switch', { name: 'Write a file' }).focus()
  await page.keyboard.press('Space')
  await expect(row.getByRole('switch')).toHaveAttribute('aria-checked', 'true')
  await row.getByRole('button', { name: 'Which ones: the files that it writes' }).click()
  await field(row, 'templates').locator('[data-add]').click()
  await field(row, 'templates.0.template').getByRole('combobox').selectOption({ label: 'New…' })
  await dialog(page).getByRole('button', { name: 'Add it', exact: true }).click()
  await expect(places(row)).toContainText('and all are filled in.')
  expect(await statesOf(row)).toMatchObject({ text: 'written' })
  await expect(place(row, 'text')).toContainText('the agent writes it')
  await looksRight(page, places(row))
  await isSaved(page)
  const { files } = await filesOf(page, org, project)
  expect([...files.keys()].filter((path) => path.startsWith('templates/'))).toEqual(['templates/reads-the-letter-of-the-customer.docx'])
  expect(files.get('agents/letter-reader.yaml')).toMatch(/write_files:[\s\S]*template: reads-the-letter-of-the-customer\.docx/)
})

test('a viewer sees what fills a template and changes nothing, and without the switch nobody is offered one', async ({ page, org, addMember, signInAs, browser }) => {
  const project = await open(page, org, withFlow(flow.replace('          total: ${steps.compare.output.total}\n', '')))
  await expect(places(step(page))).toContainText('1 of 8 values is not filled in yet.')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project, { workflow: 'claim-delivery', step: 'letter' }))
    await expect(theirs.locator('[data-step-details="letter"]')).toContainText('claim.docx')
    await expect(theirs.locator('[data-fill-same], [data-replace-file], [data-value-choice]')).toHaveCount(0)
  } finally {
    await context.close()
  }

  await setGaps(page.request, org, 'fil', false)
  await page.goto(projectPath(org, await makeProject(page.request, org, 'Refunds', example('refund')), { workflow: 'refund', thing: 'agents/letter-reader' }))
  await expect(page.locator('[data-calculate], [data-thing="agents/letter-reader"]').first()).toBeVisible()
  await expect(page.locator('[data-writes]')).toHaveCount(0)
  await page.getByRole('button', { name: 'All parts' }).click()
  await expect(page.locator('[data-parts-of="agents"]')).toBeVisible()
  await expect(page.locator('[data-parts-of="templates"]')).toHaveCount(0)
})
