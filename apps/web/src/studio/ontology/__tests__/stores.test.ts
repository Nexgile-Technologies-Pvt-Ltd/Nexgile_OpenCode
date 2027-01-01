/** What the review of the map reads and keeps (ONT-6): the list, the next entry, and the one entry that is open while other people work too. */
import { describe, expect, test } from 'bun:test'
import type { StudioMapDecide, StudioMapItem, StudioMapList } from '@nexgile/platform-client'
import { errorAnswer, fakeFetch, IDS, type Answer, type RecordedRequest } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { reasonOf } from '../../../shell/errors'
import { EntryStore } from '../entry-store'
import { projectMap } from '../map-calls'
import { MapStore } from '../map-store'
import { NO_FILTERS } from '../place'
import { DIGEST, entry, item, list } from './made-up'

const BASE = `/api/v1/orgs/${IDS.acme}/studio/projects/${IDS.created}/map`
const ok = (body: unknown): Answer => ({ status: 200, body })
const mapOf = (client: ReturnType<typeof createWebPlatformClient>) => projectMap(client, { orgId: IDS.acme, projectId: IDS.created })
const ids = (items: readonly { id: string }[]) => items.map(({ id }) => id).join(' ')

function setUp(answer: (request: RecordedRequest) => Answer | Promise<Answer>) {
  const { fetch, requests } = fakeFetch(answer)
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  return { client, requests, asked: () => requests.splice(0).map(({ method, path }) => `${method} ${path.replace(BASE, '')}`) }
}
/** An answer that comes when the test says so. */
function later<T>() {
  let give!: (value: T) => void
  const promise = new Promise<T>((resolve) => { give = resolve })
  return { promise, give }
}

