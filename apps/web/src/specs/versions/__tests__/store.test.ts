/**
 * SPC-06 step 6: what the document area shows (live, a version, a compare), the document's history a page at a time
 * (Named only from the server, a quiet read that fails keeps the rows, events settle into one read), one shared event
 * stream per project, failures in words.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import type { ProjectEvent } from '@nexgile/spec-editor/collab/events'
import { en } from '../../__tests__/fixtures'
import { historyStoreFor, HistoryStore, onProjectEvent, resetVersionStores, setVersionView, versionDownloadPath, versionProblem, versionViewOf } from '../store'
import { DOC, fakeClient, ORG, PROJECT, version } from './fixtures'

afterEach(() => resetVersionStores())

const page = (items: ReturnType<typeof version>[], nextCursor: string | null = null) => ({ items, nextCursor })
const settle = () => new Promise((r) => setTimeout(r, 0))

test('the view of a document: live until set, by document, back to live', () => {
  expect(versionViewOf(DOC)).toEqual({ kind: 'live' })
  setVersionView(DOC, { kind: 'preview', versionId: 'v1' })
  expect(versionViewOf(DOC)).toEqual({ kind: 'preview', versionId: 'v1' })
  expect(versionViewOf('other')).toEqual({ kind: 'live' })
  setVersionView(DOC, { kind: 'compare', from: 'v1', to: 'current' })
  expect(versionViewOf(DOC)).toEqual({ kind: 'compare', from: 'v1', to: 'current' })
  setVersionView(DOC, { kind: 'live' })
  expect(versionViewOf(DOC)).toEqual({ kind: 'live' })
})

describe('the history', () => {
  test('the first page, then the next without repeating a version; Named only asks the server', async () => {
    const [a, b, c] = [version(), version(), version({ kind: 'named', name: 'Release' })]
    const client = fakeClient({
      'specs.document.get': () => ({ revision: 9 }),
      'specs.versions.list': (req) => {
        const q = (req as { query: { cursor?: string; named?: string } }).query
        if (q.named === 'true') return page([c])
        return q.cursor === 'p2' ? page([b, c]) : page([a, b], 'p2')
      },
    })
    const store = new HistoryStore(client, ORG, DOC)
    store.start()
    store.start()
    await settle()
    const lists = () => client.calls.filter((c) => c.id === 'specs.versions.list')
    expect(lists()).toEqual([{ id: 'specs.versions.list', req: { params: { orgId: ORG, documentId: DOC }, query: { limit: 50 } } }])
    expect(store.snapshot()).toMatchObject({ status: 'ready', nextCursor: 'p2', currentRevision: 9 })
    await store.loadMore()
    expect(store.snapshot().items.map((v) => v.id)).toEqual([a.id, b.id, c.id])
    expect(store.snapshot().nextCursor).toBeNull()
    store.setNamedOnly(true)
    expect(store.snapshot()).toMatchObject({ status: 'loading', items: [] })
    await settle()
    expect(lists().at(-1)!.req).toEqual({ params: { orgId: ORG, documentId: DOC }, query: { limit: 50, named: 'true' } })
    expect(store.snapshot().items.map((v) => v.id)).toEqual([c.id])
  })

  test('a first read that fails shows the error; a later one keeps the rows', async () => {
    let fail = true
    const v = version()
    const client = fakeClient({ 'specs.versions.list': () => (fail ? Promise.reject(new PlatformApiError({ status: 503, code: 'unavailable' as never, message: 'x' })) : page([v])) })
    const store = new HistoryStore(client, ORG, DOC)
    await store.refresh()
    expect(store.snapshot().status).toBe('error')
    fail = false
    await store.refresh()
    // without the document's revision (no answer here) the history still shows
    expect(store.snapshot()).toMatchObject({ status: 'ready', items: [v], currentRevision: null })
    fail = true
    await store.refresh()
    expect(store.snapshot()).toMatchObject({ status: 'ready', items: [v] })
  })

  test('events close together make one read', async () => {
    const client = fakeClient({ 'specs.versions.list': () => page([]) })
    const store = new HistoryStore(client, ORG, DOC)
    for (let i = 0; i < 5; i++) store.refreshSoon()
    await new Promise((r) => setTimeout(r, 350))
    expect(client.calls.filter((c) => c.id === 'specs.versions.list')).toHaveLength(1)
  })

  test('one store a document', () => {
    const client = fakeClient({})
    expect(historyStoreFor(client, ORG, DOC)).toBe(historyStoreFor(client, ORG, DOC))
    expect(historyStoreFor(client, ORG, 'other')).not.toBe(historyStoreFor(client, ORG, DOC))
  })
})

test("one event stream a project, shared by its listeners and closed with the last; another project's is its own", () => {
  const opened: string[] = []
  let closed = 0
  let emit: (e: ProjectEvent) => void = () => undefined
  const subscribe = ((orgId: string, projectId: string, onEvent: (e: ProjectEvent) => void) => {
    opened.push(projectId)
    emit = onEvent
    return { close: () => void closed++ }
  }) as Parameters<typeof onProjectEvent>[3]
  const seen: string[] = []
  const stopA = onProjectEvent(ORG, PROJECT, (e) => seen.push(`a:${e.id}`), subscribe)
  const stopB = onProjectEvent(ORG, PROJECT, (e) => seen.push(`b:${e.id}`), subscribe)
  expect(opened).toEqual([PROJECT])
  emit({ id: '1', type: 'document.restored', verb: 'specs.version.restored', objectType: 'document', objectId: DOC, documentId: DOC, at: '2026-12-02T14:05:00.000Z' })
  expect(seen).toEqual(['a:1', 'b:1'])
  stopA()
  expect(closed).toBe(0)
  stopB()
  expect(closed).toBe(1)
  const stopC = onProjectEvent(ORG, PROJECT, () => undefined, subscribe)
  expect(opened).toEqual([PROJECT, PROJECT])
  stopC()
})

test('failures in words: the versions codes, else the Specs words; the download address', () => {
  const err = (status: number, code: string) => new PlatformApiError({ status, code: code as never, message: 'x' })
  expect(versionProblem(err(409, 'name_taken'))).toEqual({ key: 'specs.versions.errors.nameTaken', field: 'name' })
  for (const [code, key] of [
    ['stale_revision', 'specs.versions.errors.staleRevision'],
    ['document_locked', 'specs.versions.errors.documentLocked'],
    ['different_documents', 'specs.versions.errors.differentDocuments'],
    ['restore_mismatch', 'specs.versions.errors.restoreMismatch'],
  ] as const) {
    expect(versionProblem(err(409, code)).key).toBe(key)
    expect(en(key)).not.toBe(key)
  }
  expect(versionProblem(err(503, 'unavailable')).key).not.toMatch(/^specs\.versions\./)
  expect(versionDownloadPath(ORG, 'v 1')).toBe(`/api/v1/orgs/${ORG}/document-versions/v%201/download`)
})
