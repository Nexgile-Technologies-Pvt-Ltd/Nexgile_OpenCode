/** What the pane beside a chat makes of a sheet by itself: files, cells for a spreadsheet, the words of a chart, and the document as people read it. */
import type { SheetContent, SheetData } from '@nexgile/agent-spec/sheets'
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { Compared } from '../Compared.tsx'
import { cellsOfSheet, csvOfSheet } from '../copied.ts'
import { DocumentText } from '../DocumentText.tsx'
import { SheetCard } from '../SheetCard.tsx'
import { SheetContents, type SheetHost } from '../SheetContents.tsx'
import { fileName, pdfOf, pictureOfSheet, saidOfSheet } from '../save.ts'
import { SheetPane, type SheetPaneProps } from '../SheetPane.tsx'
import { comparing, drafts, hasUnsaved, renumbered } from '../drafts.ts'
import { headed, type SheetWords, titleOrKind, valueOf } from '../words.ts'

/** The names of the sentences with their values, so that a test does not depend on a language. */
const words = (language = 'en'): SheetWords => ({
  language, yes: 'yes', no: 'no', nothing: '(nothing)', week: (week, year) => `week ${week} of ${year}`, quarter: (quarter) => `Q${quarter}`, text: (value) => value.replaceAll('\u202e', '[turned]'),
  moment: (at) => at.slice(0, 16), say: (name, values = {}) => (name === 'unit' ? `${values.title} (${values.unit})` : `${name}${Object.values(values).map((value) => ` ${value}`).join('')}`),
})
const host: SheetHost = { words: words(), say: () => {}, page: (version, title) => <iframe sandbox="" title={title} src={`/shown/${version}`} />, picture: (version) => `/shown/${version}` }
const SOLD: SheetData = {
  columns: [{ title: 'Month', kind: 'month' }, { title: 'Lamps', kind: 'number', unit: 'EUR', how: 'sum' }, { title: 'Bulbs', kind: 'number', unit: 'EUR', how: 'sum' }],
  rows: [['2026-01', '42100.00', '31050.00'], ['2026-02', '48300.50', null], ['2026-03', '-310.25', '0']],
  sources: [{ title: 'List the turnover', place: 'ledgerly', at: '2026-04-12T09:12:00.000Z', receipt: 'obs-1', number: 1 }],
}
const CHART: SheetContent = { kind: 'chart', data: SOLD, chart: { form: 'columns' } }

describe('cells for a spreadsheet', () => {
  test('have the lines that somebody sees, in their order, and what was changed by hand', () => {
    const data = { ...SOLD, byHand: [{ row: '["2026-01"]', column: 'Lamps', was: '42100.00', is: '42000' }] }
    expect(cellsOfSheet(SOLD, {}, words())).toBe('Month\tLamps (EUR)\tBulbs (EUR)\nJan 2026\t42,100.00\t31,050.00\nFeb 2026\t48,300.50\t\nMar 2026\t-310.25\t0.00')
    expect(cellsOfSheet(SOLD, { sort: { column: 'Lamps' }, where: [{ column: 'Lamps', from: '0' }] }, words('de'))).toBe('Month\tLamps (EUR)\tBulbs (EUR)\nJan. 2026\t42.100,00\t31.050,00\nFeb. 2026\t48.300,50\t')
    expect(csvOfSheet(SOLD, { search: 'mar' }, 'comma')).toBe('\uFEFFMonth,Lamps (EUR),Bulbs (EUR)\r\n2026-03,-310.25,0\r\n')
    expect(csvOfSheet(data, {}, 'semicolon').split('\r\n')[1]).toBe('2026-01;42000;31050,00')
  })
  test('run no formula, and a line in a cell makes no new one', () => {
    const data: SheetData = { columns: [{ title: '=Name', kind: 'text' }], rows: [['=1+1'], ['two\tlines\nof it'], ['-12.5'], ['@SUM(A1)']], sources: [] }
    expect(cellsOfSheet(data, {}, words())).toBe("'=Name\n'=1+1\ntwo lines of it\n-12.5\n'@SUM(A1)")
    expect(csvOfSheet(data, {}, 'comma')).toBe("\uFEFF'=Name\r\n'=1+1\r\n\"two\tlines\nof it\"\r\n-12.5\r\n'@SUM(A1)\r\n")
  })
})

