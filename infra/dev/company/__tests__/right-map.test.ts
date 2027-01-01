/** The right map of Lumina Lamps is right (PRV-1, #2476): each entry is valid, each place is there, and the rules for the keys bring the same customer together. */
import { describe, expect, test } from 'bun:test'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkPackage } from '../../../../packages/agent-spec/src/check/index.ts'
import { commonKeyMaker } from '../../../../packages/agent-spec/src/key-rules/index.ts'
import { MatchEntrySchema } from '../../../../packages/data-across/src/match/index.ts'
import { ERP_VIEWS } from '../erp.ts'
import { SYSTEMS, tablesOf } from '../install.ts'
import { PAPERS, readMeanings, readNumbersOfModels } from '../papers.ts'
import { readQuestions } from '../questions.ts'
import { entriesOf, filesOfRightMap, KINDS, knownAnswers, readKnown, readLeftOut, readMatches, rightPairs, written } from '../right-map.ts'
import type { Table } from '../tables.ts'
import { makeCompany } from '../truth.ts'

const company = makeCompany()
const entries = Object.fromEntries(KINDS.map((kind) => [kind, entriesOf(kind)])) as Record<(typeof KINDS)[number], Map<string, Record<string, any>>>
const { objects, things, links, numbers, words } = entries
/** Of the systems, by the place as an entry writes it. MySQL and Salesforce have no schema. */
const tables = new Map<string, Table>(SYSTEMS.flatMap((system) => tablesOf(system, company).map((table): [string, Table] => [system === 'support' || system === 'salesforce' ? table.name : `${table.schema}.${table.name}`, table])))
const columnOf = (object: string, field: string): string => objects.get(object)!.fields[field]?.column ?? field
/** The values of some fields of an object, row by row. */
const rowsOf = (object: string, fields: readonly string[]): Array<Array<string | number | null>> => {
  const table = tables.get(objects.get(object)!.table)!
  const places = fields.map((field) => table.columns.findIndex(({ name }) => name === columnOf(object, field)))
  const rows: Array<Array<string | number | null>> = []
  for (let from = 0; from < (table.pieces ?? 1); from += 50_000) table.rows((...values) => { rows.push(places.map((at) => values[at]!)) }, from, Math.min(from + 50_000, table.pieces ?? 1))
  return rows
}
const fieldsOf = (key: unknown): string[] => [key].flat() as string[]
/** The common keys that a part of a thing gives. */
const keysOf = ({ object, key, ...rule }: Record<string, any>): Array<string | null> => rowsOf(object, fieldsOf(key)).map(commonKeyMaker(fieldsOf(key), rule))

describe('the package', () => {
  const { ok, findings } = checkPackage(filesOfRightMap(), { cedar: createRequire(import.meta.url)('@cedar-policy/cedar-wasm/nodejs') })
  test('is valid, and says itself which numbers nobody has one fixed answer for, and what nobody has decided', () => {
    const [without, others] = [findings.filter(({ code }) => code === 'NUMBER_WITHOUT_ANSWER'), findings.filter(({ code }) => code !== 'NUMBER_WITHOUT_ANSWER')]
    // who looks after a customer stands in the CRM and in Salesforce, and nobody at Lumina Lamps has said which one counts: an answer shows both
    expect({ ok, others: others.map(({ code, file, message }) => `${code} ${file}: ${message}`) }).toEqual({ ok: true, others: [expect.stringMatching(/^FIELD_UNDECIDED ontology\/things\/customer\.yaml: "person_in_charge" is in several parts/)] })
    expect(without.map(({ file }) => file!.split('/').at(-1)!.replace('.yaml', '')).sort()).toEqual([...numbers].filter(([, { known }]) => known === undefined).map(([id]) => id).sort())
  })
  test('has things, tables, links, numbers and words, and each of them is approved', () => {
    expect(Object.fromEntries(KINDS.map((kind) => [kind, entries[kind].size]))).toEqual({ things: 6, objects: 22, links: 25, numbers: 31, words: 18 })
    for (const kind of KINDS) for (const [id, entry] of entries[kind]) expect({ kind, id: entry.id, state: entry.state }).toEqual({ kind, id, state: 'approved' })
  })
  test('quotes the papers word by word, and never an old one', () => {
    for (const kind of KINDS) for (const [id, { source }] of entries[kind]) {
      if (source.kind !== 'document') continue
      expect(source.ref).not.toStartWith('old/')
      expect({ id, stands: readFileSync(join(PAPERS, source.ref), 'utf8').includes(source.quote) }).toEqual({ id, stands: true })
    }
  })
  test('has every entry that the list of the meanings and the one of the models name', () => {
    const all = new Set(KINDS.flatMap((kind) => [...entries[kind].keys()].map((id) => `${kind.slice(0, -1)}/${id}`)))
    expect([...readMeanings().map(({ of }) => of), ...readNumbersOfModels().flatMap(({ map }) => (map ? [`number/${map}`] : []))].filter((one) => !all.has(one))).toEqual([])
  })
})

