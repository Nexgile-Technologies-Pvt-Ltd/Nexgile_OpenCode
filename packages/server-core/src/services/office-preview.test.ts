import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { zipSync, strToU8 } from 'fflate'
import {
  OfficePreviewError,
  columnIndex,
  columnName,
  convertOfficeBytes,
  officePreviewFormat,
  parseXml,
  previewOfficeFile,
} from './office-preview'

const fixture = (name: string) => join(import.meta.dir, '__fixtures__', 'office', name)
const bytes = (name: string) => new Uint8Array(readFileSync(fixture(name)))

describe('Office previews (ART-02 #235)', () => {
  it('knows the formats by extension, any case', () => {
    expect(officePreviewFormat('/a/Report.DOCX')).toBe('docx')
    expect(officePreviewFormat('C:\\x\\book.xlsx')).toBe('xlsx')
    expect(officePreviewFormat('deck.pptx')).toBe('pptx')
    expect(officePreviewFormat('old.doc')).toBeNull()
  })

  it('a Word document keeps its headings and its table', () => {
    const { html, parts } = convertOfficeBytes(bytes('report.docx'), 'docx', 'report.docx')
    expect(parts).toBe(1)
    expect(html).toContain('<h1>Quarterly report</h1>')
    expect(html).toContain('<h2>Details</h2>')
    expect(html).toContain('<p>Revenue grew.</p>')
    expect(html).toMatch(/<table><tr><td>Region<\/td><td>Sales<\/td><\/tr><tr><td>EU<\/td><td>42<\/td><\/tr><\/table>/)
  })

  it('an Excel workbook shows each sheet, with a formula\'s value or the formula', () => {
    const { html, parts } = convertOfficeBytes(bytes('book.xlsx'), 'xlsx')
    expect(parts).toBe(2)
    expect(html).toContain('<h2>Sales</h2>')
    expect(html).toContain('<h2>Costs</h2>')
    expect(html).toContain('<td>Region</td>')
    expect(html).toContain('<td class="n">42</td>')
    // openpyxl writes no cached value: the formula shows rather than an empty cell
    expect(html).toContain('<td>=B2*2</td>')
  })

  it('an Excel workbook shows dates and money as Excel does, and says which sheet is hidden (#1239)', () => {
    const cell = (ref: string, style: number, value: string) => `<c r="${ref}" s="${style}"><v>${value}</v></c>`
    const file = zipSync({
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Prices" sheetId="1" r:id="r1"/><sheet name="Margins" sheetId="2" state="hidden" r:id="r2"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>'),
      'xl/styles.xml': strToU8('<styleSheet><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;€&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="9"/></cellXfs></styleSheet>'),
      'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData><row r="1">${cell('A1', 1, '46082')}${cell('B1', 2, '1129.9')}${cell('C1', 3, '0.2')}${cell('D1', 0, '46082')}</row></sheetData></worksheet>`),
      'xl/worksheets/sheet2.xml': strToU8(`<worksheet><sheetData><row r="1">${cell('A1', 0, '1.5')}</row></sheetData></worksheet>`),
    })
    const { html } = convertOfficeBytes(file, 'xlsx')
    expect([...html.matchAll(/<td class="n">([^<]*)<\/td>/g)].map(m => m[1])).toEqual(['2026-03-01', '1,129.90 €', '20%', '46082', '1.5'])
    expect(html).toContain('<h2>Prices</h2>')
    expect(html).toContain('<h2>Margins <small class="note">(hidden sheet)</small></h2>')
  })

  it('a PowerPoint deck shows its slides in order with titles and text', () => {
    const { html, parts } = convertOfficeBytes(bytes('deck.pptx'), 'pptx')
    expect(parts).toBe(3)
    const titles = [...html.matchAll(/<h2>(Slide \d title)<\/h2>/g)].map(m => m[1])
    expect(titles).toEqual(['Slide 1 title', 'Slide 2 title', 'Slide 3 title'])
    expect(html).toContain('<li>Point A0</li><li>Point B0</li>')
  })

  it('every page has the no-network policy and no script', () => {
    for (const [name, format] of [['report.docx', 'docx'], ['book.xlsx', 'xlsx'], ['deck.pptx', 'pptx']] as const) {
      const { html } = convertOfficeBytes(bytes(name), format)
      expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"`)
      expect(html).not.toMatch(/<script/i)
    }
  })

  it('escapes text, so markup inside a document is shown, never run', () => {
    const doc = `<?xml version="1.0"?><w:document xmlns:w="w"><w:body><w:p><w:r><w:t>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;img src=x onerror=1&gt;</w:t></w:r></w:p></w:body></w:document>`
    const file = zipSync({ 'word/document.xml': strToU8(doc) })
    const { html } = convertOfficeBytes(file, 'docx')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;img src=x onerror=1&gt;')
    expect(html).not.toContain('<img')
  })

  it('a file that is not an Office document fails with a clear error', () => {
    expect(() => convertOfficeBytes(strToU8('not a zip'), 'docx')).toThrow(OfficePreviewError)
    const empty = zipSync({ 'x.txt': strToU8('x') })
    try {
      convertOfficeBytes(empty, 'xlsx')
      throw new Error('expected a failure')
    } catch (err) {
      expect(err).toBeInstanceOf(OfficePreviewError)
      expect((err as OfficePreviewError).code).toBe('unreadable')
    }
  })

  it('caches by digest: the same bytes convert once', async () => {
    const first = await previewOfficeFile(fixture('report.docx'))
    const second = await previewOfficeFile(fixture('report.docx'))
    expect(second).toBe(first)
    expect(first.digest).toMatch(/^docx:[0-9a-f]{64}$/)
    // The file's size, for the card under a turn (ART-44)
    expect(first.size).toBe((await import('node:fs')).statSync(fixture('report.docx')).size)
  })

  it('reads XML entities, CDATA and self-closing tags', () => {
    const root = parseXml('<a x="1 &amp; 2"><b/><c>t&#x41;<![CDATA[<raw>]]></c></a>')
    const a = root.children[0]!
    expect(a.attrs.x).toBe('1 & 2')
    expect(a.children.map(c => c.name)).toEqual(['b', 'c'])
    expect(a.children[1]!.text).toBe('tA<raw>')
  })

  it('column letters round-trip', () => {
    expect(columnIndex('A1')).toBe(0)
    expect(columnIndex('AB12')).toBe(27)
    expect(columnName(0)).toBe('A')
    expect(columnName(27)).toBe('AB')
    expect(columnName(701)).toBe('ZZ')
  })
})
