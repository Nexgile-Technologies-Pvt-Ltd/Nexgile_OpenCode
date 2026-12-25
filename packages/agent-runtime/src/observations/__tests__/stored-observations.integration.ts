/** Observations on PostgreSQL and the object store: what is kept and how, for how long, and what a comparison says about it. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Comparison, Counts, Json, JsonObject, Observation, RunScope } from '../../contracts/index.ts'
import { inputDigest } from '../../ledger/index.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { cleanUp, deletePersonalData } from '../../record/index.ts'
import { addAttempt, addRun, getObservations, listObservations, markAttemptSent, moveRun, putArea } from '../../store/index.ts'
import { DEFAULT_OBSERVATION_DAYS, deleteOldObservations, observationDaysOf, StoredObservations } from '../index.ts'

const DAY_MS = 86_400_000
const COUNTS: Counts = { object: 'invoice', key: ['invoiceId'], isKeyPersonal: false, fields: null, missing: [], except: [], isAboutIt: true }
let w: RecordWorld
let observations: StoredObservations
beforeAll(async () => {
  w = await recordWorld()
  observations = new StoredObservations({ store: w.t.store, keys: w.keys })
})
afterAll(() => w.drop())

const keep = (scope: RunScope, output: Json, change: Partial<Parameters<StoredObservations['keep']>[0]> = {}): Promise<Observation> =>
  observations.keep({ scope, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'A-1' }, forPerson: null, at: w.clock.now().toISOString(), version: null, output, ...change })
/** `now`: the answers by the number of the invoice that is asked for. */
function compare(scope: RunScope, ids: string[], now: Record<string, Json>, input: JsonObject = { invoiceId: 'A-1' }): Promise<Comparison> {
  return observations.compare({
    scope, observationIds: ids, about: { object: 'invoice', input }, countsOf: () => [COUNTS],
    readAgain: async (seen) => (Object.hasOwn(now, String(seen.input.invoiceId)) ? { output: now[String(seen.input.invoiceId)]!, version: '"9"' } : null),
  })
}
const rowOf = async (scope: RunScope, id: string) => (await w.t.store.inArea(scope.areaId, (tx) => getObservations(tx, scope.runId, [id])))[0]!
/** Where the bytes of an observation lie, as the page of the guide says. */
const objectOf = async (scope: RunScope, id: string) => `${scope.areaId}/runs/${scope.runId}/observations/${id}/${(await rowOf(scope, id)).kept.digest}`
const NO_VERSION: Comparison = { kind: 'same', version: null, versionOf: [] }

test('an answer is kept with its question, for whom and when, and comes back in each form of JSON', async () => {
  const scope = await w.newRun()
  const answers: Json[] = [{ invoiceId: 'A-1', amount: '100.00' }, [], null, 'text', 0, false, { a: 'null \u0000 and half \ud800 of two', 'π': '发票 🧾 فاتورة' }, { long: 'x'.repeat(3_000_000) }]
  const kept: Observation[] = []
  for (const output of answers) kept.push(await keep(scope, output, { forPerson: 'ada', version: 'W/"1"' }))
  expect(new Set(kept.map(({ observationId }) => observationId)).size).toBe(answers.length)
  expect(kept[0]).toEqual({ observationId: expect.stringMatching(/^obs-[0-9a-f-]{36}$/), scope, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'A-1' }, forPerson: 'ada', at: '2027-01-04T09:00:00.000Z', version: 'W/"1"', digest: inputDigest(answers[0]!) })
  expect(await rowOf(scope, kept[0]!.observationId)).toMatchObject({ runId: scope.runId, tool: { kind: 'read', id: 'get-invoice' }, input: { invoiceId: 'A-1' }, forPerson: 'ada', at: w.clock.now(), version: 'W/"1"', digest: kept[0]!.digest, deletedAt: null })
  for (const [index, { observationId }] of kept.entries()) {
    expect(await compare(scope, [observationId], { 'A-1': structuredClone(answers[index]!) })).toMatchObject({ kind: 'same' })
    const other = await compare(scope, [observationId], { 'A-1': { invoiceId: 'A-1', amount: '7.00' } })
    if (other.kind !== 'changed') throw new Error(`${index}: ${other.kind}`)
    // what was seen is read from the object store
    if (index === 0) expect(other.changes).toEqual([{ observationId, record: 'A-1', field: 'amount', isGone: false, before: '100.00', now: '7.00' }])
    if (index === 3) expect(other.changes).toEqual([{ observationId, record: null, field: null, isGone: false, before: 'text', now: { invoiceId: 'A-1', amount: '7.00' } }])
  }
}, 30_000)

