/** Where the check of a thing draws its lines, with made-up sources. Real databases answer it in packages/agent-runtime/src/ontology-checks (`key-sql-tests.ts`). */
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import { describe, expect, test } from 'bun:test'
import type { EntryContent, MapEntry } from '../../entry/index.ts'
import { ROWS } from '../../from-sql/limits.ts'
import { ConnectionLost } from '../../from-sql/index.ts'
import { memoryDatabase, table } from '../../from-sql/__tests__/memory-database.ts'
import { keyBy, type RawKey } from '../../across/index.ts'
import type { CommonKeyQuestions } from '../common-keys.ts'
import { checkMap, sourcesOfThing, type Answer, type Found, type DatabaseToCheck, type RowQuestions } from '../index.ts'

interface Source { keys: RawKey[]; empty?: number; isKey?: boolean; kind?: string; personal?: boolean; why?: 'too_slow' | 'no_right'; gone?: true; asked?: string[][]; most?: number; notSql?: true; /** What stands in `new_no` of a row, by its key. */ moved?: Record<string, string>; movedKind?: string }
const no = async (): Promise<never> => { throw new Error('No other question is asked.') }
/** A source that answers as `keyQuestions` of a database does. */
function keysOf({ keys, moved = {}, empty = 0, isKey = true, why, gone, asked, most: fewest }: Source): CommonKeyQuestions {
  const say = async <T>(value: T): Promise<Answer<T>> => { if (gone) throw new ConnectionLost('The server is not there.'); return why ? { ok: false, why } : { ok: true, value } }
  return {
    ...(fewest !== undefined && { most: fewest }),
    count: () => say({ rows: keys.length + empty, empty, long: 0, keys: keys.length, isKey }),
    keys: ({ columns }, most) => { const all = columns.includes('new_no') ? keys.flatMap((key): RawKey[] => (moved[key[0]!] === undefined ? [] : [[...key, moved[key[0]!]!]])) : keys; return say({ keys: all.slice(0, most).map((key) => ({ key, rows: 1 })), all: all.length <= most }) },
    look: (_, most) => say(keys.slice(0, most)),
    rows: no,
    newest: no,
    joined: (_, rule) => { const made = keys.flatMap((key) => keyBy(rule, key) ?? []); return say({ rows: made.length, same: made.length - new Set(made).size }) },
    have: ({ fields, reading, moved: at }, wanted) => { asked?.push([...wanted]); const make = commonKeyMaker(fields.map(({ field }) => field), reading); const all = new Set(keys.map((key) => (at && moved[key[0]!] !== undefined ? make([moved[key[0]!]!]) : null) ?? make(key))); return say(new Set(wanted.filter((key) => all.has(key)))) },
  }
}
const papers = { state: 'draft' as const, writtenBy: { kind: 'program' as const, name: 'test' }, writtenAt: '2027-01-01T00:00:00Z' }
const numbers = (from: number, count: number): RawKey[] => Array.from({ length: count }, (_, at) => [String(from + at)])

