/** The check of a company's own memory service (REM-2, #2166), with a service in memory and a made-up clock: one that is right, and one for each mistake. */
import { describe, expect, test } from 'bun:test'

import { type MemoryCall, type MemoryRequest } from '../calls.ts'
import { type CheckedMemory, checkMemory, INSTEAD_OF_CALL, type MemoryCheckId, type MemoryCheckOptions, untilTidy } from '../check.ts'

interface Kept { id: string; area: string; owner: string; key: string; text: string }
interface Reply { status: number; json?: unknown; ms?: number }
type Key = 'right' | 'wrong' | 'none'
/** What this service does otherwise. `usual` is what a right one answers, and it does the work only when it is asked. */
type Flaw = (request: MemoryRequest, usual: () => Reply, service: Service, key: Key) => Reply | null

const PAGE = 100
class Service {
  entries: Kept[] = []
  time = 0
  asked: Array<{ call: MemoryCall; key: Key; at: number }> = []
  private count = 0
  private readonly flaw: Flaw
  constructor(flaw: Flaw) {
    this.flaw = flaw
  }
  within = (area: string, owner?: string): Kept[] => this.entries.filter((one) => one.area === area && (owner === undefined || one.owner === owner))
  one = ({ of }: MemoryRequest): Kept | undefined => this.entries.find(({ id, area }) => id === of.id && area === of.area)
  remove = (is: (one: Kept) => boolean): void => void (this.entries = this.entries.filter((one) => !is(one)))
  add(request: MemoryRequest, id = `e${++this.count}`): Reply {
    const { key, owner, text } = request.body as { key: string; owner: string; text: string }
    this.entries.push({ id, area: request.of.area, owner, key, text })
    return { status: 201, json: { id } }
  }
  page(all: Kept[], after: string | null | undefined, most = PAGE): Reply {
    const from = Number(after ?? 0)
    return { status: 200, json: { entries: all.slice(from, from + most).map(({ id, key, text }) => ({ id, key, text })), next: from + most < all.length ? from + most : null } }
  }
  usual(request: MemoryRequest, key: Key): Reply {
    if (key !== 'right') return { status: 401 }
    const { call, of } = request
    const one = this.one(request)
    if (call === 'write') {
      const same = this.within(of.area, of.owner).find((kept) => kept.key === request.body!.key)
      if (!same) return this.add(request)
      same.text = request.body!.text as string
      return { status: 200, json: { id: same.id } }
    }
    if (call === 'find') return { status: 200, json: { entries: this.within(of.area, of.owner).slice(0, request.body!.most as number).map(({ id }) => ({ id })) } }
    if (call === 'list') return this.page(this.within(of.area, of.owner), of.after)
    if (call === 'forget') {
      this.remove(({ area, owner }) => area === of.area && owner === of.owner)
      return { status: 204 }
    }
    if (!one) return { status: 404 }
    if (call === 'read') return { status: 200, json: { id: one.id, key: one.key, text: one.text } }
    if (call === 'change') one.text = request.body!.text as string
    else this.remove(({ id }) => id === one.id)
    return { status: 204 }
  }
  answer(request: MemoryRequest, key: Key): Reply {
    if (this.asked.length > 3_000) throw new Error('It asks without an end.')
    this.asked.push({ call: request.call, key, at: this.time })
    return this.flaw(request, () => this.usual(request, key), this, key) ?? { status: -1 }
  }
}

async function checked(flaw: Flaw, options: Partial<MemoryCheckOptions> = {}): Promise<CheckedMemory & { service: Service; not: Partial<Record<MemoryCheckId, string | null>> }> {
  const service = new Service(flaw)
  const looked = await checkMemory(async (request, key) => {
    const { status, json, ms = 5 } = service.answer(request, key)
    service.time += ms
    return status === -1 ? { status: null, why: 'does not answer', ms } : { status, json, ms }
  }, { waitMs: 2_000, now: () => service.time, pause: async (ms) => void (service.time += ms), ...options })
  return { ...looked, service, not: Object.fromEntries(looked.lines.filter(({ is }) => is === 'wrong').map(({ id, problem }) => [id, problem])) }
}
const only = (call: MemoryCall, does: (request: MemoryRequest, usual: () => Reply, service: Service) => Reply): Flaw => (request, usual, service, key) => (request.call === call && key === 'right' ? does(request, usual, service) : usual())
/** Changes what stands in the answer of a call. */
const says = (call: MemoryCall, other: (json: any, request: MemoryRequest, service: Service) => unknown): Flaw =>
  only(call, (request, usual, service) => {
    const reply = usual()
    return reply.status === 200 ? { ...reply, json: other(reply.json, request, service) } : reply
  })
