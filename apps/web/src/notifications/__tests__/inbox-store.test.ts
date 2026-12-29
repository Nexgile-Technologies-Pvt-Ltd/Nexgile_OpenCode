/**
 * WEB-15 step 3: the inbox store. Paging with the cursor, optimistic read and archive with rollback, stream items
 * deduplicated and placed newest first, `unread` and `resync`, changes from other tabs, reads cut at 100 ids.
 */
import { describe, expect, test } from 'bun:test'
import { INBOX_PAGE_SIZE, InboxStore, InboxStores, READ_IDS_PER_CALL, scopeKey, type InboxScope } from '../inbox-store'
import { fakeCenter, item, itemId, ORG_A, ORG_B, refused, scriptedClient, settle } from './fixtures'

function store(scope: InboxScope, answers: Parameters<typeof scriptedClient>[0]) {
  const client = scriptedClient(answers)
  const center = fakeCenter()
  const failures: string[] = []
  const inbox = new InboxStore(scope, { client, center, failed: kind => failures.push(kind), now: () => new Date('2026-12-01T12:00:00.000Z') })
  return { inbox, client, center, failures }
}

const page = (items: ReturnType<typeof item>[], nextCursor: string | null = null) => ({ items, nextCursor })

describe('loading and paging', () => {
  test('the first page (25, newest first) and the count load once; Load more follows the cursor and drops ids it holds', async () => {
    const { inbox, client } = store({ orgId: ORG_A }, {
      'me.notifications.list': (input, n) => (n === 0 ? page([item(3), item(5), item(4)], 'c1') : page([item(3), item(2), item(1)], null)),
      'me.notifications.unreadCount': () => ({ count: 7 }),
    })
    await Promise.all([inbox.ensureLoaded(), inbox.ensureLoaded()])
    expect(client.calls.filter(c => c.id === 'me.notifications.list')).toHaveLength(1)
    expect(client.calls[0]!.input).toEqual({ query: { limit: INBOX_PAGE_SIZE, orgId: ORG_A } })
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(5), itemId(4), itemId(3)])
    expect(inbox.snapshot()).toMatchObject({ status: 'ready', unread: 7, hasMore: true })

    await inbox.loadMore()
    expect(client.calls.at(-1)!.input).toEqual({ query: { limit: INBOX_PAGE_SIZE, orgId: ORG_A, cursor: 'c1' } })
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(5), itemId(4), itemId(3), itemId(2), itemId(1)])
    expect(inbox.snapshot().hasMore).toBe(false)
    // No cursor left: nothing is asked
    await inbox.loadMore()
    expect(client.calls.filter(c => c.id === 'me.notifications.list')).toHaveLength(2)
  })

  test('every organisation and unread only: no orgId, unreadOnly=true', async () => {
    const { inbox, client } = store({ orgId: null, unreadOnly: true }, {
      'me.notifications.list': () => page([item(1), item(2, { readAt: '2026-12-01T11:00:00.000Z' })]),
      'me.notifications.unreadCount': () => ({ count: 1 }),
    })
    await inbox.ensureLoaded()
    expect(client.calls.find(c => c.id === 'me.notifications.list')!.input).toEqual({ query: { limit: INBOX_PAGE_SIZE, unreadOnly: 'true' } })
    expect(client.calls.find(c => c.id === 'me.notifications.unreadCount')!.input).toEqual({ query: {} })
    // A read item never shows under "Unread"
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(1)])
  })

  test('a failed first load is an error; a later failure keeps what the store has (the bell keeps its count)', async () => {
    let down = true
    const { inbox } = store({ orgId: ORG_A }, {
      'me.notifications.list': () => {
        if (down) throw refused(503, 'unavailable')
        return page([item(1)])
      },
      'me.notifications.unreadCount': () => {
        if (down) throw refused(503, 'unavailable')
        return { count: 1 }
      },
    })
    await inbox.ensureLoaded()
    expect(inbox.snapshot().status).toBe('error')
    down = false
    await inbox.ensureLoaded()
    expect(inbox.snapshot()).toMatchObject({ status: 'ready', unread: 1 })
    down = true
    await inbox.reload()
    expect(inbox.snapshot()).toMatchObject({ status: 'ready', unread: 1 })
    expect(inbox.snapshot().items).toHaveLength(1)
  })

  for (const first of ['the resync', 'Load more'] as const) {
    test(`Load more and a resync at the same moment, ${first} first: the page is added, and nothing of it goes again`, async () => {
      const all = Array.from({ length: 120 }, (_, n) => item(1000 - n))
      const { inbox, center } = store({ orgId: ORG_A }, {
        // the longer the read, the later its answer: what was asked first does not answer first
        'me.notifications.list': async ({ query }: { query: { limit: number; cursor?: string } }) => {
          const start = Number(query.cursor ?? '0')
          await settle(query.limit > INBOX_PAGE_SIZE ? 6 : 2)
          return page(all.slice(start, start + query.limit), start + query.limit < all.length ? String(start + query.limit) : null)
        },
        'me.notifications.unreadCount': () => ({ count: 120 }),
      })
      await inbox.ensureLoaded()
      await inbox.loadMore()
      expect(inbox.snapshot().items).toHaveLength(50)
      if (first === 'the resync') center.send({ kind: 'resync' })
      const pressed = inbox.loadMore()
      expect(inbox.snapshot().loadingMore).toBe(true)
      if (first === 'Load more') center.send({ kind: 'resync' })
      await pressed
      expect(inbox.snapshot().items.map(i => i.id)).toEqual(all.slice(0, 75).map(i => i.id))
      await settle(20)
      expect(inbox.snapshot()).toMatchObject({ loadingMore: false, hasMore: true })
      expect(inbox.snapshot().items).toHaveLength(75)
      await inbox.loadMore()
      expect(inbox.snapshot().items).toHaveLength(100)
    })
  }

  test('a failed Load more says so and keeps the list', async () => {
    const { inbox, failures } = store({ orgId: ORG_A }, {
      'me.notifications.list': (_input, n) => {
        if (n > 0) throw refused(500, 'internal')
        return page([item(2)], 'c1')
      },
      'me.notifications.unreadCount': () => ({ count: 1 }),
    })
    await inbox.ensureLoaded()
    await inbox.loadMore()
    expect(failures).toEqual(['loadMore'])
    expect(inbox.snapshot()).toMatchObject({ loadingMore: false, hasMore: true })
    expect(inbox.snapshot().items).toHaveLength(1)
  })
})

