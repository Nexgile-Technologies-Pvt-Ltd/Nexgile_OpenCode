/**
 * EDT-4's tables in spec documents, on the local stack (a fresh organisation per test, SPC-16's `specsTeam`). "Valid
 * GFM" is what marked, a GFM reader the combined download's test uses too, reads as the same table.
 *
 * - AC1: the Measures of success starter table opens as a table. Tab in its last cell adds a row; Tab, Shift+Tab and
 *   Enter move between cells (Enter in the last row adds one); the table menu (Alt+F10, the arrow keys, Escape)
 *   deletes a row and aligns a column; the stored Markdown is valid GFM with the new row, and every line outside the
 *   table is as it was. axe finds nothing serious with the menu open.
 * - AC2: an irregular table is written back byte for byte while someone edits elsewhere, and normalised once a cell
 *   of it changes; a table whose rows do not parse stays a raw block, as written.
 * - AC3: a comment on a cell's text is drawn on that text for the other person and stays on it when a row is added
 *   above; in Suggesting, a replacement in a cell shows struck and underlined like any other, the Markdown keeps the
 *   text before it, Enter in a cell is refused, and the table menu and Insert table are not shown.
 * - AC4: two people type in different cells at once and both keep their text, in both editors and the stored
 *   Markdown; a row one adds while the other types keeps both.
 * - Corner cases: Insert table in an empty document and after a heading; other scripts, emoji and a typed pipe (`\|`
 *   in the Markdown); a paste of several lines into a cell is one line; a pasted HTML table (a spreadsheet's, with
 *   paragraphs in its cells) becomes a table with a header row; Backspace at a cell's start and Shift+Enter change
 *   nothing; undo takes back an added row; ArrowDown in the last row leaves a table that ends the document; a dragged
 *   column width is not in the Markdown; reload; 320 px (the table scrolls in its own box, the page does not, and the
 *   caret takes the box along); a Viewer sees the table with no menu, cannot type in it, and at 320 px reaches its box
 *   as a region in the tab order and scrolls it with the arrow keys. A long word wraps inside its cell; a paste over
 *   256 KB into a cell is refused; a double click on Insert table inserts one table. A dragged column width shows for
 *   the other person and a reload keeps it (the shared document holds it), and the Markdown has none.
 *
 * Firefox and WebKit are not run in the development container.
 */
import type { Page } from '@playwright/test'
import { marked, type Tokens } from 'marked'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { holds } from '../support/waits.ts'
import { en } from '../support/session-checks.ts'
import { documentAction, expectNoDocumentAction, runDocumentAction } from './support/document-actions.ts'
import { addProjectMember, clientOf, createProject, expect, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, editorContent, editorMarkdown, editorSpec, openDocument, pasteHtml, seedDocument, selectText, storedMarkdown, untilStored, type EditorSpec } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'

const table = (page: Page, index = 0) => editorContent(page).locator('table[data-type="spec-table"]').nth(index)
const menu = (page: Page) => page.locator('[data-table-menu]')
const menuButton = (page: Page) => page.locator('[data-table-menu-button]')
const action = (page: Page, id: string) => page.locator(`[data-table-action="${id}"]`)
/** Opens the table menu with the mouse and runs one of its items. */
async function fromMenu(page: Page, id: string): Promise<void> {
  await menuButton(page).click()
  await action(page, id).click()
  await expect(page.locator('[data-table-menu-list]')).toHaveCount(0)
}
const ACTION = 'tables.insert'

/** The first table of the Markdown as GFM reads it (marked). */
function gfmTable(markdown: string): { header: string[]; rows: string[][]; align: (string | null)[] } | null {
  const token = marked.lexer(markdown).find(t => t.type === 'table') as Tokens.Table | undefined
  if (!token) return null
  return { header: token.header.map(c => c.text), rows: token.rows.map(row => row.map(c => c.text)), align: token.align }
}

