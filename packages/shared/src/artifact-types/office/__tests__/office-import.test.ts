import { describe, expect, it } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { docxToMarkdown, OfficeImportError, pptxToSlides } from '../office-import.ts'

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const p = (text: string, style?: string, extra = '') =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
const li = (text: string, numId: number, ilvl = 0) => p(text, undefined, `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`)
const cell = (text: string) => `<w:tc>${p(text)}</w:tc>`

function docx(body: string, extra: Record<string, string> = {}): Uint8Array {
  return zipSync({
    'word/document.xml': strToU8(`<w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`),
    'word/_rels/document.xml.rels': strToU8('<Relationships><Relationship Id="rId9" Type="hyperlink" Target="https://example.com/a" TargetMode="External"/></Relationships>'),
    'word/styles.xml': strToU8('<w:styles><w:style w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="Kop2"><w:name w:val="heading 2"/></w:style></w:styles>'),
    'word/numbering.xml': strToU8(
      '<w:numbering><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>',
    ),
    ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, strToU8(v)])),
  })
}

describe('docxToMarkdown (ART-44)', () => {
  it('keeps headings, inline styles, links, lists and tables', () => {
    const body =
      p('Quarterly report', 'Title') +
      p('Summary', 'Heading1') +
      '<w:p><w:r><w:t xml:space="preserve">Sales </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>grew</w:t></w:r><w:r><w:t xml:space="preserve"> by </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>10%</w:t></w:r><w:r><w:t xml:space="preserve"> — see </w:t></w:r><w:hyperlink r:id="rId9"><w:r><w:t>the site</w:t></w:r></w:hyperlink></w:p>' +
      p('Details', 'Kop2') +
      li('Alpha', 1) + li('Nested', 1, 1) + li('Beta', 1) +
      li('First', 2) + li('Second', 2) +
      `<w:tbl><w:tr>${cell('Region')}${cell('Total')}</w:tr><w:tr>${cell('North')}${cell('1 | 2')}</w:tr></w:tbl>` +
      p('# not a heading') +
      '<w:p><w:r><w:drawing/></w:r></w:p>'
    const { content, dropped } = docxToMarkdown(docx(body, { 'word/comments.xml': '<w:comments/>' }))
    expect(content).toBe(
      [
        '# Quarterly report',
        '# Summary',
        'Sales **grew** by *10%* — see [the site](https://example.com/a)',
        '## Details',
        '- Alpha\n   - Nested\n- Beta',
        '1. First\n2. Second',
        '| Region | Total |\n| --- | --- |\n| North | 1 \\| 2 |',
        '\\# not a heading',
      ].join('\n\n') + '\n',
    )
    expect(dropped).toEqual(['images and drawings', 'comments'])
  })

  it('reads List Bullet and List Number styles as lists, and skips tracked deletions', () => {
    const body = p('One', 'ListBullet') + p('Two', 'ListBullet') + p('Sub', 'ListBullet2') + '<w:p><w:del><w:r><w:delText>gone</w:delText></w:r></w:del><w:ins><w:r><w:t>kept</w:t></w:r></w:ins></w:p>'
    const { content, dropped } = docxToMarkdown(docx(body))
    expect(content).toBe('- One\n- Two\n   - Sub\n\nkept\n')
    expect(dropped[0]).toStartWith('tracked changes')
  })

  it('text that looks like a tag or an entity stays the text it is', () => {
    const { content } = docxToMarkdown(docx(p('List&lt;String&gt; &amp; Map&lt;K, V&gt;, written &amp;lt;b&amp;gt;') + p('R&amp;D at AT&amp;T;')))
    expect(content).toBe('List&lt;String> & Map&lt;K, V>, written &amp;lt;b&amp;gt;\n\nR&D at AT&amp;T;\n')
  })

  it('refuses a file that is not a Word document', () => {
    expect(() => docxToMarkdown(strToU8('nope'))).toThrow(OfficeImportError)
    expect(() => docxToMarkdown(zipSync({ 'xl/workbook.xml': strToU8('<x/>') }))).toThrow('not a Word file')
  })
})

const sp = (type: string | null, paragraphs: Array<[string, number?]>) =>
  `<p:sp><p:nvSpPr><p:nvPr>${type ? `<p:ph type="${type}"/>` : '<p:ph idx="1"/>'}</p:nvPr></p:nvSpPr><p:txBody>${paragraphs
    .map(([t, lvl]) => `<a:p>${lvl ? `<a:pPr lvl="${lvl}"/>` : ''}<a:r><a:t>${t}</a:t></a:r></a:p>`)
    .join('')}</p:txBody></p:sp>`

function pptx(slides: string[], notes: Record<number, string> = {}): Uint8Array {
  const files: Record<string, Uint8Array> = {
    'ppt/presentation.xml': strToU8(`<p:presentation><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst></p:presentation>`),
    'ppt/_rels/presentation.xml.rels': strToU8(`<Relationships>${slides.map((_, i) => `<Relationship Id="rId${i + 1}" Target="slides/slide${i + 1}.xml"/>`).join('')}</Relationships>`),
  }
  slides.forEach((s, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] = strToU8(`<p:sld><p:cSld><p:spTree>${s}</p:spTree></p:cSld></p:sld>`)
    if (notes[i]) {
      files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = strToU8(`<Relationships><Relationship Id="rId2" Target="../notesSlides/notesSlide${i + 1}.xml"/></Relationships>`)
      files[`ppt/notesSlides/notesSlide${i + 1}.xml`] = strToU8(`<p:notes><p:cSld><p:spTree>${sp('sldImg', [])}${sp('body', [[notes[i]!]])}</p:spTree></p:cSld></p:notes>`)
    }
  })
  return zipSync(files)
}

describe('pptxToSlides (ART-44)', () => {
  it('reads each slide in order: title, bullets with levels, notes', () => {
    const deck = pptx(
      [
        sp('ctrTitle', [['Launch']]) + sp('subTitle', [['Q4 plan']]),
        sp('title', [['Goals']]) + sp(null, [['Grow &amp; keep'], ['Retention', 1]]) + sp('sldNum', [['2']]) + '<p:pic/>',
        sp('title', [['Thanks']]),
      ],
      { 1: 'Say the numbers.' },
    )
    const { content, dropped } = pptxToSlides(deck)
    expect(content).toEqual({
      title: 'Launch',
      slides: [
        { title: 'Launch', bullets: [{ text: 'Q4 plan', level: 1 }] },
        { title: 'Goals', bullets: [{ text: 'Grow & keep', level: 1 }, { text: 'Retention', level: 2 }], notes: 'Say the numbers.' },
        { title: 'Thanks' },
      ],
    })
    expect(dropped).toEqual(['images'])
  })

  it('refuses a file that is not a presentation', () => {
    expect(() => pptxToSlides(zipSync({ 'word/document.xml': strToU8('<w/>') }))).toThrow('not a PowerPoint file')
  })
})
