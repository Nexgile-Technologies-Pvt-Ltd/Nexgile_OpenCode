/**
 * An agent changes a document of the made-up Google (ACT-9, #2143). Each change is looked at in the document itself: what was asked is there, every other
 * block is as it was, letter by letter and look by look, and "put-text-back" brings back exactly what stood there.
 */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { docsWorld, linesOf } from './google-docs-world.ts'

const w = docsWorld()
const CONTRACT = `# Contract 🎉

Price for 200 pieces: **9,400 EUR**, see [the terms](https://acme.test/terms) and *all* of it.

1. First point
2. Second point
   - Inner **bold** point
3. Third point

- [ ] Open box
- [ ] Other box

| Item | Price |
| --- | --- |
| Ink | 7 |
| Paper \`A4\` | 9,400 EUR |

## Annex

\`code\` and ~~old~~ 🎉 end.

Last line.`
type Step = [action: string, input: JsonObject | ((document: string) => Promise<JsonObject>), says: string | string[], blocks?: number]
const at = (words: string, more: JsonObject = {}) => async (document: string): Promise<JsonObject> => ({ block: await w.mark(document, words), ...more })
const rowOf = (words: string, more: JsonObject = {}) => async (document: string): Promise<JsonObject> => ({ row: await w.mark(document, words), ...more })
const ofTable = (more: JsonObject = {}, nth = 0) => async (document: string): Promise<JsonObject> => ({ block: await w.table(document, nth), ...more })
const TABLE = '| a | b |\n|---|---|\n| 1 | 2 |'
/** One step after the other. `says`: what stands in the document then. */
async function walk(document: string, steps: readonly Step[]): Promise<void> {
  for (const [action, input, says, blocks = 1] of steps) {
    const wants = typeof input === 'function' ? await input(document) : input
    await w.change(action, document, wants, { blocks })
    const text = await w.text(document)
    for (const one of [says].flat()) expect(`${action}: ${text}`).toContain(one)
  }
}
const change = (document: string, ...requests: JsonObject[]) => w.tell('change_document', { document, requests })
const put = (document: string, what: string, words: string, more: JsonObject = {}) => w.tell('put_in_document', { document, what, at: words, ...more })
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