describe('the list', () => {
  /** A map of so many entries, in pages of the size that was asked for. */
  const paged = (count: number, over: (index: number) => Partial<StudioMapItem> = () => ({}), atFirst = 0) => {
    const all = Array.from({ length: count }, (_, index) => item(`r-${index}`, over(index)))
    const { client, requests, asked } = setUp(({ path }) => {
      const query = new URL(path, 'http://a.test').searchParams
      const from = Number(query.get('after') ?? 0)
      const to = from + Number(query.get('limit'))
      const whole = list(all)
      return ok({ ...whole, entries: all.slice(from, to), next: to < all.length ? String(to) : null } satisfies StudioMapList)
    })
    return { all, requests, asked, store: new MapStore(mapOf(client), atFirst) }
  }

  test('comes page by page; two presses on "more" are one request, and nothing is there twice', async () => {
    const { store, asked } = paged(120)
    expect(store.getSnapshot()).toMatchObject({ about: null, entries: [], reading: true })
    await store.read(NO_FILTERS)
    expect([store.getSnapshot().entries.length, store.getSnapshot().about?.total, store.getSnapshot().next]).toEqual([50, 120, '50'])
    await Promise.all([store.more(), store.more()])
    expect(store.getSnapshot().entries.length).toBe(100)
    await store.more()
    await store.more()
    expect([store.getSnapshot().entries.length, store.getSnapshot().next]).toEqual([120, null])
    expect(asked()).toEqual(['GET ?state=open&limit=50', 'GET ?state=open&limit=50&after=50', 'GET ?state=open&limit=50&after=100'])
    // read again: all that was shown stays shown
    await store.read(NO_FILTERS)
    expect([store.getSnapshot().entries.length, new Set(store.getSnapshot().entries.map(({ id }) => id)).size]).toEqual([120, 120])
    expect(asked()).toEqual(['GET ?state=open&limit=100', 'GET ?state=open&limit=100&after=100'])
  })

  test('who comes back to it has as many as before at once, and other filters begin again', async () => {
    const { store, asked } = paged(400, undefined, 320)
    await store.read({ ...NO_FILTERS, kind: 'rule' })
    expect(store.getSnapshot().entries.length).toBe(400)
    expect(asked().length).toBe(4)
    await store.read(NO_FILTERS)
    expect(store.getSnapshot().entries.length).toBe(50)
  })

  test('an entry that moved to the next page meanwhile is there once', async () => {
    const { client } = setUp(({ path }) => ok(path.includes('after=') ? list([item('b'), item('c')]) : { ...list([item('a'), item('b')]), next: 'x' }))
    const store = new MapStore(mapOf(client))
    await store.read(NO_FILTERS)
    await store.more()
    expect(ids(store.getSnapshot().entries)).toBe('a b c')
  })

  test('an answer for the filters of a moment ago changes nothing', async () => {
    const slow = later<Answer>()
    const { client } = setUp(({ path }) => (path.includes('kind=rule') ? slow.promise : ok(list([item('new', { kind: 'link' })]))))
    const store = new MapStore(mapOf(client))
    const old = store.read({ ...NO_FILTERS, kind: 'rule' })
    await store.read({ ...NO_FILTERS, kind: 'link' })
    slow.give(ok(list([item('old')])))
    await old
    expect([ids(store.getSnapshot().entries), store.getSnapshot().filters.kind, store.getSnapshot().reading]).toEqual(['new', 'link', false])
  })

  test('a list that cannot be read keeps what was shown, and the next try gets it', async () => {
    let answer = ok(list([item('a')]))
    const { client } = setUp(() => answer)
    const store = new MapStore(mapOf(client))
    await store.read(NO_FILTERS)
    answer = errorAnswer(503, 'unavailable')
    await store.read(NO_FILTERS)
    expect([ids(store.getSnapshot().entries), store.getSnapshot().error !== null, store.getSnapshot().reading]).toEqual(['a', true, false])
    answer = ok(list([item('a'), item('b')]))
    await store.read(NO_FILTERS)
    expect([ids(store.getSnapshot().entries), store.getSnapshot().error]).toEqual(['a b', null])
  })

  test('the next one is the next below that waits, then the first that was not looked at, and then none', async () => {
    const { store } = paged(5, (index) => (index === 2 ? { state: 'approved' } : {}))
    await store.read({ ...NO_FILTERS, state: 'all' })
    const next = async (id: string) => (await store.nextAfter({ kind: 'rule', id }))?.id ?? null
    expect(await next('r-1')).toBe('r-3')
    expect(await next('r-3')).toBe('r-4')
    // behind the last one it begins at the top again, and never comes back to one that was left for later
    expect(await next('r-4')).toBe('r-0')
    expect(await next('r-0')).toBeNull()
    // an entry that this list does not hold, from a link
    expect(await next('elsewhere')).toBeNull()
    // the same list read again brings none of them back, and other filters begin a new round
    await store.read({ ...NO_FILTERS, state: 'all' })
    expect(await next('r-1')).toBeNull()
    await store.read(NO_FILTERS)
    expect(await next('r-1')).toBe('r-3')
  })

  test('the next one can be on the next page', async () => {
    const { store, asked } = paged(120, (index) => (index > 0 && index < 110 ? { state: 'approved' } : {}))
    await store.read({ ...NO_FILTERS, state: 'all' })
    asked()
    expect((await store.nextAfter({ kind: 'rule', id: 'r-0' }))?.id).toBe('r-110')
    expect(asked().length).toBe(2)
  })

  test('when the next page cannot be read, the one to go to is one that is here, and it does not ask for ever', async () => {
    let isFine = true
    const { client, requests } = setUp(() => (isFine ? ok({ ...list([item('a'), item('b', { state: 'approved' })]), next: 'x' }) : errorAnswer(500, 'internal')))
    const store = new MapStore(mapOf(client))
    await store.read({ ...NO_FILTERS, state: 'all' })
    isFine = false
    expect((await store.nextAfter({ kind: 'rule', id: 'b' }))?.id).toBe('a')
    expect(requests.length).toBe(2)
  })

  test('a decision changes its row and the numbers at once', async () => {
    const { store, asked } = paged(3)
    await store.read(NO_FILTERS)
    store.changed(item('r-1', { state: 'approved', revision: 2 }))
    let { entries, about } = store.getSnapshot()
    expect([ids(entries), about?.total, about?.states.draft, about?.states.approved]).toEqual(['r-0 r-2', 2, 2, 1])
    // changed, and still a draft: it stays where it is, with what it says now
    store.changed(item('r-2', { title: 'Other', revision: 2 }))
    ;({ entries, about } = store.getSnapshot())
    expect([entries.map(({ title }) => title), about?.total, about?.states.draft]).toEqual([['Rule r-0', 'Other'], 2, 2])
    // one that this list does not show: the numbers are read again
    asked()
    store.changed(item('r-9', { state: 'approved' }))
    expect(store.getSnapshot().entries).toBe(entries)
    while (store.getSnapshot().reading) await Bun.sleep(0)
    expect(asked()).toEqual(['GET ?state=open&limit=50'])
  })

  test('what this person approved and somebody else has to approve too is known at once, and no longer when it is decided (#2087)', async () => {
    const { store } = paged(3)
    await store.read(NO_FILTERS)
    const mine = () => store.getSnapshot().about?.approvedByYou
    store.changed(item('r-1'), true)
    expect(mine()).toEqual({ total: 1, keys: [{ kind: 'rule', id: 'r-1' }] })
    // said twice, it counts once
    store.changed(item('r-1'), true)
    store.changed(item('r-0', { state: 'approved' }))
    expect(mine()).toEqual({ total: 1, keys: [{ kind: 'rule', id: 'r-1' }] })
    store.changed(item('r-1', { title: 'Other' }))
    expect(mine()).toEqual({ total: 0, keys: [] })
  })

  test('the next one is one of the filters that the person has just chosen, not of those before', async () => {
    const slow = later<Answer>()
    const { client } = setUp(({ path }) => (path.includes('search=money') ? slow.promise : ok(list([item('a'), item('b')]))))
    const store = new MapStore(mapOf(client))
    await store.read(NO_FILTERS)
    const money = store.read({ ...NO_FILTERS, search: 'money' })
    const next = store.nextAfter({ kind: 'rule', id: 'a' })
    slow.give(ok(list([item('a'), item('m-1'), item('m-2')])))
    await money
    expect(await next).toEqual({ kind: 'rule', id: 'm-1' })
    // and when it cannot be read, nobody waits for ever
    const other = new MapStore(mapOf(setUp(({ path }) => (path.includes('search=') ? errorAnswer(403, 'forbidden') : ok(list([item('a')])))).client))
    await other.read(NO_FILTERS)
    void other.read({ ...NO_FILTERS, search: 'x' })
    expect(await other.nextAfter({ kind: 'rule', id: 'a' })).toBeNull()
  })

  test('a list that was read before a decision and arrives after it does not bring the old state back', async () => {
    const slow = later<Answer>()
    const answers: (Answer | Promise<Answer>)[] = [ok(list([item('a'), item('b')])), slow.promise, ok(list([item('b')]))]
    const { client, asked } = setUp(() => answers.shift()!)
    const store = new MapStore(mapOf(client))
    await store.read(NO_FILTERS)
    const before = store.read(NO_FILTERS)
    store.changed(item('a', { state: 'approved', revision: 2 }))
    expect(ids(store.getSnapshot().entries)).toBe('b')
    slow.give(ok(list([item('a'), item('b')])))
    await before
    while (store.getSnapshot().reading) await Bun.sleep(0)
    expect([ids(store.getSnapshot().entries), asked().length]).toEqual(['b', 3])
  })

  test('near the end the next page is read before somebody waits for it', async () => {
    const { store, asked } = paged(80)
    await store.read(NO_FILTERS)
    asked()
    store.changed(item('r-10', { state: 'approved' }))
    expect(asked()).toEqual([])
    store.changed(item('r-45', { state: 'approved' }))
    for (let tries = 0; store.getSnapshot().next !== null && tries < 200; tries++) await Bun.sleep(1)
    expect(asked()).toEqual(['GET ?state=open&limit=50&after=50'])
  })
})

