/**
 * DRD-4: web pages and Confluence pages to Markdown (`html.ts`): tables, struck-through and hidden text, tasks,
 * macros of exported pages and of the storage format, links, code, damaged and very large pages, and that nothing is
 * loaded. `ingest-worker.test.ts` and `extract-service.test.ts` convert the fixtures in the child process and the service.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import TurndownService from 'turndown'
import { convertHtml } from '../html.ts'
import { parseHtml } from '../html-dom.ts'
import { writeMarkdown } from '../markdown-writer.ts'

const fixture = (name: string) => readFileSync(join(import.meta.dir, 'fixtures', name), 'utf8')
const textOf = (html: string) => convertHtml(html).markdown
const notesOf = (html: string) => Object.fromEntries(convertHtml(html).notes.map((n) => [n.code, n.places.length > 0 ? n.places : n.count]))
/** A Markdown table, written with one space around each cell. */
const table = (...rows: string[]) => [rows[0]!, `|${' --- |'.repeat(rows[0]!.split(/(?<!\\)\|/).length - 2)}`, ...rows.slice(1)].join('\n')
const macro = (name: string, inside = '') => `<ac:structured-macro ac:name="${name}">${inside}</ac:structured-macro>`
const setting = (name: string, value: string) => `<ac:parameter ac:name="${name}">${value}</ac:parameter>`

test('a plain page reads as before', () => {
  expect(convertHtml(fixture('glossary.html'))).toEqual({ markdown: '# Glossary\n## Workspace\n\nA **workspace** is a cloud computer that runs agents.', notes: [] })
})

describe('tables', () => {
  test('a table without a heading row uses its first row; cells of several lines, a pipe and an empty cell', () => {
    expect(textOf('<table><tr><td>Country</td><td>Rule</td></tr><tr><td>Norway</td><td><p>14 days</p><ul><li>with | receipts</li><li>by mail</li></ul></td></tr><tr><td>Iceland</td><td></td></tr></table>')).toBe(
      table('| Country | Rule |', '| Norway | 14 days / • with \\| receipts / • by mail |', '| Iceland |  |'),
    )
  })

  test('a cell over two rows and one over two columns show their value in each; rowspan 0 reaches the last row', () => {
    expect(textOf('<table><tr><th>Region</th><th>Country</th><th>Days</th></tr><tr><td rowspan="2">Nordics</td><td>Norway</td><td>14</td></tr><tr><td>Iceland</td><td>21</td></tr><tr><td>South</td><td colspan="2">not decided</td></tr></table>')).toBe(
      table('| Region | Country | Days |', '| Nordics | Norway | 14 |', '| Nordics | Iceland | 21 |', '| South | not decided | not decided |'),
    )
    expect(textOf('<table><tr><th>A</th><th>B</th></tr><tr><td rowspan="0">all</td><td>1</td></tr><tr><td>2</td></tr><tr><td>3</td></tr></table>')).toBe(table('| A | B |', '| all | 1 |', '| all | 2 |', '| all | 3 |'))
  })

  test('colspan="100" for the whole width adds no columns', () => {
    expect(textOf('<table><tr><td colspan="100">Limits</td></tr><tr><td>Norway</td><td>14</td></tr></table>')).toBe(table('| Limits | Limits |', '| Norway | 14 |'))
  })

  test('a table in a cell, a caption, and a foot that the page writes before the body', () => {
    expect(textOf('<table><tr><th>Port</th><th>Fees</th></tr><tr><td>Oslo</td><td>see <table><tr><td>Small</td><td>5</td></tr><tr><td>Large</td><td>9</td></tr></table></td></tr></table>')).toBe(
      `${table('| Port | Fees |', '| Oslo | see |')}\n\nTable inside row 2:\n\n${table('| Small | 5 |', '| Large | 9 |')}`,
    )
    expect(textOf('<table><caption>Fees of <b>2026</b></caption><thead><tr><th>Port</th><th>Fee</th></tr></thead><tfoot><tr><td>All</td><td>14</td></tr></tfoot><tbody><tr><td>Oslo</td><td>14</td></tr></tbody></table>')).toBe(
      `Fees of **2026**\n\n${table('| Port | Fee |', '| Oslo | 14 |', '| All | 14 |')}`,
    )
  })
})

