/** The documents of the made-up Google Workspace (BAS-3, #1982). What Google says of them is named in `infra/dev/fake-apps/google/docs.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { googleOf, refusal } from './google-help.ts'
import { notRefused, type Wrong } from './help.ts'

let apps: FakeApps
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
})
afterAll(() => apps.stop())
const { asPerson, asService, call } = googleOf(() => apps)
let mia = ''
let id = ''
const TEMPLATE = `# Offer {{number}}

Dear {{customer}}, **thank you** for your *order* of {{date}}.

- First {{item}}
- Second
  - Below

| Item | Price |
| --- | --- |
| {{item}} | {{price}} |

See [the terms](https://acme.test/terms) of {{Customer}}.`
beforeEach(async () => {
  apps.reset()
  mia = await asPerson('mia', 'documents', 'drive')
  id = (await order('file', { in: 'mia', name: 'Offer', type: 'document', text: TEMPLATE })).id
})
const order = (command: string, input: Record<string, unknown>) => apps.do('google', command, input)
const V1 = 'docs.googleapis.com/v1/documents'
const FILES = 'www.googleapis.com/drive/v3/files'
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const get = async (file = id, query = '', access = mia) => (await call(access, 'GET', `${V1}/${file}${query}`)).body
const make = async (text: string, name = 'Made') => (id = (await order('file', { in: 'mia', name, type: 'document', text })).id)
const batch = (...requests: unknown[]) => call(mia, 'POST', `${V1}/${id}:batchUpdate`, { requests })
const message = async (got: ReturnType<typeof call>) => {
  const { status, body } = await got
  return [status, body.error?.status, body.error?.message]
}
const refusedAs = async (words: string, ...requests: unknown[]) => {
  const before = (await get()).revisionId
  const [status, state, text] = await message(batch(...requests))
  expect([status, state]).toEqual([400, 'INVALID_ARGUMENT'])
  expect(text).toContain(words)
  expect((await get()).revisionId).toBe(before)
}
/** All that is written there, with the signs of its tables left out. */
const words = async (file = id): Promise<string> => (await apps.state('google') as any).documents.find((d: any) => d.id === file).text
const exported = async (type: string, file = id) => call(mia, 'GET', `${FILES}/${file}/export?mimeType=${encodeURIComponent(type)}`)
const replace = (text: string, by: string, more: Record<string, unknown> = {}) => ({ replaceAllText: { containsText: { text, matchCase: true }, replaceText: by, ...more } })
/** Every element of a document with its places, as `[start, end, what]`. */
const placesOf = (content: any[]): unknown[] => content.flatMap(block => {
  const at = [block.startIndex ?? 0, block.endIndex]
  if (block.sectionBreak) return [[...at, 'section']]
  if (block.table) return [[...at, 'table'], ...block.table.tableRows.flatMap((row: any) => [[row.startIndex, row.endIndex, 'row'], ...row.tableCells.flatMap((cell: any) => [[cell.startIndex, cell.endIndex, 'cell'], ...placesOf(cell.content)])])]
  return block.paragraph.elements.map((e: any) => [e.startIndex ?? 0, e.endIndex, e.textRun ? e.textRun.content : 'break'])
})
const places = async () => placesOf((await get()).body.content)