const isMany = (service: Service, { of }: MemoryRequest): boolean => service.within(of.area, of.owner).length > 5

test('a service that is right: every line says so, and nothing of the check stays there', async () => {
  const { lines, stopped, slowestMs, service } = await checked((_, usual) => usual())
  expect([new Set(lines.map(({ is }) => is)), lines.length, stopped, slowestMs, service.entries]).toEqual([new Set(['ok']), 15, null, 5, []])
  // each call was asked with another key and with none
  for (const key of ['wrong', 'none'] as const) expect(service.asked.filter((one) => one.key === key).map(({ call }) => call).toSorted()).toEqual(['change', 'delete', 'find', 'forget', 'list', 'read', 'write'])
})

test('a service that shows everything two seconds late, and one that answers slowly but in time, are right', async () => {
  const shownAt = new Map<string, number>()
  const late = await checked((request, usual, service) => {
    const reply = usual()
    if (request.call === 'write' && reply.status === 201) shownAt.set((reply.json as { id: string }).id, service.time + 2_000)
    const isLate = (id: string): boolean => (shownAt.get(id) ?? 0) > service.time
    if (request.call === 'read' && isLate(request.of.id!)) return { status: 404 }
    if ((request.call === 'list' || request.call === 'find') && reply.status === 200) return { ...reply, json: { ...(reply.json as object), entries: (reply.json as { entries: Kept[] }).entries.filter(({ id }) => !isLate(id)) } }
    return reply
  })
  expect([late.not, late.stopped, late.service.entries]).toEqual([{}, null, []])
  const slow = await checked((_, usual) => ({ ...usual(), ms: 1_900 }))
  expect([slow.not, slow.slowestMs]).toEqual([{}, 1_900])
  // a slow one gets a short list
  expect(slow.service.asked.filter(({ call }) => call === 'write').length).toBeLessThan(late.service.asked.filter(({ call }) => call === 'write').length / 5)
})

