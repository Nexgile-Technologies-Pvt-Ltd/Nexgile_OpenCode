/** Templates of PowerPoint, which write their texts as Word does and their new lines in another way. */
import { describe, expect, test } from 'bun:test'
import { readTemplate, writeText } from '../index.ts'
import type { OfficeFile } from '../office-file.ts'
import { blankPowerPoint } from '../slides.ts'
import { elementsNamed, mapXml, readText } from '../xml-map.ts'
import type { Json } from '../../schema/values.ts'
import { expectWhole, fields, fill, list, partsOf, problemsOf, text, whole, WRITING } from './office.ts'

const P = 'xmlns:a="a" xmlns:p="p"'
const p = (words: string, head = '') => `<a:p>${head}<a:r><a:rPr lang="en-US" sz="1800"/><a:t>${words}</a:t></a:r></a:p>`
const box = (inside: string) => `<p:sp><p:nvSpPr><p:cNvPr id="4" name="Box"/></p:nvSpPr><p:txBody><a:bodyPr/>${inside}</p:txBody></p:sp>`
const row = (...cells: string[]) => `<a:tr h="1">${cells.map((words) => `<a:tc><a:txBody><a:bodyPr/>${p(words)}</a:txBody></a:tc>`).join('')}<a:extLst><a:ext uri="x"><a16:rowId val="77"/></a:ext></a:extLst></a:tr>`
const table = (...rows: string[]) => `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="9" name="Table"/></p:nvGraphicFramePr><a:tbl><a:tblPr/><a:tblGrid/>${rows.join('')}</a:tbl></p:graphicFrame>`
function deck(...slides: string[]): OfficeFile {
  const file = blankPowerPoint()
  for (const [index, shapes] of slides.entries()) {
    file.add(`ppt/slides/slide${index + 1}.xml`, `<p:sld ${P}><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`, { type: 'presentationml.slide+xml', kind: 'slide', of: 'ppt/presentation.xml' })
    file.relate(`ppt/slides/slide${index + 1}.xml`, 'slideLayout', 'ppt/slideLayouts/slideLayout2.xml')
  }
  return file
}
/** The paragraphs of a slide; `⏎` is a new line in one. */
const linesOf = (bytes: Uint8Array, slide = 1): string[] => {
  const xml = partsOf(bytes)[`ppt/slides/slide${slide}.xml`]!.replace(/<a:br>.*?<\/a:br>/g, '<a:t>⏎</a:t>')
  return elementsNamed(mapXml(xml)!, 'a:p').map((one) => elementsNamed(one, 'a:t').map(({ inside, outside }) => readText(xml, inside, outside).text).join(''))
}
const TYPE = fields({ name: text, lines: list(fields({ part: text, pieces: whole })), none: list(text), letter: text })
const DATA: Json = { name: 'Ada', lines: [{ part: 'P-1', pieces: 3 }, { part: 'P-2', pieces: 5 }], none: [], letter: '## Why\n\nWe **checked**\n\n3. three\n   - below\n4. four\n\n| Part | Pieces |\n|-|-|\n| P-1 | 3 |\n\n`x`\n\n---' }

describe('a slide', () => {
  test('has its values, its lists and the rows of its tables', () => {
    const written = fill('pptx', deck(box(p('Dear {{name}}') + p('{{#lines}}') + p('{{part}}') + p('{{/lines}}')), table(row('Part', 'Pieces'), row('{{#lines}}{{part}}', '{{pieces}}{{/lines}}'))), DATA, TYPE)
    expect([linesOf(written), linesOf(written, 2)]).toEqual([['Dear Ada', 'P-1', 'P-2'], ['Part', 'Pieces', 'P-1', '3', 'P-2', '5']])
    // each row has a number of its own
    expect([...partsOf(written)['ppt/slides/slide2.xml']!.matchAll(/rowId val="(\d+)"/g)].map(([, id]) => id)).toEqual(['77', '1001', '1002'])
  })

  test('has a new line of a value between two runs, and what looks like an element is a text', () => {
    const written = fill('pptx', deck(box(p('{{name}}!'))), { ...(DATA as object), name: 'one\ntwo </a:t></a:r> {{lines}}' }, TYPE)
    expect(linesOf(written)).toEqual(['one⏎two </a:t></a:r> {{lines}}!'])
    expect(partsOf(written)['ppt/slides/slide1.xml']).toContain('<a:t>one</a:t></a:r><a:br><a:rPr lang="en-US" sz="1800"/></a:br><a:r><a:rPr lang="en-US" sz="1800"/><a:t>two')
  })

  test('without an entry has no table without rows and no box without a line', () => {
    const written = fill('pptx', deck(box(p('{{#none}}') + p('{{.}}') + p('{{/none}}')) + table(row('{{#none}}{{.}}', '{{/none}}'))), DATA, TYPE)
    expect(linesOf(written)).toEqual([''])
    expect(partsOf(written)['ppt/slides/slide1.xml']).not.toContain('graphicFrame')
  })

  test('has what somebody wrote freely in the letters of its box', () => {
    const written = fill('pptx', deck(box(p('{{free letter}}', '<a:pPr algn="ctr"><a:buNone/></a:pPr>'))), DATA, TYPE)
    expect(linesOf(written)).toEqual(['Why', 'We checked', 'three', 'below', 'four', 'Part: P-1; Pieces: 3', 'x'])
    const xml = partsOf(written)['ppt/slides/slide1.xml']!
    expect(xml).toContain('<a:rPr b="1" lang="en-US" sz="1800"/><a:t>Why')
    expect(xml).toContain('<a:pPr indent="-285750" marL="285750" algn="ctr"><a:buFont typeface="Arial"/><a:buAutoNum type="arabicPeriod" startAt="3"/></a:pPr>')
    expect(xml).toContain('<a:pPr lvl="1" indent="-285750" marL="571500" algn="ctr"><a:buFont typeface="Arial"/><a:buChar char="–"/></a:pPr>')
    expect(xml).toContain('<a:latin typeface="Courier New"/><a:cs typeface="Courier New"/>')
  })

  test('says what is wrong with it, also in a field and in the master', () => {
    const file = deck(box('<a:p><a:fld type="slidenum"><a:t>{{name}}</a:t></a:fld></a:p>' + p('{{#lines}}')))
    file.write('ppt/slideMasters/slideMaster1.xml', file.text('ppt/slideMasters/slideMaster1.xml').replace('<a:t>Title', '<a:t>{{name}}'))
    expect(problemsOf('pptx', file)).toEqual([
      '{{#lines}} | {{#lines}} has no end. Write {{/lines}} behind the part.', '{{name}} | {{name}} stands in a field that the program fills itself, such as the number of the page. Write it beside the field.',
      ' | {{name}} stands in a part of the file in which no place is filled: the slide master. Write it into the text.',
    ])
  })
})