/** The text of the cell the caret is in (null outside a cell), and its row and column. */
async function caretCell(page: Page): Promise<{ text: string; row: number; col: number } | null> {
  return await page.evaluate(() => {
    type Pos = { depth: number; node(d: number): { type: { name: string }; textContent: string }; index(d: number): number }
    const element = document.querySelector('[data-spec-editor-content]') as (HTMLElement & { editor?: { state: { selection: { $head: Pos } } } }) | null
    const $head = element?.editor?.state.selection.$head
    if (!$head) return null
    for (let d = $head.depth; d > 0; d--) {
      const node = $head.node(d)
      if (node.type.name === 'specTableHeader' || node.type.name === 'specTableCell') return { text: node.textContent, row: $head.index(d - 2), col: $head.index(d - 1) }
    }
    return null
  })
}

async function openProjectDoc(page: Page, team: SpecsTeam, key: string, name: string): Promise<void> {
  await page.goto(`${specsPaths.project(team.orgSlug, key)}/product/${name}`)
  await expect(page.locator(`[data-project-doc="${name}"]`)).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

async function designSpec(team: SpecsTeam, roles: Parameters<typeof editorSpec>[1], markdown: string, key = 'TB'): Promise<{ target: EditorSpec; documentId: string }> {
  const target = await editorSpec(team, roles, key)
  const documentId = target.documents.design!
  await seedDocument(team, documentId, markdown)
  return { target, documentId }
}

const OWNERS = ['# Design Document', '', '## Owners', '', '| Part | Owner | Notes |', '| --- | --- | --- |', '| Timer service | web | none yet |', '| Session store | api | none yet |', '', 'End.', ''].join('\n')

test('AC1: the Measures of success table opens as a table; Tab, Shift+Tab, Enter and the menu edit it, and the saved Markdown is valid GFM', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Tables', key: 'TB' })
  await clientOf(team).call('specs.projectDocs.starterSet', { params: { orgId: team.orgId, projectId: project.id } })
  const measures = (await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items.find(d => d.name === 'measures')!
  const before = await storedMarkdown(team, measures.id)
  await openProjectDoc(page, team, 'TB', 'measures')

  const measuresTable = table(page)
  await expect(measuresTable.locator('th')).toHaveText(['Measure', 'Today', 'Target', 'How it is measured'])
  await expect(measuresTable.locator('td')).toHaveText(['Name a measure.', 'Its value now.', 'The value to reach.', 'Where the number comes from.'])
  await expect(measuresTable.locator('td em').first()).toHaveText('Name a measure.')
  // the menu only while the caret is in the table
  await expect(menu(page)).toHaveCount(0)
  await caretAtEndOf(page, 'Where the number comes from.')
  await expect(menuButton(page)).toBeVisible()
  await expect(menuButton(page)).toHaveAccessibleName(en('specs.editor.table.menuButton'))
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false')

  // Tab in the last cell adds a row and goes to its first cell
  await page.keyboard.press('Tab')
  await expect(measuresTable.locator('tr')).toHaveCount(3)
  expect(await caretCell(page)).toEqual({ text: '', row: 2, col: 0 })
  await page.keyboard.type('Weekly active teams')
  await page.keyboard.press('Tab')
  await page.keyboard.type('12')
  await page.keyboard.press('Tab')
  await page.keyboard.type('40')
  // Shift+Tab goes back (and selects the cell's text), Tab forward again
  await page.keyboard.press('Shift+Tab')
  expect(await caretCell(page)).toEqual({ text: '12', row: 2, col: 1 })
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  expect(await caretCell(page)).toEqual({ text: '', row: 2, col: 3 })
  await page.keyboard.type('Product analytics')
  // Enter in the last row adds a row below, in the same column; the menu's Delete row takes it away
  await page.keyboard.press('Enter')
  await expect(measuresTable.locator('tr')).toHaveCount(4)
  expect(await caretCell(page)).toEqual({ text: '', row: 3, col: 3 })
  await fromMenu(page, 'deleteRow')
  await expect(measuresTable.locator('tr')).toHaveCount(3)
  // Enter in a row above the last goes down a row, splitting nothing
  await caretAtEndOf(page, 'Its value now.')
  await page.keyboard.press('Enter')
  expect(await caretCell(page)).toEqual({ text: '12', row: 2, col: 1 })
  await expect(measuresTable.locator('tr')).toHaveCount(3)

  // keyboard only: Alt+F10 opens the menu on its first item, the arrow keys move in it, Enter runs one, Escape closes it
  await caretAtEndOf(page, 'Product analytics')
  await page.keyboard.press('Alt+F10')
  await expect(page.locator('[data-table-menu-list]')).toHaveAccessibleName(en('specs.editor.table.menu'))
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(action(page, 'addRowBefore')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(action(page, 'addRowAfter')).toBeFocused()
  await page.keyboard.press('End')
  await expect(action(page, 'deleteTable')).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(action(page, 'alignRight')).toBeFocused()
  await expect(action(page, 'alignRight')).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-table-menu-list]')).toHaveCount(0)
  await expect(editorContent(page)).toBeFocused()
  await expect(measuresTable.locator('th').nth(3)).toHaveAttribute('data-align', 'right')
  await expect(measuresTable.locator('td').nth(7)).toHaveAttribute('data-align', 'right')
  expect(await caretCell(page)).toMatchObject({ row: 2, col: 3 })
  await page.keyboard.press('Alt+F10')
  await expect(action(page, 'alignRight')).toHaveAttribute('aria-checked', 'true')
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-table-menu-list]')).toHaveCount(0)
  await expect(editorContent(page)).toBeFocused()
  expect(await caretCell(page)).toMatchObject({ row: 2, col: 3 })
  await expectNoSeriousViolations(page)
  // Shift+Tab selects the words of the cell, which opens the menu of a selection there: every item of the table menu is still in reach
  await page.keyboard.press('Shift+Tab')
  await expect(page.locator('[data-selection-menu]')).toBeVisible()
  await menuButton(page).click()
  for (const id of ['addRowBefore', 'deleteRow', 'addColumnAfter', 'alignLeft', 'alignRight', 'deleteTable']) await action(page, id).click({ trial: true })
  await menuButton(page).click()
  await expect(page.locator('[data-table-menu-list]')).toHaveCount(0)

  const saved = await untilStored(team, measures.id, md => md.includes('| Weekly active teams | 12 | 40 | Product analytics |'), 'the new row')
  expect(gfmTable(saved)).toEqual({
    header: ['Measure', 'Today', 'Target', 'How it is measured'],
    rows: [
      ['_Name a measure._', '_Its value now._', '_The value to reach._', '_Where the number comes from._'],
      ['Weekly active teams', '12', '40', 'Product analytics'],
    ],
    align: [null, null, null, 'right'],
  })
  // only the table changed: every line before it is as it was
  const head = before.slice(0, before.indexOf('| Measure |'))
  expect(saved.startsWith(head)).toBe(true)
  expect(saved).toBe(await editorMarkdown(page, 'product'))
})

