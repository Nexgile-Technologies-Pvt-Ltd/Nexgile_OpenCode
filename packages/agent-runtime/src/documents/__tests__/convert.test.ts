/** From a file to its text: what stands where, what is left out because nobody sees it, and what cannot be read. */
import { describe, expect, test } from 'bun:test'
import { zipSync } from 'fflate'
import type { Converted, FileText } from '@nexgile/agent-spec/documents'
import { convert, formOf, type Form } from '../convert.ts'
import { cut, noteOfScans, partsOf } from '@nexgile/agent-spec/documents'
import { harmfulZip } from '@nexgile/file-readers/testing/harmful-zip'
import { docxFile, heading, lockedDocx, oldWord, paragraph, pdfFile, run, table } from '../../testing/made-up-documents.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const read = async (form: Form, file: Uint8Array | string): Promise<Converted> => convert(form, typeof file === 'string' ? bytes(file) : file)
async function textOf(form: Form, file: Uint8Array | string): Promise<FileText> {
  const result = await read(form, file)
  if (result.kind !== 'text') throw new Error(`not read: ${result.why}`)
  return result
}
/** Each part as `place: text`. */
const partsIn = async (form: Form, file: Uint8Array | string) => partsOf(await textOf(form, file)).map(({ place, text }) => `${place}: ${text}`)

describe('the kind of a file', () => {
  test.each([['Rules.PDF', 'pdf'], ['a b.docx', 'docx'], ['قواعد.md', 'markdown'], ['x.csv', 'table'], ['index.htm', 'html'], ['notes.txt', 'text'], ['Budget.xlsx', null], ['no ending', null], ['archive.tar.gz', null]])('%s', (name, form) => {
    expect(formOf(name)).toBe(form as Form | null)
  })
})