test('nothing of an answer can be read in the database or in the object store, and its bytes open at no other place', async () => {
  const scope = await w.newRun()
  const [ada, bob] = [await keep(scope, { invoiceId: 'A-1', name: 'Ada Example' }), await keep(scope, { invoiceId: 'A-1', name: 'Bob Example' })]
  const { objects } = w.t.store
  const bytes = (await objects.get(await objectOf(scope, ada.observationId)))!
  expect(Buffer.from(bytes).toString('latin1')).not.toContain('Ada')
  const [{ text }] = await w.sql`select string_agg(o::text, '') as text from observations o where run_id = ${scope.runId}`
  expect(text).not.toContain('Example')
  // the bytes of another observation, and changed bytes
  await objects.put(await objectOf(scope, ada.observationId), (await objects.get(await objectOf(scope, bob.observationId)))!)
  await expect(compare(scope, [ada.observationId], { 'A-1': { invoiceId: 'A-1', name: 'Bob Example' } })).rejects.toThrow('belong to another place')
  await objects.put(await objectOf(scope, ada.observationId), bytes.with(40, bytes[40]! ^ 1))
  await expect(compare(scope, [ada.observationId], { 'A-1': null })).rejects.toThrow('changed')
})

test('what is not there, belongs to another run or to another area is gone, and nothing is read for it', async () => {
  const [scope, other, sales] = [await w.newRun(), await w.newRun(), await w.newRun('sales')]
  const [own, foreign, far] = [await keep(scope, { invoiceId: 'A-1' }), await keep(other, { invoiceId: 'A-1' }), await keep(sales, { invoiceId: 'A-1' })]
  const never: Record<string, Json> = {}
  for (const lost of [foreign.observationId, far.observationId, 'obs-never']) {
    expect(await compare(scope, [own.observationId, lost], never)).toEqual({ kind: 'changed', changes: [{ observationId: lost, record: null, field: null, isGone: true }] })
  }
  expect(await compare(scope, [], never)).toEqual(NO_VERSION)
})

test('it was deleted, or the right to read it was taken away', async () => {
  const scope = await w.newRun()
  const { observationId } = await keep(scope, { invoiceId: 'A-1', status: 'open' })
  expect(await compare(scope, [observationId], {})).toEqual({ kind: 'changed', changes: [{ observationId, record: 'A-1', field: null, isGone: true }] })
})

test('it changed and changed back: nothing is different, and the version is the one of now', async () => {
  const scope = await w.newRun()
  const { observationId } = await keep(scope, { invoiceId: 'A-1', status: 'open' }, { version: '"1"' })
  expect((await compare(scope, [observationId], { 'A-1': { invoiceId: 'A-1', status: 'paid' } })).kind).toBe('changed')
  expect(await compare(scope, [observationId], { 'A-1': { status: 'open', invoiceId: 'A-1' } })).toEqual({ kind: 'same', version: '"9"', versionOf: [observationId] })
})

test('50 invoices at once: each is compared, those that changed are named, and each question is asked once with at most five on their way', async () => {
  const scope = await w.newRun()
  const numbers = Array.from({ length: 50 }, (_, index) => `A-${index + 1}`)
  const ids: string[] = []
  // each of them was read twice, and one more that the action does not name
  for (const invoiceId of [...numbers, ...numbers, 'B-1']) ids.push((await keep(scope, { invoiceId, status: 'open' }, { input: { invoiceId } })).observationId)
  const asked: string[] = []
  let [out, most] = [0, 0]
  const result = await observations.compare({
    scope, observationIds: ids, about: { object: 'invoice', input: { invoices: numbers } }, countsOf: () => [COUNTS],
    readAgain: async ({ input }) => {
      const invoiceId = String(input.invoiceId)
      asked.push(invoiceId)
      most = Math.max(most, ++out)
      await Bun.sleep(1)
      out--
      return invoiceId === 'A-50' ? null : { output: { invoiceId, status: ['A-7', 'A-31'].includes(invoiceId) ? 'paid' : 'open' }, version: '"1"' }
    },
  })
  expect(asked.sort()).toEqual(numbers.sort())
  expect(most).toBe(5)
  if (result.kind !== 'changed') throw new Error(result.kind)
  expect(result.changes.map(({ observationId, record, field, isGone }) => [ids.indexOf(observationId), record, field, isGone])).toEqual([[56, 'A-7', 'status', false], [80, 'A-31', 'status', false], [99, 'A-50', null, true]])
}, 30_000)

