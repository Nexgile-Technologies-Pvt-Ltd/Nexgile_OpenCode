/**
 * EDT-5: what another program gets of a copied part of a document (`../copied-page.ts`), made in the browser, and how our own editor and the
 * fields read it back from there (`../pasted-page.ts`, `../page-markdown.ts`). The whole way with the keyboard is `specs-copy-out.e2e.ts`.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import type { CopiedPage } from '../copied-page'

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
if (typeof browser === 'string') console.warn(`[copied-page.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

let shared: Page | undefined
async function page(): Promise<Page> {
  if (shared) return shared
  shared = await (browser as Browser).newPage()
  await shared.setContent('<p></p>')
  for (const [file, name] of [['copied-page', 'copiedPage'], ['page-markdown', 'markdownOfPage']] as const) {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, `../${file}.ts`)], format: 'esm', target: 'browser' })
    await shared.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;globalThis.${name} = ${name}\ndocument.body.dataset.${name.toLowerCase()} = ''` })
    await shared.waitForSelector(`body[data-${name.toLowerCase()}]`)
  }
  return shared
}

/** Links lead to `https://app.test/…`; one that starts with `gone` leads nowhere. */
const copied = async (raw: string, numbers: number[] = []): Promise<CopiedPage> =>
  (await page()).evaluate(([raw, numbers]) => (globalThis as unknown as { copiedPage(raw: string, from: unknown): CopiedPage }).copiedPage(raw, {
    numbers,
    addressOf: (href: string) => (href.startsWith('gone') ? null : new URL(href, 'https://app.test/').href),
    picture: (words: string) => (words ? `Picture: ${words}` : 'Picture'),
    optional: 'optional',
    groups: ',',
  }), [raw, numbers] as const)
/** The copy, pasted into a field that takes Markdown. */
const inField = async (html: string): Promise<string | null> => (await page()).evaluate((html) => (globalThis as unknown as { markdownOfPage(html: string, kind: string): string | null }).markdownOfPage(html, 'markdown'), html)

const PLAN = '<h1 data-pm-slice="0 0 []">Plan</h1><ul data-type="spec-task-list"><li data-state=" " data-optional="false" data-id="1" data-indent="" data-type="spec-task">Set up the <strong>basket</strong></li><li data-marker="-" data-indent="  " data-type="spec-line">Make the table</li><li data-key="Requirements" data-value="1.1, 1.2" data-indent="  " data-type="spec-meta">Requirements: 1.1, 1.2</li><li data-state="x" data-optional="false" data-id="2" data-indent="" data-type="spec-task">Merge</li><li data-state="-" data-optional="true" data-id="2.1" data-indent="  " data-type="spec-task">Write a test</li><li data-marker="2." data-indent="    " data-type="spec-line">second</li></ul>'

