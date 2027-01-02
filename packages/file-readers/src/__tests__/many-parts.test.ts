/**
 * Small files that name tens of thousands of sheets, slides or pictures. Each of them was looked for among all the others, with two reads of
 * the markup for each: a workbook of 300 KB kept its reader busy for more than a minute. In a Word file of 80 KB each of 8,000 styles was based on
 * the one before it, and each paragraph went through all of them: 42 seconds.
 */
import { describe, expect, test } from 'bun:test'
import { convertDocx } from '../docx.ts'
import { byId, type Relationship } from '../office-package.ts'
import { convertPptx } from '../pptx.ts'
import { readTableSheets } from '../table-file.ts'
import { harmfulWorkbook, harmfulZip, TITLES } from '../testing/harmful-zip.ts'

const MANY = 30_000
/** With the search among all others each takes a minute or more. */
const LIMIT = 30_000
const KIND = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const MAIN = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const relations = (inside: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inside}</Relationships>`
const each = (make: (i: number) => string, times = MANY) => Array.from({ length: times }, (_, i) => make(i)).join('')

describe('a small file that names very many parts', () => {
  test('a workbook is refused at once', () => {
    const file = harmfulWorkbook({ before: TITLES }, { sheets: MANY })
    expect(file.length).toBeLessThan(400_000)
    expect(() => readTableSheets(file, { cells: 1_000_000, csvRows: 100_000, partBytes: 64 * 1024 * 1024 })).toThrow('too_large')
  }, LIMIT)

  test('a presentation is read', () => {
    const file = harmfulZip([
      { name: '_rels/.rels', before: relations(`<Relationship Id="a" Type="${KIND}/officeDocument" Target="ppt/presentation.xml"/>`) },
      { name: 'ppt/presentation.xml', before: `<p:presentation xmlns:p="${MAIN}" xmlns:r="${KIND}"><p:sldIdLst>${each((i) => `<p:sldId id="${i + 256}" r:id="r${i}"/>`)}</p:sldIdLst></p:presentation>` },
      { name: 'ppt/_rels/presentation.xml.rels', before: relations(each((i) => `<Relationship Id="r${i}" Type="${KIND}/slide" Target="slides/slide1.xml"/>`)) },
      { name: 'ppt/slides/slide1.xml', before: `<p:sld xmlns:p="${MAIN}"><p:cSld><p:spTree/></p:cSld></p:sld>` },
    ])
    expect(convertPptx(file).markdown.trimEnd()).toEndWith(`## Slide ${MANY}`)
  }, LIMIT)

  test('a Word file whose styles are each based on the one before is read, and what a style near by says holds', async () => {
    const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    const style = (i: number) => `<w:style w:type="paragraph" w:styleId="s${i}"><w:name w:val="S ${i}"/><w:basedOn w:val="s${Math.max(0, i - 1)}"/>${i === 20 ? '<w:rPr><w:strike/></w:rPr>' : ''}</w:style>`
    const file = harmfulZip([
      { name: '[Content_Types].xml', before: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
      { name: '_rels/.rels', before: relations(`<Relationship Id="a" Type="${KIND}/officeDocument" Target="word/document.xml"/>`) },
      { name: 'word/document.xml', before: `<w:document xmlns:w="${word}"><w:body>${each((i) => `<w:p><w:pPr><w:pStyle w:val="s${i}"/></w:pPr><w:r><w:t>w${i}</w:t></w:r></w:p>`, 8_000)}</w:body></w:document>` },
      { name: 'word/_rels/document.xml.rels', before: relations(`<Relationship Id="s" Type="${KIND}/styles" Target="styles.xml"/>`) },
      { name: 'word/styles.xml', before: `<w:styles xmlns:w="${word}">${each(style, 8_000)}</w:styles>` },
    ])
    expect(file.length).toBeLessThan(100_000)
    const { markdown } = await convertDocx(file)
    expect(markdown).toStartWith('w0\n\n')
    expect(markdown).toContain('\n\nw19\n\n~~w20~~ (removed)\n\n~~w21~~ (removed)\n\n')
    expect(markdown.trimEnd()).toEndWith('\n\nw7999')
  }, LIMIT)

  test('of two relationships with one id the first counts', () => {
    const one = (id: string, target: string): Relationship => ({ id, kind: 'image', target, external: false })
    const named = byId([one('r1', 'a.png'), one('r2', 'b.png'), one('r1', 'c.png')])
    expect([named.size, named.get('r1')?.target, named.get('r2')?.target, named.get('r3')]).toEqual([2, 'a.png', 'b.png', undefined])
  })
})
