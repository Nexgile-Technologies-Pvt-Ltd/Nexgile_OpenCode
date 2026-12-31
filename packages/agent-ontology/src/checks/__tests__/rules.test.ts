/** Rules on past cases: made-up letters about refunds, as a table that somebody has saved. */
import { describe, expect, test } from 'bun:test'
import { readPastFile, type PastFile } from '@nexgile/agent-spec/make-tests'
import type { BusinessMap, EntryContent, MapEntry } from '../../entry/index.ts'
import { CASES, checkMap, withResults, type EntryLook } from '../index.ts'

const file = (text: string): PastFile => { const read = readPastFile(new TextEncoder().encode(text)); if (read.file === null) throw new Error(read.message); return read.file }
/** `n` rows out of a pattern that is repeated. */
const table = (head: string, rows: string[], n = rows.length): PastFile => file([head, ...Array.from({ length: n }, (_, index) => rows[index % rows.length]!.replace('#', String(index + 1)))].join('\n'))

const source = { kind: 'document', ref: 'refunds.txt', quote: 'Up to 500 euros.' } as const
const rule = (id: string, content: object, more: Partial<MapEntry> = {}): MapEntry => ({ kind: 'rule', content: { id, title: id, source, input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' } }, required: ['amount'] }, output: { type: 'object', properties: { allowed: { type: 'boolean' } }, required: ['allowed'] }, ...content } as EntryContent, state: 'draft', writtenBy: { kind: 'program', name: 'test' }, writtenAt: '2026-12-25T00:00:00Z', ...more })
const limit = (id: string, most: string, more: object = {}, entry: Partial<MapEntry> = {}) => rule(id, { expressions: { allowed: `decimal(\${input.amount}) <= decimal('${most}')` }, ...more }, entry)
const byTable = (rows: object[], more: object = {}) => rule('by-table', { table: { rows, ...more } })
const mapOf = (...entries: MapEntry[]): BusinessMap => ({ entries, removed: [] })
const check = async (cases: PastFile, ...entries: MapEntry[]): Promise<Record<string, EntryLook>> => Object.fromEntries(await checkMap({ map: mapOf(...entries), databases: new Map(), cases, today: '2026-12-25' }))
const says = ({ results }: EntryLook = { digest: '', results: [] }) => results.map(({ name, outcome, note }) => `${name}: ${outcome}${note === undefined ? '' : `. ${note}`}`)
const first = async (cases: PastFile, ...entries: MapEntry[]) => says((await check(cases, ...entries))[`rule/${entries[0]!.content.id}`])

const AMOUNTS = table('letter,amount', ['#,100.00', '#,"1,200.50"', '#,500', '#,499.99'], 20)

describe('the answer of a rule', () => {
  test('is counted over the past cases, and the rule is tested when nothing speaks against it', async () => {
    const map = mapOf(limit('small', '500'))
    const looks = await checkMap({ map, databases: new Map(), cases: AMOUNTS, today: '2026-12-25' })
    expect(says(looks.get('rule/small'))).toEqual(['rule: passed', 'cases: passed. 20 past cases. "allowed" is yes in 15 (75%), no in 5 (25%).', 'other rules: passed'])
    expect(looks.get('rule/small')!.rule).toEqual({ cases: 20, answered: 20, answers: { allowed: { yes: 15, no: 5 } } })
    const after = await withResults(map, looks, { kind: 'program', name: 'checks' }, '2026-12-25T00:00:00Z')
    expect(after.entries[0]!.state).toBe('tested')
  })

  test('that never changes is told, because then the cases show nothing', async () => {
    expect((await first(AMOUNTS, limit('high', '5000')))[1]).toBe('cases: passed. "allowed" is the same for every case, so these cases do not show whether the rule tells them apart. 20 past cases. "allowed" is yes in 20 (100%).')
    expect((await first(table('amount', ['1', '2'], 9), limit('high', '5000')))[1]).toBe('cases: passed. 9 past cases. "allowed" is yes in 9 (100%).')
    expect((await first(table('amount', ['1', '2'], 10), limit('high', '5000')))[1]).toStartWith('cases: passed. "allowed" is the same for every case')
  })

  test('is missing when no row of its table fits, or two do: the rows of the file are named by their reason', async () => {
    const low = { id: 'low', when: { amount: { at_most: '200.00' } }, then: { allowed: true } }
    const high = { id: 'high', when: { amount: { at_least: '1000.00' } }, then: { allowed: false } }
    expect((await first(AMOUNTS, byTable([low, high])))[1]).toBe('cases: failed. 10 of 20 past cases get no answer: no row of its table fits (rows 4, 5, 8, 9, 12 and others). 20 past cases. "allowed" is yes in 5 (50%), no in 5 (50%).')
    expect((await first(table('amount', ['100', '300', '1000']), byTable([low, high, { id: 'all', when: { amount: { at_most: '100.00' } }, then: { allowed: true } }])))[1]).toBe('cases: failed. 2 of 3 past cases get no answer: more than one row of its table fits (row 2), no row of its table fits (row 3). 3 past cases. "allowed" is no in 1 (100%).')
    expect((await first(AMOUNTS, byTable([low, high, { id: 'never', when: { amount: { more: '9000.00' } }, then: { allowed: false } }], { fits: 'first', otherwise: { allowed: true } })))[1]).toBe('cases: passed. One row of its table decided none of these cases: "never". 20 past cases. "allowed" is yes in 15 (75%), no in 5 (25%).')
  })

  test('can be one of a few words, and a free text is not counted', async () => {
    const level = rule('level', { output: { type: 'object', properties: { level: { type: 'string', enum: ['low', 'middle', 'high'] }, why: { type: 'string' } }, required: ['level'] }, table: { fits: 'first', rows: [{ id: 'low', when: { amount: { less: '200.00' } }, then: { level: 'low', why: 'It is little.' } }, { id: 'middle', when: { amount: { less: '1000.00' } }, then: { level: 'middle' } }], otherwise: { level: 'high' } } })
    const looks = await check(AMOUNTS, level)
    expect(looks['rule/level']!.rule!.answers).toEqual({ level: { middle: 10, low: 5, high: 5 } })
    expect(says(looks['rule/level'])[1]).toBe('cases: passed. 20 past cases. "level" is "middle" in 10 (50%), "low" in 5 (25%), "high" in 5 (25%).')
  })
})

describe('nobody knows whether a rule is right', () => {
  test('when no past case has what it needs, and that is no pass', async () => {
    const country = limit('abroad', '500', { input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' }, country: { type: 'string' }, since: { type: 'integer' } }, required: ['amount', 'country', 'since'] } })
    const looks = await check(AMOUNTS, country)
    expect(says(looks['rule/abroad'])).toEqual(['rule: passed', 'cases: not_run. No past case has "country" and "since", which this rule needs.'])
    expect(looks['rule/abroad']!.rule!.cases).toBeNull()
    const after = await withResults(mapOf(country), new Map(Object.entries(looks)), { kind: 'program', name: 'checks' }, '2026-12-25T00:00:00Z')
    expect(after.entries[0]!.state).toBe('draft')
    // nothing that it could know is there, and nothing is needed either
    expect((await first(AMOUNTS, rule('other', { input: { type: 'object', properties: { country: { type: 'string' } } }, expressions: { allowed: 'is_missing(${input.country})' } })))[1]).toBe('cases: not_run. No past case has anything that this rule knows.')
  })
  test('when a person decides', async () => {
    expect(await first(AMOUNTS, rule('goodwill', { decided_by: 'role:finance-head' }))).toEqual(['rule: passed', 'cases: not_run. A person decides here (role:finance-head), so no past case can show whether the rule is right.'])
  })
  test('of a table with variants, each case is decided by its own variant, and a row counts as used when one of them used it', async () => {
    const low = { id: 'low', when: { amount: { at_most: '200.00' } }, then: { allowed: true } }
    const high = { id: 'high', when: { amount: { more: '200.00' } }, then: { allowed: false } }
    const variants = { by: 'country', of: [
      { id: 'austria', title: 'Austria', values: ['AT'], state: 'draft', cells: { low: { when: { amount: { at_most: '500.00' } } }, high: { when: { amount: { more: '500.00' } } } }, rows: [{ id: 'gift', when: { amount: { more: '9000.00' } }, then: { allowed: true }, before: 'low' }] },
      { id: 'france', title: 'France', values: ['FR'], state: 'draft', otherwise: { then: { allowed: false } }, without: ['low', 'high'] },
    ] }
    const properties = { amount: { type: 'string', format: 'decimal' }, country: { type: 'string' } }
    const cases = table('letter,amount,country', ['#,300.00,AT', '#,300.00,DE', '#,100.00,FR'], 21)
    const withVariants = byTable([low, high], { fits: 'first', variants })
    const input = { type: 'object', properties, required: ['amount'] }
    expect(await first(cases, { ...withVariants, content: { ...withVariants.content, input } as EntryContent })).toEqual([
      'rule: passed',
      'cases: passed. One row of its table decided none of these cases: "gift (Austria)". 21 past cases. "allowed" is yes in 7 (33%), no in 14 (67%).',
      'other rules: passed',
    ])
    const refuses = { ...withVariants, content: { ...withVariants.content, input, table: { rows: [low, high], fits: 'first', variants: { ...variants, when_none: 'refuse' } } } as unknown as EntryContent }
    expect((await first(cases, refuses))[1]).toStartWith('cases: failed. 7 of 21 past cases get no answer: its table has no variant for it (rows ')
  })

  test('when no row can be read. A row that cannot is named with its column and never with its value', async () => {
    const private_ = 'Kim Example'
    expect((await first(table('amount,name', [`${private_},x`, `,${private_}`]), limit('small', '500')))[1]).toBe('cases: not_run. No past case can be used. 2 rows of the file were left out, because "amount" cannot be read or is empty: rows 2 and 3.')
    expect((await first(table('amount,name', [',x'], 5), limit('small', '500')))[1]).toEndWith('5 rows of the file were left out, because "amount" cannot be read or is empty: rows 2, 3, 4, 5 and 6.')
    // also a field that the rule does not need: with a value that nobody understands, its answer means nothing
    const since = limit('small', '500', { input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' }, since: { type: 'string', format: 'date' } }, required: ['amount'] } })
    expect((await first(table('amount,since', ['20,2026-01-01', '600,', `20,${private_}`]), since))[1]).toBe('cases: passed. 2 past cases. "allowed" is yes in 1 (50%), no in 1 (50%). 1 row of the file was left out, because "since" cannot be read or is empty: row 4.')
    expect((await first(table('amount', [private_, '20', '600']), limit('small', '500')))[1]).toBe('cases: passed. 2 past cases. "allowed" is yes in 1 (50%), no in 1 (50%). 1 row of the file was left out, because "amount" cannot be read or is empty: row 2.')
  })
})

test('a rule that is no rule yet says what is missing, and nothing about a draft without an owner', async () => {
  expect(await first(AMOUNTS, rule('open', {}))).toEqual([expect.stringMatching(/^rule: failed\. A rule is decided in exactly one way/)])
  expect(await first(AMOUNTS, rule('open', { input: undefined, expressions: { allowed: 'true' } }))).toEqual([expect.stringMatching(/^rule: failed\. "input": /)])
  expect(await first(AMOUNTS, rule('typo', { expressions: { allowed: '${input.amuont} == 1' } }))).toEqual([expect.stringMatching(/^rule: failed\. "expressions\.allowed": .*amuont/)])
  expect((await first(AMOUNTS, limit('small', '500', { source: undefined })))[0]).toBe('rule: passed')
})

describe('what people decided then', () => {
  const decided = (wrong: number) => table('amount,Allowed', Array.from({ length: 100 }, (_, n) => (n % 2 === 0 ? `100,${n < 2 * wrong ? 'no' : 'yes'}` : '900,no')))
  test('is compared when the file says it. From 90 of 100 on, the rule is right and the others are looked at', async () => {
    const at = async (wrong: number) => (await first(decided(wrong), limit('small', '500')))[2]
    expect(await at(0)).toBe('decisions: passed')
    expect(await at(1)).toBe('decisions: passed. In 1 of 100 past cases (1%) a person decided something else, such as row 2 ("allowed" was no, and the rule says yes).')
    expect(await at(10)).toStartWith('decisions: passed. In 10 of 100 past cases (10%)')
    expect(await at(11)).toStartWith('decisions: failed. In 11 of 100 past cases (11%) a person decided something else, such as row 2 ("allowed" was no, and the rule says yes); row 4 ')
  })
  test('an amount is the same with fewer digits, a free text is never compared, and what came in is no decision', async () => {
    const pays = rule('pays', { output: { type: 'object', properties: { pays: { type: 'string', format: 'decimal' }, why: { type: 'string' }, amount: { type: 'string', format: 'decimal' } } }, expressions: { pays: 'decimal(${input.amount})', why: "'x'", amount: "decimal('1')" } })
    expect((await first(table('amount,pays,why', ['10.50,10.5,because', '20,20.00,nothing']), pays)).slice(2)).toEqual(['decisions: passed', 'other rules: passed'])
    expect((await first(table('amount,pays', ['10.50,10.5', '20,30']), pays))[2]).toBe('decisions: failed. In 1 of 2 past cases (50%) a person decided something else, such as row 3 ("pays" was "30", and the rule says "20").')
    expect((await first(table('amount,why', ['10.50,because']), pays)).slice(2)).toEqual(['other rules: passed'])
    // a decision that this rule can never make is still another one
    const little = rule('pays', { output: { type: 'object', properties: { pays: { type: 'string', format: 'decimal', maximum: '15.00' } } }, expressions: { pays: 'decimal(${input.amount})' } })
    expect((await first(table('amount,pays', ['10,10', '12,30']), little))[2]).toStartWith('decisions: failed. In 1 of 2 past cases (50%)')
    // nobody can read this decision, so it says nothing
    const level = rule('level', { output: { type: 'object', properties: { level: { type: 'string', enum: ['low', 'high'] } } }, expressions: { level: "'low'" } })
    expect((await first(table('amount,level', ['10,low', '10,perhaps']), level))[2]).toBe('decisions: passed')
    expect((await first(table('amount,allowed', ['10,perhaps', '900,no']), limit('small', '500')))[2]).toBe('decisions: passed')
  })
})

describe('two rules that say something else about the same case', () => {
  const inGermany = (most: string, more: object = {}) => limit('germany', most, { title: 'In Germany', input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' }, country: { type: 'string' } }, required: ['amount'] }, ...more })
  test('are both named, with the cases', async () => {
    const looks = await check(AMOUNTS, limit('small', '500'), inGermany('400'))
    expect(says(looks['rule/small'])[2]).toBe('other rules: failed. In 10 of 20 past cases the rule "In Germany" (rule/germany) says something else, such as row 4 ("allowed" is yes here and no there); row 5 ("allowed" is yes here and no there); row 8 ("allowed" is yes here and no there); row 9 ("allowed" is yes here and no there); row 12 ("allowed" is yes here and no there).')
    expect(says(looks['rule/germany'])[2]).toStartWith('other rules: failed. In 10 of 20 past cases the rule "small" (rule/small) says something else, such as row 4 ("allowed" is no here and yes there)')
  })
  test('are no news when they agree, hold one after the other, decide other fields or know other things', async () => {
    const other = async (...entries: MapEntry[]) => (await first(AMOUNTS, limit('small', '500', { valid: { from: '2026-01-01', until: '2026-06-30' } }), ...entries))[2]
    expect(await other(inGermany('500'))).toBe('other rules: passed')
    expect(await other(inGermany('400', { valid: { from: '2026-07-01', until: null } }))).toBe('other rules: passed')
    expect(await other(inGermany('400', { valid: { from: '2026-06-30', until: null } }))).toStartWith('other rules: failed')
    expect(await other(rule('else', { output: { type: 'object', properties: { late: { type: 'boolean' } } }, expressions: { late: 'false' } }))).toBe('other rules: passed')
    expect(await other(rule('words', { output: { type: 'object', properties: { allowed: { type: 'string' } } }, expressions: { allowed: "'no'" } }))).toBe('other rules: passed')
    expect(await other(rule('letters', { input: { type: 'object', properties: { letter: { type: 'integer' } } }, expressions: { allowed: '${input.letter} == 0' } }))).toBe('other rules: passed')
    expect(await other(rule('person', { decided_by: 'role:finance-head' }))).toBe('other rules: passed')
    expect(await other(rule('number', { output: { type: 'object', properties: { allowed: { type: 'integer' } } }, expressions: { allowed: '0' } }))).toBe('other rules: passed')
    // one that knows nothing about the case is no answer to the same question
    expect(await other(rule('always', { input: { type: 'object', properties: {} }, expressions: { allowed: 'false' } }))).toBe('other rules: passed')
    const later = await check(AMOUNTS, inGermany('400', { valid: { from: '2026-07-01', until: null } }), limit('small', '500', { valid: { from: '2026-01-01', until: '2026-06-30' } }))
    expect(says(later['rule/germany'])[2]).toBe('other rules: passed')
    const says_ = (id: string, words: string) => rule(id, { output: { type: 'object', properties: { why: { type: 'string' } } }, expressions: { why: `'${words}'` } })
    expect((await first(AMOUNTS, says_('one', 'Too much.'), says_('two', 'It is too much.')))[2]).toBe('other rules: passed')
  })
  test('those that differ most come first, and not more than five are named', async () => {
    const [, , others] = await first(AMOUNTS, limit('small', '500'), limit('nearly', '499.99'), ...Array.from({ length: 6 }, (_, n) => limit(`other-${n}`, '1')))
    expect(others!.match(/\(rule\/[a-z0-9-]+\)/g)).toEqual(['(rule/other-0)', '(rule/other-1)', '(rule/other-2)', '(rule/other-3)', '(rule/other-4)'])
    expect(others).toEndWith(' 2 more rules say something else too.')
  })
  test('a draft that is wrong is no news about an approved rule, and the other way round it is', async () => {
    const approved = limit('small', '500', {}, { state: 'approved' })
    const looks = await check(AMOUNTS, approved, limit('new', '100'))
    expect([says(looks['rule/small'])[2], says(looks['rule/new'])[2]!.slice(0, 19)]).toEqual(['other rules: passed', 'other rules: failed'])
  })
  test('only the cases count that both can answer', async () => {
    const strict = inGermany('400', { input: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' }, country: { type: 'string' } }, required: ['amount', 'country'] } })
    expect((await first(table('amount,country', ['450,DE', '450,', '100,DE']), limit('small', '500'), strict))[2]).toStartWith('other rules: failed. In 1 of 2 past cases the rule "In Germany"')
  })
})

describe('which cases are tried', () => {
  const days = Array.from({ length: 300 }, (_, n) => `${n < 150 ? 100 : 900},${new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10)}`)
  test('not more than 200, the newest ones when there is a day, and otherwise some from the whole file', async () => {
    expect(CASES).toBe(200)
    const small = limit('small', '500')
    expect((await check(table('amount,date', days), small))['rule/small']!.rule).toEqual({ cases: 200, answered: 200, answers: { allowed: { yes: 50, no: 150 } } })
    // of one day, those that stand first in the file
    expect((await first(table('amount,date,allowed', ['100,2026-01-01,no'], 12), small))[2]).toContain('such as row 2 ("allowed" was no, and the rule says yes); row 3 ')
    expect((await check(table('amount', days.map((row) => row.split(',')[0]!)), small))['rule/small']!.rule).toEqual({ cases: 200, answered: 200, answers: { allowed: { yes: 100, no: 100 } } })
  })
  test('rows that are no case are made up for by others, as long as there are any', async () => {
    const half = table('amount', ['100', 'none'], 600)
    expect((await check(half, limit('small', '500')))['rule/small']!.rule!.cases).toBe(200)
    expect((await check(table('amount', ['100', 'none'], 100), limit('small', '500')))['rule/small']!.rule!.cases).toBe(50)
  })
  test('also those of before the rule held, on the day on which they were decided', async () => {
    const young = rule('young', { valid: { from: '2027-01-01', until: null }, input: { type: 'object', properties: { bought: { type: 'string', format: 'date' } }, required: ['bought'] }, expressions: { allowed: 'days_between(${input.bought}, today()) <= 30' } })
    expect((await check(table('bought,date', ['2026-01-01,2026-01-15', '2026-01-01,2026-03-15']), young))['rule/young']!.rule).toEqual({ cases: 2, answered: 2, answers: { allowed: { yes: 1, no: 1 } } })
    // without a day, a case is decided today
    expect((await check(table('bought', ['2026-12-20', '2026-01-01']), young))['rule/young']!.rule!.answers).toEqual({ allowed: { yes: 1, no: 1 } })
  })
})

test('without past cases nobody looks at rules, and without a database nobody looks at objects', async () => {
  const object: MapEntry = { ...limit('small', '500'), kind: 'object' }
  expect([...(await checkMap({ map: mapOf(limit('small', '500'), object), databases: new Map(), today: '2026-12-25' })).keys()]).toEqual([])
  expect(Object.keys(await check(AMOUNTS, limit('small', '500'), object))).toEqual(['rule/small'])
})

test('one rule can be asked for alone, and the others are still compared with it', async () => {
  const found = await checkMap({ map: mapOf(limit('small', '500'), limit('other', '100')), databases: new Map(), cases: AMOUNTS, today: '2026-12-25', only: ({ content }) => content.id === 'small' })
  expect([...found.keys()]).toEqual(['rule/small'])
  expect(says(found.get('rule/small'))[2]).toStartWith('other rules: failed')
})

test('without examples, a result names the rows and not what was decided in them', async () => {
  const cases = table('amount,allowed', ['100,yes', '100,no', '300,yes'], 30)
  const said = async (examples: boolean) => says((await checkMap({ map: mapOf(limit('small', '500'), limit('other', '200')), databases: new Map(), cases, today: '2026-12-25', examples })).get('rule/small')).slice(2)
  expect(await said(true)).toEqual([expect.stringContaining('row 3 ("allowed" was no, and the rule says yes)'), expect.stringContaining('row 4 ("allowed" is yes here and no there)')])
  expect(await said(false)).toEqual(['decisions: failed. In 10 of 30 past cases (33%) a person decided something else, such as row 3; row 6; row 9; row 12; row 15.', 'other rules: failed. In 10 of 30 past cases the rule "other" (rule/other) says something else, such as row 4; row 7; row 10; row 13; row 16.'])
})