describe('read and archive: at once, rolled back when refused', () => {
  test('Mark as read changes the item and the count at once, then tells the other stores and tabs', async () => {
    const { inbox, client, center } = store({ orgId: ORG_A }, {
      'me.notifications.list': () => page([item(1), item(2)]),
      'me.notifications.unreadCount': () => ({ count: 2 }),
      'me.notifications.read': () => ({ updated: 1 }),
    })
    await inbox.ensureLoaded()
    const pending = inbox.markRead([itemId(2)])
    expect(inbox.snapshot().items.find(i => i.id === itemId(2))!.readAt).toBe('2026-12-01T12:00:00.000Z')
    expect(inbox.snapshot().unread).toBe(1)
    await pending
    expect(client.calls.find(c => c.id === 'me.notifications.read')!.input).toEqual({ body: { ids: [itemId(2)] } })
    expect(center.published).toEqual([{ kind: 'read', ids: [itemId(2)], orgId: null, at: '2026-12-01T12:00:00.000Z' }])
  })

  test('a refused read rolls the item and the count back and says "Could not update the notification"', async () => {
    const { inbox, failures, center } = store({ orgId: ORG_A }, {
      'me.notifications.list': () => page([item(1)]),
      'me.notifications.unreadCount': () => ({ count: 1 }),
      'me.notifications.read': () => {
        throw refused(500, 'internal')
      },
    })
    await inbox.ensureLoaded()
    await inbox.markRead([itemId(1)])
    expect(inbox.snapshot().items[0]!.readAt).toBeNull()
    expect(inbox.snapshot().unread).toBe(1)
    expect(failures).toEqual(['read'])
    expect(center.published).toEqual([])
  })

  test('reads go at most 100 ids a call', async () => {
    const many = Array.from({ length: 230 }, (_, n) => item(n + 1))
    let count = 230
    const { inbox, client, center } = store({ orgId: null }, {
      'me.notifications.list': () => page(many),
      'me.notifications.unreadCount': () => ({ count }),
      'me.notifications.read': input => {
        count -= (input.body as { ids: string[] }).ids.length
        return { updated: 100 }
      },
    })
    await inbox.ensureLoaded()
    await inbox.markRead(many.map(i => i.id))
    const reads = client.calls.filter(c => c.id === 'me.notifications.read').map(c => (c.input.body as { ids: string[] }).ids.length)
    expect(reads).toEqual([READ_IDS_PER_CALL, READ_IDS_PER_CALL, 30])
    expect(center.published).toHaveLength(1)
    expect(inbox.snapshot().unread).toBe(0)
  })

  test('Mark all as read sends { all: true, orgId } and sets the count to 0; refused, everything comes back', async () => {
    let refuse = false
    let count = 2
    const { inbox, client, center, failures } = store({ orgId: ORG_A }, {
      'me.notifications.list': () => page([item(1), item(2)]),
      'me.notifications.unreadCount': () => ({ count }),
      'me.notifications.read': () => {
        if (refuse) throw refused(503, 'unavailable')
        count = 0
        return { updated: 2 }
      },
    })
    await inbox.ensureLoaded()
    refuse = true
    await inbox.markAllRead()
    expect(inbox.snapshot().unread).toBe(2)
    expect(inbox.snapshot().items.every(i => i.readAt === null)).toBe(true)
    expect(failures).toEqual(['read'])
    refuse = false
    await inbox.markAllRead()
    expect(client.calls.filter(c => c.id === 'me.notifications.read').at(-1)!.input).toEqual({ body: { all: true, orgId: ORG_A } })
    expect(inbox.snapshot().unread).toBe(0)
    expect(center.published.at(-1)).toMatchObject({ kind: 'read', ids: 'all', orgId: ORG_A })
  })

  test('Archive removes the item at once; refused, it comes back', async () => {
    let refuse = true
    const { inbox, client, failures, center } = store({ orgId: ORG_A }, {
      'me.notifications.list': () => page([item(1), item(2)]),
      'me.notifications.unreadCount': () => ({ count: 2 }),
      'me.notifications.archive': () => {
        if (refuse) throw refused(500, 'internal')
        return undefined
      },
    })
    await inbox.ensureLoaded()
    await inbox.archive(itemId(1))
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(2), itemId(1)])
    expect(failures).toEqual(['archive'])
    refuse = false
    const pending = inbox.archive(itemId(1))
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(2)])
    expect(inbox.snapshot().unread).toBe(1)
    await pending
    expect(client.calls.filter(c => c.id === 'me.notifications.archive').at(-1)!.input).toEqual({ params: { id: itemId(1) } })
    expect(center.published).toEqual([{ kind: 'archived', id: itemId(1) }])
  })
})

