/** What the page "Take in a service" keeps and sends (CNX-12): what was typed later wins, and nothing goes out twice. */
import { describe, expect, test } from 'bun:test'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { StudioMapCompared, StudioMapDrafted } from '@nexgile/platform-client'
import { errorAnswer, fakeFetch, IDS, type Answer, type RecordedRequest } from '../../../../shell/__tests__/fake-fetch'
import { codeOf } from '../../../../shell/errors'
import { createWebPlatformClient } from '../../../../shell/platform'
import { answer, type ServiceAnswer, type ServiceQuestion, type ServiceRead } from '../answers'
import { accessFor, connectionProblem, ConnectionNotAdded, goneFrom, isFrom, MOST_BYTES, refProblem, ServiceStore, type Known } from '../service-store'
import { YARDLY_SERVICES, yardlyWsdl } from '../../../../../../../infra/dev/fake-business/yardly.ts'
import { asFile, COMMAND, filesOf, SHOP, shop } from './made-up'

const BASE = `/api/v1/orgs/${IDS.acme}/studio/projects/${IDS.created}`
const ok = (body: unknown): Answer => ({ status: 200, body })
const known = (id: string, over: Partial<Known> = {}): Known => ({ kind: 'read', id, title: id, state: 'draft', place: null, connection: null, ...over })
const DRAFTED: StudioMapDrafted = { added: 1, updated: 0, proposed: 0, unchanged: 0, stayRemoved: 0, withoutSource: 0, notReadable: 0, sameNames: [] }
const COMPARED: StudioMapCompared = { entries: [] }

/** A gate for what has to wait until the test says so. */
function gate() {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { promise, open: resolve }
}

interface SetUp {
  api?(request: RecordedRequest, index: number): Answer | Promise<Answer>
  ask?(files: PackageFiles, question: ServiceQuestion): Promise<ServiceAnswer | null>
}
function setUp({ api, ask = answer }: SetUp = {}) {
  const { fetch, requests } = fakeFetch((request, index) => api?.(request, index) ?? ok({ entries: [] }))
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
  const questions: ServiceQuestion[] = []
  const store = new ServiceStore({
    client, params: { orgId: IDS.acme, projectId: IDS.created }, now: () => '2026-12-28T10:00:00.000Z', wait: async () => {},
    ask: (files, question) => { questions.push(question); return ask(files, question) },
  })
  return { store, requests, questions, asked: (end: string) => requests.filter(({ path }) => path.split('?')[0] === `${BASE}/${end}`), now: () => store.getSnapshot() }
}
/** Until everything that was begun is there. */
const settled = async () => { for (let turn = 0; turn < 30; turn++) await new Promise((resolve) => { setTimeout(resolve, 0) }) }
const ready = async (over: SetUp = {}, places = ['GET /orders']) => {
  const made = setUp(over)
  await made.store.readFile(asFile('shop.json', SHOP))
  made.store.choose(places, true)
  await settled()
  return made
}

describe('calls with files', () => {
  test('are asked for in the list and in its drafts, and a switch that is turned meanwhile holds from the next file on', async () => {
    const { store, questions } = setUp()
    const asked = () => questions.splice(0).map((one) => (one.do === 'address' ? one.do : [one.do, one.files]))
    store.setTakesFiles(true)
    await store.readFile(asFile('shop.json', SHOP))
    store.setTakesFiles(false)
    store.choose(['GET /orders'], true)
    await settled()
    expect(asked()).toEqual([['read', true], ['draft', true]])
    await store.readFile(asFile('shop.json', SHOP))
    store.choose(['GET /orders'], true)
    await settled()
    expect(asked()).toEqual([['read', false], ['draft', false]])
  })
})

describe('names', () => {
  test.each([['', 'missing'], ['  ', 'missing'], ['shop', null], ['Größe 🙂 <b>', null], ['a\nb', 'wrong'], ['a\u202Eb', 'wrong'], ['x'.repeat(201), 'wrong']] as const)('of a service: %j is %s', (name, problem) => { expect(refProblem(name)).toBe(problem) })
  test.each([['', 'missing'], ['shop', null], ['my-shop-2', null], ['My shop', 'wrong'], ['-', 'wrong'], ['x'.repeat(300), 'wrong']] as const)('of a connection: %j is %s', (name, problem) => { expect(connectionProblem(name)).toBe(problem) })

  test('the connection follows the name of the service until somebody names it', async () => {
    const { store, now } = await ready()
    expect([now().ref, now().connection]).toEqual(['shop', 'shop'])
    store.setRef('Our big shop')
    expect(now().connection).toBe('our-big-shop')
    store.setConnection('mine')
    store.setRef('Another shop')
    await settled()
    expect(now().connection).toBe('mine')
    expect(now().drafts?.finds.length).toBeGreaterThan(0)
  })

  test('the entries of the service say which connection they have, the most frequent one first', async () => {
    const { now } = await ready({ api: () => ok({ entries: [known('a', { connection: 'old' }), known('b', { connection: 'till' }), known('c', { connection: 'till' }), known('d')] }) })
    expect(now().connection).toBe('till')
    expect(now().drafts?.finds.length).toBeGreaterThan(0)
  })
})

