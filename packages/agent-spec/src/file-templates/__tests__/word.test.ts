/** Templates of Word: where a place can stand, what a list repeats, and what a value can never do to the file. */
import { describe, expect, test } from 'bun:test'
import { wordFile } from '../blank.ts'
import { readTemplate } from '../index.ts'
import type { OfficeFile } from '../office-file.ts'
import type { ExprType } from '../../expr/index.ts'
import type { Json } from '../../schema/values.ts'
import { date, expectWhole, fields, fill, GERMAN, linesOf, list, money, partsOf, problemsOf, text, time, whole, WRITING, yes } from './office.ts'

/** A run, with its letters. A sign of XML in it is written as Word does. */
const r = (words: string, letters = '') => `<w:r>${letters && `<w:rPr>${letters}</w:rPr>`}<w:t xml:space="preserve">${words.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</w:t></w:r>`
const p = (inside: string, head = '') => `<w:p>${head && `<w:pPr>${head}</w:pPr>`}${inside.startsWith('<') || inside === '' ? inside : r(inside)}</w:p>`
const row = (...cells: string[]) => `<w:tr>${cells.map((cell) => `<w:tc>${cell.startsWith('<w:p>') || cell.startsWith('<w:tbl>') ? cell : p(cell)}</w:tc>`).join('')}</w:tr>`
const table = (...rows: string[]) => `<w:tbl><w:tblPr/><w:tblGrid/>${rows.join('')}</w:tbl>`

const LINES: Json = [{ part: 'P-1', pieces: 3, note: 'late', serials: ['a', 'b'] }, { part: 'P-2', pieces: 5, serials: [] }, { part: 'P-3', pieces: 1, note: 'broken', serials: ['c'] }]
const TYPE = fields({ invoice: fields({ number: text, 'due?': date }), lines: list(fields({ part: text, pieces: whole, 'note?': text, serials: list(text) })), none: list(fields({ part: text })), isLate: yes, total: money, at: time, letter: text, 'remark?': text })
const DATA = { invoice: { number: '4711' }, lines: LINES, none: [], isLate: true, total: '1234.50', at: '2026-12-28T17:30:00Z', letter: 'Dear all' }
const lines = (body: string, data: Json = DATA, type: ExprType = TYPE, writing = WRITING) => linesOf(fill('docx', wordFile(body), data, type, writing))

