/** A saved knowledge base on its way into another one: in which order things go to the Runtime, and what goes with each document. The Runtime here is made up; e2e/saved-base.e2e.ts has the real one. */
import { describe, expect, test } from 'bun:test'
import { ApiError, type Client, Unreachable } from '../../api/client.ts'
import { BaseDesk } from '../adding.ts'
import type { SavedBase, SavedDocument } from '../saved-base.ts'
import { Taker } from '../taking-in.ts'

const no = (status: number, code: string, reason: string | null = null) => new ApiError(status, code, 'No.', [], 'r-7', reason)
const of = (name: string, more: Partial<SavedDocument> = {}): SavedDocument => {
  const bytes = `The text of ${name}.`
  return { name, title: `Title of ${name}`, address: null, changedOn: '2026-11-02T08:00:00.000Z', madeOn: null, fields: { team: ['service'] }, readers: ['role:hr'], class: null, size: bytes.length, digest: 'ab', open: async () => new File([bytes], `${name}.md`, { type: 'text/markdown' }), ...more }
}
const SAVED: Pick<SavedBase, 'base' | 'questions'> = {
  base: { id: 'rules', title: 'Rules', about: '', labels: [], examples: [], needsApproval: false, keepDays: 30, settings: { length: 800 } }, questions: { count: 2, table: new Blob(['question\r\nA?\r\n']) },
}

function world({ latest = 1, inUse = 1 } = {}) {
  const calls: Array<{ id: string; query?: any; body?: any }> = []
  const sizes = new Map<string, number>()
  const made = { wrong: (_id: string, _times: number): unknown => null, changes: 0, kept: new Map<string, string>() }
  const client = (async (id: string, { params, query, body }: any) => {
    await new Promise((resolve) => setTimeout(resolve, 1))
    calls.push({ id, query, body })
    const wrong = made.wrong(id, calls.filter((one) => one.id === id).length)
    if (wrong) throw wrong
    const file = (name: string, received: number) => ({ id: name, name, size: sizes.get(name), received, type: 'text/plain', state: received < sizes.get(name)! ? 'coming' : 'waiting', problem: null, hasPassword: false, lookedBy: null })
    if (id === 'knowledge_bases.begin_file') {
      sizes.set(`f${sizes.size + 1}`, query.size)
      return file(`f${sizes.size}`, 0)
    }
    if (id === 'knowledge_bases.go_on_with_file') return file(params.file, body.size)
    if (id === 'knowledge_bases.change') return { number: ++made.changes, waiting: 0, put: body.put.length }
    if (id === 'knowledge_bases.get_change') return { number: params.change, waiting: 0, unreadable: 0, same: 0, endedAt: '2026-12-28T10:00:05Z' }
    if (id === 'knowledge_bases.get') return { latest, inUse }
    if (id === 'knowledge_bases.bring_questions') return { questions: 1, rows: 2, problems: [{ line: 3, why: 'no_document', document: 'gone' }], isKept: true }
    return {}
  }) as unknown as Client
  const storage = () => ({ getItem: (key: string) => made.kept.get(key) ?? null, setItem: (key: string, value: string) => void made.kept.set(key, value), removeItem: (key: string) => void made.kept.delete(key) })
  const connection = { get: () => ({ awaySince: null, signedOut: false, isBetween: false, isOldPage: false, saidSince: null }), onBack: () => () => {} }
  const desk = new BaseDesk({ client, connection, area: 'finance', base: 'rules', me: 'mia', storage, pause: () => new Promise((resolve) => setTimeout(resolve, 1)) })
  const taker = new Taker({ client, area: 'finance', base: 'rules', desk }, async () => {})
  const ids = (): string[] => calls.map(({ id }) => id.replace('knowledge_bases.', '')).filter((id) => id !== 'go_on_with_file' && id !== 'get_change')
  const asked = (id: string) => calls.filter((one) => one.id === `knowledge_bases.${id}`)
  return { made, calls, ids, asked, desk, taker, take: (documents: SavedDocument[], more = {}) => taker.take({ saved: SAVED, documents, isFirst: true, most: 1_000_000, ...more }) }
}

