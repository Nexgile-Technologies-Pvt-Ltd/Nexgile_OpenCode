/** QAL-1: what stands in the box of a chat and was not sent is there again after the way to the settings, which loads the page twice. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { clearWorkspaceDataFromBrowser } from '../../../security/clear-browser-data'
import type { WordStorage } from '../../../shell/steady-storage'
import { ChatBook } from '../direct-chat'
import { forgetDraft, keepDraft, KEPT_FILES_MAX, readDraft } from '../kept-draft'

const OWNER = 'person/org'
const REPOSITORY = { id: 'r1', fullName: 'acme/shop', provider: 'github' as const }
const talk = (content = 'Rosa: the basket\u2026 \u{1F9FA}', name = 'talk.vtt') => new File([content], name, { type: 'text/vtt', lastModified: 7 })
const none = { files: [], repository: null, lost: [] }

/** A `sessionStorage` with real rules for what `clearWorkspaceDataFromBrowser` asks of it. */
function tab(limit = Infinity) {
  const values = new Map<string, string>()
  return {
    values,
    get length() { return values.size },
    key: (at: number) => [...values.keys()][at] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > limit) throw new Error('QuotaExceededError')
      values.set(key, value)
    },
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
  }
}
const settle = () => new Promise(resolve => setTimeout(resolve, 5))

describe('a draft in the storage of the tab', () => {
  let store: ReturnType<typeof tab>
  beforeEach(() => { store = tab(); forgetDraft(OWNER, store) })

  test('the words, the repository and the contents of the files come back', async () => {
    const files = [talk(), talk('second', 'note.md')]
    keepDraft(OWNER, { text: 'Same basket', files, repository: REPOSITORY, lost: [] }, store)
    await settle()
    const read = readDraft(OWNER, store)!
    expect({ ...read, files: read.files.map(file => [file.name, file.type, file.lastModified]) }).toEqual({ text: 'Same basket', repository: REPOSITORY, lost: [], files: [['talk.vtt', 'text/vtt', 7], ['note.md', 'text/vtt', 7]] })
    expect(await Promise.all(read.files.map(file => file.text()))).toEqual(await Promise.all(files.map(file => file.text())))
  })

  test('a file that was not written yet, or is too big for the storage, is named as lost', async () => {
    keepDraft(OWNER, { ...none, text: 'x', files: [talk()] }, store)
    expect(readDraft(OWNER, store)).toMatchObject({ text: 'x', files: [], lost: ['talk.vtt'] })
    await settle()
    const big = talk('a'.repeat(KEPT_FILES_MAX), 'film.vtt')
    keepDraft(OWNER, { ...none, text: 'x', files: [big] }, store)
    await settle()
    expect(readDraft(OWNER, store)).toMatchObject({ files: [], lost: ['film.vtt'] })
    // what was lost before stays named with it
    keepDraft(OWNER, { ...none, text: 'x', lost: ['film.vtt'] }, store)
    expect(readDraft(OWNER, store)).toMatchObject({ files: [], lost: ['film.vtt'] })
  })

  test('of two files with one name each comes back once', async () => {
    keepDraft(OWNER, { ...none, text: '', files: [talk('one'), talk('two')] }, store)
    await settle()
    const read = readDraft(OWNER, store)!
    expect(await Promise.all(read.files.map(file => file.text()))).toEqual(['one', 'two'])
    expect(read.lost).toEqual([])
  })

  test('a removed file leaves the storage, and one that is still being read never comes back', async () => {
    const [file, other] = [talk(), talk('b', 'b.md')]
    keepDraft(OWNER, { ...none, text: 'x', files: [file, other] }, store)
    keepDraft(OWNER, { ...none, text: 'x', files: [other] }, store)
    await settle()
    expect(readDraft(OWNER, store)!.files.map(one => one.name)).toEqual(['b.md'])
    keepDraft(OWNER, { ...none, text: 'x', files: [file] }, store)
    keepDraft(OWNER, { ...none, text: '' }, store)
    await settle()
    expect(store.values.size).toBe(0)
  })

  test('typing on writes the words, not the files again', async () => {
    const files = [talk()]
    keepDraft(OWNER, { ...none, text: 'a', files }, store)
    await settle()
    const writes: string[] = []
    const spied: WordStorage = { ...store, setItem: (key, value) => { writes.push(key); store.setItem(key, value) } }
    for (const text of ['ab', 'abc']) keepDraft(OWNER, { ...none, text, files: [...files] }, spied)
    await settle()
    expect(writes).toEqual(['nexgile.web.typed.person.cowork.org', 'nexgile.web.typed.person.cowork.org'])
    expect(readDraft(OWNER, store)!.files).toHaveLength(1)
  })

  test('nobody else finds it, and a sign-out takes it away, also while a file is being read', async () => {
    keepDraft(OWNER, { ...none, text: 'secret', files: [talk()] }, store)
    for (const other of ['person/other', 'other/org']) expect(readDraft(other, store)).toBeNull()
    await clearWorkspaceDataFromBrowser({ local: null, session: store, caches: null, drafts: null })
    await settle()
    expect(store.values.size).toBe(0)
    // whose sign-in ended by itself goes on with it
    keepDraft(OWNER, { ...none, text: 'mine' }, store)
    await clearWorkspaceDataFromBrowser({ local: null, session: store, caches: null, drafts: null, keepsUnsent: true })
    expect(readDraft(OWNER, store)!.text).toBe('mine')
  })

  test.each(['{', '7', 'null', '[]', '{"text":7}', '{"text":"x","names":7,"lost":{},"repository":{"id":1}}'])('broken words in the storage (%s) break nothing', (words) => {
    store.setItem('nexgile.web.typed.person.cowork.org', words)
    store.setItem('nexgile.web.typed.person.cowork.org.files', '[{"name":"a","type":"","at":0,"base64":"%%%"},7]')
    const read = readDraft(OWNER, store)
    if (words.startsWith('{"text":"x"')) expect(read).toEqual({ text: 'x', files: [], repository: null, lost: [] })
    else expect(read).toBeNull()
  })
})

