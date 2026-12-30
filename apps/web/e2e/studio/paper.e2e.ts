/** Studio on paper (Ctrl+P, "Save as PDF"; `apps/web/src/print.css`): whoever shows a project to an auditor gets all of a page, not its first screen. */
import { lostOnPaper } from '@nexgile/ui/on-paper'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { pdfFile } from '../../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { colleagueSaves } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { leaveStudio, openStudio } from './support/studio.ts'
import { approvers, ROWS, tablesPath } from './support/tables.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

test('each page of a project is whole on paper', async ({ page, org, browserName }) => {
  test.slow()
  const files = example('refund')
  const flow = files.find(({ path }) => path === 'workflows/refund.yaml')!
  const agreed = Array.from({ length: 200 }, (_, n) => `# Line ${n + 1} of what was agreed\n`).join('')
  // the browser would make all letters of the sheet smaller for one long line
  const long = `# ${'And this goes on and on. '.repeat(20)}until here\n`
  const note = `The board decides since ${'the new rules for large invoices were agreed in May, and '.repeat(4)}nobody else may.`
  const project = await makeProject(page.request, org, 'Refunds', [...files, approvers([...ROWS.slice(0, 2), ROWS[2]!.replace(/ \}$/, `, note: "${note}" }`)])])
  await colleagueSaves(page, org, project, 1, [{ path: flow.path, content: `${flow.content.replace('title: Read the letter', 'title: Read the whole letter').trimEnd()}\n${agreed}${long}` }])
  const at = (rest: string) => `${projectPath(org, project)}${rest}`
  const pages: readonly (readonly [path: string, sign: string])[] = [
    [`/o/${org.slug}/studio`, 'h1'],
    [at('?workflow=refund&step=book'), '[data-step="book"]'],
    [at('/code?file=workflows/refund.yaml'), '.cm-line'],
    [at('/map'), '[data-map-row]'],
    [tablesPath(org, project, { rule: 'who-approves' }), '[data-cell]'],
    [at('/versions?from=1&to=2'), 'h2'],
    [at('/versions?from=1&to=2&show=files'), '[data-changed-files]'],
    [at('/tests'), 'h2'],
    [at('/releases'), 'h2'],
  ]
  for (const [path, sign] of pages) {
    await test.step(path.replace(at(''), ''), async () => {
      await page.goto(path)
      await expect(page.locator('[data-studio-area]').locator(sign).first()).toBeVisible()
      expect(await lostOnPaper(page)).toEqual([])
    })
  }

  test.skip(browserName !== 'chromium', 'Playwright makes a PDF in Chromium only')
  // letters that stand a little apart are two words for the reader of the PDF
  const printed = async () => {
    const { pages: sheets } = await pdfFile(new Uint8Array(await page.pdf({ format: 'A4' })))
    return sheets.map((sheet) => sheet.text).join('').replace(/\s/g, '')
  }
  await page.goto(at('/code?file=workflows/refund.yaml'))
  await expect(page.locator('.cm-line').first()).toBeVisible()
  const code = await printed()
  expect([1, 60, 130, 200].filter((n) => !code.includes(`Line${n}ofwhatwasagreed`))).toEqual([])
  expect(code).toContain('andon.untilhere')

  // the first cell is ready to be written in, the last one is a note that is longer than its column on the screen
  await page.goto(tablesPath(org, project, { rule: 'who-approves' }))
  await expect(page.locator('[data-cell]').first()).toBeVisible()
  const table = await printed()
  expect(['1smallany<1000.00anyteam', note.replace(/\s/g, '')].filter((words) => !table.includes(words))).toEqual([])

  await page.emulateMedia({ media: 'print' })
  const last = (await page.locator('[data-table-row]').last().boundingBox())!
  expect((await page.locator('[data-cell-bar]').boundingBox())!.y).toBeGreaterThanOrEqual(last.y + last.height)
  await page.emulateMedia({ media: null })

  // a window with room for the picture gets the list on paper, with the open step behind it, and stays as it was
  await page.goto(at('?workflow=refund&step=book'))
  const title = page.locator('[data-step-form] [data-field="title"]').getByRole('textbox')
  await title.press('End')
  await title.pressSequentially(' at once')
  const steps = await printed()
  expect(['Askfinancewhattodo', 'Norefund', 'Booktherefundatonce'].filter((name) => !steps.includes(name))).toEqual([])
  await expect(page.locator('[data-canvas-form="picture"]')).toBeVisible()
  await expect(title).toBeFocused()
  await expect(title).toHaveValue('Book the refund at once')
})
