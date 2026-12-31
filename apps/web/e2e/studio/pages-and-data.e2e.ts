/**
 * Pages of HTML, JSON for programs and files of XML that a step or an agent writes (BLD-5, docs/agents/written-files.md), on the local stack:
 *
 * - A step gets a first page with a place for each of its values. It is a text, so a person changes it under "Code", and the form says what is new in it.
 * - Blocks in the form: another heading, and what their places need. The shape and the amounts of a file of JSON.
 * - An agent writes a file of JSON, and the row among its tools says which one.
 * - 390 and 320 px, both themes, the keyboard alone, the organisation without the switch.
 */
import type { Locator, Page } from '@playwright/test'
import { readTemplate } from '@nexgile/agent-spec/file-templates'
import { bytesOfWords } from '@nexgile/agent-spec/files'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { filesOf } from './support/code.ts'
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

const FLOW = 'workflows/publish-product.yaml'
const products = example('product-pages')
const flow = products.find(({ path }) => path === FLOW)!.content
const withFlow = (content: string): TextFile[] => products.map((file) => (file.path === FLOW ? { ...file, content } : file))
/** The page has no template and no values yet. */
const NO_PAGE = flow.replace(/ {8}template: product\.html\n/, '').replace(/ {8}with:\n(?: {10}.*\n)+/, '')

const step = (page: Page) => page.locator('[data-step-form]')
const field = (at: Locator, name: string) => at.locator(`[data-field="${name}"]`)
const places = (at: Locator) => at.locator('[data-template-places]')
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Add: Template' })
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')