test('AC2: an irregular table is written back byte for byte until a cell of it changes; a table that does not parse stays raw', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const irregular = 'Field | Type\n:-- | --:\nid | uuid\nname\n'
  const broken = '| a | b |\n|---|\n| 1 | 2 |\n'
  const markdown = `# Design Document\n\n## Data model\n\n${irregular}\n## Not a table\n\n${broken}\nEnd.\n`
  const team = await specsTeam(browser, [])
  const { target, documentId } = await designSpec(team, {}, markdown)
  await openDocument(page, team, target, 'design')

  await expect(table(page).locator('th')).toHaveText(['Field', 'Type'])
  await expect(table(page).locator('td')).toHaveText(['id', 'uuid', 'name', ''])
  await expect(editorContent(page).locator('table[data-type="spec-table"]')).toHaveCount(1)
  await expect(editorContent(page).locator('[data-type="raw-block"]')).toContainText('|---|')

  // an edit elsewhere: the irregular table and the raw block are kept as written
  await caretAtEndOf(page, 'End.')
  await page.keyboard.type(' More.')
  const kept = await untilStored(team, documentId, md => md.includes('End. More.'), 'the edit after the tables')
  expect(kept).toBe(markdown.replace('End.', 'End. More.'))

  // an edit in the table: it is written as normalised GFM, the raw block still as written
  await caretAtEndOf(page, 'uuid')
  await page.keyboard.type('4')
  const normalised = await untilStored(team, documentId, md => md.includes('uuid4'), 'the edited cell')
  expect(normalised).toBe(markdown.replace('End.', 'End. More.').replace(irregular, '| Field | Type |\n| :--- | ---: |\n| id | uuid4 |\n| name |  |\n'))
  expect(gfmTable(normalised)).toEqual({ header: ['Field', 'Type'], rows: [['id', 'uuid4'], ['name', '']], align: ['left', 'right'] })
})

