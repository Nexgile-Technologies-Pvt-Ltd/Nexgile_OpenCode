/**
 * EDT-5's editor polish on the local stack (a fresh organisation per test, SPC-16's `specsTeam`):
 *
 * - AC1: pasting a Markdown list as plain text gives a list; pasting code from VS Code gives a fenced block with its
 *   language; Ctrl+Shift+V pastes the same Markdown as plain text; each as the stored Markdown shows it.
 * - AC2: a highlight made with Mod+Shift+H, or typed as `==text==`, is stored as `==text==` (the export) and shows for
 *   another person editing the same document, and a document imported with `==text==` shows it highlighted.
 * - Corner cases: a fence, a heading and a table mid-paragraph; one line of code as inline code; Markdown copied from
 *   VS Code read as Markdown; HTML of a page pasted as the editor always pasted it; a paste inside a code block stays
 *   text; a paste too large is still refused; in Suggesting a Markdown paste is suggested text, never structure.
 * - A requirement pasted behind the last criterion of another comes after its list, and pasted criteria are its next items.
 * - HTML of a page: powers and indexes, a `<pre>` with its language, a task list's boxes and an emoji's picture keep what
 *   they say; pictures with their bytes stay where they stood; pictures that are only addresses are left out and said;
 *   copied cells with a picture of them beside are a table. A code block cut and pasted keeps its language.
 * - A starting document's hint, a paragraph in italics: what is typed, pasted or composed over it, or started below it
 *   with Enter, is plain text; italics a person asks for stay.
 * - Accessibility: axe finds no serious or critical issue on a document with a highlight and pasted blocks.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { expect, test } from './support/specs-fixtures.ts'
import { caretAtEndOf, documentText, editorContent, editorMarkdown, editorSpec, openDocument, seedDocument, selectText, storedMarkdown, untilStored } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'

const DOC = ['# Requirements Document', '', '## Introduction', '', 'Paste below this line.', '', 'Second paragraph.', ''].join('\n')

/** A PNG of one pixel. */
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/**
 * A paste event with these clipboard types, as the browser sends it (Firefox needs the data set on the event);
 * `picture` puts a PNG beside them, as a spreadsheet does.
 */
async function paste(page: Page, data: Record<string, string>, picture = ''): Promise<void> {
  await page.evaluate(({ data, picture }) => {
    const transfer = new DataTransfer()
    for (const [type, value] of Object.entries(data)) transfer.setData(type, value)
    if (picture) transfer.items.add(new File([Uint8Array.from(atob(picture), c => c.charCodeAt(0))], 'image.png', { type: 'image/png' }))
    const event = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
    if (event.clipboardData !== transfer) Object.defineProperty(event, 'clipboardData', { value: transfer })
    document.querySelector('[data-spec-editor-content]')!.dispatchEvent(event)
  }, { data, picture })
}

const VSCODE_HTML = '<meta charset="utf-8"><div style="color: #d4d4d4;background-color: #1e1e1e;font-family: Consolas, \'Courier New\', monospace;font-size: 14px;line-height: 19px;white-space: pre;"><div><span style="color: #569cd6;">export</span><span> </span><span style="color: #569cd6;">const</span><span> RATE_LIMIT = </span><span style="color: #b5cea8;">100</span></div><div><span>export</span><span> </span><span>const</span><span> WINDOW_MS = </span><span>60_000</span></div></div>'
const vscode = (text: string, mode: string) => ({
  'text/plain': text,
  'text/html': VSCODE_HTML,
  'vscode-editor-data': JSON.stringify({ version: 1, isFromEmptySelection: false, multicursorText: null, mode }),
})

async function setUp(browser: Parameters<Parameters<typeof test>[2]>[0]['browser'], specsTeam: Parameters<Parameters<typeof test>[2]>[0]['specsTeam'], text = DOC) {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' }, 'PA')
  const documentId = target.documents.requirements!
  await seedDocument(team, documentId, text)
  const page = team.people[EDITOR]!.page
  await openDocument(page, team, target, 'requirements')
  await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'editing')
  return { team, target, documentId, page }
}