describe('HTML', () => {
  test('headings give the place, a table keeps its rows, and a list its lines', async () => {
    expect(await partsIn('html', `<html><head><title>Not in the text</title></head><body><p>First.</p><h1>Returns</h1><p>Within 30&nbsp;days &amp; with the bill.</p>
      <h2>Exceptions</h2><ul><li>Food</li><li>Gift&#58; none</li></ul><h1>Fees</h1><table><tr><th>Country</th><th>Fee</th></tr><tr><td>Austria</td><td>5</td></tr></table></body></html>`)).toEqual([
      ': First.', 'Returns: Within 30 days & with the bill.', 'Returns > Exceptions: - Food\n- Gift: none', 'Fees: Country | Fee\nAustria | 5',
    ])
  })

  test('an item is one line, whatever its words stand in, and one without words is none', async () => {
    const linesOf = async (html: string) => (await textOf('html', html)).blocks.map(({ text, level }) => (level === undefined ? text : `${'#'.repeat(level)} ${text}`))
    expect(await linesOf('<ul><li><p>Food</p></li><li>\n <div><a href="/x">Gifts</a></div><p>and more</p></li><li><img src="x.svg"></li><li></li><li hidden>x</li></ul><p>End</p>')).toEqual(['- Food', '- Gifts', 'and more', 'End'])
    expect(await linesOf('<ul><li><h3>Returns</h3><p>30 days</p></li></ul><li>Alone</li>')).toEqual(['### Returns', '30 days', '- Alone'])
    expect(await linesOf('<ul><li><table><tr><td>a<td>b</table></li></ul>')).toEqual(['a | b'])
  })

  test('words that only the style sheet sets apart are words of their own', async () => {
    const lineOf = async (html: string) => (await textOf('html', html)).blocks.map(({ text }) => text).join('|')
    expect(await lineOf('<h3><span class="kicker">40C3</span><span>Three talks to see</span></h3>')).toBe('40C3 Three talks to see')
    expect(await lineOf('<p><span>Getting Started</span><i class="dot"></i><span><b>4 min</b> read</span></p>')).toBe('Getting Started 4 min read')
    expect(await lineOf('<p><span>„Late“</span><span>What the new rules say</span></p>')).toBe('„Late“ What the new rules say')
    expect(await lineOf('<div><a href="/a"><span>orders</span></a><a href="/b"><span>returns</span></a></div>')).toBe('orders returns')
    // one word stays one
    expect(await lineOf('<p><b>S</b><span>mall</span> <span>Nex</span><span>Gile</span> <span>4</span><span>GB</span> <span>H</span><sub>2</sub><span>O</span> <a href="/x">Terms</a><span>, and</span></p>')).toBe('Small NexGile 4GB H2O Terms, and')
    expect(await lineOf('<pre><span>const</span><span>Total sum</span></pre>')).toBe('constTotal sum')
  })

  test('a list with numbers has the ones that a browser shows, because a rule names them', async () => {
    const linesOf = async (html: string) => (await textOf('html', html)).blocks.map(({ text }) => text)
    expect(await linesOf('<ol><li>Read</li><li><p>Ask, unless (b):</p><ol type="a"><li>a clerk</li><li>a lead</li></ol></li><li value="9">Sign</li><li>Send</li></ol><ul><li>Done</li></ul>')).toEqual(['1. Read', '2. Ask, unless (b):', 'a. a clerk', 'b. a lead', '9. Sign', '10. Send', '- Done'])
    expect(await linesOf('<ol start="3" reversed type="I"><li>c<li>b<li>a<li>0</ol>')).toEqual(['III. c', 'II. b', 'I. a', '0. 0'])
    expect(await linesOf('<ol start="27" type="A"><li>x</ol><ol start="x" type="?"><li>y</ol><ol start="999999999999999"><li>z</ol>')).toEqual(['AA. x', '1. y', '1. z'])
    expect(await linesOf('<ol><li><ol type="i"><li>deep</li></ol></li><li><table><tr><td>a</table></li></ol>')).toEqual(['1. i. deep', '2.', 'a'])
    expect(await partsIn('html', '<h1>Terms</h1><ol><li><h2>Scope</h2><p>All.</p></li><li><h2>Price</h2><p>None.</p></li></ol>')).toEqual(['Terms > 1. Scope: All.', 'Terms > 2. Price: None.'])
  })

  test('what a browser does not show is left out', async () => {
    const hidden = ['<p style="display:none">HIDDEN</p>', '<div hidden><p>HIDDEN <b>HIDDEN</b></p></div>', '<span style="color:red; visibility : hidden">HIDDEN</span>', '<span style="font-size:0">HIDDEN</span>', '<span style="opacity: 0.0;">HIDDEN</span>', '<!-- HIDDEN -->', '<script>HIDDEN</script>', '<style>HIDDEN{}</style>', '<template><p>HIDDEN</p></template>', '<noscript>HIDDEN</noscript>']
    const { blocks } = await textOf('html', `<p>Start</p>${hidden.join('')}<p style="font-size:10px;opacity:0.5">End</p>`)
    expect(blocks.map(({ text }) => text)).toEqual(['Start', 'End'])
  })

  test('words that are struck out say so', async () => {
    expect(await partsIn('html', '<p>Refunds within <s>14 </s><del>working</del> <strike> </strike>30 days</p>')).toEqual([': Refunds within [struck out: 14 working] 30 days'])
  })

  test('what is quoted from elsewhere begins its lines with ">"', async () => {
    expect(await partsIn('html', '<p>Until 2025:</p><blockquote><p>Within 14 days.</p><ul><li>No food</li></ul><blockquote>Within 7 days.<br>&gt; Always.</blockquote></blockquote><p>Now 30 days.</p>')).toEqual([': Until 2025:\n> Within 14 days.\n> - No food\n> Within 7 days.\n> Always.\nNow 30 days.'])
    // a sentence with a quote in it is the document's own
    expect(await partsIn('html', '<p>We say <q>30 days</q>.</p>')).toEqual([': We say 30 days.'])
  })

  test('a page that is not closed properly is read, and one without words is empty', async () => {
    expect(await partsIn('html', '<p>One<p>Two<br>Three<table><tr><td>a<td>b</table>Four</span></div>')).toEqual([': One\nTwo\nThree\na | b\nFour'])
    expect(await read('html', '<html><body><img src="x.png"></body></html>')).toEqual({ kind: 'unreadable', why: 'empty' })
  })

  test('the signs are read as the page says', async () => {
    const page = Buffer.concat([Buffer.from('<meta charset="shift_jis"><p>'), Buffer.from([0x92, 0x8d, 0x95, 0xb6]), Buffer.from('</p>')])
    expect(await partsIn('html', new Uint8Array(page))).toEqual([': 注文'])
  })

  test('100,000 elements inside each other end neither in an error nor in minutes', async () => {
    const started = performance.now()
    expect(await partsIn('html', `${'<div>'.repeat(100_000)}deep${'</div>'.repeat(100_000)}`)).toEqual([': deep'])
    expect(performance.now() - started).toBeLessThan(5_000)
  })
})