test('AC3: a comment on a cell stays on its text; a suggestion in a cell shows like any other, and Suggesting has no table menu', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await designSpec(team, { [EDITOR]: 'editor' }, OWNERS)
  const editor = team.people[EDITOR]!.page
  await openDocument(page, team, target, 'design')
  await openDocument(editor, team, target, 'design')

  // the Editor comments on a cell's words with Ctrl+Alt+M
  await selectText(editor, 'Session store')
  await editor.keyboard.press('Control+Alt+KeyM')
  const form = editor.locator('[data-new-comment]')
  await expect(form.locator('[data-new-comment-quote]')).toHaveText('Session store')
  await form.locator('[data-comment-input]').fill('Which database?')
  await form.locator('[data-comment-send]').click()
  // the owner sees it on the cell's text
  const highlight = (p: Page) => table(p).locator('td .spec-comment-range')
  await expect.poll(() => highlight(page).allTextContents().then(t => t.join('')), { timeout: 10_000 }).toBe('Session store')
  // a row added above it and another cell edited: still on the same words, for both
  await caretAtEndOf(page, 'Timer service')
  await fromMenu(page, 'addRowAfter')
  // the new row took the caret
  await page.keyboard.type('Clock')
  await caretAtEndOf(page, 'api')
  await page.keyboard.type(' v2')
  for (const p of [page, editor]) await expect.poll(() => highlight(p).allTextContents().then(t => t.join('')), { timeout: 10_000 }).toBe('Session store')
  await expect(table(editor).locator('tr')).toHaveCount(4)

  // Suggesting: no table menu, no Insert table; a replacement in a cell is struck and underlined for the owner
  await editor.keyboard.press('Control+Alt+KeyS')
  await expect(editor.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await caretAtEndOf(editor, 'none yet')
  await expect(menu(editor)).toHaveCount(0)
  await expectNoDocumentAction(editor, ACTION)
  await selectText(editor, 'web')
  await editor.keyboard.type('web and mobile')
  const part = (p: Page, kind: 'insert' | 'delete') => table(p).locator(`td .spec-suggest-part[data-suggest-part="${kind}"]`)
  await expect.poll(() => part(page, 'insert').allTextContents().then(t => t.join('')), { timeout: 10_000 }).toBe('web and mobile')
  await expect.poll(() => part(page, 'delete').allTextContents().then(t => t.join('')), { timeout: 10_000 }).toBe('web')
  // Enter in a cell is not a suggestion: refused, and the table keeps its rows
  await editor.keyboard.press('Enter')
  await expect(editor.locator('[data-edit-refused="specs.suggestions.refused.structure"]')).toBeVisible()
  await expect(table(editor).locator('tr')).toHaveCount(4)
  // the Markdown keeps the text before the suggestion; the comment's text too
  const stored = await untilStored(team, documentId, md => md.includes('| Session store | api v2 | none yet |'), 'the owner\'s edits')
  expect(stored).toContain('| Timer service | web | none yet |')
  expect(stored).not.toContain('mobile')
  expect(gfmTable(stored)!.rows).toEqual([
    ['Timer service', 'web', 'none yet'],
    ['Clock', '', ''],
    ['Session store', 'api v2', 'none yet'],
  ])
  await expect.poll(async () => (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status: 'pending' } })).items.map(s => ({ kind: s.kind, before: s.beforeText, after: s.afterText })), { timeout: 15_000 }).toEqual([{ kind: 'replace', before: 'web', after: 'web and mobile' }])
})

