/**
 * The documents of the made-up Google Workspace beside people (ACT-9, #2143): somebody types while the app writes, comments, suggestions, notes at
 * the foot, pictures and the looks of tables. What Google says of them is named in `infra/dev/fake-apps/google/docs.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { googleOf, refusal } from './google-help.ts'

let apps: FakeApps
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
})
afterAll(() => apps.stop())
const { asPerson, call } = googleOf(() => apps)
const V1 = 'docs.googleapis.com/v1/documents'
const order = (command: string, input: Record<string, unknown>) => apps.do('google', command, input)
let mia = ''
let eddie = ''
let id = ''
const make = async (text: string) => (id = (await order('file', { in: 'mia', name: 'Offer', type: 'document', text })).id)
beforeEach(async () => {
  apps.reset()
  mia = await asPerson('mia', 'documents', 'drive')
  eddie = await asPerson('eddie', 'documents')
  await make('# Offer\n\nThe price is 9,400 EUR.\n\nOne\n\nTwo')
  await order('share_file', { file: id, with: 'eddie', role: 'commenter' })
})
const get = async (query = '?includeTabsContent=true&commentsViewMode=COMMENTS_VIEW_MODE_DEFAULT_FOR_CURRENT_ACCESS', access = mia) => (await call(access, 'GET', `${V1}/${id}${query}`)).body
const write = (requests: unknown[], writeControl?: unknown, access = mia) => call(access, 'POST', `${V1}/${id}:batchUpdate`, { requests, ...(writeControl ? { writeControl } : {}) })
const words = async (): Promise<string> => (await apps.state('google') as any).documents.find((d: any) => d.id === id).text
const body = async (query?: string) => (await get(query)).tabs[0].documentTab.body.content as any[]
/** Where these words stand. */
const at = async (text: string): Promise<{ startIndex: number; endIndex: number }> => {
  for (const block of await body()) for (const { startIndex, textRun } of block.paragraph?.elements ?? []) if (textRun?.content.includes(text)) return { startIndex: startIndex + textRun.content.indexOf(text), endIndex: startIndex + textRun.content.indexOf(text) + text.length }
  throw new Error(`not there: ${text}`)
}
const message = async (got: ReturnType<typeof call>) => {
  const { status, body: { error } } = await got
  return [status, error?.message ?? '']
}
/** 3 to 2, as small as a PNG can be. */
const png = (width: number, height: number) => {
  const bytes = Buffer.alloc(33)
  bytes.write('\x89PNG\r\n\x1a\n', 'latin1')
  bytes.writeUInt32BE(13, 8)
  bytes.write('IHDR', 12)
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes.toString('base64')
}

describe('somebody who types beside the app', () => {
  it('moves the places of a batch that names the older revision as its target', async () => {
    const { revisionId } = await get()
    const price = await at('9,400')
    await order('type_in_document', { document: id, text: 'A new line\n', at: 'start' })
    await order('type_in_document', { document: id, text: ' and one', at: 'One' })
    const change = [{ insertText: { location: { index: price.endIndex }, text: '9,900' } }, { deleteContentRange: { range: price } }, { insertText: { location: { index: (await at('Two')).startIndex - 'A new line\n and one'.length }, text: '2: ' } }]
    expect((await message(write(change, { requiredRevisionId: revisionId })))[1]).toContain('does not match the latest revision')
    // Each request counts after the ones before it, in the revision that was read
    expect((await write(change, { targetRevisionId: revisionId })).status).toBe(200)
    expect(await words()).toBe('A new line\nOffer\nThe price is 9,900 EUR.\nOne and one\n2: Two\n')
  })

  it('and deletes, or changes a table, moves them too', async () => {
    await make('One\n\n| A | B |\n| --- | --- |\n| a | b |\n\nEnd')
    const { revisionId } = await get()
    const end = await at('End')
    const table = (await body()).find(block => block.table).startIndex
    const start = { index: table }
    await order('change_document', { document: id, requests: [{ insertTableRow: { tableCellLocation: { tableStartLocation: start, rowIndex: 1, columnIndex: 0 }, insertBelow: true } }, { deleteContentRange: { range: { startIndex: 1, endIndex: 3 } } }] })
    expect((await write([{ insertText: { location: { index: end.startIndex }, text: 'The ' } }, { insertTableColumn: { tableCellLocation: { tableStartLocation: start, rowIndex: 0, columnIndex: 1 }, insertRight: true } }], { targetRevisionId: revisionId })).status).toBe(200)
    expect(await words()).toBe('e\nA\nB\n\na\nb\n\n\n\n\nThe End\n')
    expect((await body()).find(block => block.table).table).toMatchObject({ rows: 3, columns: 3 })
  })

  it('can type each time before the app reads or writes', async () => {
    await order('type_in_document', { document: id, text: '!', at: 'One', by: 'eddie', before: 'writes', times: 2 })
    const { revisionId } = await get()
    expect((await write([{ insertText: { location: { index: 1 }, text: 'x' } }], { requiredRevisionId: revisionId })).status).toBe(400)
    expect((await write([{ insertText: { location: { index: 1 }, text: 'x' } }], { targetRevisionId: (await get()).revisionId })).status).toBe(200)
    expect(await words()).toBe('xOffer\nThe price is 9,400 EUR.\nOne!!\nTwo\n')
    await order('type_in_document', { document: id, text: '?', at: 'One', before: 'reads', times: 1 })
    expect((await get()).revisionId).toBe((await get()).revisionId)
    expect(await words()).toContain('One?!!')
  })

  it('makes a revision too old for both ways to name it, when a test wants it', async () => {
    await order('docs_answer', { too_old: 3 })
    for (const name of ['requiredRevisionId', 'targetRevisionId']) expect((await write([{ insertText: { location: { index: 1 }, text: 'x' } }], { [name]: (await get()).revisionId })).body.error).toMatchObject({ code: 400, status: 'FAILED_PRECONDITION' })
    // A revision of before the document got another content is too far behind
    const { revisionId } = await get()
    await order('docs_answer', { too_old: 0 })
    await order('change_file', { file: id, text: 'New' })
    expect((await message(write([{ insertText: { location: { index: 1 }, text: 'x' } }], { targetRevisionId: revisionId })))[1]).toContain('too far behind')
  })
})

