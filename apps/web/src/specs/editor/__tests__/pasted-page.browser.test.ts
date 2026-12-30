/**
 * EDT-5: the page of another program, put right in the browser that reads it (`../pasted-page.ts`). What a whole clipboard of each program
 * comes to in a document is `specs-paste-programs.e2e.ts`; here are the corners of tables, lists and hidden text.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import type { ListAround, TidyPage } from '../pasted-page'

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
if (typeof browser === 'string') console.warn(`[pasted-page.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

let shared: Page | undefined
async function page(): Promise<Page> {
  if (shared) return shared
  const built = await Bun.build({ entrypoints: [join(import.meta.dir, '../pasted-page.ts')], format: 'esm', target: 'browser' })
  shared = await (browser as Browser).newPage()
  await shared.setContent('<p></p>')
  await shared.addScriptTag({ type: 'module', content: `${await built.outputs[0]!.text()}\n;globalThis.tidyPage = tidyPage\ndocument.body.dataset.ready = ''` })
  await shared.waitForSelector('body[data-ready]')
  return shared
}

const tidy = async (html: string, into: ListAround | 'table' = null): Promise<TidyPage> =>
  (await page()).evaluate(([html, into]) => (globalThis as unknown as { tidyPage(html: string, into: unknown): TidyPage }).tidyPage(html, into), [html, into] as const)
/** The rows of the only table, cell by cell. */
const rows = async (html: string): Promise<{ rows: string[][]; leftOut: boolean }> => {
  const { html: read, leftOut } = await tidy(html)
  return { leftOut, rows: await (await page()).evaluate((html) => {
    const box = document.createElement('div')
    box.innerHTML = html
    return Array.from(box.querySelectorAll('tr')).map(row => Array.from(row.children).map(cell => cell.textContent!.trim()))
  }, read) }
}