test('AC4: two people typing in different cells at once both keep their text; a row added while the other types keeps both', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await designSpec(team, { [EDITOR]: 'editor' }, OWNERS)
  const other = team.people[EDITOR]!.page
  await openDocument(page, team, target, 'design')
  await openDocument(other, team, target, 'design')
  for (const p of [page, other]) await expect(p.locator('[data-presence]')).toHaveAttribute('data-presence', '2')

  await caretAtEndOf(page, 'Timer service')
  await caretAtEndOf(other, 'Session store')
  await Promise.all([page.keyboard.type(' (owner typed this)', { delay: 15 }), other.keyboard.type(' (editor typed this)', { delay: 15 })])
  const both = '| Timer service (owner typed this) | web | none yet |\n| Session store (editor typed this) | api | none yet |'
  for (const p of [page, other]) await expect.poll(() => editorMarkdown(p, 'design'), { timeout: 10_000 }).toContain(both)
  await untilStored(team, documentId, md => md.includes(both), 'both edits')

  // one adds a row below the last while the other types in the first column
  await caretAtEndOf(page, 'api')
  await caretAtEndOf(other, 'web')
  await menuButton(page).click()
  await Promise.all([action(page, 'addRowAfter').click(), other.keyboard.type(' + mobile', { delay: 15 })])
  const expected = `${both.replace('| web |', '| web + mobile |')}\n|  |  |  |`
  for (const p of [page, other]) await expect.poll(() => editorMarkdown(p, 'design'), { timeout: 10_000 }).toContain(expected)
  const stored = await untilStored(team, documentId, md => md.includes(expected), 'the row and the typing')
  expect(gfmTable(stored)!.rows).toHaveLength(3)
  expect(await editorMarkdown(page, 'design')).toBe(await editorMarkdown(other, 'design'))
})