describe('Word', () => {
  test('headings by the style, by a style that is made from another, and by the paragraph itself', async () => {
    const file = docxFile(heading('Returns') + paragraph('Within 30 days.') + paragraph('Exceptions', '<w:pStyle w:val="CompanyHeading"/>') + paragraph('No food.') + paragraph('Bills', '<w:outlineLvl w:val="0"/>') + paragraph('By mail.') + paragraph('Still text.', '<w:pStyle w:val="RoundA"/>'))
    expect(await partsIn('docx', file)).toEqual(['Returns: Within 30 days.', 'Returns > Exceptions: No food.', 'Bills: By mail.\nStill text.'])
  })

  test('a paragraph with the style of a quote, or with one that is made from it, begins with ">"', async () => {
    const file = docxFile(paragraph('Until 2025:') + paragraph('Within 14 days.', '<w:pStyle w:val="Zitat"/>') + paragraph('Within 7 days.', '<w:pStyle w:val="OldRule"/>') + paragraph('Now 30 days.'))
    expect(await partsIn('docx', file)).toEqual([': Until 2025:\n> Within 14 days.\n> Within 7 days.\nNow 30 days.'])
  })

  test('deleted, moved and hidden words are not on the page; new ones are, and struck ones say so', async () => {
    const file = docxFile(paragraph(`${run('We answer within ')}<w:del w:id="1"><w:r><w:delText>2</w:delText></w:r></w:del><w:ins w:id="2">${run('5')}</w:ins>${run(' days')}${run('HIDDEN', '<w:vanish/>')}${run('.', '<w:vanish w:val="0"/>')}<w:moveFrom w:id="3">${run('MOVED')}</w:moveFrom>${run(' Not by fax', '<w:strike/>')}${run('.', '<w:strike w:val="false"/>')}`))
    expect(await partsIn('docx', file)).toEqual([': We answer within 5 days. [struck out: Not by fax].'])
  })

  test('tables, also one in a cell of another, line breaks, tabs, lists and signs of XML', async () => {
    const file = docxFile(table([['Plan', 'Answer'], ['Team & more', `${paragraph('2 days')}${paragraph('<w:r><w:t>week</w:t><w:br/><w:t>days</w:t></w:r>')}`], ['', table([['a', 'b']])], ['', '']]) + paragraph(`<w:r><w:t>one</w:t><w:tab/><w:t>two</w:t><w:cr/><w:t>co</w:t><w:noBreakHyphen/><w:t>op</w:t></w:r>`) + paragraph('First point', '<w:tabs><w:tab w:val="left"/></w:tabs><w:numPr><w:ilvl w:val="0"/></w:numPr>') + paragraph('5 < 6'))
    expect(await partsIn('docx', file)).toEqual([': Plan | Answer\nTeam & more | 2 days week days\n| a | b\none two\nco-op\n- First point\n5 < 6'])
  })

  test('a text box is read once, though an older form of it stands beside it, and the text around it stays whole', async () => {
    const box = `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:txbxContent>${paragraph('In the box')}</w:txbxContent></mc:Choice><mc:Fallback><w:pict><w:txbxContent>${paragraph('In the box')}</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r>`
    expect(await partsIn('docx', docxFile(paragraph(`${run('Before ')}${box}${run('after')}`)))).toEqual([': In the box\nBefore after'])
  })

  test('a footnote stands at the end, with the mark that the text has', async () => {
    const footnotes = `<w:footnotes xmlns:w="w"><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:id="2">${paragraph(`<w:r><w:footnoteRef/></w:r>${run('Not in August.')}`)}</w:footnote></w:footnotes>`
    expect(await partsIn('docx', docxFile(paragraph(`${run('Open every day')}<w:r><w:footnoteReference w:id="2"/></w:r>${run('.')}`), { more: { 'word/footnotes.xml': footnotes } }))).toEqual([': Open every day [footnote 2].\n[footnote 2] Not in August.'])
  })

  test('the main part may have another name', async () => {
    expect(await partsIn('docx', docxFile(paragraph('Found.'), { main: 'word/document2.xml' }))).toEqual([': Found.'])
  })

  test.each<[string, () => Uint8Array, string]>([
    ['one with a password', lockedDocx, 'password'],
    ['one from before 2007', oldWord, 'old_word'],
    ['one that is no zip', () => bytes('no zip at all'), 'damaged'],
    ['one that was cut off', () => docxFile(paragraph('x')).slice(0, 200), 'damaged'],
    ['a zip of something else', () => zipSync({ 'a.txt': bytes('x') }), 'damaged'],
    ['one without a word', () => docxFile(paragraph('') + table([['', '']])), 'empty'],
    ['one that unpacks to more than it says', () => harmfulZip([{ name: 'word/document.xml', piece: '<w:p/>', times: 100_000_000, says: 1_000 }]), 'damaged'],
    ['one that unpacks to 200 MB', () => zipSync({ 'word/document.xml': new Uint8Array(200_000_001) }, { level: 1 }), 'too_much'],
  ])('%s is told as what it is', async (_, file, why) => {
    expect(await read('docx', file())).toEqual({ kind: 'unreadable', why: why as never })
  })
})