describe('files', () => {
  test('a title is the name of a file on every system', () => {
    expect(['Turnover by month', 'Letter: to/from <b> "Ädam"?', '...', '', 'CON', 'a\u202egnp.exe', ' x. ', 'ö'.repeat(300)].map((title) => fileName(title, 'png'))).toEqual(['Turnover by month.png', 'Letter- to-from -b- -Ädam.png', 'sheet.png', 'sheet.png', 'CON-.png', 'agnp.exe.png', 'x.png', `${'ö'.repeat(100)}.png`])
  })
  test('a PDF whose table of contents says where each part is', () => {
    const pdf = pdfOf(new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]), { width: 1920, height: 1100, title: 'Umsatz (Ä)', language: 'de', said: 'Ä) 1' })
    const text = new TextDecoder('latin1').decode(pdf)
    expect([text.startsWith('%PDF-1.4\n'), text.endsWith('%%EOF\n'), text.includes('/MediaBox[0 0 842 595]')]).toEqual([true, true, true])
    const from = Number(/startxref\n(\d+)/.exec(text)![1])
    expect(text.slice(from, from + 4)).toBe('xref')
    const starts = [...text.slice(from).matchAll(/^(\d{10}) 00000 n /gm)].map(([, at]) => Number(at))
    expect(starts.map((at, index) => text.slice(at).startsWith(`${index + 1} 0 obj\n`))).toEqual(Array.from({ length: 9 }, () => true))
    // whoever hears the page hears what the picture shows, in its language
    expect([text.includes('/Lang(de)'), text.includes('/MarkInfo<</Marked true>>'), text.includes('/S/Figure/P 8 0 R/Pg 3 0 R/K 0/Alt <FEFF00c4002900200031>'), text.includes('/Figure <</MCID 0>> BDC q ')]).toEqual([true, true, true, true])
    // the title in UTF-16, because it can have any letter
    expect(text).toContain('/Title <FEFF0055006d007300610074007a0020002800c40029>')
    // the picture stays on the page
    const [, w, h, x, y] = /q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm/.exec(text)!.map(Number)
    expect([x! + w! <= 842, y! + h! <= 595, x! >= 36, y! >= 0, Math.abs(w! / h! - 1920 / 1100) < 0.01]).toEqual([true, true, true, true, true])
    expect(new TextDecoder('latin1').decode(pdfOf(new Uint8Array(1), { width: 300, height: 900, title: 'x', language: 'en', said: 'x' }))).toContain('/MediaBox[0 0 595 842]')
  })
  test('a picture in words: the title, the numbers as the table has them, and where they come from', () => {
    const named = { title: 'Turnover by month', words: words(), under: ['From ledgerly'] }
    expect(saidOfSheet(CHART, named)).toBe('Turnover by month\nMonth; Lamps (EUR); Bulbs (EUR)\nJan 2026; 42,100.00; 31,050.00\nFeb 2026; 48,300.50; \nMar 2026; -310.25; 0.00\nFrom ledgerly')
    expect(saidOfSheet({ kind: 'diagram', text: 'a --> b', drawn: null, problem: 'no' }, named)).toBe('Turnover by month\nFrom ledgerly')
    const long = saidOfSheet(CHART, { ...named, title: '😀'.repeat(6_000) })
    expect([long.length <= 8_001, long.endsWith('😀…')]).toEqual([true, true])
  })
  test('the picture of a chart says by itself what it shows and where that comes from', () => {
    const { svg } = pictureOfSheet(CHART, { title: 'Turnover <by> month', words: words(), under: ['From ledgerly'] })!
    for (const part of ['Turnover &lt;by&gt; month', 'Lamps (EUR)', 'Bulbs (EUR)', 'Jan 2026', 'From ledgerly']) expect(svg).toContain(part)
    expect(svg).not.toMatch(/<script|href=|url\(/)
    expect(pictureOfSheet({ kind: 'document', text: 'x' }, { title: 'x', words: words(), under: [] })).toBeNull()
    expect(pictureOfSheet({ kind: 'diagram', text: 'x', drawn: null, problem: 'no' }, { title: 'x', words: words(), under: [] })).toBeNull()
  })
})

test('names and values: with their unit, and never without a name', () => {
  expect([headed({ title: 'Lamps', unit: 'EUR' }, words()), headed({ title: 'a\u202eb' }, words()), valueOf('1200', { kind: 'number', unit: 'EUR' }, words('de')), valueOf(null, { kind: 'number', unit: 'EUR' }, words())]).toEqual(['Lamps (EUR)', 'a[turned]b', '1.200,00 EUR', '(nothing)'])
  expect([titleOrKind(null, 'chart', words()), titleOrKind('  ', 'page', words()), titleOrKind('Mine', 'page', words())]).toEqual(['kind.chart', 'kind.page', 'Mine'])
})