describe('two steps have read the same, and somebody changed it in between', () => {
  const [open, paid]: JsonObject[] = [{ invoiceId: 'A-1', status: 'open' }, { invoiceId: 'A-1', status: 'paid' }]
  /** An action of a run. `at`: when it went out and when the system had done it, in minutes. */
  const acted = async (scope: RunScope, state: 'claimed' | 'sent' | 'done' | 'failed' | 'unknown', sent: number | null, ended: number | null) => {
    const id = Bun.randomUUIDv7()
    await w.t.store.inArea(scope.areaId, async (tx) => {
      await addAttempt(tx, { ...scope, id, requestKey: id, action: 'book', key: id, keyFields: [], input: { inline: {} }, inputDigest: 'x', keyIsSent: true, at: minute(0) })
      if (sent !== null) await markAttemptSent(tx, id, { at: minute(sent), answerBy: minute(60), lateMs: 0 })
    })
    if (state === 'done' || state === 'failed' || state === 'unknown') await w.sql`update action_attempts set state = ${state}, ended_at = ${ended === null ? null : minute(ended)} where id = ${id}`
  }
  const minute = (n: number) => new Date(Date.UTC(2027, 0, 4, 10, n))
  const readAt = (scope: RunScope, n: number, output: JsonObject) => keep(scope, output, { at: minute(n).toISOString() })
  async function compared(scope: RunScope, ids: string[], who: string[] | null, now: Json = paid!): Promise<{ kind: Comparison['kind']; asked: number }> {
    let asked = 0
    const { kind } = await observations.compare({
      scope, observationIds: ids, about: { object: 'invoice', input: { invoiceId: 'A-1' } }, countsOf: () => [COUNTS], ...(who && { seenBy: Object.fromEntries(who.flatMap((name, at) => (name === '' ? [] : [[ids[at]!, name]]))) }),
      readAgain: async () => {
        asked++
        await Bun.sleep(1)
        return { output: now, version: null }
      },
    })
    return { kind, asked }
  }

  test('the later answer counts alone when the same step has seen both, or whoever asks has read it', async () => {
    const scope = await w.newRun()
    const ids = [await readAt(scope, 10, open!), await readAt(scope, 20, paid!)].map(({ observationId }) => observationId)
    expect(await compared(scope, ids, null)).toEqual({ kind: 'same', asked: 1 })
    expect(await compared(scope, ids, ['triage', 'triage'])).toEqual({ kind: 'same', asked: 1 })
    expect(await compared(scope, ids, ['triage', ''])).toEqual({ kind: 'same', asked: 1 })
    // one of them has decided with what does not hold any more. The question is asked once all the same
    expect(await compared(scope, ids, ['first', 'second'])).toEqual({ kind: 'changed', asked: 1 })
    expect(await compared(scope, ids, ['', 'second'])).toEqual({ kind: 'changed', asked: 1 })
    // it was changed back
    expect(await compared(scope, ids, ['first', 'second'], open!)).toEqual({ kind: 'changed', asked: 1 })
  })

  test('nobody has to be asked about a change that the run made itself between them', async () => {
    const [before, between, after] = [5, 15, 25]
    const cases: Array<[state: Parameters<typeof acted>[1], sent: number | null, ended: number | null, kind: Comparison['kind']]> = [
      ['done', before, between, 'same'], ['done', before, before, 'changed'], ['done', after, after, 'changed'],
      ['failed', between, between, 'changed'], ['claimed', null, null, 'changed'], ['sent', between, null, 'same'], ['unknown', between, null, 'same'],
      // the bounds: nobody knows which was first
      ['done', 5, 10, 'same'], ['done', 5, 20, 'same'],
    ]
    for (const [state, sent, ended, kind] of cases) {
      const scope = await w.newRun()
      const ids = [await readAt(scope, 10, open!), await readAt(scope, 20, paid!)].map(({ observationId }) => observationId)
      await acted(scope, state, sent, ended)
      expect({ state, sent, ended, kind: (await compared(scope, ids, ['first', 'second'])).kind }).toEqual({ state, sent, ended, kind })
      // it says nothing about what has changed after the last look
      expect((await compared(scope, ids, ['first', 'second'], open!)).kind).toBe('changed')
    }
  })

  test('it may have been any run that belongs together with this one, and no other', async () => {
    const scope = await w.newRun()
    const [{ release_id }] = await w.sql`select release_id from runs where id = ${scope.runId}`
    const add = async (id: string, parentRunId?: string): Promise<RunScope> => {
      await w.t.store.inArea('finance', (tx) => addRun(tx, { id, caseId: scope.caseId, releaseId: release_id, package: 'refunds', workflow: 'refund', ...(parentRunId && { parentRunId }), state: 'running', startedBy: { kind: 'workflow', id: 'refund' }, input: { inline: {} }, at: minute(0) }))
      return { ...scope, runId: id }
    }
    const [left, deep, stranger] = [await add('own-left', scope.runId), await add('own-deep', 'own-left'), await add('own-stranger')]
    const ids = [await readAt(scope, 10, open!), await readAt(scope, 20, paid!)].map(({ observationId }) => observationId)
    await acted(stranger, 'done', 15, 15)
    expect((await compared(left, ids, ['first', 'second'])).kind).toBe('changed')
    await acted(deep, 'done', 15, 15)
    for (const from of [scope, left, deep]) expect((await compared(from, ids, ['first', 'second'])).kind).toBe('same')
  })
})

