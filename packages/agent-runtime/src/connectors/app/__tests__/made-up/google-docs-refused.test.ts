/** What cannot be done in a document of the made-up Google: each time a sentence says why and what to do, and nothing was sent that changes something. */
import { beforeEach, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { docsWorld } from './google-docs-world.ts'

const w = docsWorld()
const TEXT = '# Offer\n\nTwo words, two prices and two days.\n\n- one\n\n| Item | Price | Price |\n| --- | --- | --- |\n| Ink | 7 | 8 |\n| Nut | 9 | 10 |\n\nBetween.\n\n| a |\n| --- |\n| 1 |\n\nThe end.'
const THING = '\ufffc'
let document = ''
beforeEach(async () => { document = await w.document(TEXT) })
const change = (...requests: JsonObject[]) => w.tell('change_document', { document, requests })
/** The mark of the block that begins with these words, with more. */
const at = (words: string, more: JsonObject = {}, name = 'block') => async (): Promise<JsonObject> => ({ [name]: await w.mark(document, words), ...more })
const row = (words: string, more: JsonObject = {}) => at(words, more, 'row')
const table = (more: JsonObject = {}, nth = 0, name = 'block') => async (): Promise<JsonObject> => ({ [name]: await w.table(document, nth), ...more })
const twice = (words: string, more: JsonObject = {}) => async (): Promise<JsonObject> => {
  const mark = await w.mark(document, words)
  return { cells: [{ row: mark, column: '1', text: 'x' }, { row: mark, column: 'Item', text: 'y' }], ...more }
}

test.each<[string, JsonObject | (() => Promise<JsonObject>), RegExp]>([
  // which words
  ['find-in-document', { find: ' \n ' }, /"find" is empty/],
  ['replace-text', { find: '   ', text: 'x' }, /words in "find", or a whole block in "block"/],
  ['replace-text', { find: `a${THING}b`, text: 'x' }, /no text/],
  ['replace-text', { text: 'x' }, /words in "find", or a whole block in "block"/],
  ['replace-text', { find: 'two' }, /what the new text is/],
  ['replace-text', { find: 'two', text: 'x', changes: [{ find: 'one', text: 'y' }] }, /one change with "text", or several/],
  ['replace-text', { find: 'three', text: 'x' }, /"three" does not stand in the document. Nothing was changed/],
  ['replace-text', at('Two words', { find: 'one', text: 'x' }), /"one" does not stand in block b2/],
  ['replace-text', table({ text: 'x' }), /B4 is a table. Name one of its rows/],
  ['replace-text', row('Ink', {}), /what the new text is/],
  ['replace-text', at('Ink', { text: 'x' }), /row of a table. "change-table-cell" changes a cell/],
  ['replace-text', { changes: [{ find: 'two prices', text: 'x' }, { find: 'prices and', text: 'y' }] }, /about the same words. Say them as one/],
  ['replace-text', { changes: [{ find: 'two prices', text: 'x' }, { find: 'two prices', text: 'y' }] }, /about the same words. Say them as one/],
  // new text
  ['insert-text', at('Ink', { text: 'x' }), /row of a table. Name the table/],
  ['insert-text', { text: '  \n ' }, /"text" is empty/],
  ['insert-text', { text: `|${' a |'.repeat(21)}\n|${' - |'.repeat(21)}` }, /at most 20 columns, and this one has 21/],
  // away
  ['delete-block', {}, /which block goes away/],
  ['delete-block', at('Ink'), /"delete-table-row" takes it away/],
  ['delete-block', { block: 'the second one' }, /is no mark of a block/],
  ['delete-block', { block: 'b2' }, /Give the whole mark/],
  // its look
  ['change-look', { isBold: true }, /which block is meant/],
  ['change-look', at('Two words'), /what is to look different/],
  ['change-look', at('Two words', { words: 'prices', style: 'title' }), /"words" is for bold/],
  ['change-look', at('Two words', { words: 'costs', isBold: true }), /"costs" does not stand in block b2/],
  ['change-look', at('Two words', { link: 'javascript:alert(1)' }), /https:\/\/ or mailto:/],
  ['change-look', at('Two words', { link: 'acme.test' }), /https:\/\/ or mailto:/],
  ['change-look', table({ list: 'bullets' }), /Only a paragraph can stand in a list/],
  ['change-look', at('Two words', { level: 2 }), /stands in no list/],
  // tables
  ['add-table', {}, /The table is empty/],
  ['add-table', { head: Array.from({ length: 21 }, (_, nth) => `c${nth}`) }, /at most 20 entries/],
  ['change-table-cell', row('Ink', { column: '1', text: 'x', cells: [{ row: 'b4r2-aaaaaaaaa', column: '1', text: 'x' }] }), /one cell with "row", "column" and "text", or several/],
  ['change-table-cell', {}, /one cell with "row", "column" and "text", or several/],
  ['change-table-cell', twice('Ink'), /about the same words. Say them as one/],
  ['change-table-cell', row('Ink', { column: 'Weight', text: 'x' }), /no column "Weight". It has 3: 1 "Item", 2 "Price", 3 "Price"/],
  ['change-table-cell', row('Ink', { column: '4', text: 'x' }), /no column "4"/],
  ['change-table-cell', row('Ink', { column: 'Price', text: 'x' }), /Several columns have the head "Price"/],
  ['change-table-cell', table({ column: '1', text: 'x' }, 0, 'row'), /is a whole table. Give the mark of the row/],
  ['change-table-cell', row('The end', { column: '1', text: 'x' }), /is no table/],
  ['add-table-row', table({ rows: [] }), /"rows" has/],
  ['add-table-row', table({ rows: [{ cells: [{ column: '1', text: 'x' }, { column: 'Item', text: 'y' }] }] }), /Column "Item" stands twice in one row/],
  ['add-table-row', at('The end', { rows: [{ cells: [{ column: '1', text: 'x' }] }] }), /is no table/],
  ['delete-table-row', {}, /which row goes away/],
  ['delete-table-row', at('The end', {}, 'row'), /is no table/],
  ['delete-table-row', async () => ({ rows: [await w.mark(document, 'Item'), await w.mark(document, 'Ink'), await w.mark(document, 'Nut')] }), /nothing of the table would be left/],
  ['add-table-column', async () => ({ block: await w.table(document), head: 'New', cells: [{ row: await w.mark(document, 'a'), text: 'x' }] }), /is no row of this table/],
  ['add-table-column', async () => { const one = await w.mark(document, 'Ink'); return { block: await w.table(document), head: 'New', cells: [{ row: one, text: 'x' }, { row: one, text: 'y' }] } }, /has two texts/],
  ['delete-table-column', table({ column: '1' }, 1), /nothing of the table would be left/],
  // notes, pages, places
  ['add-footnote', at('Two words', { text: ' ' }), /"text" is empty/],
  ['add-footnote', at('Two words', { text: 'x', behind: 'costs' }), /"costs" does not stand in block b2/],
  ['add-footnote', at('Two words', { text: 'x', behind: 'two' }), /"two" stands 2 times in block b2. Give more of the words before the note/],
  ['add-footnote', at('Ink', { text: 'x' }), /In a table, say with "behind"/],
  ['add-page-break', at('Ink'), /row of a table/],
  ['name-a-place', at('Two words', { name: '  ' }), /1 to 256 letters/],
  ['name-a-place', at('Two words', { name: 'x'.repeat(201) }), /at most 200 characters/],
  ['name-a-place', at('Two words', { name: 'nexgile_call x' }), /This name is taken/],
  ['name-a-place', at('Two words', { name: 'a', words: 'costs' }), /"costs" does not stand in block b2/],
  ['name-a-place', at('Two words', { name: 'a', words: 'two' }), /"two" stands 2 times in block b2. Give more of the words around it/],
  ['fill-named-place', { name: 'price', text: 'x' }, /no place with the name "price". It has none at all/],
  // taking back
  ['put-text-back', { before: { steps: '[{"do":"dance"}]' } }, /what a change of this document has answered/],
  ['put-text-back', { before: { steps: 'all' } }, /what a change of this document has answered/],
  ['put-text-back', { before: { steps: '[]' } }, /nothing to take back/],
  ['put-text-back', { before: { steps: '[]', lost: 'a picture' } }, /cannot be taken back here: a picture/],
  ['put-text-back', { before: { isTooLong: true } }, /too long to be kept/],
])('%s with %j', async (action, input, says) => {
  await w.refused(action, { document, ...(typeof input === 'function' ? await input() : input) }, says)
})

test('a place whose name is there already, and one that a person has to fill', async () => {
  await w.out('name-a-place', { document, name: 'price', block: await w.mark(document, 'Two words'), words: 'two prices' })
  await w.refused('name-a-place', { document, name: 'price', block: await w.mark(document, 'The end') }, /a place with the name "price" already/)
  await w.refused('fill-named-place', { document, name: 'prices', text: 'x' }, /no place with the name "prices". It has "price"/)
})

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
test('a place that goes over several paragraphs with a picture in it: the picture would be lost', async () => {
  const [from, to] = await Promise.all(['Between', 'The end'].map(async (words) => (await w.raw(document)).tabs[0].documentTab.body.content.find((block: any) => JSON.stringify(block).includes(words))))
  await w.tell('put_in_document', { document, what: 'picture', at: 'The end', base64: PNG })
  await change({ createNamedRange: { name: 'rest', range: { startIndex: from.startIndex, endIndex: to.endIndex } } })
  await w.refused('fill-named-place', { document, name: 'rest', text: 'x' }, /no text, such as a picture, and it would be lost/)
})

test('what only Google can write is refused when it comes back in a text, and never written as words', async () => {
  await w.tell('put_in_document', { document, what: 'picture', at: 'Between', base64: PNG })
  const picture = (await w.text(document)).split('\n').find((line) => line.includes('[[picture'))!
  await w.refused('insert-text', { document, text: picture }, /only Google can write/)
  await w.refused('make-document', { name: 'Copy', text: picture }, /only Google can write/)
})

test('a table with joined cells: rows and columns stay, and a person does it', async () => {
  const at = (await w.raw(document)).tabs[0].documentTab.body.content.find((block: any) => block.table).startIndex
  await change({ mergeTableCells: { tableRange: { tableCellLocation: { tableStartLocation: { index: at }, rowIndex: 1, columnIndex: 0 }, rowSpan: 2, columnSpan: 2 } } })
  const block = await w.table(document)
  const rows = [...String((await w.read(document)).text).matchAll(/^\[(b4r\d-[a-z0-9]+)\]/gm)].map(([, mark]) => mark!)
  await w.refused('add-table-column', { document, block, head: 'New' }, /joined/)
  await w.refused('delete-table-column', { document, block, column: '1' }, /joined/)
  await w.refused('delete-table-row', { document, row: rows[1]! }, /joined/)
  await w.refused('delete-table-row', { document, row: rows[2]! }, /joined/)
  await w.refused('add-table-row', { document, block: rows[1]!, rows: [{ cells: [{ column: '1', text: 'x' }] }] }, /joined/)
  // the row of the heads is whole
  expect(await w.ask('replace-text', { document, find: 'Item', text: 'Thing' })).toMatchObject({ kind: 'done' })
})

test('a cell in which more than text stands: it would be lost', async () => {
  const tableOf = (raw: any) => raw.tabs[0].documentTab.body.content.find((block: any) => block.table).table
  const inCell = async (row: number, column: number): Promise<number> => tableOf(await w.raw(document)).tableRows[row].tableCells[column].content[0].startIndex
  await change({ insertTable: { rows: 1, columns: 1, location: { index: (await inCell(2, 1)) + 1 } } })
  await w.refused('change-table-cell', { document, row: await w.mark(document, 'Nut'), column: '2', text: 'x' }, /In column 2 of b4r3 stands more than text, such as a picture or another table/)
  await w.tell('put_in_document', { document, what: 'picture', at: 'Ink', base64: PNG })
  const row = /^\[(b4r2-\w+)\]/m.exec((await w.read(document)).text)![1]!
  await w.refused('change-table-cell', { document, row, column: '1', text: 'x' }, /something that is no text, such as a picture/)
  // another cell of the same row goes
  expect(await w.ask('change-table-cell', { document, row, column: '2', text: 'x' })).toMatchObject({ kind: 'done' })
})

test('headers, footers and notes: what cannot stand there, and what would be lost', async () => {
  // nothing there, and nothing wanted
  const before = JSON.stringify(await w.raw(document))
  expect(await w.out('write-header', { document, text: '' })).toMatchObject({ blocks: [] })
  expect(JSON.stringify(await w.raw(document))).toBe(before)
  await w.out('write-header', { document, text: 'Acme' })
  await w.out('add-footnote', { document, block: await w.mark(document, 'Between'), text: 'As agreed.' })
  const read = await w.read(document)
  const inHeader = /\[(\S+)\] Acme/.exec(read.text)![1]!
  const inNote = /\[(\S+)\] (?:\[\^?1\]:? )?As agreed/.exec(read.text)![1]!
  for (const block of [inHeader, inNote]) {
    await w.refused('add-footnote', { document, block, text: 'x' }, /only in the text itself/)
    await w.refused('add-page-break', { document, block }, /A page can end only in the text itself/)
  }
  // the picture was on its way already, and nothing of it is left
  const files = w.state().files.length
  const picture = w.file('a.png', Uint8Array.from(atob(PNG), (one) => one.charCodeAt(0)), 'image/png')
  expect(await w.ask('insert-picture', { document, block: inNote, file: picture })).toMatchObject({ code: 'bad_input', message: expect.stringMatching(/no picture in a note at the foot/) })
  expect(w.state().files.length).toBe(files)
  await w.tell('put_in_document', { document, what: 'picture', at: 'Acme', base64: PNG })
  await w.refused('write-header', { document, text: 'New' }, /The header holds more than text: .*It would be lost/)
  await w.refused('write-header', { document, text: '' }, /The header holds more than text/)
})

test('a table as wide as Google lets it be, and a block without a letter', async () => {
  const wide = await w.document(`|${' a |'.repeat(20)}\n|${' - |'.repeat(20)}\n|${' 1 |'.repeat(20)}\n\nEnd.`)
  await w.refused('add-table-column', { document: wide, block: await w.table(wide), head: 'New' }, /at most 20 columns, and this one has them/)
  await w.tell('change_document', { document: wide, requests: [{ insertText: { endOfSegmentLocation: {}, text: '\n' } }] })
  const empty = [...String((await w.read(wide)).text).matchAll(/^\[(b\d+-[^\]]+)\]$/gm)].at(-1)![1]!
  await w.refused('name-a-place', { document: wide, name: 'end', block: empty }, /is empty. A place needs at least one letter/)
  await w.refused('write-comment', { document: wide, block: empty, text: 'x' }, /is empty, and a comment needs words/)
})