test('AC1: a Markdown list pasted as plain text is a list; code from VS Code is a fenced block with its language', async ({ browser, specsTeam }) => {
  const { team, documentId, page } = await setUp(browser, specsTeam)

  await caretAtEndOf(page, 'Paste below this line.')
  await page.keyboard.press('Enter')
  await paste(page, { 'text/plain': '- first point\n- second point\n  - nested point\n' })
  await expect(editorContent(page).locator('ul:not([data-type]) li')).toHaveText(['first point', 'second pointnested point', 'nested point'])
  await expect(editorContent(page).locator('ul ul > li')).toHaveText('nested point')

  await caretAtEndOf(page, 'Second paragraph.')
  await page.keyboard.press('Enter')
  await paste(page, vscode('export const RATE_LIMIT = 100\nexport const WINDOW_MS = 60_000\n', 'typescript'))
  const block = editorContent(page).locator('pre[data-type="spec-code"]')
  await expect(block).toHaveCount(1)
  await expect(block).toHaveAttribute('data-info', 'typescript')
  await expect(block).toContainText('export const WINDOW_MS = 60_000')

  const expected = [
    '# Requirements Document', '', '## Introduction', '', 'Paste below this line.', '',
    '- first point', '- second point', '  - nested point', '',
    'Second paragraph.', '',
    '```typescript', 'export const RATE_LIMIT = 100', 'export const WINDOW_MS = 60_000', '```', '',
  ].join('\n')
  expect(await editorMarkdown(page, 'requirements')).toBe(expected)
  await untilStored(team, documentId, md => md === expected, 'the pasted list and fence')
})

