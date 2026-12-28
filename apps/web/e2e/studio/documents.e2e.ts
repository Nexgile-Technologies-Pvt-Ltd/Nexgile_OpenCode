/**
 * The documents of a project (#1765) on the local stack: files are given, looked at and added, a question finds the part with its place, an
 * agent is allowed to search, a new version takes the place of the old one, and each press can be taken back.
 */
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { closeStudio, expectNoSidewaysScroll, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/account')
  await closeStudio(page.request, org)
})

const VIEWER = 'viewer@acme.test'
const documentsPath = (org: StudioOrg, project: { id: string }) => `${projectPath(org, project)}/documents`
const RETURNS = '\r\n\r\n# Returns of the shop\r\n\r\n## Time\r\n\r\nA customer can send a lamp back within 30 days.\r\n\r\n## Costs\r\n\r\nThe customer pays the parcel.\r\n'
const file = (name: string, text: string | Buffer, mimeType = 'text/markdown') => ({ name, mimeType, buffer: Buffer.from(text as string) })
const give = (page: Page, ...files: ReturnType<typeof file>[]) => page.locator('[data-document-files]').setInputFiles(files)
const read = (page: Page, count: number) => expect(page.locator('[data-given-document="ready"]')).toHaveCount(count)
const add = async (page: Page) => {
  await page.locator('[data-save-documents]').click()
  await expect(page.locator('[data-documents-added]')).toBeVisible()
  await expect(page.locator('[data-given-document]')).toHaveCount(0)
}
const documents = (page: Page) => page.locator('[data-document]')

test('files become documents, a question finds the place, and an agent may search in them', async ({ page, org, consoleGuard }) => {
  // the empty file is refused
  consoleGuard.allow(/status of 422/)
  const project = await makeProject(page.request, org, 'Shop', example('refund'))
  await page.goto(documentsPath(org, project))
  await expect(page.locator('[data-documents="0"]')).toBeVisible()

  await give(
    page,
    file('returns.md', RETURNS),
    file('page.html', '<html><head><title>Repairs</title></head><body><h1>Repairs</h1><p>A repair takes <b>ten</b> days.</p><script>alert(1)</script></body></html>', 'text/html'),
    file('photo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png'),
    file('empty.txt', '   \n', 'text/plain'),
  )
  await read(page, 2)
  await expect(page.locator('[data-given-document="failed"]')).toHaveCount(2)
  await expect(page.getByText(en('studio.documents.errors.no_text'))).toBeVisible()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.screenshot({ path: test.info().outputPath('documents-given.png'), fullPage: true })
  for (const left of [1, 0]) {
    await page.locator('[data-given-document="failed"] [data-remove-given]').first().click()
    await expect(page.locator('[data-given-document="failed"]')).toHaveCount(left)
  }
  await expect(page.locator('[data-given-document]')).toHaveCount(2)
  await page.locator('[data-given-document]').first().locator('[data-document-title]').fill('Returns')
  await add(page)
  await expect(documents(page)).toHaveCount(2)

  // without a Runtime and without a model
  await page.locator('[data-document-question]').fill('How long can I send back a lamp?')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-found]')).toHaveAttribute('data-found', /[1-9]/)
  await expect(page.locator('[data-found-part]').first()).toContainText('Returns of the shop > Time')
  await expect(page.locator('[data-found-part]').first().locator('mark').first()).toBeVisible()
  await page.locator('[data-document-question]').fill('helicopter')
  await page.locator('[data-ask]').click()
  await expect(page.locator('[data-found="0"]')).toBeVisible()

  const searcher = page.locator('[data-searcher]').first()
  await searcher.getByRole('switch').click()
  await expect(searcher).toHaveAttribute('data-searches', 'yes')
  await expect(page.locator('[data-search-draft]')).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('documents.png'), fullPage: true })
  await expect.poll(async () => [...(await filesOf(page, org, project)).files.keys()].filter((name) => /documents|connections|policies/.test(name))).toEqual(expect.arrayContaining(['documents/returns.md', 'ontology/reads/search-documents.yaml']))
  await page.locator('[data-search-draft] a').click()
  await expect(page.locator('[data-entry-page], [data-map-entry]').or(page.getByRole('heading', { name: en('studio.documents.made.read') })).first()).toBeVisible()
})

test('a new version of a file takes the place of the old one, and one press takes it back', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Shop', [])
  await page.goto(documentsPath(org, project))
  await give(page, file('returns.md', RETURNS))
  await read(page, 1)
  await add(page)
  await give(page, file('returns.md', RETURNS.replace('30 days', '14 days')))
  await read(page, 1)
  await expect(page.locator('[data-replaces]')).toBeChecked()
  await add(page)
  await expect(documents(page)).toHaveCount(1)
  const textOf = async () => [...(await filesOf(page, org, project)).files].find(([name]) => name.startsWith('documents/'))?.[1]
  await expect.poll(textOf).toContain('14 days')
  await page.locator('[data-undo]').first().click()
  await expect.poll(textOf).toContain('30 days')

  // its own page: the title is taken over with Enter, and it can be taken out
  await documents(page).first().getByRole('link').click()
  await expect(page.locator('[data-document-body]')).toContainText('A customer can send a lamp back')
  await page.locator('#document-title').fill('Sending things back')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Sending things back', level: 2 })).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.screenshot({ path: test.info().outputPath('document.png'), fullPage: true })
  await page.locator('[data-remove-document]').click()
  await expect(page.locator('[data-documents="0"]')).toBeVisible()
})