describe('a document from a template', () => {
  it('is a copy whose places are filled, in one batch', async () => {
    const copy = (await call(mia, 'POST', `${FILES}/${id}/copy`, { name: 'Offer 17' })).body.id
    const got = await call(mia, 'POST', `${V1}/${copy}:batchUpdate`, { requests: [replace('{{number}}', '17'), replace('{{customer}}', 'Fabrikam'), replace('{{item}}', 'Chair'), replace('{{price}}', '12.50 €'), replace('{{nothing}}', 'x')] })
    // The reply to a place that is not in the document is an empty record, and no error
    expect(got.body).toMatchObject({ documentId: copy, replies: [{ replaceAllText: { occurrencesChanged: 1 } }, { replaceAllText: { occurrencesChanged: 1 } }, { replaceAllText: { occurrencesChanged: 2 } }, { replaceAllText: { occurrencesChanged: 1 } }, { replaceAllText: {} }] })
    expect(got.body.replies[4].replaceAllText).toEqual({})
    expect(got.body.writeControl.requiredRevisionId).toBe((await get(copy)).revisionId)
    expect(await words(copy)).toBe('Offer 17\nDear Fabrikam, thank you for your order of {{date}}.\nFirst Chair\nSecond\nBelow\nItem\nPrice\nChair\n12.50 €\nSee the terms of {{Customer}}.\n')
    // The template is as it was
    expect(await words()).toContain('Dear {{customer}}')
    expect((await call(mia, 'POST', `${V1}/${copy}:batchUpdate`, { requests: [replace('{{CUSTOMER}}', 'x', { containsText: { text: '{{CUSTOMER}}' } })] })).body.replies).toEqual([{ replaceAllText: { occurrencesChanged: 1 } }])
  })

  it('keeps the look of what was replaced, also where the look changes within the place', async () => {
    await make('Pay **{{amo**unt}} now')
    await batch(replace('{{amount}}', '10 €'))
    expect((await get()).body.content[1].paragraph.elements.map((e: any) => [e.textRun.content, e.textRun.textStyle])).toEqual([['Pay ', {}], ['10 €', { bold: true }], [' now\n', {}]])
  })

  it('fills headers, footers and all tabs, and lines become paragraphs', async () => {
    const [{ createHeader: { headerId } }, { createFooter: { footerId } }, { addDocumentTab: { tabProperties: tab } }] = (await batch({ createHeader: { type: 'DEFAULT' } }, { createFooter: { type: 'DEFAULT' } }, { addDocumentTab: { tabProperties: { title: 'More' } } })).body.replies
    await batch({ insertText: { location: { segmentId: headerId, index: 0 }, text: 'A {{date}}' } }, { insertText: { endOfSegmentLocation: { segmentId: footerId }, text: 'B {{date}}' } }, { insertText: { location: { tabId: tab.tabId, index: 1 }, text: 'C {{date}}' } })
    expect((await batch(replace('{{date}}', '1.\n2.', { tabsCriteria: { tabIds: [tab.tabId] } }))).body.replies).toEqual([{ replaceAllText: { occurrencesChanged: 1 } }])
    expect((await batch(replace('{{date}}', '3.'))).body.replies).toEqual([{ replaceAllText: { occurrencesChanged: 3 } }])
    const all = await get(id, '?includeTabsContent=true')
    expect(all.body).toBeUndefined()
    expect(all.tabs.map((t: any) => [t.tabProperties.title, t.tabProperties.index, t.tabProperties.tabId])).toEqual([['Tab 1', 0, 't.0'], ['More', 1, tab.tabId]])
    expect(placesOf(all.tabs[1].documentTab.body.content)).toEqual([[0, 1, 'section'], [1, 6, 'C 1.\n'], [6, 9, '2.\n']])
    expect(placesOf(all.tabs[0].documentTab.headers[headerId].content)).toEqual([[0, 5, 'A 3.\n']])
    expect(all.tabs[0].documentTab.documentStyle).toMatchObject({ defaultHeaderId: headerId, defaultFooterId: footerId })
    // Without the parameter there is the first tab, in the document itself, and no word about the other
    const old = await get()
    expect(old.tabs).toBeUndefined()
    expect(JSON.stringify(old)).not.toContain('C 1.')
    expect(old.headers[headerId].headerId).toBe(headerId)
  })

  it('is filled by the names of its ranges too', async () => {
    await make('Dear X, hello X')
    const [{ createNamedRange: { namedRangeId } }] = (await batch({ createNamedRange: { name: 'who', range: { startIndex: 6, endIndex: 7 } } }, { createNamedRange: { name: 'who', range: { startIndex: 15, endIndex: 16 } } })).body.replies
    await batch({ insertText: { location: { index: 1 }, text: 'Oh: ' } }, { replaceNamedRangeContent: { namedRangeName: 'who', text: 'Carla' } })
    expect(await words()).toBe('Oh: Dear Carla, hello Carla\n')
    expect((await get()).namedRanges.who.namedRanges.map((r: any) => r.ranges)).toEqual([[{ startIndex: 10, endIndex: 15, tabId: 't.0' }], [{ startIndex: 23, endIndex: 28, tabId: 't.0' }]])
    await batch({ replaceNamedRangeContent: { namedRangeId, text: 'Otto' } }, { replaceNamedRangeContent: { namedRangeName: 'nobody', text: 'x' } }, { deleteNamedRange: { name: 'who' } })
    expect(await words()).toBe('Oh: Dear Otto, hello Carla\n')
    expect((await get()).namedRanges).toBeUndefined()
    await refusedAs('does not exist', { replaceNamedRangeContent: { namedRangeId, text: 'x' } })
  })
})

