/**
 * What people copy out of a document (`apps/web/src/specs/editor/copy-out.ts`, docs/specs/editing.md), with the keyboard and the clipboard of
 * the browser:
 *
 * - Another program gets a page and a text that say what is on the screen: the numbers of the criteria, the box and the number of a task, the
 *   lines of a table, links that lead somewhere, and nothing of ours.
 * - Another document of ours gets it as it was, and one Undo takes it out; a comment gets its Markdown.
 * - A spreadsheet gets every value of a table as it is on the page (`sheet-cell.ts`).
 * - A text that is only read goes out in the same way: an older version, a variant, a document of a frozen release, a template.
 * - A cut puts the same on the clipboard. Text with suggestions that wait is copied as it stands.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { stack } from '../support/stack.ts'
import { caretAtEndOf, editorContent, editorMarkdown, editorSpec, openDocument, pasteHtml, seedDocument, seedDocuments, selectText } from './support/spec-editor.ts'
import { openPanel } from './support/side-panel.ts'
import { clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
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

/** What stands in the page that a program finds, however the browser writes a colour, a space or the style of a block: Safari puts one of its own around each block that goes to another site. */
interface Found {
  html: string
  text: string
  lists: [start: string | null, items: number][]
  marked: string[]
  links: [href: string | null, words: string][]
  tables: (string | null)[]
  /** The cells at the right, by their style and by the attribute that older programs read, with what is bold in them. */
  right: [words: string, bold: string][]
  code: [language: string, code: string][]
  lines: [indent: string, words: string][]
  /** Attributes and classes that only our own page knows. */
  ours: string[]
}

/** What another program finds on the clipboard: a page of its own, which reads a paste. */
async function elsewhere(page: Page): Promise<Found> {
  const other = await page.context().newPage()
  await other.setContent('<div contenteditable style="height:200px"></div>')
  await other.evaluate(() => document.addEventListener('paste', (event) => {
    event.preventDefault()
    const html = event.clipboardData!.getData('text/html')
    const { body } = new DOMParser().parseFromString(html, 'text/html')
    const all = <T extends HTMLElement>(which: string) => Array.from(body.querySelectorAll<T>(which))
    const words = (element: Element) => element.textContent.replace(/\u00a0/g, ' ')
    const found: Found = {
      html,
      text: event.clipboardData!.getData('text/plain').replace(/\r\n/g, '\n'),
      lists: all('ol').map((list) => [list.getAttribute('start'), list.querySelectorAll(':scope > li').length]),
      marked: all('span').filter((span) => span.style.backgroundColor === 'rgb(255, 242, 168)').map(words),
      links: all('a').map((link) => [link.getAttribute('href'), words(link)]),
      tables: all('table').map((table) => table.getAttribute('border')),
      right: all<HTMLTableCellElement>('td').filter((cell) => cell.style.textAlign === 'right' && cell.align === 'right').map((cell) => [words(cell), Array.from(cell.querySelectorAll('strong'), words).join()]),
      code: all('pre > code').map((code) => [code.className, words(code)]),
      lines: all('p').map((line) => [line.style.marginLeft, words(line)]),
      ours: all('*').flatMap((one) => [...one.getAttributeNames().filter((name) => name.startsWith('data-')), ...Array.from(one.classList).filter((name) => !/^(?:language-|Apple-converted-space$)/.test(name))]),
    }
    document.body.dataset.pasted = JSON.stringify(found)
  }))
  await other.locator('div').click()
  await other.keyboard.press('ControlOrMeta+v')
  await expect(other.locator('body[data-pasted]')).toBeAttached()
  const pasted = JSON.parse((await other.locator('body').getAttribute('data-pasted'))!) as Found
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
  await expect(editorContent(page).locator('a', { hasText: 'the design' })).toBeVisible()

  // from the second criterion on: it keeps its number
  await selectFrom(page, 'WHEN the basket', 'select 2;')
  let found!: Found
  // the page knows where a link to another document leads once its links are read: until then the copy has the words alone
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+c')
    found = await elsewhere(page)
    expect(found.links).toHaveLength(2)
  }).toPass({ timeout: 30_000 })
  expect(found.text).toBe('2. WHEN the basket is older than 21 days THE SYSTEM SHALL ~~keep~~ empty it, see the contract.\n3. WHEN it is empty THE SYSTEM SHALL say so, as the design and an old page have it.\n\nField\tRule\nAmount\tmore than 0\nSign | x\tany\n\nselect 1;\nselect 2;')
  expect(found.lists).toEqual([['2', 2]])
  expect(found.marked).toEqual(['older'])
  // a link of the document that leads nowhere is its words
  expect(found.links).toEqual([['https://example.com/contract', 'the contract'], [expect.stringMatching(new RegExp(`^${stack.web}/o/`)), 'the design']])
  expect(found.lines.map(([, words]) => words)).toContainEqual(expect.stringContaining('and an old page have'))
  expect(found.tables).toEqual(['1'])
  expect(found.right).toEqual([['more than 0', '0'], ['any', '']])
  expect(found.code).toEqual([['language-sql', 'select 1;\nselect 2;']])
  expect(found.ours).toEqual([])
  expect(found.html).not.toMatch(/data-|spec-/)

  // the words of one line are those words
  await selectText(page, 'older')
  await page.keyboard.press('ControlOrMeta+c')
  expect(await elsewhere(page)).toMatchObject({ html: expect.stringContaining('older'), text: 'older', marked: ['older'] })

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
  expect(copied.lines).toEqual([['0px', '☐ 1. Set up the basket'], ['24px', '• Make the table'], ['24px', '• Requirements: 1.1, 1.2'], ['0px', '☑ 2. Merge two baskets'], ['24px', '☐ 2.1 Write a test (optional)']])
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

