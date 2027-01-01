/** What an entry of the memory is and how much it weighs, through HTTP (REM-3, #2167): the numbers by kind, what a person says, and who sees which kind. The rules themselves: packages/agent-runtime/src/agent-memory/__tests__/kinds.integration.ts. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { StoredAgentMemory } from '@nexgile/agent-runtime/agent-memory'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import { addTestRun } from '@nexgile/agent-runtime/store/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const AREA = '/api/v1/areas/finance'
const SETTINGS = 'memory: { kinds: { warranty: { words: [warranty], importance: high, fades: year, roles: [operator] }, date: { fades: month } }, weight: { importance: usual, readingKeeps: true } }'
let t: TestInstallation
let program: Program
let ann: TestCaller
let eve: TestCaller
let grace: TestCaller
let count = 0
beforeAll(async () => {
  const withMemory = withFeatures('memory')
  t = await createInstallation((text) => withMemory(text).replace(/^( {4})timeZone: /m, `$1${SETTINGS}\n$1timeZone: `))
  program = await t.start({ parts: () => [] })
  ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  eve = await addPerson(program, 'Eve', { finance: ['auditor'] })
  grace = await addPerson(program, 'Grace', { sales: ['operator'] })
}, 30_000)
afterAll(() => t?.drop())

/** What an agent keeps in a run of its own. */
async function remember(value: string, text: string, kind: string | null = null, agent = 'helper') {
  const { store, clock, content, settings } = program.runtime
  const runId = await addTestRun(store, 'finance')
  const [run] = await t.owner`select r.case_id as "caseId", l.digest from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id where r.id = ${runId}`
  const agents = new StoredAgentMemory({ store, clock, content, keys: settings.encryptionKeys, rulesOf: () => settings.areas.find(({ id }) => id === 'finance')!.memory })
  const done = await agents.remember(
    { scope: { areaId: 'finance', runId, caseId: run.caseId, releaseDigest: run.digest }, package: 'refund', agent, about: { field: 'customer_id', value } },
    { text, kind, replaces: null, keepMs: 86_400_000, requestKey: `call-${++count}`, observationIds: [], personalReads: [] },
  )
  if (done.kind !== 'kept') throw new Error(JSON.stringify(done))
  return { path: `${AREA}/memory/${done.memory}`, number: done.number }
}
const get = async (path: string, caller = ann) => (await call(program, caller, 'GET', path)).body
const NOTHING = { kind: null, importance: null, fades: null }

test('a person sees the numbers by kind and the entries of one, each with its weight and the reason for it', async () => {
  await remember('K-1', 'Wants letters.', 'preference')
  await remember('K-1', 'Has 2 years of warranty.')
  const { path } = await remember('K-1', 'Is away until May.', 'date')
  await remember('K-1', 'Has a cat.')
  const usual = ['person', 'preference', 'decision', 'date', 'product', 'process', 'agreement', 'contact', 'problem']
  expect(await get(`${AREA}/memory-kinds`)).toEqual({
    all: 4, none: 1, kinds: [...usual, 'warranty'].map((kind) => ({ kind, entries: ['preference', 'date', 'warranty'].includes(kind) ? 1 : 0, isOwn: kind === 'warranty', isGone: false })),
  })
  expect((await get(`${AREA}/memory-kinds?from=programs`)).all).toBe(0)
  const found = await get(`${AREA}/memory-list?kind=warranty`)
  expect(found.entries).toMatchObject([{ text: 'Has 2 years of warranty.', kind: 'warranty', kindBy: 'rule', weight: { importance: 'high', fades: 'year', by: 'kind', today: expect.closeTo(1, 3) } }])
  expect((await get(`${AREA}/memory-list?kind=-`)).entries.map(({ text }: { text: string }) => text)).toEqual(['Has a cat.'])
  const shown = await get(path)
  expect(shown.entries.map((one: { kindBy: string | null; versions: Array<{ kind: string | null }>; weight: { today: number } }) => [one.versions[0]!.kind, one.kindBy, Math.round(one.weight.today * 100) / 100])).toEqual([[null, null, 0.8], ['date', 'writer', 0.8], ['warranty', 'rule', 1], ['preference', 'writer', 0.8]])
})