describe('a document', () => {
  const html = (text: string): string => renderToStaticMarkup(<DocumentText text={text} words={words()} />)
  test('has headings under the name of the sheet, lists, tables with their numbers at the right, and code', () => {
    const drawn = html('# One\n\n#### Four\n\n3. third\n4. fourth\n\n| Month | Sold |\n| --- | ---: |\n| May | **5** |\n\n```\n<b>x</b>\n```\n\n> said\n\n---')
    for (const part of ['<h3', '<h6', '<ol start="3"', '<table', 'text-start"><bdi>Month</bdi></th>', 'text-end"><bdi>Sold</bdi></th>', 'text-end tabular-nums"><bdi><strong>5</strong></bdi></td>', '&lt;b&gt;x&lt;/b&gt;', '<blockquote', '<hr']) expect(drawn).toContain(part)
  })
  test('nothing in it is a link, a picture or a program', () => {
    expect(html('[Go](https://a.test) ![x](https://a.test/x.png) <img src=x onerror=alert(1)> <script>1</script> javascript:alert(1)')).not.toMatch(/<(a|img|script)\b/)
  })
})

describe('what stands in the pane', () => {
  const contents = (content: SheetContent): string => renderToStaticMarkup(<SheetContents host={host} title="Sheet" version={3} content={content} view={{}} onView={() => {}} onCell={null} isLarge={false} />)
  test('under a chart stands where it comes from, and a table with each of its numbers', () => {
    const drawn = contents(CHART)
    expect(drawn).toContain('from List the turnover ledgerly 2026-04-12T09:12')
    for (const number of ['42,100.00', '31,050.00', '48,300.50', '-310.25', '0.00']) expect(drawn).toContain(number)
    expect(drawn.match(/role="gridcell"/g)).toHaveLength(9)
    // it cannot be drawn: the table is still there
    const without = contents({ kind: 'chart', data: { ...SOLD, columns: [{ title: 'Month', kind: 'month' }], rows: [['2026-01']] }, chart: { form: 'columns' } })
    expect(without).toContain('Jan 2026')
  })
  test('a page stands in a closed frame, with what was taken out of it', () => {
    const drawn = contents({ kind: 'page', html: '<p>never in the page itself</p>', refused: [{ what: 'script', text: 'alert(<b>)', times: 2 }] })
    expect(drawn).toContain('<iframe sandbox="" title="Sheet" src="/shown/3">')
    expect(drawn).not.toContain('never in the page itself')
    expect(drawn).toContain('alert(&lt;b&gt;)')
    expect(drawn).toContain('times 2')
  })
  test('a diagram that was not drawn says why and shows its text, and a program text is text', () => {
    expect(contents({ kind: 'diagram', text: 'graph LR\n A-->', drawn: null, problem: 'line 2' })).toMatch(/notDrawn line 2.*graph LR/s)
    expect(contents({ kind: 'code', text: '<script>1</script>', language: 'html' })).toContain('&lt;script&gt;1&lt;/script&gt;')
  })
})

test('two versions: a changed cell with what it was before, a new line, and a text word by word', () => {
  const after: SheetData = { ...SOLD, rows: [['2026-01', '42000.00', '31050.00'], ...SOLD.rows.slice(1), ['2026-04', '1', '2']] }
  const drawn = renderToStaticMarkup(<Compared before={CHART} after={{ kind: 'chart', data: after, chart: { form: 'line' } }} words={words()} />)
  for (const part of ['look.form', '42,100.00</del>', '42,000.00</ins>', 'Apr 2026']) expect(drawn).toContain(part)
  const text = renderToStaticMarkup(<Compared before={{ kind: 'document', text: 'Lamps sold well.' }} after={{ kind: 'document', text: 'Lamps sold very well.' }} words={words()} />)
  expect(text).toMatch(/<ins[^>]*>.*very/s)
  expect(renderToStaticMarkup(<Compared before={CHART} after={CHART} words={words()} />)).toContain('same')
})