describe.skipIf(typeof browser === 'string')('a part of a document in another program', () => {
  beforeAll(async () => void (await page()), 60_000)

  test('a plan: each task has its box and its number, and what stands under it is indented', async () => {
    const { html, text } = await copied(PLAN)
    expect(html).toBe('<h1>Plan</h1><p style="margin:0 0 0 0px">☐ 1. Set up the <strong>basket</strong></p><p style="margin:0 0 0 24px">• Make the table</p><p style="margin:0 0 0 24px">• <i>Requirements: 1.1, 1.2</i></p><p style="margin:0 0 0 0px">☑ 2. Merge</p><p style="margin:0 0 0 24px">◐ 2.1 Write a test (optional)</p><p style="margin:0 0 0 48px">2. second</p>')
    expect(text).toBe('Plan\n\n- [ ] 1. Set up the basket\n  - Make the table\n  - Requirements: 1.1, 1.2\n- [x] 2. Merge\n  - [-] 2.1 Write a test (optional)\n    2. second')
    expect(await inField(html)).toBe('# Plan\n\n- [ ] 1. Set up the **basket**\n  - Make the table\n  - *Requirements: 1.1, 1.2*\n- [x] 2. Merge\n  - [ ] 2.1 Write a test (optional)\n    - 2. second')
  })

  test('a list that starts in its middle keeps its numbers, also of the lists around it', async () => {
    const { html, text } = await copied('<ol data-pm-slice="3 3 []"><li><p>third</p></li><li><p>fourth</p><ul><li><p>point</p></li></ul></li></ol><p>End</p>', [3])
    expect(html).toBe('<ol start="3"><li><p>third</p></li><li><p>fourth</p><ul><li><p>point</p></li></ul></li></ol><p>End</p>')
    expect(text).toBe('3. third\n4. fourth\n   - point\n\nEnd')
    const inner = await copied('<ol data-pm-slice="5 3 []"><li><ol><li><p>b</p></li></ol></li><li><p>next</p></li></ol>', [4, 2])
    expect(inner.html).toBe('<ol start="4"><li><ol start="2"><li><p>b</p></li></ol></li><li><p>next</p></li></ol>')
    // the part of one item is its words, without a number
    expect(await copied('<p data-pm-slice="1 1 [&quot;orderedList&quot;,{&quot;start&quot;:1},&quot;listItem&quot;,null]">some <strong>words</strong></p>', [3])).toEqual({ html: '<p>some <strong>words</strong></p>', text: 'some words' })
    // a struck word without its line would say the opposite
    expect((await copied('<p data-pm-slice="1 1 []">SHALL <s>keep </s><s><strong>it</strong></s> go</p>')).text).toBe('SHALL ~~keep~~ ~~it~~ go')
    expect(await copied('<p data-pm-slice="1 1 []"><ins data-suggestion-id="a" class="x">new</ins> <del data-suggestion-id="b">old</del></p>')).toEqual({ html: '<p>new old</p>', text: 'new old' })
  })

  test('a table has lines and its alignment; its plain text has a tab between the cells', async () => {
    const { html, text } = await copied('<table data-type="spec-table" data-pm-slice="0 0 []"><tbody><tr><th>Field</th><th data-align="right">Rule</th></tr><tr><td>Amount</td><td data-align="right">more than <strong>0</strong><br>cents</td></tr></tbody></table>')
    expect(html).toMatch(/<table border="1" [^>]*style="border-collapse:collapse">/)
    expect(html).toMatch(/<th [^>]*style="border:[^"]*text-align:right;font-weight:bold[^"]*" align="right">Rule<\/th>/)
    expect(html).toMatch(/<td [^>]*style="border:[^"]*text-align:left[^"]*">Amount<\/td>/)
    expect(text).toBe('Field\tRule\nAmount\tmore than 0 cents')
    expect(await inField(html)).toBe('| Field | Rule |\n| --- | --- |\n| Amount | more than **0** cents |')
  })

  test('a table says to a spreadsheet which cell is a text, so none of them changes or runs; a program for letters and a document of ours see the same words', async () => {
    const cells = ['00123', '1-2', '1E5', '4.50', '1,200', '=HYPERLINK("https://example.com","x")', 'a<br>b', '<strong>7</strong>', '']
    const { html, text } = await copied(`<table data-type="spec-table" data-pm-slice="0 0 []"><tbody>${['<th>Value</th>', ...cells.map((cell) => `<td>${cell}</td>`)].map((cell) => `<tr>${cell}</tr>`).join('')}</tbody></table>`)
    // Excel reads `x:` only where the page says whose names they are
    expect(html).toStartWith('<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body><table ')
    const said = Array.from(html.matchAll(/<t[hd]([^>]*)>(.*?)<\/t[hd]>/g), ([, attributes, words]) => [words!, /x:str/.test(attributes!) ? 'text' : /x:num="([^"]*)"/.exec(attributes!)?.[1] ?? 'as before', /mso-number-format:'([^']*)'/.exec(attributes!)?.[1] ?? ''])
    expect(said).toEqual([
      ['Value', 'text', '\\@'], ['00123', 'text', '\\@'], ['1-2', 'text', '\\@'], ['1E5', 'text', '\\@'],
      ['4.50', '4.50', '0\\.00'], ['1,200', '1200', '\\#\\,\\#\\#0'], ['=HYPERLINK("https://example.com","x")', 'text', '\\@'],
      ['a<br style="mso-data-placement:same-cell">b', 'text', '\\@'], ['<strong>7</strong>', '7', '0'], ['', 'as before', ''],
    ])
    expect(text).toBe('Value\n00123\n1-2\n1E5\n4.50\n1,200\n=HYPERLINK("https://example.com","x")\na b\n7\n')
  })

  test('a link leads where it does here, or is its words; a picture that needs a sign-in is a link; marked text has its colour; a line break is one', async () => {
    const { html, text } = await copied('<p data-pm-slice="0 0 []">See <a target="_blank" rel="nofollow" href="design.md#x">the design</a>, <a href="gone.md">old</a>, <a href="https://example.com/a">there</a> <mark class="spec-highlight">now</mark></p><blockquote><p>[!NOTE]\nA quote</p></blockquote><p><img src="/api/v1/orgs/o/attachments/a" alt="The basket"><img src="/api/v1/orgs/o/attachments/b"><img src="https://example.com/p.png" alt="p"></p><div data-href="/api/v1/orgs/o/attachments/c" data-label="Demo" data-type="spec-embed">Demo</div>')
    expect(html).toBe('<p>See <a href="https://app.test/design.md#x">the design</a>, old, <a href="https://example.com/a">there</a> <span style="background-color:#fff2a8">now</span></p><blockquote><p>[!NOTE]<br>A quote</p></blockquote><p><a href="https://app.test/api/v1/orgs/o/attachments/a">Picture: The basket</a><a href="https://app.test/api/v1/orgs/o/attachments/b">Picture</a><img src="https://example.com/p.png" alt="p"></p><p><a href="https://app.test/api/v1/orgs/o/attachments/c">Demo</a></p>')
    expect(text).toBe('See the design, old, there now\n\n[!NOTE]\nA quote\n\nPicture: The basketPicturep\n\nDemo')
  })

  test('a block of code keeps its lines and its language, and nothing of ours is in the page', async () => {
    const { html, text } = await copied('<pre data-info="sql title=x" data-type="spec-code" data-pm-slice="0 0 []"><code>select 1;\n  select 2;</code></pre><ul data-type="spec-task-list"><li data-state="~" data-id="1" data-indent="" data-type="spec-task">a</li><pre data-info="ts" data-type="spec-code"><code>let a</code></pre></ul>')
    expect(html).toBe('<pre><code class="language-sql">select 1;\n  select 2;</code></pre><p style="margin:0 0 0 0px">◐ 1. a</p><pre style="margin:0 0 0 0px"><code class="language-ts">let a</code></pre>')
    expect(text).toBe('select 1;\n  select 2;\n\n- [-] 1. a\n\nlet a')
  })

  test('a book of 200 pages is copied at once', async () => {
    const raw = `<h1 data-pm-slice="0 0 []">Book</h1>${PLAN.repeat(1_500)}${`<table data-type="spec-table"><tbody>${'<tr><td>a</td><td>b</td></tr>'.repeat(40)}</tbody></table><ol>${'<li><p>WHEN a THE SYSTEM SHALL b\nc.</p></li>'.repeat(30)}</ol>`.repeat(100)}`
    const from = performance.now()
    const { text } = await copied(raw)
    expect(performance.now() - from).toBeLessThan(5_000)
    expect(text.length).toBeGreaterThan(200_000)
  })
})