describe('comments', () => {
  it('stand at a place, move with it, are answered, settled and opened again', async () => {
    const range = await at('9,400 EUR')
    const revision = (await get()).revisionId
    const { commentThread: made } = (await write([{ insertComment: { content: 'Is this with tax?', range } }])).body.replies[0].insertComment
    expect(made).toMatchObject({ plainTextQuote: '9,400 EUR', status: 'OPEN', headPost: { content: 'Is this with tax?', author: { me: true } } })
    await write([{ insertText: { location: { index: 1 }, text: 'New ' } }])
    expect((await write([{ addCommentReply: { commentId: made.commentId, post: { content: 'No <b>' } } }], undefined, eddie)).body).toMatchObject({ commentUpdateState: 'ALL_SAVED', replies: [{ addCommentReply: { post: { content: 'No <b>', contentHtml: 'No &#60;b&#62;', author: { me: true } } } }] })
    const seen = await get()
    expect(revision).not.toBe(seen.revisionId)
    expect(seen.comments).toMatchObject([{ commentId: made.commentId, anchorId: made.anchorId, status: 'OPEN', replies: [{ content: 'No <b>' }] }])
    expect(seen.comments[0].replies[0].author.me).toBeUndefined()
    expect(seen.tabs[0].documentTab.commentAnchors).toEqual({ [made.anchorId]: { anchorId: made.anchorId, ranges: [{ startIndex: range.startIndex + 4, endIndex: range.endIndex + 4, tabId: 't.0' }] } })
    await write([{ addCommentReply: { commentId: made.commentId, post: { commentAction: 'RESOLVE' } } }])
    expect((await get()).comments[0].status).toBe('RESOLVED')
    await write([{ addCommentReply: { commentId: made.commentId, post: { commentAction: 'REOPEN', content: 'Not yet' } } }])
    expect((await get()).comments[0].status).toBe('OPEN')
    expect((await message(write([{ deleteComment: { commentId: made.commentId } }], undefined, eddie)))[1]).toContain('Only the author')
    expect((await write([{ deleteComment: { commentId: made.commentId } }])).status).toBe(200)
    expect((await get()).comments).toBeUndefined()
  })

  it('are only shown with the tabs and the suggestions, and not to somebody who only reads', async () => {
    await order('change_document', { document: id, by: 'mia', requests: [{ insertComment: { content: 'x', range: { startIndex: 1, endIndex: 3 } } }] })
    expect((await get('?includeTabsContent=true')).comments).toBeUndefined()
    expect((await get('?commentsViewMode=COMMENTS_VIEW_MODE_INCLUDED&suggestionsViewMode=SUGGESTIONS_INLINE&fields=tabs,comments')).comments).toHaveLength(1)
    for (const query of ['commentsViewMode=COMMENTS_VIEW_MODE_INCLUDED&suggestionsViewMode=SUGGESTIONS_INLINE', 'includeTabsContent=true&commentsViewMode=COMMENTS_VIEW_MODE_INCLUDED', 'includeTabsContent=true&commentsViewMode=COMMENTS_VIEW_MODE_DEFAULT_FOR_CURRENT_ACCESS&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS', 'includeTabsContent=true&commentsViewMode=ALL']) expect((await call(mia, 'GET', `${V1}/${id}?${query}`)).status).toBe(400)
    await order('share_file', { file: id, with: 'eddie', role: 'reader' })
    expect((await get(undefined, eddie)).comments).toBeUndefined()
    expect(await refusal(write([{ insertComment: { content: 'x', range: { startIndex: 1, endIndex: 3 } } }], undefined, eddie))).toEqual([403, 'PERMISSION_DENIED'])
  })

  it('are refused without words, with too many, and at a place that is not there', async () => {
    const range = { startIndex: 1, endIndex: 3 }
    const comment = async (given: Record<string, unknown>) => (await message(write([{ insertComment: { content: 'x', range, ...given } }])))[1]
    expect(await comment({ content: ' ' })).toContain('must not be empty')
    expect(await comment({ content: 'x'.repeat(2049) })).toContain('2048')
    expect(await comment({ range: { startIndex: 1, endIndex: 9999 } })).toContain('less than the end index')
    expect(await comment({ assigneeEmailAddress: 'nobody' })).toContain('email address')
    expect((await message(write([{ addCommentReply: { commentId: 'x', post: { content: 'y' } } }])))[1]).toContain('was not found')
    await order('docs_answer', { comments_fail: 1 })
    expect((await write([{ insertComment: { content: 'x', range } }])).body).toMatchObject({ replies: [{}], commentUpdateState: 'ALL_FAILED_UNKNOWN_REASON' })
    expect((await get()).comments).toBeUndefined()
  })
})