describe('PDF', () => {
  test('each page is a place of its own', async () => {
    expect(await partsIn('pdf', pdfFile([{ lines: ['Returns', 'Within 30 days (with the bill).'] }, {}, { lines: ['Fees'] }]))).toEqual(['Page 1: Returns\nWithin 30 days (with the bill).', 'Page 3: Fees'])
  })

  test('a page that is only a picture is told, also when it has a stamp', async () => {
    const { scans, notes, blocks } = await textOf('pdf', pdfFile([{ lines: ['Written text'] }, { isScan: true }, { isScan: true, lines: ['Received 4 May'] }]))
    expect([scans, notes]).toEqual([{ pages: [2, 3], of: 3 }, []])
    expect([noteOfScans(scans!), noteOfScans({ pages: [4], of: 9 })]).toEqual(['The pages 2, 3 of 3 are pictures without a text. What stands there is not known.', 'Page 4 of 9 is a picture without a text. What stands there is not known.'])
    expect(blocks.map(({ text }) => text)).toEqual(['Written text', 'Received 4 May'])
  })

  test('a scan with a text of its own, as a good scanner makes it, is a text', async () => {
    expect((await textOf('pdf', pdfFile([{ isScan: true, lines: Array.from({ length: 20 }, (_, i) => `Line ${i + 1} of the text behind the picture`) }]))).notes).toEqual([])
  })

  test('a damaged page is told, and the others are read', async () => {
    const { notes, blocks } = await textOf('pdf', pdfFile([{ lines: ['One'] }, { isDamaged: true }, { lines: ['Three'] }]))
    expect(blocks.map(({ text, page }) => [text, page])).toEqual([['One', 1], ['Three', 3]])
    expect(notes).toEqual(['Page 2 of 3 is damaged and was not read.'])
  })

  test.each<[string, () => Uint8Array, string]>([
    ['a scan', () => pdfFile([{ isScan: true }, { isScan: true }]), 'scan'],
    ['one with a password', () => pdfFile([{ lines: ['Secret'] }], { password: 'made up' }), 'password'],
    ['one without a word', () => pdfFile([{}]), 'empty'],
    ['one that is no PDF', () => bytes('no PDF at all'), 'damaged'],
    ['nothing at all', () => new Uint8Array(), 'damaged'],
  ])('%s is told as what it is', async (_, file, why) => {
    expect(await read('pdf', file())).toEqual({ kind: 'unreadable', why: why as never, ...(why === 'scan' && { scans: { pages: [1, 2], of: 2 } }) })
  })
})

