/**
 * What people copy out of a document (`apps/web/src/specs/editor/copy-out.ts`, docs/specs/editing.md), with the keyboard and the clipboard of
 * the browser:
 *
 * - Another program gets a page and a text that say what is on the screen: the numbers of the criteria, the box and the number of a task, the
 *   lines of a table, links that lead somewhere, and nothing of ours.
 * - Another document of ours gets it as it was, and one Undo takes it out; a comment gets its Markdown.
 * - A cut puts the same on the clipboard. Text with suggestions that wait is copied as it stands.
 */
import type { Page } from '@playwright/test'
import { stack } from '../support/stack.ts'
import { caretAtEndOf, editorContent, editorMarkdown, editorSpec, openDocument, pasteHtml, seedDocument, seedDocuments, selectText } from './support/spec-editor.ts'
import { expect, test } from './support/specs-fixtures.ts'
import { steady } from '../support/waits.ts'

const EDITOR = 'editor@acme.test'
const PARTS = `### Acceptance Criteria

1. WHEN a customer signs in THE SYSTEM SHALL show the basket.
2. WHEN the basket is ==older== than 21 days THE SYSTEM SHALL ~~keep~~ empty it, see [the contract](https://example.com/contract).
3. WHEN it is empty THE SYSTEM SHALL say so, as [the design](design.md) and [an old page](../gone/old.md) have it.

| Field | Rule |
| --- | ---: |
| Amount | more than **0** |
| Sign \\| x | _any_ |

\`\`\`sql
select 1;
select 2;
\`\`\``
const REQUIREMENTS = `# Requirements

## Requirement 1: Saved basket

**User Story:** As a customer, I want my basket kept, so that I can go on later.

${PARTS}

The end.
`
const TASKS = `# Implementation Plan

- [ ] 1. Set up the basket
  - Make the table
  - _Requirements: 1.1, 1.2_
- [x] 2. Merge two baskets
  - [ ]* 2.1 Write a test

The end
`

/** What another program finds on the clipboard: a page of its own, which reads a paste. */
async function elsewhere(page: Page): Promise<{ html: string; text: string }> {
  const other = await page.context().newPage()
  await other.setContent('<div contenteditable style="height:200px"></div>')
  await other.evaluate(() => document.addEventListener('paste', (event) => {
    event.preventDefault()
    document.body.dataset.pasted = JSON.stringify({ html: event.clipboardData!.getData('text/html'), text: event.clipboardData!.getData('text/plain').replace(/\r\n/g, '\n') })
  }))
  await other.locator('div').click()
  await other.keyboard.press('ControlOrMeta+v')
  await expect(other.locator('body[data-pasted]')).toBeAttached()
  const pasted = JSON.parse((await other.locator('body').getAttribute('data-pasted'))!) as { html: string; text: string }
  await other.close()
  await page.bringToFront()
  return pasted
}

/** Marks from the start of `from` to the end of `to`. */
async function selectFrom(page: Page, from: string, to: string): Promise<void> {
  await selectText(page, from)
  await page.keyboard.press('ArrowLeft')
  const end = await editorContent(page).evaluate((element, to) => {
    const editor = (element as HTMLElement & { editor: { state: { doc: { descendants(f: (node: { isText: boolean; text?: string }, pos: number) => void): void } } } }).editor
    let at = 0
    editor.state.doc.descendants((node, pos) => {
      const found = node.isText ? node.text!.lastIndexOf(to) : -1
      if (found >= 0) at = pos + found + to.length
    })
    return at
  }, to)
  await editorContent(page).evaluate((element, end) => {
    const { editor } = element as HTMLElement & { editor: { state: { selection: { from: number } }; commands: { setTextSelection(range: { from: number; to: number }): void } } }
    editor.commands.setTextSelection({ from: editor.state.selection.from, to: end })
  }, end)
}