test('AC1: Ctrl+Shift+V pastes the clipboard as plain text; Ctrl+V of the same text is read as Markdown', async ({ browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the clipboard is written with the Clipboard API, which only Chromium grants to a test')
  const { team, documentId, page } = await setUp(browser, specsTeam)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  await page.evaluate(() => navigator.clipboard.writeText('## Not a heading with **stars**'))

  await caretAtEndOf(page, 'Paste below this line.')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Shift+KeyV')
  await expect(editorContent(page).locator('p', { hasText: 'Not a heading' })).toHaveText('## Not a heading with **stars**')
  await expect(editorContent(page).locator('h2', { hasText: 'Not a heading' })).toHaveCount(0)

  await caretAtEndOf(page, 'Second paragraph.')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+KeyV')
  await expect(editorContent(page).locator('h2', { hasText: 'Not a heading' })).toHaveCount(1)
  await expect(editorContent(page).locator('h2 strong')).toHaveText('stars')

  const stored = await untilStored(team, documentId, md => md.includes('## Not a heading with **stars**\n') && md.includes('Not a heading with \\*\\*stars'), 'plain and Markdown pastes')
  // the plain one is escaped so it reads back as the same text, never as a heading
  expect(stored).toContain('\\## Not a heading with \\*\\*stars\\*\\*')
})

test('AC2: a highlight from Mod+Shift+H or typed as ==text== is stored as ==text==, and an imported one shows highlighted', async ({ browser, specsTeam }) => {
  const { team, target, documentId, page } = await setUp(browser, specsTeam)
  // the owner has the same document open: the highlight reaches them as any edit does
  const owner = team.owner.page
  await openDocument(owner, team, target, 'requirements')

  await selectText(page, 'below')
  await page.keyboard.press('Control+Shift+KeyH')
  await expect(editorContent(page).locator('mark.spec-highlight')).toHaveText('below')
  await expect(editorContent(owner).locator('mark.spec-highlight')).toHaveText('below', { timeout: 5_000 })
  await caretAtEndOf(page, 'Second paragraph.')
  await page.keyboard.type(' A ==typed mark== here.')
  await expect(editorContent(page).locator('mark.spec-highlight', { hasText: 'typed mark' })).toHaveCount(1)
  const stored = await untilStored(team, documentId, md => md.includes('Paste ==below== this line.') && md.includes('Second paragraph. A ==typed mark== here.'), 'both highlights')
  expect(stored).toBe(DOC.replace('Paste below', 'Paste ==below==').replace('Second paragraph.', 'Second paragraph. A ==typed mark== here.'))

  // the same toggle removes it again
  await selectText(page, 'below')
  await page.keyboard.press('Control+Shift+KeyH')
  await expect(editorContent(page).locator('mark.spec-highlight', { hasText: 'below' })).toHaveCount(0)

  // import: a document whose Markdown holds a highlight shows it as one, and its Markdown comes back byte for byte
  const other = target.documents.design!
  const imported = '# Design\n\nThe limit is ==100 requests a minute== per token, and `a == b` stays code.\n'
  await seedDocument(team, other, imported)
  await openDocument(page, team, target, 'design')
  await expect(editorContent(page).locator('mark.spec-highlight')).toHaveText('100 requests a minute')
  await expect(editorContent(page).locator('code')).toHaveText('a == b')
  expect(await editorMarkdown(page, 'design')).toBe(imported)
  expect(await storedMarkdown(team, other)).toBe(imported)
  await expectNoSeriousViolations(page)
})

test('corner cases: blocks mid-paragraph, inline code, Markdown from VS Code, page HTML, code blocks, size, Suggesting', async ({ browser, specsTeam }) => {
  const { team, documentId, page } = await setUp(browser, specsTeam)

  // a fence and a table pasted in the middle of a paragraph split it around them
  await selectText(page, 'below')
  await page.evaluate(() => window.getSelection()!.collapseToEnd())
  await paste(page, { 'text/plain': '\n\n| Limit | Value |\n| --- | --- |\n| rate | 100 |\n' })
  // (a table since EDT-4, written back as the same Markdown)
  await expect(editorContent(page).locator('table[data-type="spec-table"] td')).toHaveText(['rate', '100'])
  // one line of code from VS Code is inline code
  await caretAtEndOf(page, 'Second paragraph.')
  await page.keyboard.type(' Use ')
  await paste(page, vscode('RATE_LIMIT', 'typescript'))
  await expect(editorContent(page).locator('p code')).toHaveText('RATE_LIMIT')
  // Markdown copied from VS Code is read as Markdown, not shown as a ```markdown block
  await page.keyboard.press('Enter')
  await paste(page, vscode('### From the README\n\n1. one\n2. two\n', 'markdown'))
  await expect(editorContent(page).locator('h3')).toHaveText('From the README')
  await expect(editorContent(page).locator('ol > li')).toHaveCount(2)
  // HTML of a page pastes as the editor always pasted it (its own formatting), even if its text looks like Markdown
  await caretAtEndOf(page, 'two')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await paste(page, { 'text/plain': '# looks like Markdown', 'text/html': '<p><em>From a web page</em></p>' })
  await expect(editorContent(page).locator('p em')).toHaveText('From a web page')
  await expect(editorContent(page).locator('h1', { hasText: 'looks like Markdown' })).toHaveCount(0)

  const md = await editorMarkdown(page, 'requirements')
  expect(md).toContain('Paste below\n\n| Limit | Value |\n| --- | --- |\n| rate | 100 |\n\nthis line.')
  expect(md).toContain('Second paragraph. Use `RATE_LIMIT`\n\n### From the README\n\n1. one\n2. two\n')
  expect(md).toContain('_From a web page_')

  // inside a code block a paste is the code's text
  await caretAtEndOf(page, 'From the README')
  await page.keyboard.press('Enter')
  await paste(page, vscode('first_line = 1\nlast_line = 2', 'python'))
  await caretAtEndOf(page, 'last_line = 2')
  await paste(page, { 'text/plain': '\n# not a heading\n- not a list' })
  await expect(editorContent(page).locator('pre[data-type="spec-code"][data-info="python"]')).toContainText('# not a heading')
  expect(await editorMarkdown(page, 'requirements')).toContain('```python\nfirst_line = 1\nlast_line = 2\n# not a heading\n- not a list\n```')

  // a Markdown paste over 256 KB is refused, nothing changes
  const shown = await documentText(page)
  await caretAtEndOf(page, 'Paste')
  await paste(page, { 'text/plain': '- item\n'.repeat(40_000) })
  await expect(page.locator('[data-paste-refused]')).toHaveText(en('specs.editor.pasteTooLarge'))
  expect(await documentText(page)).toBe(shown)

  await untilStored(team, documentId, stored => stored.includes('# not a heading'), 'the code block paste')
  const before = await storedMarkdown(team, documentId)

  // in Suggesting a Markdown paste is suggested text (SPC-04 suggests text, never structure)
  await page.keyboard.press('Control+Alt+KeyS')
  await expect(page.locator('[data-editor-mode]')).toHaveAttribute('data-editor-mode', 'suggesting')
  await caretAtEndOf(page, 'From a web page')
  const lists = await editorContent(page).locator('ul, ol').count()
  await paste(page, { 'text/plain': '- suggested item' })
  await expect(editorContent(page).locator('ins, [data-suggest-part="insert"]').filter({ hasText: 'suggested item' }).first()).toBeVisible()
  await expect(editorContent(page).locator('ul, ol')).toHaveCount(lists)
  // the stored Markdown holds the text before the suggestion
  expect(await storedMarkdown(team, documentId)).toBe(before)
})

test('a requirement and criteria pasted behind the last criterion are not inside it', async ({ browser, specsTeam }) => {
  const first = '### Requirement 1: Rates\n\n#### Acceptance Criteria\n\n1. WHEN a guest asks for a rate, THE Service SHALL answer within 200 ms.\n'
  const { team, documentId, page } = await setUp(browser, specsTeam, `# Requirements Document\n\n## Requirements\n\n${first}`)
  const items = editorContent(page).locator('ol > li')

  await caretAtEndOf(page, 'answer within 200 ms.')
  await paste(page, { 'text/plain': '1. WHEN no room is free, THE Service SHALL say so.\n' })
  await expect(items).toHaveCount(2)
  const second = '### Requirement 2: Bills\n\n#### Acceptance Criteria\n\n1. WHEN a guest pays, THE Service SHALL print a bill.\n'
  await paste(page, { 'text/plain': second })
  await expect(editorContent(page).locator('li h3, li h4, li ol')).toHaveCount(0)
  await untilStored(team, documentId, md => md === `# Requirements Document\n\n## Requirements\n\n${first}2. WHEN no room is free, THE Service SHALL say so.\n\n${second}`, 'two requirements, the first with two criteria')
  // the pasted text has the caret behind it
  await page.keyboard.type(' Always.')
  await untilStored(team, documentId, md => md.endsWith('THE Service SHALL print a bill. Always.\n'), 'typed behind the pasted text')
})

test('HTML of a page or an office program keeps what it says: powers, code, boxes, cells and the places of its pictures', async ({ browser, specsTeam }) => {
  const { team, documentId, page } = await setUp(browser, specsTeam)
  await caretAtEndOf(page, 'Paste below this line.')
  await page.keyboard.press('Enter')
  await paste(page, {
    'text/plain': 'as text',
    'text/html': [
      '<html><body><!--StartFragment--><p>At most 10<sup>6</sup> readings of m<sup>2</sup> for each t<sub>max</sub>, the 5<sup>th</sup> too</p>',
      '<div class="highlight highlight-source-shell"><pre>docker compose up -d\n  <span class="k">curl</span> http://localhost:8080\n</pre></div>',
      '<ul><li><input type="checkbox" checked disabled> kept</li><li><input type="checkbox" disabled> open <img class="emoji" alt="🚀" src="https://example.test/r.png"></li></ul><!--EndFragment--></body></html>',
    ].join(''),
  })
  const read = 'Paste below this line.\n\nAt most 10⁶ readings of m² for each t_max, the 5th too\n\n```sh\ndocker compose up -d\n  curl http://localhost:8080\n```\n\n- [x] kept\n- [ ] open 🚀\n\nSecond paragraph.\n'
  await untilStored(team, documentId, md => md.includes(read), 'the page as it reads')
  await expect(page.locator('[data-paste-refused]')).toHaveCount(0)

  // a block of code cut and pasted elsewhere is still of its language
  await editorContent(page).locator('pre[data-info="sh"]').click()
  const copied = await page.evaluate(() => {
    const transfer = new DataTransfer()
    const block = document.querySelector('[data-spec-editor-content] pre[data-info="sh"]')!
    window.getSelection()!.setBaseAndExtent(block.previousElementSibling!.firstChild!, 1, block.nextElementSibling!.querySelector('li p, li')!.firstChild!, 0)
    return new Promise<Record<string, string>>(resolve => setTimeout(() => {
      const event = new ClipboardEvent('copy', { clipboardData: transfer, bubbles: true, cancelable: true })
      if (event.clipboardData !== transfer) Object.defineProperty(event, 'clipboardData', { value: transfer })
      document.querySelector('[data-spec-editor-content]')!.dispatchEvent(event)
      resolve({ 'text/html': transfer.getData('text/html'), 'text/plain': transfer.getData('text/plain') })
    }, 100))
  })
  await caretAtEndOf(page, 'Second paragraph.')
  await page.keyboard.press('Enter')
  await paste(page, copied)
  await expect(editorContent(page).locator('pre[data-info="sh"]')).toHaveCount(2)

  // cells copied from a spreadsheet come with a picture of themselves: they are a table
  await caretAtEndOf(page, 'Introduction')
  await page.keyboard.press('Enter')
  await paste(page, { 'text/plain': 'Reading\tLimit\nTemperature\t5 s\n', 'text/html': '<html><body><table><tr><td>Reading</td><td>Limit</td></tr><tr><td>Temperature</td><td>5 s</td></tr></table></body></html>' }, PIXEL)
  await expect(editorContent(page).locator('table td')).toHaveText(['Temperature', '5 s'])
  await expect(editorContent(page).locator('[data-image-upload], img')).toHaveCount(0)

  // pictures with their bytes stand where they stood; one that is only an address is left out, and that is said
  await caretAtEndOf(page, 'Introduction')
  await page.keyboard.press('Enter')
  const picture = `<img src="data:image/png;base64,${PIXEL}">`
  await paste(page, { 'text/plain': 'x', 'text/html': `<p>First ${picture} then</p><p>${picture}</p><p>last <img src="file:///C:/Users/x/image001.png"></p>` })
  await expect(page.locator('[data-paste-refused]')).toHaveText(en('specs.editor.attachments.leftOut'))
  await untilStored(team, documentId, md => /First !\[\]\(\/api[^)]+\) then\n\n!\[\]\(\/api[^)]+\)\n\nlast/.test(md), 'both pictures in their places')
})