describe('plain text', () => {
  test('a text has lines, Markdown has headings, but none in a piece of code', async () => {
    expect(await partsIn('text', '\n# Not a heading\n\nSecond')).toEqual(['Line 2: # Not a heading\nSecond'])
    expect(await partsIn('markdown', '# Returns #\nWithin 30 days.\n\n## Food\n```\n# a comment\n\nx\n```\nNo.\n\n# Fees\nNone')).toEqual(['Returns: Within 30 days.', 'Returns > Food: ```\n# a comment\n\nx\n```\nNo.', 'Fees: None'])
  })

  test('each part of a table begins with the names of its columns', async () => {
    const lines = Array.from({ length: 200 }, (_, i) => `Country ${i},${i}.00`)
    const parts = partsOf(await textOf('table', `country,fee\r\n${lines.join('\r\n')}\r\n`))
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every(({ text }) => text.startsWith('country,fee\nCountry'))).toBe(true)
    expect(parts[0]!.place).toBe('Line 2')
    expect(parts.flatMap(({ text }) => text.split('\n').slice(1))).toEqual(lines)
    expect(await partsIn('table', 'country,fee')).toEqual(['Line 1: country,fee'])
  })

  test('the signs: UTF-8, UTF-16, and one that nobody named, which is told', async () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('注文 الطلب', 'utf16le')])
    expect(await textOf('text', new Uint8Array(utf16))).toEqual({ kind: 'text', blocks: [{ text: '注文 الطلب', line: 1 }], notes: [] })
    expect(await textOf('text', '\uFEFFرمز')).toMatchObject({ blocks: [{ text: 'رمز' }], notes: [] })
    const old = await textOf('text', new Uint8Array(Buffer.from('Rücksendung', 'latin1')))
    expect([old.blocks[0]!.text, old.notes]).toEqual(['Rücksendung', ['The file does not say how its signs are written. Some of them may be wrong.']])
  })

  test('a file that is no text says so, and an empty one too', async () => {
    expect(await read('text', new Uint8Array([1, 0, 2, 0]))).toEqual({ kind: 'unreadable', why: 'damaged' })
    expect(await read('table', '\n \n')).toEqual({ kind: 'unreadable', why: 'empty' })
    expect(await read('markdown', '')).toEqual({ kind: 'unreadable', why: 'empty' })
  })

  test('of a very long text, only its beginning is kept, and it is told', async () => {
    const { blocks, notes } = await textOf('text', `${'Many words. '.repeat(100)}\n\n`.repeat(6_000))
    expect(blocks.reduce((sum, { text }) => sum + text.length, 0)).toBeLessThanOrEqual(6_000_000)
    expect(notes).toEqual(['The document is very long. Only its first 6 million characters were read.'])
  })
})