describe('struck-through and inserted text', () => {
  test('every way to strike text through is marked, and counted once for each passage', () => {
    expect(convertHtml(fixture('struck.html')).notes).toEqual([{ code: 'struck_text', count: 4, places: [] }])
    const styles = ['text-decoration: line-through', 'color:red; TEXT-DECORATION : underline Line-Through red', 'text-decoration-line:line-through']
    for (const style of styles) expect(textOf(`<p>a <span style="${style}">old</span> b</p>`)).toBe('a ~~old~~ (removed) b')
    for (const style of ['text-decoration: underline', 'text-decoration: line-through; text-decoration: none', 'content: "line-through"']) expect(textOf(`<p>a <span style="${style}">old</span> b</p>`)).toBe('a old b')
    expect(textOf('<p>a <ins>new</ins> b</p>')).toBe('a new b')
  })

  test('struck inside struck is one passage; an empty one is none; the marks stand outside bold text and inside a link', () => {
    expect(textOf('<p><del>one <s>two</s></del> <s> </s><b><s>three</s></b> <a href="https://a.example/"><s>four</s></a></p>')).toBe('~~one two~~ (removed) **~~three~~ (removed)** [~~four~~ (removed)](https://a.example/)')
    expect(notesOf('<p><del>one <s>two</s></del> <s> </s></p>')).toEqual({ struck_text: 1 })
  })

  test('a struck list, table row or block marks each paragraph, item and cell of its own', () => {
    expect(textOf('<del><p>first</p>between<p>second <b>half</b></p></del>')).toBe('~~first~~ (removed)\n\n~~between~~ (removed)\n\n~~second **half**~~ (removed)')
    expect(textOf('<table><tr><th>Country</th><th>Days</th></tr><tr style="text-decoration:line-through"><td>Norway</td><td>14</td></tr><tr><td>Iceland</td><td>21</td></tr></table>')).toBe(
      table('| Country | Days |', '| ~~Norway~~ (removed) | ~~14~~ (removed) |', '| Iceland | 21 |'),
    )
  })

  test('a file cannot write the marks itself', () => {
    expect(textOf('<p>\uFDD0x\uFDD1 &#xFDD0;y&#64977;</p>')).toBe('x y')
  })
})

