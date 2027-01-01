/**
 * What comes into a document only by the hand of a person, so the made-up Google has none of it: a table of contents, a table whose rows have not the same
 * number of cells, and a place with a name that somebody has torn apart. Here they stand as Google describes them. https://developers.google.com/workspace/docs/api/reference/rest/v1/documents#TableRow
 */
import { expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../../json.ts'
import type { AppFile, AppFunction, FunctionParts } from '../../index.ts'
import { RUN } from '../docs/index.ts'

const line = (at: number, words: string): JsonObject => ({ startIndex: at, endIndex: at + words.length + 1, paragraph: { elements: [{ startIndex: at, endIndex: at + words.length + 1, textRun: { content: `${words}\n`, textStyle: {} } }], paragraphStyle: {} } })
/** "Offer", its contents with two entries, "Price", a table with a table of contents in its one cell, and "End". */
const CONTENT: Json[] = [
  { endIndex: 1, sectionBreak: {} },
  line(1, 'Offer'),
  { startIndex: 7, endIndex: 21, tableOfContents: { content: [line(8, 'Price'), line(14, 'Annex')] } },
  line(21, 'Price'),
  { startIndex: 27, endIndex: 41, table: { rows: 1, columns: 1, tableStyle: { tableColumnProperties: [{}] }, tableRows: [{ startIndex: 28, endIndex: 40, tableCells: [{ startIndex: 29, endIndex: 40, tableCellStyle: {}, content: [{ startIndex: 30, endIndex: 37, tableOfContents: { content: [line(30, 'Other')] } }, line(37, 'x')] }] }] } },
  line(41, 'End'),
]
const documentOf = (content: Json[], namedRanges: JsonObject = {}): JsonObject => ({ documentId: 'document', title: 'Offer', revisionId: 'r1', tabs: [{ tabProperties: { tabId: 't.0', title: 'Tab' }, documentTab: { body: { content }, lists: {}, documentStyle: {}, namedRanges } }] })
const cell = (at: number, words: string): JsonObject => ({ startIndex: at, endIndex: at + words.length + 2, tableCellStyle: {}, content: [line(at + 1, words)] })
/** "Item" and "Price", and below them a row that has only one cell. */
const UNEVEN: Json[] = [
  { endIndex: 1, sectionBreak: {} },
  { startIndex: 1, endIndex: 23, table: { rows: 2, columns: 2, tableStyle: { tableColumnProperties: [{}, {}] }, tableRows: [{ startIndex: 2, endIndex: 16, tableCells: [cell(3, 'Item'), cell(9, 'Price')] }, { startIndex: 16, endIndex: 22, tableCells: [cell(17, 'Ink')] }] } },
  line(23, 'End'),
]

/** Does it, and says what went to Google. */
interface More {
  /** The whole answer of Google in place of a document with this content. */
  raw?: JsonObject
  /** The file of the case. */
  file?: Pick<AppFile, 'name' | 'size' | 'read'>
  /** What Google makes of the small document in Drive, and where the file goes. */
  helper?: JsonObject
  goesTo?: null
}
async function done(action: string, input: JsonObject, content = CONTENT, named: JsonObject = {}, { raw, file, helper, goesTo }: More = {}): Promise<{ output: any; requests: any[]; deleted: string[]; error: Error | null }> {
  let requests: any[] = []
  const deleted: string[] = []
  const parts = {
    input: { document: 'document', ...input }, known: null, run: { uuid: 'u' }, limit: 40_000, now: () => new Date('2027-03-22T09:00:00Z'), isAgreed: false,
    turn: async () => {}, wait: async () => {}, writeDown: async () => {}, note: () => {},
    file: () => file,
    ask: async ({ method, at }: { method: string; at?: string }, { body, helper: asked, document }: JsonObject) => {
      if (at === 'drive-upload') return { status: 200, headers: {}, headerOf: () => (goesTo === null ? null : 'https://upload.example/1'), value: { id: 'helper' } }
      if (method === 'DELETE') return deleted.push(String(asked)), { status: 204, headers: {}, value: null }
      if (method === 'GET') return { status: 200, headers: {}, file: { bytes: new TextEncoder().encode(JSON.stringify(document === 'helper' ? helper : raw ?? documentOf(content, named))) } }
      requests = (body as { requests: any[] }).requests.filter((one) => !('createNamedRange' in one))
      return { status: 200, headers: {}, value: { replies: [], writeControl: { requiredRevisionId: 'r2' } } }
    },
  } as unknown as FunctionParts
  try {
    return { output: await (RUN[action] as AppFunction)(parts), requests, deleted, error: null }
  } catch (error) {
    return { output: null, requests, deleted, error: error as Error }
  }
}
const markOf = async (words: string, content = CONTENT): Promise<string> => /^\[([^\]]+)\]/.exec(String((await done('read-document', {}, content)).output.text).split('\n').find((one) => one.includes(words))!)![1]!