test('a workbook and slides become documents too, behind the switch (FIL-3)', async ({ page, org }) => {
  const fixture = (name: string) => readFileSync(join(import.meta.dirname, '../../../../packages/file-readers/src/__tests__/fixtures', name))
  const files = [file('fees.xlsx', fixture('excel-hidden.xlsx'), ''), file('slides.pptx', fixture('slides-notes.pptx'), '')]
  const project = await makeProject(page.request, org, 'Office', example('refund'))
  await page.goto(documentsPath(org, project))
  await give(page, ...files)
  await expect(page.getByText(en('studio.documents.errors.type'))).toHaveCount(2)
  await setGaps(page.request, org, 'fil', true)
  try {
    await page.reload()
    await expect(page.getByText(en('studio.documents.add.hintOffice'))).toBeVisible()
    await give(page, ...files, file('locked.xlsx', fixture('locked/pricing.xlsx'), ''), file('film.mp4', 'x', 'video/mp4'))
    await read(page, 2)
    const given = page.locator('[data-given-document]')
    await expect(given.filter({ hasText: 'fees.xlsx' })).toContainText(/hidden sheets \(\d+\)/)
    await expect(given.filter({ hasText: 'locked.xlsx' })).toContainText(en('studio.documents.errors.needs_password'))
    await expect(given.filter({ hasText: 'film.mp4' })).toContainText(en('studio.documents.errors.typeOffice'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-save-documents]').click()
    await expect(page.locator('[data-documents-added]')).toBeVisible()
    await expect(documents(page)).toHaveCount(2)
  } finally {
    await setGaps(page.request, org, 'fil', false)
  }
})

test('fits on a phone, and a person who may only look sees no way to change it', async ({ page, org, addMember }) => {
  const project = await makeProject(page.request, org, 'Shop', [...example('refund'), { path: 'documents/long.md', content: `---\nid: long\ntitle: ${'Averylongwordthatneverends'.repeat(6)}\nsource: ${'x'.repeat(120)}.pdf\n---\n# One\n\nA lamp.\n` }])
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto(documentsPath(org, project))
  await expect(documents(page)).toHaveCount(1)
  await give(page, file(`${'y'.repeat(150)}.md`, RETURNS))
  await read(page, 1)
  await expectNoSidewaysScroll(page, 'the documents')
  await page.screenshot({ path: test.info().outputPath('documents-phone.png'), fullPage: true })
  await addMember(org, VIEWER, 'viewer')
  await signInAs(page, VIEWER, documentsPath(org, project), { fresh: true })
  await expect(documents(page)).toHaveCount(1)
  await expect(page.locator('[data-add-documents], [data-searcher] [role="switch"]')).toHaveCount(0)
  await documents(page).first().getByRole('link').click()
  await expect(page.locator('[data-document-body]')).toBeVisible()
  await expect(page.locator('[data-remove-document], #document-title')).toHaveCount(0)
})

test('whether questions are compared by what they mean is one choice, behind its switch', async ({ page, org, addMember }) => {
  const project = await makeProject(page.request, org, 'Shop', example('refund'))
  const compared = async () => [...(await filesOf(page, org, project)).files].filter(([name, text]) => /^ontology\/reads\//.test(name) && text.includes('search:')).map(([, text]) => /\bby: (\w+)/.exec(text)?.[1] ?? 'words')
  await page.goto(documentsPath(org, project))
  await give(page, file('returns.md', RETURNS))
  await read(page, 1)
  await add(page)
  await page.locator('[data-searcher]').first().getByRole('switch').click()
  await expect(page.locator('[data-search-draft]')).toBeVisible()
  // the switch is off: nothing of it is there
  await expect(page.locator('[data-compared-by]')).toHaveCount(0)
  await expect.poll(compared).toEqual(['words'])

  await setGaps(page.request, org, 'kbs', true)
  try {
    await page.reload()
    const choice = page.locator('[data-compared-by]')
    await expect(choice).toHaveAttribute('data-compared-by', 'words')
    await expect(page.locator('[data-needs-knowledge]')).toHaveCount(0)
    await choice.locator('[data-compare-by="both"]').check()
    await expect(choice).toHaveAttribute('data-compared-by', 'both')
    await expect(page.locator('[data-needs-knowledge]')).toBeVisible()
    await expect.poll(compared).toEqual(['both'])
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.screenshot({ path: test.info().outputPath('compared.png'), fullPage: true })
    // with the keyboard, and back again
    await choice.locator('[data-compare-by="both"]').focus()
    await page.keyboard.press('ArrowDown')
    await expect(choice).toHaveAttribute('data-compared-by', 'words')
    await expect.poll(compared).toEqual(['words'])
    await page.locator('[data-undo]').first().click()
    await expect(choice).toHaveAttribute('data-compared-by', 'both')

    await page.setViewportSize({ width: 320, height: 640 })
    await expectNoSidewaysScroll(page, 'the choice')
    // whoever may only look sees what was chosen
    await addMember(org, VIEWER, 'viewer')
    await signInAs(page, VIEWER, documentsPath(org, project), { fresh: true })
    await expect(choice).toHaveAttribute('data-compared-by', 'both')
    await expect(choice.locator('input:enabled')).toHaveCount(0)
  } finally {
    await signInAs(page, org.owner.email, '/account')
    await setGaps(page.request, org, 'kbs', false)
  }
})
