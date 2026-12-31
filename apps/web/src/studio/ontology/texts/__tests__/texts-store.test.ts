/** What the page of better texts reads, sends and keeps (TOL-3), while a model works and other people do too. */
import { afterEach, describe, expect, jest, test } from 'bun:test'
import { errorAnswer } from '../../../../shell/__tests__/fake-fetch'
import { reasonOf } from '../../../../shell/errors'
import { keyOf, TextsStore, type Asked } from '../texts-store'
import { aService, SOURCE } from './made-up'

const FIRST: Asked = { source: null, show: null, search: '', call: null }
const open: TextsStore[] = []
async function opened(count = 46, asked: Partial<Asked> = {}) {
  const service = aService(count)
  const store = new TextsStore({ client: service.client, params: service.params })
  open.push(store)
  await store.open({ ...FIRST, ...asked })
  return { ...service, store, now: () => store.getSnapshot() }
}
afterEach(() => {
  for (const store of open.splice(0)) store.close()
  jest.useRealTimers()
})
const settled = async () => { for (let turn = 0; turn < 400; turn++) await Promise.resolve() }
/** Two seconds go by, and what was asked then is answered. */
const waits = async () => { jest.advanceTimersByTime(2_000); await settled() }

describe('what the page shows first', () => {
  test('the weak ones when nothing is proposed, and all when none is weak', async () => {
    const { now, asked, store } = await opened()
    expect([now().show, now().list?.total, now().at, store.call?.id]).toEqual(['weak', 23, 0, 'call-0'])
    expect(asked()).toEqual(['GET ', 'GET /calls?…&show=weak&search=&from=0'])
    const other = await opened(1)
    other.change('call-0', { weak: [] })
    await other.store.open({ ...FIRST, source: { kind: 'service', ref: 'other.yaml' } })
    expect(other.now().show).toBe('all')
  })

  test('the call of the address, on the page of the list on which it is', async () => {
    const { now, store, asked } = await opened(200, { source: SOURCE, show: 'all', call: 'read/call-150' })
    expect([now().at, now().list?.from, store.call?.id]).toEqual([150, 140, 'call-150'])
    expect(asked().at(-1)).toBe('GET /calls?…&show=all&search=&from=0&call=read/call-150')
  })

  test('a call of the address that is not among those of the list is shown among all', async () => {
    const { now, store } = await opened(46, { source: SOURCE, call: 'read/call-7' })
    expect([now().show, now().at, store.call?.id]).toEqual(['all', 7, 'call-7'])
    // and one that is gone shows the first
    const gone = await opened(46, { source: SOURCE, call: 'read/gone' })
    expect([gone.now().show, gone.now().at]).toEqual(['all', 0])
  })

  test('the address that the page writes itself reads nothing again', async () => {
    const { store, asked } = await opened()
    asked()
    await store.open({ source: SOURCE, show: 'weak', search: '', call: 'read/call-0' })
    expect(asked()).toEqual([])
    await store.open({ source: SOURCE, show: 'all', search: '', call: null })
    expect(asked()).toEqual(['GET /calls?…&show=all&search=&from=0'])
  })

  test('says why it could not be read, and reads it at the next try', async () => {
    const service = aService(4)
    service.refuse.next = errorAnswer(500, 'internal')
    const store = new TextsStore({ client: service.client, params: service.params })
    open.push(store)
    await store.open(FIRST)
    expect([store.getSnapshot().about, store.getSnapshot().aboutError === null]).toEqual([null, false])
    await store.open(FIRST)
    expect([store.getSnapshot().about?.look?.calls, store.getSnapshot().aboutError]).toEqual([4, null])
  })
})

describe('from one call to the next', () => {
  test('goes over the end of a page, and stops at both ends', async () => {
    const { store, now, asked } = await opened()
    asked()
    await store.show(19)
    expect([store.call?.id, asked()]).toEqual(['call-38', []])
    await store.show(20)
    expect([store.call?.id, now().list?.from]).toEqual(['call-40', 20])
    await store.show(23)
    await store.show(-1)
    expect(store.call?.id).toBe('call-40')
    await store.show(19)
    expect([store.call?.id, now().list?.from]).toEqual(['call-38', 0])
  })

  test('a search begins at its first one, and an old answer changes nothing', async () => {
    const { store, now } = await opened()
    await store.show(5)
    await Promise.all([store.read({ search: 'call-4' }), store.read({ search: 'call-44' })])
    expect([now().list?.calls.map(keyOf), now().at, now().reading]).toEqual([['read/call-44'], 0, false])
    await store.go('read/call-9')
    expect([now().search, now().show, store.call?.id]).toEqual(['', 'all', 'call-9'])
  })
})