describe('what nobody sees', () => {
  test('hidden, aria-hidden and display:none are left out with what they hold, each counted once', () => {
    const page = '<p hidden>one</p><div style="color: red; Display : None !important">two <p style="display:none">three</p></div><span aria-hidden="TRUE">four</span><p style="display:/**/none">five</p><p>seen</p>'
    expect(convertHtml(page)).toEqual({ markdown: 'seen', notes: [{ code: 'hidden_text', count: 4, places: [] }] })
  })

  test('a hidden icon, a hidden field and what is shown after all do not count', () => {
    expect(convertHtml('<p><span aria-hidden="true"><svg></svg>→</span><input type="hidden" value="secret"><b aria-hidden="false">a</b><i style="display:none;display:inline">b</i></p>')).toEqual({ markdown: '**a**_b_', notes: [] })
  })

  test('scripts, styles, frames, comments and event handlers never reach the text', () => {
    expect(convertHtml('<head><title>t</title><style>p{color:red}</style></head><p onclick="steal()">a</p><script>steal()</script><noscript>turn on scripts</noscript><template><p>copy</p></template><iframe src="https://a.example/">frame</iframe><!-- secret --><svg><style>x{}</style><script>steal()</script></svg>')).toEqual({ markdown: 'a', notes: [] })
  })

  test('a page that is hidden as a whole has no text and says why', () => {
    expect(convertHtml('<body><main hidden><p>Everything</p></main></body>')).toEqual({ markdown: '', notes: [{ code: 'hidden_text', count: 1, places: [] }] })
  })

  test('what is moved out of the page, and what is cut to nothing', () => {
    for (const style of ['position:absolute;left:-9999px', 'position:fixed; top: -5000px', 'text-indent:-9999px', 'clip:rect(0,0,0,0);position:absolute']) expect([style, textOf(`<p>seen</p><p style="${style}">away</p>`)]).toEqual([style, 'seen'])
    // a part of a website that opens with a click, and a word that is only moved a little
    for (const style of ['max-height:0;overflow:hidden', 'position:absolute;left:-4px', 'opacity:0.4', 'text-indent:-18pt']) expect([style, textOf(`<p>seen</p><p style="${style}">there</p>`)]).toEqual([style, 'seen\n\nthere'])
  })

  test('a website can hide with a class what opens with a click: its words stay', () => {
    const page = (css: string) => `<html><head><style>${css}</style></head><body><p class="x">words</p></body></html>`
    for (const css of ['.x{display:none}', '.x{visibility:hidden}', '.x{opacity:0}', '.x{font-size:0}', 'body{display:none}', 'body{opacity:0}']) expect([css, textOf(page(css))]).toEqual([css, 'words'])
    expect(convertHtml('<body style="display:none"><p>A program shows it.</p></body>').markdown).toBe('A program shows it.')
  })
})

describe('the styles of a page that change what its words say', () => {
  const styled = (css: string, body: string) => textOf(`<html><head><style>${css}</style></head><body>${body}</body></html>`)
  test('struck, above the line and below it by a class, as programs export a document', () => {
    const css = '.c1{color:#000;text-decoration:line-through;vertical-align:baseline}.c2{vertical-align:super}.c3{vertical-align:sub}.c4{text-decoration:none}'
    expect(styled(css, '<p><span class="c4">Price </span><span class="c1">14 EUR</span><span class="c4"> 12 EUR, 10</span><span class="c2">-3</span><span> m</span><span class="c2">2</span></p>')).toBe(`Price ${textOf('<del>14 EUR</del>')} 12 EUR, 10^-3 m^2`)
    expect(styled('td.old > span{text-decoration:line-through}', '<table><tr><th>a</th></tr><tr><td class="old"><span>14</span></td></tr></table>')).toContain(textOf('<del>14</del>'))
    // an element says more than a sheet, and a cell or a picture stands on the line
    expect(styled('.c2{vertical-align:super}', '<p>10<span class="c2" style="vertical-align:baseline">3</span></p>')).toBe('103')
    expect(styled('td{vertical-align:super}', '<table><tr><th>a</th></tr><tr><td>14</td></tr></table>')).toContain('| 14 |')
  })
  test('the ends of lines that people see', () => {
    // two spaces at the end of a line are its end in Markdown
    const textOf = (html: string) => convertHtml(html).markdown.replace(/ +$/gm, '')
    expect(textOf('<div style="white-space:pre-wrap">one\ntwo\n\nthree\n</div>')).toBe('one\ntwo\n\nthree')
    expect(textOf('<style>.m{white-space:pre-line}</style><div class="m"><span>one\ntwo</span></div><div>three\nfour</div>')).toBe('one\ntwo\n\nthree four')
    expect(textOf('<div style="white-space:pre-wrap"><p style="white-space:normal">one\ntwo</p>\n<p>three</p>\n</div>')).toBe('one two\n\nthree')
    expect(textOf('<div style="white-space:nowrap">one\ntwo</div>')).toBe('one two')
  })
  test('the letters and the Roman numbers of a list, to which other places point', () => {
    expect(textOf('<ol type="a"><li>one</li><li>two</li></ol>')).toBe('a. one\n\nb. two')
    expect(textOf('<ol type="I" start="3"><li>one</li><li>two</li></ol>')).toBe('III. one\n\nIV. two')
    expect(textOf('<ol style="list-style-type: upper-alpha"><li value="27">one</li></ol>')).toBe('AA. one')
    expect(styled('ol ol{list-style-type:lower-roman}', '<ol><li>one<ol><li>x</li><li>y</li></ol></li></ol>')).toMatch(/^1\. {2}one\s+i\. x\s+ii\. y$/)
    expect(textOf('<ol type="1"><li>one</li></ol>')).toMatch(/^1\. +one$/)
    expect(textOf('<ol type="a" start="0"><li>one</li></ol>')).toMatch(/^0\. +one$/)
  })
})

