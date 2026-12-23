import { describe, expect, test } from 'bun:test'
import { createPlatformClient } from '../src/platform-client.ts'
import { DEFAULT_MAX_PAGES, paginate } from '../src/pagination.ts'
import { json, mockFetch, ORG, TEST_ROUTES } from './helpers.ts'

const BASE = 'https://api.example.test'

function thing(n: number) {
  return { id: `01934f5e-7a1b-7c3d-8e9f-${String(n).padStart(12, '0')}`, name: `thing ${n}` }
}

function setup(answer: (cursor: string | null, n: number) => { items: ReturnType<typeof thing>[]; nextCursor: string | null }) {
  const m = mockFetch((call, n) => json(answer(new URL(call.url).searchParams.get('cursor'), n)))
  const client = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch, routes: TEST_ROUTES })
  return { client, calls: m.calls }
}

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const x of it) out.push(x)
  return out
}

describe('paginate', () => {
  test('follows nextCursor until it is null and yields every item in order', async () => {
    const pages: Record<string, { items: ReturnType<typeof thing>[]; nextCursor: string | null }> = {
      start: { items: [thing(1), thing(2)], nextCursor: 'c2' },
      c2: { items: [thing(3)], nextCursor: 'c3' },
      c3: { items: [thing(4), thing(5)], nextCursor: null },
    }
    const { client, calls } = setup((cursor) => pages[cursor ?? 'start']!)
    const items = await collect(paginate(client, 'things.list', { params: { orgId: ORG }, query: { limit: 2, q: 'x' } }))
    expect(items.map((i) => i.name)).toEqual(['thing 1', 'thing 2', 'thing 3', 'thing 4', 'thing 5'])
    expect(calls).toHaveLength(3)
    // The caller's other query fields are kept on every page; the cursor is added from page two.
    expect(calls.map((c) => new URL(c.url).search)).toEqual(['?limit=2&q=x', '?limit=2&q=x&cursor=c2', '?limit=2&q=x&cursor=c3'])
  })

  test('an empty first page yields nothing', async () => {
    const { client, calls } = setup(() => ({ items: [], nextCursor: null }))
    expect(await collect(paginate(client, 'things.list', { params: { orgId: ORG } }))).toEqual([])
    expect(calls).toHaveLength(1)
  })

  test('stops after maxPages when the server always returns a nextCursor', async () => {
    const { client, calls } = setup((_c, n) => ({ items: [thing(n)], nextCursor: `c${n + 1}` }))
    const items = await collect(paginate(client, 'things.list', { params: { orgId: ORG } }, { maxPages: 3 }))
    expect(items).toHaveLength(3)
    expect(calls).toHaveLength(3)
  })

  test('the default guard is 100 pages', async () => {
    const { client, calls } = setup((_c, n) => ({ items: [thing(n)], nextCursor: `c${n + 1}` }))
    expect(await collect(paginate(client, 'things.list', { params: { orgId: ORG } }))).toHaveLength(DEFAULT_MAX_PAGES)
    expect(calls).toHaveLength(100)
  })

  test('a server that answers the cursor it was given stops the loop', async () => {
    const { client, calls } = setup(() => ({ items: [thing(1)], nextCursor: 'same' }))
    const items = await collect(paginate(client, 'things.list', { params: { orgId: ORG } }))
    expect(items).toHaveLength(2)
    expect(calls).toHaveLength(2)
  })

  test('starts from a cursor the caller gives', async () => {
    const { client, calls } = setup((cursor) => ({ items: [thing(9)], nextCursor: cursor === 'mid' ? null : 'x' }))
    expect(await collect(paginate(client, 'things.list', { params: { orgId: ORG }, query: { cursor: 'mid' } }))).toHaveLength(1)
    expect(new URL(calls[0]!.url).searchParams.get('cursor')).toBe('mid')
  })

  test('stopping early sends no further request', async () => {
    const { client, calls } = setup((_c, n) => ({ items: [thing(n), thing(n + 50)], nextCursor: `c${n + 1}` }))
    for await (const item of paginate(client, 'things.list', { params: { orgId: ORG } })) {
      expect(item.name).toBe('thing 0')
      break
    }
    expect(calls).toHaveLength(1)
  })

  test('an error on a later page is thrown to the caller after the earlier items', async () => {
    const m = mockFetch((_c, n) => (n === 0 ? json({ items: [thing(1)], nextCursor: 'c2' }) : json({ error: { code: 'internal', message: 'x', requestId: 'r' } }, 500)))
    const client = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch, routes: TEST_ROUTES, retryDelaysMs: [] })
    const seen: string[] = []
    let error: unknown
    try {
      for await (const item of paginate(client, 'things.list', { params: { orgId: ORG } })) seen.push(item.name)
    } catch (e) {
      error = e
    }
    expect(seen).toEqual(['thing 1'])
    expect((error as { code?: string }).code).toBe('internal')
  })

  test('maxPages must be a whole number of at least 1', async () => {
    const { client } = setup(() => ({ items: [], nextCursor: null }))
    for (const maxPages of [0, -1, 1.5, Number.NaN]) {
      await expect(collect(paginate(client, 'things.list', { params: { orgId: ORG } }, { maxPages }))).rejects.toThrow(TypeError)
    }
  })

  test('aborting stops the walk while a later page is loading', async () => {
    const controller = new AbortController()
    const m = mockFetch((_c, n) => {
      if (n === 0) return json({ items: [thing(1)], nextCursor: 'c2' })
      queueMicrotask(() => controller.abort(new Error('user left the page')))
      return 'hang'
    })
    const client = createPlatformClient({ baseUrl: BASE, auth: { type: 'cookie' }, fetch: m.fetch, routes: TEST_ROUTES })
    const seen: string[] = []
    let error: unknown
    try {
      for await (const item of paginate(client, 'things.list', { params: { orgId: ORG } }, { signal: controller.signal })) seen.push(item.name)
    } catch (e) {
      error = e
    }
    expect(seen).toEqual(['thing 1'])
    expect((error as Error).message).toBe('user left the page')
    expect(m.calls).toHaveLength(2)
  })
})