describe('the tables', () => {
  test('are in the map or on the list of what is left out, each once', () => {
    const inMap = [...objects.values()].map(({ table }) => table as string)
    const leftOut = readLeftOut()
    expect([...inMap, ...leftOut.map(({ table }) => table)].sort()).toEqual([...tables.keys(), ...ERP_VIEWS.map((name) => `dbo.${name}`)].sort())
    for (const { table, instead } of leftOut) if (instead) expect({ table, isThere: inMap.includes(instead) }).toEqual({ table, isThere: true })
  })
  test('have each column that an entry names, and their key is the one of the system', () => {
    for (const [id, { table, key, fields }] of objects) {
      const real = tables.get(table)!
      expect({ id, missing: Object.keys(fields).filter((field) => !real.columns.some(({ name }) => name === columnOf(id, field))) }).toEqual({ id, missing: [] })
      expect({ id, key: (key as string[]).map((field) => columnOf(id, field)).sort() }).toEqual({ id, key: [...real.key].sort() })
    }
  })
  test('say of a field that it can be empty wherever it is', () => {
    for (const [id, { fields }] of objects) {
      const names = Object.keys(fields)
      const rows = rowsOf(id, names)
      const empty = names.filter((_, at) => rows.some((row) => row[at] === null))
      expect({ id, empty }).toEqual({ id, empty: names.filter((name) => fields[name].nullable === true) })
    }
  })
})

describe('the rules for the keys', () => {
  test('bring the parts of a thing together', () => {
    const shared: Record<string, Record<string, [withKey: number, found: number]>> = {}
    for (const [id, { in: parts, leading }] of things) {
      const names = Object.keys(parts)
      if (names.length < 2) continue
      const lead = new Set(keysOf(parts[leading]))
      shared[id] = Object.fromEntries(names.filter((name) => name !== leading).map((name) => { const keys = keysOf(parts[name]).filter((key) => key !== null); return [name, [keys.length, keys.filter((key) => lead.has(key)).length]] }))
    }
    // 12 customers that only the ERP knows, 30 old numbers in it, and 40 numbers of clients that nobody has
    expect(shared).toEqual({
      customer: { erp: [11_912, 11_870], salesforce: [4_680, 4_680], support: [8_380, 8_340] },
      return: { erp: [1_077, 1_077] },
    })
  })
  test('give one customer the same common key in each system, and no two customers the same', () => {
    const { in: parts } = things.get('customer')!
    const right = new Set(company.customers.map(({ no }) => String(no)))
    // a customer that was typed in twice, and one that got a new number, have a second one. The entry of the table says which one counts
    const second = { crm: [104, 'merged_into'], erp: [30, 'new_no'], salesforce: [0, null] } as const
    for (const [name, [count, counts]] of Object.entries(second)) {
      const keys = keysOf(parts[name])
      const own = keys.filter((key) => key !== null)
      expect(new Set(own).size).toBe(own.length)
      const others = keys.flatMap((key, at) => (key === null || right.has(key) ? [] : [at]))
      expect({ name, others: others.length }).toEqual({ name, others: count })
      if (counts) { const marks = rowsOf(parts[name].object, [counts]); expect(others.filter((at) => marks[at]![0] === null)).toEqual([]) }
    }
  })
  test('lead across the sources to what is meant', () => {
    const found: Record<string, [withKey: number, found: number]> = {}
    for (const [id, { from, to }] of links) {
      if (to.thing === undefined) continue
      const thing = things.get(to.thing)!
      const partners = new Set(Object.values(thing.in as Record<string, any>).flatMap((part) => keysOf(part)))
      const keys = rowsOf(from.object, from.fields).map(commonKeyMaker(from.fields, from.key_rule ?? {})).filter((key) => key !== null)
      found[id] = [keys.length, keys.filter((key) => partners.has(key)).length]
    }
    expect(found).toEqual({
      'account-region': [12_004, 12_004], 'claim-order': [2_030, 1_994], 'claim-product': [1_994, 1_994], 'parcel-customer': [23_432, 23_432], 'parcel-order': [23_432, 23_432],
      'returned-parcel-customer': [1_080, 1_080], 'returned-parcel-order': [1_080, 1_080], 'target-region': [96, 96],
    })
  })
})

