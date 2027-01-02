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

  test('emails to the person do not go out: the first page says it, the next ones leave it as it is, and it is gone when all stores are read again (#2215)', async () => {
    let isHeldBack = true
    const client = scriptedClient({
      'me.notifications.list': ({ query }: { query: { cursor?: string } }) => (query.cursor ? page([item(1)]) : { ...page([item(3), item(2)], 'c1'), ...(isHeldBack && { emailIsHeldBack: true }) }),
      'me.notifications.unreadCount': () => ({ count: 1 }),
    })
    const stores = new InboxStores(() => ({ client, center: fakeCenter(), failed: () => {} }))
    const [inbox, unused] = [stores.get({ orgId: ORG_A }), stores.get({ orgId: ORG_B })]
    await inbox.ensureLoaded()
    await inbox.loadMore()
    expect(inbox.snapshot()).toMatchObject({ emailIsHeldBack: true, hasMore: false })
    isHeldBack = false
    stores.reload()
    await settle()
    expect([inbox.snapshot().emailIsHeldBack, unused.snapshot().status]).toEqual([false, 'idle'])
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

  test('END-5: an organisation store knows how many are unread in the others, from what the stream says of all; its own changes do not change that', async () => {
    let orgCount = 3
    const { inbox, center } = store({ orgId: ORG_A }, { 'me.notifications.list': () => page([item(3), item(2), item(1)]), 'me.notifications.unreadCount': () => ({ count: orgCount }), 'me.notifications.read': () => ({ updated: 1 }) })
    await inbox.ensureLoaded()
    // nobody told yet: it does not guess
    expect(inbox.snapshot().elsewhere).toBeUndefined()
    center.send({ kind: 'unread', count: 8 })
    await settle()
    expect(inbox.snapshot()).toMatchObject({ unread: 3, elsewhere: 5 })
    // one is read here: until the stream tells again, the others have what they had
    orgCount = 2
    await inbox.markRead([item(3).id])
    center.send({ kind: 'read', ids: [item(3).id], at: new Date().toISOString(), orgId: null })
    await settle()
    expect(inbox.snapshot()).toMatchObject({ unread: 2, elsewhere: 5 })
    center.send({ kind: 'unread', count: 7 })
    await settle()
    expect(inbox.snapshot()).toMatchObject({ unread: 2, elsewhere: 5 })
    center.send({ kind: 'unread', count: 0 })
    expect(inbox.snapshot()).toMatchObject({ unread: 0, elsewhere: 0 })
  })

  test('END-5: told before its list is read, an organisation store says it with its first count; the one of all organisations has no others', async () => {
    const answers = { 'me.notifications.list': () => page([]), 'me.notifications.unreadCount': () => ({ count: 0 }) }
    const [one, all] = [store({ orgId: ORG_A }, answers), store({ orgId: null }, answers)]
    for (const { inbox, center } of [one, all]) {
      center.send({ kind: 'unread', count: 4 })
      await inbox.ensureLoaded()
    }
    expect([one.inbox.snapshot().unread, one.inbox.snapshot().elsewhere, all.inbox.snapshot().elsewhere]).toEqual([0, 4, undefined])
  })

  test('nothing unread anywhere: an organisation store takes it without asking, and an older answer that comes after it changes nothing', async () => {
    let answer!: (count: number) => void
    const { inbox, client, center } = store({ orgId: ORG_A }, { 'me.notifications.list': () => page([]), 'me.notifications.unreadCount': () => new Promise((done) => { answer = (count) => done({ count }) }) })
    const loaded = inbox.ensureLoaded()
    await settle()
    center.send({ kind: 'unread', count: 0 })
    answer(2)
    await loaded
    await settle()
    expect(inbox.snapshot().unread).toBe(0)
    expect(client.calls.filter(c => c.id === 'me.notifications.unreadCount')).toHaveLength(1)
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

  test('a comment takes the place of the one before in its thread; one of another thread changes nothing', async () => {
    const comment = (n: number, threadId: string) => item(n, { type: 'specs.comment.replied', payload: { projectKey: 'NEX', threadId } } as Parameters<typeof item>[1])
    let round = 0
    const { inbox, center, client } = store({ orgId: null }, {
      'me.notifications.list': () => page(round === 0 ? [comment(1, 'a')] : [comment(3, 'a'), comment(2, 'b')]),
      'me.notifications.unreadCount': () => ({ count: round + 1 }),
    })
    await inbox.ensureLoaded()
    const lists = () => client.calls.filter(c => c.id === 'me.notifications.list').length
    center.send({ kind: 'notification', item: comment(2, 'b'), fresh: true })
    await settle(10)
    expect([lists(), inbox.snapshot().items.length]).toEqual([1, 2])
    round = 1
    center.send({ kind: 'notification', item: comment(3, 'a'), fresh: true })
    await settle(10)
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(3), itemId(2)])
    expect([lists(), inbox.snapshot().unread]).toEqual([2, 2])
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

describe('what comes while the list is being read, or before the stream is open', () => {
  /** Answers that wait: `answer(n, items)` gives the nth list, as the platform had it when it was asked. */
  function held(scope: InboxScope, count: () => number) {
    const lists: Array<(items: ReturnType<typeof item>[], cursor?: string | null) => void> = []
    const it = store(scope, {
      'me.notifications.list': () => new Promise(done => lists.push((items, cursor = null) => done(page(items, cursor)))),
      'me.notifications.unreadCount': () => ({ count: count() }),
      'me.notifications.read': () => ({ updated: 1 }),
      'me.notifications.archive': () => ({}),
    })
    const ids = () => it.inbox.snapshot().items.map(i => i.id)
    return { ...it, lists, ids }
  }

  test('during the first read: it is in the list afterwards, once, and counts once', async () => {
    let count = 1
    const { inbox, center, lists, ids } = held({ orgId: null }, () => count)
    const loaded = inbox.ensureLoaded()
    await settle()
    center.send({ kind: 'notification', item: item(2), fresh: true })
    center.send({ kind: 'notification', item: item(2), fresh: false })
    center.send({ kind: 'notification', item: item(3, { orgId: ORG_B }), fresh: true })
    count = 3
    center.send({ kind: 'unread', count: 3 })
    lists[0]!([item(1)])
    await loaded
    await settle()
    expect(ids()).toEqual([itemId(3), itemId(2), itemId(1)])
    expect(inbox.snapshot()).toMatchObject({ status: 'ready', unread: 3 })
    expect(lists).toHaveLength(1)
  })

  test('during a later read: it does not go again; archived meanwhile, it does not come back; older than what is loaded, it waits for its page', async () => {
    const { inbox, center, lists, ids } = held({ orgId: ORG_A }, () => 2)
    const loaded = inbox.ensureLoaded()
    lists[0]!([item(8), item(7)], 'c1')
    await loaded
    const again = inbox.reload()
    center.send({ kind: 'notification', item: item(9), fresh: true })
    center.send({ kind: 'notification', item: item(10), fresh: true })
    center.send({ kind: 'notification', item: item(1), fresh: true })
    center.send({ kind: 'notification', item: item(11, { orgId: ORG_B }), fresh: true })
    expect(ids()).toEqual([itemId(10), itemId(9), itemId(8), itemId(7)])
    await inbox.archive(itemId(10))
    lists[1]!([item(8), item(7)], 'c1')
    await again
    expect(ids()).toEqual([itemId(9), itemId(8), itemId(7)])
  })

  test('a failed read forgets what came; the next one has it from the platform', async () => {
    let isDown = true
    const { inbox, center } = store({ orgId: ORG_A }, {
      'me.notifications.list': () => {
        if (isDown) throw refused(503, 'unavailable')
        return page([item(2), item(1)])
      },
      'me.notifications.unreadCount': () => ({ count: 2 }),
    })
    const loaded = inbox.ensureLoaded()
    center.send({ kind: 'notification', item: item(2), fresh: true })
    await loaded
    expect(inbox.snapshot()).toMatchObject({ status: 'error', items: [] })
    isDown = false
    await inbox.ensureLoaded()
    expect(inbox.snapshot().items.map(i => i.id)).toEqual([itemId(2), itemId(1)])
  })

  test('a message that takes the place of an older one comes during the read: the list is read once more', async () => {
    const waits = (n: number) => item(n, { type: 'specs.drift.differences_waiting' } as Parameters<typeof item>[1])
    const { inbox, center, lists, ids } = held({ orgId: null }, () => 1)
    const loaded = inbox.ensureLoaded()
    await settle()
    center.send({ kind: 'notification', item: waits(4), fresh: true })
    lists[0]!([waits(3)])
    await loaded
    await settle()
    expect(lists).toHaveLength(2)
    lists[1]!([waits(4)])
    await settle()
    expect(ids()).toEqual([itemId(4)])
  })

  test('between the read and the opening of the stream: its count is higher than the whole list, which is read again', async () => {
    for (const isLate of [false, true]) {
      const { inbox, center, lists, ids } = held({ orgId: null }, () => 1)
      const loaded = inbox.ensureLoaded()
      await settle()
      // the count of the opened stream comes after the list, or before its answer has arrived
      if (isLate) center.send({ kind: 'unread', count: 2 })
      lists[0]!([item(1)])
      await loaded
      if (!isLate) center.send({ kind: 'unread', count: 2 })
      await settle()
      expect(lists).toHaveLength(2)
      lists[1]!([item(2), item(1)])
      await settle()
      expect(ids()).toEqual([itemId(2), itemId(1)])
      expect(lists).toHaveLength(2)
    }
  })

  test('a higher count is no reason to read again: more pages, a change of the person that is not answered yet, or the same count of a list that stays behind', async () => {
    const pages = held({ orgId: null }, () => 1)
    const first = pages.inbox.ensureLoaded()
    pages.lists[0]!([item(9)], 'c1')
    await first
    pages.center.send({ kind: 'unread', count: 40 })
    await settle()
    expect(pages.lists).toHaveLength(1)

    const answer = Promise.withResolvers<{ updated: number }>()
    const own = store({ orgId: null }, {
      'me.notifications.list': () => page([item(2), item(1)]),
      'me.notifications.unreadCount': () => ({ count: 2 }),
      'me.notifications.read': () => answer.promise,
    })
    await own.inbox.ensureLoaded()
    const marked = own.inbox.markRead([itemId(1)])
    own.center.send({ kind: 'unread', count: 2 })
    await settle()
    expect(own.client.calls.filter(c => c.id === 'me.notifications.list')).toHaveLength(1)
    expect(own.inbox.snapshot().items.map(i => i.readAt !== null)).toEqual([false, true])
    answer.resolve({ updated: 1 })
    await marked

    const behind = store({ orgId: null }, { 'me.notifications.list': () => page([item(1)]), 'me.notifications.unreadCount': () => ({ count: 5 }) })
    await behind.inbox.ensureLoaded()
    behind.center.send({ kind: 'unread', count: 5 })
    await settle()
    await settle()
    expect(behind.client.calls.filter(c => c.id === 'me.notifications.list')).toHaveLength(2)
  })

  test('the count that the stream tells is newer than an answer that was asked for before it; a question after it counts again', async () => {
    const counts: Array<(count: number) => void> = []
    const { inbox, center } = store({ orgId: null }, {
      'me.notifications.list': () => page([item(2), item(1)]),
      'me.notifications.unreadCount': () => new Promise(done => counts.push(count => done({ count }))),
    })
    const loaded = inbox.ensureLoaded()
    await settle()
    center.send({ kind: 'unread', count: 2 })
    counts[0]!(1)
    await loaded
    expect(inbox.snapshot().unread).toBe(2)
    // asked for while another question is on its way: the answer of the second one counts
    void inbox.refreshCount()
    await settle()
    center.send({ kind: 'unread', count: 2 })
    void inbox.refreshCount()
    counts[1]!(2)
    await settle()
    counts[2]!(0)
    await settle()
    expect(inbox.snapshot().unread).toBe(0)
  })

  test('a refused change takes back what it changed, and not what came meanwhile', async () => {
    const answer = Promise.withResolvers<never>()
    const { inbox, center, failures } = store({ orgId: null }, {
      'me.notifications.list': () => page([item(2), item(1)]),
      'me.notifications.unreadCount': () => ({ count: 2 }),
      'me.notifications.read': () => answer.promise,
    })
    await inbox.ensureLoaded()
    const marked = inbox.markAllRead()
    center.send({ kind: 'notification', item: item(3), fresh: true })
    answer.reject(refused(503, 'unavailable'))
    await marked
    expect(failures).toEqual(['read'])
    expect(inbox.snapshot().items.map(i => [i.id, i.readAt])).toEqual([[itemId(3), null], [itemId(2), null], [itemId(1), null]])
    expect(inbox.snapshot().unread).toBe(3)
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