/** Looks at a thing with these parts. `rules`: what stands beside the key of a part. */
async function look(sources: Record<string, Source>, rules: Record<string, object> = {}, more: object = {}, options: { examples?: boolean; leftOut?: string[] } = {}) {
  const columns = (source: Source) => (source.keys[0] ?? ['']).map((_, at) => `k${at}`)
  const objects = Object.entries(sources).map(([name, source]): MapEntry => ({
    ...papers, kind: 'object',
    content: { id: `of-${name}`, title: `Of ${name}`, table: `public.${name}`, key: columns(source), fields: { ...Object.fromEntries(columns(source).map((field) => [field, { type: 'string', ...(source.kind === 'moment' ? { format: 'date-time' } : {}), ...(source.personal ? { personal: true } : {}) }])), ...(source.moved && { new_no: { type: 'string', nullable: true, ...(source.personal && { personal: true }) } }) }, source: { kind: 'database', ref: name } } as EntryContent,
  }))
  const parts = Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, { object: `of-${name}`, key: columns(source).length === 1 ? 'k0' : columns(source), ...rules[name] }]))
  const thing: MapEntry = { ...papers, kind: 'thing', content: { id: 'customer', title: 'Customer', source: { kind: 'person', ref: 'person:mia@acme.test' }, in: parts, leading: Object.keys(sources)[0], ...more } as EntryContent }
  const databases = new Map(Object.entries(sources).filter(([name]) => !options.leftOut?.includes(name)).map(([name, source]): [string, DatabaseToCheck] => {
    const rows: RowQuestions = { fill: no, twice: no, partners: no, number: no, ...(source.notSql ? {} : { keys: keysOf(source) }) }
    return [name, { reader: memoryDatabase([table(`public.${name}`, { ...Object.fromEntries(columns(source).map((column) => [column, source.kind ?? 'text'])), ...(source.moved && { new_no: source.movedKind ?? 'text' }) })]), rows }]
  }))
  const { results, thing: counted, found } = (await checkMap({ map: { entries: [...objects, thing], removed: [] }, databases, today: '2027-01-02', only: ({ kind }) => kind === 'thing', ...(options.examples === undefined ? {} : { examples: options.examples }) })).get('thing/customer')!
  return { ...Object.fromEntries(results.map(({ name, outcome, note }) => [name, note === undefined ? outcome : `${outcome}: ${note}`])), numbers: counted, found } as Record<string, string> & { found: Found[]; numbers: NonNullable<typeof counted> }
}

test('two keys that become one: never in the part that leads, and a few of them in another one', async () => {
  const twice = [...numbers(100, 98), ['7'], ['007']] as RawKey[]
  const off = { crm: { zeros: 'none' }, erp: { zeros: 'none' } }
  expect((await look({ crm: { keys: twice }, erp: { keys: numbers(100, 98) } }, off))['common key']).toBe(
    'failed: In "crm", the rule makes 2 of 100 keys the same as another one: "007" and "7" both become "7". Each of them has a row of its own there. If two of them are not one and the same, the rule is the wrong one.',
  )
  expect((await look({ erp: { keys: numbers(7, 191) }, crm: { keys: twice } }, off))['common key']).toStartWith('passed: In "crm", the rule makes 2 of 100 keys')
  // more than one in ten is no list that somebody typed
  const many = (n: number) => [...numbers(1000, 100 - 2 * n), ...numbers(10, n), ...numbers(10, n).map(([key]) => [`0${key}`])] as RawKey[]
  expect((await look({ erp: { keys: numbers(1, 2000) }, crm: { keys: many(5) } }, off))['common key']).toStartWith('passed')
  expect((await look({ erp: { keys: numbers(1, 2000) }, crm: { keys: many(6) } }, off))['common key']).toStartWith('failed: In "crm", the rule makes 12 of 100 keys')
  // a key that stands in several rows is no customer of its own
  expect((await look({ crm: { keys: twice, isKey: false }, erp: { keys: numbers(100, 98) } }, off))['common key']).toBe('passed: In "crm", the rule makes 2 of 100 keys the same as another one: "007" and "7" both become "7".')
})

test('a rule that leaves nothing of a key, and rows without one', async () => {
  const words = (n: number) => [...numbers(1, 100 - n), ...Array.from({ length: n }, (_, at) => [`no number ${'x'.repeat(at)}`])] as RawKey[]
  const digits = { support: { only: 'digits' } }
  expect((await look({ crm: { keys: numbers(1, 100) }, support: { keys: words(10) } }, digits))['common key']).toStartWith('passed: In "support", the rule leaves nothing of 10 of 100 keys, such as "no number ", "no number x"')
  expect((await look({ crm: { keys: numbers(1, 100) }, support: { keys: words(11) } }, digits))['common key']).toStartWith('failed')
  expect((await look({ crm: { keys: numbers(1, 3), empty: 1 } }))['common key']).toBe('passed: In "crm", 1 of 4 rows has no key. Such a row belongs to nobody in an answer.')
  expect((await look({ crm: { keys: [], empty: 4 } }))['common key']).toBe('failed: In "crm", 4 of 4 rows have no key. Such a row belongs to nobody in an answer.')
  expect((await look({ crm: { keys: [] } }))['common key']).toBe('not_run: "crm": "public.crm" has no rows, so there is nothing to look at.')
})

