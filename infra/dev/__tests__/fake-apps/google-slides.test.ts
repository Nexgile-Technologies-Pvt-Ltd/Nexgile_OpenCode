/** The presentations of the made-up Google Workspace (BAS-3, #1982). What Google says of them is named in `infra/dev/fake-apps/google/slides.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { googleOf, refusal } from './google-help.ts'

let apps: FakeApps
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
})
afterAll(() => apps.stop())
const { asPerson, asService, call } = googleOf(() => apps)
let mia = ''
let id = ''
const TEMPLATE = `# Report {{month}}

{{customer}}

---

# Numbers

- Sales {{sales}}
  - of **{{customer}}**

| Item | {{month}} |
| --- | --- |
| Chair | {{logo}} |

Notes: Say {{month}} twice

---

{{logo}}`
beforeEach(async () => {
  apps.reset()
  mia = await asPerson('mia', 'presentations', 'drive')
  id = (await order('file', { in: 'mia', name: 'Report', type: 'presentation', text: TEMPLATE })).id
})
const order = (command: string, input: Record<string, unknown>) => apps.do('google', command, input)
const V1 = 'slides.googleapis.com/v1/presentations'
const FILES = 'www.googleapis.com/drive/v3/files'
const get = async (file = id, access = mia) => (await call(access, 'GET', `${V1}/${file}`)).body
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
const deck = async (file = id) => (await apps.state('google') as any).presentations.find((p: any) => p.id === file)
const texts = async (file = id) => (await deck(file)).slides.map((slide: any) => slide.texts)
const replace = (text: string, by: string, more: Record<string, unknown> = {}) => ({ replaceAllText: { containsText: { text, matchCase: true }, replaceText: by, ...more } })
const words = (element: any): string => (element.shape?.text?.textElements ?? []).map((e: any) => e.textRun?.content ?? '').join('')

describe('slides from a template', () => {
  it('are a copy whose places are filled: in shapes, in tables and in the notes', async () => {
    const copy = (await call(mia, 'POST', `${FILES}/${id}/copy`, { name: 'Report May' })).body.id
    const got = await call(mia, 'POST', `${V1}/${copy}:batchUpdate`, { requests: [replace('{{month}}', 'May'), replace('{{customer}}', 'Fabrikam'), replace('{{sales}}', '12'), replace('{{nothing}}', 'x')] })
    expect(got.body.replies).toEqual([{ replaceAllText: { occurrencesChanged: 3 } }, { replaceAllText: { occurrencesChanged: 2 } }, { replaceAllText: { occurrencesChanged: 1 } }, { replaceAllText: {} }])
    expect(await texts(copy)).toEqual([['Report May', 'Fabrikam'], ['Numbers', 'Sales 12\nof Fabrikam', 'Item', 'May', 'Chair', '{{logo}}'], ['{{logo}}']])
    expect((await deck(copy)).slides[1].notes).toBe('Say May twice')
    expect((await texts())[0]).toEqual(['Report {{month}}', '{{customer}}'])
    expect(got.body.writeControl.requiredRevisionId).toBe((await get(copy)).revisionId)
  })

  it('may be limited to some pages, and a place in a shape becomes a picture', async () => {
    const [first, second, third] = (await get()).slides
    expect((await batch(replace('{{month}}', 'May', { pageObjectIds: [first.objectId] }))).body.replies).toEqual([{ replaceAllText: { occurrencesChanged: 1 } }])
    const got = await batch({ replaceAllShapesWithImage: { containsText: { text: '{{LOGO}}' }, imageUrl: 'https://acme.test/logo.png' } })
    // The one in the table is no shape
    expect(got.body.replies).toEqual([{ replaceAllShapesWithImage: { occurrencesChanged: 1 } }])
    const pictures = (await get()).slides[2].pageElements.filter((e: any) => e.image)
    expect(pictures.map((e: any) => e.image.sourceUrl)).toEqual(['https://acme.test/logo.png'])
    expect((await apps.state('google') as any).pictures_fetched).toMatchObject([{ file: id, url: 'https://acme.test/logo.png' }])
    await refusedAs('publicly accessible', { createImage: { url: 'http://127.0.0.1/logo.png', elementProperties: { pageObjectId: second.objectId } } })
    await refusedAs('at most 2 kB', { createImage: { url: `https://acme.test/${'x'.repeat(2100)}`, elementProperties: { pageObjectId: second.objectId } } })
    // A batch that is refused fetched nothing
    await refusedAs('could not be found', { createImage: { url: 'https://acme.test/2.png', elementProperties: { pageObjectId: third.objectId } } }, { deleteObject: { objectId: 'nothing' } })
    expect((await apps.state('google') as any).pictures_fetched).toHaveLength(1)
    await refusedAs('The page (nowhere) could not be found', replace('a', 'b', { pageObjectIds: ['nowhere'] }))
  })
})

describe('what a presentation looks like', () => {
  it('for whoever reads it: pages, places for text, lists, tables', async () => {
    const got = await get()
    expect([got.presentationId, got.title, got.slides.length, got.masters.length, got.layouts.length, got.notesMaster.pageType]).toEqual([id, 'Report', 3, 1, 11, 'NOTES_MASTER'])
    const [title, body, table] = got.slides[1].pageElements
    expect([words(title), title.shape.placeholder.type, body.shape.placeholder.type, got.slides[1].slideProperties.layoutObjectId]).toEqual(['Numbers\n', 'TITLE', 'BODY', got.layouts.find((l: any) => l.layoutProperties.name === 'TITLE_AND_BODY').objectId])
    expect(body.shape.text.textElements.map((e: any) => [e.startIndex, e.endIndex, e.textRun?.content ?? e.paragraphMarker.bullet.nestingLevel ?? 'bullet'])).toEqual([[undefined, 16, 'bullet'], [undefined, 16, 'Sales {{sales}}\n'], [16, 32, 1], [16, 19, 'of '], [19, 32, '{{customer}}\n']])
    expect(body.shape.text.textElements.at(-1).textRun.style).toEqual({ bold: true })
    expect(table.table).toMatchObject({ rows: 2, columns: 2, tableRows: [{ tableCells: [{ location: {} }, { location: { columnIndex: 1 } }] }, { tableCells: [{ location: { rowIndex: 1 } }, {}] }] })
    expect((await call(mia, 'GET', `${V1}/${id}/pages/${got.slides[1].objectId}`)).body).toEqual(got.slides[1])
    expect(await refusal(call(mia, 'GET', `${V1}/${id}/pages/nothing`))).toEqual([404, 'NOT_FOUND'])
    expect((await call(mia, 'GET', `${V1}/${id}/pages/p/thumbnail`)).status).toBe(501)
    // Without the right to write there is no revision
    const eddie = await asPerson('eddie', 'presentations')
    expect(await refusal(call(eddie, 'GET', `${V1}/${id}`))).toEqual([403, 'PERMISSION_DENIED'])
    await order('share_file', { file: id, with: 'eddie' })
    expect((await get(id, eddie)).revisionId).toBeUndefined()
    expect(await refusal(call(eddie, 'POST', `${V1}/${id}:batchUpdate`, { requests: [replace('a', 'b')] }))).toEqual([403, 'PERMISSION_DENIED'])
  })

  it('a new one has a slide for its title, and nothing else of the request', async () => {
    const made = (await call(mia, 'POST', V1, { title: 'New', slides: [{ objectId: 'mine1' }, {}] })).body
    expect([made.title, made.slides.length, made.slides[0].pageElements.map((e: any) => [e.objectId, e.shape.placeholder.type, e.shape.text])]).toEqual(['New', 1, [['i0', 'CENTERED_TITLE', undefined], ['i1', 'SUBTITLE', undefined]]])
    expect(await refusal(call(mia, 'POST', V1, { name: 'x' }))).toEqual([400, 'INVALID_ARGUMENT'])
    expect(await refusal(call(await asService(null, 'presentations'), 'POST', V1, { title: 'x' }))).toEqual([403, 'PERMISSION_DENIED'])
    expect(await refusal(call(mia, 'GET', `${V1}/nothing`))).toEqual([404, 'NOT_FOUND'])
    const other = (await order('file', { in: 'mia', name: 'a.pptx', text: 'x' })).id
    expect((await message(call(mia, 'GET', `${V1}/${other}`))).slice(0, 2)).toEqual([400, 'FAILED_PRECONDITION'])
    expect((await call(mia, 'GET', `${FILES}/${id}/export?mimeType=text/plain`)).text.replace('\uFEFF', '').split('\r\n')).toEqual(['Report {{month}}', '{{customer}}', '', 'Numbers', 'Sales {{sales}}', 'of {{customer}}', 'Item', '{{month}}', 'Chair', '{{logo}}', '', '{{logo}}'])
    expect(await refusal(call(mia, 'GET', `${FILES}/${id}/export?mimeType=application/pdf`))).toEqual([400, 'badRequest'])
  })
})

describe('requests', () => {
  it('make, copy, move and take away slides', async () => {
    const got = await batch(
      { createSlide: { objectId: 'fresh_1', insertionIndex: 1, slideLayoutReference: { predefinedLayout: 'TITLE_AND_BODY' }, placeholderIdMappings: [{ layoutPlaceholder: { type: 'BODY' }, objectId: 'body_1' }] } },
      { insertText: { objectId: 'body_1', text: 'One\n\tTwo\nThree' } },
      { createParagraphBullets: { objectId: 'body_1', textRange: { type: 'FROM_START_INDEX', startIndex: 5 } } },
      { updateTextStyle: { objectId: 'body_1', textRange: { type: 'FIXED_RANGE', startIndex: 0, endIndex: 3 }, style: { bold: true, link: { url: 'https://acme.test' } }, fields: 'bold,link' } },
      { duplicateObject: { objectId: 'fresh_1', objectIds: { fresh_1: 'fresh_2', body_1: 'body_2' } } },
      { deleteText: { objectId: 'body_2', textRange: { type: 'ALL' } } },
      { createSlide: {} },
    )
    expect(got.body.replies.map((r: any) => Object.values(r)[0] && (Object.values(r)[0] as any).objectId)).toEqual(['fresh_1', undefined, undefined, undefined, 'fresh_2', undefined, expect.any(String)])
    const now = await get()
    expect(now.slides.map((s: any) => s.pageElements.length)).toEqual([2, 2, 2, 3, 2, 0])
    const body = now.slides[1].pageElements[1].shape.text.textElements
    expect(body.filter((e: any) => e.textRun).map((e: any) => [e.textRun.content, e.textRun.style.bold ?? false])).toEqual([['One', true], ['\n', false], ['Two\n', false], ['Three\n', false]])
    expect(body.filter((e: any) => e.paragraphMarker).map((e: any) => e.paragraphMarker.bullet?.nestingLevel ?? !!e.paragraphMarker.bullet)).toEqual([false, 1, true])
    expect(now.slides[2].pageElements[1].shape.text).toBeUndefined()
    const last = now.slides.at(-1).objectId
    await batch({ updateSlidesPosition: { slideObjectIds: ['fresh_1', last], insertionIndex: 0 } }, { deleteObject: { objectId: 'fresh_2' } }, { deleteObject: { objectId: now.slides[4].pageElements[1].objectId } })
    expect((await deck()).slides.map((s: any) => [s.id, s.texts.length])).toEqual([['fresh_1', 1], [last, 0], ['p', 2], [now.slides[3].objectId, 6], [now.slides[4].objectId, 0]])
    await refusedAs('existing presentation order', { updateSlidesPosition: { slideObjectIds: [last, 'fresh_1'], insertionIndex: 0 } })
  })

  it('make shapes and tables, and write into cells', async () => {
    const page = { elementProperties: { pageObjectId: 'p' } }
    await batch({ createShape: { objectId: 'box_1', shapeType: 'TEXT_BOX', ...page } }, { insertText: { objectId: 'box_1', text: 'Hi' } }, { createTable: { objectId: 'table_1', rows: 1, columns: 2, ...page } }, { insertTableRows: { tableObjectId: 'table_1', cellLocation: {}, insertBelow: true, number: 2 } }, { insertText: { objectId: 'table_1', cellLocation: { rowIndex: 2, columnIndex: 1 }, text: 'x' } })
    expect((await get()).slides[0].pageElements.slice(-2).map((e: any) => e.table?.rows ?? words(e))).toEqual(['Hi\n', 3])
    await batch({ deleteTableRow: { tableObjectId: 'table_1', cellLocation: { rowIndex: 0 } } }, { deleteTableRow: { tableObjectId: 'table_1', cellLocation: { rowIndex: 0 } } })
    expect((await texts())[0].at(-1)).toBe('x')
    await refusedAs('there is no cell (1, 0)', { insertText: { objectId: 'table_1', cellLocation: { rowIndex: 1 }, text: 'x' } })
    await refusedAs('cellLocation is needed', { insertText: { objectId: 'table_1', text: 'x' } })
    await refusedAs('is not a table', { insertTableRows: { tableObjectId: 'box_1', cellLocation: {} } })
    await refusedAs('1 to 20', { insertTableRows: { tableObjectId: 'table_1', cellLocation: {}, number: 21 } })
    await batch({ deleteTableRow: { tableObjectId: 'table_1', cellLocation: {} } })
    await refusedAs('The object (table_1) could not be found.', { deleteObject: { objectId: 'table_1' } })
  })

  it('are refused when an id, a place or a name is wrong, and then nothing of the batch is done', async () => {
    const box = (await get()).slides[2].pageElements[1].objectId
    const insert = (insertionIndex: number) => ({ insertText: { objectId: box, text: 'x', insertionIndex } })
    await refusedAs('Invalid requests[1].insertText: The insertion index (10) should not be greater than the existing text length (9).', insert(8), insert(10))
    await refusedAs('Invalid requests[0].insertText: The object (nothing) could not be found.', { insertText: { objectId: 'nothing', text: 'x' } })
    await refusedAs('should be unique among all pages', { createSlide: { objectId: box } })
    await refusedAs('should be unique among all pages', { createSlide: { objectId: 'same_1', slideLayoutReference: { predefinedLayout: 'TITLE_ONLY' }, placeholderIdMappings: [{ layoutPlaceholder: { type: 'TITLE' }, objectId: 'same_1' }] } })
    await refusedAs('5 to 50 characters', { createSlide: { objectId: 'abc' } })
    await refusedAs('could not be found in the current master', { createSlide: { slideLayoutReference: { predefinedLayout: 'HUGE' } } })
    await refusedAs('has no placeholder', { createSlide: { slideLayoutReference: { predefinedLayout: 'TITLE_ONLY' }, placeholderIdMappings: [{ layoutPlaceholder: { type: 'BODY' }, objectId: 'body_9' }] } })
    await refusedAs('The type of the text range', { deleteText: { objectId: box, textRange: { startIndex: 0, endIndex: 1 } } })
    await refusedAs('The end index (10) should not be greater than the existing text length (8).', { deleteText: { objectId: box, textRange: { type: 'FIXED_RANGE', startIndex: 0, endIndex: 10 } } })
    await refusedAs('The object has no text.', { createSlide: { objectId: 'empty_1', slideLayoutReference: { predefinedLayout: 'TITLE_ONLY' }, placeholderIdMappings: [{ layoutPlaceholder: { type: 'TITLE' }, objectId: 'title_9' }] } }, { deleteText: { objectId: 'title_9', textRange: { type: 'ALL' } } })
    await refusedAs('Unknown name "pageIds"', replace('a', 'b', { pageIds: ['p'] }))
    await refusedAs('Unknown name "index" at \'requests[0].createSlide.placeholderIdMappings[0]\'', { createSlide: { placeholderIdMappings: [{ index: 1 }] } })
    await refusedAs('does not play it', { createVideo: {} })
    await refusedAs('Must specify at least one request.')
  })

  it('that count on a revision are refused after somebody else changed the slides', async () => {
    const before = (await get()).revisionId
    await order('change_file', { file: id, by: 'mia', text: '# Other {{x}}' })
    const write = (requiredRevisionId: string) => call(mia, 'POST', `${V1}/${id}:batchUpdate`, { requests: [replace('{{x}}', 'y')], writeControl: { requiredRevisionId } })
    expect((await message(write(before))).slice(0, 2)).toEqual([400, 'FAILED_PRECONDITION'])
    expect((await write((await get()).revisionId)).status).toBe(200)
    expect(await texts()).toEqual([['Other y']])
  })

  it('are 60 changes and 600 reads a minute for one person', async () => {
    const many = async (count: number, one: () => ReturnType<typeof call>) => (await Promise.all(Array.from({ length: count }, one))).filter(got => got.status !== 200)
    const late = await many(63, () => batch(replace('nothing there', 'x')))
    expect(late.length).toBeGreaterThanOrEqual(1)
    expect([late[0]!.status, late[0]!.body.error.status]).toEqual([429, 'RESOURCE_EXHAUSTED'])
    expect(await many(100, () => call(mia, 'GET', `${V1}/${id}?fields=title`))).toEqual([])
  })
})
