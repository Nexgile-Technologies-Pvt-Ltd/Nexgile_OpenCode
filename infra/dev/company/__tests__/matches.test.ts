/** The two matches of the made-up company (ONE-3, docs/agents/matching.md): what the product finds in its lists, against the right pairs that only the maker of the company knows. */
import { expect, test } from 'bun:test'
import { cleanRecord, decide, FIELDS, type MatchRow } from '@nexgile/data-across/match'
import { SYSTEMS, tablesOf } from '../install.ts'
import { entriesOf, readMatches, type RightPair, rightPairs } from '../right-map.ts'
import type { Table } from '../tables.ts'
import { makeCompany } from '../truth.ts'

const company = makeCompany()
const objects = entriesOf('objects') as ReadonlyMap<string, Record<string, any>>
const tables = new Map<string, Table>(SYSTEMS.flatMap((system) => tablesOf(system, company).map((table): [string, Table] => [system === 'support' || system === 'salesforce' ? table.name : `${table.schema}.${table.name}`, table])))

/** The records of a list as the match reads them: the key, and each compared field. */
function recordsOf(object: string, key: string, compare: ReadonlyArray<{ as: string; fields: string[] }>): MatchRow[] {
  const { table: name, fields } = objects.get(object)!
  const table = tables.get(name)!
  const placeOf = (field: string) => table.columns.findIndex((column) => column.name === (fields[field]?.column ?? field))
  const places = [[placeOf(key)], ...FIELDS.map((as) => (compare.find((one) => one.as === as)?.fields ?? []).map(placeOf))]
  const rows: MatchRow[] = []
  for (let from = 0; from < (table.pieces ?? 1); from += 50_000) {
    table.rows((...values) => {
      rows.push(places.map((at) => at.map((place) => values[place]).filter((value) => value !== null && value !== undefined).map(String).join(' ') || null) as unknown as MatchRow)
    }, from, Math.min(from + 50_000, table.pieces ?? 1))
  }
  return rows
}
/** An account that was typed in twice is the one that it was merged into. */
const mergedInto = new Map(recordsOf('account', 'account_no', [{ as: 'name', fields: ['merged_into'] }]).flatMap(([no, into]) => (into ? [[no, into] as [string, string]] : [])))
const isOne = (found: string | null, right: string | null): boolean => found !== null && right !== null && (mergedInto.get(found) ?? found) === (mergedInto.get(right) ?? right)

function measured(id: 'client-account' | 'sellers-account-account', without: readonly string[] = []) {
  const match = readMatches().find((one) => one.id === id)!
  const side = (which: 'from' | 'to') => match.compare.filter(({ as }: { as: string }) => !without.includes(as)).map((one: Record<string, any>) => ({ as: one.as as string, fields: one[which] as string[] }))
  const [left, right] = [recordsOf(match.from.object, { client: 'id', 'sellers-account': 'account_id' }[match.from.object as string]!, side('from')), recordsOf('account', 'account_no', side('to'))]
  const { pairs } = decide(left.map(cleanRecord), right.map(cleanRecord), {})
  const foundOf = new Map(pairs.map((pair) => [left[pair.left]![0], { to: right[pair.right]![0], result: pair.result }]))
  const truth = rightPairs(company)[id]
  const count = (which: (one: RightPair, found: { to: string; result: string } | undefined) => boolean) => truth.filter((one) => which(one, foundOf.get(one.from) as never)).length
  return {
    sure: count((_, found) => found?.result === 'same'),
    sureRight: count(({ to }, found) => found?.result === 'same' && isOne(found.to, to)),
    partners: count(({ to }) => to !== null),
    found: count(({ to }, found) => found !== undefined && isOne(found.to, to)),
    /** Of no customer of ours, and taken for one without anybody having looked. */
    strangersTaken: count(({ how }, found) => how === 'stranger' && found?.result === 'same'),
    of: (how: RightPair['how']) => ({ all: count((one) => one.how === how), sure: count((one, found) => one.how === how && found?.result === 'same' && isOne(found.to, one.to)), look: count((one, found) => one.how === how && found?.result === 'look' && isOne(found.to, one.to)), wrong: count((one, found) => one.how === how && found?.result === 'same' && !isOne(found.to, one.to)) }),
  }
}

test.each([['client-account', []], ['client-account', ['number']], ['sellers-account-account', []], ['sellers-account-account', ['number']]] as const)('%s, compared without %p: at least 99 of 100 sure pairs are right, and at least 95 of 100 partners are found', (id, without) => {
  const { of, ...all } = measured(id, without)
  console.info(`[one-3] ${id} without ${without.join() || 'nothing'}: ${all.sureRight} of ${all.sure} sure pairs are right, ${all.found} of ${all.partners} partners found, ${all.strangersTaken} strangers taken`, JSON.stringify(Object.fromEntries((['number', 'sure', 'doubtful', 'stranger', 'unknown_number', 'wrong_number'] as const).map((how) => [how, of(how)]))))
  expect(all.sureRight / all.sure).toBeGreaterThanOrEqual(0.99)
  expect(all.found / all.partners).toBeGreaterThanOrEqual(0.95)
}, 60_000)

test('each field that they compare says at its object that lists may be joined by it: without that the product refuses the match', () => {
  const closed = readMatches().flatMap((match) => (['from', 'to'] as const).flatMap((side) => match.compare.flatMap((one: Record<string, any>) => one[side].map((field: string) => [match[side].object as string, field]))))
    .filter(([object, field]) => !objects.get(object!)!.fields[field!].agents_may.includes('join'))
  expect(closed).toEqual([])
})