describe('a file that is made to do harm, or only odd', () => {
  // the reader marks what is struck out with these two, and fonts of symbols use them for pictures
  const [A, B] = ['\uE000', '\uE001']

  test('a sign of the file is never one of the reader: what has no line through it is not struck out', async () => {
    const told = 'Refunds within 30 days hold'
    const words = `Refunds within ${A} 30 days ${B} hold`
    expect(await partsIn('text', words)).toEqual([`Line 1: ${told}`])
    expect(await partsIn('table', `a;${A}b${B}\n${words}`)).toEqual([`Line 2: a;b\n${told}`])
    expect(await partsIn('html', `<p>${words}</p>`)).toEqual([`: ${told}`])
    expect(await partsIn('html', '<p>Refunds within &#xE000; 30 days &#xE001; hold<img alt="&#xE000;x&#xE001;" src="x.png"></p>')).toEqual([`: ${told} [picture: x]`])
    expect(await partsIn('docx', docxFile(paragraph(words)))).toEqual([`: ${told}`])
    expect(await partsIn('docx', docxFile(paragraph(run('A')).replace('>A<', '>&#xE000;30&#xE001;<')))).toEqual([': 30'])
  })

  test('a real line through the words is still told, also beside such a sign', async () => {
    expect(await partsIn('html', `<p>${B}Within <s>14 ${A}</s><s>days ${B}</s> 30 days${A}</p>`)).toEqual([': Within [struck out: 14 days] 30 days'])
    expect(await partsIn('docx', docxFile(paragraph(run(`Within ${A}`) + run(`14${B}`, '<w:strike/>') + run(' ', '<w:strike/>') + run('30 days'))))).toEqual([': Within [struck out: 14] 30 days'])
  })

  test('what cannot be saved stands as a sign that cannot be read', async () => {
    expect((await partsIn('text', `${'x'.repeat(10_000)}\n\n30\0days`)).at(-1)).toEndWith('x\n30\uFFFDdays')
    expect((await partsIn('html', '<p>30&#xD800;days&#0;</p>'))[0]!.isWellFormed()).toBe(true)
  })

  test('the first line of a table is cut where it stands before each part, and it stands whole among them', async () => {
    const columns = Array.from({ length: 1_000 }, (_, i) => `column ${i}`).join(';')
    const file = await textOf('table', `${columns}\n${'1;2;3\n'.repeat(1_000)}`)
    expect([file.head, file.notes]).toEqual([columns.slice(0, 1_600), ['The first line of the table is very long. Only its first 1,600 characters stand before each part.']])
    const parts = partsOf(file)
    expect(Math.max(...parts.map(({ text }) => text.length))).toBeLessThanOrEqual(3_202)
    expect(parts.map(({ text }) => text.slice(1_601)).join('')).toContain('column 999')
    // only a first line, and a line of the greatest length that is not cut
    expect((await textOf('table', columns)).notes).toEqual([])
    expect(await textOf('table', `${'a'.repeat(1_600)}\nb`)).toMatchObject({ head: 'a'.repeat(1_600), notes: [], blocks: [{ text: 'b', line: 2 }] })
  })

  test('of very many small chapters, the first ones are read, and it is told', async () => {
    const chapters = (count: number) => Array.from({ length: count }, (_, i) => `# ${i}\n\nx\n`).join('\n')
    const many = cut(await textOf('markdown', chapters(10_001)))
    expect(many.kind === 'text' && [many.parts.length, many.parts.at(-1), many.notes]).toEqual([10_000, { place: '9999', text: 'x' }, ['The document has very many chapters or pages. Only its first 10,000 parts were read.']])
    expect(cut(await textOf('markdown', chapters(10_000)))).toMatchObject({ notes: [] })
    expect(cut(await read('text', ' '))).toEqual({ kind: 'unreadable', why: 'empty' })
  })

  test('the signs at the end of a heading go, and those of a word stay', async () => {
    expect((await textOf('markdown', '# Returns ##\n\n## C#\n\n### # #\n\n#  A  B  \n\n#no heading\n\n# ')).blocks).toEqual([
      { text: 'Returns', level: 1, line: 1 }, { text: 'C#', level: 2, line: 3 }, { text: '#', level: 3, line: 5 }, { text: 'A B', level: 1, line: 7 }, { text: '#no heading', line: 9 }, { text: '#', line: 11 },
    ])
  })

  const SIGNS = [A, B, `${A} `, `${B} `, ' ', '\t', '\n', '\n ', ' \n', '\u00a0', '\uFEFF', '\0', '#', '# ', '# a ', '`', '```\n', '~~a ', '~~a~~ ', '>', '> ', '|', ';', '"', '&', '&amp;', '&#xE000;', '<', '<p>', '<s>', '<s> </s>', '<table><tr><td>', '<!--', '<h1>', '<p style="', ';display:', '返', '\u0301', '😀', '[struck out: ']
  const around: Record<string, Array<(many: string) => string>> = { text: [(many) => `a${many}b\nc`], markdown: [(many) => `# a${many}b\nc`], table: [(many) => `a${many}b\nc${many}`], html: [(many) => `<p>a</p>${many}`, (many) => `<p style="${many}">b</p>`, (many) => `<style>${many}</style><p>b</p>`, (many) => `<pre><s>a${many}b</s></pre>`, (many) => `<table><tr><td><pre>a${many}b</pre></td><td>c</td></tr></table>`] }
  test.each(['text', 'markdown', 'table', 'html'] as const)('%s: no sign that is repeated makes the reading long', async (form) => {
    const slow: string[] = []
    for (const sign of SIGNS) {
      const many = sign.repeat(Math.ceil(300_000 / Buffer.byteLength(sign)))
      for (const file of around[form]!) {
        // what is slow by itself is so each time, and not only while the machine has other work
        let least = Infinity
        for (let tries = 0; tries < 3 && least > 2_500; tries++) {
          const begun = performance.now()
          await read(form, file(many))
          least = Math.min(least, performance.now() - begun)
        }
        if (least > 2_500) slow.push(`${JSON.stringify(sign)}: ${Math.round(least)} ms`)
      }
    }
    expect(slow).toEqual([])
  }, 120_000)

  test('a line that only nearly divides the head of a table from its rows is looked at in proportion to its length', async () => {
    const begun = performance.now()
    const { blocks } = await textOf('markdown', `|:-${' '.repeat(1_900)}x\n`.repeat(500))
    expect(blocks).toHaveLength(1)
    // some milliseconds; before, two seconds for each MB
    expect(performance.now() - begun).toBeLessThan(500)
  })

  test('Word: no sign that is repeated makes the reading long', async () => {
    for (const sign of [A, B, ' ', '\u00a0', '\n', '&#xE000;', '</w:t><w:t>', '</w:t><w:br/><w:t> ', '</w:t></w:r><w:r><w:rPr><w:strike/></w:rPr><w:t>x ']) {
      const file = docxFile(paragraph(run('A')).replace('>A<', `>a${sign.repeat(Math.ceil(300_000 / sign.length))}b<`))
      const begun = performance.now()
      await read('docx', file)
      expect([sign, performance.now() - begun < 2_500]).toEqual([sign, true])
    }
  }, 60_000)
})