describe('one mistake each, and what the check says about it, word for word', () => {
  const MISTAKES: ReadonlyArray<[name: string, flaw: Flaw, not: Partial<Record<MemoryCheckId, string>>]> = [
    ['cannot read', only('read', () => ({ status: 501 })), { read: 'answers 501, and the Runtime cannot do without this call' }],
    ['answers 500 to a change', only('change', (request, usual, service) => (service.one(request) ? { status: 500 } : usual())), { change: 'answers 500' }],
    ['shows an entry with another id', says('read', (json) => ({ ...json, id: 'other' })), { read: 'shows the entry with another id' }],
    ['shows an entry without its key', says('read', (json) => ({ ...json, key: null })), { read: '"key" is not the one that it was given with the entry' }],
    ['cuts a long text', says('read', (json) => ({ ...json, text: json.text.slice(0, 500) })), { text: 'makes another text out of what it is given: it was given 2000 characters, and shows 500' }],
    ['changes one sign', says('read', (json) => ({ ...json, text: json.text.replace('ß', 's') })), { text: 'makes another text out of what it is given: the character at place 13 is another one' }],
    ['never shows an entry', only('read', () => ({ status: 404 })), { read: 'does not show an entry within 10 seconds' }],
    ['keeps an entry twice that was sent twice', only('write', (request, _, service) => service.add(request)), { twice: 'gives an entry with a key that is there already another id, so it stands there twice' }],
    ['keeps the old text of an entry that comes again', only('write', (request, usual, service) => {
      const same = service.within(request.of.area).find(({ key }) => key === request.body!.key)
      return same ? { status: 200, json: { id: same.id } } : usual()
    }), { twice: 'makes another text out of what it is given: the character at place 37 is another one' }],
    ['shows an entry to another area', only('read', (request, usual, service) => {
      const one = service.entries.find(({ id }) => id === request.of.id)
      return one ? { status: 200, json: { id: one.id, key: one.key, text: one.text } } : usual()
    }), { areas: '"read" shows an entry of another area' }],
    ['deletes an entry of another area', only('delete', (request, usual, service) => {
      const isThere = service.entries.some(({ id }) => id === request.of.id)
      service.remove(({ id }) => id === request.of.id)
      return isThere ? { status: 204 } : usual()
    }), { areas: '"delete" deletes an entry of another area' }],
    ['answers 404 to a change', only('change', () => ({ status: 404 })), { change: 'answers 404 for an entry that is there' }],
    ['does not change the text', only('change', (request, _, service) => ({ status: service.one(request) ? 204 : 404 })), { change: 'makes another text out of what it is given: it was given 67 characters, and shows 43' }],
    ['lists an entry of another owner', says('list', (json, { of }, service) => ({ ...json, entries: of.after || isMany(service, { of } as MemoryRequest) ? json.entries : service.within(of.area) })), { owners: '"list" shows one owner an entry of another one' }],
    ['lists an entry of another area for one owner', says('list', (json, { of }, service) => ({ ...json, entries: of.owner && !of.after ? [...json.entries, ...service.entries.filter(({ area, owner }) => area !== of.area && owner === of.owner)] : json.entries })), { areas: '"list" shows an entry of another area' }],
    ['lists an entry of another area for nobody in particular', says('list', (json, { of }, service) => ({ ...json, entries: of.owner ? json.entries : [...json.entries, ...service.entries.filter(({ area }) => area !== of.area)] })), { areas: '"list" shows an entry of another area' }],
    ['does not list the first entry of an owner', says('list', (json, { of }, service) => ({ ...json, entries: of.owner && !isMany(service, { of } as MemoryRequest) ? json.entries.slice(1) : json.entries })), { list: 'an entry is missing in the list of its owner' }],
    ['lists an entry twice', says('list', (json, { of }, service) => ({ ...json, entries: isMany(service, { of } as MemoryRequest) ? json.entries : [...json.entries, ...json.entries.slice(0, 1)] })), { list: 'an entry stands in the list twice' }],
    ['lists without the key', says('list', (json) => ({ ...json, entries: json.entries.map(({ id, text }: Kept) => ({ id, text })) })), { list: '"key" is not the one that it was given with the entry' }],
    ['lists the first text of an entry', says('list', (json) => ({ ...json, entries: json.entries.map((one: Kept) => ({ ...one, text: 'before' })) })), { list: 'shows another text than "read"' }],
    ['lists nothing without an owner', says('list', (json, { of }) => ({ ...json, entries: of.owner ? json.entries : [] })), { list: 'an entry is missing in the list of the whole area, without "owner"' }],
    ['answers 404 for the list of somebody of whom nothing is there', only('list', (request, usual, service) => (service.within(request.of.area, request.of.owner).length === 0 ? { status: 404 } : usual())), { list: 'answers 404 for an owner of whom nothing is there, must be 200 without entries' }],
    ['lists everything for somebody it does not know', says('list', (json, { of }, service) => ({ ...json, entries: of.owner && !service.asked.some(({ call }) => call === 'delete' && service.within(of.area).length > 50) && json.entries.length === 0 ? service.within(of.area) : json.entries })), { owners: '"list" shows entries of others for an owner of whom nothing is there' }],
    ['does not find', says('find', () => ({ entries: [] })), { find: 'does not find an entry by a question that is about it' }],
    ['finds in another area', says('find', (json, { of }, service) => ({ entries: of.owner ? [...json.entries, ...service.entries.filter(({ area, owner }) => area !== of.area && owner === of.owner)].slice(0, 10) : json.entries }))
      , { areas: '"find" finds an entry of another area', find: 'gives more entries than "most" says' }],
    ['finds in another area when no owner is named', says('find', (json, { of }, service) => ({ entries: of.owner ? json.entries : service.entries })), { areas: '"find" finds an entry of another area' }],
    ['finds the entry of another owner', says('find', (json, { of, body }, service) => ({ entries: of.owner && json.entries.length > 0 ? [...json.entries, ...service.within(of.area)].slice(0, body!.most as number) : json.entries })), { owners: '"find" finds an entry of another owner' }],
    ['gives more than it was asked for', says('find', (_, { of }, service) => ({ entries: service.within(of.area, of.owner) })), { find: 'gives more entries than "most" says' }],
    ['finds nothing without an owner', says('find', (json, { of }) => ({ entries: of.owner ? json.entries : [] })), { find: 'finds nothing in the whole area, without "owner"' }],
    ['answers 404 when it finds nothing', only('find', (request, usual, service) => (service.within(request.of.area, request.of.owner).length === 0 ? { status: 404 } : usual())), { find: 'answers 404 for an owner of whom nothing is there, must be 200 without entries' }],
    ['finds something for somebody it does not know', says('find', (json, { of }, service) => ({ entries: of.owner && json.entries.length === 0 ? service.within(of.area).slice(0, 3) : json.entries })), { owners: '"find" shows entries of others for an owner of whom nothing is there' }],
    ['does not say that there are more pages', says('list', (json) => ({ ...json, next: null })), { pages: '20 of 120 entries of one owner are not in the list, on none of its pages' }],
    ['gives the last entry of a page on the next one once more', only('list', ({ of }, _, service) => service.page(service.within(of.area, of.owner).flatMap((one, at) => (at === 100 ? [service.within(of.area, of.owner)[99]!, one] : [one])), of.after)), { pages: 'an entry stands on two pages' }],
    ['gives the same page again and again', says('list', (json, { of }, service) => (isMany(service, { of } as MemoryRequest) ? { ...service.page(service.within(of.area, of.owner), null).json as object, next: 100 } : json)), { pages: 'the list has no end: "next" names a page that was there before' }],
    ['says that it has deleted, and keeps it', only('delete', (request, _, service) => ({ status: service.one(request) ? 204 : 404 })), { delete: 'still shows an entry 10 seconds after it was deleted' }],
    ['keeps an entry in its list that was deleted', (() => {
      let deleted: Kept[] = []
      return (request, usual, service, key) => {
        if (request.call === 'delete' && key === 'right') deleted = [service.one(request)!, ...deleted].filter(Boolean)
        if (request.call !== 'list' || key !== 'right' || request.of.after) return usual()
        return service.page([...deleted.filter(({ owner }) => owner === request.of.owner), ...service.within(request.of.area, request.of.owner)], null)
      }
    })(), { delete: 'still has an entry in its list that was deleted' }],
    ['answers 500 to whoever deletes something twice', only('delete', (request, usual, service) => (service.one(request) ? usual() : { status: 500 })), { delete: 'answers 500 for an entry that is not there any more, must be 404 or 204' }],
    ['does not answer whoever deletes something twice', (request, usual, service, key) => (request.call === 'delete' && key === 'right' && !service.one(request) ? null : usual()), { delete: 'answers nothing for an entry that is not there any more, must be 404 or 204' }],
    ['answers 204 to a change of what is not there', only('change', (_, usual) => ({ ...usual(), status: 204 })), { change: 'answers 204 for an entry that is not there, must be 404' }],
    ['answers 500 for what is not there', only('read', (_, usual) => (usual().status === 404 ? { status: 500 } : usual())), { read: 'answers 500 for an entry that is not there, must be 404' }],
    ['takes any key for the list', (request, usual, service, key) => (request.call === 'list' && key === 'wrong' ? service.page([], null) : usual()), { wrong_key: 'answers 200 to "list", must be 401' }],
    ['needs no key for the list', (request, usual, service, key) => (request.call === 'list' && key === 'none' ? service.page([], null) : usual()), { no_key: 'answers 200 to "list" without a key, must be 401' }],
    ['deletes before it says that the key is wrong', (request, usual, service, key) => {
      if (request.call === 'delete' && key === 'wrong') service.remove(({ id }) => id === request.of.id)
      return usual()
    }, { wrong_key: 'does the work all the same: somebody with another key has changed or deleted an entry' }],
    ['changes before it says that the key is missing', (request, usual, service, key) => {
      const one = service.one(request)
      if (request.call === 'change' && key === 'none' && one) one.text = request.body!.text as string
      return usual()
    }, { no_key: 'does the work all the same: somebody without a key has changed or deleted an entry' }],
    ['does everything before it says that the key is missing or wrong', (request, _, service, key) => {
      const reply = service.usual(request, 'right')
      return key === 'right' ? reply : { status: 401 }
    }, { wrong_key: 'does the work all the same: somebody with another key has changed or deleted an entry', no_key: 'does the work all the same: somebody without a key has changed or deleted an entry' }],
    ['forgets only one entry of an owner', only('forget', ({ of }, _, service) => {
      const [first] = service.within(of.area, of.owner)
      service.remove((one) => one === first)
      return { status: 204 }
    }), { forget: 'still shows an entry of an owner who was forgotten' }],
    ['forgets every owner with the one', only('forget', ({ of }, _, service) => {
      service.remove(({ area }) => area === of.area)
      return { status: 204 }
    }), { forget: 'has deleted entries of another owner, too' }],
    ['forgets somebody in every area', only('forget', ({ of }, _, service) => {
      service.remove(({ owner }) => owner === of.owner)
      return { status: 204 }
    }), { areas: '"forget" has deleted entries of another area, too' }],
    ['answers 500 to whoever forgets somebody twice', only('forget', (request, usual, service) => (service.within(request.of.area, request.of.owner).length === 0 ? { status: 500 } : usual())), { forget: 'answers 500 for an owner of whom nothing is there, must be 204' }],
    ['needs 3 seconds for each answer', (_, usual) => ({ ...usual(), ms: 3_000 }), { time: 'an answer takes 3.0 s, and a step of an agent waits 2.0 s' }],
    ['is slow only when it finds', only('find', (_, usual) => ({ ...usual(), ms: 1_900 })), {}],
    ['is slow in one of five answers', (() => {
      let count = 0
      return (_, usual) => ({ ...usual(), ms: ++count % 5 === 0 ? 4_000 : 5 })
    })(), { time: 'one of ten answers takes more than 4.0 s, and a step of an agent waits 2.0 s' }],
    ['is slow in one of twenty answers', (() => {
      let count = 0
      return (_, usual) => ({ ...usual(), ms: ++count % 20 === 0 ? 4_000 : 5 })
    })(), {}],
  ]
  test.each(MISTAKES)('%s', async (_, flaw, not) => {
    expect((await checked(flaw)).not).toEqual(not)
  })
})