test('the partners: one key that is the same is enough, and none at all is a wrong rule', async () => {
  const two = (erp: RawKey[]) => look({ crm: { keys: numbers(1, 10) }, erp: { keys: erp } })
  expect((await two(numbers(1, 5))).partners).toBe('passed')
  expect((await two(numbers(10, 5))).partners).toBe('passed: 4 of 5 keys (80%) of "erp" are not in "crm", such as "11", "12", "13", "14".')
  expect((await two(numbers(10, 2))).partners).toBe('passed: 1 of 2 keys (50%) of "erp" is not in "crm", such as "11".')
  expect((await two(numbers(11, 2))).partners).toBe('failed: 2 of 2 keys (100%) of "erp" are not in "crm", such as "11", "12". Not one key is the same, so the rule or the key is the wrong one.')
  // one of two parts that meets does not hide the other one
  expect((await look({ crm: { keys: numbers(1, 10) }, erp: { keys: numbers(1, 5) }, support: { keys: numbers(50, 2) } })).partners).toStartWith('failed')
})

test('a leading part with very many keys is asked for 500 of the others, spread over all of them', async () => {
  const asked: string[][] = []
  const { partners, numbers: counted, 'common key': keys } = await look({ crm: { keys: numbers(1, ROWS + 10_000), asked }, erp: { keys: numbers(ROWS + 9_001, 2_000) } })
  expect(asked).toHaveLength(1)
  expect(asked[0]).toHaveLength(500)
  expect(asked[0]![1]).toBe(String(ROWS + 9_005))
  expect(counted.erp).toEqual({ rows: 2_000, empty: 0, keys: 2_000, lost: 0, same: 0, asked: 500, found: 250 })
  expect(partners).toStartWith('passed: 250 of 500 keys (50%) of "erp" are not in "crm"')
  expect(keys).toBe('passed: Of "crm", only 50,000 keys were looked at.')
})

test('the order of the rows changes nothing', async () => {
  const keys = [...numbers(1, 40), ['007'], ['x'], ['-'], ['0'], ['000'], ['99']] as RawKey[]
  const rules = { crm: { zeros: 'none' }, erp: { zeros: 'none', only: 'digits' } }
  const first = await look({ crm: { keys: numbers(1, 30) }, erp: { keys } }, rules)
  expect(await look({ crm: { keys: numbers(1, 30).toReversed() }, erp: { keys: keys.toReversed() } }, rules)).toEqual(first)
  expect(first.numbers.erp).toMatchObject({ keys: 46, lost: 2, same: 4 })
})

test('one part, and ten', async () => {
  const one = await look({ crm: { keys: numbers(1, 3) } })
  expect(one).toEqual({ 'common key': 'passed', found: [], numbers: { crm: { rows: 3, empty: 0, keys: 3, lost: 0, same: 0, asked: null, found: null } } } as never)
  const ten = await look(Object.fromEntries(Array.from({ length: 10 }, (_, at) => [`s${at}`, { keys: numbers(1, 3) }])))
  expect([ten['common key'], ten.partners, Object.keys(ten.numbers).length]).toEqual(['passed', 'passed', 10])
})

test('a part whose partners a match finds has its results there', async () => {
  const { partners, 'common key': keys, numbers: counted } = await look({ crm: { keys: numbers(1, 3) }, support: { keys: [['anything']] } }, { support: { match: 'client-account' } })
  expect(keys).toBe('passed: The partners of "support" are found by the match "client-account", which says itself how many that are.')
  expect(partners).toBeUndefined()
  expect(counted.support).toBeNull()
})

test('a key of two columns', async () => {
  const keys: RawKey[] = [['0000080017', '000010'], ['0000080017', '000020']]
  const parcels: RawKey[] = [['80017/10'], ['80017/30']]
  const { partners } = await look({ erp: { keys }, parcels: { keys: parcels } }, { erp: { join: '/', zeros: 'none' } })
  expect(partners).toBe('passed: 1 of 2 keys (50%) of "parcels" is not in "erp", such as "80017/30".')
})

