/** Tables with many columns, in a document that somebody prints: no column is cut off, and no word is torn apart while there is another way. */
import { describe, expect, test } from 'bun:test'
import { wordFile } from '../blank.ts'
import { writeText } from '../index.ts'
import { roomOfColumns } from '../table-room.ts'
import { elementsNamed, mapXml } from '../xml-map.ts'
import { expectWhole, fields, fill, linesOf, partsOf, text, WRITING } from './office.ts'

const tableOf = (columns: number, words = 'Value') => {
  const row = (write: (column: number) => string) => `| ${Array.from({ length: columns }, (_, column) => write(column)).join(' | ')} |`
  return [row((column) => `Heading ${column + 1}`), row(() => '---'), row((column) => `${words} ${column + 1}`), row((column) => `${words} ${column + 1}`)].join('\n')
}
const word = (markdown: string, look?: Uint8Array): { bytes: Uint8Array; xml: string } => {
  const written = writeText('docx', markdown, WRITING, { look })
  if (!written.ok) throw new Error(written.message)
  expectWhole(written.bytes)
  return { bytes: written.bytes, xml: partsOf(written.bytes)['word/document.xml']! }
}
const sections = (xml: string) => [...xml.matchAll(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g)].map(([section]) => (section.includes('landscape') ? 'turned' : 'upright'))
const widthsOf = (xml: string) => [...xml.matchAll(/<w:tblGrid>(.*?)<\/w:tblGrid>/g)].map(([, grid]) => [...grid!.matchAll(/w:w="(\d+)"/g)].map(([, width]) => Number(width)))
/** In halves of a point, of the letters in the tables. */
const sizesOf = (xml: string) => [...new Set([...(/<w:tbl>[\s\S]*<\/w:tbl>/.exec(xml)?.[0] ?? '').matchAll(/<w:sz w:val="(\d+)"/g)].map(([, size]) => Number(size)))]

describe('a table in Word', () => {
  test('with few columns has the letters of the text, and wide columns for long words', () => {
    const { xml } = word('| No. | What was done |\n|-|-|\n| 1 | The pump of the second line was repaired and runs again since Monday |')
    const [[narrow, wide]] = widthsOf(xml) as [[number, number]]
    expect(narrow * 4).toBeLessThan(wide)
    expect([sections(xml), sizesOf(xml)]).toEqual([['upright'], []])
  })

  test('with more columns gets smaller letters, and then a page that is turned', () => {
    const [eight, twelve] = [word(tableOf(8)).xml, word(tableOf(14)).xml]
    expect([sections(eight), sections(twelve)]).toEqual([['upright'], ['turned']])
    expect(sizesOf(eight)[0]).toBeGreaterThanOrEqual(16)
    expect(sizesOf(twelve)[0]).toBeGreaterThanOrEqual(14)
    for (const [xml, room] of [[eight, 11_906], [twelve, 16_838]] as const) expect(widthsOf(xml)[0]!.reduce((all, one) => all + one, 0)).toBeLessThan(room)
  })

  test('turns only its own page, with its heading and the sentence above it', () => {
    const { bytes, xml } = word(`# Report\n\nBefore.\n\n## Suppliers\n\nAll of them:\n\n${tableOf(14)}\n\nAfter.`)
    expect(sections(xml)).toEqual(['upright', 'turned', 'upright'])
    const [first, second, third] = xml.split('</w:sectPr>')
    expect([first!.includes('Before.'), second!.includes('Suppliers'), second!.includes('All of them:'), second!.includes('After.'), third!.includes('After.')]).toEqual([true, true, true, false, true])
    expect(xml).not.toContain('written here')
    // the empty one holds the end of the section
    expect(linesOf(bytes).slice(0, 5)).toEqual(['Report', 'Before.', '', 'Suppliers', 'All of them:'])
  })

  test('that is the whole text, or stands behind another one, leaves no empty page', () => {
    expect(sections(word(tableOf(14)).xml)).toEqual(['turned'])
    expect(sections(word(`${tableOf(14)}\n\n${tableOf(14)}`).xml)).toEqual(['turned', 'turned'])
    expect(sections(word(`${tableOf(14)}\n\nText`).xml)).toEqual(['turned', 'upright'])
  })

  test('on a letter head has the head of the first page only once, and the numbers go on', () => {
    const section = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/><w:pgNumType w:start="5"/><w:titlePg/></w:sectPr>'
    const look = wordFile('<w:p><w:r><w:t>{{free text}}</w:t></w:r></w:p>')
    look.write('word/document.xml', look.text('word/document.xml').replace(/<w:sectPr\b[\s\S]*<\/w:sectPr>|(?=<\/w:body>)/, section))
    const { xml } = word(`Dear all\n\n${tableOf(14)}\n\nKind regards`, look.bytes())
    expect(sections(xml)).toEqual(['upright', 'turned', 'upright'])
    expect([xml.split('<w:titlePg').length - 1, xml.split('w:start="5"').length - 1, xml.split('w:val="nextPage"').length - 1]).toEqual([1, 1, 2])
  })

  test('with more columns than anybody reads is a paragraph for each row', () => {
    const { bytes, xml } = word(tableOf(40))
    expect(xml).not.toContain('<w:tbl>')
    expect(linesOf(bytes)).toHaveLength(2)
    expect(linesOf(bytes)[0]).toStartWith('Heading 1: Value 1; Heading 2: Value 2; ')
  })

  test('in a cell of a template has the width of that cell', () => {
    const cell = (width: number, words: string) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>${words}</w:t></w:r></w:p></w:tc>`
    const template = wordFile(`<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="5000"/></w:tblGrid><w:tr>${cell(2000, 'What')}${cell(5000, '{{free letter}}')}</w:tr></w:tbl><w:p/>`)
    const xml = partsOf(fill('docx', template, { letter: '| a | b |\n|-|-|\n| 1 | 2 |' }, fields({ letter: text })))['word/document.xml']!
    const inner = widthsOf(xml).at(-1)!.reduce((all, one) => all + one, 0)
    expect(inner).toBeGreaterThan(4_500)
    expect(inner).toBeLessThanOrEqual(5_000)
  })
})

test('a document has its code and its tables under the entry of the list they belong to, and a list stands apart from what comes next', () => {
  const { xml } = word('1. One\n\n   ```\n   code\n   ```\n\n   | a | b |\n   |-|-|\n   | 1 | 2 |\n\n2. Two\n\nBehind')
  const root = mapXml(xml)!
  expect(elementsNamed(root, 'w:tblInd')).toHaveLength(1)
  expect(/<w:ind w:left="360"\/>(?:(?!<\/w:p>)[\s\S])*code/.test(xml)).toBe(true)
  expect(new Set([...xml.matchAll(/<w:numId w:val="(\d+)"/g)].map(([, id]) => id)).size).toBe(1)
  // the last entry has the room of a paragraph behind it
  const entries = (markdown: string) => elementsNamed(mapXml(word(markdown).xml)!, 'w:p').length
  expect([word('- a\n- b\n\nText').xml.split('<w:contextualSpacing/>').length - 1, entries('- a\n- b\n\nText')]).toEqual([1, 3])
})

test('words that are longer than a column has room for make no other column narrow', () => {
  const [one, two] = [[{ text: 'x'.repeat(200) }], [{ text: 'Short words here' }]]
  const { widths, hasRoom } = roomOfColumns([[one, two]], 2, 400, [10, 9, 8], () => 10)
  expect(hasRoom).toBe(true)
  expect(widths[1]).toBeGreaterThanOrEqual(75)
})