describe('signs that are written as letters', () => {
  test.each([
    ["<p>Thank you <span style='font-family:Wingdings'>J</span></p>", 'Thank you ☺'],
    ['<p>Thank you <font face="Wingdings">J</font>, Mia</p>', 'Thank you ☺, Mia'],
    ["<p><span style='font-family:Wingdings'><b>&#61514;</b></span></p>", '**☺**'],
    ["<style>.t{font-family:'Wingdings 2'}</style><p>Hall 3 <span class=t>P</span> Hall 4 <span class=t>O</span></p>", 'Hall 3 ✓ Hall 4 ✗'],
    ["<p style='font-family:Wingdings'>J <span style='font-family:Calibri'>J. Meyer</span></p>", '☺ J. Meyer'],
    ["<p style='font-family:Wingdings'>We agree to this.</p>", 'We agree to this.'],
    ["<p style='font-family:\"Segoe UI Symbol\"'>J</p><p>J</p>", 'J\n\nJ'],
  ])('%s', (html, text) => {
    expect(convertHtml(html, { mail: true }).markdown).toBe(text)
    expect(textOf(html)).toBe(text)
  })
})

describe('tasks, links, code and lists', () => {
  test('the tasks of Confluence and check boxes say which are done', () => {
    expect(textOf('<ul class="inline-task-list"><li class="checked" data-inline-task-id="1">one</li><li data-inline-task-id="2"><span>two</span></li></ul>')).toBe('*   [x] one\n*   [ ] two')
    expect(textOf('<ul><li><input type="checkbox" checked disabled> one</li><li><input type="CHECKBOX">two</li></ul>')).toBe('*   [x] one\n*   [ ] two')
    expect(textOf('<ul><li class="checked">no task</li></ul>')).toBe('*   no task')
  })

  test('only a web address stays a link', () => {
    const link = (href: string) => textOf(`<p><a href="${href}">here</a></p>`)
    expect(link('https://a.example/x?y=1#z')).toBe('[here](https://a.example/x?y=1#z)')
    expect(link('HTTP://a.example/x')).toBe('[here](http://a.example/x)')
    for (const href of ['page.html', '/a/b', '#top', '//a.example/x', 'mailto:a@b.test', 'javascript:steal()', 'file:///etc/passwd', 'data:text/html,x', 'http://']) expect(link(href)).toBe('here')
  })

  test('preformatted text keeps its lines, its language and its characters', () => {
    expect(textOf('<pre>\na *b*\n  c &lt;d&gt;<br>e\n\n</pre>')).toBe('```\na *b*\n  c <d>\ne\n```')
    expect(textOf('<pre><code class="hljs language-c++">int x;</code></pre>')).toBe('```c++\nint x;\n```')
    expect(textOf('<pre>```\nx\n````</pre>')).toBe('`````\n```\nx\n````\n`````')
    expect(textOf('<table><tr><th>Do</th></tr><tr><td><pre>a | b\nc</pre></td></tr></table>')).toBe(table('| Do |', '| a \\| b / c |'))
  })

  test('a page inside a pre that was never closed is still a page', () => {
    expect(textOf('<pre>code<h2>Limits</h2><p>14 days</p>')).toBe('code\n## Limits\n\n14 days')
  })

  test('numbers of a list: where it starts, a set value, and what stands between the items', () => {
    expect(textOf('<ol start="4"><li>a</li><li></li><li>b</li><li value="9">c</li><li>d</li></ol>')).toMatch(/^4\. {2}a\n+6\. {2}b\n9\. {2}c\n10\. {2}d$/)
    expect(textOf('<ol><li>a</li><ul><li>x</li></ul><li>b</li></ol>')).toContain('2.  b')
  })

  test('a raised number is no part of the number before it', () => {
    expect(textOf('<p>500<sup>1</sup> EUR, 20 m<sup>2</sup>, the 3<sup>rd</sup>, <sup>4</sup>He, see<sup>[5]</sup></p>')).toBe('500^1 EUR, 20 m^2, the 3rd, 4He, see\\[5\\]')
    const all: ReadonlyArray<readonly [string, string]> = [
      ['10<sup>-3</sup>', '10^-3'], ['10<sup>−3</sup>', '10^−3'], ['x<sup>n</sup>', 'x^n'], ['x<sup>n+1</sup>', 'x^(n+1)'], ['10<sup>1/2</sup>', '10^(1/2)'], ['2<sup><b>8</b></sup>', '2^**8**'], ['(a+b)<sup>2</sup>', '(a+b)^2'], ['10<sup>6</sup>', '10^6'],
      ['M<sup>me</sup> Curie', 'Mme Curie'], ['1<sup>er</sup>', '1er'], ['n<sup>o</sup> 5', 'no 5'], ['Parcel<sup>®</sup>', 'Parcel®'], ['Parcel<sup>TM</sup>', 'ParcelTM'], ['see<sup>*</sup>', 'see\\*'], ['<sup>2</sup> see', '2 see'], ['a <sup></sup>b', 'a b'],
      // below the line: H2O is read as it is meant, and log28 is not
      ['H<sub>2</sub>O', 'H2O'], ['log<sub>2</sub>8', 'log_(2)8'], ['CO<sub>2</sub>', 'CO2'], ['5<sub>10</sub>', '5_(10)'], ['x<sub>i</sub>', 'xi'],
    ]
    for (const [html, expected] of all) expect([html, textOf(`<p>${html}</p>`)]).toEqual([html, expected])
  })

  test('a summary, a legend and choices stand on lines of their own', () => {
    expect(textOf('<details><summary>More</summary>text</details><select><option>A</option><option>B</option></select>')).toBe('More\n\ntext\n\nA\n\nB')
  })
})

