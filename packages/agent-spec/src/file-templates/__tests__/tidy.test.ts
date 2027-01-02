/** What programs of an office leave in a file: other prefixes, other kinds of file, and what was meant for colleagues only. */
import { describe, expect, test } from 'bun:test'
import { excelFile, textCell, wordFile } from '../blank.ts'
import { readTemplate } from '../index.ts'
import type { OfficeFile } from '../office-file.ts'
import { blankPowerPoint } from '../slides.ts'
import { withUsualNames } from '../tidy.ts'
import { mapXml } from '../xml-map.ts'
import type { Json } from '../../schema/values.ts'
import { cellsOf, fields, fill, linesOf, list, partsOf, text, WRITING } from './office.ts'

const TYPE = fields({ name: text, lines: list(fields({ part: text })) })
const DATA: Json = { name: 'Ada', lines: [{ part: 'P-1' }, { part: 'P-2' }] }
const p = (words: string) => `<w:p><w:r><w:t>${words}</w:t></w:r></w:p>`
const written = (file: OfficeFile) => partsOf(fill('docx', file, DATA, TYPE))
const TYPES = '[Content_Types].xml'

describe('a file saved as a template', () => {
  test.each([
    ['docx', () => wordFile(p('Dear {{name}}')), 'wordprocessingml.document.main', 'wordprocessingml.template.main'],
    ['xlsx', () => excelFile([{ name: 'A', rows: `<row r="1">${textCell('A1', '{{name}}')}</row>` }]), 'spreadsheetml.sheet.main', 'spreadsheetml.template.main'],
    ['pptx', () => blankPowerPoint(), 'presentationml.presentation.main', 'presentationml.template.main'],
    ['pptx', () => blankPowerPoint(), 'presentationml.presentation.main', 'presentationml.slideshow.main'],
  ] as const)('of %s becomes a document', (kind, make, document, other) => {
    const file = make()
    file.write(TYPES, file.text(TYPES).replace(document, other))
    expect(readTemplate(kind, file.bytes()).problems).toEqual([])
    const types = partsOf(fill(kind, file, DATA, TYPE))[TYPES]!
    expect(types).toContain(document)
    expect(types).not.toContain(other)
  })
})

describe('a letter that somebody had already', () => {
  test('goes out without the template of the company it was made of, and without the addresses of its last mail merge', () => {
    const file = wordFile(p('Dear {{name}}'))
    file.add('word/settings.xml', '<w:settings xmlns:w="w" xmlns:r="r"><w:mailMerge><w:dataSource r:id="rId8"/></w:mailMerge><w:attachedTemplate r:id="rId9"/><w:zoom w:percent="100"/></w:settings>', { type: 'wordprocessingml.settings+xml', kind: 'settings', of: 'word/document.xml' })
    const relation = (id: string, kind: string, target: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="${target}" TargetMode="External"/>`
    file.write('word/_rels/settings.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relation('rId8', 'mailMergeSource', 'file:///C:/customers.xlsx')}${relation('rId9', 'attachedTemplate', 'file:///S:/Letter.dotx')}</Relationships>`)
    const parts = written(file)
    expect(parts['word/settings.xml']).toBe('<w:settings xmlns:w="w" xmlns:r="r"><w:zoom w:percent="100"/></w:settings>')
    expect(JSON.stringify(parts)).not.toMatch(/customers\.xlsx|Letter\.dotx/)
  })

  test('goes out without the comments of colleagues and their names, and the text that they stood at stays', () => {
    const file = wordFile('<w:p><w:commentRangeStart w:id="0"/><w:r><w:t>Dear {{name}}</w:t></w:r><w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r></w:p>')
    file.add('word/comments.xml', '<w:comments><w:comment w:author="Grace">cheaper? {{x}}</w:comment></w:comments>', { type: 'wordprocessingml.comments+xml', kind: 'comments', of: 'word/document.xml' })
    file.add('word/people.xml', '<w15:people>Grace</w15:people>', { type: 'wordprocessingml.people+xml', kind: 'people', of: 'word/document.xml' })
    const parts = written(file)
    expect(linesOf(fill('docx', file, DATA, TYPE))).toEqual(['Dear Ada'])
    expect(JSON.stringify(parts)).not.toMatch(/Grace|cheaper|comments?\b/i)
  })

  test('keeps its first picture of itself to itself, and the titles that it remembers only when they say nothing wrong', () => {
    const file = wordFile(p('{{name}}'))
    const properties = (title: string) => `<Properties xmlns:vt="vt"><HeadingPairs><vt:vector/></HeadingPairs><TitlesOfParts><vt:vector><vt:lpstr>${title}</vt:lpstr></vt:vector></TitlesOfParts><Company>Nordwind</Company></Properties>`
    file.add('docProps/thumbnail.xml', '<x/>', { type: 'x+xml', kind: 'metadata/thumbnail', of: '' })
    file.add('docProps/app.xml', properties('Dear {{name}}'), { type: 'extended-properties+xml', kind: 'extended-properties', of: '' })
    expect(written(file)['docProps/app.xml']).toBe('<Properties xmlns:vt="vt"><Company>Nordwind</Company></Properties>')
    expect(Object.keys(written(file))).not.toContain('docProps/thumbnail.xml')
    file.write('docProps/app.xml', properties('Offer'))
    expect(written(file)['docProps/app.xml']).toBe(properties('Offer'))
  })

  test('has no braces in the names of its fields, and marks of old versions around a name do not cut it', () => {
    const file = wordFile('<w:sdt><w:sdtPr><w:alias w:val="{{name}}"/><w:tag w:val="{{name}}"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>{{na</w:t></w:r><w:smartTag w:uri="x" w:element="PersonName"><w:smartTagPr><w:attr w:name="x" w:val="y"/></w:smartTagPr><w:r><w:t>me}}</w:t></w:r></w:smartTag></w:p></w:sdtContent></w:sdt>')
    expect(linesOf(fill('docx', file, DATA, TYPE))).toEqual(['Ada'])
    expect(written(file)['word/document.xml']).toContain('<w:alias w:val="name"/><w:tag w:val="name"/>')
  })
})