describe('a round', () => {
  test('says its price first, and each other choice asks again', async () => {
    const { store, now, asked } = await opened()
    await store.estimate('weak')
    expect(now().estimate).toMatchObject({ calls: 'weak', said: { calls: 19, costUsd: 0.04 } })
    asked()
    await Promise.all([store.estimate('all'), store.estimate(null)])
    expect(now().estimate).toBeNull()
    expect(asked()).toEqual(['POST /estimate'])
  })

  test('is looked at every two seconds until it ends, and the first proposals come by themselves', async () => {
    jest.useFakeTimers()
    const { store, now, answers, asked } = await opened()
    await store.start('weak')
    await settled()
    expect([store.round?.state, store.round?.waiting, now().show]).toEqual(['running', 23, 'weak'])
    asked()
    answers(8)
    await waits()
    expect([now().show, now().list?.total, now().at, store.call?.state]).toEqual(['open', 8, 0, 'open'])
    // the person looks at the third one, and it stays when more come in
    await store.show(2)
    answers(8)
    await waits()
    expect([now().list?.total, now().at, store.call?.id]).toEqual([16, 2, 'call-4'])
    answers(100)
    await waits()
    expect([store.round?.state, store.round?.measure?.after]).toEqual(['ended', 19])
    asked()
    await waits()
    await waits()
    expect(asked()).toEqual([])
  })

  test('does not put another call in the place of the one that somebody writes about', async () => {
    jest.useFakeTimers()
    const { store, now, answers } = await opened()
    await store.start('weak')
    store.stay(true)
    answers(8)
    await waits()
    expect([now().show, store.call?.id, store.call?.state]).toEqual(['weak', 'call-0', 'open'])
  })

  test('a page that is closed asks no more, and asks again when it is back', async () => {
    jest.useFakeTimers()
    const { store, asked } = await opened()
    await store.start('weak')
    store.close()
    asked()
    await waits()
    expect(asked()).toEqual([])
    await store.open(FIRST)
    await waits()
    expect(asked()).toEqual(['GET ?kind=service&ref=shop-api.yaml'].map((one) => one.replace('kind=service&ref=shop-api.yaml', '…')))
  })

  test('can be stopped, and goes on with what is left', async () => {
    const { store, answers } = await opened()
    await store.start('weak')
    answers(8)
    await store.work('stop')
    expect([store.round?.state, store.round?.error, store.round?.waiting]).toEqual(['ended', 'stopped', 15])
    await store.work('go_on')
    expect([store.round?.state, store.round?.error]).toEqual(['running', null])
  })
})

describe('what the person decides', () => {
  const proposed = async (many: number) => {
    const all = await opened()
    await all.store.start('weak')
    all.answers(many)
    await all.store.work('stop')
    await all.store.read({ show: 'open', at: 0 })
    all.asked()
    return all
  }

  test('the next one stands in the place of the one that was taken over, and at the end the one before', async () => {
    const { store, now, requests } = await proposed(3)
    await store.show(1)
    expect(await store.take(store.call!)).toMatchObject({ taken: 1 })
    expect([now().list?.total, now().at, store.call?.id]).toEqual([2, 1, 'call-4'])
    expect(requests.find(({ path }) => path.endsWith('/take'))?.body).toEqual({ source: SOURCE, calls: [{ kind: 'read', id: 'call-2', revision: 1 }] })
    await store.leave(store.call!, true)
    expect([now().list?.total, now().at, store.call?.id]).toEqual([1, 0, 'call-0'])
    await store.take(store.call!)
    expect([now().list?.total, store.call]).toEqual([0, null])
  })

  test('two presses are one request, and the same press after a lost answer has the same key', async () => {
    const { store, refuse, requests } = await proposed(3)
    const call = store.call!
    refuse.next = errorAnswer(500, 'internal')
    await store.take(call).catch(() => {})
    expect(store.getSnapshot().error?.doing).toBe('take')
    const [one, other] = await Promise.all([store.take(call), store.take(call)])
    expect([one?.taken, other]).toEqual([1, null])
    const keys = requests.filter(({ path }) => path.endsWith('/take')).map(({ headers }) => new Headers(headers).get('idempotency-key'))
    expect([keys.length, new Set(keys).size, keys[0] !== null]).toEqual([2, 1, true])
  })

  test('what somebody else changed is shown as it is now, with the reason', async () => {
    const { store, refuse, conflict, change } = await proposed(3)
    const call = store.call!
    change(call.id, { revision: 7 })
    refuse.next = conflict('changed')
    const error = await store.take(call).then(() => null, (caught: unknown) => caught)
    expect(reasonOf(error)).toBe('changed')
    await Bun.sleep(5)
    expect([store.call?.revision, reasonOf(store.getSnapshot().error?.error)]).toEqual([7, 'changed'])
  })

  test('all together says how many the person saw, and shows them as taken over', async () => {
    const { store, now, requests } = await proposed(8)
    expect(await store.takeAll()).toMatchObject({ taken: 8 })
    expect(requests.find(({ path }) => path.endsWith('/take'))?.body).toMatchObject({ source: SOURCE, open: 8 })
    expect([now().show, now().list?.total]).toEqual(['taken', 8])
  })
})
