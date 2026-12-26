/** What an action rests on, for made-up reads in any order: the same as when each answer is compared with each other one (#1722). */
import { expect, test } from 'bun:test'
import type { Counts, Json, JsonObject } from '../../contracts/index.ts'
import { randomFrom, type Random } from '../../testing/random.ts'
import { Eyes } from '../later.ts'
import { changesIn, type Rest, type Seen, whatCounts } from '../what-counts.ts'
import { whatCountsPlainly } from './plainly.ts'

const KEYS = ['A-1', 'A-2', 'A-3']
const NAMES = ['amount', 'status', 'blocked']

function record(random: Random): JsonObject {
  const fields = NAMES.filter(() => random.below(3) > 0).map((name) => [name, `${random.below(3)}`])
  // some have no key, and one of them has only another number that means something
  return Object.fromEntries([...(random.below(6) > 0 ? [['invoiceId', random.pick(KEYS)]] : random.below(2) ? [['paymentId', 'P-1']] : []), ...fields])
}
function answer(random: Random): Json | undefined {
  const kind = random.below(10)
  if (kind === 0) return undefined
  if (kind < 5) return record(random)
  const list = Array.from({ length: random.below(5) }, () => record(random))
  return kind < 8 ? list : { invoices: list, asOf: `${random.below(2)}` }
}
const counts = (random: Random): Counts => ({
  object: random.below(6) > 0 ? 'invoice' : 'customer', key: ['invoiceId'], isKeyPersonal: random.below(4) === 0, isAboutIt: random.below(3) > 0,
  fields: random.below(2) ? null : random.shuffle(NAMES).slice(0, 1 + random.below(3)), missing: NAMES.filter(() => random.below(3) === 0), except: NAMES.filter(() => random.below(5) === 0),
})

interface Story { seen: Seen[]; seenBy: Record<string, string> | undefined; own: Date[]; input: JsonObject }
function story(random: Random): Story {
  const minute = (at: number) => new Date(Date.UTC(2027, 0, 4, 9, at))
  const times = Array.from({ length: 1 + random.below(9) }, () => random.below(8)).sort((a, b) => a - b)
  const seen = times.map((at, index): Seen => {
    const input: JsonObject = random.pick<JsonObject>([{}, { invoiceId: 'A-1' }, { invoiceId: 'A-2' }, { period: 'june' }])
    return {
      observation: {
        observationId: `obs-${index}`, scope: { areaId: 'finance', runId: 'r', caseId: 'c', releaseDigest: 'd' }, tool: { kind: 'read', id: random.pick(['get-invoice', 'list']) }, input,
        forPerson: random.below(5) === 0 ? 'ada' : null, at: minute(at).toISOString(), version: null, digest: 'd',
      },
      counts: Array.from({ length: random.below(8) === 0 ? 2 : 1 }, () => counts(random)), answer: answer(random),
    }
  })
  const readers = random.pick([['x'], ['x', 'y'], ['x', 'y', 'z', 'u', 'v']])
  const seenBy = random.below(4) === 0 ? undefined : Object.fromEntries(seen.flatMap(({ observation }) => (random.below(6) > 0 ? [[observation.observationId, random.pick(readers)]] : [])))
  const own = random.below(2) ? [] : Array.from({ length: 1 + random.below(2) }, () => minute(random.below(8)))
  return { seen, seenBy, own, input: random.pick<JsonObject>([{}, { invoiceId: 'A-1' }, { invoiceId: 'A-9' }, { invoices: ['A-1', 'A-3'] }, { period: 'june' }]) }
}
const said = (rests: Rest[]) => rests.map(({ seen: { observation }, parts }) => ({ id: observation.observationId, parts }))

test('3,000 made-up stories', () => {
  const [from, to] = (process.env.WHAT_COUNTS ?? '1-3000').split('-').map(Number) as [number, number]
  const seenOnce = new Set<string>()
  for (let seed = from; seed <= to; seed++) {
    const random = randomFrom(seed)
    const { seen, seenBy, own, input } = story(random)
    const rests = whatCounts(seen, { object: 'invoice', input }, new Eyes(seenBy, own))
    const plainly = whatCountsPlainly(seen, { object: 'invoice', input }, seenBy, own)
    expect({ seed, rests: said(rests) }).toEqual({ seed, rests: said(plainly) })
    seenOnce.add(rests.length === seen.length ? 'all' : rests.length === 0 ? 'none' : 'some')
    for (const { parts } of rests) for (const { record, fields } of parts) seenOnce.add(`${record === null ? 'whole' : 'record'}, ${fields === null ? 'all fields' : 'some fields'}`)
  }
  // every kind of answer came up
  if (process.env.WHAT_COUNTS === undefined) expect([...seenOnce].sort()).toEqual(['all', 'none', 'record, all fields', 'record, some fields', 'some', 'whole, all fields', 'whole, some fields'])
})

test('a list of 20,000 records, and 20,000 reads of one record each, take no time that anybody notices', () => {
  const COUNT = 20_000
  const ONE: Counts = { object: 'invoice', key: ['invoiceId'], isKeyPersonal: true, fields: null, missing: [], except: [], isAboutIt: true }
  const read = (id: string, input: JsonObject, answer: Json): Seen => ({
    observation: { observationId: id, scope: { areaId: 'finance', runId: 'r', caseId: 'c', releaseDigest: 'd' }, tool: { kind: 'read', id: 'get-invoice' }, input, forPerson: null, at: '2027-01-04T09:00:00.000Z', version: null, digest: 'd' },
    counts: [ONE], answer,
  })
  const rows = Array.from({ length: COUNT }, (_, at) => ({ invoiceId: `R-${at}`, status: 'open' }))
  const paid = rows.map((row) => ({ ...row, status: 'paid' }))
  const alone = Object.fromEntries(rows.map(({ invoiceId }) => [invoiceId, `each/${invoiceId}`]))
  const about = { object: 'invoice', input: { period: 'june' } }
  const began = performance.now()
  const [list] = whatCounts([read('list', {}, rows)], about)
  expect(changesIn(list!, paid)).toHaveLength(COUNT)
  expect(changesIn(list!, rows.with(-1, paid.at(-1)!))).toMatchObject([{ record: `number ${COUNT} of ${COUNT}`, field: 'status' }])
  // each by a step of its own: one record each, and always the same one
  expect(whatCounts(rows.map((row) => read(row.invoiceId, { invoiceId: row.invoiceId }, row)), about, new Eyes(alone))).toHaveLength(COUNT)
  expect(whatCounts(rows.map((row) => read(row.invoiceId, { invoiceId: 'R-1' }, rows[1]!)), about, new Eyes(alone))).toHaveLength(COUNT)
  expect(whatCounts(rows.map((row) => read(row.invoiceId, { invoiceId: 'R-1' }, rows[1]!)), about, new Eyes(alone, [new Date('2027-01-04T09:00:00.000Z')]))).toHaveLength(1)
  // each of them compared with each other one takes minutes
  expect(performance.now() - began).toBeLessThan(10_000)
})
