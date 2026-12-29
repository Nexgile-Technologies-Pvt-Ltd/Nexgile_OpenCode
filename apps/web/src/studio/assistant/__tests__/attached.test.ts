/**
 * The documents that a person attaches in the assistant's chat, without a page (STU-3): which files are sent, in which order, what is said about
 * the others, and what waits for the message after a reload. In a browser: apps/web/e2e/studio/assistant.e2e.ts.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { STUDIO_ASSISTANT_LIMITS as L, STUDIO_DOCUMENT_PROBLEMS, type StudioChatDocument } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { AttachedStore, documentProblem, documentTypeOf, DOCUMENT_ACCEPT, type DocumentsClient } from '../attached'
import { idOf } from './made-up'

setupI18n()
const [ORG, PROJECT, CHAT] = [idOf(1), idOf(2), idOf(100)]
const error = (status: number, code: string, details: unknown = {}) => Object.assign(new Error(code), { status, code, details })
const file = (name: string, content: BlobPart = 'Returns are refused.', type = '') => new File([content], name, { type })
const read = (number: number, name: string): StudioChatDocument => ({ id: idOf(500 + number), name, pages: null, scanned: 0, chars: 20 })
const settled = async () => { for (let turn = 0; turn < 40; turn++) await new Promise((resolve) => setTimeout(resolve, 0)) }

/** A browser's storage, where the runner has none. */
const kept = new Map<string, string>()
const before = Object.getOwnPropertyDescriptor(globalThis, 'window')
beforeEach(() => {
  kept.clear()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { sessionStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) } } })
})
afterEach(() => {
  if (before) Object.defineProperty(globalThis, 'window', before)
  else delete (globalThis as { window?: unknown }).window
})

/** `answer`: what the service says to the file with this name. */
function setUp(answer: (name: string, number: number) => unknown = (name, number) => read(number, name)) {
  const sent: { name: string; contentType: string; bytes: number; signal: AbortSignal }[] = []
  const removed: string[] = []
  const client = {
    async call(route: string, { params, query }: { params: { documentId?: string }; query?: { name: string } }, options?: { signal: AbortSignal; rawBody: { contentType: string; bytes: Uint8Array } }) {
      if (route === 'studio.assistant.removeDocument') return void removed.push(params.documentId!)
      expect(route).toBe('studio.assistant.addDocument')
      sent.push({ name: query!.name, contentType: options!.rawBody.contentType, bytes: options!.rawBody.bytes.length, signal: options!.signal })
      const said = await answer(query!.name, sent.length)
      if (said instanceof Error) throw said
      return said
    },
  } as unknown as DocumentsClient
  const store = new AttachedStore(client, ORG, PROJECT)
  return { store, client, sent, removed, list: (chatId: string | null = null) => store.of(chatId).map(({ name, state, problem }) => [name, state, problem?.key.replace('studio.assistant.documents.errors.', '') ?? null]) }
}

describe('choosing files', () => {
  test('the ending says what a file is, whatever the browser thinks', () => {
    expect(['a.PDF', 'b.docx', 'c.md', 'd.markdown', 'e.txt', 'f.htm', 'Rückgabe v1.2.html'].map((name) => documentTypeOf({ name }))).toEqual([
      'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/markdown', 'text/markdown', 'text/plain', 'text/html', 'text/html',
    ])
    expect(['old.doc', 'sheet.xlsx', 'README', 'pdf', '.', 'x.constructor'].map((name) => documentTypeOf({ name }))).toEqual([null, null, null, null, null, null])
    expect(DOCUMENT_ACCEPT).toContain('.pdf,application/pdf')
  })

  test('they are sent one after the other, and are ready in the order in which they were chosen', async () => {
    const [first, second] = [Promise.withResolvers<StudioChatDocument>(), Promise.withResolvers<StudioChatDocument>()]
    const { store, sent, list } = setUp((name) => (name === 'one.pdf' ? first : second).promise)
    store.add(null, [file('one.pdf'), file('two.md', '# Two')], 0)
    await settled()
    expect(list()).toEqual([['one.pdf', 'reading', null], ['two.md', 'reading', null]])
    expect(sent.map(({ name, contentType, bytes }) => [name, contentType, bytes])).toEqual([['one.pdf', 'application/pdf', 20]])
    first.resolve(read(1, 'one.pdf'))
    await settled()
    expect(list()).toEqual([['one.pdf', 'ready', null], ['two.md', 'reading', null]])
    second.resolve(read(2, 'two.md'))
    await settled()
    expect(store.of(null).map(({ document }) => document!.id)).toEqual([idOf(501), idOf(502)])
  })

  test('a picture, another kind, an empty file and one that is too large are not sent, each with its reason', async () => {
    const { store, sent, list } = setUp()
    const large = file('large.pdf')
    Object.defineProperty(large, 'size', { value: L.documentBytes + 1 })
    store.add(null, [file('screen.png'), file('photo', 'x', 'image/heic'), file('old.doc'), file('empty.txt', ''), large, file('good.txt')], 0)
    await settled()
    expect(list()).toEqual([['screen.png', 'failed', 'picture'], ['photo', 'failed', 'picture'], ['old.doc', 'failed', 'type'], ['empty.txt', 'failed', 'no_text'], ['large.pdf', 'failed', 'size'], ['good.txt', 'ready', null]])
    expect(sent.map(({ name }) => name)).toEqual(['good.txt'])
  })

  test('ten in a chat, with the ones that it has already; the others are one line', async () => {
    const { store, sent, list } = setUp()
    store.add(CHAT, Array.from({ length: 5 }, (_, n) => file(`${n}.txt`)), 7)
    await settled()
    expect(sent).toHaveLength(3)
    expect(list(CHAT).slice(-2)).toEqual([['2.txt', 'ready', null], ['', 'failed', 'tooMany']])
    // one that failed takes no place
    store.remove(CHAT, store.of(CHAT)[0]!.key)
    store.add(CHAT, [file('more.txt')], 7)
    await settled()
    expect(list(CHAT).at(-1)).toEqual(['more.txt', 'ready', null])
  })

  test('a name that no address can hold is made whole, and a long one ends before an emoji that does not fit', async () => {
    const { store, sent } = setUp()
    store.add(null, [file(`${'x'.repeat(199)}😀.txt`), file('half \ud83d.txt')], 0)
    await settled()
    expect(sent.map((s) => s.name)).toEqual(['x'.repeat(199), 'half \uFFFD.txt'])
  })
})

