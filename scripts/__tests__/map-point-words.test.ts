/**
 * What the programs write beside a draft of the company map ("Is this what your company means by …?") is kept in English and read in the language of the app: `SAYS` of
 * packages/shared/src/databases/point-words.ts knows each sentence. A sentence that somebody writes anew would be read in English by a company in Japan, and nobody would notice.
 * So: each sentence of the list is still written somewhere, each sort of point has its sentences there, and what the programs say about some made-up drafts is known whole.
 */
import { expect, test } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { BusinessObject, MapThing } from '@nexgile/agent-spec/schema'
import { COMPANY_MAP_LIMITS } from '@nexgile/platform-client'
import { pointSaid, SAYS } from '@nexgile/shared/databases/point-words'
import { sayAgainst, sayFor } from '../../packages/agent-ontology/src/across/say-proposal.ts'
import { numberToFind, type NumberToPut } from '../../packages/agent-ontology/src/drafting/numbers/find.ts'
import { rowsToFind, thingToFind } from '../../packages/agent-ontology/src/drafting/numbers/rows.ts'
import type { Find } from '../../packages/agent-ontology/src/entry/merge.ts'
import { sourceChanges, type SourceTable } from '../../packages/agent-ontology/src/evidence/index.ts'
import { NOTES, type NoteCode } from '../../packages/agent-ontology/src/from-models/why.ts'
import { paperChange } from '../../apps/platform-api/src/company-map/papers/changes/judge.ts'
import { reasonOf } from '../../apps/platform-api/src/company-map/watch/judge.ts'
import { accessTo } from '../../apps/platform-api/src/data-connections/rows-of-person.ts'
import { PARTNERS_GONE } from '../../apps/platform-api/src/company-map/watch/partners.ts'

const ROOT = resolve(import.meta.dir, '../..')
/** Who writes a point beside an entry of the company map. The others (services, rules out of a document) write for a project of Studio, which is English until its turn (docs/translations.md). */
const WRITERS = ['packages/agent-ontology/src/{across,columns,drafting,from-models,from-sql,papers,sayings}/**/*.ts', 'packages/agent-ontology/src/checks/say.ts', 'packages/agent-ontology/src/evidence/{source,change,database}.ts', 'apps/platform-api/src/company-map/**/*.ts', 'apps/platform-api/src/data-connections/*.ts']
const code = WRITERS.flatMap((glob) => [...new Glob(glob).scanSync({ cwd: ROOT })]).filter((path) => !/__tests__|\.integration\./.test(path)).map((path) => ({ path, text: readFileSync(join(ROOT, path), 'utf8') }))
const everything = code.map(({ text }) => text).join('\n')

/** Whether the words stand in the code one after the other, in a few pieces at most: `One column holds` and `3 columns hold` go on with the same words there. */
function isWritten(words: readonly string[]): boolean {
  if (words.length === 0) return true
  for (let most = words.length; most > 0; most--) {
    const piece = words.slice(0, most).join(' ')
    if (everything.includes(most === 1 && piece.length > 1 ? `'${piece}'` : piece)) return most === words.length || isWritten(words.slice(most))
  }
  return false
}
test('each sentence that the list knows is still written somewhere', () => {
  const pieces = (says: string): string[][] => says.split(/\{[^}]+\}|\[[^\]]+\]|"/).map((piece) => piece.trim().replace(/[.?:,]$/, '').split(' ').filter(Boolean))
  expect(Object.entries(SAYS).flatMap(([key, says]) => pieces(says).filter((words) => words.length > 1 && !isWritten(words)).map((words) => `${key}: ${words.join(' ')}`))).toEqual([])
})