describe.skipIf(typeof browser === 'string')('the page of a paste', () => {
  beforeAll(async () => void (await page()), 60_000)

  test('lines that start with a box are tasks, as Word, a mail or our own copy in another browser have them; a box in the words is none', async () => {
    expect((await tidy('<p>Plan</p><p class=MsoNormal><span style="font-family:MS Gothic">☐</span> Ask the <b>bank</b></p>\n<p>☑ Write</p><p>☒&nbsp;Send</p><p>• not below it</p><p>End ☐</p>')).html).toBe('<p>Plan</p><ul><li><p><span style="font-family:MS Gothic">[ ] </span> Ask the <b>bank</b></p></li><li><p>[x] Write</p></li><li><p>[x] Send</p></li></ul>\n<p>• not below it</p><p>End ☐</p>')
    expect((await tidy('<p style="margin:0 0 0 0px">☐ 1. a</p><p style="margin:0 0 0 24px">• b</p><p style="margin:0 0 0 48px">☑ c</p><p style="margin-left:24px">2) d</p><p>◐ e</p>')).html).toBe('<ul><li><p>[ ] 1. a</p><ul><li><p>b</p><ul><li><p>[x] c</p></li></ul></li><li><p>2) d</p></li></ul></li><li><p>[ ] e</p></li></ul>')
    for (const same of ['<table><tbody><tr><td><p>☐ a</p></td></tr><tr><td>b</td></tr></tbody></table>x', '<p>✅ Done and dusted</p>']) expect((await tidy(same, 'table')).html).toBe(same)
    expect((await tidy('<ul><li><p>☐ a</p></li><li>☑</li><li>b</li></ul>')).html).toBe('<ul><li><p>[ ] a</p></li><li>[x] </li><li>b</li></ul>')
  })

  test('the space that a browser wrote beside a bold word is a space; one that somebody typed stays', async () => {
    const safari = (spaces = '&nbsp;') => `<span class="Apple-converted-space">${spaces}</span>`
    const read = async (html: string) => (await tidy(html)).html
    expect(await read(`<p>the${safari()}<b>basket</b>${safari('&nbsp; ')}is</p>`)).toBe('<p>the <b>basket</b>  is</p>')
    expect(await read('<p>the<span>&nbsp;</span><b>basket</b><span> </span>is</p>')).toBe('<p>the <b>basket</b><span> </span>is</p>')
    // between a number and its unit, in a text or in an element that says more than that
    for (const html of ['<p>21&nbsp;days</p>', '<p>21<span lang="en">&nbsp;</span>days</p>', '<p>21<span>&nbsp;days</span></p>']) expect(await read(html)).toBe(html)
    // a plan of ours, copied in Safari for another page: the point whose words begin with another form is a point
    const line = 'font-size: medium; white-space: normal; color: rgb(0, 0, 0);'
    expect(await read(`<p style="${line} margin: 0px;">☐ 1. a</p><p style="${line} margin: 0px 0px 0px 24px;">•${safari()}<i>Requirements: 1.1</i></p>`)).toBe('<ul><li><p>[ ] 1. a</p><ul><li><p><i>Requirements: 1.1</i></p></li></ul></li></ul>')
  })

  describe('the style sheet of the page', () => {
    const sheet = (css: string, body: string) => `<html><head><meta name=ProgId content=Excel.Sheet><style>\n<!--${css}-->\n</style></head><body>${body}</body></html>`
    test('what a class says is written on the words, also hidden; what the words say themselves counts more', async () => {
      const css = `@page {margin:1in;} td {font-weight:400;color:black;mso-x:"\\.";text-align:general;} .b {font:700 11.0pt Calibri;} .i{font-style:italic} .s{text-decoration:line-through} .r{text-align:right} .h{display:none} a:hover{font-weight:700} p::before{font-weight:700}`
      expect((await tidy(sheet(css, '<table><tr><td>A</td><td>B</td></tr><tr><td class=b>x</td><td class="b i s r" style=\'height:15.0pt;mso-y:1\'>y</td></tr><tr class=h><td>z</td><td>1</td></tr></table><p class="b" style="font-weight:normal">n</p>')))).toEqual({
        leftOut: true,
        html: '<table><tbody><tr><td style="">A</td><td style="">B</td></tr><tr><td class="b" style="font-weight:400;font-weight:700;font-style:normal;">x</td><td class="b i s r" style="font-weight:400;font-weight:700;font-style:normal;font-style:italic;text-decoration:line-through;text-align:right;height:15.0pt;mso-y:1">y</td></tr></tbody></table><p class="b" style="font-weight:700;font-style:normal;font-weight:normal">n</p>',
      })
      // nothing that is no style sheet stops a paste, and a sheet of a whole book is read at once
      for (const css of ['', '}{', '@import url(https://x.test/a.css);', 'p{', '<style>', ':is({font-weight:700}']) expect((await tidy(sheet(css, '<p>a</p>'))).html).toBe('<p>a</p>')
      const from = performance.now()
      await tidy(sheet(Array.from({ length: 600 }, (_, i) => `.c${i}{font-weight:700}`).join(''), Array.from({ length: 10_000 }, (_, i) => `<p class=c${i % 600}>a</p>`).join('')))
      expect(performance.now() - from).toBeLessThan(5_000)
    })
    test('a heading and the first row of a table are bold by themselves: the bold that a program put on them is not written; ours stay', async () => {
      const bold = '<h2 style="x:1;font-weight:bold;color:red"><b>Pay <i>now</i></b></h2><table><tbody><tr><td><p><strong>Field</strong></p></td></tr><tr><td><b>a</b></td></tr><tr><td><table><tbody><tr><th><b>In</b></th></tr></tbody></table></td></tr></tbody></table><p><b>c</b></p>'
      expect((await tidy(bold)).html).toBe('<h2 style="x:1;color:red">Pay <i>now</i></h2><table><tbody><tr><td><p>Field</p></td></tr><tr><td><b>a</b></td></tr><tr><td><table><tbody><tr><th>In</th></tr></tbody></table></td></tr></tbody></table><p><b>c</b></p>')
      const ours = bold.replace('<h2', '<h2 data-pm-slice="0 0 []"')
      expect((await tidy(ours)).html).toBe(ours)
      // cells put into the cells of a table are no first row
      expect((await tidy('<table><tbody><tr><td><b>a</b></td></tr></tbody></table>', 'table')).html).toContain('<b>a</b>')
    })
  })

  describe('tables', () => {
    test('a joined cell leaves its place empty in the rows and columns it covered, so each value stays below its heading', async () => {
      expect(await rows('<table><tr><th>Field</th><th>Rule</th><th>Note</th></tr><tr><td rowspan="3">Amount</td><td>more than 0</td><td>a</td></tr><tr><td>at most 5,000</td><td>b</td></tr><tr><td colspan="2">whole cents</td></tr><tr><td>Name</td><td>any</td><td></td></tr></table>')).toEqual({
        leftOut: false,
        rows: [['Field', 'Rule', 'Note'], ['Amount', 'more than 0', 'a'], ['', 'at most 5,000', 'b'], ['', 'whole cents', ''], ['Name', 'any', '']],
      })
    })

    test('a joined cell that covers the same places in every row makes no empty columns; a table without joined cells stays as it is', async () => {
      expect((await rows('<table><tr><td colspan="4">Title</td><td>x</td></tr><tr><td colspan="4">Text</td><td>y</td></tr></table>')).rows).toEqual([['Title', 'x'], ['Text', 'y']])
      const plain = '<table><tbody><tr><th>A</th><th>B</th></tr><tr><td>1</td></tr></tbody></table>'
      expect((await tidy(plain)).html).toBe(plain)
    })

    test('hidden columns go with their cells, also below a joined cell; hidden rows go; the shown part of a joined cell stays', async () => {
      const sheet = '<table><col width=64><col width=0 style="display:none;mso-width-source:userset"><col width=64><tr><td colspan=3>Prices</td></tr><tr><td>Shoe</td><td style="display:none">cost 12</td><td>40</td></tr><tr style="display:none"><td>Old shoe</td><td style="display:none">cost 9</td><td>30</td></tr><tr><td>Hat</td><td style="display:none">cost 3</td><td>10</td></tr></table>'
      expect(await rows(sheet)).toEqual({ leftOut: true, rows: [['Prices', ''], ['Shoe', '40'], ['Hat', '10']] })
      // the first row of a joined cell is hidden: its text stands in the first row that is shown
      expect(await rows('<table><tr style="display:none"><td rowspan=2>Amount</td><td>old</td></tr><tr><td>new</td></tr></table><p>x</p>')).toEqual({ leftOut: true, rows: [['Amount', 'new']] })
      // `span` counts for several columns, and what is hidden without words is not said
      expect(await rows('<table><col span=2><col span=2 hidden><tr><td>a</td><td>b</td><td></td><td></td></tr><tr><td>c</td><td>d</td><td></td><td></td></tr></table>')).toEqual({ leftOut: false, rows: [['a', 'b'], ['c', 'd']] })
    })

    test('a table in a cell of another stays with its own rows', async () => {
      const { html } = await tidy('<table><tr><td rowspan="2">A</td><td><table><tr><td>x</td><td>y</td></tr></table></td></tr><tr><td>B</td></tr></table>')
      expect(html.replace(/<\/?tbody>/g, '')).toBe('<table><tr><td>A</td><td><table><tr><td>x</td><td>y</td></tr></table></td></tr><tr><td></td><td>B</td></tr></table>')
    })

    test('a table of ten thousand rows takes no time, and one with absurd joined cells is left alone', async () => {
      const from = performance.now()
      const { rows: read } = await rows(`<table>${'<tr><td rowspan="1">a</td><td colspan="2">b</td></tr>'.repeat(10_000)}<tr><td>1</td><td>2</td><td>3</td></tr></table>`)
      expect([read.length, read[0]]).toEqual([10_001, ['a', 'b', '']])
      const absurd = `<table>${'<tr><td colspan="1000" rowspan="1000">a</td><td>b</td></tr>'.repeat(200)}</table>`
      expect((await tidy(absurd)).html).toContain('<td colspan="1000" rowspan="1000">a</td><td>b</td>')
      expect(performance.now() - from).toBeLessThan(5_000)
    })

    test('one cell is its text, one column a paragraph for each row; in a list its items; in a table, and beside other text, it stays a table', async () => {
      const cell = '<table><tr><td class="x">more than 0</td></tr></table>'
      const column = '<table><tr><td>One</td></tr><tr><td></td></tr><tr><td>Two<br>lines</td></tr></table>'
      const plain = async (html: string, into: ListAround | 'table' = null) => (await tidy(html, into)).html.replace(/ (?:class|style)="[^"]*"|<\/?tbody>/g, '')
      expect(await plain(cell)).toBe('<p>more than 0</p>')
      expect(await plain(column)).toBe('<p>One</p><p>Two<br>lines</p>')
      expect(await plain(column, 'ol')).toBe('<ol><li><p>One</p></li><li><p>Two<br>lines</p></li></ol>')
      expect(await plain(cell, 'ol')).toBe('<p>more than 0</p>')
      expect(await plain('<table><tr><td><h3>Box</h3><p>of Word</p></td></tr></table>')).toBe('<h3>Box</h3><p>of Word</p>')
      for (const html of [`<p>Text</p>${cell}`, '<table><tr><td>One</td></tr><tr><td>Two</td><td>3</td></tr></table>', '<table data-pm-slice="0 0 []"><tr><td>ours</td></tr></table>']) expect(await plain(html)).toContain('<table')
      expect(await plain(column, 'table')).toContain('<table')
    })

    test('several points in a cell stay apart; one alone has no bullet', async () => {
      const { html } = await tidy('<table><tr><td><ul><li>one</li><li><p>two</p></li></ul></td><td><ul><li>alone</li></ul></td></tr></table>')
      expect(html).toContain('<li>• one</li><li><p>• two</p></li>')
      expect(html).toContain('<li>alone</li>')
    })
  })

  describe('what the program hides', () => {
    test('hidden text, comments and deleted words go and are said; what holds no words, or is a field of Word, is not said', async () => {
      const read = async (html: string) => {
        const { html: read, leftOut } = await tidy(html)
        return [read, leftOut]
      }
      expect(await read('<p>Kept<span style="DISPLAY: none">secret</span></p>')).toEqual(['<p>Kept</p>', true])
      expect(await read("<p>Kept<span style='mso-hide:all'>secret</span></p>")).toEqual(['<p>Kept</p>', true])
      expect(await read('<p>Kept<b hidden>secret</b></p>')).toEqual(['<p>Kept</p>', true])
      expect(await read('<p>14<del cite="mailto:a" datetime="2026-12-20T10:00">15</del><ins datetime="2026-12-20T10:00">16</ins></p>')).toEqual(['<p>14<ins datetime="2026-12-20T10:00">16</ins></p>', true])
      expect(await read('<p>Kept<span style="display:none">&nbsp;</span></p>')).toEqual(['<p>Kept</p>', false])
      expect(await read("<p class=\"MsoToc1\">Kept<span style='display:none;mso-hide:screen'> PAGEREF _Toc1 \\h </span></p>")).toEqual(['<p class="MsoToc1">Kept</p>', false])
      // struck text that is not a tracked change, and an element that only looks like a hidden one
      for (const html of ['<p><del>struck</del></p>', '<p><span style="display:inline-block">shown</span></p>', '<p title="display:none">shown</p>']) expect(await read(html)).toEqual([html, false])
    })
  })

  describe('lists that follow each other with a depth', () => {
    const item = (level: number, text: string, tag = 'ol', start = 1) => `<div class="ListContainerWrapper"><${tag} start="${start}"><li data-aria-level="${level}"><p>${text}</p></li></${tag}></div>`
    const plain = async (html: string) => (await tidy(html)).html.replace(/ data-aria-level="\d"/g, '')

    test('they are one list with the deeper ones in it, whichever kind each is', async () => {
      expect(await plain(item(1, 'a') + item(2, 'b') + item(3, 'c', 'ul') + item(2, 'd', 'ol', 2) + item(1, 'e', 'ol', 2))).toBe(
        '<ol><li><p>a</p><ol><li><p>b</p><ul><li><p>c</p></li></ul></li><li><p>d</p></li></ol></li><li><p>e</p></li></ol>',
      )
    })

    test('a list that starts deeper than it ends, or at another number, and one of another kind at the same depth', async () => {
      expect(await plain(item(3, 'deep') + item(1, 'up'))).toBe('<ol><li><p>deep</p></li></ol><ol><li><p>up</p></li></ol>')
      expect(await plain(item(1, 'four', 'ol', 4) + item(1, 'five', 'ol', 5))).toBe('<ol start="4"><li><p>four</p></li><li><p>five</p></li></ol>')
      expect(await plain(item(1, 'a') + item(1, 'b', 'ul'))).toBe('<ol><li><p>a</p></li></ol><ul><li><p>b</p></li></ul>')
    })

    test('text between them keeps them apart, and lists without a depth stay as they are', async () => {
      expect(await plain(`${item(1, 'a')}<p>between</p>${item(1, 'b', 'ol', 2)}`)).toBe(`${item(1, 'a')}<p>between</p>${item(1, 'b', 'ol', 2)}`.replace(/ data-aria-level="\d"/g, ''))
      const own = '<ol><li>a<ol><li>b</li></ol></li></ol><ol><li>c</li></ol>'
      expect(await plain(own)).toBe(own)
    })
  })

  test('what a page only draws: quotation marks, the terms of a list, a formula; and nothing of it runs or is fetched', async () => {
    const requests: string[] = []
    const at = await page()
    at.on('request', request => requests.push(request.url()))
    const { html } = await tidy('<p><q>Yes</q> <q>“so”</q></p><dl><dt>Basket</dt><dd>What is bought</dd></dl><p><math alttext="{\\displaystyle x^{2}}"><mi>x</mi></math></p><img src="https://example.com/a.png" onerror="document.title = \'ran\'"><script>document.title = "ran"</script>')
    expect(html).toContain('<p>“Yes” <q>“so”</q></p><dl><p><strong>Basket</strong></p><dd>What is bought</dd></dl><p><code>x^{2}</code></p>')
    await at.waitForTimeout(100)
    expect([requests, await at.title()]).toEqual([[], ''])
  })

  test('cells without their table, and text without tags, are left to the editor', async () => {
    for (const html of ['<td>a</td><td>b</td>', "<meta charset='utf-8'><tr><td colspan=2>a</td></tr>", 'plain']) expect(await tidy(html)).toEqual({ html, leftOut: false })
  })
})