describe('the entry that is open', () => {
  const KEY = { kind: 'rule' as const, id: 'refund-allowed' }
  const decide = (store: EntryStore, body: StudioMapDecide, onMissed: (error: unknown) => void = () => { throw new Error('It was shown.') }) => store.decide(KEY, body, onMissed)
  const first = entry({ revision: 1 })
  function open(answer: { get: Answer | Promise<Answer>; decide?: Answer | Promise<Answer> }) {
    const server = answer
    const { client, requests, asked } = setUp(({ method }) => (method === 'GET' ? server.get : server.decide!))
    return { server, requests, asked, store: new EntryStore(mapOf(client)) }
  }

  test('is read once, and an answer for the one before it changes nothing', async () => {
    const slow = later<Answer>()
    const { store, server, asked, requests } = open({ get: slow.promise })
    const old = store.open({ kind: 'link', id: 'before' })
    while (requests.length === 0) await Bun.sleep(0)
    server.get = ok(first)
    await store.open(KEY)
    await store.open({ ...KEY })
    slow.give(ok(entry({ id: 'before', kind: 'link' })))
    await old
    expect([store.getSnapshot().entry?.id, store.getSnapshot().key, store.getSnapshot().reading]).toEqual(['refund-allowed', KEY, false])
    expect(asked()).toEqual(['GET /entries/link/before', 'GET /entries/rule/refund-allowed'])
    await store.open(null)
    expect(store.getSnapshot()).toMatchObject({ key: null, entry: null, error: null })
  })

  test('a check that ran while it was open is no decision of somebody, and an approval is one', async () => {
    const { store, server } = open({ get: ok(entry()) })
    await store.open(KEY)
    server.get = ok(entry({ revision: 2, state: 'tested' }))
    await store.read()
    expect([store.getSnapshot().was, store.getSnapshot().entry?.state]).toEqual([null, 'tested'])
    server.get = ok(entry({ revision: 3, state: 'approved' }))
    await store.read()
    expect([store.getSnapshot().was?.state, store.getSnapshot().entry?.state]).toEqual(['tested', 'approved'])
  })
  test('changed while it was open: the page gets what the person saw, also after two changes, until they have seen it', async () => {
    const { store, server } = open({ get: ok(first) })
    await store.open(KEY)
    await store.read()
    expect(store.getSnapshot().was).toBeNull()
    server.get = ok(entry({ revision: 2, title: 'Second' }))
    await store.read()
    server.get = ok(entry({ revision: 3, title: 'Third' }))
    await store.read()
    expect([store.getSnapshot().entry?.title, store.getSnapshot().was?.revision]).toEqual(['Third', 1])
    store.seen()
    expect(store.getSnapshot()).toMatchObject({ was: null, refused: null })
    await store.read()
    expect(store.getSnapshot().was).toBeNull()
  })

  test('a refused approval reads the entry again and says why; a lost answer does not', async () => {
    const { store, server, asked } = open({ get: ok(first), decide: errorAnswer(409, 'conflict', { reason: 'changed' }) })
    await store.open(KEY)
    asked()
    server.get = ok(entry({ revision: 2, title: 'Other' }))
    expect(await decide(store, { decision: 'approve', seen: DIGEST('a'), revision: 1 })).toBeNull()
    expect(asked()).toEqual(['POST /entries/rule/refund-allowed', 'GET /entries/rule/refund-allowed'])
    expect([reasonOf(store.getSnapshot().refused), store.getSnapshot().was?.revision, store.getSnapshot().entry?.title, store.getSnapshot().sending]).toEqual(['changed', 1, 'Other', null])
    server.decide = errorAnswer(503, 'unavailable')
    expect(await decide(store, { decision: 'approve', seen: DIGEST('a'), revision: 2 })).toBeNull()
    // the client tries a lost answer again by itself, and nothing is read
    expect(new Set(asked())).toEqual(new Set(['POST /entries/rule/refund-allowed']))
    expect(store.getSnapshot().refused).not.toBeNull()
  })

  test('the same decision again has the same key, and another one a new key', async () => {
    const { store, server, requests } = open({ get: ok(first), decide: errorAnswer(503, 'unavailable') })
    await store.open(KEY)
    const approve = { decision: 'approve', seen: DIGEST('a'), revision: 1 } as const
    await decide(store, approve)
    await decide(store, approve)
    await decide(store, { ...approve, note: 'I asked.' })
    server.decide = ok({ entry: entry({ revision: 2, state: 'approved' }), version: 2 })
    const decided = await decide(store, approve)
    expect(decided?.version).toBe(2)
    const sent = requests.filter(({ method }) => method === 'POST').map(({ headers, body }) => ({ key: headers['idempotency-key'], note: (body as { note?: string }).note }))
    const keys = (from: number, to: number) => new Set(sent.slice(from, to).map(({ key }) => key))
    const noted = sent.findIndex(({ note }) => note !== undefined)
    expect(sent[0]!.key).toBeTruthy()
    expect([noted > 1, keys(0, noted).size, keys(noted, sent.length - 1).size, new Set(sent.map(({ key }) => key)).size]).toEqual([true, 1, 1, 2])
    // nobody knows whether the first one arrived, so the last press is the first one again
    expect(sent.at(-1)!.key).toBe(sent[0]!.key)
  })

  test('a double press is one decision, and its answer is what is shown without another request', async () => {
    const slow = later<Answer>()
    const { store, asked } = open({ get: ok(first), decide: slow.promise })
    await store.open(KEY)
    asked()
    const one = decide(store, { decision: 'approve', seen: DIGEST('a'), revision: 1 })
    expect(store.getSnapshot().sending).toBe('approve')
    expect(await decide(store, { decision: 'approve', seen: DIGEST('a'), revision: 1 })).toBeNull()
    slow.give(ok({ entry: entry({ revision: 2, state: 'approved' }), version: 2 }))
    expect((await one)?.entry.state).toBe('approved')
    expect(store.getSnapshot()).toMatchObject({ entry: { state: 'approved', revision: 2 }, was: null, sending: null })
    expect(asked()).toEqual(['POST /entries/rule/refund-allowed'])
  })

  test('the person opened another entry before the answer came: the answer is given back, and what is shown stays', async () => {
    const slow = later<Answer>()
    const { store, server } = open({ get: ok(first), decide: slow.promise })
    await store.open(KEY)
    const one = decide(store, { decision: 'approve', seen: DIGEST('a'), revision: 1 })
    server.get = ok(entry({ id: 'other', kind: 'link' }))
    await store.open({ kind: 'link', id: 'other' })
    slow.give(ok({ entry: entry({ revision: 2, state: 'approved' }), version: 2 }))
    expect((await one)?.entry.id).toBe('refund-allowed')
    expect([store.getSnapshot().entry?.id, store.getSnapshot().sending]).toEqual(['other', null])
  })

  test('and also when that other entry is still being read: it comes', async () => {
    const [decision, reading] = [later<Answer>(), later<Answer>()]
    const { store, server } = open({ get: ok(first), decide: decision.promise })
    await store.open(KEY)
    const one = decide(store, { decision: 'approve', seen: DIGEST('a'), revision: 1 })
    server.get = reading.promise
    const other = store.open({ kind: 'link', id: 'other' })
    decision.give(ok({ entry: entry({ revision: 2, state: 'approved' }), version: 2 }))
    await one
    reading.give(ok(entry({ id: 'other', kind: 'link' })))
    await other
    expect(store.getSnapshot()).toMatchObject({ entry: { id: 'other' }, reading: false, error: null })
  })

  test('a read of the entry itself that was asked before the decision does not bring the old one back', async () => {
    const reading = later<Answer>()
    const { store, server } = open({ get: ok(first), decide: ok({ entry: entry({ revision: 2, state: 'approved' }), version: 2 }) })
    await store.open(KEY)
    server.get = reading.promise
    const old = store.read()
    await decide(store, { decision: 'approve', seen: DIGEST('a'), revision: 1 })
    reading.give(ok(first))
    await old
    expect(store.getSnapshot()).toMatchObject({ entry: { revision: 2, state: 'approved' }, was: null, reading: false })
  })

  test('refused, or lost, when another entry is open or none: whoever pressed hears why, and the other entry says nothing about it', async () => {
    for (const next of [{ kind: 'link' as const, id: 'other' }, null]) {
      const slow = later<Answer>()
      const { store, server, asked } = open({ get: ok(first), decide: slow.promise })
      await store.open(KEY)
      const missed: unknown[] = []
      const one = decide(store, { decision: 'approve', seen: DIGEST('a'), revision: 1 }, (error) => missed.push(reasonOf(error)))
      server.get = ok(entry({ id: 'other', kind: 'link' }))
      await store.open(next)
      asked()
      slow.give(errorAnswer(409, 'conflict', { reason: 'changed' }))
      expect(await one).toBeNull()
      expect([missed, store.getSnapshot().entry?.id, store.getSnapshot().refused, asked()]).toEqual([['changed'], next?.id, null, []])
    }
  })

  test('back at the entry before the answer: it is still on its way, no second one goes out, and the refusal stands there', async () => {
    const slow = later<Answer>()
    const { store, server, requests } = open({ get: ok(first), decide: slow.promise })
    await store.open(KEY)
    const one = decide(store, { decision: 'approve', seen: DIGEST('a'), revision: 1 })
    await store.open(null)
    server.get = ok(first)
    await store.open(KEY)
    expect(store.getSnapshot().sending).toBe('approve')
    expect(await decide(store, { decision: 'approve', seen: DIGEST('a'), revision: 1 })).toBeNull()
    slow.give(errorAnswer(409, 'conflict', { reason: 'blocked' }))
    await one
    expect(store.getSnapshot()).toMatchObject({ sending: null })
    expect([reasonOf(store.getSnapshot().refused), requests.filter(({ method }) => method === 'POST').length]).toEqual(['blocked', 1])
  })

  test('two entries can be decided about at the same time, and their answers come in any order', async () => {
    const answers = { [KEY.id]: later<Answer>(), other: later<Answer>() }
    const { client } = setUp(({ method, path }) => {
      const id = path.split('/').at(-1) as 'other'
      return method === 'GET' ? ok(entry({ id, revision: 1 })) : answers[id].promise
    })
    const store = new EntryStore(mapOf(client))
    const other = { kind: 'rule' as const, id: 'other' }
    const body = { decision: 'approve', seen: DIGEST('a'), revision: 1 } as const
    await store.open(KEY)
    const one = decide(store, body)
    await store.open(other)
    const two = store.decide(other, body, () => {})
    answers.other.give(ok({ entry: entry({ id: 'other', revision: 2, state: 'approved' }), version: 3 }))
    expect((await two)?.version).toBe(3)
    answers[KEY.id]!.give(ok({ entry: entry({ revision: 2, state: 'approved' }), version: 2 }))
    expect((await one)?.entry.id).toBe(KEY.id)
    expect(store.getSnapshot()).toMatchObject({ entry: { id: 'other', state: 'approved' }, sending: null })
  })
})
