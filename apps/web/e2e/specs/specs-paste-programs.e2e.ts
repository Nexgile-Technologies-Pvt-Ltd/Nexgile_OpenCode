/**
 * What people paste into a document out of other programs (EDT-5; docs/specs/editing.md, Smart paste). The clipboards are in
 * `support/clipboards.ts`, each with what the document holds of it:
 *
 * - every one of them on a line of its own: its headings, lists, tables, links and dates are there, what the program hides (comments, hidden
 *   text, deleted words, hidden columns) is not and is said, and one Undo takes the paste out again;
 * - in a list, behind a paragraph and in a table: a column of a sheet and lines of text are the next items, a page's heading does not run
 *   into the line before it, a table does not leave an empty item;
 * - in Suggesting, and for somebody who may only comment: the text as the editor reads it, never what the program hides, with a word that
 *   lists and tables came in as lines.
 */
import type { Page } from '@playwright/test'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { CLIPS } from './support/clipboards.ts'
import { caretAtEndOf, editorContent, editorMarkdown, editorSpec, openDocument, seedDocument } from './support/spec-editor.ts'
import { expect, test } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const COMMENTER = 'member@acme.test'
const refused = (page: Page) => page.locator('[data-paste-refused]')

async function paste(page: Page, data: Record<string, string>): Promise<void> {
  await page.evaluate((data) => {
    const transfer = new DataTransfer()
    for (const [type, value] of Object.entries(data)) transfer.setData(type, value)
    const event = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
    if (event.clipboardData !== transfer) Object.defineProperty(event, 'clipboardData', { value: transfer })
    document.querySelector('[data-spec-editor-content]')!.dispatchEvent(event)
  }, data)
}

test('a page of each program: what it says is there, what it hides is not and is said, one Undo takes it out', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'PP')
  const before = '# Design\n\nBefore\n\nAfter\n'
  await seedDocument(team, target.documents.design!, before)
  const page = team.people[EDITOR]!.page
  await openDocument(page, team, target, 'design')
  await caretAtEndOf(page, 'Before')
  await page.keyboard.press('Enter')
  const empty = await editorMarkdown(page, 'design')
  for (const [name, clip] of Object.entries(CLIPS)) {
    // what is pasted within half a second of the last change is undone with it
    await holds(() => editorMarkdown(page, 'design'), empty, 600, 'the document before the paste')
    await paste(page, clip.data)
    await expect.poll(() => editorMarkdown(page, 'design').then((text) => text.replace(/\n+After\n$/, '')), { message: name }).toBe(`# Design\n\nBefore\n\n${clip.read}`)
    if ('hides' in clip) await expect(refused(page), name).toHaveText(en('specs.editor.pasteHidden'))
    else if (!(await refused(page).isHidden())) await expect(refused(page), `${name}: only what was pasted before it`).toHaveText(en('specs.editor.pasteHidden'))
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => editorMarkdown(page, 'design'), { message: `${name}: Undo` }).toBe(empty)
  }
})

test('in a list, behind a line and in a table: next items, blocks of their own, cells; and one Undo each', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'PL')
  const table = '| A | B |\n| --- | --- |\n| one | two |\n'
  const before = `# Design\n\nBefore\n\n1. WHEN a THE SYSTEM SHALL b.\n2. WHEN c THE SYSTEM SHALL d.\n\n${table}`
  await seedDocument(team, target.documents.design!, before)
  const page = team.people[EDITOR]!.page
  await openDocument(page, team, target, 'design')
  const items = editorContent(page).locator('ol > li')
  const at = async (place: string, data: Record<string, string>, check: () => Promise<void>) => {
    await holds(() => editorMarkdown(page, 'design'), before, 600, 'the document before the paste')
    await caretAtEndOf(page, place)
    await paste(page, data)
    await check()
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => editorMarkdown(page, 'design'), { message: `${place}: Undo` }).toBe(before)
  }
  const criteria = ['WHEN an order is paid THE SYSTEM SHALL send it.', 'WHEN it is late THE SYSTEM SHALL say so.']
  await at('SHALL d.', CLIPS['excel: one column'].data, () => expect(items).toHaveText(['WHEN a THE SYSTEM SHALL b.', 'WHEN c THE SYSTEM SHALL d.', ...criteria].map((text) => new RegExp(`^${text}`))))
  await at('SHALL b.', { 'text/plain': `${criteria.join('\r\n')}\r\n` }, () => expect(items).toHaveText(['WHEN a THE SYSTEM SHALL b.', ...criteria, 'WHEN c THE SYSTEM SHALL d.'].map((text) => new RegExp(`^${text}`))))
  // paragraphs with an empty line between them stay in the item
  await at('SHALL d.', { 'text/plain': 'One paragraph.\n\nAnother.\n' }, async () => {
    await expect(items).toHaveCount(2)
    await expect(items.nth(1).locator('p')).toHaveCount(2)
  })
  await at('SHALL b.', CLIPS['excel: hidden column and row, two lines in a cell, joined cells'].data, async () => {
    expect(await editorMarkdown(page, 'design')).toBe(before.replace('b.\n2.', `b.\n\n${CLIPS['excel: hidden column and row, two lines in a cell, joined cells'].read}\n\n1.`))
  })
  await at('Before', CLIPS['word on the web'].data, async () => expect(await editorMarkdown(page, 'design')).toBe(before.replace('Before\n', `Before\n\n${CLIPS['word on the web'].read}\n`)))
  await at('Before', CLIPS['excel: one cell'].data, () => expect(editorContent(page).getByText('Beforemore than 0', { exact: true })).toBeVisible())
  await at('one', CLIPS['excel: one column'].data, () => expect(editorContent(page).locator('td')).toHaveText([criteria[0]!, 'two', criteria[1]!, '']))
})

test('in Suggesting, and for somebody who may only comment: the text without what the program hides, and a word about its form', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: COMMENTER, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor', [COMMENTER]: 'commenter' }, 'PS')
  await seedDocument(team, target.documents.design!, '# Design\n\nFirst place\n\nSecond place\n')
  const sheet = CLIPS['excel: hidden column and row, two lines in a cell, joined cells'].data
  const lines = 'Field | Rule\nAmount | more than 0, at most 5,000\nTotal for both | '
  for (const [email, place, key] of [[EDITOR, 'First place', 'pasted'], [COMMENTER, 'Second place', 'pastedHere']] as const) {
    const page = team.people[email]!.page
    await openDocument(page, team, target, 'design')
    if (email === EDITOR) await page.keyboard.press('Control+Alt+KeyS')
    await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
    await caretAtEndOf(page, place)
    await paste(page, sheet)
    // both things that the paste leaves out are said together
    await expect(refused(page)).toHaveText(`${en('specs.editor.pasteHidden')} ${en(`specs.suggestions.refused.${key}`)}`)
    await expect.poll(() => editorContent(page).evaluate((element) => (element as HTMLElement).innerText), { message: email }).toContain(lines)
    expect(await editorContent(page).textContent()).not.toContain('90000')
  }
})