test('it is read as one block, and its entries are no headings that somebody has to change', async () => {
  const { text } = (await done('read-document', {})).output
  expect(text).toMatch(/\[b1-\w+\] Offer\n+\[b2-\w+\] \[\[table of contents[^\n]*\n+\[b3-\w+\] Price/)
  // its words follow by themselves
  const { requests, output } = await done('replace-text', { find: 'Price', text: 'Cost' })
  expect(output).toMatchObject({ count: 1 })
  expect(requests.flatMap((one) => (one.insertText ? [one.insertText.location.index] : [])).every((index: number) => index >= 21 && index <= 27)).toBeTrue()
})

test('nobody changes it, and the sentence says who writes it', async () => {
  const block = await markOf('[[table of contents')
  for (const [action, input] of [['replace-text', { block, text: 'x' }], ['change-look', { block, isBold: true }], ['delete-block', { block }]] as const) {
    const { error, requests } = await done(action, input)
    expect([action, error?.message, requests]).toEqual([action, expect.stringMatching(/table of contents, which Google writes itself/), []])
  }
})

test('one in a table that goes away is named among what only a person can bring back', async () => {
  const [, table] = /^\[([^\]]+)\] \[\[table(?! of)/m.exec((await done('read-document', {})).output.text)!
  const { output } = await done('delete-block', { block: table! })
  expect(output.before.lost).toContain('a table of contents')
})

test('a new row beside a cell that begins with a table of contents gets plain words', async () => {
  const [, table] = /^\[([^\]]+)\] \[\[table(?! of)/m.exec((await done('read-document', {})).output.text)!
  const { requests, error } = await done('add-table-row', { block: table!, rows: [{ cells: [{ column: '1', text: 'New' }] }] })
  expect([error, requests.flatMap((one) => (one.insertText ? [one.insertText.text] : []))]).toEqual([null, ['New']])
})

test('a row with fewer cells than the others: what is not there is said, and the rest can be changed', async () => {
  const row = await markOf('Ink', UNEVEN)
  expect((await done('change-table-cell', { row, column: 'Price', text: '7' }, UNEVEN)).error?.message).toMatch(/has only 1 cells?/)
  expect((await done('change-table-cell', { row, column: 'Item', text: 'Pen' }, UNEVEN)).output).toMatchObject({ cells: [{ column: 1 }] })
  for (const [action, input] of [['add-table-row', { block: row, rows: [{ cells: [{ column: '1', text: 'x' }] }] }], ['add-table-column', { block: (await markOf('[[table', UNEVEN)), head: 'New' }], ['delete-table-column', { block: (await markOf('[[table', UNEVEN)), column: 'Price' }]] as const) {
    const { error, requests } = await done(action, input as JsonObject, UNEVEN)
    expect([action, error?.message, requests]).toEqual([action, expect.stringMatching(/joined/), []])
  }
})

test('a place with a name that somebody has torn into several parts', async () => {
  const content: Json[] = [{ endIndex: 1, sectionBreak: {} }, line(1, 'One'), line(5, 'Two'), line(9, 'Three'), line(15, 'Four')]
  const placeOf = (...ranges: Array<[number, number, string?]>): JsonObject => ({ price: { name: 'price', namedRanges: [{ namedRangeId: 'n1', name: 'price', ranges: ranges.map(([startIndex, endIndex, segmentId]) => ({ startIndex, endIndex, ...(segmentId && { segmentId }) })) }] } })
  // each part in one paragraph: each of them is filled behind its first letter, which goes afterwards, and one whose header is gone, or that holds only the end of a line, holds up nothing
  const { requests, output } = await done('fill-named-place', { name: 'price', text: 'x' }, content, placeOf([1, 4], [8, 9], [9, 14], [0, 3, 'gone']))
  expect(output.places.map(({ text }: { text: string }) => text)).toEqual(['x', 'x'])
  expect(requests.flatMap((one) => (one.insertText ? [one.insertText.location.index] : [])).sort((a, b) => a - b)).toEqual([2, 10])
  // over several paragraphs Google fills only the whole place, and the other part would go with it
  expect((await done('fill-named-place', { name: 'price', text: 'x' }, content, placeOf([1, 8], [15, 19]))).error?.message).toMatch(/several parts, each over more than one paragraph. A person has to fill it/)
})

/** A paragraph of these things, each one sign long, and of words. */
function mixed(at: number, ...things: Array<string | JsonObject>): JsonObject {
  let end = at
  const elements = things.map((thing): JsonObject => {
    const startIndex = end
    end += typeof thing === 'string' ? thing.length : 1
    return { startIndex, endIndex: end, ...(typeof thing === 'string' ? { textRun: { content: thing, textStyle: {} } } : thing) }
  })
  return { startIndex: at, endIndex: end, paragraph: { elements, paragraphStyle: {} } }
}
test('each thing that is no text is read as what it is', async () => {
  const content: Json[] = [
    { endIndex: 1, sectionBreak: {} },
    mixed(1, 'Ask ', { person: { personId: 'p', personProperties: { email: 'kim@example.com' } } }, ' or ', { person: { personId: 'q', personProperties: { name: 'Mia Member', email: 'mia@acme.test' } } }, ' until ', { dateElement: { dateId: 'd', dateElementProperties: { displayText: '1 March' } } }, '\n'),
    mixed(23, 'See ', { richLink: { richLinkId: 'l', richLinkProperties: { uri: 'https://example.com/a' } } }, ' and ', { richLink: { richLinkId: 'm', richLinkProperties: { title: 'Plan', uri: 'mailto:x' } } }, '\n'),
    mixed(36, 'a', { columnBreak: {} }, 'b', { equation: {} }, 'c', { autoText: { type: 'PAGE_NUMBER' } }, 'd', { dropdown: {} }, 'e', { somethingNew: {} }, 'f', { horizontalRule: {} }, '\n'),
    mixed(49, { horizontalRule: {} }, '\n'),
    line(51, 'End'),
  ]
  const { text } = (await done('read-document', {}, content)).output
  const lines = String(text).replace(/^\[[^\]]+\] ?/gm, '').replace(/ #[0-9a-f]{8}\]\]/g, ']]').split('\n').filter(Boolean)
  expect(lines).toEqual([
    'Ask <kim@example.com> or [Mia Member](mailto:mia@acme.test) until 1 March', 'See <https://example.com/a> and Plan',
    'a[[column break]]b[[formula]]c[[page number]]d[[choice]]e[[something else]]f[[line]]', '___', 'End',
  ])
})

test('a paragraph, a table, a row and a cell that are only suggested are not there yet', async () => {
  const isNew = { suggestedInsertionIds: ['suggest.1'] }
  const table = (at: number, more: JsonObject, rows: JsonObject[]): JsonObject => ({ startIndex: at, endIndex: at + 1 + rows.length * 12, table: { rows: rows.length, columns: 2, tableStyle: { tableColumnProperties: [{}, {}] }, tableRows: rows, ...more } })
  const row = (at: number, words: string, more: JsonObject = {}, second: JsonObject = {}): JsonObject => ({ startIndex: at, endIndex: at + 11, tableCells: [cell(at + 1, words), { ...cell(at + 6, 'Two'), ...second }], ...more })
  const content: Json[] = [
    { endIndex: 1, sectionBreak: {} }, line(1, 'Offer'),
    { startIndex: 7, endIndex: 12, paragraph: { elements: [{ startIndex: 7, endIndex: 12, textRun: { content: 'Late\n', textStyle: {}, ...isNew } }], paragraphStyle: {} } },
    table(12, {}, [row(13, 'One', {}, isNew), row(25, 'New', isNew)]), table(37, isNew, [row(38, 'All')]), line(50, 'End'),
  ]
  expect(String((await done('read-document', {}, content)).output.text).replace(/^\[[^\]]+\] ?/gm, '').replace(/ #[0-9a-f]{8}\]\]/g, ']]').split('\n').filter(Boolean)).toEqual(['Offer', '[[table]]', '| One |', '| --- |', 'End'])
})

test('a paragraph that is only suggested takes no number, and a comment on it stands nowhere', async () => {
  const late: JsonObject = { startIndex: 7, endIndex: 12, paragraph: { elements: [{ startIndex: 7, endIndex: 12, textRun: { content: 'Late\n', textStyle: {}, suggestedInsertionIds: ['suggest.1'] } }], paragraphStyle: {} } }
  const raw = documentOf([{ endIndex: 1, sectionBreak: {} }, line(1, 'Offer'), late, line(12, 'End')])
  const [tab] = raw.tabs as any[]
  tab.documentTab.commentAnchors = { a1: { ranges: [{ startIndex: 8, endIndex: 10 }] }, a2: { ranges: [{ startIndex: 12, endIndex: 15 }] } }
  const comment = (commentId: string, anchorId: string): JsonObject => ({ commentId, anchorId, plainTextQuote: 'x', status: 'OPEN', headPost: { postId: `${commentId}p`, content: 'Why?', author: {} } })
  const { output } = await done('read-document', {}, [], {}, { raw: { ...raw, comments: [comment('c1', 'a1'), comment('c2', 'a2')] } })
  expect(output.text).toMatch(/^\[b1-\w+\] Offer\n+\[b2-\w+\] End$/)
  expect(output.comments).toMatchObject([{ comment: 'c1', block: null }, { comment: 'c2', block: expect.stringMatching(/^b2-/) }])
})

test('an answer that is no document is no empty document', async () => {
  for (const raw of [{}, { documentId: 'document' }, { documentId: 'document', tabs: [] }, { tabs: documentOf(CONTENT).tabs! }, { documentId: 'document', tabs: {} }] as JsonObject[]) {
    const { error, output } = await done('read-document', {}, [], {}, { raw })
    expect([raw, output, error]).toEqual([raw, null, expect.any(TypeError)])
  }
})

test('"from" belongs to the tab that is read', async () => {
  const raw = documentOf([{ endIndex: 1, sectionBreak: {} }, line(1, 'One')])
  const [first] = raw.tabs as any[]
  const both = { ...raw, tabs: [first, { tabProperties: { tabId: 't.1', title: 'Annex' }, documentTab: { ...first.documentTab, body: { content: [{ endIndex: 1, sectionBreak: {} }, line(1, 'Two')] } } }] }
  const read = (input: JsonObject) => done('read-document', input, [], {}, { raw: both })
  const from = /\[([^\]]+)\] Two/.exec((await read({})).output.text)![1]!
  expect((await read({ tab: 't.1', from })).output.text).toContain('Two')
  expect((await read({ tab: 't.0', from })).error?.message).toBe('"from" stands in another tab.')
})

test('a paragraph of code, a heading and a quotation without words, and a picture where a heading would be', async () => {
  const styled = (raw: JsonObject, paragraphStyle: JsonObject, textStyle: JsonObject = {}): JsonObject => {
    const { elements } = raw.paragraph as any
    return { ...raw, paragraph: { elements: elements.map((one: any) => (one.textRun ? { ...one, textRun: { ...one.textRun, textStyle } } : one)), paragraphStyle } }
  }
  const shaded: JsonObject = { shading: { backgroundColor: { color: { rgbColor: { red: 0.9 } } } } }
  const mono: JsonObject = { weightedFontFamily: { fontFamily: 'Roboto Mono' } }
  const content: Json[] = [
    { endIndex: 1, sectionBreak: {} }, styled(line(1, 'let a\vlet *b*'), shaded, mono), styled(line(15, '\v'), { namedStyleType: 'HEADING_2' }), styled(line(17, ' '), { borderLeft: { width: { magnitude: 1 } }, indentStart: { magnitude: 18 } }),
    styled(mixed(19, { inlineObjectElement: { inlineObjectId: 'kix.1' } }, '\n'), { namedStyleType: 'HEADING_1' }), line(21, 'End'),
  ]
  const { text } = (await done('read-document', {}, content)).output
  const lines = String(text).replace(/^\[[^\]]+\] ?/gm, '').replace(/ #[0-9a-f]{8}\]\]/g, ']]')
  expect(lines).toBe('\n```\nlet a\nlet *b*\n```\n\n\n[[picture]]\nEnd')
  expect((await done('read-document', { marks: false }, content)).output.text.replace(/ #[0-9a-f]{8}\]\]/g, ']]')).toBe('```\nlet a\nlet *b*\n```\n\n[[picture]]\n\nEnd')
})

test('a picture that Google cannot take: nothing is changed, and nothing is left in Drive', async () => {
  const small: JsonObject = documentOf([{ endIndex: 1, sectionBreak: {} }, line(1, '')])
  const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (one) => one.charCodeAt(0))
  const png = { name: 'a.png', size: bytes.length, read: async function* () { yield bytes } }
  const block = await markOf('End')
  const unread = await done('insert-picture', { block, file: 'a.png' }, CONTENT, {}, { file: png, helper: small })
  expect([unread.error?.message, unread.requests, unread.deleted]).toEqual(['Google could not read this picture. Nothing was changed.', [], ['helper']])
  const lost = await done('insert-picture', { block, file: 'a.png' }, CONTENT, {}, { file: png, helper: small, goesTo: null })
  expect([lost.error, lost.requests, lost.deleted]).toEqual([expect.objectContaining({ name: 'TypeError', message: 'Drive did not say where the file goes.' }), [], []])
  const withOne = documentOf([{ endIndex: 1, sectionBreak: {} }, mixed(1, { inlineObjectElement: { inlineObjectId: 'kix.1' } }, '\n')])
  ;(withOne.tabs as any[])[0].documentTab.inlineObjects = { 'kix.1': { inlineObjectProperties: { embeddedObject: { imageProperties: { contentUri: 'https://pictures.example/1' } } } } }
  for (const picture of ['kix.2', ' ', '']) {
    const other = await done('replace-picture', { picture, file: 'a.png' }, CONTENT, {}, { file: png, helper: withOne })
    expect([picture, other.error?.message, other.requests, other.deleted]).toEqual([picture, expect.stringMatching(/has no such picture/), [], ['helper']])
  }
})