describe('the places of a document', () => {
  it('count as Google counts them: the break at the start, tables and their cells', async () => {
    await make('ab😀\n\nc')
    expect(await places()).toEqual([[0, 1, 'section'], [1, 6, 'ab😀\n'], [6, 8, 'c\n']])
    await batch({ insertTable: { rows: 2, columns: 2, location: { index: 6 } } })
    expect(await places()).toEqual([[0, 1, 'section'], [1, 6, 'ab😀\n'], [6, 7, '\n'], [7, 19, 'table'], [8, 13, 'row'], [9, 11, 'cell'], [10, 11, '\n'], [11, 13, 'cell'], [12, 13, '\n'], [13, 18, 'row'], [14, 16, 'cell'], [15, 16, '\n'], [16, 18, 'cell'], [17, 18, '\n'], [19, 21, 'c\n']])
    expect((await get()).body.content[0].startIndex).toBeUndefined()
    // From the end to the beginning no place moves
    await batch(...[[17, 'd'], [15, 'c'], [12, 'b'], [10, 'a']].map(([index, text]) => ({ insertText: { location: { index }, text } })))
    await batch({ insertTableRow: { tableCellLocation: { tableStartLocation: { index: 7 }, rowIndex: 1, columnIndex: 0 }, insertBelow: true } }, { insertTableColumn: { tableCellLocation: { tableStartLocation: { index: 7 }, rowIndex: 0, columnIndex: 0 } } })
    const { table } = (await get()).body.content[3]
    expect([table.rows, table.columns, table.tableRows.map((r: any) => r.tableCells.map((cell: any) => cell.content[0].paragraph.elements[0].textRun.content.trim()))]).toEqual([3, 3, [['', 'a', 'b'], ['', 'c', 'd'], ['', '', '']]])
    const at = (rowIndex: number, columnIndex: number) => ({ tableCellLocation: { tableStartLocation: { index: 7 }, rowIndex, columnIndex } })
    await batch({ deleteTableRow: at(0, 0) }, { deleteTableColumn: at(0, 1) })
    expect((await exported('text/markdown')).text).toContain('|  | d |\n| :---- | :---- |\n|  |  |')
    await batch({ deleteTableRow: at(0, 0) }, { deleteTableRow: at(0, 0) })
    expect((await places()).at(-1)).toEqual([7, 9, 'c\n'])
  })

  it('that are none are refused, and then nothing of the batch is done', async () => {
    await make('One\n\n| a | b |\n| - | - |\n| c | d |\n\nTwo😀')
    const at = (index: number, segmentId?: string) => ({ insertText: { location: { index, ...(segmentId ? { segmentId } : {}) }, text: 'x' } })
    const cut = (startIndex: number, endIndex: number) => ({ deleteContentRange: { range: { startIndex, endIndex } } })
    const all = await places() as [number, number, string][]
    const table = all.find(([, , what]) => what === 'table')!
    const end = all.at(-1)![1]
    await refusedAs(`Invalid requests[1].insertText: Index ${end + 1} must be less than the end index of the referenced segment, ${end + 1}.`, at(1), at(end + 1))
    await refusedAs('Invalid requests[0].insertText: The insertion index must be inside the bounds of an existing paragraph.', at(0))
    await refusedAs('must be inside the bounds of an existing paragraph', at(table[0]))
    await refusedAs(`Index ${end} must be less than the end index of the referenced segment, ${end}.`, at(end))
    await refusedAs('grapheme cluster', at(end - 2))
    await refusedAs('Segment with ID kix.x was not found.', at(0, 'kix.x'))
    await refusedAs('The range should not be empty.', cut(2, 2))
    await refusedAs('The range cannot include the newline character at the end of the segment.', cut(end - 5, end))
    await refusedAs('Invalid deletion range', cut(0, 2))
    await refusedAs('Invalid deletion range', cut(table[0] - 1, table[0]))
    await refusedAs('Invalid deletion range', cut(table[0], table[0] + 4))
    await refusedAs('Invalid deletion range', cut(table[1] - 4, table[1] + 1))
    // The whole of a table goes, and so does what stands in one cell
    expect((await batch(cut(table[0] + 3, table[0] + 4))).status).toBe(200)
    expect((await batch(cut(table[0] - 1, table[1] - 1))).status).toBe(200)
    expect(await words()).toBe('OneTwo😀\n')
  })

  it('may be asked for with one look, a list or a heading', async () => {
    await make('Head\n\none\ntwo')
    const span = (startIndex: number, endIndex: number) => ({ range: { startIndex, endIndex } })
    await batch(
      { insertText: { location: { index: 6 }, text: '\tin\nout\n' } },
      { updateParagraphStyle: { ...span(1, 2), paragraphStyle: { namedStyleType: 'HEADING_2', alignment: 'CENTER' }, fields: 'namedStyleType,alignment' } },
      { updateTextStyle: { ...span(1, 3), textStyle: { bold: true, italic: true }, fields: 'bold' } },
      { updateTextStyle: { ...span(3, 5), textStyle: { link: { url: 'https://acme.test' } }, fields: 'link' } },
      { createParagraphBullets: { ...span(6, 12), bulletPreset: 'NUMBERED_DECIMAL_ALPHA_ROMAN' } },
    )
    const got = await get()
    const [, head, first, second, third] = got.body.content
    expect(head.paragraph.paragraphStyle).toMatchObject({ namedStyleType: 'HEADING_2', alignment: 'CENTER', headingId: expect.stringMatching(/^h\./) })
    expect(head.paragraph.elements.map((e: any) => e.textRun)).toMatchObject([{ content: 'He', textStyle: { bold: true } }, { content: 'ad', textStyle: { link: { url: 'https://acme.test' }, underline: true } }, { content: '\n' }])
    // The tabs that say how deep an entry is are gone
    expect([first, second].map(p => [p.paragraph.elements[0].textRun.content, p.paragraph.bullet.nestingLevel, p.paragraph.bullet.listId in got.lists])).toEqual([['in\n', 1, true], ['out\n', undefined, true]])
    expect(third.paragraph.bullet).toBeUndefined()
    await batch({ deleteParagraphBullets: span(6, 7) }, { insertPageBreak: { location: { index: 6 } } })
    expect((await places()).slice(4, 6)).toEqual([[6, 7, 'break'], [7, 8, '\n']])
    await refusedAs('A bullet preset is needed.', { createParagraphBullets: span(1, 2) })
    await refusedAs('At least one field must be listed', { updateTextStyle: { ...span(1, 2), textStyle: { bold: true } } })
    await refusedAs('Invalid field: colour', { updateTextStyle: { ...span(1, 2), textStyle: { bold: true }, fields: 'colour' } })
    await refusedAs('namedStyleType', { updateParagraphStyle: { ...span(1, 2), paragraphStyle: { namedStyleType: 'BIG' }, fields: '*' } })
  })
})