describe('other prefixes', () => {
  const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

  test.each([
    ['a prefix where Excel has none', `<x:worksheet xmlns:x="${S}"><x:c r="A1" t="s"/></x:worksheet>`, `<worksheet xmlns="${S}"><c r="A1" t="s"/></worksheet>`],
    ['the prefixes that Python writes', `<ns0:worksheet xmlns:ns0="${S}" xmlns:ns1="${R}"><ns0:drawing ns1:id="a ns0:b"/></ns0:worksheet>`, `<worksheet xmlns="${S}" xmlns:r="${R}"><drawing r:id="a ns0:b"/></worksheet>`],
    ['none where Word and PowerPoint have one', '<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><title val="1"><a:p/></title></chartSpace>', '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:title val="1"><a:p/></c:title></c:chartSpace>'],
    ['the names of the strict standard', '<x:p xmlns:x="http://purl.oclc.org/ooxml/drawingml/main"/>', '<a:p xmlns:a="http://purl.oclc.org/ooxml/drawingml/main"/>'],
  ])('%s', (_, xml, usual) => {
    expect(withUsualNames(xml)).toBe(usual)
    expect(mapXml(usual)).not.toBeNull()
  })

  test.each([
    ['the usual ones', `<worksheet xmlns="${S}" xmlns:r="${R}"><c r="A1"/></worksheet>`],
    ['a prefix that means something else further down', `<x:worksheet xmlns:x="${S}"><y:z xmlns:x="other" xmlns:y="y"><x:c/></y:z></x:worksheet>`],
    ['the usual name for something else', '<q:p xmlns:q="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:a="other"><a:b/></q:p>'],
    ['something that is no file of an office', '<x:a xmlns:x="other"/>'], ['no XML', '<x:a xmlns:x="'], ['nothing', ''],
  ])('%s stay as they are', (_, xml) => {
    expect(withUsualNames(xml)).toBe(xml)
  })

  test('a whole workbook that has them is filled', () => {
    const file = excelFile([{ name: 'A', rows: `<row r="1">${textCell('A1', '{{#lines}}{{part}}')}${textCell('B1', '{{/lines}}')}</row>` }])
    for (const name of ['xl/workbook.xml', 'xl/worksheets/sheet1.xml']) file.write(name, file.text(name).replace(/<(\/?)(?=[a-z])/g, '<$1x:').replace(/xmlns="/, 'xmlns:x="'))
    expect(file.text('xl/worksheets/sheet1.xml')).toContain('<x:c r="A1"')
    expect(cellsOf(fill('xlsx', file, DATA, TYPE))).toMatchObject({ A1: '"P-1"', A2: '"P-2"' })
  })
})

test('what a file says of itself is filled too: its properties, and what stands behind the fields of a cover page', () => {
  const file = wordFile(p('x'))
  file.add('docProps/core.xml', '<cp:coreProperties xmlns:dc="dc"><dc:title>Offer for {{name}}, {{remark}}</dc:title><dc:subject>Lines {{#lines}}{{part}} {{/lines}}</dc:subject><dc:creator>Nordwind</dc:creator><dc:description>Dear {{na</dc:description></cp:coreProperties>', { type: 'core-properties+xml', kind: 'metadata/core-properties', of: '' })
  file.add('customXml/item1.xml', '<CoverPageProperties xmlns="x"><Abstract>For {{name}}</Abstract></CoverPageProperties>', { type: 'x+xml', kind: 'customXml', of: 'word/document.xml' })
  const type = fields({ name: text, 'remark?': text, lines: list(fields({ part: text })) })
  const parts = partsOf(fill('docx', file, { ...(DATA as object), name: 'A & B\nC' } as Json, type, WRITING))
  // the beginning of a place, where Word has cut the first line, says nothing
  expect(parts['docProps/core.xml']).toBe('<cp:coreProperties xmlns:dc="dc"><dc:title>Offer for A &amp; B C, </dc:title><dc:subject>Lines P-1 P-2 </dc:subject><dc:creator>Nordwind</dc:creator><dc:description></dc:description></cp:coreProperties>')
  expect(parts['customXml/item1.xml']).toBe('<CoverPageProperties xmlns="x"><Abstract>For A &amp; B C</Abstract></CoverPageProperties>')
})

test('the title of a chart and of its axis is filled, in Word and in Excel', () => {
  const title = (words: string) => `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr b="1"/><a:t>${words}</a:t></a:r></a:p></c:rich></c:tx></c:title>`
  const chart = `<c:chartSpace xmlns:c="c" xmlns:a="a"><c:chart>${title('Sales of {{na')
    .replace('</a:r></a:p>', '</a:r><a:r><a:t>me}}</a:t></a:r></a:p>')}<c:plotArea><c:valAx>${title('{{#lines}}{{part}} {{/lines}}')}</c:valAx><c:ser><c:cat><c:strCache><c:pt><c:v>Q1</c:v></c:pt></c:strCache></c:cat></c:ser></c:plotArea></c:chart></c:chartSpace>`
  const word = wordFile(p('x'))
  word.add('word/charts/chart1.xml', chart, { type: 'drawingml.chart+xml', kind: 'chart', of: 'word/document.xml' })
  const excel = excelFile([{ name: 'A', rows: `<row r="1">${textCell('A1', '{{name}}')}</row>` }])
  excel.add('xl/drawings/drawing1.xml', '<xdr:wsDr xmlns:xdr="xdr" xmlns:a="a"/>', { type: 'drawing+xml', kind: 'drawing', of: 'xl/worksheets/sheet1.xml' })
  excel.add('xl/charts/chart1.xml', chart.replace('<c:v>Q1', '<c:v>{{name}}'), { type: 'drawingml.chart+xml', kind: 'chart', of: 'xl/drawings/drawing1.xml' })
  const inWord = partsOf(fill('docx', word, DATA, TYPE))['word/charts/chart1.xml']!
  const inExcel = partsOf(fill('xlsx', excel, DATA, TYPE))['xl/charts/chart1.xml']!
  for (const xml of [inWord, inExcel]) expect([...xml.matchAll(/<a:t>([^<]*)/g)].map(([, words]) => words).join('')).toBe('Sales of AdaP-1 P-2 ')
  expect(inWord).toContain('<c:v>Q1</c:v>')
  // what it remembers of the cells was that of the template. Excel reads them again
  expect(inExcel).not.toContain('strCache')
})