describe('what is not a mistake of the service, or not one of this line', () => {
  test('a call that the Runtime can do without is missing, and everything else is looked at', async () => {
    const missing = async (flaw: Flaw) => (await checked(flaw)).lines.filter(({ is }) => is !== 'ok')
    for (const call of ['find', 'forget'] as const) for (const status of [404, 405, 501]) expect(await missing((request, usual) => (request.call === call ? { status } : usual()))).toEqual([{ id: call, is: 'missing', problem: INSTEAD_OF_CALL[call] }])
    expect(await missing((request, usual) => (request.call === 'list' ? { status: 501 } : usual()))).toEqual([{ id: 'list', is: 'missing', problem: INSTEAD_OF_CALL.list }, { id: 'pages', is: 'missing', problem: 'There is no list.' }])
  })
  test('the first thing that is wrong stays, and what could not be looked at says so', async () => {
    // it shows neither the right id nor, later, the right text
    const { lines, service } = await checked(says('read', (json, _, { asked }) => ({ ...json, ...(asked.length < 5 ? { id: 'other' } : { text: 'x' }) })))
    expect(lines.filter(({ is }) => is !== 'not_looked')).toEqual([{ id: 'read', is: 'wrong', problem: 'shows the entry with another id' }])
    expect(service.entries).toEqual([])
    // each call has its line, also when the second mistake in it comes later
    const both = await checked((request, usual, service, key) => (key === 'right' ? usual() : { status: request.call === 'read' ? 200 : 500 }))
    expect(both.not).toEqual({ wrong_key: 'answers 200 to "read", must be 401', no_key: 'answers 200 to "read" without a key, must be 401' })
  })
  test('nobody without the right key is blamed for what the service loses by itself', async () => {
    let isLost = false
    const { not } = await checked((request, usual, service, key) => {
      if (request.call === 'delete' && key === 'right' && service.within(request.of.area).length > 100) isLost = true
      return isLost && request.call === 'read' && service.within(request.of.area).length > 5 && key === 'right' ? { status: 404 } : usual()
    })
    expect(not).toEqual({ forget: 'has deleted entries of another owner, too' })
  })
  test('whatever is so slow that agents never wait for it is not asked a hundred times', async () => {
    const { service, lines } = await checked((_, usual) => ({ ...usual(), ms: 30_000 }))
    expect(service.asked.length).toBeLessThan(10)
    expect([lines.find(({ id }) => id === 'pages')!.is, service.entries]).toEqual(['not_looked', []])
  })
  test('nobody there, and a key that it does not take, end the check with a sentence, and with nothing left there', async () => {
    expect((await checked(() => null)).stopped).toEqual({ because: 'away', problem: 'does not answer' })
    for (const status of [401, 403]) expect((await checked(() => ({ status }))).stopped).toEqual({ because: 'key', problem: `It does not take the key (${status}).` })
    const redirect = await checked(() => ({ status: 302 }))
    expect([redirect.stopped, redirect.not]).toEqual([null, { write: 'answers with a redirect (302). Give the address where the service itself is' }])
  })
})