describe('a value', () => {
  test('stands where its place stood, also when Word has cut the place into several runs', () => {
    expect(lines(p(r('Invoice {') + r('{invoice.', '<w:b/>') + r('num') + '<w:proofErr w:type="spellEnd"/>' + r('ber}} of ', '<w:i/>') + r('today')))).toEqual(['Invoice 4711 of today'])
  })

  test('has the letters in which its place begins, and those behind it keep theirs', () => {
    const [xml] = [partsOf(fill('docx', wordFile(p(r('No. ') + r('{{invoice', '<w:b/>') + r('.number}} here', '<w:i/>'))), DATA, TYPE))['word/document.xml']!]
    expect(xml).toContain('<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">4711</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve"> here</w:t></w:r>')
  })

  test('keeps its place beside signs that XML writes in several letters', () => {
    expect(lines(p('a < b & c {{invoice.number}} & d <{{total}}>'))).toEqual(['a < b & c 4711 & d <1234.50>'])
    expect(lines('<w:p><w:r><w:t>&#8364; &quot;{{invoice.number}}&quot; &#x1F4E6; {{isLate}}</w:t></w:r></w:p>')).toEqual(['€ "4711" 📦 yes'])
  })

  test.each([
    ['a place', '{{total}} {{#lines}}'], ['an element of Word', '</w:t></w:r><w:p>x</w:p>'], ['a formula', '=HYPERLINK("http://x.test","y")'], ['an entity', '&lt; &amp; &#10;'], ['a declaration', '<!DOCTYPE x [<!ENTITY y SYSTEM "file:///etc/passwd">]>'],
    ['the end of a comment', '--> ]]>'], ['a pattern of a replacement', "$& $1 $` $'"], ['another script', 'مرحبا 日本語 👩‍👩‍👧'], ['300 signs', 'ä'.repeat(300)],
  ])('that looks like %s is a text', (_, value) => {
    expect(lines(p('{{invoice.number}}'), { ...DATA, invoice: { number: value } })).toEqual([value])
  })

  test('with new lines and tabs has them in Word, and signs that no XML can hold are gone', () => {
    expect(lines(p('{{invoice.number}}!'), { ...DATA, invoice: { number: 'one\r\ntwo\n\tthree\u0000\u0007\ud800' } })).toEqual(['one⏎two⏎⇥three!'])
  })

  test('is written as the language writes it, and as it is in the data without one', () => {
    const body = p('{{invoice.due}} {{total}} {{isLate}} {{at}}')
    const data = { ...DATA, invoice: { number: '1', due: '2026-12-31' } }
    expect(lines(body, data)).toEqual(['2026-12-31 1234.50 yes 2026-12-28 18:30'])
    expect(lines(body, data, TYPE, GERMAN)).toEqual(['31.12.2026 1.234,50 ja 28.12.2026 18:30'])
  })

  test('can stand in the head and the foot of the page, in a footnote and in both copies of a text box', () => {
    const file = wordFile(p('{{invoice.number}}') + `<w:p><w:r><mc:AlternateContent xmlns:mc="m"><mc:Choice><w:drawing><w:txbxContent>${p('box {{total}}')}</w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>${p('box {{total}}')}</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r>${r('beside {{isLate}}')}</w:p>`)
    file.write('word/footer1.xml', `<w:ftr xmlns:w="w">${p('Page of {{invoice.number}}')}</w:ftr>`)
    const written = fill('docx', file, DATA, TYPE)
    expect(linesOf(written, 'word/footer1.xml')).toEqual(['Page of 4711'])
    expect(partsOf(written)['word/document.xml']!.match(/box 1234\.50/g)).toHaveLength(2)
    expect(partsOf(written)['word/document.xml']).toContain('beside yes')
  })

  test('that is missing leaves no hole: the file is not written', () => {
    expect(readTemplate('docx', wordFile(p('Pay until {{invoice.due}}, please')).bytes()).fill(DATA, TYPE, WRITING)).toEqual({ ok: false, message: 'There is no value for {{invoice.due}} in “Pay until {{invoice.due}}, please”.' })
  })
})

