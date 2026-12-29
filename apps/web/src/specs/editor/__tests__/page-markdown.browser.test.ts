/**
 * What a field of Markdown gets of another program's page (`../page-markdown.ts`): a comment, a part of a work item, a bug, a test case, a
 * question to the agent. The clipboards are those of `specs-paste-programs.e2e.ts`, where a document takes them.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { CLIPS } from '../../../../e2e/specs/support/clipboards'
import { parseCommentMarkdown } from '../../comments/read-markdown'
import type { FieldKind } from '../page-markdown'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[page-markdown.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

let shared: Page | undefined
async function page(): Promise<Page> {
  if (shared) return shared
  const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../page-markdown.ts')], format: 'esm', target: 'browser' })
  shared = await (browser as Browser).newPage()
  await shared.setContent('<p></p>')
  await shared.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;globalThis.textForMarkdown = textForMarkdown\ndocument.body.dataset.ready = ''` })
  await shared.waitForSelector('body[data-ready]')
  return shared
}

const field = async (data: Record<string, string>, kind: FieldKind = 'markdown'): Promise<string> =>
  (await page()).evaluate(([data, kind]) => {
    const { textForMarkdown } = globalThis as unknown as { textForMarkdown(clipboard: unknown, kind: string): string }
    return textForMarkdown({ types: Object.keys(data), getData: (type: string) => data[type] ?? '' }, kind)
  }, [data, kind] as const)
const html = (text: string, kind?: FieldKind) => field({ 'text/plain': 'the plain text', 'text/html': text }, kind)

describe.skipIf(typeof browser === 'string')('a page as the Markdown of a field', () => {
  beforeAll(async () => void (await page()), 60_000)

  test('a word processor: headings, lists in lists, a table, a link, bold and italic; what it hides stays out', async () => {
    expect(await field(CLIPS['word: text, lists, table'].data)).toBe(
      ['# 1 Checkout', '', 'The basket is kept **21 days** after the *last* change, see [the contract](https://example.com/contract).', '', '1. A customer puts something in the basket.', '   1. It is counted.', '   2. It is priced.', '2. The customer pays.', '', '| Field | Rule |  |', '| --- | --- | --- |', '| Amount | at most 5,000 EUR | a \\| b |', '|  | more than 0 |  |', '', 'After the table.'].join('\n'),
    )
    expect(await field(CLIPS['word: tracked changes, a comment, hidden text, a footnote'].data)).toBe('A basket is kept 21 days[1].\n\nThe price is fixed at night.\n\n[1] As agreed in March.')
    expect(await field(CLIPS['google docs'].data)).toStartWith('## Checkout\n\nThe basket is kept **21 days** *after* ~~gone~~ code_like marked, see [the contract](https://example.com/contract)\n\n1. First\n   1. Inside the first\n2. Second\n\n| Field | Rule |')
    expect(await field(CLIPS['confluence cloud'].data)).toContain('- [x] Ask the bank\n- [ ] Write the text')
  })

  test('a spreadsheet: rows and columns are a table, one cell is its text, one column its lines', async () => {
    expect(await field(CLIPS['excel: hidden column and row, two lines in a cell, joined cells'].data)).toBe('| Field | Rule |\n| --- | --- |\n| Amount | more than 0, at most 5,000 |\n| Total for both |  |')
    expect(await field(CLIPS['excel: one cell'].data)).toBe('more than 0')
    expect((await field(CLIPS['excel: one column'].data)).split(/\r?\n/)).toHaveLength(2)
  })

  test('a chat and a mail: code is a block, an address of a mail program leads to the page itself', async () => {
    expect(await field(CLIPS.slack.data)).toBe('Two things **today** 🎉\n\n- First\n  - Inside the first\n- Second, see [the contract](https://example.com/contract)\n\n```\nlet a = 1\nlet b = 2\n```')
    expect(await field(CLIPS['outlook mail'].data)).toBe('Dear all,\n\nthe new terms are [here](https://example.com/terms?v=2) and [there](https://example.com/shop), write to help@acme.test.')
    expect(await html('<div>one</div><div>two</div><div><br></div><div><b>three</b></div>')).toBe('one\ntwo\n\n**three**')
  })

  test('a page that says no more than its plain text gives that text, with the broken lines of a PDF joined', async () => {
    expect(await html('<p>only words</p>')).toBe('the plain text')
    expect(await html('<img src="https://a.test/x.png" alt="A plan"><p> </p>')).toBe('the plain text')
    expect(await field(CLIPS['pdf: hard line ends'].data)).toStartWith('The basket is kept for twenty-one days after the last change. After that')
    expect(await field({ 'text/plain': '• one\r\n• two\r\n' })).toBe('- one\n- two')
  })

  test('a question to the agent is shown as it was typed: links, lists and tables, no signs around bold words', async () => {
    expect(await field(CLIPS['google docs'].data, 'question')).toStartWith('## Checkout\n\nThe basket is kept 21 days after ~~gone~~ code_like marked, see [the contract](https://example.com/contract)\n\n1. First')
    expect(await html('<p><b>bold</b> and <i>italic</i></p>', 'question')).toBe('the plain text')
  })

  test('a field where each line is one of its own gets no bullets, numbers, boxes, headings and bars', async () => {
    expect(await html('<h2>Rules</h2><ol><li>one<ul><li>two</li></ul></li></ol><ul><li><input type="checkbox" checked> three</li></ul><table><tr><td>a</td><td></td><td>b</td></tr></table>', 'lines')).toBe('Rules\none\ntwo\nthree\na | b')
    expect(await field({ 'text/plain': '- one\r\n\r\n2) two\r\n' }, 'lines')).toBe('one\ntwo')
    expect(await field({ 'text/plain': 'WHEN a THE SYSTEM SHALL b.' }, 'lines')).toBe('WHEN a THE SYSTEM SHALL b.')
  })

  test('code of a code editor is a block with its language; one line of it, and Markdown, are text', async () => {
    const vscode = (code: string, mode: string) => ({ 'text/plain': code, 'text/html': '<div style="font-family: Consolas, monospace"><div>x</div></div>', 'vscode-editor-data': JSON.stringify({ mode }) })
    expect(await field(vscode('if (a) {\r\n  b()\r\n}', 'typescript'))).toBe('```typescript\nif (a) {\n  b()\n}\n```\n')
    expect(await field(vscode('basket()', 'typescript'))).toBe('basket()')
    expect(await field(vscode('# a\n\n- b', 'markdown'))).toBe('# a\n\n- b')
    expect(await field(vscode('a\nb', 'plaintext'))).toBe('a\nb')
    expect(await field(vscode('a\nb', 'typescript'), 'lines')).toBe('a\nb')
  })

  for (const [name, given, written] of [
    ['formats that touch or hold each other', '<p><b>all <i>of</i> it</b> <i>x</i>y<b>z</b> <span style="font-weight:700">bo</span><span style="font-weight:700">ld</span><span style="font-weight:400">plain</span></p>', '**all** ***of*** **it** *x*y**z bold**plain'],
    ['bold words over two lines', '<p><b>first<br>second</b></p>', '**first**\n**second**'],
    ['the format that a style takes away', '<b style="font-weight:normal"><p>a <s>b</s></p></b>', 'a ~~b~~'],
    ['signs that would mean something', '<p>**not** [x](y) &amp;lt; <s>old</s> 5*3 https://a.test/x_*y*</p>', '\\*\\*not\\*\\* \\[x\\](y) \\&lt; ~~old~~ 5\\*3 https://a.test/x_*y*'],
    ['links', '<p><a href="https://a.test/">a.test</a> <a href="https://a.test/a b(1)">two [words]</a> <a href="javascript:alert(1)">bad</a> <a href="/wiki/x">here</a> <a href="mailto:x@acme.test">x@acme.test</a></p>', 'https://a.test/ [two (words)](https://a.test/a%20b%281%29) bad here x@acme.test'],
    ['a list that starts at 4, with code in an item', '<ol start="4"><li>a<pre>x\n  y</pre></li><li>b</li></ol>', '4. a\n\n```\nx\n  y\n```\n\n5. b'],
    ['a list right in a list', '<ul><li>a</li><ul><li>b</li><ol><li>c</li></ol></ul><li>d</li></ul>', '- a\n  - b\n    1. c\n- d'],
    ['a quote with a list', '<blockquote><p>q</p><ul><li>z</li></ul></blockquote>', '> q\n>\n> - z'],
    ['a heading that ends with a sign of its own', '<h2><b>What</b> is #</h2>', '## What is \\#'],
    ['paragraphs and lists in a cell, an empty row, a short row', '<table><tr><td><p>a</p><p>b</p></td><td><ul><li>x</li><li>y</li></ul></td></tr><tr><td></td><td></td></tr><tr><td>c</td></tr></table>', '| a b | • x • y |\n| --- | --- |\n| c |  |'],
  ] as const) test(name, async () => expect(await html(given)).toBe(written))

  test('nobody is mentioned by a paste, and what is drawn says what the page said', async () => {
    const id = '11111111-1111-4111-8111-111111111111'
    const written = await html(`<p>@[Eve](user:${id}) <b>x</b> 5 * 3 * 2 \`y\`</p>`)
    const [block] = parseCommentMarkdown(written)
    const parts = block?.type === 'paragraph' ? block.content : []
    expect(parts.some(({ type }) => type === 'mention')).toBe(false)
    expect(parts.map((part) => ('text' in part ? part.text : '')).join('')).toBe(`@[Eve](user:${id}) x 5 * 3 * 2 \`y\``)
  })
})