test('corner cases: Insert table, scripts and emoji, a typed pipe, pastes, keys that change nothing, undo, widths, reload, 320 px and a Viewer', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const { target, documentId } = await designSpec(team, { [VIEWER]: 'viewer' }, '# Design Document\n\nIntro.\n')
  await openDocument(page, team, target, 'design')

  // Insert table after the heading's block: a header row and two rows, the caret in its first cell
  await caretAtEndOf(page, 'Intro.')
  await runDocumentAction(page, ACTION)
  await expect(table(page).locator('tr')).toHaveCount(3)
  expect(await caretCell(page)).toEqual({ text: '', row: 0, col: 0 })
  // other scripts, emoji and a pipe
  await page.keyboard.type('名前 | اسم')
  await page.keyboard.press('Tab')
  await page.keyboard.type('👩🏽‍💻 émoji')
  // Backspace at the start of a cell, Delete at its end and Shift+Enter change nothing
  await page.keyboard.press('Home')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.press('End')
  await page.keyboard.press('Delete')
  expect(await caretCell(page)).toEqual({ text: '👩🏽‍💻 émoji', row: 0, col: 1 })
  let markdown = await editorMarkdown(page, 'design')
  expect(markdown).toBe('# Design Document\n\nIntro.\n\n| 名前 \\| اسم | 👩🏽‍💻 émoji |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n')
  expect(gfmTable(markdown)!.header).toEqual(['名前 | اسم', '👩🏽‍💻 émoji', ''])

  // a paste of several lines into a cell is one line of it
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await pasteHtml(page, '<p>first line</p><p>second <strong>bold</strong></p>', 'first line\nsecond bold')
  expect(await caretCell(page)).toMatchObject({ text: 'first line second bold', row: 1, col: 0 })
  await expect(table(page).locator('tr')).toHaveCount(3)
  await expect(table(page).locator('td strong')).toHaveText('bold')

  // undo takes back an added row and nothing else. The shared document's undo takes changes less than 0.5 s apart
  // together, so the paste is left alone for 0.8 s first (and no row may appear meanwhile).
  await holds(() => table(page).locator('tr').count(), 3, 800, 'the number of rows after the paste')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(table(page).locator('tr')).toHaveCount(4)
  await page.keyboard.press('Control+z')
  await expect(table(page).locator('tr')).toHaveCount(3)
  await expect(table(page).locator('td').first()).toHaveText('first line second bold')

  // ArrowDown in the last row of a table that ends the document leaves it: typing there starts a paragraph after it
  await table(page).locator('tr').last().locator('td').first().click()
  expect(await caretCell(page)).toEqual({ text: '', row: 2, col: 0 })
  await page.keyboard.press('ArrowDown')
  await page.keyboard.type('After the table.')
  await expect(editorContent(page).locator('p', { hasText: 'After the table.' })).toHaveCount(1)
  await expect(table(page).locator('tr')).toHaveCount(3)
  expect(await editorMarkdown(page, 'design')).toMatch(/\|  \|  \|  \|\n\nAfter the table\.\n$/)

  // a pasted HTML table (a spreadsheet's: no header cells, paragraphs in cells) after the table becomes a table with a header row
  await page.keyboard.press('Enter')
  await pasteHtml(page, '<table><tbody><tr><td><p>Region</p></td><td><p>Users</p></td></tr><tr><td><p>EU</p><p>west</p></td><td>12<br>400</td></tr></tbody></table>', 'Region\tUsers\nEU west\t12 400')
  await expect(editorContent(page).locator('table[data-type="spec-table"]')).toHaveCount(2)
  await expect(table(page, 1).locator('th')).toHaveText(['Region', 'Users'])
  await expect(table(page, 1).locator('td')).toHaveText(['EU west', '12 400'])

  // a dragged column width is not in the Markdown
  markdown = await editorMarkdown(page, 'design')
  const firstHeader = table(page).locator('th').first()
  const box = (await firstHeader.boundingBox())!
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2)
  await expect(editorContent(page)).toHaveClass(/resize-cursor/)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width + 80, box.y + box.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await firstHeader.boundingBox())!.width)).toBeGreaterThan(Math.round(box.width) + 40)
  expect(await editorMarkdown(page, 'design')).toBe(markdown)
  const stored = await untilStored(team, documentId, md => md === markdown, 'the tables as the editor shows them')
  expect(gfmTable(stored)!.header).toEqual(['名前 | اسم', '👩🏽‍💻 émoji', ''])

  // reload: the tables are there
  await page.reload()
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(editorContent(page).locator('table[data-type="spec-table"]')).toHaveCount(2)
  expect(await editorMarkdown(page, 'design')).toBe(markdown)

  // 320 px: the table scrolls inside its own box, the page does not; the caret takes the box with it; the menu fits
  await page.setViewportSize({ width: 320, height: 720 })
  const box1 = table(page).locator('xpath=..')
  await expect(box1).toHaveClass(/tableWrapper/)
  await expect.poll(() => box1.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  await caretAtEndOf(page, '名前 | اسم')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  expect(await caretCell(page)).toMatchObject({ row: 0, col: 2 })
  await expect.poll(() => box1.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
  await caretAtEndOf(page, 'EU west')
  await expect(menuButton(page)).toBeVisible()
  await menuButton(page).click()
  await expect(page.locator('[data-table-menu-list]')).toBeVisible()
  const widths = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, view: document.documentElement.clientWidth }))
  expect(widths.page).toBeLessThanOrEqual(widths.view)
  for (const part of [menuButton(page), page.locator('[data-table-menu-list]')]) {
    const partBox = (await part.boundingBox())!
    expect(partBox.x).toBeGreaterThanOrEqual(0)
    expect(partBox.x + partBox.width).toBeLessThanOrEqual(320)
  }
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')

  // a Viewer: the table, no menu, no Insert table, and typing changes nothing. At 320 px its box is a named region in
  // the tab order that the arrow keys scroll (no caret to take it along); axe finds nothing serious
  const viewer = team.people[VIEWER]!.page
  await viewer.setViewportSize({ width: 320, height: 720 })
  await openDocument(viewer, team, target, 'design')
  await expect(table(viewer).locator('th').first()).toHaveText('名前 | اسم')
  await expectNoDocumentAction(viewer, ACTION)
  const viewerBox = viewer.getByRole('region', { name: en('specs.editor.table.region') }).first()
  await expect(viewerBox).toHaveAttribute('tabindex', '0')
  await expect(viewerBox).not.toHaveAttribute('contenteditable')
  await table(viewer).locator('td').first().click()
  await expect(menu(viewer)).toHaveCount(0)
  await viewer.keyboard.type('x')
  // keyboard only: Tab from the skip link reaches the first table's box before the second's
  await viewer.locator('a[href="#main"]').focus()
  let tabs = 0
  while (!(await viewer.evaluate(() => document.activeElement?.classList.contains('tableWrapper') ?? false))) {
    expect(++tabs, 'Tab presses before a table\'s box').toBeLessThan(150)
    await viewer.keyboard.press('Tab')
  }
  await expect(viewerBox).toBeFocused()
  await viewer.keyboard.press('ArrowRight')
  await viewer.keyboard.press('ArrowRight')
  await expect.poll(() => viewerBox.evaluate(el => el.scrollLeft)).toBeGreaterThan(0)
  await expectNoSeriousViolations(viewer)
  await viewer.keyboard.press('Tab')
  expect(await editorMarkdown(viewer, 'design')).toBe(markdown)
  consoleGuard.allow(/ResizeObserver loop/)
})

