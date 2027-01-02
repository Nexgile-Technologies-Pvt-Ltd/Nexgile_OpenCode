/**
 * SPC-11 steps 3 and 7: the table's data with a fake client: pages per section, groups read lazily, live changes put
 * in place, edits shown at once and rolled back on failure ("not saved" with Try again, a 409 shows the other change),
 * a write with no answer in time, and bulk edits with their idempotency key.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type WorkItemDetail, type WorkItemListItem } from '@nexgile/platform-client'
import { bulkBackOf } from '../model/bulk-back'
import { failureKind, READ_ALL_PAGES, staleKeys, TableStore, TABLE_PAGE, type TableClient, type TableQuery, type TableStoreOptions, type WriteFailure } from '../model/table-store'
import { NONE } from '../model/sections'
import { viewerTimeZone } from '../model/query-url'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const PROJECT = '00000000-0000-4000-8000-000000000501'

const item = (n: number, more: Partial<WorkItemListItem> = {}): WorkItemListItem => ({
  id: `id-${n}`,
  key: `NEX-${n}`,
  number: n,
  projectId: PROJECT,
  version: 1,
  updatedAt: '2026-12-01T10:00:00.000Z',
  title: `Item ${n}`,
  status: 'ready',
  ...more,
})

interface Call {
  id: string
  input: { params?: Record<string, unknown>; query?: Record<string, unknown>; body?: Record<string, unknown> }
  opts?: { signal?: AbortSignal; idempotencyKey?: string }
}

/** A client answering from `answer` (a function per route); every call is kept. */
function fakeClient(answer: (call: Call) => unknown): { client: TableClient; calls: Call[] } {
  const calls: Call[] = []
  const client = {
    call: (id: string, input: Call['input'], opts?: Call['opts']) => {
      const call = { id, input, ...(opts ? { opts } : {}) }
      calls.push(call)
      try {
        return Promise.resolve(answer(call))
      } catch (error) {
        return Promise.reject(error)
      }
    },
  } as unknown as TableClient
  return { client, calls }
}

const err = (status: number, code: string, details?: unknown) => new PlatformApiError({ status, code: code as never, message: 'x', ...(details ? { details } : {}) })
const flush = () => new Promise((r) => setTimeout(r, 0))
const keys = (store: TableStore, section = '') => store.getSnapshot().sections.find((s) => s.id === section)?.items.map((i) => i.key)

const Q: TableQuery = { filters: {}, sort: [], group: null, fields: ['status', 'title'] }