describe('reading', () => {
  test('a single operation is chosen at once; of several, none', async () => {
    const { store, now } = setUp()
    await store.readText(COMMAND)
    await settled()
    expect([...now().chosen]).toEqual(['GET /orders/{orderId}'])
    expect(now().drafts?.finds.length).toBeGreaterThan(0)
    await store.readFile(asFile('shop.json', SHOP))
    await settled()
    expect([now().chosen.size, now().drafts]).toEqual([0, null])
  })

  test('the WSDL file of a SOAP service: its name, what each operation becomes, and its drafts', async () => {
    const { store, now } = setUp()
    await store.readFile(asFile('Planning.wsdl', yardlyWsdl(YARDLY_SERVICES[1]!, 'https://api.yardly.test')))
    expect(now()).toMatchObject({ ref: 'Planning', connection: 'planning', taken: { read: { service: { form: 'wsdl', addresses: ['https://api.yardly.test'] } } } })
    store.choose(['POST /services/planning#MoveDelivery'], true)
    await settled()
    expect(now().drafts?.finds).toMatchObject([{ kind: 'action', content: { id: 'move-delivery', call: { method: 'POST', path: '/services/planning', soap: { version: '1.2' } } } }])
    await store.readText('<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"/>')
    expect(now().notRead).toMatchObject({ by: 'text', code: 'only_types' })
  })

  test('the file that was given last wins, also when the first one is read later', async () => {
    const first = gate()
    let reads = 0
    const { store, now } = setUp({ ask: async (files, question) => {
      const said = await answer(files, question)
      if (question.do === 'read' && reads++ === 0) await first.promise
      return said
    } })
    const slow = store.readFile(asFile('first.json', SHOP))
    await settled()
    await store.readFile(asFile('second.json', SHOP))
    first.open()
    await slow
    await settled()
    expect([now().taken?.name, now().ref, now().reading]).toEqual(['second.json', 'second', null])
  })

  test('the answer of an address does not replace a file that was given meanwhile', async () => {
    const arrives = gate()
    const { store, now } = setUp({ api: async ({ path }) => {
      if (!path.endsWith('/service-file')) return ok({ entries: [] })
      await arrives.promise
      return ok({ name: 'late.json', text: SHOP.replaceAll('/orders', '/late') })
    } })
    const late = store.readAddress('https://shop.acme.test/openapi.json')
    await settled()
    expect(now().reading).toBe('address')
    await store.readFile(asFile('mine.json', SHOP))
    arrives.open()
    await late
    await settled()
    expect(now().taken?.name).toBe('mine.json')
    // and the drafts come from it too
    store.choose(['GET /orders'], true)
    await settled()
    expect(now().drafts?.counts.reads).toBe(1)
  })

  test('an address with a key never leaves the page, also when nobody could look at it', async () => {
    const { store, now, requests } = setUp()
    await store.readAddress('https://shop.acme.test/openapi.json?api_key=abcdefghijklmnop')
    expect(now()).toMatchObject({ reading: null, notRead: { by: 'address', reason: 'key_in_address' } })
    const closed = setUp({ ask: async () => null })
    await closed.store.readAddress('https://shop.acme.test/openapi.json?api_key=abcdefghijklmnop')
    const broken = setUp({ ask: () => Promise.reject(new Error('stopped')) })
    await broken.store.readAddress('https://shop.acme.test/openapi.json?api_key=abcdefghijklmnop')
    expect(broken.now().notRead).toEqual({ by: 'worker' })
    expect([...requests, ...closed.requests, ...broken.requests]).toEqual([])
  })

  test('why an address was refused, and what else can go wrong', async () => {
    const refused = setUp({ api: () => errorAnswer(409, 'conflict', { reason: 'not_there', status: 404 }) })
    await refused.store.readAddress('https://shop.acme.test/openapi.json')
    expect(refused.now().notRead).toEqual({ by: 'address', reason: 'not_there', status: 404 })
    const other = setUp({ api: () => errorAnswer(403, 'forbidden') })
    await other.store.readAddress('https://shop.acme.test/openapi.json')
    expect(other.now().notRead).toMatchObject({ by: 'call' })
  })

  test('too large, moved, or too much for the worker: said, and the next file is read', async () => {
    let isBroken = false
    const { store, now } = setUp({ ask: (files, question) => (isBroken ? Promise.reject(new Error('stopped')) : answer(files, question)) })
    await store.readFile({ name: 'a.json', size: MOST_BYTES + 1, arrayBuffer: () => { throw new Error('is not read') } })
    expect(now().notRead).toMatchObject({ by: 'text', code: 'too_large' })
    await store.readFile({ name: 'a.json', size: 1, arrayBuffer: () => Promise.reject(new Error('moved')) })
    expect(now().notRead).toMatchObject({ by: 'text', code: 'no_text' })
    isBroken = true
    await store.readFile(asFile('shop.json', SHOP))
    expect([now().notRead, now().reading]).toEqual([{ by: 'worker' }, null])
    isBroken = false
    await store.readFile(asFile('shop.json', SHOP))
    expect([now().notRead, now().taken?.name]).toEqual([null, 'shop.json'])
  })

  test('starting again keeps nothing, and drops what is still on its way', async () => {
    const { store, now } = await ready()
    store.choose(['POST /orders'], true)
    store.startAgain()
    await settled()
    expect(now()).toMatchObject({ taken: null, drafts: null, ref: '', connection: '', error: null, report: null })
    expect([now().chosen.size, store.body()]).toEqual([0, null])
  })
})