test('no answer of the system is no answer here, and no read stays on its way', async () => {
  const scope = await w.newRun()
  const ids: string[] = []
  for (const invoiceId of ['A-1', 'A-2', 'A-3']) ids.push((await keep(scope, { invoiceId }, { input: { invoiceId } })).observationId)
  let ended = 0
  await expect(
    observations.compare({
      scope, observationIds: ids, about: { object: 'invoice', input: {} }, countsOf: () => [COUNTS],
      readAgain: async ({ input }) => {
        if (input.invoiceId === 'A-1') throw new Error('The system is away')
        await Bun.sleep(20)
        ended++
        return { output: { invoiceId: input.invoiceId! }, version: null }
      },
    }),
  ).rejects.toThrow('The system is away')
  expect(ended).toBe(2)
})

test('what does not count is not read again', async () => {
  const scope = await w.newRun()
  const { observationId } = await keep(scope, { rate: '1.10' })
  const never = () => Promise.reject(new Error('nobody should read this'))
  expect(await observations.compare({ scope, observationIds: [observationId], about: { object: 'invoice', input: {} }, countsOf: () => [], readAgain: never })).toEqual(NO_VERSION)
})

test('the days come from the settings of the area. After them the answer is gone and its digest is left, and the case is still open', async () => {
  const settings: Json[] = [null, {}, [], { observationDays: 0 }, { observationDays: 1.5 }, { observationDays: '9' }, { observationDays: 9 }]
  expect(settings.map(observationDaysOf)).toEqual([...Array(6).fill(DEFAULT_OBSERVATION_DAYS), 9])
  const { store } = w.t
  const scope = await w.newRun()
  const old = await keep(scope, { invoiceId: 'A-1', status: 'open' })
  expect((await rowOf(scope, old.observationId)).kept.until).toEqual(new Date(w.clock.at + DEFAULT_OBSERVATION_DAYS * DAY_MS))
  const setDays = (settings: JsonObject) => store.asAdministrator((tx) => putArea(tx, { id: 'finance', name: 'Finance', timeZone: 'Europe/Berlin', settings, at: w.clock.now() }))
  await setDays({ observationDays: 2 })
  const short = await keep(scope, { invoiceId: 'A-1', status: 'open' })
  const [key, oldKey] = [await objectOf(scope, short.observationId), await objectOf(scope, old.observationId)]

  const began = w.clock.at
  w.clock.at = began + 2 * DAY_MS - 1
  expect(await deleteOldObservations({ store, clock: w.clock }, 'finance')).toBe(0)
  w.clock.at++
  expect(await deleteOldObservations({ store, clock: w.clock }, 'sales')).toBe(0)
  // a stop between the bytes and the row: the next call goes on
  await store.objects.deleteUnder(`${key.slice(0, key.lastIndexOf('/'))}/`)
  expect(await compare(scope, [short.observationId], { 'A-1': { invoiceId: 'A-1', status: 'open' } })).toMatchObject({ kind: 'same' })
  expect(await deleteOldObservations({ store, clock: w.clock }, 'finance')).toBe(1)
  expect(await deleteOldObservations({ store, clock: w.clock }, 'finance')).toBe(0)
  expect([await store.objects.get(key), await store.objects.get(oldKey) === null]).toEqual([null, false])
  expect(await rowOf(scope, short.observationId)).toMatchObject({ digest: old.digest, deletedAt: w.clock.now() })

  // the same answer is still the same. Of another one, nobody can say what is different
  expect(await compare(scope, [short.observationId], { 'A-1': { invoiceId: 'A-1', status: 'open' } })).toEqual(NO_VERSION)
  expect(await compare(scope, [short.observationId], { 'A-1': { invoiceId: 'A-1', status: 'paid' } })).toEqual({ kind: 'changed', changes: [{ observationId: short.observationId, record: null, field: null, isGone: false }] })
  await setDays({})
  w.clock.at = began
})