describe('the pane and its card', () => {
  const props = (more: Partial<SheetPaneProps> = {}): SheetPaneProps => ({
    id: 'a/1', versions: [1, 2, 3].map((version) => ({ version, title: `Title ${version}`, kind: 'chart', by: version === 2 ? 'person' : 'agent', at: '2026-04-12T09:12:00.000Z' })), version: 2, content: CHART, read: async () => null, onVersion: () => {}, view: {}, onView: () => {},
    host, separator: 'comma', file: () => '/file', made: async () => ({ ok: false, sentence: '' }), copy: async () => true, print: () => {}, change: null, isLarge: false, onLarge: () => {}, onClose: () => {}, isUnder: false, headingId: 'h', ...more,
  })
  const pane = (more: Partial<SheetPaneProps> = {}): string => renderToStaticMarkup(<SheetPane {...props(more)} />)
  test('says which version it is, that a newer one is there, and offers what fits', () => {
    const drawn = pane()
    expect(drawn).toContain('<bdi>Title 2</bdi>')
    expect(drawn).toContain('version 2 3')
    expect(drawn).toContain('newer 2 3')
    expect([...drawn.matchAll(/data-sheet-as="(\w+)"/g)].map(([, one]) => one)).toEqual(['png', 'pdf', 'svg', 'xlsx', 'csv', 'print'])
    // who may not change it is offered nothing of that kind
    expect(drawn).not.toMatch(/data-sheet-edit|edit\.hint/)
    expect(pane({ change: async () => ({ ok: true, version: 4 }) })).toMatch(/data-sheet-edit=.*edit\.hint/s)
    const files = (content: SheetContent): string[] => [...pane({ content }).matchAll(/data-sheet-as="(\w+)"/g)].map(([, one]) => one!)
    expect(files({ kind: 'document', text: 'x' })).toEqual(['docx', 'pdf', 'html', 'md', 'print'])
    expect(files({ kind: 'page', html: '', refused: [] })).toEqual(['html'])
    expect(files({ kind: 'diagram', text: 'x', drawn: null, problem: 'x' })).toEqual(['txt', 'print'])
    expect(files({ kind: 'table', data: SOLD })).toEqual(['xlsx', 'csv', 'print'])
  })
  test('waits, says that a version is gone, and shows nothing of either when the page around it says why', () => {
    expect(pane({ content: undefined })).toContain('data-sheet-waits')
    expect(pane({ content: null })).toContain('gone')
    expect(pane({ content: undefined, isLost: true, children: <p>why</p> })).toMatch(/^(?!.*data-sheet-waits).*why/s)
  })
  test('where nobody makes files, it offers those that the browser makes, and a picture whose bytes are not here is none', () => {
    const files = (more: Partial<SheetPaneProps>): string[] => [...pane({ made: null, ...more }).matchAll(/data-sheet-as="(\w+)"/g)].map(([, one]) => one!)
    expect(files({})).toEqual(['png', 'pdf', 'svg', 'csv', 'print'])
    expect(files({ content: { kind: 'document', text: 'x' } })).toEqual(['html', 'md', 'print'])
    expect(files({ content: { kind: 'page', html: '<p>x</p>', refused: [] }, file: () => null })).toEqual(['html'])
    const picture: SheetContent = { kind: 'picture', file: 'f1', name: 'lamp.png', media: 'image/png', shows: 'A lamp' }
    expect(files({ content: picture, file: () => null })).toEqual(['print'])
    expect(files({ content: picture, file: () => 'data:image/png;base64,AAAA' })).toEqual(['file', 'print'])
  })
  test('when another version came before some, what somebody writes in them goes along', () => {
    drafts.set('a/1 2', { title: 'mine', text: null, cells: [] })
    drafts.set('a/1 1', { title: 'first', text: null, cells: [] })
    drafts.set('a/11 2', { title: 'other', text: null, cells: [] })
    comparing.set('a/1 3', 1)
    renumbered('a/1', 2, 2)
    expect([...drafts].map(([key, { title }]) => [key, title]).toSorted()).toEqual([['a/1 1', 'first'], ['a/1 4', 'mine'], ['a/11 2', 'other']])
    expect([...comparing]).toEqual([['a/1 5', 1]])
    expect([hasUnsaved('a/1'), hasUnsaved('a/2')]).toEqual([true, false])
    drafts.clear()
    comparing.clear()
  })
  test('a card has the name, the kind and the version, and one without a name says what it is', () => {
    const card = (title: string | null, kind: 'chart' | null): string => renderToStaticMarkup(<SheetCard title={title} kind={kind} version={2} all={3} isOpen onOpen={() => {}} words={words()} />)
    expect(card('<b>Mine</b>', 'chart')).toMatch(/aria-pressed="true".*&lt;b&gt;Mine&lt;\/b&gt;.*kind\.chart · version 2 3/s)
    expect(card(null, 'chart')).toMatch(/kind\.chart<\/span>/)
  })
})