describe('Confluence', () => {
  test('exported: a macro without words is named once, and listed with how often', () => {
    const empty = (name: string) => `<div class="conf-macro output-block" data-hasbody="false" data-macro-name="${name}"></div>`
    const page = `<p>a</p>${empty('gliffy')}${empty('toc')}${empty('anchor')}<p>see <span class="conf-macro output-inline" data-hasbody="false" data-macro-name="jira"><img src="x.png"></span>now</p>${empty('gliffy')}`
    expect(convertHtml(page)).toEqual({
      markdown: 'a\n\n[Confluence macro: gliffy, not included]\n\nsee [Confluence macro: jira, not included] now\n\n[Confluence macro: gliffy, not included]',
      notes: [{ code: 'macros', count: 2, places: ['gliffy (2 times)', 'jira'] }],
    })
  })

  test('exported: a macro with words or a described picture is text; an empty panel is nothing; an outer macro is not named for an inner one', () => {
    const of = (body: string, more = 'true') => `<div data-hasbody="${more}" data-macro-name="panel">${body}</div>`
    expect(convertHtml(of('<p>words</p>'))).toEqual({ markdown: 'words', notes: [] })
    expect(convertHtml(of('<img alt="Refund flow" src="a.png">'))).toEqual({ markdown: 'Refund flow', notes: [] })
    expect(convertHtml(`<p>a</p>${of('<p> </p>')}`)).toEqual({ markdown: 'a', notes: [] })
    expect(notesOf(of('<img src="chart.png">'))).toEqual({ macros: ['panel'] })
    expect(notesOf(of('<div data-hasbody="false" data-macro-name="chart"></div>'))).toEqual({ macros: ['chart'] })
  })

  test('storage format: panels inside a paragraph, columns, expand blocks and status labels keep their words in order', () => {
    const page = `<ac:layout><ac:layout-section ac:type="two_equal"><ac:layout-cell><p>left</p></ac:layout-cell><ac:layout-cell><p>${macro('info', `${setting('title', 'Mind')}<ac:rich-text-body><p>one</p><p>two ${macro('status', setting('colour', 'Red') + setting('title', 'LATE'))}</p></ac:rich-text-body>`)}</p></ac:layout-cell></ac:layout-section></ac:layout><p />${macro('expand', '<ac:rich-text-body><p>folded</p></ac:rich-text-body>')}<p>end</p>`
    expect(convertHtml(page)).toEqual({ markdown: 'left\n\n**Mind**\n\none\n\ntwo LATE\n\nfolded\n\nend', notes: [] })
  })

  test('storage format: links, pictures, people, dates and smileys', () => {
    const line = (inside: string) => textOf(`<p>${inside}</p><ac:placeholder>x</ac:placeholder>`)
    expect(line('<ac:link><ri:page ri:content-title="Rules &amp; limits" /></ac:link>')).toBe('Rules & limits')
    expect(line('<ac:link><ri:page ri:content-title="Rules" /><ac:plain-text-link-body><![CDATA[a <b> link]]></ac:plain-text-link-body></ac:link>')).toBe('a <b> link')
    expect(line('<ac:link><ri:page ri:content-title="Rules" /><ac:link-body>a <strong>rich</strong> one</ac:link-body></ac:link>')).toBe('a **rich** one')
    expect(line('<ac:link><ri:attachment ri:filename="fees.pdf" /></ac:link>')).toBe('fees.pdf')
    expect(line('<ac:link><ri:user ri:userkey="ff80" /></ac:link> and <ac:link><ri:user ri:username="olivia" /></ac:link>')).toBe('@user and @olivia')
    expect(line('<ac:image ac:alt="The flow"><ri:attachment ri:filename="a.png" /><ac:caption><p>Refunds</p></ac:caption></ac:image>')).toBe('The flow\n\nRefunds')
    expect(line('<time datetime="2026-07-01" /> <ac:emoticon ac:name="cross" />')).toBe('2026-07-01 (cross)')
    expect(line('be<ac:inline-comment-marker ac:ref="1">fo</ac:inline-comment-marker>re')).toBe('before')
  })

  test('storage format: code in CDATA is text, also with an end mark in it', () => {
    expect(textOf(macro('code', `${setting('language', 'xml')}<ac:plain-text-body><![CDATA[<a>\n  <b/>]]]]><![CDATA[></a>]]></ac:plain-text-body>`))).toBe('```xml\n<a>\n  <b/>]]></a>\n```')
    expect(textOf('<ac:macro ac:name="noformat"><ac:plain-text-body><![CDATA[a  b]]></ac:plain-text-body></ac:macro>')).toBe('```\na  b\n```')
  })

  test('storage format: a macro that is not in the page is named with what it points to, a tool of the page is not', () => {
    const page = `<p>${macro('jira', setting('key', 'PAY-7') + setting('server', 'S'))}, ${macro('jira', setting('jqlQuery', 'key in (PAY-8, PAY-9)'))}</p>${macro('excerpt-include', setting('', '<ac:link><ri:page ri:content-title="Fees" /></ac:link>'))}${macro('pagetree', setting('root', '<ac:link><ri:page ri:content-title="@self" /></ac:link>'))}${macro('toc')}${macro('anchor', setting('', 'top'))}`
    expect(convertHtml(page)).toEqual({
      markdown: '[Confluence macro: jira, not included] (PAY-7) , [Confluence macro: jira, not included] (key in (PAY-8, PAY-9))\n\n[Confluence macro: excerpt-include, not included] (Fees) [Confluence macro: pagetree, not included]',
      notes: [{ code: 'macros', count: 3, places: ['jira (2 times)', 'excerpt-include', 'pagetree'] }],
    })
  })

  test('storage format: an excerpt its page hides is hidden text; the newer panels are read once', () => {
    expect(convertHtml(`<p>a</p>${macro('excerpt', `${setting('hidden', 'true')}<ac:rich-text-body><p>later</p></ac:rich-text-body>`)}`)).toEqual({ markdown: 'a', notes: [{ code: 'hidden_text', count: 1, places: [] }] })
    const panel = '<ac:adf-extension><ac:adf-node type="panel"><ac:adf-attribute key="panel-type">note</ac:adf-attribute><ac:adf-content><p>once</p></ac:adf-content></ac:adf-node><ac:adf-fallback><div class="panel"><p>once</p></div></ac:adf-fallback></ac:adf-extension>'
    expect(textOf(panel)).toBe('once')
  })

  test('storage format: a drawing is named, so that it is found among the files of the page', () => {
    expect(convertHtml(macro('drawio', setting('border', 'true') + setting('diagramName', 'Order flow')))).toEqual({ markdown: '[Confluence macro: drawio, not included] (Order flow)', notes: [{ code: 'macros', count: 1, places: ['drawio'] }] })
  })

  test("a macro's name is one short line of text", () => {
    expect(textOf(`<div data-hasbody="false" data-macro-name="a\n  b ${'c'.repeat(200)}"></div>`)).toBe(`[Confluence macro: a b ${'c'.repeat(76)}, not included]`)
    expect(textOf(macro(''))).toBe('[Confluence macro: unknown, not included]')
  })
})

