/** A decision table with variants as entries of the map (STP-2): one file, and an approval for each of its parts. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { PastFile } from '@nexgile/agent-spec/make-tests'
import type { JsonGroup } from '@nexgile/agent-spec/tables'
import { checkMap } from '../../checks/index.ts'
import { ENTRY_KINDS, FILE_KINDS } from '../../kinds.ts'
import {
  aloneBecause, approve, contentText, entriesInFile, entryDigest, fileEntryOf, mergeDrafts, REFERENCES, newEntry, riskOf, ruleFileWith, takeProposal, variantOfEntry, wholeRule, withState, withWholeRules,
  type Actor, type EntryContent, type MapEntry,
} from '../index.ts'
import { approved, AT, FINDER, LATER, LENA, TODAY, TOM } from './helpers.ts'

const FILE = Bun.YAML.parse(readFileSync(join(import.meta.dir, '../../../../agent-spec/fixtures/v1/countries/ontology/rules/refund-by-country.yaml'), 'utf8')) as JsonGroup & EntryContent
const inFile = (value = FILE) => entriesInFile('rule', structuredClone(value))
/** The entries as the map has them: drafts of a person. */
const entries = (value = FILE): MapEntry[] => inFile(value).map(({ kind, content, ofMoney }) => ({ ...newEntry(kind, content, LENA, AT), ...(ofMoney && { ofMoney }) }))
const named = (all: readonly MapEntry[], id: string) => all.find(({ content }) => content.id.endsWith(id))!
/** The same person, who approves Austria. */
const withRole = (person: Actor): Actor => ({ ...person, roles: ['role:austria-head'] }) as Actor
const variantsOf = (value: JsonGroup) => (value.table as { variants: { of: JsonGroup[] } }).variants.of
/** The file with something else in it, at this place. */
function other(change: (file: { title: string; owner: string; table: { rows: JsonGroup[]; variants: { by: string; of: JsonGroup[] } } }) => void): JsonGroup & EntryContent {
  const file = structuredClone(FILE)
  change(file as never)
  return file
}
const digests = (value: JsonGroup & EntryContent) => Promise.all(entries(value).map(entryDigest))
/** Which parts have other words after the change. */
async function changedBy(change: Parameters<typeof other>[0]): Promise<string[]> {
  const [before, after] = [await digests(FILE), await digests(other(change))]
  return inFile().flatMap(({ content }, index) => (before[index] === after[index] ? [] : [content.id.split('.')[1] ?? 'basis']))
}

describe('the parts of a file', () => {
  test('are the rule and each variant, and any other entry is its file', () => {
    expect(inFile().map(({ kind, content, state }) => [kind, content.id, content.title, state])).toEqual([
      ['rule', 'refund-by-country', 'Which refund needs a person?', 'approved'], ['variant', 'refund-by-country.austria', 'Austria', 'approved'],
      ['variant', 'refund-by-country.switzerland', 'Switzerland and Liechtenstein', 'approved'], ['variant', 'refund-by-country.france', 'France', 'approved'],
    ])
    expect([...ENTRY_KINDS].filter((kind) => !(FILE_KINDS as readonly string[]).includes(kind))).toEqual(['variant'])
    expect([fileEntryOf({ kind: 'variant', id: 'refund.austria' }), fileEntryOf({ kind: 'rule', id: 'refund' }), fileEntryOf({ kind: 'action', id: 'pay' })]).toEqual([{ kind: 'rule', id: 'refund' }, { kind: 'rule', id: 'refund' }, { kind: 'action', id: 'pay' }])
    const object = { id: 'invoice', title: 'Invoice', state: 'draft', table: { variants: { by: 'x', of: [{ id: 'a' }] } } }
    expect(entriesInFile('object', object)).toEqual([{ kind: 'object', content: { id: 'invoice', title: 'Invoice', table: object.table }, state: 'draft', approved: undefined }])
  })

  test('that nobody can tell apart are one entry: whoever approves it has all of it before them', () => {
    for (const change of [(of: JsonGroup[]) => { of[1]!.id = 'austria' }, (of: JsonGroup[]) => { of[1]!.id = 5 }, (of: JsonGroup[]) => { of[1] = null as never }, (of: JsonGroup[]) => { of[1]!.id = 'a.b' }, (of: JsonGroup[]) => { of.length = 0 }]) {
      const parts = inFile(other((file) => change(file.table.variants.of)))
      expect(parts.map(({ kind }) => kind)).toEqual(['rule'])
    }
  })

  test('come together to the same file again, whichever of them changed', () => {
    const all = entries()
    expect(wholeRule(all[0]!.content, (id) => all.find(({ content }) => content.id === id))).toEqual(other((file) => { for (const one of [file as JsonGroup, ...file.table.variants.of]) { one.state = 'draft'; delete one.approved }; delete (file as JsonGroup).state }))
    // of a rule without variants, the very same entry: nothing is made anew
    const plain = newEntry('rule', { id: 'plain', title: 'Plain', table: { rows: [] } }, LENA, AT)
    expect(withWholeRules([plain]).get(plain)).toBe(plain)
  })
})