test('what a change has answered, with another place written into it by hand', async () => {
  const document = await w.document('| Item | Price |\n|---|---|\n| Ink | 7 EUR |')
  const { before } = await w.out('replace-text', { document, find: '7 EUR', text: '8 EUR' })
  const steps = String(before.steps)
  await w.refused('put-text-back', { document, before: { ...before, steps: steps.replace(/ 1"/, ' 9"') } }, /What stood there was changed since/, 'version_changed')
  await w.refused('put-text-back', { document, before: { ...before, steps: steps.replace('"take":1', '"take":99') } }, /Somebody has changed this since, and that would be lost/, 'version_changed')
  expect(await w.text(document)).toContain('| Ink | 8 EUR |')
})

test('what somebody has changed since does not go with taking back', async () => {
  const refused = (document: string, before: JsonObject) => w.refused('put-text-back', { document, before }, /Somebody has changed this since, and that would be lost/, 'version_changed')
  const head = await w.document('Words')
  const first = await w.out('write-header', { document: head, text: 'Acme' })
  const second = await w.out('write-header', { document: head, text: 'Acme Ltd' })
  await refused(head, first.before)
  await w.out('put-text-back', { document: head, before: second.before })
  await w.out('put-text-back', { document: head, before: first.before })
  expect((await w.read(head)).header ?? '').toBe('')
  // the header went, and a program has written into the one that was there before
  await refused(head, second.before)

  const table = await w.document('| Item | Price |\n|---|---|\n| Ink | 7 |\n| Nibs | 9 |')
  const gone = await w.out('delete-table-column', { document: table, block: await w.table(table), column: 'Price' })
  await w.out('delete-table-row', { document: table, rows: [await w.mark(table, 'Nibs')] })
  expect(await w.ask('put-text-back', { document: table, before: gone.before })).toMatchObject({ code: 'version_changed' })
  expect(await w.text(table)).toContain('| Ink |')

  const noted = await w.document('We deliver 200 pieces.')
  const note = await w.out('add-footnote', { document: noted, block: await w.mark(noted, 'We'), behind: '200', text: 'Or more' })
  const back = note.before
  expect(await w.ask('put-text-back', { document: noted, before: { ...back, steps: String(back.steps).replace(/"from":(\d+)/, (_, at) => `"from":${Number(at) - 1}`) } })).toMatchObject({ code: 'version_changed' })
  expect(await w.text(noted)).toContain('200[^1]')
})