describe('suggestions', () => {
  const suggest = async (access = mia) => {
    const price = await at('9,400')
    return (await write([{ insertText: { location: { index: price.endIndex }, text: '9,900' } }, { deleteContentRange: { range: price } }], { writeMode: 'SUGGEST' }, access)).body
  }
  it('change nothing until somebody takes them over', async () => {
    const got = await suggest(eddie)
    // Bun writes the matchers into what it compares
    expect(structuredClone(got)).toMatchObject({ replies: [{}, {}], commentUpdateState: 'ALL_SAVED', suggestionResponses: [{ createdSuggestionIds: [expect.any(String)] }, { updatedSummarySuggestionIds: [expect.any(String)] }] })
    const suggestionId = got.suggestionResponses[0].createdSuggestionIds[0]
    const line = (await body())[2].paragraph.elements.map(({ textRun }: any) => [textRun.content, textRun.suggestedInsertionIds, textRun.suggestedDeletionIds])
    expect(line).toEqual([['The price is ', undefined, undefined], ['9,400', undefined, [suggestionId]], ['9,900', [suggestionId], undefined], [' EUR.\n', undefined, undefined]])
    expect((await get()).suggestions).toMatchObject([{ suggestionId, status: 'OPEN', summaryText: 'Add: “9,900”, Delete: “9,400”', headPost: { author: { displayName: expect.any(String) } } }])
    const shown = async (view: string) => (await body(`?includeTabsContent=true&suggestionsViewMode=${view}`))[2].paragraph.elements.map(({ textRun }: any) => textRun.content).join('')
    expect([await shown('PREVIEW_WITHOUT_SUGGESTIONS'), await shown('PREVIEW_SUGGESTIONS_ACCEPTED')]).toEqual(['The price is 9,400 EUR.\n', 'The price is 9,900 EUR.\n'])
    // A file of it does not hold what was only suggested
    expect((await call(mia, 'GET', `www.googleapis.com/drive/v3/files/${id}/export?mimeType=text/plain`)).text).toContain('The price is 9,400 EUR.')
    expect(await refusal(write([{ acceptSuggestion: { suggestionId } }], undefined, eddie))).toEqual([403, 'PERMISSION_DENIED'])
    expect(await refusal(write([{ deleteSuggestion: { suggestionId } }]))).toEqual([403, 'PERMISSION_DENIED'])
    expect((await write([{ acceptSuggestion: { suggestionId } }])).status).toBe(200)
    expect(await words()).toContain('The price is 9,900 EUR.\n')
    expect((await get()).suggestions).toMatchObject([{ status: 'ACCEPTED', replies: [{ suggestionAction: 'ACCEPT' }] }])
  })

  it('go away when they are refused or taken back, also a look', async () => {
    const first = (await suggest(eddie)).suggestionResponses[0].createdSuggestionIds[0]
    await write([{ rejectSuggestion: { suggestionId: first } }])
    expect(await words()).toContain('9,400 EUR')
    const one = await at('One')
    const { suggestionResponses } = (await write([{ updateTextStyle: { range: one, textStyle: { bold: true }, fields: 'bold' } }], { writeMode: 'SUGGEST' })).body
    const [suggestionId] = suggestionResponses[0].createdSuggestionIds
    expect((await body()).flatMap(block => block.paragraph?.elements ?? []).find((e: any) => e.textRun?.content === 'One').textRun).toMatchObject({ textStyle: {}, suggestedTextStyleChanges: { [suggestionId]: { textStyle: { bold: true }, textStyleSuggestionState: { boldSuggested: true } } } })
    await write([{ deleteSuggestion: { suggestionId } }])
    expect((await get()).suggestions).toHaveLength(1)
    expect((await message(write([{ deleteSuggestion: { suggestionId } }])))[1]).toContain('was not found')
  })

  it('are not made of what Google does not take as one', async () => {
    expect(await message(write([{ createNamedRange: { name: 'x', range: { startIndex: 1, endIndex: 2 } } }], { writeMode: 'SUGGEST' }))).toEqual([400, 'Invalid requests[0].createNamedRange: This request is not supported in suggest mode.'])
    expect((await message(write([{ deleteContentRange: { range: { startIndex: 1, endIndex: 9999 } } }], { writeMode: 'SUGGEST' })))[0]).toBe(400)
  })
})