describe('what the service says', () => {
  test('one that cannot be read says why, and the next one is read all the same', async () => {
    const { store, list } = setUp((name, number) => (name === 'scan.pdf' ? error(422, 'document_unreadable', { reason: 'no_text' }) : read(number, name)))
    store.add(null, [file('scan.pdf'), file('two.txt')], 0)
    await settled()
    expect(list()).toEqual([['scan.pdf', 'failed', 'no_text'], ['two.txt', 'ready', null]])
  })

  test('every reason has words', () => {
    const keys = [
      ...STUDIO_DOCUMENT_PROBLEMS.map((reason) => documentProblem(error(422, 'document_unreadable', { reason }))!.key),
      ...[error(422, 'document_unreadable', { reason: 'new' }), error(422, 'secret_in_attachment', { rule: 'x' }), error(413, 'payload_too_large'), error(415, 'unsupported_media_type'), error(422, 'limit_reached', { limit: 'studio_document_chars' }),
        error(422, 'limit_reached', { limit: 'studio_documents_per_chat', max: 10 }), error(400, 'validation_failed', [{ path: 'body.documents', message: 'x' }]), error(422, 'personal_data_refused', { found: [] })].map((one) => documentProblem(one)!.key),
    ]
    expect(new Set(keys).size).toBe(keys.length - 1)
    for (const key of keys) expect([key, i18n.exists(key)]).toEqual([key, true])
    for (const other of [error(400, 'validation_failed', [{ path: 'body.text' }]), error(422, 'limit_reached', { limit: 'studio_chats' }), error(500, 'internal'), null]) expect(documentProblem(other)).toBeNull()
  })

  test('nobody knows this error: the page still says something', async () => {
    const { store } = setUp(() => error(500, 'internal'))
    store.add(null, [file('one.txt')], 0)
    await settled()
    expect(store.of(null)[0]).toMatchObject({ state: 'failed', problem: { key: 'web.common.unexpected' } })
  })
})

describe('until the message is sent', () => {
  test('what was read is there again after a reload, for its own chat, and what failed is not', async () => {
    const { store, client } = setUp((name, number) => (name === 'bad.txt' ? error(422, 'document_unreadable', { reason: 'convert_error' }) : read(number, name)))
    store.add(CHAT, [file('one.txt'), file('bad.txt')], 0)
    await settled()
    const again = new AttachedStore(client, ORG, PROJECT)
    again.open(null)
    again.open(CHAT)
    expect([again.of(null), again.of(CHAT).map(({ name, state }) => [name, state])]).toEqual([[], [['one.txt', 'ready']]])
    // once more changes nothing
    const list = again.of(CHAT)
    again.open(CHAT)
    expect(again.of(CHAT)).toBe(list)
    again.sent(CHAT)
    expect([again.of(CHAT), kept.size]).toEqual([[], 0])
  })

  test('something else in the storage is no document', () => {
    kept.set(`nexgile.studio.assistant.${PROJECT}.new.documents`, '{"a":1}')
    const { store } = setUp()
    store.open(null)
    expect(store.of(null)).toEqual([])
    kept.set(`nexgile.studio.assistant.${PROJECT}.${CHAT}.documents`, '[null, 3, {"id": 5}')
    store.open(CHAT)
    expect(store.of(CHAT)).toEqual([])
  })

  test('taken out: the service forgets it, also when it was still read, and one that waited for its turn is never sent', async () => {
    const open = Promise.withResolvers<StudioChatDocument>()
    const { store, sent, removed, list } = setUp((name, number) => (name === 'slow.txt' ? open.promise : read(number, name)))
    store.add(null, [file('ready.txt'), file('slow.txt'), file('later.txt')], 0)
    await settled()
    const [ready, slow, later] = store.of(null)
    for (const { key } of [ready!, slow!, later!]) store.remove(null, key)
    expect([list(), removed, sent.at(-1)!.signal.aborted]).toEqual([[], [idOf(501)], true])
    // the service was faster than the person
    open.resolve(read(2, 'slow.txt'))
    await settled()
    expect([list(), removed, sent.map(({ name }) => name)]).toEqual([[], [idOf(501), idOf(502)], ['ready.txt', 'slow.txt']])
    store.remove(null, 'nobody')
  })

  test('the page is gone: nothing more is sent', async () => {
    const { store, sent } = setUp(() => new Promise(() => {}))
    store.add(null, [file('one.txt'), file('two.txt')], 0)
    await settled()
    store.leave()
    await settled()
    expect(sent.map(({ name, signal }) => [name, signal.aborted])).toEqual([['one.txt', true]])
  })
})