describe('the choice', () => {
  test('the drafts are those of the newest choice, however late an older one is made', async () => {
    const first = gate()
    let drafts = 0
    const { store, now } = setUp({ ask: async (files, question) => {
      const said = await answer(files, question)
      if (question.do === 'draft' && drafts++ === 0) await first.promise
      return said
    } })
    await store.readFile(asFile('shop.json', SHOP))
    store.choose(['GET /orders', 'POST /orders', 'GET /orders/{orderId}'], true)
    await settled()
    store.choose(['POST /orders', 'GET /orders/{orderId}'], false)
    await settled()
    const newest = now().drafts
    first.open()
    await settled()
    expect(now().drafts).toBe(newest)
    expect(newest?.counts).toMatchObject({ chosen: 1, actions: 0, reads: 1 })
  })

  test('nothing is made without a choice or with a name that is not right', async () => {
    const { store, now, questions } = await ready()
    questions.length = 0
    store.setConnection('Not right')
    await settled()
    store.setRef('')
    await settled()
    store.choose(['GET /orders'], false)
    await settled()
    expect([now().drafts, now().notDrafted, questions.filter(({ do: what }) => what === 'draft')]).toEqual([null, null, []])
  })

  test('of a newer file, what was drafted before is chosen again, but not what somebody took out', async () => {
    const { now } = await ready({ api: () => ok({ entries: [known('order', { kind: 'object', place: 'GET /orders' }), known('get-order', { place: 'GET /orders/{orderId}' }), known('add', { kind: 'action', place: 'POST /orders', state: 'removed' }), known('old', { place: 'GET /gone' })] }) }, [])
    expect([...now().chosen]).toEqual(['GET /orders/{orderId}'])
  })
})

describe('what a newer file does not have any more', () => {
  const read = async (text: string) => await answer(filesOf('a.json', text), { do: 'read' }) as ServiceRead
  test('an entry belongs to an operation, also when it comes from one of its fields', () => {
    const operations = new Set(['GET /orders/{orderId}'])
    expect(['GET /orders/{orderId}', 'GET /orders/{orderId} note', 'GET /orders', 'POST /orders/{orderId}'].map((place) => isFrom(place, operations))).toEqual([true, true, false, false])
  })
  test('only a description can say that something is gone', async () => {
    const newer = shop()
    delete newer.paths['/orders']!.post
    const entries = [known('add', { kind: 'action', place: 'POST /orders' }), known('list', { place: 'GET /orders' }), known('out', { place: 'DELETE /orders', state: 'removed' }), known('by-hand')]
    expect(goneFrom(await read(JSON.stringify(newer)), entries).map(({ id }) => id)).toEqual(['add'])
    expect(goneFrom(await read(COMMAND), entries)).toEqual([])
    // so can the WSDL file of a SOAP service
    const planning = YARDLY_SERVICES[1]!
    const less = yardlyWsdl({ ...planning, operations: planning.operations.slice(0, 1) }, 'https://api.yardly.test')
    expect(goneFrom(await read(less), ['MoveDelivery', 'CancelMove'].map((name) => known(name, { place: `POST /services/planning#${name}` }))).map(({ id }) => id)).toEqual(['CancelMove'])
  })
})