describe('following the stream and the other tabs', () => {
  test('a stream item goes to its place once (a repeated id is dropped) and counts as unread', async () => {
    const { inbox, center } = store({ orgId: ORG_A }, {
      'me.notifications.list': () => page([item(5), item(3)]),
      'me.notifications.unreadCount': () => ({ count: 2 }),
    })
    await inbox.ensureLoaded()
    center.send({ kind: 'notification', item: item(4), fresh: true })
    center.send({ kind: 'notification', item: item(4), fresh: false })
    center.send({ kind: 'notification', item: item(6), fresh: true })
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(6), itemId(5), itemId(4), itemId(3)])
    expect(inbox.snapshot().unread).toBe(4)
    // Another organisation's item is not this store's
    center.send({ kind: 'notification', item: item(7, { orgId: ORG_B }), fresh: true })
    expect(inbox.snapshot().items).toHaveLength(4)
  })

  test('an item older than the last loaded one waits for its page', async () => {
    const { inbox, center } = store({ orgId: ORG_A }, {
      'me.notifications.list': () => page([item(9), item(8)], 'c1'),
      'me.notifications.unreadCount': () => ({ count: 2 }),
    })
    await inbox.ensureLoaded()
    center.send({ kind: 'notification', item: item(2), fresh: true })
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(9), itemId(8)])
  })

  test('unread: an all-organisations store takes the count; an organisation store reads its own again', async () => {
    let orgCount = 3
    const all = store({ orgId: null }, { 'me.notifications.list': () => page([]), 'me.notifications.unreadCount': () => ({ count: 9 }) })
    const one = store({ orgId: ORG_A }, { 'me.notifications.list': () => page([]), 'me.notifications.unreadCount': () => ({ count: orgCount }) })
    await all.inbox.ensureLoaded()
    await one.inbox.ensureLoaded()
    all.center.send({ kind: 'unread', count: 12 })
    expect(all.inbox.snapshot().unread).toBe(12)
    orgCount = 4
    one.center.send({ kind: 'unread', count: 12 })
    await settle()
    expect(one.inbox.snapshot().unread).toBe(4)
  })

  test('read on another device: fewer unread than the list shows, so the list is read again, once; as many, and it is not', async () => {
    let read = false
    const answers = {
      'me.notifications.list': () => page([item(2, read ? { readAt: '2026-12-01T11:00:00.000Z' } : {}), item(1)]),
      'me.notifications.unreadCount': () => ({ count: read ? 1 : 2 }),
    }
    for (const orgId of [null, ORG_A]) {
      read = false
      const { inbox, client, center } = store({ orgId }, answers)
      const lists = () => client.calls.filter(c => c.id === 'me.notifications.list').length
      await inbox.ensureLoaded()
      center.send({ kind: 'unread', count: 2 })
      await settle()
      expect(lists()).toBe(1)
      read = true
      center.send({ kind: 'unread', count: 1 })
      center.send({ kind: 'unread', count: 1 })
      await settle()
      expect(lists()).toBe(2)
      expect(inbox.snapshot().items.map(i => i.readAt !== null)).toEqual([true, false])
      expect(inbox.snapshot().unread).toBe(1)
    }
  })

  test('a list that stays behind the count is not asked for without end', async () => {
    const { inbox, client, center } = store({ orgId: null }, { 'me.notifications.list': () => page([item(2), item(1)]), 'me.notifications.unreadCount': () => ({ count: 0 }) })
    await inbox.ensureLoaded()
    center.send({ kind: 'unread', count: 0 })
    await settle()
    await settle()
    expect(client.calls.filter(c => c.id === 'me.notifications.list')).toHaveLength(2)
  })

  test('a message that takes the place of the one before: the older one leaves the list, one of another type or organisation stays', async () => {
    const type = 'specs.drift.differences_waiting'
    const payload = (differences: number) => ({ projectId: itemId(900), projectKey: 'NEX', differences, number: null })
    const waits = (n: number, differences: number, orgId = ORG_A) => ({ ...item(n), orgId, type, payload: payload(differences) }) as ReturnType<typeof item>
    let round = 0
    const { inbox, center, client } = store({ orgId: null }, {
      'me.notifications.list': () => (round === 0 ? page([waits(3, 2), item(2), waits(1, 5, ORG_B)]) : page([waits(4, 3), item(2), waits(1, 5, ORG_B)])),
      'me.notifications.unreadCount': () => ({ count: 3 }),
    })
    await inbox.ensureLoaded()
    const lists = () => client.calls.filter(c => c.id === 'me.notifications.list').length
    // another type: added, and nothing is read again
    center.send({ kind: 'notification', item: item(5), fresh: true })
    await settle(10)
    expect([lists(), inbox.snapshot().items.length]).toEqual([1, 4])
    round = 1
    center.send({ kind: 'notification', item: waits(4, 3), fresh: true })
    // it is there at once
    expect(inbox.snapshot().items.some(i => i.id === itemId(4))).toBe(true)
    await settle(10)
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(4), itemId(2), itemId(1)])
    expect([lists(), inbox.snapshot().unread]).toEqual([2, 3])
  })

  test('resync reads the first page and the count again', async () => {
    let round = 0
    const { inbox, center, client } = store({ orgId: ORG_A }, {
      'me.notifications.list': () => (round === 0 ? page([item(1)]) : page([item(2), item(1)])),
      'me.notifications.unreadCount': () => ({ count: round + 1 }),
    })
    await inbox.ensureLoaded()
    round = 1
    center.send({ kind: 'resync' })
    await settle(10)
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(2), itemId(1)])
    expect(inbox.snapshot().unread).toBe(2)
    expect(client.calls.filter(c => c.id === 'me.notifications.list')).toHaveLength(2)
  })

  test('resync with older pages loaded reads as many items again (100 a call), so the person keeps their place; unchanged items keep their object', async () => {
    // 200 items, newest first; the cursor is the offset
    const all = Array.from({ length: 200 }, (_, n) => item(1000 - n))
    let readNow: string | null = null
    const { inbox, center, client } = store({ orgId: ORG_A }, {
      'me.notifications.list': ({ query }: { query: { limit: number; cursor?: string } }) => {
        const start = Number(query.cursor ?? '0')
        const items = all.slice(start, start + query.limit).map(i => (i.id === all[60]!.id && readNow ? { ...i, readAt: readNow } : { ...i }))
        return page(items, start + query.limit < all.length ? String(start + query.limit) : null)
      },
      'me.notifications.unreadCount': () => ({ count: 200 }),
    })
    await inbox.ensureLoaded()
    for (let pages = 1; pages < 6; pages++) await inbox.loadMore()
    const before = inbox.snapshot().items
    expect(before).toHaveLength(150)
    // Another device read item 61 while the stream was away
    readNow = '2026-12-01T11:59:00.000Z'
    const listCalls = client.calls.filter(c => c.id === 'me.notifications.list').length
    center.send({ kind: 'resync' })
    await settle(10)

    const reads = client.calls.filter(c => c.id === 'me.notifications.list').slice(listCalls).map(c => (c.input as { query: unknown }).query)
    expect(reads).toEqual([{ limit: 100, orgId: ORG_A }, { limit: 50, orgId: ORG_A, cursor: '100' }])
    const after = inbox.snapshot().items
    expect(after.map(i => i.id)).toEqual(before.map(i => i.id))
    expect(after[60]!.readAt).toBe(readNow)
    expect(after.filter((i, k) => i !== before[k]).map(i => i.id)).toEqual([all[60]!.id])
    // "Load more" goes on after the 150th
    expect(inbox.snapshot().hasMore).toBe(true)
    await inbox.loadMore()
    expect(client.calls.at(-1)!.input).toEqual({ query: { limit: INBOX_PAGE_SIZE, orgId: ORG_A, cursor: '150' } })
    expect(inbox.snapshot().items).toHaveLength(175)
  })

  test("another tab's Mark all as read (of this organisation, or of all) and archive apply here", async () => {
    let count = 2
    const { inbox, center } = store({ orgId: ORG_A }, {
      'me.notifications.list': () => page([item(1), item(2)]),
      'me.notifications.unreadCount': () => ({ count }),
    })
    await inbox.ensureLoaded()
    // Another organisation's "all" leaves this one alone
    center.send({ kind: 'read', ids: 'all', orgId: ORG_B, at: '2026-12-01T12:00:00.000Z' })
    expect(inbox.snapshot().items.every(i => i.readAt === null)).toBe(true)
    count = 0
    center.send({ kind: 'read', ids: 'all', orgId: null, at: '2026-12-01T12:00:00.000Z' })
    expect(inbox.snapshot().items.every(i => i.readAt !== null)).toBe(true)
    expect(inbox.snapshot().unread).toBe(0)
    center.send({ kind: 'archived', id: itemId(1) })
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(2)])
  })

  test('a store not loaded yet ignores events; a disposed one stops listening', async () => {
    const { inbox, center, client } = store({ orgId: ORG_A }, { 'me.notifications.list': () => page([]), 'me.notifications.unreadCount': () => ({ count: 0 }) })
    center.send({ kind: 'resync' })
    center.send({ kind: 'unread', count: 3 })
    expect(client.calls).toHaveLength(0)
    expect(inbox.snapshot().status).toBe('idle')
    inbox.dispose()
    expect(center.listeners).toBe(0)
  })
})

describe('InboxStores', () => {
  test('one store per scope; clear drops them all', () => {
    const center = fakeCenter()
    const stores = new InboxStores(() => ({ client: scriptedClient({}), center, failed: () => undefined }))
    const a = stores.get({ orgId: ORG_A })
    expect(stores.get({ orgId: ORG_A, unreadOnly: false })).toBe(a)
    expect(stores.get({ orgId: ORG_A, unreadOnly: true })).not.toBe(a)
    expect(stores.get({ orgId: null })).not.toBe(a)
    expect(scopeKey({ orgId: null, unreadOnly: true })).toBe('*:unread')
    expect(center.listeners).toBe(3)
    stores.clear()
    expect(center.listeners).toBe(0)
    expect(stores.get({ orgId: ORG_A })).not.toBe(a)
  })
})