test('what nobody could look at is no pass, and says why', async () => {
  const crm = { keys: numbers(1, 3) }
  const said = async (erp: Source, options = {}) => { const { numbers: counted, ...rest } = await look({ crm, erp }, {}, {}, options); return [rest['common key'], rest.partners, counted.erp] }
  const unseen = 'not_run: Nobody could look at "erp".'
  expect(await said({ keys: [], why: 'too_slow' })).toEqual(['not_run: "erp": The database did not answer in time.', unseen, null])
  expect(await said({ keys: [], why: 'no_right' })).toEqual(['not_run: "erp": The account may not read it.', unseen, null])
  expect(await said({ keys: [['1']], notSql: true })).toEqual(['not_run: "erp": Its keys cannot be looked at yet: it is not asked in SQL.', unseen, null])
  expect(await said({ keys: [['1']] }, { leftOut: ['erp'] })).toEqual(['not_run: "erp": Nobody said where its database is.', unseen, null])
  // the connection breaks in the middle
  const lost = await look({ crm, erp: { keys: [['1']], gone: true } })
  expect(lost['common key']).toBe('not_run: "erp": The database does not answer any more.')
  // the part that leads
  expect((await look({ crm: { keys: [], why: 'too_slow' }, erp: crm })).partners).toBe('not_run: Nobody could look at "crm", which leads.')
})

test('a part that is wrong fails, whatever the others say', async () => {
  const two = { crm: { keys: numbers(1, 3) }, erp: { keys: numbers(1, 3) } }
  const keyOf = async (rules: Record<string, object>, more = {}) => (await look(two, rules, more))['common key']
  expect(await keyOf({ erp: { key: 'k9' } })).toBe('failed: "erp": A field of its key is no field of its object any more.')
  expect(await keyOf({ erp: { key: undefined } })).toBe('failed: "erp": It does not say which field is its key.')
  expect(await keyOf({ erp: { object: 'nobody' } })).toBe('failed: "erp": Its object is not in the map.')
  expect(await keyOf({ erp: { source: 'crm' } })).toBe('failed: "erp": Its object does not say that it lies in "crm".')
  expect((await look({ crm: two.crm, erp: { keys: numbers(1, 3), kind: 'moment' } }))['common key']).toStartWith('failed: "erp": "k0" holds a time, a yes or no, or a document.')
  // a draft that says nothing yet
  expect(await keyOf({}, { in: undefined, leading: undefined })).toBe('not_run: It has no part yet.')
  expect(await keyOf({}, { in: [null, 7] })).toBe('not_run: It has no part yet.')
})

test('no key in a sentence where it is personal, or where nobody asked for it', async () => {
  const odd = { crm: { keys: numbers(4000, 3) }, erp: { keys: [['4001'], ['04001'], ['secret']] as RawKey[] } }
  const rules = { crm: { zeros: 'none' }, erp: { zeros: 'none', only: 'digits' } }
  for (const said of [await look(odd, rules, {}, { examples: false }), await look({ ...odd, erp: { ...odd.erp, personal: true } }, rules)]) {
    expect(JSON.stringify(said)).toContain('the rule makes 2 of 3 keys the same as another one.')
    expect(JSON.stringify(said)).not.toMatch(/4001|secret/)
  }
  expect(JSON.stringify(await look(odd, rules))).toMatch(/04001.*secret/)
})

test('names that JavaScript knows already, as ids, fields and parts', async () => {
  const names = ['__proto__', 'constructor', 'toString']
  const sources = Object.fromEntries(names.map((name) => [name, { keys: numbers(1, 3) }]))
  expect(sourcesOfThing({ id: 'x', title: 'x', in: JSON.parse('{"__proto__": {"object": "a"}, "constructor": {"source": "toString"}}') } as EntryContent)).toEqual(['__proto__', 'toString'])
  const { constructor, toString } = sources as Record<string, Source>
  expect((await look({ constructor: constructor!, toString: toString! } as never)).partners).toBe('passed')
})

test('of a very large part only some keys are looked at, and the database counts for all of them whether two become one', async () => {
  const off = { crm: { zeros: 'none' }, erp: { zeros: 'none' } }
  const crm = numbers(1_000_000, ROWS + 500)
  const last = crm.at(-1)![0]!
  expect((await look({ crm: { keys: crm }, erp: { keys: numbers(1_000_000, 100) } }, off))['common key']).toStartWith('passed')
  const { numbers: counted, ...said } = await look({ crm: { keys: [...crm, [`0${last}`]] }, erp: { keys: numbers(1_000_000, 100) } }, off)
  expect(said['common key']).toStartWith(`failed: In "crm", the rule makes 1 key the same as another one, of all ${(ROWS + 501).toLocaleString('en-US')}. Each of them has a row of its own there.`)
  expect(said['common key']).not.toContain(last)
  expect(counted.crm!.same).toBe(1)
})