describe('requests', () => {
  it('are refused when Google does not know them, and named when the fake does not play them', async () => {
    await refusedAs('Unknown name "text" at \'requests[0].replaceAllText\'', { replaceAllText: { text: 'a', replaceText: 'b' } })
    await refusedAs('Unknown name "case" at \'requests[0].replaceAllText.containsText\'', { replaceAllText: { containsText: { text: 'a', case: true }, replaceText: 'b' } })
    await refusedAs('Must specify at least one request.')
    await refusedAs('No request set', {})
    await refusedAs('No request set', { ...replace('a', 'b'), deleteTab: { tabId: 't.0' } })
    await refusedAs('the made-up Docs does not play it', { insertPerson: { personProperties: { email: 'kim@acme.test' }, location: { index: 1 } } })
    await refusedAs('must not be empty', replace('', 'x'))
    await refusedAs('The tab with ID t.9 does not exist', replace('a', 'b', { tabsCriteria: { tabIds: ['t.9'] } }))
    await refusedAs('at least one tab', { deleteTab: { tabId: 't.0' } })
    await refusedAs('Invalid requests[1].createHeader: Default header already exists.', { createHeader: { type: 'DEFAULT' } }, { createHeader: { type: 'DEFAULT' } })
    // Control characters are taken out of a text
    await make('x')
    await batch({ insertText: { location: { index: 1 }, text: 'a\u0007\u0010b\uE000\r\nc' } })
    expect(await words()).toBe('ab\ncx\n')
  })

  it('that count on a revision are refused after somebody else changed the document', async () => {
    const before = (await get()).revisionId
    await order('change_file', { file: id, by: 'mia', text: 'New {{x}}' })
    const write = (writeControl: Record<string, unknown>, ...requests: unknown[]) => call(mia, 'POST', `${V1}/${id}:batchUpdate`, { requests, writeControl })
    expect((await message(write({ requiredRevisionId: before }, replace('{{x}}', 'y')))).slice(0, 2)).toEqual([400, 'FAILED_PRECONDITION'])
    expect(await words()).toBe('New {{x}}\n')
    expect((await write({ targetRevisionId: before }, { insertText: { location: { index: 1 }, text: 'x' } })).status).toBe(400)
    expect((await write({ targetRevisionId: before }, replace('{{x}}', 'y'))).status).toBe(200)
    expect((await write({ requiredRevisionId: (await get()).revisionId }, replace('y', 'z'))).status).toBe(200)
    expect((await write({ requiredRevisionId: before, targetRevisionId: before }, replace('y', 'z'))).status).toBe(400)
  })

  it('are made in the rights of the person, and with the scopes of the app', async () => {
    const otto = await asPerson('eddie', 'documents')
    expect(await refusal(call(otto, 'GET', `${V1}/${id}`))).toEqual([403, 'PERMISSION_DENIED'])
    expect(await refusal(call(otto, 'GET', `${V1}/nothing`))).toEqual([404, 'NOT_FOUND'])
    await order('share_file', { file: id, with: 'eddie', role: 'reader' })
    expect(await refusal(call(otto, 'GET', `${V1}/${id}?suggestionsViewMode=SUGGESTIONS_INLINE`))).toEqual([403, 'PERMISSION_DENIED'])
    expect((await get(id, '', otto)).suggestionsViewMode).toBe('PREVIEW_WITHOUT_SUGGESTIONS')
    await order('share_file', { file: id, with: 'eddie', role: 'commenter' })
    const seen = await get(id, '', otto)
    expect([seen.title, seen.revisionId, seen.suggestionsViewMode]).toEqual(['Offer', undefined, 'SUGGESTIONS_INLINE'])
    expect(await refusal(call(otto, 'POST', `${V1}/${id}:batchUpdate`, { requests: [replace('a', 'b')] }))).toEqual([403, 'PERMISSION_DENIED'])
    expect((await message(call(await asPerson('mia', 'documents.readonly'), 'POST', `${V1}/${id}:batchUpdate`, { requests: [replace('a', 'b')] })))[1]).toBe('PERMISSION_DENIED')
    // With drive.file: only what the app made itself
    const narrow = await asPerson('mia', 'drive.file')
    expect(await refusal(call(narrow, 'GET', `${V1}/${id}`))).toEqual([403, 'PERMISSION_DENIED'])
    const own = (await call(narrow, 'POST', V1, { title: 'Own' })).body.documentId
    expect((await call(narrow, 'GET', `${V1}/${own}`)).status).toBe(200)
    expect(await refusal(call(await asService(null, 'documents'), 'POST', V1, { title: 'x' }))).toEqual([403, 'PERMISSION_DENIED'])
    expect((await call(await asService('member@acme.test', 'documents'), 'POST', V1, { title: 'x' })).status).toBe(200)
    const word = (await order('file', { in: 'mia', name: 'a.docx', text: 'x' })).id
    expect((await message(call(mia, 'GET', `${V1}/${word}`))).slice(0, 2)).toEqual([400, 'FAILED_PRECONDITION'])
  })

  it('are 60 changes and 300 reads a minute for one person', async () => {
    const many = async (count: number, one: () => ReturnType<typeof call>) => (await Promise.all(Array.from({ length: count }, one))).filter(got => got.status !== 200)
    const late = await many(63, () => call(mia, 'POST', V1, { title: 'x' }))
    expect(late.length).toBeGreaterThanOrEqual(1)
    expect([late[0]!.status, late[0]!.body.error.status, late[0]!.headers.get('retry-after')]).toEqual([429, 'RESOURCE_EXHAUSTED', null])
    expect(await many(100, () => call(mia, 'GET', `${V1}/${id}?fields=title`))).toEqual([])
  })
})