describe('slides from a text', () => {
  const slidesOf = (markdown: string, look?: Uint8Array): { lines: string[][]; layouts: string[]; parts: Record<string, string> } => {
    const written = writeText('pptx', markdown, WRITING, look && { look })
    if (!written.ok) throw new Error(written.message)
    expectWhole(written.bytes)
    const parts = partsOf(written.bytes)
    const names = Object.keys(parts).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    return { lines: names.map((_, index) => linesOf(written.bytes, index + 1)), layouts: names.map((name) => /slideLayout\d+/.exec(parts[name.replace('slides/', 'slides/_rels/') + '.rels']!)![0]), parts }
  }

  test('begin at each heading, and a title with a sentence under it has a slide for itself', () => {
    const { lines, layouts, parts } = slidesOf('# Claim 4711\n\nMade for Acme\n\n## Why\n\n- one\n- two\n\n### Below\n\ntext\n\n## Parts\n\n| Part | Pieces |\n|-|-:|\n| P-1 | 3 |')
    expect(lines).toEqual([['Claim 4711', 'Made for Acme'], ['Why', 'one', 'two', 'Below', 'text'], ['Parts', 'Part', 'Pieces', 'P-1', '3']])
    expect(layouts).toEqual(['slideLayout1', 'slideLayout2', 'slideLayout3'])
    expect(parts['ppt/presentation.xml']).toContain('</p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId4"/><p:sldId id="258" r:id="rId5"/></p:sldIdLst><p:sldSz')
  })

  test('go on on the next one when there is no room, with the same title', () => {
    const { lines } = slidesOf(`## Many\n\n${Array.from({ length: 30 }, (_, index) => `- entry ${index + 1}`).join('\n')}\n\n| a |\n|-|\n${'| x |\n'.repeat(25)}`)
    expect(lines.map((all) => [all[0], all.length - 1])).toEqual([['Many', 12], ['Many', 12], ['Many', 6], ['Many', 13], ['Many', 13], ['Many', 2]])
  })

  test('of an empty text, a heading alone and a text without one are slides too', () => {
    expect([slidesOf('').lines, slidesOf('# Only').lines, slidesOf('text').lines]).toEqual([[['', '']], [['Only', '']], [['', 'text']]])
  })

  test('look as the presentation of the company does, without the slides that show it', () => {
    const look = deck(box(p('An example')), box(p('Another one')))
    look.write('ppt/slideLayouts/slideLayout3.xml', look.text('ppt/slideLayouts/slideLayout3.xml').replace('type="titleOnly"', 'type="cust"'))
    const { lines, layouts, parts } = slidesOf('## Ours\n\n| a |\n|-|\n| b |', look.bytes())
    expect([lines, layouts]).toEqual([[['Ours', 'a', 'b']], ['slideLayout2']])
    expect(Object.values(parts).join('')).not.toContain('An example')
    expect(writeText('pptx', 'x', WRITING, { look: new Uint8Array(3) })).toEqual({ ok: false, message: 'The presentation that says what the slides look like cannot be read.' })
  })
})

test('a file of another program is none of PowerPoint', () => {
  expect(readTemplate('docx', blankPowerPoint().bytes()).problems.map(({ message }) => message)).toEqual(['This is no file of Word (.docx), as its name says.'])
})