describe('a contract with everything in it', () => {
  test.each<[string, ...Step]>([
    ['words at two places, one of them in a table', 'replace-text', { find: '9,400 EUR', text: '9,900 EUR' }, ['**9,900 EUR**, see', '| 9,900 EUR |'], 8],
    ['a whole block', 'replace-text', at('Price', { text: 'Another 🎉 sentence' }), 'Another 🎉 sentence\n\n1. First'],
    ['a whole block by nothing', 'replace-text', at('Last', { text: '' }), 'end.'],
    ['a sign by one of many parts', 'replace-text', { find: '🎉', text: '👩‍👩‍👧' }, ['# Contract 👩‍👩‍👧', '~~old~~ 👩‍👩‍👧 end.'], 18],
    ['words in an entry of a list', 'replace-text', { find: 'bold point', text: 'line' }, 'Inner **line**'],
    ['several at once', 'replace-text', { changes: [{ find: 'First', text: '1st' }, { find: 'second POINT', text: 'Next', anyCase: true }, { find: 'Ink', text: 'Pens' }] }, ['1. 1st point\n2. Next', '| Pens | 7 |'], 9],
  ])('%s', async (_, ...step) => walk(await w.document(CONTRACT), [step as unknown as Step]))
  test.each<[string, ...Step]>([
    ['below a heading', 'insert-text', at('Contract', { text: 'New **one**\n\n## Two\n\n- a\n  - b\n\n1. c' }), '# Contract 🎉\n\nNew **one**\n\n## Two\n\n- a\n  - b\n\n1. c\n\nPrice', 5],
    ['above the first block', 'insert-text', at('Contract', { where: 'before', text: 'New **one**' }), 'New **one**\n\n# Contract'],
    ['between the entries of a list', 'insert-text', at('First', { text: '2. Another' }), '1. First point\n2. Another\n3. Second point', 1],
    ['a table below a paragraph', 'insert-text', at('Annex', { text: TABLE }), '## Annex\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n`code`', 1],
    ['words below a table', 'insert-text', ofTable({ text: 'Below' }), '| Paper `A4` | 9,400 EUR |\n\nBelow\n\n## Annex', 1],
    ['a table below a table', 'insert-text', ofTable({ text: TABLE }), '| 1 | 2 |\n\n## Annex', 2],
    ['at the end', 'insert-text', { text: 'End\n\n- a\n- b' }, 'Last line.\n\nEnd\n\n- a\n- b', 3],
    ['a table at the start', 'insert-text', { where: 'start', text: TABLE }, '| 1 | 2 |\n\n# Contract', 2],
    ['a table at the end', 'insert-text', { text: TABLE }, 'Last line.\n\n| a | b |', 2],
    ['a page that ends between two lines', 'insert-text', at('Annex', { where: 'before', text: 'x\n\n[[page break]]\n\ny' }), /page break/.source, 3],
    ['the end of a page alone', 'add-page-break', at('Annex', { where: 'before' }), 'page break', 1],
    ['a table with heads', 'add-table', at('Annex', { head: ['A', 'B'], rows: [['1', '2 | 3'], ['4']] }), '## Annex\n\n| A | B |\n| --- | --- |\n| 1 | 2 \\| 3 |\n| 4 |  |\n\n`code`', 1],
  ])('gets something new: %s', async (_, ...step) => walk(await w.document(CONTRACT), [step as unknown as Step]))
  test.each<[string, ...Step]>([
    ['a paragraph', 'delete-block', at('Price'), '# Contract 🎉\n\n1. First'],
    ['the first one', 'delete-block', at('Contract'), 'Price for'],
    ['the last one', 'delete-block', at('Last'), '🎉 end.', 2],
    ['a table', 'delete-block', ofTable(), '- [ ] Other box\n\n## Annex'],
    ['a whole list', 'delete-block', async (document) => ({ blocks: await Promise.all(['First', 'Second', 'Inner', 'Third'].map((words) => w.mark(document, words))) }), 'of it.\n\n- [ ] Open', 4],
    ['everything', 'delete-block', async (document) => ({ blocks: [...String((await w.read(document)).text).matchAll(/^\[(b\d+-\w+)\]/gm)].map(([, mark]) => mark!) }), 'delete-block: ', 14],
    ['a row', 'delete-table-row', rowOf('Paper'), '| Ink | 7 |\n\n## Annex'],
    ['the head and another row', 'delete-table-row', async (document) => ({ rows: [await w.mark(document, 'Ink'), await w.mark(document, 'Item')] }), 'Other box\n\n| Paper `A4` | 9,400 EUR |'],
    ['a column', 'delete-table-column', at('Item', { column: 'Item' }), '| Price |\n| --- |\n| 7 |\n| 9,400 EUR |'],
  ])('loses something: %s', async (_, ...step) => walk(await w.document(CONTRACT), [step as unknown as Step]))
  test.each<[string, ...Step]>([
    ['a heading', 'change-look', at('Price', { style: 'heading-2' }), '## Price for 200 pieces: **9,400 EUR**'],
    ['some words, bold and with a link', 'change-look', at('Price', { words: '200 pieces', isBold: true, link: 'https://acme.test/x' }), '[**200 pieces**](https://acme.test/x)'],
    ['no link any more', 'change-look', at('Price', { words: 'the terms', link: '' }), 'see the terms and'],
    ['an entry of a list', 'change-look', at('Price', { list: 'bullets' }), '- Price for'],
    ['no entry any more', 'change-look', at('Second', { list: 'none' }), '1. First point\n\nSecond point'],
    ['deeper in a list', 'change-look', at('Third', { level: 2 }), 'point\n   2. Third point'],
    ['code, in the middle and with a line below', 'change-look', at('Last', { isCode: true, align: 'center', isUnderlined: true }), '`Last line.`'],
    ['a row', 'change-look', at('Ink', { isItalic: true }), '| *Ink* | *7* |'],
    ['a cell', 'change-table-cell', rowOf('Ink', { column: 'Price', text: '8 🎉' }), '| Ink | 8 🎉 |'],
    ['an empty cell and another one', 'change-table-cell', async (document) => ({ cells: [{ row: await w.mark(document, 'Ink'), column: '2', text: '' }, { row: await w.mark(document, 'Paper'), column: 'item', text: 'Card' }] }), '| Ink |  |\n| Card | 9,400 EUR |'],
    ['two rows below one', 'add-table-row', at('Ink', { rows: [{ cells: [{ column: 'Item', text: 'Pens' }, { column: 'Price', text: '3' }] }, { cells: [] }] }), '| Ink | 7 |\n| Pens | 3 |\n|  |  |\n| Paper'],
    ['a row at the end', 'add-table-row', ofTable({ rows: [{ cells: [{ column: 'Item', text: 'Pens' }] }] }), '9,400 EUR |\n| Pens |  |'],
    ['a row at the top', 'add-table-row', at('Item', { where: 'before', rows: [{ cells: [{ column: '1', text: 'Pens' }] }] }), '| Pens |  |\n| --- | --- |\n| Item'],
    ['a column in the middle', 'add-table-column', async (document) => ({ block: await w.table(document), column: 'Item', head: 'No', cells: [{ row: await w.mark(document, 'Ink'), text: '1' }] }), '| Item | No | Price |\n| --- | --- | --- |\n| Ink | 1 | 7 |'],
    ['a column at the end', 'add-table-column', ofTable({ head: 'No' }), '| Item | Price | No |'],
  ])('looks different: %s', async (_, ...step) => walk(await w.document(CONTRACT), [step as unknown as Step]))
  test('gets a header, a footer and notes at the foot, and loses them again', async () => {
    const document = await w.document(CONTRACT)
    await walk(document, [
      ['write-header', { text: 'Acme **Ltd**' }, '# Contract', 1], ['write-footer', { text: 'Page of the contract' }, '# Contract', 1], ['write-header', { text: 'Acme\n\nLondon' }, '# Contract', 2],
      ['add-footnote', at('Price', { behind: 'pieces', text: 'Of *both* kinds' }), ['200 pieces[^1]:', '[^1]: Of *both* kinds'], 99],
      ['add-footnote', at('Third', { text: 'A second one' }), ['Third point[^2]', '[^2]: A second one'], 99], ['write-footer', { text: '' }, '# Contract', 1],
    ])
    expect((await w.read(document)).text).toContain('[[header')
    expect(await w.read(document, { marks: false })).toMatchObject({ header: 'Acme\nLondon' })
  })
  test('gives a place a name, and fills it as often as somebody wants', async () => {
    const document = await w.document(CONTRACT)
    await walk(document, [['name-a-place', at('Price', { name: 'price', words: '9,400 EUR' }), '9,400'], ['fill-named-place', { name: 'price', text: '10 EUR' }, '**10 EUR**, see'], ['fill-named-place', { name: 'price', text: '11,111.00 EUR 🎉' }, '**11,111.00 EUR 🎉**, see'], ['replace-text', { find: 'Price for', text: 'It costs for' }, '**11,111.00 EUR 🎉**, see'], ['fill-named-place', { name: 'price', text: '12' }, '**12**, see']])
    expect((await w.read(document)).places).toEqual([{ name: 'price', block: await w.mark(document, 'It costs') }])
  })
})