test('a cell: a long word wraps inside it, a paste over 256 KB into it is refused, and a double click on Insert table inserts one table', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const { target, documentId } = await designSpec(team, {}, OWNERS)
  await openDocument(page, team, target, 'design')

  // a word longer than the column (a link) wraps inside its cell: nothing spills into the next cell or widens the table
  const long = `https://example.test/${'a'.repeat(400)}`
  await caretAtEndOf(page, 'Timer service')
  await page.keyboard.type(' ')
  await pasteHtml(page, '', long)
  const cell = table(page).locator('td').first()
  await expect(cell).toContainText(long)
  expect(await cell.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(await table(page).locator('xpath=..').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  // (a pasted address is a link, as anywhere in the editor: a link in a cell is Markdown's link in the row)
  await expect(cell.locator('a')).toHaveAttribute('href', long)
  const stored = await untilStored(team, documentId, md => md.includes(`| Timer service [${long}](${long}) | web | none yet |`), 'the long link')
  expect(gfmTable(stored)!.rows[0]).toEqual([`Timer service [${long}](${long})`, 'web', 'none yet'])

  // a paste over 256 KB into a cell is refused as anywhere else, and nothing changes
  await caretAtEndOf(page, 'Session store')
  const shown = await editorContent(page).textContent()
  await pasteHtml(page, '', 'cell '.repeat(60_000))
  await expect(page.locator('[data-paste-refused]')).toHaveText(en('specs.editor.pasteTooLarge'))
  expect(await editorContent(page).textContent()).toBe(shown)

  // the menu closes with the first click of a double click: one table after this one. A second press makes a second one, each with its
  // header row, valid GFM
  await caretAtEndOf(page, 'End.')
  await (await documentAction(page, ACTION)).dblclick()
  await expect(editorContent(page).locator('table[data-type="spec-table"]')).toHaveCount(2)
  expect((await editorMarkdown(page, 'design')).endsWith('End.\n\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n')).toBe(true)
  await caretAtEndOf(page, 'End.')
  await runDocumentAction(page, ACTION)
  await expect(editorContent(page).locator('table[data-type="spec-table"]')).toHaveCount(3)
  const markdown = await editorMarkdown(page, 'design')
  expect(markdown.endsWith('End.\n\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n\n|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n')).toBe(true)
  expect(marked.lexer(markdown).filter(t => t.type === 'table')).toHaveLength(3)
})

test('a dragged column width: the other person sees it, a reload keeps it, and the Markdown has none', async ({ page, browser, specsTeam }) => {
  test.setTimeout(90_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { target, documentId } = await designSpec(team, { [EDITOR]: 'editor' }, OWNERS)
  const other = team.people[EDITOR]!.page
  await openDocument(page, team, target, 'design')
  await openDocument(other, team, target, 'design')
  const firstHeader = (p: Page) => table(p).locator('th').first()
  const width = async (p: Page) => Math.round((await firstHeader(p).boundingBox())!.width)
  const before = await width(page)
  expect(await width(other)).toBe(before)

  await caretAtEndOf(page, 'Part')
  // what came in above the text can have pushed it below the window
  await firstHeader(page).scrollIntoViewIfNeeded()
  const box = (await firstHeader(page).boundingBox())!
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2)
  await expect(editorContent(page)).toHaveClass(/resize-cursor/)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width + 120, box.y + box.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => width(page)).toBeGreaterThan(before + 80)
  const dragged = await width(page)
  await expect.poll(() => width(other), { timeout: 10_000 }).toBe(dragged)

  await other.reload()
  await expect(other.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect.poll(() => width(other), { timeout: 10_000 }).toBe(dragged)
  expect(await editorMarkdown(other, 'design')).toBe(OWNERS)
  expect(await storedMarkdown(team, documentId)).toBe(OWNERS)
})
