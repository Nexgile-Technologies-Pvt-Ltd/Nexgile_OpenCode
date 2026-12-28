/** PowerPoint files as Markdown (DRD-7). The files are made up by `powerpoint-file.ts`. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { convertPptx } from '../pptx.ts'
import { inReadingOrder } from '../pptx-order.ts'
import { box, group, paragraph, picture, placeholder, points, POWERPOINT_FIXTURES, powerPointFile, run, smartArt, smartArtData, table, title, type MadeDeck, type MadeSlide, type Place } from '../testing/powerpoint-file.ts'

const read = (deck: MadeDeck) => convertPptx(powerPointFile(deck))
const slide = (...shapes: string[]) => read({ slides: [{ shapes }] })
/** The text of a deck of one slide, without its heading. */
const text = (...shapes: string[]) => slide(...shapes).markdown.replace(/^## Slide 1\n*/, '')

describe('the slides of a presentation', () => {
  test('the fixtures are what powerpoint-file.ts writes', () => {
    for (const [name, make] of Object.entries(POWERPOINT_FIXTURES)) expect(convertPptx(new Uint8Array(readFileSync(join(import.meta.dir, 'fixtures', name))))).toEqual(convertPptx(make()))
  })

  test('slides stand in the order PowerPoint shows them, not in that of their files', () => {
    const { markdown } = read({ order: [1, 2, 0], slides: ['Third', 'First', 'Second'].map((name) => ({ shapes: [title(name)] })) })
    expect(markdown).toBe('## Slide 1: First\n\n## Slide 2: Second\n\n## Slide 3: Third')
  })

  test('slides have the numbers PowerPoint gives them', () => {
    expect(read({ attributes: 'firstSlideNum="0"', slides: [{ shapes: [title('Cover')] }, { shapes: [title('Agenda')] }] }).markdown).toBe('## Slide 0: Cover\n\n## Slide 1: Agenda')
  })

  test('a slide without a title, with an empty one, and with a title of two lines', () => {
    const slides: MadeSlide[] = [{ shapes: [box([1, 1, 4, 1], 'Only a box')] }, { shapes: [title(''), points('A point')] }, { shapes: [points('A point'), title(['Refunds and', '<a:p><a:r><a:t>exchange</a:t></a:r><a:br/><a:r><a:t>in 2026</a:t></a:r></a:p>'])] }]
    expect(read({ slides }).markdown).toBe('## Slide 1\n\nOnly a box\n\n## Slide 2\n\n*   A point\n\n## Slide 3: Refunds and exchange in 2026\n\n*   A point')
  })

  test('a hidden slide is marked in the text and named in the report', () => {
    const { markdown, notes } = read({ slides: [{ shapes: [title('A')] }, { shapes: [title('B')], attributes: 'show="0"' }, { shapes: [points('C')], attributes: 'show="false"' }] })
    expect(markdown).toBe('## Slide 1: A\n\n## Slide 2: B (hidden slide)\n\n## Slide 3 (hidden slide)\n\n*   C')
    expect(notes).toEqual([{ code: 'hidden_slides', count: 2, places: ['slide 2', 'slide 3'] }])
  })

  test('a deck without slides, or without words on them, has no text of its own', () => {
    expect(read({ slides: [] })).toEqual({ markdown: '', notes: [], pictures: [], holds: { slides: 0, notes: 0 } })
    expect(slide(picture([1, 1, 4, 4], '')).markdown).toBe('## Slide 1')
  })

  test('a damaged file is refused', () => {
    const good = powerPointFile({ slides: [{ shapes: [title('A')] }] })
    expect(() => convertPptx(good.subarray(0, good.length / 2))).toThrow()
    expect(() => convertPptx(new Uint8Array([1, 2, 3]))).toThrow()
    // the presentation names a slide that the file does not hold
    expect(() => read({ order: [0, 1], slides: [{ shapes: [title('A')] }] })).toThrow('a slide is missing')
    // a Word file with the name of a presentation
    expect(() => convertPptx(new Uint8Array(readFileSync(join(import.meta.dir, 'fixtures', 'word-table.docx'))))).not.toThrow('undefined')
  })
})

describe('the text of a slide', () => {
  test('lists keep their levels and numbers; a text box has no bullets', () => {
    expect(text(points('Before', paragraph('the order', 'lvl="1"'), paragraph('the parcel', 'lvl="1"'), 'After'), box([1, 6, 4, 1], ['A plain line', 'Another one']))).toBe('*   Before\n    *   the order\n    *   the parcel\n*   After\n\nA plain line\n\nAnother one')
    const numbered = (content: string, startAt = '') => paragraph(content, '', `<a:buAutoNum type="arabicPeriod" ${startAt}/>`)
    expect(text(box([1, 1, 4, 1], [numbered('Ask'), numbered('Send'), paragraph('Then wait'), numbered('Pay', 'startAt="3"')]))).toBe('1.  Ask\n2.  Send\n\nThen wait\n\n3.  Pay')
  })

  test('bullets come from the layout and the master, and a paragraph can switch its own off', () => {
    expect(text(points('A point', paragraph('No point', '', '<a:buNone/>')))).toBe('*   A point\n\nNo point')
    // the layout says that this box has none
    expect(text(placeholder('type="body" idx="13"', 'A line under the title'))).toBe('A line under the title')
  })

  test('a link keeps its address, a raised number is marked, and what looks like Markdown stays text', () => {
    const link = (id: string) => box([1, 1, 4, 1], `<a:p>${run('the form', '', `<a:hlinkClick r:id="${id}"/>`)}${run(' for 500')}${run('1', 'baseline="30000"')}</a:p>`)
    const deck = (id: string, target: string) => read({ slides: [{ shapes: [link(id)], related: [{ id: 'rId9', kind: 'hyperlink', target }] }] }).markdown
    expect(deck('rId9', 'https://returns.example/form')).toBe('## Slide 1\n\n[the form](https://returns.example/form) for 500^1')
    expect(deck('rId9', 'javascript:alert(1)')).toBe('## Slide 1\n\nthe form for 500^1')
    expect(deck('rId8', 'https://returns.example/form')).toBe('## Slide 1\n\nthe form for 500^1')
    expect(text(box([1, 1, 4, 1], ['# no heading <b>', '1. no list']))).toBe('\\# no heading <b>\n\n1\\. no list')
  })

  test('struck-through text is marked and counted', () => {
    const { markdown, notes } = slide(title([`<a:p>${run('Refunds')}</a:p>`]), points(`<a:p><a:pPr/>${run('Within ')}${run('14 ', 'strike="sngStrike"')}${run('days', 'strike="sngStrike" b="1"')}${run(' 5 days')}</a:p>`))
    expect(markdown).toBe('## Slide 1: Refunds\n\n*   Within ~~14 days~~ (removed) 5 days')
    expect(notes).toEqual([{ code: 'struck_text', count: 1, places: [] }])
  })

  test('a table keeps its rows and columns, and a merged cell counts for each cell it covers', () => {
    const rows = [
      ['Region', 'Country', ['gridSpan="2"', 'Terms'], ['hMerge="1"', '']],
      [['rowSpan="2"', 'North'], 'Norway', '100', ['', ['14 days', 'by post']]],
      [['vMerge="1"', ''], 'Iceland', '', 'a|b'],
    ] as Parameters<typeof table>[1]
    expect(text(table([1, 1, 8, 3], rows))).toBe('| Region | Country | Terms | Terms |\n| --- | --- | --- | --- |\n| North | Norway | 100 | 14 days / by post |\n| North | Iceland |  | a\\|b |')
  })

  test('a row whose cells all belong to the row above is no row', () => {
    const rows = [['A', 'B'], [['rowSpan="2"', '1'], ['rowSpan="2"', '2']], [['vMerge="1"', ''], ['vMerge="1"', '']], ['3', '4']] as Parameters<typeof table>[1]
    expect(text(table([1, 1, 8, 3], rows))).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |')
  })

  test('a SmartArt graphic is a list, in the order of its boxes', () => {
    const { markdown } = read({ slides: [{ shapes: [smartArt([1, 1, 8, 4], 'rId7')], related: [{ id: 'rId7', kind: 'diagramData', target: '../diagrams/data1.xml', content: smartArtData([['Ask', ['by phone'], ['in the app']], ['Send'], ['Pay']]) }] }] })
    expect(markdown).toBe('## Slide 1\n\n*   Ask\n    *   by phone\n    *   in the app\n*   Send\n*   Pay')
  })

  test('a picture is its description, but not the name of its file', () => {
    expect(text(picture([1, 1, 4, 4], 'The return form, with the field "Reason" marked'), picture([1, 6, 4, 1], 'IMG_0042.JPG'))).toBe('The return form, with the field "Reason" marked')
  })

  test('a formula keeps its letters, and what newer versions write is read once', () => {
    const math = '<a:p><a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main"><m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>x=</m:t></m:r><m:r><m:t>2y</m:t></m:r></m:oMath></a14:m></a:p>'
    const both = `<mc:AlternateContent><mc:Choice Requires="a14">${box([1, 1, 4, 1], math)}</mc:Choice><mc:Fallback>${box([1, 1, 4, 1], 'Cannot be shown')}</mc:Fallback></mc:AlternateContent>`
    expect(text(both)).toBe('x=2y')
  })

  test('a box that is hidden on its slide is left out and counted', () => {
    const { markdown, notes } = slide(box([1, 1, 4, 1], 'Shown'), box([1, 2, 4, 1], 'The old price is 40', 'hidden="1"'), box([1, 3, 4, 1], '', 'hidden="1"'))
    expect(markdown).toBe('## Slide 1\n\nShown')
    expect(notes).toEqual([{ code: 'hidden_text', count: 1, places: [] }])
  })

  test('footers and words behind the slides stand once at the top; numbers and dates of today are left out', () => {
    const footer = placeholder('type="ftr" idx="11"', 'Internal')
    const number = placeholder('type="sldNum" idx="12"', '<a:p><a:fld id="{1}" type="slidenum"><a:t>7</a:t></a:fld></a:p>')
    const today = placeholder('type="dt" idx="10"', '<a:p><a:fld id="{2}" type="datetime1"><a:t>22/12/2026</a:t></a:fld></a:p>')
    const deck: MadeDeck = { layout: [box([1, 1, 1, 1], 'Superseded by policy 12')], master: [group([0, 0, 100, 100], box([4, 3, 5, 1], 'DRAFT'))], slides: [{ shapes: [title('A'), footer, number, today] }, { shapes: [title('B'), footer, number] }] }
    expect(read(deck).markdown).toBe('Slide footer: Internal\n\nBehind the slides: Superseded by policy 12\n\nBehind the slides: DRAFT\n\n## Slide 1: A\n\n## Slide 2: B')
    // a slide can leave out what stands behind the others
    expect(read({ ...deck, slides: [{ shapes: [title('A')], attributes: 'showMasterSp="0"' }] }).markdown).toBe('## Slide 1: A')
  })
})

describe('speaker notes and comments', () => {
  test('notes of several paragraphs follow their slide; a list in them stays one', () => {
    const { markdown } = read({ slides: [{ shapes: [title('A')], notes: ['First.', '', 'Second.'] }, { shapes: [title('B')], notes: [paragraph('One', '', '<a:buChar char="•"/>'), paragraph('Two', '', '<a:buChar char="•"/>')] }, { shapes: [title('C')], notes: [''] }] })
    expect(markdown).toBe('## Slide 1: A\n\nSpeaker notes: First.\n\nSecond.\n\n## Slide 2: B\n\nSpeaker notes:\n\n*   One\n*   Two\n\n## Slide 3: C')
  })

  test('comments of the newer kind have their replies and say when they are resolved, without names', () => {
    const body = (words: string) => `<p188:txBody><a:bodyPr/><a:lstStyle/>${paragraph(words)}</p188:txBody>`
    const comments = `<p188:cm id="{1}" authorId="{A}" status="resolved" created="2026-03-03T09:00:00"><p188:replyLst><p188:reply id="{2}" authorId="{B}">${body('Yes, 5')}</p188:reply></p188:replyLst>${body('Is it 5 days?')}</p188:cm><p188:cm id="{3}" authorId="{A}">${body('Ask Legal')}</p188:cm>`
    const { markdown, notes } = read({ slides: [{ shapes: [title('A')], comments }, { shapes: [title('B')], comments: '<p:cm authorId="1" idx="1"><p:text>Last one</p:text></p:cm>' }] })
    expect(markdown).toBe('## Slide 1: A\n\n[Comment 1: Is it 5 days?] [Reply to comment 1: Yes, 5] (resolved)\n\n[Comment 2: Ask Legal]\n\n## Slide 2: B\n\n[Comment 3: Last one]')
    expect(notes).toEqual([{ code: 'comments', count: 3, places: [] }])
  })
})

describe('the order in which boxes are read', () => {
  const order = (places: Record<string, Place>) => inReadingOrder(Object.entries(places).map(([name, [x, y, width, height]]) => ({ name, box: { x: x * 914_400, y: y * 914_400, width: width * 914_400, height: height * 914_400 } }))).map(({ name }) => name).join(' ')

  test('from top to bottom, and from left to right', () => {
    expect(order({ d: [5, 3, 4, 1], b: [5, 1, 4, 1], c: [0, 3, 4, 1], a: [0, 1, 4, 1] })).toBe('a b c d')
    // a little higher or lower makes no other row
    expect(order({ b: [5, 0.95, 4, 1], a: [0, 1, 4, 1.1], c: [0, 3, 9, 1] })).toBe('a b c')
  })

  test('two columns are read one after the other', () => {
    expect(order({ 'left-head': [0, 1, 4, 0.5], 'right-head': [4.3, 1, 4, 0.5], left: [0, 1.5, 4, 4], right: [4.3, 1.5, 4, 4] })).toBe('left-head left right-head right')
    expect(order({ long: [0, 1, 4, 5], b: [5, 1, 4, 2], c: [5, 4, 4, 2] })).toBe('long b c')
    // the same on a slide
    expect(text(box([5, 2, 4, 3], 'After: 5 days'), box([5, 1, 4, 1], 'New'), box([0.5, 2, 4, 3], 'Before: 14 days'), box([0.5, 1, 4, 1], 'Old'))).toBe('Old\n\nBefore: 14 days\n\nNew\n\nAfter: 5 days')
  })

  test('numbers beside the points of an agenda stay with them', () => {
    expect(order({ 1: [0, 1, 0.5, 0.5], a: [1.2, 1, 6, 0.5], 2: [0, 1.7, 0.5, 0.5], b: [1.2, 1.7, 6, 0.5], 3: [0, 2.4, 0.5, 0.5], c: [1.2, 2.4, 6, 0.5] })).toBe('1 a 2 b 3 c')
    // two lists of cards are two columns
    expect(order({ 1: [0, 1, 4, 0.5], a: [5, 1, 4, 0.5], 2: [0, 1.7, 4, 0.5], b: [5, 1.7, 4, 0.5], 3: [0, 2.4, 4, 0.5], c: [5, 2.4, 4, 0.5] })).toBe('1 2 3 a b c')
  })

  test('boxes that lie over one another are read row by row', () => {
    expect(order({ b: [1.5, 3, 2, 1], c: [3, 3.05, 2, 1], a: [0, 3.02, 2, 1], top: [0, 0.5, 5, 2.7], d: [0, 3.9, 5, 1] })).toBe('top a b c d')
  })

  test('a group stays together, whatever its boxes stand beside', () => {
    expect(text(group([5, 1, 4, 4], box([50, 50, 10, 10], 'second in the group'), box([1, 1, 10, 10], 'first in the group')), box([0.5, 1, 4, 1], 'left'), box([0.5, 4, 4, 1], 'left below'))).toBe('left\n\nleft below\n\nfirst in the group\n\nsecond in the group')
  })

  test('a box whose place nobody knows comes last', () => {
    expect(text(box(null, 'nowhere'), box([1, 1, 4, 1], 'somewhere'))).toBe('somewhere\n\nnowhere')
  })
})