describe('an approval is about one part', () => {
  test('a changed cell of the basis is no news for a variant, and the other way round', async () => {
    expect(await changedBy((file) => { (file.table.rows[0]!.when as { amount: JsonGroup }).amount.at_most = '400.00' })).toEqual(['basis'])
    expect(await changedBy((file) => { file.table.variants.of[0]!.note = 'Another one' })).toEqual(['austria'])
    expect(await changedBy((file) => { file.table.variants.of[2]!.state = 'draft' })).toEqual([])
  })
  test('for whom a variant holds, its name and who approves it are a matter of both', async () => {
    expect(await changedBy((file) => { file.table.variants.of[2]!.values = ['FR', 'MC'] })).toEqual(['basis', 'france'])
    expect(await changedBy((file) => { file.table.variants.of[2]!.title = 'Everybody' })).toEqual(['basis', 'france'])
    expect(await changedBy((file) => { file.table.variants.of[2]!.owner = 'person:tom@acme.test' })).toEqual(['basis', 'france'])
    expect(await changedBy((file) => { file.table.variants.by = 'reason' })).toEqual(['basis', 'austria', 'switzerland', 'france'])
  })
  test('another owner of the rule is one for the variants that name nobody, and no change of what they say', async () => {
    expect(await changedBy((file) => { file.owner = 'role:board' })).toEqual(['basis'])
    const [, austria, switzerland] = entries()
    expect([austria!.content.owner, austria!.content.owner_of_rule, switzerland!.content.owner, switzerland!.content.owner_of_rule]).toEqual(['role:austria-head', undefined, 'role:finance-head', true])
    expect(contentText(switzerland!.content)).not.toContain('role:finance-head')
    expect(contentText(austria!.content)).toContain('role:austria-head')
  })

  test('each needs its own person, and none of them needs a source beside the one of its rule', async () => {
    const [, austria, switzerland] = entries()
    const yes = async (entry: MapEntry, by: typeof LENA) => approve(entry, { by, at: AT, today: TODAY, seen: await entryDigest(entry) })
    expect(await yes(austria!, LENA)).toMatchObject({ ok: false, code: 'not_the_owner' })
    expect(await yes(austria!, withRole(TOM))).toMatchObject({ ok: true, entry: { state: 'approved' } })
    expect(switzerland!.content.source).toBeUndefined()
    expect(await yes(switzerland!, LENA)).toMatchObject({ ok: true })
    // any other entry without a source is refused as before
    expect(await yes(newEntry('rule', { id: 'x', title: 'X', owner: 'role:finance-head', valid: { from: '2027-01-01', until: null } }, LENA, AT), LENA)).toMatchObject({ ok: false, code: 'no_source' })
  })
})

describe('how a variant is looked at', () => {
  test('alone, when its table is about money, also when it names no amount itself', () => {
    const [basis, austria, , france] = entries()
    expect([basis, austria, france].map((entry) => [aloneBecause(entry!), riskOf(entry!)])).toEqual([['money', 'high'], ['money', 'high'], ['money', 'high']])
    const { ofMoney: _of, ...plain } = france!
    expect(aloneBecause(plain)).toBeNull()
    expect(riskOf(plain)).toBe(riskOf(newEntry('rule', { id: 'a', title: 'A', table: { rows: [] } }, LENA, AT)))
  })
  test('beside its rule, which it names', () => {
    expect(REFERENCES.variant).toEqual([['rule', 'rule']])
    expect(entries().slice(1).map(({ content }) => content.rule)).toEqual(['refund-by-country', 'refund-by-country', 'refund-by-country'])
  })
})

