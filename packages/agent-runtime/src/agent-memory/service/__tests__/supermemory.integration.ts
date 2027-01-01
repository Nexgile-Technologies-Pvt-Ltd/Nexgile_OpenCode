/** What Supermemory does otherwise than the other services (REM-2), and what must not come of it. `clouds.integration.ts` holds what is the same everywhere. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type RecordWorld, recordWorld } from '../../../record/__tests__/db.ts'
import { countMemoryOutside, getMemoryService } from '../../../store/index.ts'
import type { madeUpSupermemory } from '../../../testing/index.ts'
import { deleteOnward, fillMemory, MEMORY_SERVICES, type MemoryPlace, memoryServiceSchema, ServiceIdentities } from '../../index.ts'
import { type ServiceWorld, serviceWorld, type ServiceWorldOptions } from './world.ts'

const MINUTE = 60_000
const DAY_MS = 86_400_000
const OLGA = { kind: 'person', id: 'olga' } as const
let w: RecordWorld
let one: ServiceWorld
let count = 0
beforeAll(async () => void (w = await recordWorld({ connections: 20 })))
afterAll(async () => {
  await one?.close()
  await w?.drop()
})
const world = async (options: ServiceWorldOptions = {}): Promise<void> => {
  await one?.close()
  one = await serviceWorld(w, { kind: 'supermemory', ...options })
}
beforeEach(async () => {
  w.clock.at += DAY_MS
  for (const table of ['agent_memories', 'memory_outside', 'memory_services', 'troubles']) await w.sql`delete from ${w.sql(table)}`
  await world()
})

const there = () => one.cloud as ReturnType<typeof madeUpSupermemory>
const counts = () => w.t.store.inArea('finance', async (tx) => Object.fromEntries(Object.entries(await countMemoryOutside(tx, (await getMemoryService(tx))!.id)).filter(([, some]) => some > 0)))
const place = async (value: string): Promise<MemoryPlace> => ({ scope: await w.newRun(), package: 'refunds', agent: 'helper', about: { field: 'customer', value } })
const recalled = async (words: string | null = null, value = 'C-1') => (await one.memory.recall(await place(value), words)).entries.map(({ text }) => text)
const fill = (texts: readonly string[], value = 'C-1') => fillMemory(one.options, 'finance', texts.map((text) => ({ package: 'refunds', agent: 'helper', about: { field: 'customer', value }, text, keepMs: 90 * DAY_MS })))
async function remember(text: string, value = 'C-1'): Promise<void> {
  const kept = await one.memory.remember(await place(value), { text, replaces: null, keepMs: 90 * DAY_MS, requestKey: `super-${++count}`, observationIds: [], personalReads: [] })
  if (kept.kind !== 'kept') throw new Error(kept.kind)
}
async function used(texts: readonly string[]): Promise<void> {
  await fill(texts)
  await one.connect()
  await one.round()
  expect([one.errors, (await one.state()).row?.state]).toEqual([[], 'used'])
}
async function rounds(times: number, ms: number): Promise<void> {
  for (let at = 0; at < times; at++) {
    w.clock.at += ms
    await one.round()
  }
}
const forget = async (value = 'C-1'): Promise<void> => {
  const { memories } = await one.desk.list('finance', { text: value, package: null, agent: null, after: null, limit: 10 })
  await one.desk.deleteSubject('finance', memories.find(({ about }) => about?.is === 'plain' && about.value === value)!.id, 'She asked for it.', OLGA)
  await deleteOnward(one.options, 'finance')
}
const asked = (method: string, end: string) => there().service.asked.filter(({ method: how, path }) => how === method && path.split('?')[0]!.endsWith(end))

const HARD = ['https://acme.example/terms', 'https://acme.example is the portal of this customer', 'acme.example/terms', 'www.acme.example', 'invoices', '[text]a mark of ours[/text]', '[text]', 'data:text/plain,hello', '  two blanks before, and a line after\n', 'ftp://files.acme.example/a b']

test('a text that is an address is kept and not fetched, and every other hard one comes back letter by letter', async () => {
  await used(HARD)
  expect(await counts()).toEqual({ there: HARD.length })
  expect((await recalled()).toSorted()).toEqual(HARD.toSorted())
  expect(JSON.stringify([...there().kept.values()])).not.toContain('has fetched')
  // it draws no facts of its own out of any of them
  expect(asked('POST', '/document').map(({ body }) => (JSON.parse(body) as { taskType: string }).taskType)).toEqual(HARD.map(() => 'superrag'))
})

test('an entry whose answer was lost is found again by its name, and its text does not stand there twice', async () => {
  let lose = 0
  await world({ fetch: (async (input: string, init: RequestInit) => {
    const answer = await there().fetch(input, init)
    if (init.method !== 'POST' || !input.endsWith('/document') || lose === 0) return answer
    lose--
    throw new TypeError('The line is broken')
  }) as unknown as typeof fetch })
  await used(['Has a dog.'])
  lose = 1
  await remember('Has a cat.')
  await rounds(4, 3 * MINUTE)
  expect([one.there(), there().kept.size, await counts()]).toEqual([['Has a cat.', 'Has a dog.'], 2, { there: 2 }])
  expect(asked('POST', '/document')).toHaveLength(2)
})

test('what it is still reading it does not delete: it is told again, and only then somebody counts as forgotten', async () => {
  await used(['Has a dog.'])
  w.clock.at += 30 * MINUTE
  one.does.showsLateMs = 20 * MINUTE
  await remember('Has a cat.')
  await one.round()
  expect(await counts()).toEqual({ there: 1, waits: 1 })
  await forget()
  await one.round()
  await deleteOnward(one.options, 'finance')
  // the dog is gone, and the cat is being read
  expect([one.there(), await recalled()]).toEqual([['Has a cat.'], []])
  expect((await counts()).goes).toBeGreaterThan(0)
  await rounds(6, 11 * MINUTE)
  expect([one.there(), await counts()]).toEqual([[], {}])
})

test('a text that must not leave any more goes away there, also when it was still being read', async () => {
  let hides = false
  const places = { places: { to_system: { email: 'hide' } } }
  await world({ policy: () => (hides ? places : {}) })
  await used(['Has a dog.'])
  w.clock.at += 30 * MINUTE
  one.does.showsLateMs = 10 * MINUTE
  await remember('Writes from cat@acme.example.')
  await one.round()
  hides = true
  await rounds(1, MINUTE)
  // it has said that it did not delete it
  expect(await counts()).toMatchObject({ waits: 1 })
  await rounds(6, 5 * MINUTE)
  expect([one.there(), await counts(), (await recalled()).toSorted()]).toEqual([['Has a dog.'], { there: 1, stays: 1 }, ['Has a dog.', 'Writes from cat@acme.example.']])
})

test('a text that it cannot read stays here, and goes away there', async () => {
  await used(['Has a dog.'])
  there().options.fails = true
  await remember('Has a cat.')
  await one.round()
  there().options.fails = false
  expect([one.there(), await counts(), (await recalled()).toSorted()]).toEqual([['Has a dog.'], { there: 1, stays: 1 }, ['Has a cat.', 'Has a dog.']])
})

test('with too many entries for a filter it looks through all of them, and forgets nobody else', async () => {
  await fill(Array.from({ length: 130 }, (_, at) => `Of another one, ${at}.`), 'C-2')
  await used(['Has a dog.', 'Has a cat.'])
  there().options.hasTooMany = true
  // somebody has added something about this person there
  const [mine] = [...there().kept.values()].filter(({ text }) => text === 'Has a dog.')
  there().kept.set('added', { ...mine!, id: 'added', text: 'Has a bird.', metadata: { customId: null, own: { owner: (mine!.metadata.own as { owner: string }).owner } } })
  await forget()
  await rounds(2, 5 * MINUTE)
  expect([there().kept.size, one.there().every((text) => text.startsWith('Of another one')), await counts()]).toEqual([130, true, { there: 130 }])
  expect(asked('POST', '/list/documents').some(({ body }) => !body.includes('"filter"'))).toBe(true)
})

test('the namespace goes with the last entry, and a key that may not take it away leaves an empty one', async () => {
  await used(['Has a dog.'])
  expect(there().namespaces.size).toBe(1)
  await one.leave()
  await one.round()
  expect([(await one.state()).row!.state, there().kept.size, there().namespaces.size]).toEqual(['over', 0, 0])
  await world()
  await w.sql`delete from memory_services`
  there().options.mayNotRetire = true
  await one.connect()
  await one.round()
  await one.leave()
  await one.round()
  expect([(await one.state()).row!.state, there().kept.size, there().namespaces.size]).toEqual(['over', 0, 1])
})

test('a long text that is found in several places is one entry, and the best one comes first', async () => {
  const long = `${'The invoice goes to the office in Hamburg, and a copy of the invoice to the owner. '.repeat(20)}`.trim()
  await used([long, 'Has a dog.', 'Pays the invoice late.'])
  const { space } = (await one.state()).row!
  const kind = MEMORY_SERVICES.supermemory
  const settings = memoryServiceSchema(kind).parse(there().setting())
  const service = kind.open({ settings, key: async () => there().key, fetch: there().fetch, identities: new ServiceIdentities({ fetch: there().fetch, clock: one.clock }) })
  const found = await service.find!({ space }, 'invoice to the office in Hamburg', 5, new AbortController().signal)
  expect(new Set(found.map(({ id }) => id)).size).toBe(found.length)
  expect(there().kept.get(found[0]!.id)!.text).toBe(long)
  expect(found.map(({ likeness }) => likeness)).toEqual(found.map(({ likeness }) => likeness).toSorted((a, b) => b - a))
})

test('a server of the company is asked at its own address, with a path and without a second stroke', async () => {
  const kind = MEMORY_SERVICES.supermemory
  const urls: string[] = []
  const settings = memoryServiceSchema(kind).parse({ address: 'https://memory.acme.example/super/', textsLeaveTheNetwork: true })
  const open = (status: number, headers: Record<string, string> = {}) => kind.open({ settings, key: async () => 'sm_x', fetch: (async (url: string) => (urls.push(url), new Response('{"error":"Wants letters in German."}', { status, headers }))) as unknown as typeof fetch, identities: new ServiceIdentities({ fetch, clock: one.clock }) })
  const never = new AbortController().signal
  const problem = async (status: number, headers?: Record<string, string>) => open(status, headers).read('nexgile-a', 'x', never).then(() => null, (error: { code: string; message: string; waitMs: number | null }) => ({ code: error.code, waitMs: error.waitMs, says: error.message }))
  expect(await problem(401)).toMatchObject({ code: 'key' })
  expect(await problem(402)).toMatchObject({ code: 'busy' })
  expect(await problem(409)).toMatchObject({ code: 'busy' })
  expect(await problem(429, { 'retry-after': '7' })).toMatchObject({ code: 'busy', waitMs: 7_000 })
  expect(await problem(503)).toMatchObject({ code: 'away' })
  // no sentence of the service, because it could hold a text
  for (const status of [400, 401, 402, 409, 429, 500]) expect((await problem(status))!.says).not.toContain('German')
  expect(await open(404).read('nexgile-a', 'x', never)).toBeNull()
  expect(new Set(urls)).toEqual(new Set(['https://memory.acme.example/super/ns/nexgile-a/document/x']))
})