describe('the writer', () => {
  test("gives turndown's own text", () => {
    const pages = [
      ...['glossary.html', 'struck.html', 'confluence-export.html'].map(fixture),
      '<p> a <b> b </b>c<i>d </i> e </p>\n<p>\n</p> text <br> more <img alt="x" src="y"> z <a href="https://a.example"> l </a>.<b></b>',
      '<ul><li>a<ul><li>b</li></ul></li><li><p>c</p></li></ul><blockquote><p>q</p><p>r</p></blockquote><h3>h</h3><hr>1. x<p>+ y</p><p># z</p>',
      '<div>a<div>b</div>c</div><pre>x\n  y</pre><p>&nbsp;d&nbsp;<b>&nbsp;e</b> <code>f  `g`</code></p><td>h</td>',
      '<p>a <span> <i> b</i> </span> <span></span> c</p><dl><dt>t</dt><dd>d</dd></dl><strong> </strong><em>x</em><em>y</em>',
    ]
    for (const page of pages) expect(writeMarkdown(new TurndownService(), parseHtml(page))).toBe(new TurndownService().turndown((parseHtml(page) as unknown as { innerHTML: string }).innerHTML))
  })
})

describe('damaged and very large pages', () => {
  test('damaged HTML gives what a browser would show', () => {
    expect(textOf('')).toBe('')
    expect(textOf('just text & more < than')).toBe('just text & more < than')
    expect(textOf('<table><tr><td>a<td>b<tr><td>c<td>d')).toBe(table('| a | b |', '| c | d |'))
    expect(textOf('<p>one<p>two<b>three<p>four</i></div></table><li>five')).toBe('one\n\ntwo**three**\n\n**four**\n\n*   **five**')
    expect(textOf('<table>loose<tr><td>a</td><td>b</td></tr></table>')).toBe(`loose\n\n${table('| a | b |')}`)
    expect(textOf('<frameset><frame src="a.html"><noframes>old</noframes></frameset>')).not.toContain('frame src')
  })

  test('tags that are never closed do not nest without an end', () => {
    expect(textOf(`${'<div>'.repeat(20_000)}deep<p>text</p>`)).toBe('deep\n\ntext')
    expect(textOf(Array.from({ length: 2_000 }, (_, i) => `<b><i>Rule ${i}<p>text</p>`).join('')).match(/Rule \d+/g)).toHaveLength(2_000)
  }, 30_000)

  test('tags that are never closed are read once, not once for each tag around them', () => {
    // each line of preformatted text ends once, however many `<pre>` it stands in
    expect(textOf('<pre>a<br><pre>b<br><pre>c<br>d')).toBe(textOf('<pre>a\n<pre>b\n<pre>c\nd'))
    expect(textOf('<p><code>a <code>b <code>c</p>')).toBe('`a b c`')
    const started = performance.now()
    textOf('<pre><br>'.repeat(500))
    textOf('<code a><br>'.repeat(480))
    expect(performance.now() - started).toBeLessThan(5_000)
  }, 60_000)

  test('a text that is read between the requests of others keeps less depth, and all of its words', () => {
    const quick = (html: string) => convertHtml(html, { isQuick: true }).markdown
    const listed = `<ul>${Array.from({ length: 30 }, (_, i) => `<li>${i}<ul>`).join('')}<li>last`
    expect(quick(listed)).toBe(textOf(listed))
    const started = performance.now()
    const quoted = quick(Array.from({ length: 20_000 }, (_, i) => `<blockquote>a${i}`).join(''))
    expect(performance.now() - started).toBeLessThan(5_000)
    expect([...quoted.matchAll(/a\d+/g)].map(([word]) => word)).toEqual(Array.from({ length: 20_000 }, (_, i) => `a${i}`))
    expect(Math.max(...quoted.split('\n').map((line) => /^[> ]*/.exec(line)![0].replaceAll(' ', '').length))).toBeGreaterThanOrEqual(10)
    expect(quoted.length).toBeLessThan(2_000_000)
    // tags that end nothing, in a pile of open ones
    quick('</h2><dl>'.repeat(110_000))
    expect(performance.now() - started).toBeLessThan(8_000)
    const long = Array.from({ length: 5_000 }, (_, i) => `<div><div><p>Rule ${i}: <b>paid</b><br>in <i>days</i>.</div></div>\n`).join('')
    expect(quick(long)).toBe(textOf(long))
  }, 60_000)

  test('a page of 5 MB, and one that is a table of 5,000 rows, are read in seconds', () => {
    const started = performance.now()
    const rules = Array.from({ length: 60_000 }, (_, i) => `<p>Rule ${i}: a refund is <b>paid</b> within ${i} days of the request, <s>by letter</s>.</p>\n`).join('')
    expect(rules.length).toBeGreaterThan(5_000_000)
    const { markdown, notes } = convertHtml(rules)
    expect(markdown).toEndWith('Rule 59999: a refund is **paid** within 59999 days of the request, ~~by letter~~ (removed).')
    expect(notes).toEqual([{ code: 'struck_text', count: 60_000, places: [] }])
    const lines = textOf(`<table><tr><th>Country</th><th>Days</th></tr>${Array.from({ length: 5_000 }, (_, i) => `<tr><td><p>Country ${i}</p></td><td>${i}</td></tr>`).join('')}</table>`).split('\n')
    expect([lines.length, lines.at(-1)]).toEqual([5_002, '| Country 4999 | 4999 |'])
    // about 3 seconds here; turndown alone takes half a minute
    expect(performance.now() - started).toBeLessThan(20_000)
  }, 40_000)
})