test('a table in a spreadsheet: every value as it is on the page, and nothing in it runs; the same table back in a document is the same', async ({ browser, browserName, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'CS')
  const values = ['00123', '1-2', '3/4', '1E5', '1.10', '1,200', '1,234.50', '4012345678901234', '=1+1', '=HYPERLINK("https://example.com","x")', '-abc', '2027-01-31', '45%']
  const table = `| Article | Value |\n| --- | ---: |\n${values.map((value, i) => `| A${i + 1} | ${value} |`).join('\n')}`
  await seedDocument(team, target.documents.design!, `# Design\n\n${table}\n\nThe end\n`)
  const { page } = team.people[EDITOR]!
  await openDocument(page, team, target, 'design')
  const before = await editorMarkdown(page, 'design')
  await selectFrom(page, 'Design', 'The end')
  await page.keyboard.press('ControlOrMeta+c')
  const copied = await elsewhere(page)
  const cells = Array.from(copied.html.matchAll(/<td([^>]*)>([^<]*)<\/td>/g), ([, said, words]) => [words!.replaceAll('&quot;', '"'), /\bx:str\b/.test(said!) ? 'text' : /\bx:num="([^"]*)"/.exec(said!)?.[1] ?? ''])
  expect(cells.filter((_, i) => i % 2 === 1).map(([words]) => words)).toEqual(values)
  // Safari cleans what goes to another program, and takes these names out
  if (browserName !== 'webkit') {
    expect(Object.fromEntries(cells)).toMatchObject({
      '00123': 'text', '1-2': 'text', '3/4': 'text', '1E5': 'text', '1.10': '1.10', '1,200': '1200', '1,234.50': '1234.50', '4012345678901234': 'text',
      '=1+1': 'text', '=HYPERLINK("https://example.com","x")': 'text', '-abc': 'text', '2027-01-31': '', '45%': '',
    })
  }

  // in another browser only that page arrives, with the side to which a column is aligned written out. The address in quotes ends where they do
  await caretAtEndOf(page, 'The end')
  await pasteHtml(page, copied.html, copied.text)
  await expect.poll(() => editorMarkdown(page, 'design')).toContain(`The end\n\n# Design\n\n${table.replace('---', ':---').replace('"https://example.com"', '"[https://example.com](https://example.com)"')}`)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => editorMarkdown(page, 'design')).toBe(before)
})