async function open(page: Page, org: StudioOrg, files: TextFile[], at: Record<string, string>) {
  const project = await makeProject(page.request, org, 'Products', files)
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

test('a step gets a first page with a place for each value, and a person changes it as a text', async ({ page, org }) => {
  const project = await open(page, org, withFlow(NO_PAGE), { workflow: 'publish-product', step: 'page' })
  const form = step(page)
  await form.locator('[data-more-field="template"]').click()
  await field(form, 'template').getByRole('combobox').selectOption({ label: 'New…' })
  await dialog(page).getByRole('combobox', { name: 'Kind of the file' }).selectOption({ label: 'A file in XML' })
  await expect(dialog(page).locator('[data-new-thing-id]')).toHaveValue('make-the-page.xml')
  await dialog(page).getByRole('combobox', { name: 'Kind of the file' }).selectOption({ label: 'A page in HTML' })
  await expect(dialog(page).locator('[data-new-thing-id]')).toHaveValue('make-the-page.html')
  await expectNoSeriousViolations(page)
  await dialog(page).getByRole('button', { name: 'Add it', exact: true }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(places(form)).toContainText('and all are filled in.')
  await expect(places(form)).toContainText('To change it, open it under "Code", or download it and put the changed file in its place.')
  await looksRight(page, places(form))
  await isSaved(page)
  const { files } = await filesOf(page, org, project)
  const words = files.get('templates/make-the-page.html')!
  expect(readTemplate('html', bytesOfWords(words)).problems).toEqual([])
  expect(words).toContain('<html lang="en">')
  expect(files.get(FLOW)).toContain('template: make-the-page.html')

  // somebody writes one more place into it, and the step says that nobody fills it
  const other = Buffer.from(words.replace('</main>', '  <p>{{warranty}}</p>\n</main>'))
  await places(form).locator('input[type=file]').setInputFiles({ name: 'page.html', mimeType: 'text/html', buffer: other })
  await expect(places(form).locator('[data-place="warranty"]')).toHaveAttribute('data-place-state', 'missing')
})

test('blocks in the form: another heading, a place that nobody fills, and the table and the picture that take a value', async ({ page, org }) => {
  const project = await open(page, org, products, { workflow: 'turnover', step: 'report' })
  const form = step(page)
  const blocks = field(form, 'blocks')
  await expect(places(form)).toContainText('6 values stand in it, and all are filled in.')
  for (const name of ['A heading', 'A text', 'Numbers in large letters', 'A table', 'A picture']) await expect(blocks.getByRole('button', { name: new RegExp(`^Add to “.*”: ${name}$`) })).toBeVisible()
  await blocks.getByRole('button', { name: /^Add to “.*”: A heading$/ }).focus()
  await page.keyboard.press('Enter')
  const heading = field(form, 'blocks.6.heading').getByRole('textbox')
  await heading.fill('Closed by {{closed_by}}')
  await heading.press('Tab')
  await expect(places(form)).toContainText('1 of 7 values is not filled in yet.')
  await expect(places(form).locator('[data-place="closed_by"]')).toHaveAttribute('data-place-state', 'missing')
  await looksRight(page, blocks)
  // a narrow window shows the form in a page of its own, so the entry is folded in again
  await blocks.locator('[data-entry="blocks.6"]').getByRole('button', { name: /^Entry 7/ }).click()
  await heading.fill('Closed on {{month}}')
  await heading.press('Tab')
  await expect(places(form)).toContainText('6 values stand in it, and all are filled in.')
  await isSaved(page)
  expect((await filesOf(page, org, project)).files.get('workflows/turnover.yaml')).toMatch(/- heading: ["']?Closed on \{\{month\}\}["']?\n/)
})

test('a file for programs: the shape that they expect, numbers as numbers, and one line', async ({ page, org }) => {
  const project = await open(page, org, products, { workflow: 'publish-product', step: 'data' })
  const form = step(page)
  await expect(field(form, 'shape')).toContainText('The shape that the next program expects')
  await expect(places(form)).toHaveCount(0)
  for (const [name, value] of [['amounts', 'number'], ['layout', 'compact']] as const) {
    await form.locator(`[data-more-field="${name}"]`).click()
    await field(form, name).getByRole('combobox').selectOption(value)
  }
  await looksRight(page, field(form, 'shape'))
  await isSaved(page)
  expect((await filesOf(page, org, project)).files.get(FLOW)).toMatch(/id: data\n[\s\S]*amounts: number\n[\s\S]*layout: compact\n[\s\S]*id: lines\n/)
})

test('an agent writes a file for programs: the row says which one, and its shape stands below', async ({ page, org }) => {
  const project = await open(page, org, products, { workflow: 'turnover', thing: 'agents/bookkeeper' })
  const row = page.locator('[data-writes]')
  await expect(row).toContainText('the JSON file turnover')
  await row.getByRole('button', { name: 'Which ones: the files that it writes' }).click()
  const files = field(row, 'data')
  await expect(files).toContainText('turnover')
  await files.locator('[data-entry="data.0"]').getByRole('button', { name: 'turnover', exact: true }).click()
  await expect(field(files, 'data.0.shape')).toBeVisible()
  await looksRight(page, files)
  await files.locator('> [data-list] > div > [data-add], [data-add]').last().click()
  await expect(field(files, 'data.1.id')).toBeVisible()
  await page.locator('[data-undo]').click()
  await expect(field(files, 'data.1.id')).toHaveCount(0)
  await isSaved(page)
  expect((await filesOf(page, org, project)).files.get('agents/bookkeeper.yaml')).toBe(products.find(({ path }) => path === 'agents/bookkeeper.yaml')!.content)
})

test('a viewer reads the panel of a page and changes nothing, and without the switch nobody is offered one', async ({ page, org, addMember, signInAs, browser }) => {
  const project = await open(page, org, products, { workflow: 'publish-product', step: 'page' })
  await field(step(page), 'template').locator('[data-open-thing]').click()
  const panel = page.locator('[data-thing="templates/product.html"]')
  await expect(panel.locator('[data-place="sizes"]')).toContainText('for each entry: size and pieces')
  await expect(panel.locator('[data-place="new"]')).toContainText('only when it is there')
  await looksRight(page, panel)
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project, { workflow: 'publish-product', step: 'page' }))
    await expect(theirs.locator('[data-step-details="page"]')).toContainText('product.html')
    await expect(theirs.locator('[data-fill-same], [data-replace-file], [data-value-choice], [data-more-field]')).toHaveCount(0)
  } finally {
    await context.close()
  }

  await setGaps(page.request, org, 'fil', false)
  await page.goto(projectPath(org, await makeProject(page.request, org, 'Refunds', example('refund')), { workflow: 'refund' }))
  await page.getByRole('button', { name: 'All parts' }).click()
  await expect(page.locator('[data-parts-of="agents"]')).toBeVisible()
  await expect(page.locator('[data-parts-of="templates"]')).toHaveCount(0)
})