describe('the numbers', () => {
  const known = readKnown()
  test('have each a line that says where its known answer comes from and what its formula lacks', () => {
    expect(known.map(({ number }) => number).sort()).toEqual([...numbers.keys()].sort())
    const asked = new Set(readQuestions().map(({ id }) => id))
    expect(known.filter(({ question }) => question !== undefined && !asked.has(question))).toEqual([])
  })
  test('have the known answer of the whole company in their files', () => {
    const answers = knownAnswers(makeCompany({ size: 'full' }), known)
    const inFiles = [...numbers].flatMap(([id, { known: one }]) => (one ? [[id, one.is]] : []))
    expect(inFiles).toEqual(inFiles.map(([id]) => [id, written(answers.get(id)!)]))
    // what is made of other numbers has no day, and then a known answer would not say of which time it is
    expect([...answers.keys()].filter((id) => !numbers.get(id)!.known).sort()).toEqual(known.filter(({ needs, question }) => question && needs?.includes('numbers')).map(({ number }) => number).sort())
  }, 30_000)
})

test('the two matches are entries as the product has them, over fields that there are', () => {
  for (const match of readMatches()) {
    const { success, data, error } = MatchEntrySchema.safeParse(match)
    expect({ id: match.id, success, error: error?.issues }).toEqual({ id: match.id, success: true, error: undefined })
    for (const side of ['from', 'to'] as const) for (const { [side]: fields } of data!.compare) for (const field of fields) expect(Object.keys(objects.get(data![side].object)!.fields)).toContain(field)
  }
})
test('the right pairs say for each record whose it is, and which are hard', () => {
  const pairs = rightPairs(company)
  const accounts = new Set(rowsOf('account', ['account_no']).map(([no]) => no))
  const counted = Object.fromEntries(Object.entries(pairs).map(([id, all]) => { const count: Record<string, number> = {}; for (const { how } of all) count[how] = (count[how] ?? 0) + 1; return [id, count] }))
  expect(counted).toEqual({
    'client-account': { number: 8_328, sure: 1_702, doubtful: 96, stranger: 142, unknown_number: 40, wrong_number: 12 },
    'sellers-account-account': { number: 4_680, sure: 520 },
  })
  for (const all of Object.values(pairs)) for (const { to, how } of all) expect({ how, hasPartner: to !== null, isThere: to === null || accounts.has(to) }).toEqual({ how, hasPartner: how !== 'stranger', isThere: true })
  expect(pairs['client-account'].map(({ from }) => from).sort()).toEqual(rowsOf('client', ['id']).map(([id]) => String(id)).sort())
  expect(pairs['sellers-account-account'].map(({ from }) => from).sort()).toEqual(rowsOf('sellers-account', ['account_id']).map(([id]) => String(id)).sort())
})