test('somebody without the role sees neither the entries of a kind, nor their number, nor the kind itself', async () => {
  const kinds = await get(`${AREA}/memory-kinds`, eve)
  expect([kinds.all, kinds.kinds.some(({ kind }: { kind: string }) => kind === 'warranty')]).toEqual([3, false])
  expect((await get(`${AREA}/memory-list?kind=warranty`, eve)).entries).toEqual([])
  expect((await get(`${AREA}/memory-found?search=warranty`, eve)).entries.map(({ text }: { text: string }) => text)).not.toContain('Has 2 years of warranty.')
  const { memories: [{ id }] } = await get(`${AREA}/memory?search=K-1`, eve)
  const shown = await get(`${AREA}/memory/${id}`, eve)
  expect([shown.entries.length, shown.without]).toEqual([3, 1])
  // the numbers of how it grows, and those of another agent that remembers the same one, are without it too
  const grown = async (who = ann) => (await get(`${AREA}/memory-growth`, who)).counts.reduce((sum: number, { entries }: { entries: number }) => sum + entries, 0)
  expect([await grown(), await grown(eve)]).toEqual([4, 3])
  await remember('K-1', 'Has 3 years of warranty.', null, 'writer')
  const others = async (who = ann) => (await get(`${AREA}/memory/${id}`, who)).others.map(({ agent, entries }: { agent: string; entries: number }) => [agent, entries])
  expect([await others(), await others(eve)]).toEqual([[['writer', 1]], []])
  // another area has none of it
  expect((await call(program, grace, 'GET', `${AREA}/memory-kinds`)).status).toBe(404)
  expect(await get('/api/v1/areas/sales/memory-kinds', grace)).toMatchObject({ all: 0, none: 0 })
})

test('an operator says what an entry is and how much it weighs, and what is wrong is named', async () => {
  const { path, number } = await remember('K-2', 'Wants mails.', 'preference')
  const at = `${path}/entries/${number}/kind`
  const seen = { ...NOTHING, kind: 'preference' }
  const put = async (body: object, caller = ann) => {
    const { status, body: said } = await call(program, caller, 'PUT', at, body)
    return status === 204 ? 204 : [status, said.error.reason ?? said.error.fields?.map(({ field, message }: { field: string; message: string }) => `${field} ${message}`) ?? null]
  }
  expect((await call(program, eve, 'PUT', at, { version: 1, seen, kind: 'date' })).status).toBe(403)
  expect(await put({ version: 1, seen })).toEqual([400, [' says nothing: name the kind, how important it is, or how fast it fades']])
  expect(await put({ version: 1, seen, kind: 'animal' })).toEqual([400, ['kind is not one of the kinds of this area']])
  for (const body of [{ version: 1, seen, importance: 'huge' }, { version: 1, seen, fades: 'week' }, { version: 1, kind: 'date' }, { version: 1, seen, kind: 'date', text: 'x' }]) expect((await call(program, ann, 'PUT', at, body)).status).toBe(400)
  expect(await put({ version: 1, seen, kind: 'warranty', importance: 'low' })).toBe(204)
  expect(await put({ version: 1, seen, kind: 'warranty', importance: 'low' })).toBe(204)
  expect(await put({ version: 1, seen, kind: 'date' })).toEqual([409, 'changed'])
  expect(await put({ version: 2, seen: { ...NOTHING, kind: 'warranty', importance: 'low' }, kind: 'date' })).toEqual([409, 'changed'])
  expect((await get(path)).entries[0]).toMatchObject({ weight: { importance: 'low', fades: 'year', by: 'person' }, kindBy: 'person', versions: [{ kind: 'warranty' }] })
  expect((await call(program, ann, 'PUT', `${path}/entries/99/kind`, { version: 1, seen, kind: 'date' })).status).toBe(404)
  const events = (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx))).filter(({ type }) => type === 'memory.entry_set')
  expect(events.map(({ actor, details }) => ({ by: actor.kind === 'person' && actor.id, details }))).toEqual([{ by: ann.id, details: { memory: path.split('/').at(-1)!, package: 'refund', agent: 'helper', entry: `${number}.1`, kind: 'warranty', importance: 'low' } }])
  expect(JSON.stringify([events, t.lines])).not.toContain('Wants mails')
})