describe('what is no text', () => {
  it('is a note at the foot with a text of its own', async () => {
    const { footnoteId } = (await write([{ createFootnote: { location: { index: (await at('One')).endIndex } } }])).body.replies[0].createFootnote
    const { documentTab } = (await get()).tabs[0]
    expect(documentTab.footnotes[footnoteId].content[0].paragraph.elements[0].textRun.content).toBe(' \n')
    expect(documentTab.body.content[3].paragraph.elements).toMatchObject([{ textRun: { content: 'One' } }, { footnoteReference: { footnoteId, footnoteNumber: '1' } }, { textRun: { content: '\n' } }])
    await write([{ insertText: { location: { index: 1, segmentId: footnoteId }, text: 'See below' } }])
    expect(await words()).toContain('Two\n See below\n')
    for (const segmentId of [footnoteId, (await write([{ createHeader: { type: 'DEFAULT' } }])).body.replies[0].createHeader.headerId]) expect((await message(write([{ createFootnote: { location: { index: 0, segmentId } } }])))[1]).toContain('only be inserted in the body')
  })

  it('is a picture, whose address Google has for 30 minutes', async () => {
    await order('put_in_document', { document: id, what: 'picture', at: 'One', words: 'The chair', base64: png(300, 200) })
    const { documentTab } = (await get()).tabs[0]
    const [{ objectId, inlineObjectProperties: { embeddedObject } }] = Object.values(documentTab.inlineObjects) as any[]
    expect(embeddedObject).toMatchObject({ title: 'The chair', size: { width: { magnitude: 225 }, height: { magnitude: 150 } } })
    const uri = embeddedObject.imageProperties.contentUri
    const picture = await fetch(uri)
    expect([picture.status, picture.headers.get('content-type'), Buffer.from(await picture.arrayBuffer()).toString('base64')]).toEqual([200, 'image/png', png(300, 200)])
    const [reply] = (await write([{ insertInlineImage: { uri, location: { index: 1 }, objectSize: { width: { magnitude: 100, unit: 'PT' } } } }])).body.replies
    expect((await get()).tabs[0].documentTab.inlineObjects[reply.insertInlineImage.objectId].inlineObjectProperties.embeddedObject.size.height.magnitude).toBeCloseTo(66.67, 1)
    expect((await write([{ replaceImage: { imageObjectId: objectId, uri, imageReplaceMethod: 'CENTER_CROP' } }])).status).toBe(200)
    expect((await message(write([{ replaceImage: { imageObjectId: 'kix.no', uri } }])))[1]).toContain('does not exist')
    for (const wrong of [uri.replace(/key=.*/, 'key=1'), 'http://127.0.0.1/x.png']) expect((await message(write([{ insertInlineImage: { uri: wrong, location: { index: 1 } } }])))[1]).toContain('problem retrieving the image')
    expect((await fetch(uri.replace(/key=.*/, 'key=1'))).status).toBe(404)
  })

  it('is a drawing without an address, a person, a date, a file, a line and a formula', async () => {
    for (const [what, given] of [['drawing', 'A plan'], ['person', 'Kim Example'], ['date', '2027-01-31'], ['file', 'The terms'], ['line', ''], ['formula', '']]) await order('put_in_document', { document: id, what, at: 'end', words: given })
    const elements = (await body()).at(-1).paragraph.elements as any[]
    expect(elements.slice(1, -1).map(({ startIndex: _s, endIndex: _e, ...one }) => Object.keys(one)[0])).toEqual(['inlineObjectElement', 'person', 'dateElement', 'richLink', 'horizontalRule', 'equation'])
    const { inlineObjects } = (await get()).tabs[0].documentTab
    const drawing = (Object.values(inlineObjects)[0] as any)
    expect(drawing.inlineObjectProperties.embeddedObject).toMatchObject({ title: 'A plan', embeddedDrawingProperties: {} })
    expect((await message(write([{ replaceImage: { imageObjectId: drawing.objectId, uri: 'https://acme.test/x.png' } }])))[1]).toContain('is not an image')
  })

  it('is a header that somebody takes away again', async () => {
    const { headerId } = (await write([{ createHeader: { type: 'DEFAULT' } }])).body.replies[0].createHeader
    expect((await write([{ deleteHeader: { headerId } }])).status).toBe(200)
    expect((await get()).tabs[0].documentTab.headers).toBeUndefined()
    expect((await message(write([{ deleteFooter: { footerId: headerId } }])))[1]).toContain('does not exist')
  })
})