test('a part of a document arrives in another program as it is seen, in another document as it was, and in a comment as its Markdown', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'CP')
  await seedDocuments(team, [{ document: target.documents.requirements!, markdown: REQUIREMENTS }, { document: target.documents.design!, markdown: '# Design\n\nBefore\n' }], { links: true })
  const { page } = team.people[EDITOR]!
  await openDocument(page, team, target, 'requirements')
  // the row of a link says where it leads once the links are read
  await expect(editorContent(page).locator('a', { hasText: 'the design' })).toBeVisible()

  // from the second criterion on: it keeps its number
  await selectFrom(page, 'WHEN the basket', 'select 2;')
  await page.keyboard.press('ControlOrMeta+c')
  const { html, text } = await elsewhere(page)
  expect(text).toBe('2. WHEN the basket is older than 21 days THE SYSTEM SHALL ~~keep~~ empty it, see the contract.\n3. WHEN it is empty THE SYSTEM SHALL say so, as the design and an old page have it.\n\nField\tRule\nAmount\tmore than 0\nSign | x\tany\n\nselect 1;\nselect 2;')
  expect(html).toContain('<ol start="2"><li>')
  expect(html).toContain('<span style="background-color:#fff2a8">older</span>')
  expect(html).toContain('<a href="https://example.com/contract">the contract</a>')
  expect(html).toContain('<table border="1"')
  expect(html).toMatch(/text-align:right" align="right">more than <strong>0<\/strong>/)
  expect(html).toContain('<pre><code class="language-sql">select 1;\nselect 2;</code></pre>')
  expect(html).toMatch(new RegExp(`<a href="${stack.web}/o/[^"]*">the design</a>`))
  expect(html).toContain('and an old page have')
  expect(html).not.toMatch(/data-|class="(?!language)|spec-/)

  // the words of one line are those words
  await selectText(page, 'older')
  await page.keyboard.press('ControlOrMeta+c')
  expect(await elsewhere(page)).toEqual({ html: expect.stringContaining('older'), text: 'older' })

  // in another document it is what it was, and one Undo takes it out
  await selectFrom(page, 'Acceptance Criteria', 'select 2;')
  await page.keyboard.press('ControlOrMeta+c')
  await openDocument(page, team, target, 'design')
  await editorContent(page).getByText('Before').click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  const before = await editorMarkdown(page, 'design')
  await page.keyboard.press('ControlOrMeta+v')
  await expect.poll(() => editorMarkdown(page, 'design')).toBe(`# Design\n\nBefore\n\n${PARTS}\n`)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => editorMarkdown(page, 'design')).toBe(before)

  // a comment: a list, a table and the links
  await selectText(page, 'Before')
  await page.keyboard.press('Control+Alt+KeyM')
  const box = page.locator('[data-new-comment] [data-comment-input]')
  await expect(box).toBeFocused()
  await box.press('ControlOrMeta+v')
  await expect(box).toHaveValue(/^### Acceptance Criteria\n\n1\. WHEN a customer signs in THE SYSTEM SHALL show the basket\.\n2\. WHEN the basket is older than 21 days THE SYSTEM SHALL ~~keep~~ empty it, see \[the contract\]\(https:\/\/example\.com\/contract\)\.\n3\. .*\n\n\| Field \| Rule \|\n\| --- \| --- \|\n\| Amount \| more than \*\*0\*\* \|\n\| Sign \\\| x \| \*any\* \|\n\n```sql\nselect 1;\nselect 2;\n```$/)
})

test('a plan: box and number of each task; a cut puts the same on the clipboard, and a paste puts it back', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'CT')
  await seedDocument(team, target.documents.tasks!, TASKS)
  const { page } = team.people[EDITOR]!
  await openDocument(page, team, target, 'tasks')
  const text = '- [ ] 1. Set up the basket\n  - Make the table\n  - Requirements: 1.1, 1.2\n- [x] 2. Merge two baskets\n  - [ ] 2.1 Write a test (optional)'
  await selectFrom(page, 'Set up', 'Write a test')
  await page.keyboard.press('ControlOrMeta+c')
  const copied = await elsewhere(page)
  expect(copied.text).toBe(text)
  expect(copied.html).toMatch(/<p style="[^"]*">☐ 1\. Set up the basket<\/p><p style="[^"]*24px">• Make the table<\/p>/)
  expect(copied.html).toMatch(/☑ 2\. Merge two baskets<\/p><p style="[^"]*24px">☐ 2\.1 Write a test \(optional\)<\/p>/)
  await page.keyboard.press('ControlOrMeta+x')
  expect((await elsewhere(page)).text).toBe(text)
  await expect(editorContent(page)).not.toContainText('Merge two baskets')
  await steady(() => editorMarkdown(page, 'tasks'), 500)
  await page.keyboard.press('ControlOrMeta+v')
  await expect.poll(() => editorMarkdown(page, 'tasks')).toBe(TASKS)

  // from another browser only the page for other programs arrives: the tasks are tasks
  await caretAtEndOf(page, 'The end')
  await pasteHtml(page, copied.html, copied.text)
  await expect.poll(() => editorMarkdown(page, 'tasks')).toBe(`${TASKS}\n- [ ] 1. Set up the basket\n  - Make the table\n  - _Requirements: 1.1, 1.2_\n- [x] 2. Merge two baskets\n  - [ ] 2.1 Write a test (optional)\n`)
})