describe('other documents', () => {
  test.each<[string, Step]>([['words', ['insert-text', { text: '# A\n\nb' }, '# A\n\nb', 2]], ['a table', ['add-table', { head: ['a'], rows: [['b']] }, '| a |\n| --- |\n| b |', 3]], ['the end of a page', ['add-page-break', {}, 'page break', 2]], ['a footer', ['write-footer', { text: 'x' }, '', 1]]])('an empty one gets %s', async (_, step) => walk(await w.document(''), [step]))
  test('the only paragraph, and the only table', async () => {
    await walk(await w.document('Only one'), [['delete-block', at('Only'), '']])
    await walk(await w.document(TABLE), [['delete-block', ofTable(), '', 3]])
  })
  const LIST = 'Above\n\n- one\n- two\n\n| a |\n| --- |\n| b |\n\nBelow'
  test.each([['before a table', LIST, 'two'], ['at the end', 'Above\n\n- one\n- two', 'two'], ['below a table', `${TABLE}\n\nLast`, 'Last'], ['between two tables', `${TABLE}\n\nMiddle\n\n${TABLE}`, 'Middle']])('what goes %s leaves an empty line, and that one goes when it comes back', async (_, text, words) => {
    const document = await w.document(text)
    const [before, block] = [linesOf(await w.raw(document)), await w.mark(document, words)]
    const { emptyLines, before: kept } = await w.out('delete-block', { document, block })
    expect([emptyLines, linesOf(await w.raw(document)).length]).toEqual([1, before.length])
    expect(await w.out('put-text-back', { document, before: kept })).not.toHaveProperty('emptyLines')
    expect(linesOf(await w.raw(document))).toEqual(before)
  })
  test.each([['words', { text: 'New\n\n- a' }], ['a table', { text: TABLE }], ['the end of a page', { text: 'x\n\n[[page break]]' }]])('%s take the place of the empty line at the end, and give it back with its look', async (_, input) => {
    const document = await w.document('First\n\nSecond')
    const { endIndex: end } = (await w.raw(document)).tabs[0].documentTab.body.content.at(-1)
    await change(document, { insertText: { location: { index: end - 1 }, text: '\n' } })
    const range = { startIndex: end, endIndex: end + 1 }
    await change(document, { updateParagraphStyle: { range, paragraphStyle: { namedStyleType: 'HEADING_2', alignment: 'CENTER' }, fields: 'namedStyleType,alignment' } }, { updateTextStyle: { range, textStyle: { italic: true }, fields: 'italic' } })
    expect((await w.raw(document)).tabs[0].documentTab.body.content.at(-1).paragraph).toMatchObject({ elements: [{ textRun: { content: '\n', textStyle: { italic: true } } }], paragraphStyle: { namedStyleType: 'HEADING_2', alignment: 'CENTER' } })
    await w.change('insert-text', document, input, { blocks: 3 })
  })
  test('what a person has written into the empty line stays, and the old words come beside it', async () => {
    const document = await w.document(LIST)
    const { before } = await w.out('delete-block', { document, block: await w.mark(document, 'two') })
    const empty = (await w.raw(document)).tabs[0].documentTab.body.content.find((one: any) => one.paragraph?.elements[0].textRun?.content === '\n')
    await change(document, { insertText: { location: { index: empty.startIndex }, text: 'By hand' } })
    await w.done('put-text-back', { document, before })
    expect(await w.text(document)).toMatch(/- one\n(\n?)(By hand\n\n- two|- two\n\nBy hand)\n\n\| a \|/)
  })
  test('words between a list and a table: Google keeps an empty line when they go again, and the answer says so', async () => {
    const document = await w.document(LIST)
    const was = linesOf(await w.raw(document))
    const { before } = await w.out('insert-text', { document, block: await w.mark(document, 'two'), text: 'New' })
    expect(await w.out('put-text-back', { document, before })).toMatchObject({ emptyLines: 1 })
    expect(linesOf(await w.raw(document)).filter((one) => !was.includes(one))).toHaveLength(1)
  })
  test('the sign that ends a paragraph keeps its look, which nobody sees and the next one who types there gets', async () => {
    const [text, endOf] = ['Above\n\n**All of it**\n\nPlain\n\nBelow', async (document: string, words: string) => (await w.raw(document)).tabs[0].documentTab.body.content.find((one: any) => one.paragraph?.elements[0].textRun?.content.startsWith(words)).paragraph.elements.at(-1).textRun]
    const document = await w.document(text)
    const at = (await w.raw(document)).tabs[0].documentTab.body.content.find((one: any) => one.paragraph?.elements[0].textRun?.content.startsWith('Plain'))
    // the end of "Plain" is bold, as when somebody has pressed Ctrl+B there
    await change(document, { updateTextStyle: { range: { startIndex: at.endIndex - 1, endIndex: at.endIndex }, textStyle: { bold: true }, fields: 'bold' } })
    expect(await endOf(document, 'Plain')).toMatchObject({ content: '\n', textStyle: { bold: true } })
    await w.change('insert-text', document, { block: await w.mark(document, 'Plain'), text: TABLE }, { blocks: 1 })
    expect(await endOf(document, 'Plain')).toMatchObject({ content: '\n', textStyle: { bold: true } })
  })
  test('a look that several marks name is given once, and only to what holds the words', async () => {
    const document = await w.document('| Item | Price |\n|---|---|\n| Ink | 7 |\n| Nut |  |\n\nEnd.')
    const row = await w.mark(document, 'Ink')
    // the table and one of its rows: the row is in it, and the empty cell has nothing that could be bold
    expect(await w.out('change-look', { document, blocks: [await w.table(document), row, row], isItalic: true })).toMatchObject({ count: 5 })
    expect(await w.text(document)).toContain('| *Ink* | *7* |')
    // a whole paragraph goes to the right where the words stand, and the other cell of the row does not
    await w.change('change-look', document, { block: await w.mark(document, 'Ink'), words: '7', isBold: true, align: 'right' })
    const { tableRows } = (await w.raw(document)).tabs[0].documentTab.body.content.find((block: any) => block.table).table
    expect(tableRows[1].tableCells.map(({ content }: any) => content[0].paragraph.paragraphStyle.alignment ?? 'START')).toEqual(['START', 'END'])
    // nothing to do is nothing done
    expect(await w.out('change-look', { document, block: await w.mark(document, 'End'), list: 'none' })).toMatchObject({ count: 0 })
  })
  test('other words in a cell: those that stay keep their look, and what somebody says of them', async () => {
    const document = await w.document('| Item | Price |\n|---|---|\n| Ink | **9,400** EUR net |')
    await w.out('write-comment', { document, block: await w.mark(document, 'Ink'), words: '9,400', text: 'Sure?' })
    await w.change('change-table-cell', document, { row: await w.mark(document, 'Ink'), column: 'Price', text: '9,400 EUR gross' })
    expect(await w.text(document)).toContain('| **9,400** EUR gross |')
    expect((await w.read(document)).comments).toMatchObject([{ about: '9,400', text: 'Sure?' }])
  })
  test('a filled place says in which block it stands, and in a table in which row', async () => {
    const document = await w.document('Price: 7 EUR\n\n| Item | Price |\n|---|---|\n| Ink | 9 EUR |')
    for (const [name, words, find] of [['sum', '7 EUR', 'Price: '], ['ink', '9 EUR', 'Ink']] as const) await w.out('name-a-place', { document, name, block: await w.mark(document, find), words })
    expect((await w.out('fill-named-place', { document, name: 'sum', text: '8 EUR' })).places).toEqual([{ block: await w.mark(document, 'Price: '), text: 'Price: 8 EUR' }])
    const { places, before } = await w.out('fill-named-place', { document, name: 'ink', text: '10 EUR' })
    expect(places).toEqual([{ block: await w.mark(document, 'Ink'), text: '10 EUR' }])
    await w.out('put-text-back', { document, before })
    expect(await w.text(document)).toContain('| Ink | 9 EUR |')
  })
  test('signs that Google takes out by itself move nothing, and somebody named by a mention becomes a link to their mail', async () => {
    const document = await w.document('Start')
    await w.out('insert-text', { document, text: 'a\u0007b \ue001c&#7;&#xE001; **bold** end\n\nAsk [@Mia](mention:mia@acme.test) or [@Kim](mention:kim), **now**' })
    expect(await w.text(document)).toBe('Start\n\nab c **bold** end\n\nAsk [Mia](mailto:mia@acme.test) or Kim, **now**')
  })
  test('the end of a page behind words goes away with them and comes back with them', async () => {
    const document = await w.document('One\n\n**Annex** B\n\nTwo')
    const annex = (await w.raw(document)).tabs[0].documentTab.body.content.find((block: any) => JSON.stringify(block).includes('Annex'))
    await change(document, { insertPageBreak: { location: { index: annex.endIndex - 1 } } })
    expect(await w.text(document)).toMatch(/^One\n\n\*\*Annex\*\* B\[\[page break #\w+\]\]\n\nTwo$/)
    const { before } = await w.out('delete-block', { document, block: await w.mark(document, 'Annex') })
    expect(await w.text(document)).toBe('One\n\nTwo')
    await w.out('put-text-back', { document, before })
    // the page ends in a line of its own then, right below them
    expect(await w.text(document)).toMatch(/^One\n\n\*\*Annex\*\* B\n\n\[\[page break #\w+\]\]\n\nTwo$/)
  })
  test('a table that went away comes back with the colours of its cells and the width of its columns', async () => {
    const document = await w.document('Start\n\n| a | b |\n|---|---|\n| c | d |\n\nEnd')
    const table = async () => (await w.raw(document)).tabs[0].documentTab.body.content.find((block: any) => block.table)
    const at = { tableStartLocation: { index: (await table()).startIndex } }
    const grey = { color: { rgbColor: { red: 0.5, green: 0.5, blue: 0.5 } } }
    await change(document,
      { updateTableCellStyle: { tableRange: { tableCellLocation: { ...at, rowIndex: 1, columnIndex: 1 }, rowSpan: 1, columnSpan: 1 }, tableCellStyle: { backgroundColor: grey }, fields: 'backgroundColor' } },
      { updateTableColumnProperties: { ...at, columnIndices: [0], tableColumnProperties: { widthType: 'FIXED_WIDTH', width: { magnitude: 90, unit: 'PT' } }, fields: 'widthType,width' } })
    const looks = async () => { const { table: one } = await table(); return { cells: one.tableRows.map((row: any) => row.tableCells.map((cell: any) => cell.tableCellStyle)), columns: one.tableStyle.tableColumnProperties } }
    const was = await looks()
    expect(was.cells[1][1]).toMatchObject({ backgroundColor: grey })
    const { before } = await w.out('delete-block', { document, block: await w.table(document) })
    expect(await w.text(document)).toBe('Start\n\nEnd')
    await w.out('put-text-back', { document, before })
    expect(await looks()).toEqual(was)
  })
  test('a change leaves names alone that it does not touch, and the signs of the changes before it', async () => {
    const document = await w.document('Price: 7 EUR\n\nOther words')
    await w.out('name-a-place', { document, name: 'sum', block: await w.mark(document, 'Price: '), words: '7 EUR' })
    const names = async (): Promise<string[]> => Object.values<any>((await w.raw(document)).tabs[0].documentTab.namedRanges).flatMap((one) => one.namedRanges.map(({ namedRangeId }: any) => namedRangeId))
    const was = await names()
    expect(was).toHaveLength(2)
    await w.out('replace-text', { document, find: 'Other', text: 'New' })
    expect(await names()).toEqual(expect.arrayContaining(was))
    expect(await names()).toHaveLength(3)
  })
  describe('one letter that is another one, and letters that only come in', () => {
    const lettersOf = async (document: string, read: (tab: any) => any[]): Promise<string[]> => {
      const tab = (await w.raw(document)).tabs[0].documentTab
      const all = tab.body.content.flatMap((block: any) => block.paragraph?.elements ?? []).map((piece: any) => piece.textRun?.content ?? '').join('')
      return read(tab).flatMap(({ ranges }) => ranges.map(({ startIndex, endIndex }: any) => all.slice(startIndex - 1, endIndex - 1)))
    }
    test.each([
      // the new letter is among the words that somebody has commented
      ['7 EUR', '7', '8', '8 EUR'], ['7 EUR', '7 EUR', '8 EUR', '8 EUR'], ['Price 7', 'Price 7', 'Price 8', 'Price 8'], ['EUR', '7 EUR', '7 EUD', 'EUD'], ['Price', 'Price', 'Prize', 'Prize'], ['Price', 'P', 'p', 'price'],
      // and what comes in beside them takes nothing away from them
      ['EUR', 'EUR', 'EURO', 'EUR'], ['7 EUR', 'EUR', 'EURO', '7 EUR'], ['7', 'Price 7', 'Price 78', '7'], ['Price', 'Price', 'Prices', 'Price'], ['7 EUR', '7 EUR', '17 EUR', '7 EUR'], ['Price', 'Price 7', 'Price: 7', 'Price'],
    ])('a comment on "%s" stays when "%s" becomes "%s"', async (words, find, text, now) => {
      const document = await w.document('Price 7 EUR')
      await w.out('write-comment', { document, block: await w.mark(document, 'Price'), words, text: 'Sure?' })
      await w.out('replace-text', { document, find, text })
      expect(await lettersOf(document, ({ commentAnchors = {} }) => Object.values(commentAnchors))).toEqual([now])
    })
    test.each([
      ['EUR', 'EUR', 'EURO', 'EURO'], ['7 EUR', '7 EUR', '17 EUR', '17 EUR'], ['7', '7', '8', '8'], ['EUR', 'EUR', 'EUD', 'EUD'], ['7', 'Price 7', 'Price 78', '78'], ['Price', '7', '17', 'Price'], ['7', 'Price ', 'Price: ', '7'], ['Price', '7 EUR', '8 EUR', 'Price'],
    ])('a place "%s" is all of the new words when "%s" becomes "%s"', async (words, find, text, now) => {
      const document = await w.document('Price 7 EUR')
      await w.out('name-a-place', { document, name: 'sum', block: await w.mark(document, 'Price'), words })
      const { before } = await w.out('replace-text', { document, find, text })
      const place = () => lettersOf(document, ({ namedRanges }) => namedRanges.sum.namedRanges)
      expect(await place()).toEqual([now])
      await w.out('put-text-back', { document, before })
      expect(await place()).toEqual([words])
    })
  })
  test('the number of a block alone is enough while nobody has changed anything', async () => {
    const document = await w.document('One\n\nTwo\n\nThree')
    const { state } = await w.read(document)
    await w.out('replace-text', { document, state, block: 'b2', text: 'Second' })
    expect(await w.text(document)).toBe('One\n\nSecond\n\nThree')
    await w.refused('replace-text', { document, state, block: 'b3', text: 'Third' }, /Give the whole mark, as it was read/)
    await w.refused('replace-text', { document, block: 'b3', text: 'Third' }, /Give the whole mark, as it was read/)
  })
  test('a block is found again when both of its neighbours are others, and one of several with the same words by its neighbours', async () => {
    const document = await w.document('A\n\nsame\n\nB\n\nA\n\nsame\n\nC\n\nOnly here\n\nD\n\nE')
    const [first, only] = [await w.mark(document, 'same'), await w.mark(document, 'Only here')]
    // a person writes the same words once more, and other ones beside the block that stands there once
    for (const [words, text] of [['C', 'C2'], ['D', 'same'], ['E', 'D2']] as const) await change(document, { replaceAllText: { containsText: { text: words, matchCase: true }, replaceText: text } })
    await w.out('replace-text', { document, block: only, text: 'Still here' })
    await w.out('replace-text', { document, block: first, text: 'new' })
    expect(await w.text(document)).toBe('A\n\nnew\n\nB\n\nA\n\nsame\n\nC2\n\nStill here\n\nsame\n\nD2')
  })
  test('a second paragraph of an entry of a list is a new line in it, without a sign of its own', async () => {
    const document = await w.document('Start')
    await w.out('insert-text', { document, text: '1. one\n\n   more\n2. two' })
    const all = (await w.raw(document)).tabs[0].documentTab.body.content.filter((block: any) => block.paragraph?.bullet).map((block: any) => block.paragraph.elements.map((piece: any) => piece.textRun.content).join(''))
    expect(all).toEqual(['one\vmore\n', 'two\n'])
  })
  test('from right to left', async () => {
    const document = await w.document('שלום עולם 5,000 ש"ח\n\nمرحبا بالعالم')
    await change(document, { updateParagraphStyle: { range: { startIndex: 1, endIndex: 30 }, paragraphStyle: { direction: 'RIGHT_TO_LEFT' }, fields: 'direction' } })
    await walk(document, [['replace-text', { find: '5,000', text: '6,000' }, 'שלום עולם 6,000 ש"ח'], ['replace-text', { find: 'مرحبا', text: 'أهلا' }, 'أهلا بالعالم'], ['insert-text', { where: 'start', text: 'חדש' }, 'חדש\n\nשלום']])
  })
  test('with a table in a table', async () => {
    const document = await w.document('| a | b |\n|---|---|\n| c | d |')
    const cell = async (find: (table: any) => any) => find((await w.raw(document)).tabs[0].documentTab.body.content.find((block: any) => block.table).table).content
    await change(document, { insertTable: { rows: 2, columns: 2, location: { index: (await cell(({ tableRows }) => tableRows[1].tableCells[1]))[0].startIndex + 1 } } })
    const inner = (await cell(({ tableRows }) => tableRows[1].tableCells[1])).find((block: any) => block.table).table
    const placeOf = (row: number, column: number) => ({ index: inner.tableRows[row].tableCells[column].content[0].startIndex })
    await change(document, { insertText: { location: placeOf(1, 1), text: 'deep' } }, { insertText: { location: placeOf(0, 0), text: 'top' } })
    await walk(document, [
      ['replace-text', { find: 'deep', text: 'deeper 🎉' }, 'deeper 🎉'], ['add-table-row', ofTable({ rows: [{ cells: [{ column: '1', text: 'x' }] }] }, 1), 'x'], ['replace-text', { find: 'c', text: 'cc' }, '| cc |'],
      ['change-table-cell', async () => ({ row: /\[(b2i1r2-\w+)\]/.exec((await w.read(document)).text)![1]!, column: '1', text: 'left' }), 'left'], ['delete-block', ofTable(), '', 3],
    ])
  })
  test('with three tabs, one of them inside of another', async () => {
    const document = await w.document('# One\n\nSame text')
    const add = async (title: string, text: string, parentTabId?: string): Promise<string> => {
      const had = JSON.stringify(await w.raw(document))
      await change(document, { addDocumentTab: { tabProperties: { title, ...(parentTabId && { parentTabId }) } } })
      const id = [...JSON.stringify(await w.raw(document)).matchAll(/"tabId":"([^"]+)"/g)].map(([, one]) => one!).find((one) => !had.includes(`"${one}"`))!
      await change(document, { insertText: { location: { tabId: id, index: 1 }, text } })
      return id
    }
    await add('Inner', 'Same text', await add('Second', 'Same text\nother'))
    expect((await w.read(document)).tabs.map(({ title, level }: any) => [title, level])).toEqual([['Tab 1', 1], ['Second', 1], ['Inner', 2]])
    await walk(document, [
      ['replace-text', { tab: 'Second', find: 'Same text', text: 'Other text' }, 'Other text\n\nother'], ['replace-text', { find: 'Same text', text: 'New text' }, ['# One\n\nNew text', 'Other text'], 9],
      ['insert-text', { tab: 'inner', text: 'x\n\n- y' }, 'New text\n\nx\n\n- y', 2], ['write-header', { tab: 'Second', text: 'Head' }, 'x', 1], ['write-footer', { text: 'Foot' }, 'x', 1],
    ])
    await w.refused('insert-text', { document, tab: 'Third', text: 'x' }, /has no tab "Third". It has "Tab 1", "Second", "Inner"/)
  })
  test('with a picture, a person, a day, a drawing and a page that ends in a heading: they stay where they are', async () => {
    const document = await w.document('# Title\n\nHello and more\n\nLast words here\n\n# Annex\n\nText B')
    await put(document, 'picture', 'Hello', { base64: PNG })
    await put(document, 'person', 'more', { words: 'Kim Example' })
    await put(document, 'drawing', 'Last')
    const annex = (await w.raw(document)).tabs[0].documentTab.body.content.find((block: any) => JSON.stringify(block).includes('Annex'))
    await change(document, { insertPageBreak: { location: { index: annex.startIndex } } })
    await walk(document, [
      ['replace-text', { find: 'and', text: 'or' }, ' or more'], ['change-look', at('Title', { style: 'heading-2' }), '## Title'], ['change-look', at('Hello', { isBold: true }), '**Hello**'], ['replace-text', { find: 'Annex', text: 'Appendix' }, '# Appendix'],
      ['insert-text', at('Last', { text: 'x' }), 'here\n\nx'], ['delete-block', at('Text B'), 'Appendix', 2],
    ])
    expect((await w.read(document)).pictures).toMatchObject([{ isDrawing: false }, { isDrawing: true }])
    await w.refused('replace-text', { document, block: await w.mark(document, 'Hello'), text: 'x' }, /something that is no text, such as a picture/)
  })
})