describe('the chat', () => {
  const ok = () => new Response('{"model":"test"}\n{"text":"Hello"}\n{"done":true}\n')
  const refused = () => new Response('{"error":"no_model"}\n')
  const book = (answer = ok) => new ChatBook('ann/acme', async () => answer())
  beforeEach(() => forgetDraft('ann/acme'))

  test('refused for want of a model, the question, its file and its repository stand in the box of the next page', async () => {
    const first = book(refused)
    first.chooseRepository(REPOSITORY)
    await first.ask({ text: 'Same basket', files: [talk()] })
    expect(first.snapshot().error?.key).toBe('cloud.cowork.direct.noModel')
    await settle()
    const next = book().snapshot()
    expect([next.draft.text, next.draft.files.map(file => file.name), next.repository, next.lost, next.error]).toEqual(['Same basket', ['talk.vtt'], REPOSITORY, [], null])
  })

  test('what was sent, and what a new chat left behind, is not there again', async () => {
    const first = book()
    await first.ask({ text: 'Same basket', files: [talk()] })
    expect(book().snapshot().draft).toEqual({ text: '', files: [] })
    first.edit({ text: 'More', files: [] })
    expect(book().snapshot().draft.text).toBe('More')
    first.chooseRepository(REPOSITORY)
    expect(book().snapshot().repository).toEqual(REPOSITORY)
    first.select(null)
    expect([book().snapshot().draft.text, book().snapshot().repository]).toEqual(['', null])
  })

  test('a lost file is asked for until it is there again, or the person goes on without it', async () => {
    keepDraft('ann/acme', { ...none, text: 'x', lost: ['talk.vtt', 'b.md'] })
    const chat = book()
    expect(chat.snapshot().lost).toEqual(['talk.vtt', 'b.md'])
    chat.edit({ text: 'x', files: [talk()] })
    expect(chat.snapshot().lost).toEqual(['b.md'])
    chat.letGo()
    await settle()
    expect([chat.snapshot().lost, book().snapshot().lost]).toEqual([[], []])
  })

  test('a question from Home begins without the repository of the chat before', async () => {
    const chat = book()
    chat.chooseRepository(REPOSITORY)
    await chat.ask({ text: 'What is a cart?', files: [] }, true)
    expect(chat.snapshot().repository).toBeNull()
  })
})