test('one source that is away says so, and the others are looked at all the same', async () => {
  const said = await look({ crm: { keys: numbers(1, 200) }, erp: { keys: numbers(1, 180), gone: true }, support: { keys: numbers(1, 60) } })
  expect(said['common key']).toBe('not_run: "erp": The database does not answer any more.')
  expect(said.partners).toBe('not_run: Nobody could look at "erp".')
  expect(said.numbers).toMatchObject({ crm: { keys: 200 }, erp: null, support: { asked: 60, found: 60 } })
})

test('the share of the keys that find a partner, for whoever counts them again (CMP-8)', async () => {
  const at = (source: string, columns = ['k0']) => ({ source, table: { schema: 'public', name: source }, columns })
  const two = async (erp: RawKey[], rules = {}) => (await look({ crm: { keys: numbers(1, 200) }, erp: { keys: erp } }, rules)).found
  expect(await two(numbers(101, 200))).toEqual([{ part: 'erp', from: at('erp'), to: at('crm'), keys: 200, share: 0.5 }])
  expect(await two(numbers(1, 200))).toMatchObject([{ share: 1 }])
  expect(await two(numbers(900, 50))).toMatchObject([{ keys: 50, share: 0 }])
  // a key of which the rule leaves nothing finds nobody, and it is no key less that was looked at
  const words = Array.from({ length: 50 }, (_, n): RawKey => [`no number ${'x'.repeat(n)}`])
  expect(await two([...numbers(1, 50), ...words], { erp: { only: 'digits' } })).toMatchObject([{ keys: 100, share: 0.5 }])
  expect(await two(words, { erp: { only: 'digits' } })).toMatchObject([{ keys: 50, share: 0 }])
  // whoever could not be looked at is not in it, and without the part that leads nobody is
  expect((await look({ crm: { keys: numbers(1, 10) }, erp: { keys: numbers(1, 10), gone: true }, shop: { keys: numbers(1, 5) } })).found).toMatchObject([{ part: 'shop', share: 1 }])
  expect((await look({ crm: { keys: numbers(1, 10), gone: true }, erp: { keys: numbers(1, 10) } })).found).toEqual([])
  expect((await look({ crm: { keys: numbers(1, 10) }, erp: { keys: [] } })).found).toEqual([])
  expect((await look({ crm: { keys: [['DE', '1'], ['AT', '2']] }, erp: { keys: [['DE', '1'], ['AT', '3']] } })).found).toEqual([{ part: 'erp', from: at('erp', ['k0', 'k1']), to: at('crm', ['k0', 'k1']), keys: 2, share: 0.5 }])
})

test('a source that gives few rows in one answer is asked for so many keys at most', async () => {
  const asked: string[][] = []
  const { found } = await look({ crm: { keys: numbers(1, ROWS + 10), asked, most: 100 }, erp: { keys: numbers(1, 1_000) } })
  expect(asked.map((keys) => keys.length)).toEqual([100])
  expect(found).toMatchObject([{ part: 'erp', keys: 1_000, share: 1 }])
})