describe('Taking in a saved knowledge base', () => {
  test('sets how it is searched before the first document, and brings the questions after the last one', async () => {
    const w = world()
    await w.take([of('a'), of('b', { readers: 'all', address: 'https://intranet.example/b', madeOn: '2026-01-05T08:00:00.000Z', class: 'protected', fields: {}, digest: null })])
    expect(w.ids()).toEqual(['set_settings', 'begin_file', 'begin_file', 'change', 'get', 'bring_questions'])
    expect(w.asked('set_settings')[0]!.body).toEqual({ length: 800 })
    // the Runtime compares the bytes with what the file says of them
    expect(w.asked('begin_file').map(({ query }) => [query.name, query.class ?? null, query.digest ?? null])).toEqual([['a.md', null, 'ab'], ['b.md', 'protected', null]])
    expect(w.asked('change')[0]!.body.put).toEqual([
      { name: 'a', file: 'f1', title: 'Title of a', address: null, changedOn: '2026-11-02T08:00:00.000Z', fields: { team: ['service'] }, readers: ['role:hr'] },
      { name: 'b', file: 'f2', title: 'Title of b', address: 'https://intranet.example/b', changedOn: '2026-11-02T08:00:00.000Z', madeOn: '2026-01-05T08:00:00.000Z', fields: {}, readers: 'all' },
    ])
    expect(w.taker.get()).toEqual({ title: 'Rules', step: 'over', hasOtherSearch: false, questions: { questions: 1, rows: 2, problems: [{ line: 3, why: 'no_document', document: 'gone' }], isKept: true } as never })
    w.taker.close()
    expect(w.taker.get()).toBeNull()
  })

  test('into a base that has documents already leaves it searched as it is', async () => {
    const w = world()
    await w.take([of('a')], { isFirst: false })
    expect(w.ids()).not.toContain('set_settings')
  })

  test('says when the questions have to wait for the owner, and goes on when the search could not be set', async () => {
    const w = world({ latest: 2, inUse: 1 })
    w.made.wrong = (id) => (id === 'knowledge_bases.set_settings' ? no(400, 'bad_request') : null)
    await w.take([of('a')])
    expect(w.taker.get()).toMatchObject({ step: 'over', hasOtherSearch: true, questions: 'waits' })
    expect(w.ids()).not.toContain('bring_questions')
  })

  test('asks again when the line breaks, and says at the end that nobody knows it', async () => {
    const w = world()
    w.made.wrong = (id, times) => (id === 'knowledge_bases.bring_questions' && times < 3 ? new Unreachable(false) : null)
    await w.take([of('a')])
    expect([w.asked('bring_questions').length, w.taker.get()!.questions]).toEqual([3, expect.objectContaining({ questions: 1 })])
    const gone = world()
    gone.made.wrong = (id) => (id === 'knowledge_bases.bring_questions' ? new Unreachable(false) : null)
    await gone.take([of('a')])
    expect(gone.taker.get()!.questions).toBe('lost')
    const refused = world()
    refused.made.wrong = (id) => (id === 'knowledge_bases.bring_questions' ? no(403, 'forbidden') : null)
    await refused.take([of('a')])
    expect([refused.asked('bring_questions').length, refused.taker.get()!.questions]).toEqual([1, expect.any(ApiError)])
  })

  test('sends nothing of a document whose bytes cannot be read any more, or that is too large, and the others come', async () => {
    const w = world()
    await w.take([of('a'), of('gone', { open: () => Promise.reject(new Error('moved')) }), of('large', { size: 2_000_000, open: () => Promise.reject(new Error('nobody opens it')) }), of('b')])
    expect(w.asked('change')[0]!.body.put.map(({ name }: { name: string }) => name)).toEqual(['a', 'b'])
    expect(w.desk.get()!.files.map(({ name, state, problem }) => [name, state, problem])).toEqual([['a', 'added', null], ['gone', 'refused', 'unreadable'], ['large', 'refused', 'too_large'], ['b', 'added', null]])
  })

  test('never leaves a document behind that another page would add without its readers', async () => {
    const w = world()
    let isOpen = true
    // the change does not come through as long as the tab is there
    w.made.wrong = (id) => (isOpen && id === 'knowledge_bases.change' ? no(503, 'unavailable') : null)
    const taking = w.take([of('a')])
    for (const end = Date.now() + 2_000; w.asked('change').length < 2 && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 5))
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect([...w.made.kept.values()]).toEqual([])
    isOpen = false
    w.desk.goOn()
    await taking
    for (const { body } of w.asked('change')) expect(body.put).toMatchObject([{ name: 'a', readers: ['role:hr'] }])
  })

  test('sends the readers also when a change was refused and somebody tries it once more', async () => {
    const w = world()
    w.made.wrong = (id, times) => (id === 'knowledge_bases.change' && times === 1 ? no(409, 'conflict', 'from_source') : null)
    const taking = w.take([of('a')])
    for (const end = Date.now() + 2_000; !w.desk.get()?.error && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(w.taker.get()!.step).toBe('documents')
    w.desk.goOn()
    await taking
    expect(w.asked('change').map(({ body }) => body.put[0].readers)).toEqual([['role:hr'], ['role:hr']])
  })

  test('takes one at a time', async () => {
    const w = world()
    await Promise.all([w.take([of('a')]), w.take([of('b')])])
    expect(w.asked('change').flatMap(({ body }) => body.put.map(({ name }: { name: string }) => name))).toEqual(['a'])
  })

  test('without a document brings only the questions', async () => {
    const w = world()
    await w.take([], { isFirst: false })
    expect(w.ids()).toEqual(['get', 'bring_questions'])
  })
})