describe('into the map', () => {
  test('an answer that got lost: the next press sends the same with the same key, and two presses are one request', async () => {
    let sends = 0
    const { store, now, asked } = await ready({ api: ({ path }) => (path.endsWith('/map/drafts') ? (sends++ === 0 ? errorAnswer(500, 'internal') : ok(DRAFTED)) : ok({ entries: [] })) })
    await expect(store.take({})).rejects.toThrow()
    expect([codeOf(now().error), now().sending, now().chosen.size]).toEqual(['internal', null, 1])
    const [said, second] = await Promise.all([store.take({}), store.take({})])
    expect([said !== null, second, now().error]).toEqual([true, null, null])
    const [first, again, ...others] = asked('map/drafts')
    expect(others).toEqual([])
    expect(again?.headers['idempotency-key']).toBe(first!.headers['idempotency-key']!)
    expect(again?.body).toEqual(first?.body)
    expect(first?.body).toMatchObject({ from: 'draft-map' })
  })

  test('one entry is taken over by its place, with who is responsible', async () => {
    const { store, asked } = await ready({ api: ({ path }) => (path.endsWith('/compare') ? ok(COMPARED) : path.endsWith('/map/drafts') ? ok(DRAFTED) : ok({ entries: [known('list', { place: 'GET /orders' })] })) })
    await store.compare()
    expect(store.getSnapshot().compared).toEqual(COMPARED)
    await store.take({ owner: 'role:shop-lead' }, [0])
    expect(asked('map/drafts')[0]?.body).toMatchObject({ owner: 'role:shop-lead', only: [0] })
    // what the map said stays beside the comparison that follows
    await store.compare(true)
    expect(store.getSnapshot()).toMatchObject({ compared: COMPARED, report: DRAFTED, sending: null })
  })

  test('a comparison that comes after another choice is dropped', async () => {
    const arrives = gate()
    const { store, now } = await ready({ api: async ({ path }) => {
      if (path.endsWith('/compare')) await arrives.promise
      return path.endsWith('/compare') ? ok(COMPARED) : ok({ entries: [] })
    } })
    const late = store.compare()
    await settled()
    store.choose(['POST /orders'], true)
    arrives.open()
    await late
    await settled()
    expect([now().compared, now().sending]).toEqual([null, null])
  })
})

describe('the new connection', () => {
  const saved = { api: ({ path }: RecordedRequest) => (path.endsWith('/versions') ? { status: 201, body: { version: { version: 2 } } } : ok({ entries: [] })) }

  test('is complete, and stands beside those that are there', async () => {
    const { store, requests } = await ready(saved)
    await store.addConnection(filesOf('connections.yaml', 'connections:\n  # ours\n  till: { kind: http, title: Till, access: itself }\n'), 1, 'person', 'Added the connection shop').catch(() => {})
    const sent = requests.find(({ method, path }) => method === 'POST' && path.startsWith(`${BASE}/versions`))?.body as { base: number; message: string; files: { path: string; content: string }[] }
    expect(sent).toMatchObject({ base: 1, message: 'Added the connection shop', files: [{ path: 'connections.yaml' }] })
    expect(sent.files[0]?.content).toBe('connections:\n  # ours\n  till: { kind: http, title: Till, access: itself }\n  shop: { kind: http, title: Shop, access: person }\n')
  })

  test('is not written when it is there, and a broken file is said', async () => {
    const { store, requests } = await ready(saved)
    expect(await store.addConnection(filesOf('connections.yaml', 'connections:\n  shop: { kind: http, title: Shop, access: itself }\n'), 1, 'itself', 'x')).toBeNull()
    await expect(store.addConnection(filesOf('connections.yaml', 'connections: [a\n'), 1, 'itself', 'x')).rejects.toBeInstanceOf(ConnectionNotAdded)
    expect(requests.some(({ path }) => path.startsWith(`${BASE}/versions`))).toBe(false)
  })

  test('whose rights it has follows from how the service asks who calls', () => {
    const of = (...signIn: { in: string; name: string }[]) => accessFor({ title: null, form: 'openapi', version: null, addresses: [], signIn, taken: [] })
    expect([of(), of({ in: 'header', name: 'X-Api-Key' }), of({ in: 'oauth2', name: 'oauth2' }), of({ in: 'oauth2', name: 'clientCredentials' }), of({ in: 'oauth2', name: 'oauth2' }, { in: 'http', name: 'basic' })]).toEqual(['itself', 'itself', 'person', 'itself', 'itself'])
  })
})