it('tables keep the looks of cells, rows and columns, and give them to new ones', async () => {
  await make('| A | B |\n| --- | --- |\n| a | b |')
  const table = async () => (await body()).find(block => block.table)
  const { startIndex: index } = await table()
  const tableStartLocation = { index }
  const cells = (rowIndex: number, columnIndex: number, rowSpan: number, columnSpan: number) => ({ tableRange: { tableCellLocation: { tableStartLocation, rowIndex, columnIndex }, rowSpan, columnSpan } })
  const grey = { color: { rgbColor: { red: 0.9, green: 0.9, blue: 0.9 } } }
  expect((await write([
    { updateTableCellStyle: { ...cells(0, 0, 1, 2), tableCellStyle: { backgroundColor: grey }, fields: 'backgroundColor' } },
    { pinTableHeaderRows: { tableStartLocation, pinnedHeaderRowsCount: 1 } },
    { updateTableColumnProperties: { tableStartLocation, columnIndices: [1], tableColumnProperties: { widthType: 'FIXED_WIDTH', width: { magnitude: 90, unit: 'PT' } }, fields: 'width,widthType' } },
    { updateTableRowStyle: { tableStartLocation, rowIndices: [1], tableRowStyle: { minRowHeight: { magnitude: 30, unit: 'PT' } }, fields: 'minRowHeight' } },
    { insertTableRow: { tableCellLocation: { tableStartLocation, rowIndex: 1, columnIndex: 0 }, insertBelow: true } },
    { insertTableColumn: { tableCellLocation: { tableStartLocation, rowIndex: 0, columnIndex: 1 }, insertRight: true } },
  ])).status).toBe(200)
  const { table: shown } = await table()
  expect(shown.tableRows.map((row: any) => [row.tableRowStyle.tableHeader, row.tableRowStyle.minRowHeight.magnitude, row.tableCells.map((cell: any) => cell.tableCellStyle.backgroundColor !== undefined)])).toEqual([[true, undefined, [true, true, true]], [undefined, 30, [false, false, false]], [undefined, 30, [false, false, false]]])
  expect(shown.tableStyle.tableColumnProperties).toEqual([{ widthType: 'EVENLY_DISTRIBUTED' }, { widthType: 'FIXED_WIDTH', width: { magnitude: 90, unit: 'PT' } }, { widthType: 'FIXED_WIDTH', width: { magnitude: 90, unit: 'PT' } }])
  expect((await write([{ mergeTableCells: cells(1, 0, 1, 2) }, { deleteTableColumn: { tableCellLocation: { tableStartLocation, rowIndex: 0, columnIndex: 2 } } }])).status).toBe(200)
  const merged = (await table()).table
  expect(merged.tableRows[1].tableCells.map((cell: any) => [cell.tableCellStyle.columnSpan, cell.content.flatMap((b: any) => b.paragraph.elements.map((e: any) => e.textRun.content)).join('')])).toEqual([[2, 'a\nb\n'], [1, '\n']])
  expect(merged.tableStyle.tableColumnProperties).toHaveLength(2)
  expect((await message(write([{ updateTableColumnProperties: { tableStartLocation, tableColumnProperties: { width: { magnitude: 2, unit: 'PT' } }, fields: 'width' } }])))[1]).toContain('at least 5 points')
})