test('more than one page of old answers goes in one call', async () => {
  const scope = await w.newRun('sales')
  const kept = await Promise.all(Array.from({ length: 130 }, () => keep(scope, 1)))
  const keys = [await objectOf(scope, kept[0]!.observationId), await objectOf(scope, kept[129]!.observationId)]
  const clock = { now: () => new Date(w.clock.at + (DEFAULT_OBSERVATION_DAYS + 1) * DAY_MS) }
  // two programs at the same moment
  const counts = await Promise.all([1, 2].map(() => deleteOldObservations({ store: w.t.store, clock }, 'sales')))
  expect(counts[0]! + counts[1]!).toBeGreaterThanOrEqual(130)
  expect((await w.t.store.inArea('sales', (tx) => listObservations(tx, scope.runId))).every(({ deletedAt }) => deletedAt !== null)).toBe(true)
  for (const key of keys) expect(await w.t.store.objects.get(key)).toBeNull()
}, 30_000)

test('with the personal data of its case, an answer is gone at once', async () => {
  const { store } = w.t
  const scope = await w.newRun()
  const { observationId } = await keep(scope, { invoiceId: 'A-1', name: 'Ada Example' })
  const key = await objectOf(scope, observationId)
  await store.inArea('finance', (tx) => moveRun(tx, scope.runId, { from: ['running'], to: 'done', at: w.clock.now() }))
  const engine = { forget: async () => true }
  await deletePersonalData({ store, clock: w.clock, keys: w.keys }, 'finance', scope.caseId, { actor: { kind: 'person', id: 'otto' }, reason: 'Request 17' })
  // the bytes are still there, and nobody can open them
  expect(await store.objects.get(key)).not.toBeNull()
  expect(await compare(scope, [observationId], { 'A-1': { invoiceId: 'A-1', name: 'Ada Example' } })).toMatchObject({ kind: 'changed' })
  await expect(keep(scope, { invoiceId: 'A-1' })).rejects.toThrow('was deleted')
  await cleanUp({ store, clock: w.clock, engine }, 'finance')
  expect(await store.objects.get(key)).toBeNull()
})

test('when the object store does not take the answer, no row says that it is kept', async () => {
  const scope = await w.newRun()
  const { store } = w.t
  const away = new Proxy(store, { get: (target, name) => (name === 'objects' ? { put: () => Promise.reject(new Error('the bucket is away')) } : typeof Reflect.get(target, name) === 'function' ? (Reflect.get(target, name) as (...args: unknown[]) => unknown).bind(target) : Reflect.get(target, name)) })
  await expect(new StoredObservations({ store: away, keys: w.keys }).keep({ scope, tool: { kind: 'read', id: 'get-invoice' }, input: {}, forPerson: null, at: w.clock.now().toISOString(), version: null, output: 1 })).rejects.toThrow('the bucket is away')
  expect(await store.inArea('finance', (tx) => listObservations(tx, scope.runId))).toEqual([])
})