describe('reading', () => {
  test('not grouped: one section, 200 at a time with the columns asked for; the next page with the cursor', async () => {
    const { client, calls } = fakeClient((c) => (c.input.query?.cursor ? { items: [item(3)], nextCursor: null } : { items: [item(1), item(2)], nextCursor: 'c2' }))
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    expect(store.getSnapshot().status).toBe('loading')
    await flush()
    expect(calls[0]).toEqual({ id: 'specs.workItems.list', input: { params: { orgId: ORG, projectId: PROJECT }, query: { fields: ['status', 'title'], limit: TABLE_PAGE } } })
    expect(keys(store)).toEqual(['NEX-1', 'NEX-2'])
    expect(store.getSnapshot().sections[0]!.complete).toBe(false)
    await store.loadMore('')
    expect(calls[1]!.input.query).toMatchObject({ cursor: 'c2' })
    expect(keys(store)).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    expect(store.getSnapshot().sections[0]!.complete).toBe(true)
    // the same query again reads nothing
    store.setQuery({ ...Q, filters: {} }, new Set())
    expect(calls).toHaveLength(2)
  })

  test('the last rows of a page that somebody changes stay in the list, also while the next page is read', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((r) => (release = r))
    const { client } = fakeClient((c) => {
      const ids = c.input.query?.id as string[] | undefined
      if (ids) return { items: ids.map((id) => item(Number(id.slice(3)), { title: 'New name', version: 2 })), nextCursor: null }
      return c.input.query?.cursor ? held.then(() => ({ items: [item(4), item(5)], nextCursor: null })) : { items: [item(1), item(2), item(3)], nextCursor: 'c2' }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    await flush()
    await store.recheck(new Set(['id-2', 'id-3']))
    expect(keys(store)).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    const more = store.loadMore('')
    await store.recheck(new Set(['id-3']))
    release()
    await more
    expect(keys(store)).toEqual(['NEX-1', 'NEX-2', 'NEX-3', 'NEX-4', 'NEX-5'])
  })

  test('an item that goes to the next page while that page is on its way is read again when the page is there', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((r) => (release = r))
    const by = { ...Q, sort: ['due_date'], fields: ['due_date', 'title'] } as TableQuery
    const { client, calls } = fakeClient((c) => {
      const ids = c.input.query?.id as string[] | undefined
      if (ids) return { items: ids.map(() => item(2, { dueDate: '2027-01-08', version: 2 })), nextCursor: null }
      // the server read the second page before item 2 got its new day
      if (c.input.query?.cursor) return held.then(() => ({ items: [item(4, { dueDate: '2027-01-07' }), item(5, { dueDate: '2027-01-09' })], nextCursor: null }))
      return { items: [item(1, { dueDate: '2027-01-01' }), item(2, { dueDate: '2027-01-02' }), item(3, { dueDate: '2027-01-03' })], nextCursor: 'c2' }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(by, new Set())
    await flush()
    const more = store.loadMore('')
    await store.recheck(new Set(['id-2']))
    expect(keys(store)).toEqual(['NEX-1', 'NEX-3'])
    release()
    await more
    await flush()
    expect(keys(store)).toEqual(['NEX-1', 'NEX-3', 'NEX-4', 'NEX-2', 'NEX-5'])
    // once more, and not for ever
    expect(calls.filter((c) => c.input.query?.id)).toHaveLength(2)
    await store.recheck(new Set(['id-2']))
    await flush()
    expect(calls.filter((c) => c.input.query?.id)).toHaveLength(3)
  })

  test('an item that changes while the first page is on its way is read again when the page is there', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((r) => (release = r))
    const { client, calls } = fakeClient((c) => (c.input.query?.id ? { items: [item(1, { title: 'New name', version: 2 })], nextCursor: null } : held.then(() => ({ items: [item(1), item(2)], nextCursor: null }))))
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    await store.recheck(new Set(['id-1']))
    release()
    await flush()
    await flush()
    expect(store.getSnapshot().sections[0]!.items.map((i) => i.title)).toEqual(['New name', 'Item 2'])
    expect(calls.filter((c) => c.input.query?.id)).toHaveLength(2)
  })

  test('grouped: counts first, then the open groups with their value; folded and empty groups read nothing until opened', async () => {
    const { client, calls } = fakeClient((c) => {
      if (c.id === 'specs.workItems.groups') return { groupBy: 'assignee', total: 5, truncated: false, groups: [{ value: 'u1', name: 'Ann', count: 2 }, { value: 'u2', name: 'Bo', count: 0 }, { value: null, name: null, count: 3 }] }
      const who = (c.input.query?.assignee as string[])[0]
      return who === 'u1' ? { items: [item(1, { assigneeId: 'u1' }), item(2, { assigneeId: 'u1' })], nextCursor: null } : { items: [item(3), item(4), item(5)], nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery({ ...Q, filters: { status: ['ready'] }, group: 'assignee' }, new Set([NONE]))
    await flush()
    expect(calls.map((c) => c.id)).toEqual(['specs.workItems.groups', 'specs.workItems.list'])
    expect(calls[0]!.input.query).toEqual({ status: ['ready'], groupBy: 'assignee' })
    // the group's field is asked for, so an edited item can be told where it belongs
    expect(calls[1]!.input.query).toMatchObject({ status: ['ready'], assignee: ['u1'], fields: ['assigneeId', 'status', 'title'] })
    expect(store.getSnapshot().total).toBe(5)
    expect(store.getSnapshot().sections.map((s) => [s.id, s.items.length, s.complete, s.collapsed])).toEqual([
      ['u1', 2, true, false],
      ['u2', 0, true, false],
      [NONE, 0, false, true],
    ])
    store.setQuery({ ...Q, filters: { status: ['ready'] }, group: 'assignee' }, new Set())
    await store.loadMore(NONE)
    expect(calls[2]!.input.query).toMatchObject({ assignee: ['none'] })
    expect(keys(store, NONE)).toEqual(['NEX-3', 'NEX-4', 'NEX-5'])
  })

  test('WI-4: a fold made while the first pages are read is kept when they arrive (a project\'s own Done column folds once its statuses are read)', async () => {
    let release: () => void = () => {}
    const held = new Promise<void>((r) => (release = r))
    const { client } = fakeClient((c) => {
      if (c.id === 'specs.workItems.groups') return { groupBy: 'status', total: 1, truncated: false, groups: [{ value: 's-qa', name: null, count: 1 }, { value: 's-done', name: null, count: 0 }] }
      return held.then(() => ({ items: [item(1, { status: 'in_review', statusId: 's-qa' })], nextCursor: null }))
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    const query: TableQuery = { ...Q, group: 'status' }
    store.setQuery(query, new Set(['done', 'canceled']))
    await flush()
    // the statuses arrive while the first page is read: their Done column folds
    store.setQuery(query, new Set(['done', 'canceled', 's-done']))
    release()
    await flush()
    await flush()
    expect(store.getSnapshot().sections.map((s) => [s.id, s.collapsed, s.items.length])).toEqual([
      ['s-qa', false, 1],
      ['s-done', true, 0],
    ])
  })

  test('the counts By phase that the page asked for before it was drawn are taken by the first read, once', async () => {
    const ahead = { groupBy: 'phase', total: 1, truncated: false, groups: [{ value: 'p-1', name: 'Alpha', count: 1 }] }
    const later = { ...ahead, total: 2, groups: [{ value: 'p-1', name: 'Alpha', count: 2 }] }
    let asked = 0
    const make = (answer: () => Promise<unknown> | null) => {
      const fake = fakeClient((c) => (c.id === 'specs.workItems.groups' ? later : { items: [item(1, { phaseId: 'p-1' })], nextCursor: null }))
      return { ...fake, store: new TableStore(fake.client, { orgId: ORG, projectId: PROJECT }, { phaseGroups: () => (asked++, answer() as never) }) }
    }
    const byPhase: TableQuery = { ...Q, group: 'phase' }
    const { store, calls } = make(() => Promise.resolve(ahead))
    store.setQuery(byPhase, new Set())
    await flush()
    expect(calls.map((c) => c.id)).toEqual(['specs.workItems.list'])
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', total: 1 })
    await store.refresh()
    expect(calls.map((c) => c.id)).toEqual(['specs.workItems.list', 'specs.workItems.groups', 'specs.workItems.list'])
    expect(store.getSnapshot().total).toBe(2)
    expect(asked).toBe(1)

    // it was not asked for, or failed: the first read asks by itself
    for (const none of [() => null, () => Promise.resolve(null)]) {
      const other = make(none)
      other.store.setQuery(byPhase, new Set())
      await flush()
      expect(other.calls.map((c) => c.id)).toEqual(['specs.workItems.groups', 'specs.workItems.list'])
    }

    // a list that opens with a filter, or without phases, has no use for them, nor has what it shows after that
    const others: TableQuery[] = [{ ...byPhase, filters: { status: ['ready'] } }, { ...Q, group: 'status' }, Q]
    for (const query of others) {
      const other = make(() => Promise.resolve(ahead))
      other.store.setQuery(query, new Set())
      await flush()
      other.store.setQuery(byPhase, new Set())
      await flush()
      expect(other.calls.at(-2)).toMatchObject({ id: 'specs.workItems.groups', input: { query: { groupBy: 'phase' } } })
      expect(other.store.getSnapshot().total).toBe(2)
    }
  })

  test("WI-5: a relative phase filter sends the viewer's time zone with the counts and each page", async () => {
    const tz = viewerTimeZone()
    const { client, calls } = fakeClient((c) => (c.id === 'specs.workItems.groups' ? { groupBy: 'status', total: 1, truncated: false, groups: [{ value: 'ready', name: null, count: 1 }] } : { items: [item(1)], nextCursor: null }))
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery({ ...Q, filters: { phase: ['current'] }, group: 'status' }, new Set())
    await flush()
    expect(calls.map((c) => c.id)).toEqual(['specs.workItems.groups', 'specs.workItems.list'])
    expect(calls[0]!.input.query).toEqual({ phase: ['current'], groupBy: 'status', ...(tz ? { tz } : {}) })
    expect(calls[1]!.input.query).toMatchObject({ phase: ['current'], status: ['ready'], ...(tz ? { tz } : {}) })
    // a phase named by its id sends none
    store.setQuery({ ...Q, filters: { phase: ['00000000-0000-4000-8000-0000000000f1'] } }, new Set())
    await flush()
    expect(calls[2]!.input.query).not.toHaveProperty('tz')
  })

  test('a first read that fails shows the error; a quiet read again that fails keeps the rows', async () => {
    let fail = true
    const { client } = fakeClient(() => {
      if (fail) throw err(503, 'unavailable')
      return { items: [item(1)], nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    await flush()
    expect(store.getSnapshot().status).toBe('error')
    fail = false
    await store.refresh()
    expect(keys(store)).toEqual(['NEX-1'])
    fail = true
    await store.refresh()
    expect(store.getSnapshot().status).toBe('ready')
    expect(keys(store)).toEqual(['NEX-1'])
  })

  test('"My work" reads its own route', async () => {
    const { client, calls } = fakeClient(() => ({ items: [], nextCursor: null }))
    const store = new TableStore(client, { orgId: ORG, projectId: null })
    store.setQuery({ ...Q, group: 'status' }, new Set())
    await flush()
    expect(calls.map((c) => [c.id, c.input.params])).toEqual([['specs.workItems.myWork', { orgId: ORG }]])
  })
})

describe('live changes', () => {
  test('changed items are read with their ids and the view\'s filters, then move to their group and place; counts follow', async () => {
    let phase: 'first' | 'after' = 'first'
    const { client, calls } = fakeClient((c) => {
      if (c.id === 'specs.workItems.groups')
        return { groupBy: 'status', total: 3, truncated: false, groups: phase === 'first' ? [{ value: 'ready', name: null, count: 2 }, { value: 'in_progress', name: null, count: 1 }] : [{ value: 'ready', name: null, count: 1 }, { value: 'in_progress', name: null, count: 2 }] }
      if (c.input.query?.id) return { items: [item(1, { status: 'in_progress' })], nextCursor: null }
      const s = (c.input.query?.status as string[])[0]
      return s === 'ready' ? { items: [item(1), item(2)], nextCursor: null } : { items: [item(3, { status: 'in_progress' })], nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery({ ...Q, group: 'status' }, new Set())
    await flush()
    phase = 'after'
    await store.recheck(new Set(['id-1']))
    const read = calls.find((c) => c.input.query?.id)!
    expect(read.input.query).toMatchObject({ id: ['id-1'], limit: 50 })
    expect(read.input.query?.status).toBeUndefined()
    expect(keys(store, 'ready')).toEqual(['NEX-2'])
    expect(keys(store, 'in_progress')).toEqual(['NEX-1', 'NEX-3'])
    expect(store.getSnapshot().sections.map((s) => s.count)).toEqual([1, 2])
  })

  test('an item that no longer matches leaves; more than 50 at once reads from the top', async () => {
    const { client, calls } = fakeClient((c) => (c.input.query?.id ? { items: [], nextCursor: null } : { items: [item(1), item(2)], nextCursor: null }))
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    await flush()
    await store.recheck(new Set(['id-2']))
    expect(keys(store)).toEqual(['NEX-1'])
    const before = calls.length
    await store.recheck(new Set(Array.from({ length: 51 }, (_, i) => `id-${i}`)))
    expect(calls.length).toBe(before + 1)
    expect(calls.at(-1)!.input.query?.id).toBeUndefined()
    expect(keys(store)).toEqual(['NEX-1', 'NEX-2'])
  })
})

describe('edits', () => {
  test('shown at once, sent with the version read, replaced by the answer', async () => {
    let release: (v: unknown) => void = () => {}
    const { client, calls } = fakeClient((c) => {
      if (c.id === 'specs.workItems.update') return new Promise((r) => (release = r))
      return { items: [item(1, { priority: 'low' })], nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    await flush()
    const saved = store.edit('id-1', { priority: 'high' }, { priority: 'high' })
    expect(store.getSnapshot().sections[0]!.items[0]!.priority).toBe('high')
    expect(store.getSnapshot().saving.has('id-1')).toBe(true)
    expect(calls.at(-1)).toMatchObject({ id: 'specs.workItems.update', input: { params: { orgId: ORG, key: 'NEX-1' }, body: { priority: 'high', version: 1 } } })
    release({ ...item(1), priority: 'high', version: 2, links: [] })
    expect(await saved).toBe(true)
    expect(store.getSnapshot().sections[0]!.items[0]).toMatchObject({ priority: 'high', version: 2 })
    expect(store.getSnapshot().sections[0]!.items[0]).not.toHaveProperty('links')
    expect(store.getSnapshot().saving.size).toBe(0)
  })

  test('a change that fails when nobody looks at the list any more is told elsewhere, and can be sent again from there', async () => {
    let down = true
    const { client, calls } = fakeClient((c) => {
      if (c.id !== 'specs.workItems.update') return { items: [item(1)], nextCursor: null }
      if (down) throw err(503, 'unavailable')
      return { ...item(1), status: 'in_review', version: 2 }
    })
    const unheard: WriteFailure[] = []
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT }, { onUnheard: (failure) => unheard.push(failure) })
    const leave = store.subscribe(() => {})
    store.setQuery(Q, new Set())
    await flush()
    await store.edit('id-1', { status: 'in_review' }, { status: 'in_review' })
    expect(unheard).toEqual([])
    const away = store.edit('id-1', { status: 'in_review' }, { status: 'in_review' })
    leave()
    await away
    expect(unheard).toHaveLength(1)
    expect(unheard[0]).toMatchObject({ kind: 'notSaved', keys: ['NEX-1'] })
    // it fails once more, and is told once more
    unheard[0]!.retry!()
    await flush()
    expect(unheard).toHaveLength(2)
    down = false
    unheard[1]!.retry!()
    await flush()
    expect(calls.filter((c) => c.id === 'specs.workItems.update')).toHaveLength(4)
    expect(unheard).toHaveLength(2)
  })

  test('a 503 puts the row back and keeps the change for Try again, which sends it again', async () => {
    let down = true
    const { client, calls } = fakeClient((c) => {
      if (c.id === 'specs.workItems.update') {
        if (down) throw err(503, 'unavailable')
        return { ...item(1), status: 'in_review', version: 2 }
      }
      // the read again after the save gives the stored item
      if (c.input.query?.id && !down) return { items: [item(1, { status: 'in_review', version: 2 })], nextCursor: null }
      return { items: [item(1)], nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    await flush()
    expect(await store.edit('id-1', { status: 'in_review' }, { status: 'in_review' })).toBe(false)
    const failed = store.getSnapshot()
    expect(failed.sections[0]!.items[0]!.status).toBe('ready')
    expect(failed.failure).toMatchObject({ kind: 'notSaved', keys: ['NEX-1'] })
    down = false
    failed.failure!.retry!()
    await flush()
    await flush()
    expect(calls.filter((c) => c.id === 'specs.workItems.update')).toHaveLength(2)
    expect(store.getSnapshot().failure).toBeNull()
    expect(store.getSnapshot().sections[0]!.items[0]).toMatchObject({ status: 'in_review', version: 2 })
  })

  test('a 409 puts the row back, reads the other person\'s change and offers no retry; a 422 says why', async () => {
    const { client, calls } = fakeClient((c) => {
      if (c.id === 'specs.workItems.update') throw (c.input.body?.status === 'blocked' ? err(422, 'blocked_reason_required') : err(409, 'version_conflict'))
      if (c.input.query?.id) return { items: [item(1, { title: 'Theirs', version: 3 })], nextCursor: null }
      return { items: [item(1)], nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    await flush()
    await store.edit('id-1', { title: 'Mine' }, { title: 'Mine' })
    expect(store.getSnapshot().failure).toMatchObject({ kind: 'conflict', retry: null })
    await flush()
    expect(calls.some((c) => (c.input.query?.id as string[] | undefined)?.[0] === 'id-1')).toBe(true)
    expect(store.getSnapshot().sections[0]!.items[0]).toMatchObject({ title: 'Theirs', version: 3 })
    await store.edit('id-1', { status: 'blocked' }, { status: 'blocked' })
    expect(store.getSnapshot().failure).toMatchObject({ kind: 'refused', retry: null })
    expect(store.getSnapshot().sections[0]!.items[0]!.status).toBe('ready')
  })

  test('no answer within the time allowed is "not saved", and nothing is left half-changed', async () => {
    const { client } = fakeClient((c) => {
      if (c.id === 'specs.workItems.update') {
        const signal = c.opts?.signal
        return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
      }
      return { items: [item(1)], nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT }, { writeTimeoutMs: 10 })
    store.setQuery(Q, new Set())
    await flush()
    expect(await store.edit('id-1', { dueDate: '2027-01-05' }, { dueDate: '2027-01-05' })).toBe(false)
    expect(store.getSnapshot().failure?.kind).toBe('notSaved')
    expect(store.getSnapshot().sections[0]!.items[0]!.dueDate).toBeUndefined()
  })
})

describe('bulk edits', () => {
  test('the items with their versions and one idempotency key, which Try again sends again', async () => {
    let down = true
    const { client, calls } = fakeClient((c) => {
      if (c.id === 'specs.workItems.bulk') {
        if (down) throw err(503, 'unavailable')
        return { changed: 2, items: [] }
      }
      return { items: [item(1), item(2, { version: 4 })], nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    await flush()
    expect(await store.bulk(['id-1', 'id-2'], { assignee: null, priority: 'high' })).toBe(false)
    const first = calls.find((c) => c.id === 'specs.workItems.bulk')!
    expect(first.input.body).toEqual({ items: [{ key: 'NEX-1', version: 1 }, { key: 'NEX-2', version: 4 }], set: { assignee: null, priority: 'high' } })
    expect(first.opts?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/)
    down = false
    store.getSnapshot().failure!.retry!()
    await flush()
    const sent = calls.filter((c) => c.id === 'specs.workItems.bulk')
    expect(sent).toHaveLength(2)
    expect(sent[1]!.opts?.idempotencyKey).toBe(first.opts!.idempotencyKey!)
    expect(store.getSnapshot().failure).toBeNull()
  })

  test('a 409 names the stale keys and reads them again; "My work" has no bulk edit', async () => {
    const { client } = fakeClient((c) => {
      if (c.id === 'specs.workItems.bulk') throw err(409, 'version_conflict', { stale: [{ key: 'NEX-2', version: 5 }] })
      return { items: [item(1), item(2)], nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    await flush()
    await store.bulk(['id-1', 'id-2'], { status: 'done' })
    expect(store.getSnapshot().failure).toMatchObject({ kind: 'conflict', keys: ['NEX-2'] })
    const mine = new TableStore(client, { orgId: ORG, projectId: null })
    mine.setQuery(Q, new Set())
    await flush()
    expect(await mine.bulk(['id-1'], { status: 'done' })).toBe(false)
  })

  test('more than one call takes go in groups; what was changed before a refusal stays, and Undo takes all of it back', async () => {
    const many = Array.from({ length: 450 }, (_, n) => item(n + 1))
    let refused = 'NEX-300'
    let down = false
    const { client, calls } = fakeClient((c) => {
      if (c.id !== 'specs.workItems.bulk') return { items: many, nextCursor: null }
      const { items } = c.input.body as { items: Array<{ key: string; version: number }> }
      if (items.length > 200) throw err(400, 'validation_failed')
      if (items.some((i) => i.key === refused)) throw err(409, 'version_conflict', { stale: [{ key: refused, version: 5 }] })
      if (down && items.some((i) => i.key === 'NEX-401')) throw err(503, 'unavailable')
      return { changed: items.length, items: items.map((i) => ({ key: i.key, version: i.version + 1 })), before: items.map((i) => ({ key: i.key, priority: 'low' })) }
    })
    const sent = () => calls.filter((c) => c.id === 'specs.workItems.bulk').map((c) => (c.input.body as { items: unknown[] }).items.length)
    const heard: Array<{ changed: number; left: string[] }> = []
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.onBulk = (result) => heard.push(result)
    store.setQuery(Q, new Set())
    await flush()
    expect(await store.bulk(many.map((i) => i.id), { priority: 'high' })).toBe(false)
    expect(sent()).toEqual([200, 200])
    expect(heard).toEqual([{ changed: 200, left: many.slice(200).map((i) => i.id) }])
    expect(store.getSnapshot()).toMatchObject({ bulkBusy: false, failure: { kind: 'conflict', keys: ['NEX-300'], retry: null } })
    expect(store.canTakeBack).toBe(true)

    // the rest again: the last group gets no answer, and Try again sends only that one, with the key it had
    refused = ''
    down = true
    expect(await store.bulk(heard[0]!.left, { priority: 'high' })).toBe(false)
    expect(heard[1]).toEqual({ changed: 200, left: many.slice(400).map((i) => i.id) })
    down = false
    store.getSnapshot().failure!.retry!()
    await flush()
    expect(sent().slice(2)).toEqual([200, 50, 50])
    const keys = calls.filter((c) => c.id === 'specs.workItems.bulk').map((c) => c.opts?.idempotencyKey)
    expect(keys[4]).toBe(keys[3]!)
    expect(new Set(keys).size).toBe(4)
    expect(heard[2]).toEqual({ changed: 250, left: [] })
    expect(store.getSnapshot().failure).toBeNull()
    expect(await store.takeBack()).toEqual({ kept: [] })
    expect(sent().slice(5)).toEqual([200, 50])
  })

  test('Undo gives each item what it had: one change for all that had the same, and one that was canceled goes back alone (#1865)', async () => {
    const before = [
      { key: 'NEX-1', status: 'todo' as const, statusId: null, blockedReason: null },
      { key: 'NEX-2', status: 'blocked' as const, statusId: null, blockedReason: 'The bank' },
      { key: 'NEX-3', status: 'todo' as const, statusId: null, blockedReason: null },
      { key: 'NEX-4', status: 'canceled' as const, statusId: null, blockedReason: null },
    ]
    const { client, calls } = fakeClient((c) => {
      const body = c.input.body as { items: Array<{ key: string; version: number }> }
      if (c.id === 'specs.workItems.bulk') return { changed: body.items.length, items: body.items.map((i) => ({ key: i.key, version: i.version + 1 })), before }
      if (c.id === 'specs.workItems.update') return { ...item(4), version: 3 }
      return { items: [item(1), item(2), item(3), item(4)], nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    await flush()
    expect(store.canTakeBack).toBe(false)
    expect(await store.bulk(['id-1', 'id-2', 'id-3', 'id-4'], { status: 'in_review' })).toBe(true)
    expect(store.canTakeBack).toBe(true)
    expect(await store.takeBack()).toEqual({ kept: [] })
    expect(calls.filter((c) => c.id === 'specs.workItems.bulk').slice(1).map((c) => c.input.body)).toEqual([
      { items: [{ key: 'NEX-1', version: 2 }, { key: 'NEX-3', version: 2 }], set: { status: 'todo' } },
      { items: [{ key: 'NEX-2', version: 2 }], set: { status: 'blocked', blockedReason: 'The bank' } },
    ])
    expect(calls.filter((c) => c.id === 'specs.workItems.update').map((c) => [c.input.params?.key, c.input.body])).toEqual([['NEX-4', { status: 'canceled', version: 2 }]])
    // once is enough
    expect(store.canTakeBack).toBe(false)
    expect(await store.takeBack()).toBeNull()
  })

  test('Undo leaves what somebody changed or deleted meanwhile, says which, and goes on after a lost answer without doing it twice', async () => {
    let down = true
    let undoing = false
    const { client, calls } = fakeClient((c) => {
      const body = c.input.body as { items: Array<{ key: string; version: number }>; set: Record<string, unknown> }
      if (c.id !== 'specs.workItems.bulk') return { items: [item(1), item(2), item(3)], nextCursor: null }
      if (!undoing) return { changed: 3, items: body.items.map((i) => ({ key: i.key, version: 2 })), before: [1, 2, 3].map((n) => ({ key: `NEX-${n}`, priority: 'low' })) }
      if (body.items.some((i) => i.key === 'NEX-2')) throw err(409, 'version_conflict', { stale: [{ key: 'NEX-2', version: 3 }] })
      const gone = body.items.findIndex((i) => i.key === 'NEX-3')
      if (gone >= 0) throw err(400, 'validation_failed', [{ path: `body.items.${gone}.key`, message: 'must be a work item of this project' }])
      if (down) throw err(503, 'unavailable')
      return { changed: 1, items: [{ key: 'NEX-1', version: 3 }] }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(Q, new Set())
    await flush()
    await store.bulk(['id-1', 'id-2', 'id-3'], { priority: 'urgent' })
    undoing = true
    expect(await store.takeBack()).toBeNull()
    expect(store.getSnapshot()).toMatchObject({ bulkBusy: false, failure: { kind: 'notSaved' } })
    expect(store.canTakeBack).toBe(true)
    down = false
    expect(await store.takeBack()).toEqual({ kept: ['NEX-2', 'NEX-3'] })
    const last = calls.filter((c) => c.id === 'specs.workItems.bulk' && (c.input.body as { items: unknown[] }).items.length === 1)
    expect(last.map((c) => c.input.body)).toEqual([1, 2].map(() => ({ items: [{ key: 'NEX-1', version: 2 }], set: { priority: 'low' } })))
    expect(new Set(last.map((c) => c.opts?.idempotencyKey)).size).toBe(1)
  })

  test('what takes a bulk edit back: only the fields it wrote, and only the labels that came or went', () => {
    expect(bulkBackOf([], { status: 'done' })).toBeNull()
    expect(bulkBackOf([{ key: 'NEX-1', labels: ['UI', 'old'] }, { key: 'NEX-2', labels: ['api'] }], { labelsAdd: ['ui', 'api'], labelsRemove: ['OLD'] })).toEqual({
      groups: [
        { keys: ['NEX-1'], set: { labelsRemove: ['api'], labelsAdd: ['old'] } },
        { keys: ['NEX-2'], set: { labelsRemove: ['ui'] } },
      ],
      canceled: [],
    })
    // a status of the project's own goes back by its id; empty fields are emptied again
    expect(bulkBackOf([{ key: 'NEX-1', status: 'in_progress', statusId: 's-1', blockedReason: null, assigneeId: null, phaseId: null, dueDate: null }], { status: 'done' })).toEqual({
      groups: [{ keys: ['NEX-1'], set: { statusId: 's-1', assignee: null, phase: null, dueDate: null } }],
      canceled: [],
    })
  })

  test('which failures are "not saved"', () => {
    expect(failureKind(err(503, 'unavailable'))).toBe('notSaved')
    expect(failureKind(err(0, 'network'))).toBe('notSaved')
    expect(failureKind(Object.assign(new Error('t'), { code: 'timeout' }))).toBe('notSaved')
    expect(failureKind(err(409, 'version_conflict'))).toBe('conflict')
    expect(failureKind(err(403, 'forbidden'))).toBe('refused')
    expect(failureKind(err(401, 'unauthenticated'))).toBe('refused')
    expect(staleKeys(err(409, 'version_conflict', { stale: [{ key: 'NEX-1', version: 2 }, { nope: 1 }] }))).toEqual(['NEX-1'])
  })
})

describe('WRK-4: to another group of the list', () => {
  const list = (answerUpdate: (c: Call) => unknown) => {
    const stored = new Map([item(1, { phaseId: 'a' }), item(2, { phaseId: 'a' }), item(3, { phaseId: 'a' }), item(4, { phaseId: 'b' }), item(9, { phaseId: 'b' })].map((i) => [i.id, i]))
    const fake = fakeClient((c) => {
      const of = (id: string) => [...stored.values()].filter((i) => (i.phaseId ?? 'none') === id)
      if (c.id === 'specs.workItems.groups') return { groupBy: 'phase', total: stored.size, truncated: false, groups: ['a', 'b', 'c'].map((value) => ({ value, name: value.toUpperCase(), count: of(value).length })) }
      if (c.id === 'specs.workItems.update')
        return Promise.resolve(answerUpdate(c)).then((a) => {
          stored.set((a as WorkItemListItem).id, a as WorkItemListItem)
          return a
        })
      const ids = c.input.query?.id as string[] | undefined
      return { items: ids ? ids.map((id) => stored.get(id)).filter((i) => i !== undefined) : of((c.input.query?.phase as string[])[0]!), nextCursor: null }
    })
    return { ...fake, stored }
  }
  const LQ: TableQuery = { filters: {}, sort: [], group: 'phase', fields: ['status', 'title'] }
  const toB = { sectionId: 'b', value: 'b', name: 'B' }
  const change = { phaseId: 'b' }
  const open = async (answer: (c: Call) => unknown) => {
    const all = list(answer)
    const store = new TableStore(all.client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(LQ, new Set())
    await flush()
    await flush()
    return { ...all, store }
  }

  test('it stands in the other group at once, at the place that the order gives it, and only its field is sent, with the version seen', async () => {
    let answer: (item: WorkItemListItem) => void = () => {}
    const { store, calls } = await open(() => new Promise((r) => (answer = r)))
    const moving = store.regroup('id-2', toB, change, change, 1)
    expect([keys(store, 'a'), keys(store, 'b')]).toEqual([['NEX-1', 'NEX-3'], ['NEX-2', 'NEX-4', 'NEX-9']])
    expect(store.getSnapshot().sections.map((s) => s.count)).toEqual([2, 3, 0])
    expect(store.getSnapshot().saving.has('id-2')).toBe(true)
    // A second press while the first is on its way sends nothing
    expect(await store.regroup('id-2', { sectionId: 'c', value: 'c', name: 'C' }, { phaseId: 'c' }, { phaseId: 'c' })).toBeNull()
    answer(item(2, { phaseId: 'b', version: 2 }))
    expect((await moving)?.version).toBe(2)
    await flush()
    const writes = calls.filter((c) => c.id === 'specs.workItems.update')
    expect(writes.map((c) => c.input)).toEqual([{ params: { orgId: ORG, key: 'NEX-2' }, body: { phaseId: 'b', version: 1 } }])
    expect(keys(store, 'b')).toEqual(['NEX-2', 'NEX-4', 'NEX-9'])
    expect(store.getSnapshot().saving.size).toBe(0)
  })

  test('refused, it stands where it was, in both groups with the counts of before; Try again moves it', async () => {
    let isDown = true
    const { store } = await open(() => {
      if (isDown) throw err(503, 'unavailable')
      return item(3, { phaseId: 'b', version: 2 })
    })
    expect(await store.regroup('id-3', toB, change, change)).toBeNull()
    expect([keys(store, 'a'), keys(store, 'b')]).toEqual([['NEX-1', 'NEX-2', 'NEX-3'], ['NEX-4', 'NEX-9']])
    expect(store.getSnapshot().sections.map((s) => s.count)).toEqual([3, 2, 0])
    expect(store.getSnapshot().failure).toMatchObject({ kind: 'notSaved', keys: ['NEX-3'] })
    isDown = false
    store.getSnapshot().failure!.retry!()
    await flush()
    await flush()
    expect(keys(store, 'b')).toEqual(['NEX-3', 'NEX-4', 'NEX-9'])
    expect(store.getSnapshot().failure).toBeNull()
  })

  test('two people move the same item: the later one is told, and the item stands where the first one put it', async () => {
    const { store, stored } = await open(() => {
      throw err(409, 'version_conflict')
    })
    stored.set('id-1', item(1, { phaseId: 'c', version: 2 }))
    expect(await store.regroup('id-1', toB, change, change, 1)).toBeNull()
    await flush()
    await flush()
    expect([keys(store, 'a'), keys(store, 'b'), keys(store, 'c')]).toEqual([['NEX-2', 'NEX-3'], ['NEX-4', 'NEX-9'], ['NEX-1']])
    expect(store.getSnapshot().failure).toMatchObject({ kind: 'conflict', keys: ['NEX-1'], retry: null })
  })

  test('into a phase that had no items, and one that the list does not know yet', async () => {
    const { store } = await open((c) => item(1, { phaseId: (c.input.body as { phaseId: string }).phaseId, version: 2 }))
    const moving = store.regroup('id-1', { sectionId: 'new', value: 'new', name: 'New' }, { phaseId: 'new' }, { phaseId: 'new' })
    expect(keys(store, 'new')).toEqual(['NEX-1'])
    expect(await moving).not.toBeNull()
    expect(await store.regroup('id-unknown', toB, change, change)).toBeNull()
  })

  test('a list that is opened shows its first group as soon as it is there, and the groups under it together after it', async () => {
    const groups = { groupBy: 'phase', total: 123, truncated: false, groups: [{ value: 'p-1', name: 'Alpha', count: 60 }, { value: 'p-2', name: 'Beta', count: 1 }, { value: 'p-3', name: 'Gamma', count: 2 }, { value: 'p-4', name: 'Delta', count: 60 }] }
    const open = async (rows = 40) => {
      const answers = new Map<string, { resolve(page: unknown): void; reject(error: unknown): void }>()
      const fake = fakeClient((c) => (c.id === 'specs.workItems.groups' ? groups : new Promise((resolve, reject) => answers.set(String((c.input as { query: { phase: string[] } }).query.phase), { resolve, reject }))))
      const store = new TableStore(fake.client, { orgId: ORG, projectId: PROJECT })
      store.readingOrder = (sections) => [...sections]
      store.setQuery({ ...Q, group: 'phase' }, new Set(['p-4']))
      await flush()
      expect([...answers.keys()]).toEqual(['p-1', 'p-2', 'p-3'])
      const first = () => answers.get('p-1')!.resolve({ items: Array.from({ length: rows }, (_, i) => item(i + 1, { phaseId: 'p-1' })), nextCursor: 'more' })
      return { ...fake, store, answers, first }
    }
    const state = (store: TableStore) => store.getSnapshot().sections.map((s) => [s.value, s.items.length, s.status, s.collapsed])

    const a = await open()
    expect(a.store.getSnapshot().status).toBe('loading')
    a.first()
    await flush()
    expect(a.store.getSnapshot()).toMatchObject({ status: 'ready', total: 123 })
    expect(state(a.store)).toEqual([['p-1', 40, 'idle', false], ['p-2', 0, 'loading', false], ['p-3', 0, 'loading', false], ['p-4', 0, 'idle', true]])
    // nobody asks a second time for a group that is on its way, and what a person folds meanwhile stays folded
    void a.store.loadMore('p-2')
    a.store.setQuery({ ...Q, group: 'phase' }, new Set(['p-4', 'p-3']))
    a.answers.get('p-2')!.resolve({ items: [item(100, { phaseId: 'p-2' })], nextCursor: null })
    await flush()
    expect(state(a.store)[1]).toEqual(['p-2', 0, 'loading', false])
    a.answers.get('p-3')!.resolve({ items: [item(101, { phaseId: 'p-3' }), item(102, { phaseId: 'p-3' })], nextCursor: null })
    await flush()
    expect(state(a.store)).toEqual([['p-1', 40, 'idle', false], ['p-2', 1, 'idle', false], ['p-3', 2, 'idle', true], ['p-4', 0, 'idle', true]])
    expect(a.calls.filter((c) => c.id === 'specs.workItems.list')).toHaveLength(3)

    // a group that fails says so in its own place and can be asked for again; the rest of the list stays
    const b = await open()
    b.first()
    b.answers.get('p-2')!.reject(err(503, 'internal_error'))
    b.answers.get('p-3')!.resolve({ items: [item(101, { phaseId: 'p-3' })], nextCursor: null })
    await flush()
    expect(state(b.store).slice(0, 3)).toEqual([['p-1', 40, 'idle', false], ['p-2', 0, 'error', false], ['p-3', 1, 'idle', false]])
    void b.store.loadMore('p-2')
    b.answers.get('p-2')!.resolve({ items: [item(100, { phaseId: 'p-2' })], nextCursor: null })
    await flush()
    expect(state(b.store)[1]).toEqual(['p-2', 1, 'idle', false])

    // a first group that leaves room in the window waits for the ones under it: nothing moves under a person's hand
    const c = await open(3)
    c.first()
    await flush()
    expect(c.store.getSnapshot().status).toBe('loading')
    for (const p of ['p-2', 'p-3']) c.answers.get(p)!.resolve({ items: [item(100, { phaseId: p })], nextCursor: null })
    await flush()
    expect(c.store.getSnapshot().status).toBe('ready')

    // another query meanwhile: the answers of the one before are thrown away
    const d = await open()
    d.first()
    await flush()
    d.store.setQuery({ ...Q, group: 'phase', filters: { status: ['ready'] } }, new Set())
    d.answers.get('p-2')!.resolve({ items: [item(100, { phaseId: 'p-2' })], nextCursor: null })
    d.answers.get('p-3')!.reject(err(503, 'internal_error'))
    await flush()
    expect(d.store.getSnapshot()).toMatchObject({ status: 'loading', error: null, sections: [] })
  })

  test('the first rows are read in the order that the list gives', async () => {
    const all = list(() => null)
    const store = new TableStore(all.client, { orgId: ORG, projectId: PROJECT }, { firstSections: 1 })
    store.readingOrder = (sections) => [...sections].reverse()
    store.setQuery(LQ, new Set())
    await flush()
    await flush()
    expect(all.calls.filter((c) => c.id === 'specs.workItems.list').map((c) => c.input.query?.phase)).toEqual([['b']])
  })
})

describe('an older answer that comes after a newer one (#2490)', () => {
  /** What the server read at each question is fixed then; the answer comes when the test lets it. */
  const late = async (q: Partial<TableQuery> = {}) => {
    const stored = new Map([item(1, { phaseId: 'a' }), item(2, { phaseId: 'a' }), item(3, { phaseId: 'a' }), item(4, { phaseId: 'b' })].map((i) => [i.id, i]))
    const waiting: (() => void)[] = []
    let isLate = false
    const fake = fakeClient((c) => {
      if (c.id === 'specs.workItems.update') {
        const before = [...stored.values()].find((i) => i.key === c.input.params!.key)!
        const { version: _, ...change } = c.input.body!
        const now = { ...before, ...change, version: before.version + 1 } as WorkItemListItem
        stored.set(now.id, now)
        return now
      }
      const of = (id: string) => [...stored.values()].filter((i) => i.phaseId === id)
      const ids = c.input.query?.id as string[] | undefined
      const read = c.id === 'specs.workItems.groups'
        ? { groupBy: 'phase', total: stored.size, truncated: false, groups: ['a', 'b'].map((value) => ({ value, name: value.toUpperCase(), count: of(value).length })) }
        : { items: ids ? ids.flatMap((id) => stored.get(id) ?? []) : c.input.query?.phase ? of((c.input.query.phase as string[])[0]!) : [...stored.values()], nextCursor: null }
      return isLate ? new Promise((r) => waiting.push(() => r(read))) : read
    })
    const store = new TableStore(fake.client, { orgId: ORG, projectId: PROJECT })
    store.setQuery({ filters: {}, sort: [], group: 'phase', fields: ['status', 'title'], ...q }, new Set())
    await flush()
    await flush()
    isLate = true
    const seen: string[] = []
    store.subscribe(() => {
      const now = store.getSnapshot().sections.map((s) => `${s.id}${s.count ?? ''}: ${s.items.map((i) => `${i.number} ${i.title}`).join(', ')}`).join(' | ')
      if (seen.at(-1) !== now) seen.push(now)
    })
    /** Lets the questions from..to (each one of the list asks for its rows and for the groups) have their answers. */
    const answer = async (from: number, to: number) => {
      for (const one of waiting.slice(from, to)) one()
      await flush()
    }
    return { ...fake, store, stored, waiting, seen, answer }
  }
  const to = (phase: string): Parameters<TableStore['regroup']> => ['id-2', { sectionId: phase, value: phase, name: phase.toUpperCase() }, { phaseId: phase }, { phaseId: phase }]
  const there = 'a3: 1 Item 1, 2 Item 2, 3 Item 3 | b1: 4 Item 4'

  for (const [how, first, second] of [['before', 0, 2], ['after', 2, 0]] as const)
    test(`moved and taken back: the reading of the move that is answered ${how} the one of Undo moves nothing again`, async () => {
      const { store, waiting, seen, answer } = await late()
      await store.regroup(...to('b'))
      await store.regroup(...to('a'))
      expect(waiting).toHaveLength(4)
      expect(seen.at(-1)).toBe(there)
      const shown = seen.length
      await answer(first, first + 2)
      await answer(second, second + 2)
      expect(seen.slice(shown)).toEqual([])
      expect(store.getSnapshot().total).toBe(4)
      // and a later change of somebody else still comes
      expect(waiting).toHaveLength(4)
    })

  test('a name that was written twice stays the second one', async () => {
    const { store, seen, answer } = await late({ group: null })
    await store.edit('id-1', { title: 'One' }, { title: 'One' })
    await store.edit('id-1', { title: 'Two' }, { title: 'Two' })
    const shown = seen.length
    await answer(1, 2)
    await answer(0, 1)
    expect(seen.slice(shown)).toEqual([])
    expect(seen.at(-1)).toContain('1 Two')
  })

  test('what a colleague changed is read late: the newest reading stands, and an item that only the older one asked for is not lost', async () => {
    const { store, stored, answer, waiting } = await late()
    stored.set('id-1', item(1, { phaseId: 'b', version: 2 }))
    stored.set('id-3', item(3, { phaseId: 'b', version: 2, title: 'Three' }))
    const older = store.recheck(new Set(['id-1', 'id-3']))
    stored.set('id-1', item(1, { phaseId: 'a', version: 3, title: 'One' }))
    const newer = store.recheck(new Set(['id-1']))
    await answer(2, 4)
    await newer
    await answer(0, 2)
    // item 3 is asked for once more, with the groups as they are now
    expect(waiting).toHaveLength(6)
    await answer(4, 6)
    await older
    expect([keys(store, 'a'), keys(store, 'b')]).toEqual([['NEX-1', 'NEX-2'], ['NEX-3', 'NEX-4']])
    expect(store.getSnapshot().sections.map((s) => s.count)).toEqual([2, 2])
    expect(store.getSnapshot().sections[0]!.items[0]!.title).toBe('One')
  })

  test('an item that a colleague deleted does not come back with the answer from before', async () => {
    const { store, stored, answer } = await late()
    stored.set('id-3', item(3, { phaseId: 'a', version: 2, title: 'Three' }))
    const older = store.recheck(new Set(['id-3']))
    stored.delete('id-3')
    const newer = store.recheck(new Set(['id-3']))
    await answer(2, 4)
    await newer
    await answer(0, 2)
    await older
    expect(keys(store, 'a')).toEqual(['NEX-1', 'NEX-2'])
    expect(store.getSnapshot()).toMatchObject({ total: 3 })
  })

  test('the whole list is read again while somebody moves one item and renames another: neither goes back for a moment', async () => {
    const { store, seen, waiting, answer } = await late()
    const all = store.refresh()
    await flush()
    await answer(0, 1)
    await store.regroup(...to('b'))
    await store.edit('id-4', { title: 'Four' }, { title: 'Four' })
    const shown = seen.length
    expect(seen.at(-1)).toBe('a2: 1 Item 1, 3 Item 3 | b2: 2 Item 2, 4 Four')
    // the two groups, as they were before; then the two items that changed meanwhile
    await answer(1, 3)
    await all
    expect([keys(store, 'a'), keys(store, 'b')]).toEqual([['NEX-1', 'NEX-3'], ['NEX-2', 'NEX-4']])
    expect(store.getSnapshot().sections[1]!.items[1]!.title).toBe('Four')
    await answer(3, waiting.length)
    await answer(3, waiting.length)
    expect(seen.at(-1)).toBe('a2: 1 Item 1, 3 Item 3 | b2: 2 Item 2, 4 Four')
    expect(seen.slice(shown).filter((s) => !/2 Item 2, 4 Four$/.test(s))).toEqual([])
  })

  test('a newer reading that fails leaves the older one its say', async () => {
    const { store, stored, answer, waiting, client } = await late()
    stored.set('id-3', item(3, { phaseId: 'b', version: 2 }))
    const older = store.recheck(new Set(['id-3']))
    const { call } = client
    client.call = (() => Promise.reject(err(503, 'unavailable'))) as never
    await store.recheck(new Set(['id-3']))
    client.call = call
    expect(waiting).toHaveLength(2)
    await answer(0, 2)
    await older
    expect(keys(store, 'b')).toEqual(['NEX-3', 'NEX-4'])
  })
})

describe('board moves', () => {
  /** A board whose server holds the items (a move's answer is stored; the read again by id gives what is stored). */
  const board = (answerMove: (c: Call) => unknown) => {
    const stored = new Map([item(1), item(2), item(3), item(4, { status: 'in_review' })].map((i) => [i.id, i]))
    const fake = fakeClient((c) => {
      if (c.id === 'specs.workItems.groups') return { groupBy: 'status', total: 4, truncated: false, groups: [{ value: 'ready', name: null, count: 3 }, { value: 'in_review', name: null, count: 1 }] }
      if (c.id === 'specs.workItems.move') {
        const answer = answerMove(c) as WorkItemListItem | Promise<WorkItemListItem>
        return Promise.resolve(answer).then((a) => {
          stored.set(a.id, a)
          return a
        })
      }
      const ids = c.input.query?.id as string[] | undefined
      if (ids) return { items: ids.map((id) => stored.get(id)).filter((i) => i !== undefined), nextCursor: null }
      const status = (c.input.query?.status as string[] | undefined)?.[0]
      return { items: [...stored.values()].filter((i) => i.status === status), nextCursor: null }
    })
    return { ...fake, stored }
  }
  const BQ: TableQuery = { filters: {}, sort: ['order'], group: 'status', fields: ['status', 'title', 'orderKey'] }

  test('a card dropped into another column shows there at once, and is sent with its version, its neighbours and the field', async () => {
    let answered: (v: unknown) => void = () => {}
    const { client, calls } = board(() => new Promise((r) => (answered = r)))
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT }, { pageSize: 50, firstSections: 30 })
    store.setQuery(BQ, new Set())
    await flush()
    expect(calls.find((c) => c.id === 'specs.workItems.list')!.input.query).toMatchObject({ limit: 50, sort: ['order'] })
    const done = store.move('id-1', { sectionId: 'in_review', value: 'in_review', name: null, index: 0 }, { status: 'in_review' }, { status: 'in_review' }, 'key-1')
    // shown before the answer: gone from Ready, first in In review
    expect(keys(store, 'ready')).toEqual(['NEX-2', 'NEX-3'])
    expect(keys(store, 'in_review')).toEqual(['NEX-1', 'NEX-4'])
    expect(store.getSnapshot().saving.has('id-1')).toBe(true)
    const move = calls.find((c) => c.id === 'specs.workItems.move')!
    expect(move.input).toEqual({ params: { orgId: ORG, key: 'NEX-1' }, body: { version: 1, before: 'NEX-4', status: 'in_review' } })
    expect(move.opts?.idempotencyKey).toBe('key-1')
    answered({ ...item(1), status: 'in_review', version: 2 })
    expect(await done).toBe(true)
    expect(store.getSnapshot().sections.find((s) => s.id === 'in_review')!.items[0]).toMatchObject({ key: 'NEX-1', version: 2 })
    expect(store.getSnapshot().saving.size).toBe(0)
  })

  test('a reorder in its column sends both neighbours', async () => {
    const { client, calls } = board(() => ({ ...item(3), version: 2 }))
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(BQ, new Set())
    await flush()
    await store.move('id-3', { sectionId: 'ready', value: 'ready', name: null, index: 1 }, {}, {})
    expect(calls.find((c) => c.id === 'specs.workItems.move')!.input.body).toEqual({ version: 1, after: 'NEX-1', before: 'NEX-2' })
    expect(keys(store, 'ready')).toEqual(['NEX-1', 'NEX-3', 'NEX-2'])
  })

  test('a reorder reads its column again: when the server gave every card a key (none had one), the card stays where it was dropped', async () => {
    const { client, calls, stored } = board(() => {
      // the server's spread: every card of the project gets a key, in today's order with the moved card in its place
      stored.set('id-1', { ...stored.get('id-1')!, orderKey: 'a0' })
      stored.set('id-2', { ...stored.get('id-2')!, orderKey: 'a2' })
      return { ...item(3), orderKey: 'a1', version: 2 }
    })
    stored.set('id-4', { ...stored.get('id-4')!, orderKey: 'a3' })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(BQ, new Set())
    await flush()
    expect(keys(store, 'ready')).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    await store.move('id-3', { sectionId: 'ready', value: 'ready', name: null, index: 1 }, {}, {})
    await flush()
    const reread = calls.filter((c) => c.id === 'specs.workItems.list' && c.input.query?.id).at(-1)!
    expect([...(reread.input.query!.id as string[])].sort()).toEqual(['id-1', 'id-2', 'id-3'])
    expect(keys(store, 'ready')).toEqual(['NEX-1', 'NEX-3', 'NEX-2'])
    expect(store.getSnapshot().sections.find((s) => s.id === 'ready')!.items.map((i) => i.orderKey)).toEqual(['a0', 'a1', 'a2'])
  })

  test("someone else's first reorder (a card read again comes with a key, the others were read without) reads the board again", async () => {
    const { client, calls, stored } = board(() => item(1))
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(BQ, new Set())
    await flush()
    // on the server: NEX-3 put between NEX-1 and NEX-2, so every card got a key
    const spread = [item(1, { orderKey: 'a0' }), item(3, { orderKey: 'a1', version: 2 }), item(2, { orderKey: 'a2' }), item(4, { status: 'in_review', orderKey: 'a3' })]
    stored.clear()
    for (const i of spread) stored.set(i.id, i)
    const before = calls.length
    await store.recheck(new Set(['id-3']))
    await flush()
    // a read of each open column from the top, not only NEX-3 put among keys the board does not have
    expect(calls.slice(before).some((c) => c.id === 'specs.workItems.list' && !c.input.query?.id)).toBe(true)
    expect(keys(store, 'ready')).toEqual(['NEX-1', 'NEX-3', 'NEX-2'])
  })

  test('a 503 puts the card back in its column and place, and Try again sends the same move with the same key', async () => {
    let down = true
    const { client, calls } = board(() => {
      if (down) throw err(503, 'unavailable')
      return { ...item(2), status: 'in_review', version: 2 }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(BQ, new Set())
    await flush()
    expect(await store.move('id-2', { sectionId: 'in_review', value: 'in_review', name: null, index: 1 }, { status: 'in_review' }, { status: 'in_review' }, 'key-2')).toBe(false)
    expect(keys(store, 'ready')).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    expect(keys(store, 'in_review')).toEqual(['NEX-4'])
    expect(store.getSnapshot().sections.find((s) => s.id === 'ready')!.items[1]!.status).toBe('ready')
    const failure = store.getSnapshot().failure!
    expect(failure).toMatchObject({ kind: 'notSaved', keys: ['NEX-2'], withChildren: null })
    down = false
    failure.retry!()
    await flush()
    const moves = calls.filter((c) => c.id === 'specs.workItems.move')
    expect(moves).toHaveLength(2)
    expect(moves[1]!.opts?.idempotencyKey).toBe('key-2')
    expect(moves[1]!.input.body).toEqual(moves[0]!.input.body)
    expect(moves[1]!.input.body).toMatchObject({ after: 'NEX-4', status: 'in_review' })
    expect(keys(store, 'in_review')?.sort()).toEqual(['NEX-2', 'NEX-4'])
    expect(keys(store, 'ready')).toEqual(['NEX-1', 'NEX-3'])
  })

  test('a 409 (someone moved it first) puts it back and reads where their move put it', async () => {
    const { client, calls, stored } = board(() => {
      throw err(409, 'version_conflict')
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(BQ, new Set())
    await flush()
    // the other person's move, stored after this board read NEX-1
    stored.set('id-1', item(1, { status: 'in_review', version: 2 }))
    await store.move('id-1', { sectionId: 'done', value: 'done', name: null, index: 0 }, { status: 'done' }, { status: 'done' })
    expect(store.getSnapshot().failure).toMatchObject({ kind: 'conflict', retry: null })
    await flush()
    await flush()
    expect(calls.some((c) => (c.input.query?.id as string[] | undefined)?.[0] === 'id-1')).toBe(true)
    // the stored item is in In review (the other person's move)
    expect(keys(store, 'ready')).toEqual(['NEX-2', 'NEX-3'])
    expect(keys(store, 'in_review')).toContain('NEX-1')
  })

  test('a drop is sent with the version seen at the pickup: a live update of the same card during the drag makes it a 409, not an overwrite (AC14)', async () => {
    let down = true
    const { client, calls, stored } = board((c) => {
      // the server's version check: NEX-1 is at version 2 since the other person's move
      if (c.input.body?.version !== stored.get('id-1')!.version) throw err(409, 'version_conflict')
      if (down) throw err(503, 'unavailable')
      return { ...stored.get('id-1')!, status: 'done', version: 3 }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(BQ, new Set())
    await flush()
    // picked up at version 1; the other person's move to In review comes as a live update during the drag
    stored.set('id-1', item(1, { status: 'in_review', version: 2 }))
    await store.recheck(new Set(['id-1']))
    await flush()
    expect(keys(store, 'in_review')).toContain('NEX-1')
    expect(await store.move('id-1', { sectionId: 'done', value: 'done', name: null, index: 0 }, { status: 'done' }, { status: 'done' }, 'key-9', 1)).toBe(false)
    expect(calls.filter((c) => c.id === 'specs.workItems.move').map((c) => c.input.body?.version)).toEqual([1])
    expect(store.getSnapshot().failure).toMatchObject({ kind: 'conflict', keys: ['NEX-1'], retry: null })
    await flush()
    await flush()
    expect(keys(store, 'in_review')).toContain('NEX-1')
    expect(stored.get('id-1')).toMatchObject({ status: 'in_review', version: 2 })
    // without what the person saw it is sent with the version read now (the store's own), as before: here a 503, and
    // Try again sends the same version again
    expect(await store.move('id-1', { sectionId: 'done', value: 'done', name: null, index: 0 }, { status: 'done' }, { status: 'done' }, 'key-10')).toBe(false)
    down = false
    store.getSnapshot().failure!.retry!()
    await flush()
    expect(calls.filter((c) => c.id === 'specs.workItems.move').map((c) => c.input.body?.version)).toEqual([1, 2, 2])
    expect(store.getSnapshot().failure).toBeNull()
    expect(stored.get('id-1')).toMatchObject({ status: 'done', version: 3 })
  })

  test('Try again after a 503 keeps the version seen at the pickup', async () => {
    let down = true
    const { client, calls } = board(() => {
      if (down) throw err(503, 'unavailable')
      return { ...item(2), status: 'in_review', version: 5 }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(BQ, new Set())
    await flush()
    expect(await store.move('id-2', { sectionId: 'in_review', value: 'in_review', name: null, index: 1 }, { status: 'in_review' }, { status: 'in_review' }, 'key-3', 4)).toBe(false)
    down = false
    store.getSnapshot().failure!.retry!()
    await flush()
    expect(calls.filter((c) => c.id === 'specs.workItems.move').map((c) => [c.input.body?.version, c.opts?.idempotencyKey])).toEqual([
      [4, 'key-3'],
      [4, 'key-3'],
    ])
  })

  test('Canceled with open sub-tasks is refused with their keys; the failure offers to cancel them too, which sends children', async () => {
    const { client, calls } = board((c) => {
      if (!c.input.body?.children) throw err(409, 'conflict', { reason: 'has_children', children: ['NEX-7'] })
      return { ...item(1), status: 'canceled', version: 2 }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery(BQ, new Set())
    await flush()
    await store.move('id-1', { sectionId: 'canceled', value: 'canceled', name: null, index: 0 }, { status: 'canceled' }, { status: 'canceled' })
    const failure = store.getSnapshot().failure!
    expect(failure.kind).toBe('refused')
    expect(keys(store, 'ready')).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    failure.withChildren!()
    await flush()
    expect(calls.filter((c) => c.id === 'specs.workItems.move').map((c) => c.input.body?.children)).toEqual([undefined, true])
    expect(store.getSnapshot().failure).toBeNull()
  })
})

describe('extra filters and every page', () => {
  test("the view's own query gets the extra filter (the roadmap's window); it changes the query, so it reads again", async () => {
    const { client, calls } = fakeClient(() => ({ items: [item(1)], nextCursor: null }))
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery({ ...Q, filters: { status: ['ready'] }, extra: { dates: '2026-11-01..2027-07-31' } }, new Set())
    await flush()
    expect(calls[0]!.input.query).toMatchObject({ status: ['ready'], dates: '2026-11-01..2027-07-31' })
    store.setQuery({ ...Q, filters: { status: ['ready'] }, extra: { dates: '2027-03-01..2027-11-30' } }, new Set())
    await flush()
    expect(calls).toHaveLength(2)
    expect(calls[1]!.input.query).toMatchObject({ dates: '2027-03-01..2027-11-30' })
    // the roadmap's Unscheduled list: the items without dates
    store.setQuery({ ...Q, extra: { dated: false } }, new Set())
    await flush()
    expect(calls[2]!.input.query).toMatchObject({ dated: false })
  })

  test('readAll reads page after page until the end', async () => {
    const { client, calls } = fakeClient((c) => {
      const page = Number(c.input.query?.cursor ?? 0)
      return { items: [item(page * 2 + 1), item(page * 2 + 2)], nextCursor: page < 2 ? String(page + 1) : null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT }, { readAll: true })
    store.setQuery(Q, new Set())
    for (let i = 0; i < 6; i++) await flush()
    expect(calls).toHaveLength(3)
    expect(keys(store)).toEqual(['NEX-1', 'NEX-2', 'NEX-3', 'NEX-4', 'NEX-5', 'NEX-6'])
    expect(store.getSnapshot().sections[0]!.complete).toBe(true)
    expect(store.getSnapshot().cutOff).toBe(false)
  })

  test('readAll that ends at its last page says that there are more', async () => {
    const { client, calls } = fakeClient((c) => {
      const page = Number(c.input.query?.cursor ?? 0)
      return { items: [item(page + 1)], nextCursor: String(page + 1) }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT }, { readAll: true })
    store.setQuery(Q, new Set())
    for (let i = 0; i < READ_ALL_PAGES * 2; i++) await flush()
    expect(calls).toHaveLength(READ_ALL_PAGES)
    expect(store.getSnapshot().cutOff).toBe(true)
    // another query begins anew
    store.setQuery({ ...Q, filters: { status: ['ready'] } }, new Set())
    expect(store.getSnapshot().cutOff).toBe(false)
  })
})

describe('Done while something it waits for is open', () => {
  const open = [{ key: 'NEX-9', status: 'in_progress' as const, dueDate: null }]
  const WRITES = ['specs.workItems.update', 'specs.workItems.move', 'specs.workItems.bulk']
  /** NEX-1 and NEX-2; `waits` answers the read of what an item waits for, `write` a change. */
  function setup(waits: (id: string) => WorkItemListItem['waitsFor'], answer: boolean, write: (call: Call) => unknown = () => ({ ...item(1), status: 'done', version: 2 })) {
    const fake = fakeClient((c) => {
      if (WRITES.includes(c.id)) return write(c)
      const status = (c.input.query?.status as string[] | undefined)?.[0]
      if (c.id === 'specs.workItems.groups') return { groupBy: 'status', total: 2, truncated: false, groups: [{ value: 'ready', name: null, count: 2 }, { value: 'done', name: null, count: 0 }] }
      const ids = c.input.query?.id as string[] | undefined
      const all = [item(1), item(2)].filter((i) => (!ids || ids.includes(i.id)) && (!status || i.status === status))
      return { items: all.map((i) => ((c.input.query?.fields as string[]).includes('waitsFor') ? { ...i, waitsFor: waits(i.id) } : i)), nextCursor: null }
    })
    const store = new TableStore(fake.client, { orgId: ORG, projectId: PROJECT })
    const asked: string[][] = []
    store.confirmDone = async (w) => (asked.push(w.map((x) => x.key)), answer)
    return { ...fake, store, asked, writes: () => fake.calls.filter((c) => WRITES.includes(c.id)) }
  }

  test('an edit: No sends nothing, puts the row back and shows no error; Yes saves it', async () => {
    const no = setup(() => open, false)
    no.store.setQuery(Q, new Set())
    await flush()
    expect(await no.store.edit('id-1', { status: 'done' }, { status: 'done' })).toBe(false)
    expect(no.asked).toEqual([['NEX-1']])
    expect(no.writes()).toEqual([])
    expect(no.store.getSnapshot()).toMatchObject({ failure: null })
    expect(no.store.getSnapshot().saving.size).toBe(0)
    expect(no.store.getSnapshot().sections[0]!.items[0]!.status).toBe('ready')
    const yes = setup(() => open, true)
    yes.store.setQuery(Q, new Set())
    await flush()
    expect(await yes.store.edit('id-1', { status: 'done' }, { status: 'done' })).toBe(true)
    expect(yes.writes().map((c) => c.input.body)).toEqual([{ status: 'done', version: 1 }])
  })

  test('nothing open, or another change than Done: not asked; a status of the project\'s own in category Done is asked', async () => {
    const free = setup(() => [{ key: 'NEX-9', status: 'done', dueDate: null }], false)
    free.store.setQuery(Q, new Set())
    await flush()
    expect(await free.store.edit('id-1', { status: 'done' }, { status: 'done' })).toBe(true)
    const s = setup(() => open, false)
    s.store.setQuery(Q, new Set())
    await flush()
    expect(await s.store.edit('id-1', { status: 'in_review' }, { status: 'in_review' })).toBe(true)
    expect([free.asked, s.asked]).toEqual([[], []])
    expect(await s.store.edit('id-2', { statusId: 'shipped' }, { status: 'done', statusId: 'shipped' })).toBe(false)
    expect(s.asked).toEqual([['NEX-2']])
  })

  test('Try again after a lost answer does not ask a second time', async () => {
    let down = true
    const s = setup(() => open, true, () => {
      if (down) throw err(503, 'unavailable')
      return { ...item(1), status: 'done', version: 2 }
    })
    s.store.setQuery(Q, new Set())
    await flush()
    expect(await s.store.edit('id-1', { status: 'done' }, { status: 'done' })).toBe(false)
    down = false
    s.store.getSnapshot().failure!.retry!()
    await flush()
    expect(s.writes()).toHaveLength(2)
    expect(s.asked).toHaveLength(1)
  })

  test('a card dropped on Done: No puts it back in its column and place', async () => {
    const s = setup(() => open, false)
    s.store.setQuery({ filters: {}, sort: ['order'], group: 'status', fields: ['status', 'title'] }, new Set())
    await flush()
    const moved = s.store.move('id-1', { sectionId: 'done', value: 'done', name: null, index: 0 }, { status: 'done' }, { status: 'done' })
    expect(keys(s.store, 'done')).toEqual(['NEX-1'])
    expect(await moved).toBe(false)
    await flush()
    expect([keys(s.store, 'ready'), keys(s.store, 'done')]).toEqual([['NEX-1', 'NEX-2'], []])
    expect(s.writes()).toEqual([])
    expect(s.store.getSnapshot().failure).toBeNull()
  })

  test('a bulk edit asks once for all; items that only wait for each other are not asked about', async () => {
    const s = setup((id) => (id === 'id-1' ? open : []), false)
    s.store.setQuery(Q, new Set())
    await flush()
    expect(await s.store.bulk(['id-1', 'id-2'], { status: 'done' })).toBe(false)
    expect(s.asked).toEqual([['NEX-1']])
    expect(s.writes()).toEqual([])
    expect(s.store.getSnapshot().bulkBusy).toBe(false)
    const pair = setup((id) => (id === 'id-1' ? [{ key: 'NEX-2', status: 'ready', dueDate: null }] : []), false, () => ({ changed: 2, items: [] }))
    pair.store.setQuery(Q, new Set())
    await flush()
    expect(await pair.store.bulk(['id-1', 'id-2'], { status: 'done' })).toBe(true)
    expect(pair.asked).toEqual([])
  })
})

describe('the item that is open beside the list (WRK-1)', () => {
  /** A project of three items, read with the filters of the query; `change` is what somebody does to one of them. */
  function shop(query: TableQuery = { ...Q, filters: { status: ['ready'] } }, options: TableStoreOptions = {}) {
    let all = [item(1), item(2), item(3)]
    const { client, calls } = fakeClient(({ input }) => {
      const { id, status } = (input.query ?? {}) as { id?: string[]; status?: string[] }
      return { items: all.filter((i) => (!id || id.includes(i.id)) && (!status || status.includes(i.status!))), nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT }, options)
    store.setQuery(query, new Set())
    const change = (n: number, more: Partial<WorkItemListItem>) => {
      all = all.map((i) => (i.number === n ? { ...i, ...more, version: i.version + 1 } : i))
      return all.find((i) => i.number === n) as unknown as WorkItemDetail
    }
    return { store, calls, change, remove: (n: number) => (all = all.filter((i) => i.number !== n)) }
  }

  test('its row shows a change at once and stays when the filters leave it out, until the person goes on', async () => {
    const { store, change } = shop()
    await flush()
    store.hold('id-2')
    expect(store.show(change(2, { status: 'done', title: 'Paid' }))).toBe(true)
    // Before the server is asked again
    expect(store.getSnapshot().sections[0]!.items[1]).toMatchObject({ status: 'done', title: 'Paid', version: 2 })
    await flush()
    expect(keys(store)).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    expect(store.getSnapshot().stray).toBe('filter')
    // An event of the project, and all rows read again, leave it there
    await store.recheck(new Set(['id-2']))
    await store.refresh()
    expect(keys(store)).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
    expect(store.getSnapshot().stray).toBe('filter')
    store.hold('id-3')
    await flush()
    expect(keys(store)).toEqual(['NEX-1', 'NEX-3'])
    expect(store.getSnapshot().stray).toBeNull()
  })

  test('back inside the filters it is no stray, and closing it then reads nothing', async () => {
    const { store, calls, change } = shop()
    await flush()
    store.hold('id-2')
    store.show(change(2, { status: 'done' }))
    await flush()
    store.show(change(2, { status: 'ready' }))
    await flush()
    expect(store.getSnapshot().stray).toBeNull()
    const read = calls.length
    store.hold(null)
    await flush()
    expect(calls).toHaveLength(read)
    expect(keys(store)).toEqual(['NEX-1', 'NEX-2', 'NEX-3'])
  })

  test('an older answer, one that is known, and an item that is not in the list change nothing', async () => {
    const { store, calls, change } = shop()
    await flush()
    const older = change(2, { title: 'First' })
    store.show(change(2, { title: 'Second' }))
    await flush()
    const read = calls.length
    expect(store.show(older)).toBe(false)
    expect(store.show({ ...item(9), version: 5 } as unknown as WorkItemDetail)).toBe(false)
    expect(store.getSnapshot().sections[0]!.items[1]!.title).toBe('Second')
    expect(calls).toHaveLength(read)
  })

  test('deleted by somebody while it is open: its row is given up as soon as nothing holds it', async () => {
    const { store, remove } = shop()
    await flush()
    store.hold('id-2')
    remove(2)
    await store.recheck(new Set(['id-2']))
    store.hold(null)
    await flush()
    expect(keys(store)).toEqual(['NEX-1', 'NEX-3'])
  })

  test('other filters let it go: the rows are those of the new filters', async () => {
    const { store, change } = shop()
    await flush()
    store.hold('id-2')
    store.show(change(2, { status: 'done' }))
    await flush()
    store.setQuery({ ...Q, filters: { status: ['done'] } }, new Set())
    expect(store.getSnapshot().stray).toBeNull()
    await flush()
    expect(keys(store)).toEqual(['NEX-2'])
    expect(store.getSnapshot().stray).toBeNull()
  })

  test('a page that is read further down does not show it a second time', async () => {
    let isMoved = false
    const { client } = fakeClient(({ input }) => {
      if (input.query?.id) return { items: [item(2, { version: 2, status: 'done' })], nextCursor: null }
      return input.query?.cursor ? { items: [item(3), ...(isMoved ? [item(2, { version: 2, status: 'done' })] : [])], nextCursor: null } : { items: [item(1), item(2)], nextCursor: 'c2' }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
    store.setQuery({ ...Q, sort: ['status'] }, new Set())
    await flush()
    store.hold('id-2')
    isMoved = true
    await store.recheck(new Set(['id-2']))
    await store.loadMore('')
    expect(keys(store)!.filter((key) => key === 'NEX-2')).toEqual(['NEX-2'])
  })

  test("the board's card goes to its new column at once", async () => {
    let now = item(1, { status: 'ready' })
    const { client } = fakeClient(({ id, input }) => {
      if (id === 'specs.workItems.groups') return { groupBy: 'status', total: 1, truncated: false, groups: ['ready', 'done'].map((value) => ({ value, name: null, count: value === now.status ? 1 : 0 })) }
      const status = input.query?.status as string[] | undefined
      return { items: !status || status.includes(now.status!) ? [now] : [], nextCursor: null }
    })
    const store = new TableStore(client, { orgId: ORG, projectId: PROJECT }, { keepsPlace: false })
    store.setQuery({ ...Q, sort: ['order'], group: 'status' }, new Set())
    await flush()
    await flush()
    store.hold('id-1')
    now = item(1, { status: 'done', version: 2 })
    await store.recheck(new Set(['id-1']))
    expect(keys(store, 'ready')).toEqual([])
    expect(keys(store, 'done')).toEqual(['NEX-1'])
    expect(store.getSnapshot().stray).toBeNull()
  })
})

test('a stored change says which version it named and which one it made; one that fails says nothing', async () => {
  let isOff = false
  const { client } = fakeClient(({ id, input }) => {
    if (id === 'specs.workItems.list') return { items: [item(1)], nextCursor: null }
    if (isOff) throw err(503, 'internal')
    return { ...item(1), version: (input.body!.version as number) + 1 }
  })
  const store = new TableStore(client, { orgId: ORG, projectId: PROJECT })
  store.setQuery(Q, new Set())
  await flush()
  const told: unknown[] = []
  store.onStored = (...what) => told.push(what)
  await store.edit('id-1', { title: 'New' }, { title: 'New' })
  await store.edit('id-1', { title: 'Newer' }, { title: 'Newer' }, false, 7)
  isOff = true
  await store.edit('id-1', { title: 'Newest' }, { title: 'Newest' })
  expect(told).toEqual([['NEX-1', 1, 2], ['NEX-1', 7, 8]])
})