describe('the file after a decision', () => {
  const nobody = () => undefined
  test('has this part as somebody decided, and everything else as it stood', async () => {
    const [, austria] = entries()
    const yes = await approved(austria!, withRole(LENA))
    const draft = other((file) => { for (const one of [file as JsonGroup, ...file.table.variants.of]) { one.state = 'draft'; delete one.approved } })
    const written = ruleFileWith(draft, [yes], nobody)!
    expect([written.state, ...variantsOf(written).map(({ state }) => state)]).toEqual(['draft', 'approved', 'draft', 'draft'])
    expect(variantsOf(written)[0]!.approved).toMatchObject({ by: 'person:lena@acme.test' })
    expect({ ...written, table: null }).toEqual({ ...draft, table: null })
    // a draft says nothing about who approved the words of before
    expect(variantOfEntry({ content: yes.content, state: 'draft', approved: yes.approved! })).not.toHaveProperty('approved')
    expect(withState({ content: yes.content, state: 'draft', approved: yes.approved! })).not.toHaveProperty('approved')
    expect(withState({ content: yes.content, state: 'outdated', approved: yes.approved! })).toHaveProperty('approved')
  })
  test('has a variant that comes back with an older basis, approved or as a draft', async () => {
    const all = entries()
    const [basis, , , france] = all
    const without = ruleFileWith(null, [{ ...basis!, content: { ...basis!.content, table: { ...(basis!.content.table as object), variants: { by: 'customer.region', of: [] } } } }], nobody)
    expect(without).not.toBeNull()
    const file = other((one) => { one.table.variants.of.pop() })
    const inUse = { content: france!.content, approved: (await approved(france!)).approved! }
    const back = ruleFileWith(file, [basis!], (id) => (id.endsWith('france') ? { ...france!, inUse } : undefined))!
    expect(variantsOf(back).map(({ id, state }) => [id, state])).toEqual([['austria', 'approved'], ['switzerland', 'approved'], ['france', 'approved']])
    expect(variantsOf(ruleFileWith(file, [basis!], (id) => named(all, id))!)[2]).toMatchObject({ id: 'france', state: 'draft', without: ['other-reasons'] })
  })
  test('is none for a variant whose rule has no file yet', () => {
    expect(ruleFileWith(null, [entries()[1]!], nobody)).toBeNull()
  })
})

test('a table that is read again in a document keeps the variants that people wrote', async () => {
  const [basis] = entries()
  const source = { kind: 'document' as const, ref: 'refunds.xlsx', place: 'sheet 1' }
  const { variants: _variants, ...table } = basis!.content.table as { variants: unknown; rows: JsonGroup[] }
  const found = { ...basis!.content, source, table: { ...table, rows: table.rows.slice(0, 2) } }
  const { map } = await mergeDrafts({ entries: [basis!], removed: [] }, [{ kind: 'rule', content: found }], FINDER, LATER)
  // what a person wrote stays, and what was found stands beside it until somebody takes it
  const { proposals = [], content } = map.entries[0]!
  expect(content).toEqual(basis!.content)
  const { table: now } = takeProposal(map.entries[0]!, proposals[0]!.digest, LENA, LATER)!.content as unknown as { table: { rows: unknown[]; variants: unknown } }
  expect(now.rows).toHaveLength(2)
  expect(now.variants).toEqual((basis!.content.table as { variants: unknown }).variants)
  // and the same table as before is nothing new
  const { report } = await mergeDrafts({ entries: [basis!], removed: [] }, [{ kind: 'rule', content: { ...found, table } }], FINDER, LATER)
  expect(report.unchanged).toHaveLength(1)
})

const CASES: PastFile = { kind: 'csv', characters: 'utf-8', separator: ',', unusable: [], columns: ['amount', 'reason', 'region'], rows: [['300.00', 'broken', 'AT'], ['400.00', 'broken', 'AT'], ['400.00', 'broken', 'DE'], ['40.00', 'too late', 'CH'], ['9.00', 'too late', 'FR']].map((cells, index) => ({ place: index + 2, cells })) }
test('the checks try the whole table, and each variant on the cases that it decides', async () => {
  const all = entries()
  const looks = await checkMap({ map: { entries: all, removed: [] }, databases: new Map(), cases: CASES, today: TODAY })
  expect([...looks.keys()].sort()).toEqual(['rule/refund-by-country', 'variant/refund-by-country.austria', 'variant/refund-by-country.france', 'variant/refund-by-country.switzerland'])
  for (const look of looks.values()) expect(look.results.filter(({ outcome }) => outcome === 'failed')).toEqual([])
  // a mistake in one variant is one of this variant, and of the table that cannot be worked out with it
  const wrong = entries(other((file) => { file.table.variants.of[0]!.cells = { gone: { then: { decision: 'pay' } } } }))
  const found = await checkMap({ map: { entries: wrong, removed: [] }, databases: new Map(), cases: CASES, today: TODAY })
  expect(found.get('variant/refund-by-country.austria')!.results.some(({ outcome, note }) => outcome === 'failed' && note?.includes('gone'))).toBe(true)
})