describe('a part', () => {
  test('between two marks in a line is there for each entry, with what stands around it', () => {
    expect(lines(p('Parts: {{#lines}}{{@number}}. {{part}} of {{invoice.number}}; {{/lines}}end'))).toEqual(['Parts: 1. P-1 of 4711; 2. P-2 of 4711; 3. P-3 of 4711; end'])
    expect(lines(p('{{#lines}}{{#serials}}{{.}}{{/serials}},{{/lines}} x'))).toEqual(['ab,,c, x'])
  })

  test('that is a whole line is a line for each entry', () => {
    expect(lines(p('before') + p('{{#lines}}{{part}}: {{pieces}}{{/lines}}') + p('behind'))).toEqual(['before', 'P-1: 3', 'P-2: 5', 'P-3: 1', 'behind'])
    // a line break in it belongs to the entry, and a picture before it does not
    expect(lines(`<w:p>${r('{{#lines}}{{part}}')}<w:r><w:br/></w:r>${r('{{pieces}}{{/lines}}')}</w:p>`)).toHaveLength(3)
    expect(lines(`<w:p><w:r><w:drawing/></w:r>${r('{{#lines}}{{part}} {{/lines}}')}</w:p>`)).toEqual(['P-1 P-2 P-3 '])
  })

  test('between two lines has all lines and tables between them, and the lines with the marks are gone', () => {
    const body = p('{{#lines}}') + p('{{part}}') + table(row('pieces', '{{pieces}}')) + p('{{/lines}}') + p('end')
    expect(lines(body)).toEqual(['P-1', 'pieces | 3', 'P-2', 'pieces | 5', 'P-3', 'pieces | 1', 'end'])
    // a line that holds a mark and words stays
    expect(lines(p('{{#lines}}Part {{part}}') + p('{{pieces}} pieces{{/lines}}'))).toEqual(['Part P-1', '3 pieces', 'Part P-2', '5 pieces', 'Part P-3', '1 pieces'])
  })

  test('that begins and ends in a row of a table is this row', () => {
    expect(lines(table(row('Part', 'Pieces'), row('{{#lines}}{{part}}', '{{pieces}}{{/lines}}'), row('all', '{{total}}')))).toEqual(['Part | Pieces', 'P-1 | 3', 'P-2 | 5', 'P-3 | 1', 'all | 1234.50'])
  })

  test('that begins and ends in two rows is all of them, without those that hold only a mark', () => {
    expect(lines(table(row('{{#lines}}', ''), row('{{part}}', '{{pieces}}'), row('{{/lines}}', '')))).toEqual(['P-1 | 3', 'P-2 | 5', 'P-3 | 1'])
    expect(lines(table(row('{{#lines}}{{part}}', ''), row('', '{{pieces}}{{/lines}}')))).toEqual(['P-1 | ', ' | 3', 'P-2 | ', ' | 5', 'P-3 | ', ' | 1'])
    // the mark on a line of its own above the words of its cell
    expect(lines(table(row(p('{{#lines}}') + p('{{part}}'), p('{{pieces}}') + p('{{/lines}}'))))).toEqual(['P-1 | 3', 'P-2 | 5', 'P-3 | 1'])
  })

  test('stands in another one, in a row as in lines', () => {
    expect(lines(table(row('{{#lines}}{{part}}', p('{{#serials}}') + p('{{.}}') + p('{{/serials}}{{/lines}}'))))).toEqual(['P-1 | a / b', 'P-2 | ', 'P-3 | c'])
    expect(lines(p('{{#lines}}') + p('{{part}}') + p('{{#serials}}') + p('- {{.}}') + p('{{/serials}}') + p('{{/lines}}'))).toEqual(['P-1', '- a', '- b', 'P-2', 'P-3', '- c'])
    // both begin in the same line
    expect(lines(p('{{#lines}}{{#serials}}{{part}}{{.}}{{/serials}}{{/lines}}'))).toEqual(['P-1a', 'P-1b', 'P-3c'])
  })

  test('for something that can be missing is there or not, and the opposite of it too', () => {
    const body = p('{{#isLate}}Too late.{{/isLate}}{{^isLate}}In time.{{/isLate}} {{#remark}}{{remark}}{{/remark}}{{^remark}}No remark.{{/remark}}')
    expect(lines(body)).toEqual(['Too late. No remark.'])
    expect(lines(body, { ...DATA, isLate: false, remark: 'Well' })).toEqual(['In time. Well'])
    expect(lines(p('{{^none}}') + p('Nothing came.') + p('{{/none}}'))).toEqual(['Nothing came.'])
  })

  test('without an entry leaves a file that opens: no table without rows, and no cell without a line', () => {
    const body = table(row('{{#none}}{{part}}{{/none}}', 'x'), row(p('{{#none}}') + p('{{part}}') + p('{{/none}}'), table(row('{{#none}}{{part}}', '{{/none}}')))) + table(row('{{#none}}{{part}}', 'x{{/none}}')) + p('end')
    expect(lines(body)).toEqual([' | x', ' | ', 'end'])
  })

  test('has numbers of its own for its drawings, and no names of Word are there twice', () => {
    const body = p('{{#lines}}') + `<w:p w14:paraId="1A" w14:textId="2B"><w:bookmarkStart w:id="0" w:name="here"/><w:r><w:drawing><wp:docPr id="7" name="Logo"/></w:drawing></w:r>${r('{{part}}')}<w:bookmarkEnd w:id="0"/></w:p>` + p('{{/lines}}') + '<w:p><w:r><w:drawing><wp:docPr id="9" name="Other"/></w:drawing></w:r></w:p>'
    const xml = partsOf(fill('docx', wordFile(body), DATA, TYPE))['word/document.xml']!
    expect([...xml.matchAll(/docPr id="(\d+)"/g)].map(([, id]) => id)).toEqual(['10', '11', '12', '9'])
    expect(xml).not.toMatch(/bookmark|paraId/)
  })

  test('that leaves out the end of a section keeps the section', () => {
    const section = '<w:sectPr><w:pgSz w:w="16838" w:h="11906"/></w:sectPr>'
    const xml = partsOf(fill('docx', wordFile(p('{{#lines}}') + p('{{part}}') + p(r('{{/lines}}'), section) + p('end')), DATA, TYPE))['word/document.xml']!
    expect(xml.split('16838" w:h="11906').length - 1).toBe(3)
  })
})

