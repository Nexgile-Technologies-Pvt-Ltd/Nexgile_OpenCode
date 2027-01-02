/** Files of LibreOffice and its relatives, as it writes them: what a person sees is in the text, and what somebody deleted is not (#2305). */
import { describe, expect, it } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { convertHtml } from '../html.ts'
import { FileLocked } from '../locked.ts'
import { pageOfOpenDocument } from '../open-document.ts'

const NAMES = ['office', 'text', 'table', 'draw', 'style', 'presentation'].map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`).join(' ') + ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/"'
const STYLES = `<office:automatic-styles>
  <style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
  <style:style style:name="T2" style:family="text"><style:text-properties style:text-line-through-style="solid"/></style:style>
  <style:style style:name="T3" style:family="text" style:parent-style-name="T2"/>
  <style:style style:name="T4" style:family="text"><style:text-properties text:display="none"/></style:style>
</office:automatic-styles>`
const file = (body: string, more: Record<string, string> = {}) =>
  zipSync(Object.fromEntries(Object.entries({ 'content.xml': `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${NAMES}>${STYLES}<office:body>${body}</office:body></office:document-content>`, ...more }).map(([name, text]) => [name, strToU8(text)])))
const read = (body: string) => convertHtml(pageOfOpenDocument(file(body))!).markdown.trim()
const text = (inside: string) => read(`<office:text>${inside}</office:text>`)

describe('a text', () => {
  it('has its headings, lists, links and spaces', () => {
    expect(text(`<text:h text:outline-level="2">Offer<text:s/>4711</text:h><text:p>We deliver <text:span text:style-name="T1">on Monday</text:span>,<text:line-break/>see <text:a xlink:href="https://example.test/a?b=1&amp;c=2">the terms</text:a>.</text:p>
      <text:list><text:list-item><text:p>Screws</text:p><text:list><text:list-item><text:p>M6</text:p></text:list-item></text:list></text:list-item><text:list-item><text:p>Nuts</text:p></text:list-item></text:list>`)).toMatchInlineSnapshot(`
        "## Offer 4711

        We deliver **on Monday**,  
        see [the terms](https://example.test/a?b=1&c=2).

        *   Screws
            
            *   M6
                
        *   Nuts"
      `)
  })

  it('has its tables, with merged cells, and a table in a cell stays there', () => {
    expect(text(`<table:table><table:table-header-rows><table:table-row><table:table-cell table:number-columns-spanned="2"><text:p>Price</text:p></table:table-cell><table:covered-table-cell/></table:table-row></table:table-header-rows>
      <table:table-row><table:table-cell><text:p>Screws</text:p></table:table-cell><table:table-cell><text:p>12</text:p><text:p>each</text:p></table:table-cell></table:table-row></table:table>`)).toMatchInlineSnapshot(`
        "| Price | Price |
        | --- | --- |
        | Screws | 12 / each |"
      `)
  })

  it('says what was struck out, and leaves out what was deleted, hidden, or is only a field of the program', () => {
    const said = text(`<text:tracked-changes><text:changed-region><text:deletion><text:p>within 2 days</text:p></text:deletion></text:changed-region></text:tracked-changes>
      <text:sequence-decls><text:sequence-decl text:name="Table"/></text:sequence-decls>
      <text:p>Refunds <text:span text:style-name="T3">14 days</text:span> 30 days.<text:span text:style-name="T4">nobody sees this</text:span></text:p>`)
    expect(said).toContain('~~14 days~~')
    expect(said).toContain('30 days.')
    expect(said).not.toMatch(/2 days|nobody sees/)
  })

  it('has its notes and comments where they stand, and what a picture shows in its own words', () => {
    expect(text(`<text:p>Paid by card<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>Not in shops</text:p></text:note-body></text:note>.<office:annotation><dc:creator>Ada</dc:creator><dc:date>2027-01-02</dc:date><text:p>Also by phone?</text:p></office:annotation></text:p>
      <text:p><draw:frame><draw:image xlink:href="Pictures/1.png"/><svg:desc>The way of a parcel</svg:desc></draw:frame></text:p>
      <text:p>In a box:<draw:frame><draw:text-box><text:p>Closed on Sundays</text:p></draw:text-box></draw:frame></text:p>`)).toMatchInlineSnapshot(`
        "Paid by card (Note: Not in shops). (Comment by Ada: Also by phone?)

        (Picture: The way of a parcel)

        In a box:

        Closed on Sundays"
      `)
  })
})

it('a presentation has its slides in their order, and below each what the speaker wrote, without numbers and footers', () => {
  const slide = (words: string, notes: string) => `<draw:page><draw:frame presentation:class="title"><draw:text-box><text:p>${words}</text:p></draw:text-box></draw:frame><draw:frame presentation:class="footer"><draw:text-box><text:p>Internal</text:p></draw:text-box></draw:frame>
    <presentation:notes><draw:page-thumbnail/><draw:frame presentation:class="notes"><draw:text-box>${notes}</draw:text-box></draw:frame><draw:frame presentation:class="page-number"><draw:text-box><text:p>7</text:p></draw:text-box></draw:frame></presentation:notes></draw:page>`
  expect(read(`<office:presentation>${slide('Plan', '<text:p>Speak slowly</text:p>')}${slide('Costs', '')}</office:presentation>`)).toBe('## Slide 1\n\nPlan\n\nSpeaker notes:\n\nSpeak slowly\n\n## Slide 2\n\nCosts')
})

it('a drawing has its pages, and words in groups and shapes', () => {
  expect(read('<office:drawing><draw:page><draw:g><draw:custom-shape><text:p>Order arrives</text:p></draw:custom-shape></draw:g></draw:page></office:drawing>')).toBe('## Page 1\n\nOrder arrives')
})

describe('what is no such text', () => {
  it('a spreadsheet and another zip have none', () => {
    expect(pageOfOpenDocument(file('<office:spreadsheet/>'))).toBeNull()
    expect(pageOfOpenDocument(zipSync({ 'notes.txt': strToU8('a') }))).toBeNull()
  })

  it('one with a password says so', () => {
    expect(() => pageOfOpenDocument(file('<office:text/>', { 'META-INF/manifest.xml': '<manifest:manifest><manifest:file-entry><manifest:encryption-data/></manifest:file-entry></manifest:manifest>' }))).toThrow(FileLocked)
  })

  it('one that is nested without end is refused, and does not end the program', () => {
    expect(() => text('<text:section>'.repeat(5_000) + '<text:p>a</text:p>' + '</text:section>'.repeat(5_000))).toThrow()
  })
})