/** The sorts of points whose sentences the list has. A new one: write its sentences into `SAYS`, its texts into en.json, and it here. */
const SORTS = [
  'agents_may', 'chosen_limit', 'clock_unsaid', 'closed_in_one', 'counted_key', 'fields_left_out', 'guessed_link', 'guessed_number', 'guessed_rows', 'in_cents', 'inside', 'kept_in', 'known_answer', 'leading_part', 'leads_kept', 'left_condition', 'link_of_model', 'looks_past', 'looks_the_same',
  'masked', 'maybe_copy', 'new_words', 'no_key', 'no_name', 'no_shape', 'no_such_state', 'not_connected', 'not_joined', 'not_tried', 'not_unique', 'number_or_order', 'open_rows', 'orders', 'other_column', 'other_key', 'rate', 'rows_of_roles', 'same_id', 'same_name',
  'same_thing', 'seen_in_documents', 'some_rows_only', 'speaks_against', 'tax', 'thing_of_one', 'thing_of_rows', 'time_zone', 'two_meanings', 'two_targets', 'unit', 'unreadable', 'waits_for_table', 'who_counts', 'written_days',
]
test('each sort of point is in the list', () => {
  const found = [...everything.matchAll(/(?:kind: '(?:guess|question|warning)'(?: as const)?|(?:questions\.push\(|question: |OpenQuestion => \()\{)[^{}\n]*?\bcode: '([a-z_]+)'/g)].map(([, one]) => one!)
  expect([...new Set(found)].filter((one) => one !== 'question').sort()).toEqual([...SORTS].sort())
})

const at = '2026-12-01T00:00:00Z'
const object = { id: 'orders', title: '受注', table: 'shop.orders', fields: { no: { type: 'string', title: '番号' }, firm: { type: 'string', title: '会社' } }, questions: { connection: 'erp', rows: [] } } as unknown as BusinessObject
const thing = { id: 'order', title: '注文', in: {} } as unknown as MapThing
const number: NumberToPut = { title: '売上', said: { object: 'orders', formula: 'sum(amount)' } as unknown as NumberToPut['said'], instead: null, notes: [], places: [{ place: { id: 'view 1', kind: 'view', name: 'shop.v_turnover', connection: 'erp' }, column: 'total' }], tried: 'Over all rows it gives the same as there.', at }
const by = { model: 'deepseek', prompt: 'x/1', leftOut: ['country = "JP"'], nowhere: [{ value: 'キャンセル', column: '状態' }], answers: [{ question: 'Since when?', answer: '90 days' }] }
const known = ({ open }: Find) => { for (const { text, reason } of open ?? []) for (const one of [text, reason]) if (one !== undefined) expect([one, pointSaid(one, 'ja', (key) => key) !== null]).toEqual([one, true]) }

test('what the programs say about a number is known whole', () => {
  known(numberToFind(number))
  known(numberToFind({ ...number, by, waitsFor: ['受注', '返品'], instead: { from: 'amount_eur', to: 'amount' }, tried: 'It was worked out, and not compared: nobody counts it anywhere yet.' } as NumberToPut))
  const places = (['paper', 'table', 'procedure', 'answer', 'question'] as const).map((kind) => ({ place: { id: `${kind} 1a2b`, kind, name: kind === 'answer' || kind === 'question' ? null : 'shop.x', connection: 'erp' }, column: '金額' }))
  known(numberToFind({ ...number, places } as unknown as NumberToPut))
  known(numberToFind({ ...number, by, places } as unknown as NumberToPut))
  for (const code of Object.keys(NOTES) as NoteCode[]) known(numberToFind({ ...number, notes: [{ code, name: '"金額"' }] }))
})
test('what the programs say about the rows of a thing is known whole', () => {
  known(thingToFind(thing, object, { numbers: ['売上'], at }))
  known(thingToFind(thing, object, { numbers: ['a', 'b', 'c', 'd', 'e'], at }))
  for (const rows of [{ kind: 'moved', field: 'firm' }, { kind: 'newest', key: 'no', by: 'firm' }]) known(rowsToFind({ thing, rows: rows as never, isNew: true }, null, object, { model: 'deepseek', at }))
})
test('what the programs say for and against two tables of two systems is known whole', () => {
  const names = { left: '顧客 of 販売管理', right: 'customers of Shop' }
  const signs: Parameters<typeof sayFor>[0][] = [{ sign: 'names' }, { sign: 'key_names' }, { sign: 'columns' }, { sign: 'keys', share: 0.999 }, { sign: 'keys', share: 0.5 }, { sign: 'rows', fields: 1 } as never, { sign: 'rows', fields: 3 } as never]
  const against: Parameters<typeof sayAgainst>[0][] = [
    { sign: 'by_chance', share: 0.004 }, { sign: 'few_keys', keys: 1 }, { sign: 'many_alone', share: 0.3 }, { sign: 'other_rows' }, { sign: 'not_compared' }, { sign: 'fields_differ', fields: [{ left: '名', right: 'name' }, { left: '市', right: 'city' }] }, { sign: 'other_names' },
    { sign: 'name_warns', side: 'left', word: 'old' }, { sign: 'not_looked_after', side: 'left', since: '2024-01-31' }, { sign: 'maybe_a_view_of_it', side: 'right' }, { sign: 'belongs_to', side: 'left', table: 'firms' }, { sign: 'names_another', side: 'left', column: '受注番号' },
    { sign: 'model_says_no' }, { sign: 'model_not_sure' }, { sign: 'model_prefers', table: 'firms' }, { sign: 'only_a_part', side: 'left' },
  ] as never
  for (const text of [...signs.map((one) => sayFor(one, names)), ...against.map((one) => sayAgainst(one, names))]) expect([text, pointSaid(text, 'ja', (key) => key) !== null]).toEqual([text, true])
})
test('why the daily look stops an entry is known whole, also when more changed than fits', () => {
  const was = { no: 'int', name: 'nvarchar(35)', day: 'timestamp with time zone', open: 'boolean', amount: 'decimal(13,2)', own: 'our_type', parts: 'text[]', picture: 'bytea', from: 'date', at: 'time' }
  const source = (columns: Record<string, string>, more: Partial<SourceTable> = {}) => ({ engine: 'postgresql' as const, tables: [{ schema: 'shop', name: '受注', kind: 'table' as const, columns: Object.entries(columns).map(([name, type]) => ({ name, type })), ...more }] })
  const need = (columns: string[]) => ({ kind: 'database', ref: 'erp', query: null, tables: [{ table: 'shop.受注', columns: columns.map((name) => ({ name, where: name })) }] }) as unknown as Parameters<typeof sourceChanges>[0]
  const facts = (from: Record<string, string>, to: ReturnType<typeof source>) => sourceChanges(need(Object.keys(from)), source(from), to, 'object/orders').map(({ fact }) => fact)
  const all = Object.keys(was).flatMap((name) => [
    ...facts({ [name]: was[name as keyof typeof was] }, source({ other: 'int' })),
    ...facts({ [name]: was[name as keyof typeof was] }, source({ other: 'int' }, { others: [name] })),
    ...Object.values(was).flatMap((type) => facts({ [name]: was[name as keyof typeof was] }, source({ [name]: type }))),
  ])
  all.push(...facts({ day: 'timestamp with time zone' }, source({ day: 'timestamp without time zone' })), ...facts({ state: "enum('open','new','void')" }, source({ state: "enum('open')" })))
  for (const kind of ['table', 'view'] as const) all.push(...sourceChanges(need(['no']), source({ no: 'int' }, { kind }), { engine: 'postgresql', tables: [] }, 'object/orders').map(({ fact }) => fact))
  const starts = new Set(all.map((fact) => fact.replace(/"[^"]+"/g, '"…"')))
  expect(starts.size).toBeGreaterThan(12)
  all.push(PARTNERS_GONE, ...(['words', 'around', 'gone', 'deleted', 'replaced', 'ended'] as const).map((code) => paperChange(code, 'x').fact))
  for (const fact of all) expect([fact, pointSaid(fact, 'ja', (key) => key) !== null]).toEqual([fact, true])
  const many = Array.from({ length: 4_000 }, (_, at) => ({ fact: `The column "F${at}" of the table "dbo.WIDE" is gone.` }))
  const reason = reasonOf(many)
  expect(reason.length).toBeLessThanOrEqual(COMPANY_MAP_LIMITS.note)
  expect(reason).toEndWith(`of the table "dbo.WIDE" is gone. And ${4_000 - reason.split(' is gone.').length + 1} more like that.`)
  expect(pointSaid(reason, 'ja', (key) => key)).not.toBeNull()
  expect([reasonOf([]), reasonOf([...many.slice(0, 2), ...many.slice(0, 2)]), reasonOf([{ fact: 'x'.repeat(9_000) }, many[0]!]).length]).toEqual(['', `${many[0]!.fact} ${many[1]!.fact}`, COMPANY_MAP_LIMITS.note])
})

test('why somebody may see no row of a table is known whole', () => {
  const orders = { schema: 'sales', name: 'orders', columns: [{ name: 'region', type: 'text' }] }
  const rules = (is: 'address' | 'groups' | 'field', column = 'region') => ({ by: 'person' as const, tables: [{ schema: 'sales', name: 'orders', is, column, field: is === 'field' ? 'Region' : null }] }) as unknown as Parameters<typeof accessTo>[0]
  const nobody = { address: null, groups: [], groupIds: [], fields: {} } as unknown as NonNullable<Parameters<typeof accessTo>[2]['facts']>
  const said = [
    accessTo({ ...rules('address'), tables: [] } as never, orders, { facts: nobody, manages: false }),
    accessTo(rules('field', 'gone'), orders, { facts: nobody, manages: false }),
    accessTo(rules('field'), orders, { facts: null, manages: false } as never),
    accessTo(rules('field'), orders, { facts: nobody, manages: false, readers: [{ facts: nobody, manages: false }] } as never),
    ...(['address', 'groups', 'field'] as const).map((is) => accessTo(rules(is), orders, { facts: nobody, manages: false })),
  ].map((access) => ('message' in access ? access.message : 'sees some'))
  expect(new Set(said).size).toBe(7)
  for (const one of said) expect([one, pointSaid(one, 'ja', (key) => key) !== null]).toEqual([one, true])
})