describe('what somebody writes freely', () => {
  const letter = '# Our *claim*\n\nTwo of the **twelve** pumps  \nare `broken`.\n\n1. one\n   - below\n2. two\n\nText\n\n5. five\n\n| Part | No. |\n|:-:|--:|\n| P-1 | 3 |\n\n> said\n\n---\n\n![a photo](http://evil.test/x.png) and [a page](https://x.test/y)\n\n<img src="http://evil.test/z.png">'
  const write = (body: string, change?: (file: OfficeFile) => void, value = letter) => {
    const file = wordFile(body)
    change?.(file)
    return partsOf(fill('docx', file, { letter: value }, fields({ letter: text })))
  }

  test('is headings, lists and tables of Word, and nothing of it is fetched', () => {
    const parts = write(p(r('{{free letter}}', '<w:color w:val="112233"/>'), '<w:jc w:val="both"/>'))
    const xml = parts['word/document.xml']!
    expect(xml).toContain('<w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">Our </w:t></w:r><w:r><w:rPr><w:i/><w:iCs/></w:rPr><w:t xml:space="preserve">claim</w:t>')
    expect(xml).toContain('<w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr><w:color w:val="112233"/></w:rPr><w:t xml:space="preserve">Two of the </w:t></w:r><w:r><w:rPr><w:b/><w:bCs/><w:color w:val="112233"/></w:rPr>')
    expect(xml).toContain('<w:t xml:space="preserve"></w:t><w:br/><w:t xml:space="preserve"></w:t>')
    // 1. and 2. are one list, 5. another one that begins there, and what is below the first has points
    expect([...xml.matchAll(/<w:ilvl w:val="(\d)"\/><w:numId w:val="(\d)"/g)].map(([, level, id]) => `${level} ${id}`)).toEqual(['0 2', '1 1', '0 2', '0 3'])
    expect(parts['word/numbering.xml']).toContain('<w:num w:numId="3"><w:abstractNumId w:val="2"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/>')
    expect(xml).toContain('<w:jc w:val="center"/>')
    expect(xml).toContain('[Picture: a photo]')
    expect(xml).toContain('a page</w:t></w:r><w:r><w:rPr><w:color w:val="112233"/></w:rPr><w:t xml:space="preserve"> (https://x.test/y)')
    expect(Object.values(parts).join('')).not.toMatch(/evil\.test\/x|TargetMode/)
    expect(xml).toContain('&lt;img src=&quot;http://evil.test/z.png&quot;&gt;')
  })

  test('uses the headings of the file, whatever their names are, and the lists that are there keep theirs', () => {
    const parts = write(p('{{free letter}}'), (file) => {
      file.write('word/styles.xml', '<w:styles><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="Heading 1"/></w:style><w:style w:type="character" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style><w:style w:type="table" w:styleId="Tabellenraster"><w:name w:val="Table Grid"/></w:style></w:styles>')
      file.add('word/lists.xml', '<w:numbering><w:abstractNum w:abstractNumId="4"/><w:num w:numId="7"><w:abstractNumId w:val="4"/></w:num><w:numIdMacAtCleanup w:val="1"/></w:numbering>', { type: 'wordprocessingml.numbering+xml', kind: 'numbering', of: 'word/document.xml' })
    }, '# one\n\n## two\n\n## three\n\n- a\n\n|x|\n|-|\n|y|')
    expect([...parts['word/document.xml']!.matchAll(/pStyle w:val="([^"]*)"/g)].map(([, id]) => id)).toEqual(['berschrift1', 'Heading21', 'Heading21'])
    expect(parts['word/document.xml']).toContain('<w:tblStyle w:val="Tabellenraster"/>')
    expect(parts['word/styles.xml']!.match(/w:styleId="Heading21"/g)).toHaveLength(1)
    expect(parts['word/lists.xml']).toMatch(/^<w:numbering><w:abstractNum w:abstractNumId="4"\/><w:abstractNum w:abstractNumId="5">.*<w:num w:numId="7">.*<w:num w:numId="8">.*<\/w:num><w:numIdMacAtCleanup w:val="1"\/><\/w:numbering>$/)
  })

  test('runs from right to left where its script does', () => {
    const xml = write(p('{{free letter}}'), undefined, 'مرحبا **بكم**\n\nand English')['word/document.xml']!
    expect(xml).toContain('<w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr>')
    expect(xml).toContain('<w:p><w:r><w:t xml:space="preserve">and English')
  })

  test('is an empty line when it is empty, and keeps the end of a section', () => {
    expect(linesOf(fill('docx', wordFile(p('{{free letter}}') + p('end')), { letter: '' }, fields({ letter: text })))).toEqual(['', 'end'])
    const xml = write(p(r('{{free letter}}'), '<w:sectPr><w:pgSz w:w="1"/></w:sectPr>'), undefined, 'a\n\nb')['word/document.xml']!
    expect(xml).toContain('b</w:t></w:r></w:p><w:p><w:pPr><w:sectPr><w:pgSz w:w="1"/></w:sectPr></w:pPr></w:p>')
  })

  test('can be there for each entry', () => {
    const data = { all: [{ letter: 'a\n\nb' }, { letter: '- c' }] }
    expect(linesOf(fill('docx', wordFile(p('{{#all}}') + p('{{free letter}}') + p('{{/all}}')), data, fields({ all: list(fields({ letter: text })) })))).toEqual(['a', 'b', 'c'])
    expect(linesOf(fill('docx', wordFile(p('{{#all}}{{free letter}}{{/all}}')), data, fields({ all: list(fields({ letter: text })) })))).toEqual(['a', 'b', 'c'])
  })
})

describe('what is wrong with a template is said at its place', () => {
  test.each([
    [p('{{#lines}}{{part}}'), '{{#lines}}{{part}} | {{#lines}} has no end. Write {{/lines}} behind the part.'],
    [p('x {{/lines}}'), 'x {{/lines}} | {{/lines}} closes a part that does not begin before it.'],
    [p('{{#lines}}') + p('{{#serials}}') + p('{{/lines}}'), '{{#serials}} | {{#serials}} has to be closed before {{/lines}}.'],
    [p('Dear {{free letter}}'), 'Dear {{free letter}} | {{free letter}} has to stand alone in its line: what somebody writes freely can have several paragraphs.'],
    [p('{{invoice number}}'), '{{invoice number}} | {{invoice number}} is no place. A name has no spaces, only letters a to z, digits and underscores.'],
    [p('{{ total * 2 }}'), '{{ total * 2 }} | {{total * 2}} is no place. A name has no spaces, only letters a to z, digits and underscores. Nothing is calculated in a template: do it in the step, and give the result a name.'],
    [p('{{total}'), '{{total} | This place begins with {{ and does not end in the same line. Write }} behind its name.'],
    [p('{{total') + p('}}'), '{{total | This place begins with {{ and does not end in the same line. Write }} behind its name.'],
    [p('{{#lines}}') + table(row('{{/lines}}')), '{{#lines}} | {{#lines}} begins outside of a table and ends in it. Both have to stand in the table, or both outside.'],
    [table(row('{{#lines}}')) + p('{{/lines}}'), '{{#lines}} | {{#lines}} begins in a table and ends outside of it. Both have to stand in the table, or both outside.'],
    [table(row('{{#lines}}{{part}}', '{{/lines}}{{#none}}', '{{/none}}')), '{{/lines}}{{#none}} | {{#none}} stands in the same row as {{#lines}}, and a row can be there again for only one of them. Give each of them a table of its own.'],
    [p('{{#lines}}') + p('a{{/lines}}{{#none}}') + p('{{/none}}'), 'a{{/lines}}{{#none}} | {{#none}} begins in a line in which another part ends. Give each of them a line of its own.'],
    [`<w:p>${r('{{#lines}}x')}<w:hyperlink r:id="rId1">${r('{{/lines}}y')}</w:hyperlink></w:p>`, '{{#lines}}x{{/lines}}y | {{#lines}} and {{/lines}} have to stand in the same words: one of them is in a link or in a field, and the other one is not.'],
    ['<w:p><w:r><w:instrText> MERGEFIELD {{total}} </w:instrText></w:r></w:p>', ' | A place stands in the code of a field, where nobody would put a value in. Write it into the text.'],
    ['<w:p><w:r><w:drawing><wp:docPr id="1" descr="{{total}}"/></w:drawing></w:r></w:p>', ' | {{total}} stands behind a picture or a link, where nobody would put a value in. Write it into the text.'],
  ])('%s', (body, problem) => {
    expect(problemsOf('docx', wordFile(body))).toEqual([problem])
  })

  test('all of it at once, and no file is written', () => {
    const template = readTemplate('docx', wordFile(p('{{#lines}}') + p('{{x y}}')).bytes())
    expect(template.problems).toHaveLength(2)
    expect(template.fill(DATA, TYPE, WRITING)).toMatchObject({ ok: false, message: expect.stringContaining('The template has a mistake in “{{x y}}”') })
  })

  test('a place in a part of the file that nobody fills', () => {
    const file = wordFile(p('x'))
    file.add('word/charts/chart1.xml', '<c:chartSpace>{{total}}</c:chartSpace>', { type: 'drawingml.chart+xml', kind: 'chart', of: 'word/document.xml' })
    file.add('word/diagrams/data1.xml', '<dgm:dataModel>{{at}}</dgm:dataModel>', { type: 'drawingml.diagramData+xml', kind: 'diagramData', of: 'word/document.xml' })
    expect(problemsOf('docx', file)).toEqual([
      ' | {{total}} stands in a part of the file in which no place is filled: the numbers of a chart or their names. Only the titles of a chart and of its axes can have places.',
      ' | {{at}} stands in a part of the file in which no place is filled: a SmartArt drawing. Write it into the text.',
    ])
  })

  test('a program in the file, and something that it loads from elsewhere', () => {
    const file = wordFile(p('x'))
    file.write('word/vbaProject.bin', '')
    file.write('word/_rels/document.xml.rels', file.text('word/_rels/document.xml.rels').replace('</Relationships>', '<Relationship Id="a" Type="x/image" Target="http://evil.test/p.png" TargetMode="External"/><Relationship Id="b" Type="x/hyperlink" Target="http://good.test" TargetMode="External"/></Relationships>'))
    expect(problemsOf('docx', file)).toEqual([' | This file holds a program (a macro). Save it without one: as a Word document (.docx), an Excel workbook (.xlsx) or a PowerPoint presentation (.pptx).', ' | This file loads something from another place when somebody opens it: http://evil.test/p.png. Put the picture or the table into the file itself.'])
  })

  test('a file that is something else, is broken, or would unpack a thing that is no text', () => {
    const says = (bytes: Uint8Array) => readTemplate('docx', bytes).problems.map(({ message }) => message.slice(0, 48))
    expect([says(new Uint8Array()), says(new TextEncoder().encode('Hello')), says(wordFile(p('x')).bytes().slice(0, 500))]).toEqual(Array.from({ length: 3 }, () => ['This is no file of Word, Excel or PowerPoint, or']))
    expect(readTemplate('xlsx', wordFile(p('x')).bytes()).problems).toEqual([{ where: '', message: 'This is no file of Excel (.xlsx), as its name says.' }])
    const entity = wordFile(p('{{total}}'))
    entity.write('word/document.xml', `<!DOCTYPE w:document [<!ENTITY a "b">]>${entity.text('word/document.xml')}`)
    expect(problemsOf('docx', entity)[0]).toContain('This part of the file cannot be read.')
    const other = wordFile(p('{{total}}'))
    other.write('word/document.xml', other.text('word/document.xml').replaceAll('w:', 'x:'))
    expect(problemsOf('docx', other)[0]).toContain('This part of the file cannot be read.')
  })
})

test('the same data give the same bytes, and other data never find a trace of those before', () => {
  const template = readTemplate('docx', wordFile(p('{{#lines}}') + p('{{part}}') + p('{{/lines}}') + p('{{free letter}}')).bytes())
  const write = (data: Json) => {
    const written = template.fill(data, TYPE, WRITING)
    if (!written.ok) throw new Error(written.message)
    expectWhole(written.bytes)
    return written.bytes
  }
  const [first, other, again] = [write(DATA), write({ ...DATA, letter: '1. x', lines: [] }), write(DATA)]
  expect(again).toEqual(first)
  expect(linesOf(other)).toEqual(['x'])
  expect(linesOf(first)).toEqual(['P-1', 'P-2', 'P-3', 'Dear all'])
})

test('a file never grows without an end, whatever lists in lists make of it', () => {
  const many = Array.from({ length: 2_000 }, () => ({}))
  const type = fields({ a: list(fields({})), b: list(fields({})), c: list(fields({})) })
  const written = readTemplate('docx', wordFile(p('{{#a}}{{#b}}{{#c}}some words{{/c}}{{/b}}{{/a}} x')).bytes()).fill({ a: many, b: many, c: many }, type, WRITING)
  expect(written).toEqual({ ok: false, message: 'With these values the file would be too large. Give it fewer entries, or write several files.' })
})