describe('rows that got a new number', () => {
  const MOVED = { crm: { moved_to: 'new_no', zeros: 'none' }, erp: { moved_to: 'new_no', zeros: 'none' } }
  test('count under the new one: no finding, and the other parts find it there and not under the old one', async () => {
    const crm = { keys: numbers(1, 20), moved: { 19: '007', 20: '7' } }
    const { 'common key': keys, partners, numbers: counted } = await look({ crm, erp: { keys: [['7'], ['19'], ['20'], ['3']] } }, { crm: MOVED.crm })
    expect({ keys, partners }).toEqual({ keys: 'passed', partners: 'passed: 2 of 4 keys (50%) of "erp" are not in "crm", such as "19", "20".' })
    expect(counted.crm).toMatchObject({ rows: 20, keys: 20, same: 0 })
  })
  test('of another part are looked for under the new number', async () => {
    const { partners, numbers: counted } = await look({ crm: { keys: numbers(1, 5) }, erp: { keys: [['1'], ['900'], ['901']], moved: { 900: '5', 901: '0004' } } }, { erp: MOVED.erp })
    expect(partners).toBe('passed')
    expect(counted.erp).toMatchObject({ asked: 3, found: 3 })
  })
  test('to a number that no row has, or to a row that moved itself: each is said, and a few are no mistake', async () => {
    const moved = Object.fromEntries(Array.from({ length: 18 }, (_, at) => [String(50 + at), String(1 + at)]))
    const all = { ...moved, 70: '999', 71: '50' }
    expect((await look({ crm: { keys: numbers(1, 80), moved: all } }, { crm: MOVED.crm }))['common key']).toBe([
      'passed: In "crm", 1 of 20 new numbers in "new_no" is that of no row, such as "999". Either that row was deleted, or the number is wrong.',
      'In "crm", 1 of 20 new numbers in "new_no" is that of a row that got a new number itself, such as "50". A new number is followed once, so the first row has to name the last one.',
    ].join(' '))
    // three of 21 are more than one in ten, so this is another field
    expect((await look({ crm: { keys: numbers(1, 80), moved: { ...all, 72: '998' } } }, { crm: MOVED.crm }))['common key']).toStartWith('failed: In "crm", 2 of 21 new numbers in "new_no" are those of no row, such as "998", "999".')
  })
  test('a row that names itself, or nothing at all, has not moved', async () => {
    const { 'common key': keys, partners } = await look({ crm: { keys: numbers(1, 5), moved: { 2: '002', 3: ' ' } }, erp: { keys: numbers(1, 5) } }, { crm: MOVED.crm })
    expect({ keys, partners }).toEqual({ keys: 'passed', partners: 'passed' })
  })
  test('a system that writes zeros for nothing would make one customer of all rows, and that is a mistake', async () => {
    const moved = Object.fromEntries(Array.from({ length: 50 }, (_, at) => [String(at + 1), '0000000000']))
    expect((await look({ erp: { keys: numbers(1, 50), moved } }, { erp: MOVED.erp }))['common key']).toBe('failed: In "erp", 1 of 1 new number in "new_no" is that of no row, such as "0". Either that row was deleted, or the number is wrong.')
  })
  test('of a very large part only some are looked at, and the database says which new numbers it has', async () => {
    const asked: string[][] = []
    const { 'common key': keys } = await look({ crm: { keys: numbers(1, ROWS + 10), moved: { 5: String(ROWS + 9), 6: 'nobody' }, asked } }, { crm: { moved_to: 'new_no' } })
    expect(asked).toEqual([[String(ROWS + 9), 'nobody']])
    expect(keys).toStartWith('failed: In "crm", 1 of 2 new numbers in "new_no" is that of no row, such as "nobody".')
  })
  test('no number in a sentence where it is personal', async () => {
    const said = JSON.stringify(await look({ crm: { keys: numbers(1, 5), moved: { 1: '2', 3: '777' }, personal: true } }, { crm: MOVED.crm }))
    expect(said).toContain('1 of 2 new numbers in \\"new_no\\" is that of no row. Either that row')
    expect(said).not.toContain('777')
  })
  test('a field that is gone, and one that holds a time', async () => {
    expect((await look({ crm: { keys: numbers(1, 5) } }, { crm: MOVED.crm }))['common key']).toBe('failed: "crm": The field for its new number is no field of its object any more.')
    expect((await look({ crm: { keys: numbers(1, 5), moved: {}, movedKind: 'moment' } }, { crm: MOVED.crm }))['common key']).toBe('failed: "crm": "new_no" holds a time, a yes or no, or a document, and that is no new number.')
  })
})

test('two rows that the rule makes one are right also in the part that leads, where the map says which of them is the first', async () => {
  const keys = [...numbers(100, 98), ['7'], ['007']] as RawKey[]
  const by = (more: object) => look({ crm: { keys } }, { crm: { zeros: 'none', ...more } })
  expect((await by({}))['common key']).toStartWith('failed')
  expect((await by({ first_by: 'k0' }))['common key']).toStartWith('passed: In "crm", the rule makes 2 of 100 keys the same')
})