describe('a new document', () => {
  it('has the title and nothing else of the request', async () => {
    const made = (await call(mia, 'POST', V1, { title: 'Notes', body: { content: [{ paragraph: {} }] } })).body
    expect(made).toMatchObject({ title: 'Notes', body: { content: [{ endIndex: 1 }, { startIndex: 1, endIndex: 2 }] } })
    expect((await call(mia, 'GET', `${FILES}/${made.documentId}?fields=name,mimeType,parents`)).body).toMatchObject({ name: 'Notes', mimeType: 'application/vnd.google-apps.document' })
    expect(await refusal(call(mia, 'POST', V1, { name: 'Notes' }))).toEqual([400, 'INVALID_ARGUMENT'])
    expect((await call(mia, 'POST', V1, {})).body.title).toBe('Untitled document')
  })
})

describe('files', () => {
  it('go out as text, Markdown, HTML and Word', async () => {
    const plain = (await exported('text/plain')).text
    // The byte order mark is taken away by whoever reads the answer as text
    expect(plain.split('\r\n')).toEqual(['Offer {{number}}', 'Dear {{customer}}, thank you for your order of {{date}}.', '* First {{item}}', '* Second', '   * Below', 'Item', 'Price', '{{item}}', '{{price}}', 'See the terms of {{Customer}}.'])
    expect((await exported('text/markdown')).text).toBe('# Offer {{number}}\n\nDear {{customer}}, **thank you** for your *order* of {{date}}.\n\n* First {{item}}\n* Second\n  * Below\n\n| Item | Price |\n| :---- | :---- |\n| {{item}} | {{price}} |\n\nSee [the terms](https://acme.test/terms) of {{Customer}}.\n')
    const html = (await exported('text/html')).text
    expect(html).toContain('<h1><span>Offer {{number}}</span></h1>')
    expect(html).toMatch(/<ul class="lst-[^"]+-0"><li><span>First {{item}}<\/span><\/li><li><span>Second<\/span><\/li><\/ul><ul class="lst-[^"]+-1"><li><span>Below<\/span><\/li><\/ul>/)
    expect(html).toContain('<table><tr><td><p><span>Item</span></p></td>')
    expect((await exported('application/pdf')).text).toMatch(/^%PDF-1\.4[^]*\(Offer {{number}}\) Tj[^]*%%EOF\n$/)
    expect(await refusal(exported('text/csv'))).toEqual([400, 'badRequest'])
  })

  it('of Word come back as they went out', async () => {
    const [{ createHeader: { headerId } }] = (await batch({ createHeader: { type: 'DEFAULT' } })).body.replies
    await batch({ insertText: { location: { segmentId: headerId, index: 0 }, text: 'Acme <Ltd> & "Co"' } }, { insertText: { location: { index: 1 }, text: 'A\tB\u000BC ' } })
    const got = await call(mia, 'GET', `${FILES}/${id}/export?mimeType=${encodeURIComponent(WORD)}`)
    const parts = unzipSync(got.bytes)
    expect(Object.keys(parts).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/header1.xml', 'word/numbering.xml', 'word/styles.xml'])
    expect(strFromU8(parts['word/document.xml']!)).toContain('<w:pStyle w:val="Heading1"/>')
    // A person uploads it, and the app makes a document of it by copying
    const file = (await order('file', { in: 'mia', name: 'Back.docx', base64: Buffer.from(got.bytes).toString('base64') })).id
    const back = (await call(mia, 'POST', `${FILES}/${file}/copy`, { name: 'Back', mimeType: 'application/vnd.google-apps.document' })).body.id
    expect(await words(back)).toBe(await words())
    expect((await exported('text/markdown', back)).text).toBe((await exported('text/markdown')).text)
    const no = (await order('file', { in: 'mia', name: 'No.docx', text: 'this is no zip' })).id
    expect((await call(mia, 'POST', `${FILES}/${no}/copy`, { mimeType: 'application/vnd.google-apps.document' })).status).toBe(400)
  })

  it('of text and Markdown become a document with the upload', async () => {
    const upload = (type: string, text: string) => call(mia, 'POST', 'www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', `--x\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ name: 'Up', mimeType: 'application/vnd.google-apps.document' })}\r\n--x\r\nContent-Type: ${type}\r\n\r\n${text}\r\n--x--`, { 'content-type': 'multipart/related; boundary=x' })
    expect(await words((await upload('text/plain', 'a **b**\r\n\r\nc')).body.id)).toBe('a **b**\n\nc\n')
    const marked = (await upload('text/markdown', '## H\n\none\ntwo  \nthree\n\n1. x\n2. y\n\n\\*no\\* a_b_c `code` ~~gone~~')).body.id
    expect(await words(marked)).toBe('H\none two\u000Bthree\nx\ny\n*no* a_b_c code gone\n')
    expect((await call(mia, 'GET', `${FILES}?q=${encodeURIComponent("fullText contains 'three'")}&fields=files(name)`)).body.files).toEqual([{ name: 'Up' }])
  })

  it('go out as OpenDocument, Rich Text and EPUB, with what stands in them', async () => {
    await make('# Äpfel & <Birnen> 🍏\n\nOne **bold** and *thin* [link](https://acme.test/a?b=1&c=2)\\\\{x}\n\n1. first\n   - below\n2. second\n\n| A | B |\n| --- | --- |\n| 1 | 2 |')
    const open = unzipSync((await exported('application/vnd.oasis.opendocument.text')).bytes)
    // What reads such a file wants to find its kind as the first one, not packed
    expect([Object.keys(open)[0], strFromU8(open.mimetype!)]).toEqual(['mimetype', 'application/vnd.oasis.opendocument.text'])
    const content = strFromU8(open['content.xml']!)
    expect(content).toContain('<text:h text:outline-level="1">Äpfel &#38; &#60;Birnen&#62; 🍏</text:h>')
    expect(content).toContain('<text:span text:style-name="B">bold</text:span>')
    expect(content).toContain('xlink:href="https://acme.test/a?b=1&#38;c=2"')
    expect(content.match(/<text:list /g)).toHaveLength(4)
    expect(content.match(/<table:table-cell/g)).toHaveLength(4)
    const rich = (await exported('application/rtf')).text
    expect(rich).toStartWith('{\\rtf1\\ansi')
    // Every sign beyond ASCII by its number, and the three signs of the format itself after a backslash
    expect(rich).toContain('\\u196?pfel & <Birnen> \\u-10180?\\u-8369?')
    expect(rich).toContain('{\\b bold}')
    expect(rich).toContain('\\{x\\}')
    expect((rich.match(/(?<!\\)\{/g) ?? []).length).toBe((rich.match(/(?<!\\)\}/g) ?? []).length)
    const book = unzipSync((await exported('application/epub+zip')).bytes)
    expect([Object.keys(book)[0], strFromU8(book.mimetype!)]).toEqual(['mimetype', 'application/epub+zip'])
    expect(strFromU8(book['text.xhtml']!)).toContain('<h1><span>Äpfel &#38; &#60;Birnen&#62; 🍏</span></h1>')
    expect(strFromU8(book['book.opf']!)).toContain('Made')
  })

  it('of Markdown with boxes become a list of boxes, and a list of points beside it stays one', async () => {
    await make('- [ ] open\n- [x] done\n  - [ ] below\n\n- point')
    const { body, lists } = await get()
    const kinds = body.content.filter((c: any) => c.paragraph?.bullet).map((c: any) => { const { listId, nestingLevel = 0 } = c.paragraph.bullet; return [c.paragraph.elements[0].textRun.content, lists[listId].listProperties.nestingLevels[nestingLevel].glyphType ?? lists[listId].listProperties.nestingLevels[nestingLevel].glyphSymbol] })
    expect(kinds.map(([text]: string[]) => text)).toEqual(['open\n', 'done\n', 'below\n', 'point\n'])
    // Google gives a box as a sign of which it says nothing, and never whether it is ticked
    expect(kinds.slice(0, 3).map(([, sign]: string[]) => sign)).toEqual(['GLYPH_TYPE_UNSPECIFIED', 'GLYPH_TYPE_UNSPECIFIED', 'GLYPH_TYPE_UNSPECIFIED'])
    expect(kinds[3][1]).toBe('●')
    expect(JSON.stringify(body)).not.toMatch(/\[x\]|ticked|checked/)
  })
})

it('a document of a million signs is filled in time, and one more is refused', async () => {
  await make('{{x}} and more words\n\n'.repeat(46_000))
  const began = Date.now()
  expect((await batch(replace('{{x}}', 'y'))).body.replies).toEqual([{ replaceAllText: { occurrencesChanged: 46_000 } }])
  expect(Date.now() - began).toBeLessThan(5000)
  await refusedAs('at most 1020000 characters', { insertText: { location: { index: 1 }, text: 'x'.repeat(300_000) } })
}, 30_000)

it('names what is wrong in a request, and changes nothing', async () => {
  const row = (what: string, request: unknown, says: string): Wrong => [what, () => batch(request), 400, says]
  const range = { startIndex: 1, endIndex: 5 }
  const properties = { title: 'Below' }
  const tab = async (parentTabId?: string) => (await batch({ addDocumentTab: { tabProperties: { title: 'x', ...(parentTabId ? { parentTabId } : {}) } } })).body.replies[0].addDocumentTab.tabProperties.tabId as string
  const third = await tab(await tab(await tab()))
  const before = (await get()).revisionId
  const table = (await get()).body.content.find((c: any) => c.table).startIndex
  expect(await notRefused([
    ['a flag that is none', () => call(mia, 'GET', `${V1}/${id}?includeTabsContent=yes`), 400, 'TYPE_BOOL'],
    ['a view that is not there', () => call(mia, 'GET', `${V1}/${id}?suggestionsViewMode=ALL`), 400, 'suggestions_view_mode'],
    ['a mode that is not there', () => call(mia, 'POST', `${V1}/${id}:batchUpdate`, { requests: [{ insertText: { location: { index: 1 }, text: 'x' } }], writeControl: { writeMode: 'ASK' } }), 400, 'write_mode'],
    ['two revisions', () => call(mia, 'POST', `${V1}/${id}:batchUpdate`, { requests: [{ insertText: { location: { index: 1 }, text: 'x' } }], writeControl: { requiredRevisionId: 'a', targetRevisionId: 'b' } }), 400, 'oneof'],
['a name in writeControl that is not there', () => call(mia, 'POST', `${V1}/${id}:batchUpdate`, { requests: [], writeControl: { revision: 'a' } }), 400, 'write_control'],
    row('a request that is a text', { insertText: 'x' }, "Invalid value at 'requests[0].insertText'"),
    row('no tab named', { replaceAllText: { containsText: { text: 'x' }, replaceText: 'y', tabsCriteria: { tabIds: [] } } }, 'at least one tab'),
    row('a pattern', { replaceAllText: { containsText: { text: 'x', searchByRegex: true }, replaceText: 'y' } }, 'does not search by a pattern'),
    row('no place', { insertText: { text: 'x' } }, 'insertion location must be specified'),
    row('two places', { insertText: { text: 'x', location: { index: 1 }, endOfSegmentLocation: {} } }, 'insertion location must be specified'),
    row('a place that is no number', { insertText: { text: 'x', location: { index: 'one' } } }, 'index is a whole number'),
    row('a text that is a number', { insertText: { text: 7, location: { index: 1 } } }, 'text is a text'),
    row('a place below 0', { insertText: { text: 'x', location: { index: -1 } } }, 'must be a number from 0'),
    row('a table where none is', { insertTableRow: { tableCellLocation: { tableStartLocation: { index: 1 }, rowIndex: 0, columnIndex: 0 } } }, 'there is no table at 1'),
    row('a cell that the table has not', { insertTableRow: { tableCellLocation: { tableStartLocation: { index: table }, rowIndex: 9, columnIndex: 0 } } }, 'there is no cell 9, 0'),
    row('no text', { insertText: { text: '', location: { index: 1 } } }, 'must not be empty'),
    row('no range', { deleteContentRange: {} }, 'A range is needed'),
    row('a range without an end', { deleteContentRange: { range: { startIndex: 1 } } }, 'end index'),
    row('no table', { insertTableRow: { tableCellLocation: { rowIndex: 0 } } }, 'tableStartLocation'),
    row('a table without rows', { insertTable: { rows: 0, columns: 2, location: { index: 1 } } }, 'at least one row'),
    row('a table with 21 columns', { insertTable: { rows: 1, columns: 21, location: { index: 1 } } }, '1 to 20 columns'),
    row('a page break in a table', { insertPageBreak: { location: { index: table + 3 } } }, 'not in a table'),
    row('a field that only Google writes', { updateParagraphStyle: { range, paragraphStyle: { headingId: 'h.1' }, fields: 'headingId' } }, 'read-only'),
    row('a named range without a name', { createNamedRange: { name: '', range } }, '1 to 256'),
    row('a named range with a long name', { createNamedRange: { name: 'x'.repeat(257), range } }, '1 to 256'),
    row('a named range past the end', { createNamedRange: { name: 'x', range: { startIndex: 1, endIndex: 100_000 } } }, 'must be less than the end index'),
    row('neither a name nor a number', { deleteNamedRange: {} }, 'Either the name or the ID'),
    row('both a name and a number', { deleteNamedRange: { name: 'x', namedRangeId: 'y' } }, 'Either the name or the ID'),
    row('a header of another kind', { createHeader: { type: 'FIRST_PAGE' } }, 'must be DEFAULT'),
    row('a tab in the fourth level', { addDocumentTab: { tabProperties: { ...properties, parentTabId: third } } }, 'up to three levels'),
    row('a tab at a place that is not there', { addDocumentTab: { tabProperties: { ...properties, index: 9 } } }, 'index of a tab'),
    row('a change of no tab', { updateDocumentTabProperties: { tabProperties: { title: 'x' }, fields: 'title' } }, 'ID of the tab is needed'),
    row('no tab to take away', { deleteTab: {} }, 'ID of the tab is needed'),
  ])).toEqual([])
  expect((await get()).revisionId).toBe(before)
})