describe('what it has written is taken away', () => {
  test('from a service that cannot forget somebody, in both areas', async () => {
    const { service } = await checked((request, usual) => (request.call === 'forget' ? { status: 501 } : usual()))
    expect(service.entries).toEqual([])
  })
  test('also what a service without a list takes only at the second request', async () => {
    const tried = new Set<string>()
    const { service } = await checked((request, usual, service, key) => {
      if (request.call === 'forget' || request.call === 'list') return { status: 501 }
      if (request.call !== 'delete' || key !== 'right' || !service.one(request) || tried.has(request.of.id!)) return usual()
      tried.add(request.of.id!)
      return { status: 500 }
    })
    expect(service.entries).toEqual([])
  })
  test('also what it was never told the id of, on every page of the list', async () => {
    let written = 0
    const { service, not } = await checked((request, usual, service, key) => {
      const { asked } = service
      if (request.call === 'forget') return { status: 501 }
      if (request.call === 'list' && key === 'right') return service.page(service.within(request.of.area, request.of.owner), request.of.after, 2)
      const reply = usual()
      // the long list: everything is kept, and the answers are lost
      return request.call === 'write' && reply.status === 201 && ++written > 5 && asked.length > 20 ? { status: 502 } : reply
    })
    expect([not, service.entries]).toEqual([{ write: 'answers 502' }, []])
  })
  test('also when somebody ends it in the middle', async () => {
    const ending = new AbortController()
    const signalNow = untilTidy(ending.signal)
    const service = new Service((_, usual) => usual())
    const ended = checkMemory(async (request, key) => {
      if (service.asked.length === 40) ending.abort(new Error('ended'))
      signalNow().throwIfAborted()
      const { status, json } = service.answer(request, key)
      return { status, json, ms: 5 }
    }, { waitMs: 2_000, now: () => 0, pause: async () => {}, signal: ending.signal })
    await expect(ended).rejects.toThrow('ended')
    await ended.catch(() => {})
    expect([service.asked.some(({ call }) => call === 'delete'), service.entries]).toEqual([true, []])
  })
})