test("a starting document's hint: what is written over it or below it does not take over its italics", async ({ browser, browserName, specsTeam }) => {
  const { team, documentId, page } = await setUp(browser, specsTeam, ['## Typed', '', '_Who uses it._', '', '## Below', '', '_What it does._', '', '## Pasted', '', '_When it is used._', '', '## Composed', '', '_Where it runs._', ''].join('\n'))
  const hint = (text: string) => editorContent(page).locator('p em', { hasText: text })

  await hint('Who uses it.').click({ clickCount: 3 })
  await page.keyboard.type('Guests, and ')
  await page.keyboard.press('ControlOrMeta+i')
  await page.keyboard.type('hosts')
  await caretAtEndOf(page, 'What it does.')
  await page.keyboard.press('Enter')
  await page.keyboard.type('It books a room.')
  await hint('When it is used.').click({ clickCount: 3 })
  await paste(page, { 'text/plain': 'All year round.' })
  await hint('Where it runs.').click({ clickCount: 3 })
  if (browserName === 'chromium') {
    // an input method: the text stands in the page before it is final
    const input = await page.context().newCDPSession(page)
    await input.send('Input.imeSetComposition', { text: 'の', selectionStart: 1, selectionEnd: 1 })
    await input.send('Input.insertText', { text: '東京の' })
  } else {
    await page.keyboard.type('東京の')
  }

  const expected = ['## Typed', '', 'Guests, and _hosts_', '', '## Below', '', '_What it does._', '', 'It books a room.', '', '## Pasted', '', 'All year round.', '', '## Composed', '', '東京の', ''].join('\n')
  await untilStored(team, documentId, md => md === expected, 'plain text in place of the hints')
})