test('a text that is only read: an older version, a variant, a document of a frozen release and a template go out as the editor\'s own do', async ({ browser, browserName, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'COR')
  const { orgId, orgSlug } = team
  const at = { orgId, projectId: target.project.id }
  const client = clientOf(team)
  const text = `# Requirements\n\n## Requirement 1: Saved basket\n\n**User Story:** As a customer, I want my basket kept, so that I can go on later.\n\n### Acceptance Criteria\n\n1. THE SYSTEM SHALL keep a basket.\n2. THE SYSTEM SHALL say so, as [the design](design.md) has it.\n\n| Article | Value |\n| --- | --- |\n| A1 | 00123 |\n| A2 | =1+1 |\n\nThe end.\n`
  await seedDocuments(team, [{ document: target.documents.requirements!, markdown: text }, { document: target.documents.design!, markdown: '# Design\n\nBefore\n' }], { links: true })
  const version = await client.call('specs.versions.create', { params: { orgId, documentId: target.documents.requirements! }, body: { name: 'First' } })
  const { release } = await client.call('specs.releases.create', { params: at, body: { name: 'Offer', kind: 'baseline', freeze: true } }, { idempotencyKey: randomUUID() })
  const { version: none } = await client.call('specs.variants.get', { params: at })
  await client.call('specs.variants.put', { params: at, body: { dimensions: [{ name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: 'AT', name: 'Austria' }] }], version: none } })
  const { page } = team.people[EDITOR]!

  /** Marks the second criterion and all behind it, as somebody does with the mouse, and copies it. */
  const copied = async (text: Locator): Promise<Found> => {
    let found!: Found
    await expect(async () => {
      await text.evaluate((element) => {
        const range = document.createRange()
        range.setStart(element.querySelectorAll('ol > li')[1]!.querySelector('p')!.firstChild!, 0)
        range.setEnd(element, element.childNodes.length)
        getSelection()!.removeAllRanges()
        getSelection()!.addRange(range)
      })
      await page.keyboard.press('ControlOrMeta+c')
      found = await elsewhere(page)
      // the links of a text that is only read are read with it
      expect(found.links).toHaveLength(1)
    }).toPass({ timeout: 30_000 })
    return found
  }
  const isWhole = (found: Found, leadsTo: RegExp) => {
    expect(found.text).toBe('2. THE SYSTEM SHALL say so, as the design has it.\n\nArticle\tValue\nA1\t00123\nA2\t=1+1\n\nThe end.')
    expect(found.lists).toEqual([['2', 1]])
    expect(found.tables).toEqual(['1'])
    expect(found.links).toEqual([[expect.stringMatching(leadsTo), 'the design']])
    expect(found.ours).toEqual([])
    if (browserName !== 'webkit') for (const value of ['00123', '=1\\+1']) expect(found.html).toMatch(new RegExp(`<td[^>]*x:str[^>]*>${value}</td>`))
  }
  const design = new RegExp(`^${stack.web}/o/[^/]+/specs/COR/s/[^/]+/design$`)

  await openShown(page, team, `${specsPaths.project(orgSlug, 'COR')}/releases/${release.id}/${target.documents.requirements!}`, page.locator('[data-frozen-document]'))
  isWhole(await copied(page.locator('[data-frozen-document]')), new RegExp(`^${stack.web}/o/[^/]+/specs/COR/releases/${release.id}/${target.documents.design!}$`))

  await openDocument(page, team, target, 'requirements')
  await page.locator('[data-variant-select]').first().selectOption('DE')
  isWhole(await copied(page.locator('[data-variant-text]')), design)
  await page.locator('[data-variant-select]').first().selectOption({ index: 0 })

  await openPanel(page, 'history')
  await page.locator('[data-history-row]').filter({ has: page.locator('[data-history-name]', { hasText: 'First' }) }).locator('[data-history-open]').click()
  isWhole(await copied(page.locator(`[data-version-preview="${version.id}"] [data-version-content]`)), design)

  // a template is a page of its own: it has no file beside it to which a link leads
  await openShown(team.owner.page, team, `${specsPaths.project(orgSlug, 'COR')}/settings/templates?tab=feature`, team.owner.page.locator('[data-feature-template]').getByRole('textbox'))
  const template = team.owner.page.locator('[data-template-page]').first()
  await template.click()
  await team.owner.page.keyboard.press('ControlOrMeta+a')
  await team.owner.page.keyboard.press('ControlOrMeta+c')
  const words = await elsewhere(team.owner.page)
  expect(words.ours).toEqual([])
  expect(words.html).toMatch(/<h2[ >]/)
})
