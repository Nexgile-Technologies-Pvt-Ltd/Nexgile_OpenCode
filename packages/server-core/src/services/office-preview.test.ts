import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'fs'
import { join } from 'path'
import { zipSync, strToU8 } from 'fflate'
import {
  OFFICE_PREVIEW_MAX_PICTURE_BYTES,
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

  it('an Excel workbook shows each sheet, with a formula\'s value', () => {
    const { html, parts } = convertOfficeBytes(bytes('book.xlsx'), 'xlsx')
    expect(parts).toBe(2)
    expect(html).toContain('<h2>Sales</h2>')
    expect(html).toContain('<h2>Costs</h2>')
    expect(html).toContain('<td>Region</td>')
    expect(html).toContain('<td class="n">42</td>')
    // openpyxl writes no result: it is worked out here
    expect(html).toContain('<td class="n">20</td>')
    expect(html).not.toContain('=B2*2')
  })

  it('an Excel workbook that was never calculated shows the results of its formulas, and only one that it does not know as a formula', () => {
    const formula = (ref: string, text: string, style = 0) => `<c r="${ref}" s="${style}"><f>${text}</f><v/></c>`
    const sheet = (rows: string) => strToU8(`<worksheet><sheetData>${rows}</sheetData></worksheet>`)
    const file = zipSync({
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Claims" sheetId="1" r:id="r1"/><sheet name="Sum &amp; more" sheetId="2" r:id="r2"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>'),
      'xl/styles.xml': strToU8('<styleSheet><numFmts count="1"><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;€&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="165"/></cellXfs></styleSheet>'),
      'xl/worksheets/sheet1.xml': sheet(
        `<row r="1"><c r="A1" s="1"><v>7.99</v></c><c r="B1"><v>61</v></c>${formula('C1', 'IF(B1&lt;=60,"none","50%")')}${formula('D1', 'ROUND(A1*50,0)/100', 1)}${formula('E1', 'B1&gt;60')}</row>`
        + `<row r="2"><c r="A2"><f>B1+1</f></c>${formula('B2', 'XLOOKUP(B1,A1:A9,B1:B9)')}</row>`),
      'xl/worksheets/sheet2.xml': sheet(`<row r="1">${formula('A1', 'Claims!D1*2', 1)}</row>`),
    })
    const { html } = convertOfficeBytes(file, 'xlsx')
    expect([...html.matchAll(/<td(?: class="n")?>([^<]+)<\/td>/g)].map(m => m[1])).toEqual(['7.99 €', '61', '50%', '4.00 €', 'TRUE', '62', '=XLOOKUP(B1,A1:A9,B1:B9)', '8.00 €'])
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

  /** A Word file of these paragraphs, with the parts a test needs beside them. */
  const word = (body: string, more: Record<string, string | Uint8Array> = {}) => convertOfficeBytes(zipSync({
    'word/document.xml': strToU8(`<w:document><w:body>${body}</w:body></w:document>`),
    ...Object.fromEntries(Object.entries(more).map(([name, data]) => [name, typeof data === 'string' ? strToU8(data) : data])),
  }), 'docx').html.replace(/^[\s\S]*<main>|<\/main>[\s\S]*$/g, '')
  const p = (text: string, pPr = '') => `<w:p><w:pPr>${pPr}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`
  const inList = (numId: number, level = 0) => `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>`

  it('a Word document numbers its lists, with their levels, and goes on after a paragraph between', () => {
    const level = (ilvl: number, format: string) => `<w:lvl w:ilvl="${ilvl}"><w:start w:val="1"/><w:numFmt w:val="${format}"/></w:lvl>`
    const numbering = `<w:numbering><w:abstractNum w:abstractNumId="7">${level(0, 'decimal')}${level(1, 'lowerLetter')}</w:abstractNum><w:abstractNum w:abstractNumId="8">${level(0, 'bullet')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="8"/></w:num></w:numbering>`
    const styles = `<w:styles><w:style w:styleId="Steps"><w:name w:val="Release steps"/><w:pPr>${inList(1)}</w:pPr></w:style><w:style w:styleId="LP"><w:name w:val="List Paragraph"/></w:style></w:styles>`
    const html = word(
      p('Freeze', inList(1)) + p('Tell the teams', inList(1, 1)) + p('Close the gate', inList(1, 1)) + p('Check', '<w:pStyle w:val="Steps"/>')
      + p('Wait a day.', '<w:pStyle w:val="LP"/>') + p('Open again', inList(1)) + p('Mail', inList(1, 1)) + p('eu-north', inList(2)) + p('Out of the list', `<w:pStyle w:val="Steps"/>${inList(0)}`),
      { 'word/numbering.xml': numbering, 'word/styles.xml': styles },
    )
    expect(html).toBe([
      '<ol><li>Freeze<ol type="a"><li>Tell the teams</li><li>Close the gate</li></ol></li><li>Check</li></ol>',
      '<p>Wait a day.</p>',
      '<ol start="3"><li>Open again<ol type="a"><li>Mail</li></ol></li></ol><ul><li>eu-north</li></ul>',
      '<p>Out of the list</p>',
    ].join('\n'))
  })

  it('a Word document shows "List Bullet 2" inside the line above, and a list that counts anew', () => {
    const one = (id: number, format: string) => `<w:abstractNum w:abstractNumId="${id}"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/></w:lvl></w:abstractNum>`
    const numbering = `<w:numbering>${one(1, 'bullet')}${one(2, 'decimal')}<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="2"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num></w:numbering>`
    const style = (id: string, name: string, numId: number) => `<w:style w:styleId="${id}"><w:name w:val="${name}"/><w:pPr><w:numPr><w:numId w:val="${numId}"/></w:numPr></w:pPr></w:style>`
    const styles = `<w:styles>${style('B', 'List Bullet', 1)}${style('B2', 'List Bullet 2', 1)}${style('B3', 'List Bullet 3', 1)}${style('N', 'List Number', 2)}</w:styles>`
    const as = (id: string) => `<w:pStyle w:val="${id}"/>`
    const html = word(
      p('one', as('B')) + p('two', as('B2')) + p('three', as('B3')) + p('four', as('B')) + p('first', as('N')) + p('inner', as('B2')) + p('second', as('N')) + p('Then') + p('fifth', `${as('N')}<w:numPr><w:numId w:val="3"/></w:numPr>`),
      { 'word/numbering.xml': numbering, 'word/styles.xml': styles },
    )
    expect(html).toBe([
      '<ul><li>one<ul><li>two<ul><li>three</li></ul></li></ul></li><li>four</li></ul><ol><li>first<ul><li>inner</li></ul></li><li>second</li></ol>',
      '<p>Then</p>',
      '<ol start="5"><li>fifth</li></ol>',
    ].join('\n'))
  })

  it('a Word document leaves none of its text out: content controls, text boxes, notes and formulas', () => {
    const box = (text: string) => `<w:txbxContent>${p(text)}</w:txbxContent>`
    const drawn = `<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:wsp><wps:txbx>${box('Order arrives')}</wps:txbx></wps:wsp></w:drawing></mc:Choice><mc:Fallback><w:pict>${box('Order arrives')}</w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>`
    const html = word(
      `<w:sdt><w:sdtContent>${p('Contents')}</w:sdtContent></w:sdt>${drawn}`
      + '<w:p><w:r><w:br w:type="page"/><w:t>Frozen</w:t><w:footnoteReference w:id="2"/></w:r><m:oMath><m:r><m:t>a=b</m:t></m:r></m:oMath></w:p>'
      + `<w:tbl><w:tr><w:tc>${p('One')}${p('Two')}</w:tc><w:tc><w:tbl><w:tr><w:tc>${p('Inner')}</w:tc></w:tr></w:tbl>${p('')}</w:tc></w:tr></w:tbl>`,
      { 'word/footnotes.xml': `<w:footnotes><w:footnote w:id="2">${p('Until the 27th.')}</w:footnote></w:footnotes>` },
    )
    expect(html).toBe([
      '<p>Contents</p>',
      '<div class="box"><p>Order arrives</p></div>',
      '<p>Frozen<sup>1</sup>a=b</p>',
      '<table><tr><td>One<br>Two</td><td><table><tr><td>Inner</td></tr></table></td></tr></table>',
      '<hr><ol class="note"><li>Until the 27th.</li></ol>',
    ].join('\n'))
  })

  it('shows the pictures of a document and of a deck, and names what it cannot draw', () => {
    const rels = '<Relationships><Relationship Id="r1" Target="media/a.png"/><Relationship Id="r2" Target="media/b.emf"/></Relationships>'
    const drawing = (id: string, description: string) => `<w:p><w:r><w:drawing><wp:inline><wp:docPr descr="${description}"/><a:blip r:embed="${id}"/></wp:inline></w:drawing></w:r></w:p>`
    const chart = '<w:p><w:r><w:drawing><a:graphicData><c:chart r:id="r9"/></a:graphicData></w:drawing></w:r></w:p>'
    const files = { 'word/_rels/document.xml.rels': rels, 'word/media/a.png': new Uint8Array([1, 2, 3]), 'word/media/b.emf': new Uint8Array([4]) }
    expect(word(drawing('r1', 'The &quot;gate&quot;') + drawing('r2', '') + chart, files)).toBe([
      '<p><img src="data:image/png;base64,AQID" alt="The &quot;gate&quot;"></p>',
      '<p><span class="note">[A picture that this preview does not show]</span></p>',
      '<p><span class="note">[A chart that this preview does not show]</span></p>',
    ].join('\n'))
    const large = { ...files, 'word/media/a.png': new Uint8Array(OFFICE_PREVIEW_MAX_PICTURE_BYTES - 1) }
    expect(word(drawing('r1', 'First') + drawing('r1', 'Second'), large)).toContain('[A picture (Second) that this preview does not show]')

    const slide = '<p:sld><p:cSld><p:spTree><p:pic><p:nvPicPr><p:cNvPr descr="Map"/></p:nvPicPr><p:blipFill><a:blip r:embed="r1"/></p:blipFill></p:pic>'
      + '<p:grpSp><p:sp><p:txBody><a:p><a:r><a:t>Grouped</a:t></a:r></a:p></p:txBody></p:sp></p:grpSp><p:graphicFrame><c:chart r:id="r3"/></p:graphicFrame></p:spTree></p:cSld></p:sld>'
    const deck = convertOfficeBytes(zipSync({
      'ppt/presentation.xml': strToU8('<p:presentation><p:sldIdLst><p:sldId r:id="s1"/></p:sldIdLst></p:presentation>'),
      'ppt/_rels/presentation.xml.rels': strToU8('<Relationships><Relationship Id="s1" Target="slides/slide1.xml"/></Relationships>'),
      'ppt/slides/slide1.xml': strToU8(slide),
      'ppt/slides/_rels/slide1.xml.rels': strToU8('<Relationships><Relationship Id="r1" Target="../media/a.png"/></Relationships>'),
      'ppt/media/a.png': new Uint8Array([1, 2, 3]),
    }), 'pptx').html
    expect(deck).toContain('<img src="data:image/png;base64,AQID" alt="Map"><ul><li>Grouped</li></ul><span class="note">[A chart that this preview does not show]</span>')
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