test('what the browser writes into the text is read before the page draws it again: a render of the page gives the editor nothing new', async ({ browser, specsTeam }) => {
  // The browser writes first and ProseMirror reads it a moment later (an input method, a correction, dictation). The first
  // character over a hint got lost in Firefox, because the page's own render between the two drew the old text again.
  const { team, documentId, page } = await setUp(browser, specsTeam)
  const given = await page.evaluateHandle(() => {
    const { view } = (document.querySelector('[data-spec-editor-content]') as HTMLElement & { editor: { view: { setProps(props: object): void } } }).editor
    const seen: string[] = []
    const setProps = view.setProps.bind(view)
    view.setProps = (props) => {
      seen.push(Object.keys(props).join(', '))
      setProps(props)
    }
    return seen
  })
  // each of these is a render of the page: the selection's menu comes and goes, the text is changed, saved and checked
  await selectText(page, 'Paste below')
  await expect(page.locator('[data-selection-menu]')).toBeVisible()
  await caretAtEndOf(page, 'Paste below this line.')
  await expect(page.locator('[data-selection-menu]')).toHaveCount(0)
  await page.keyboard.type(' More of it.')
  await untilStored(team, documentId, md => md.includes('Paste below this line. More of it.'), 'the typed words')
  expect(await given.jsonValue()).toEqual([])
})
