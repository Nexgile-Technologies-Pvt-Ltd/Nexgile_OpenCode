/** What a measurement of the company map says about one question, and about all of them (PRV-2, #2477). */
import { expect, test } from 'bun:test'
import type { CameOut } from '../../../apps/platform-api/src/company-map/quality/judge.ts'
import type { Row } from '../../../infra/dev/company/answers.ts'
import { readQuestions, readTraps, readUnanswerable } from '../../../infra/dev/company/questions.ts'
import { answered, countUp, kindOf, knownOf, resultOf, TRAPS, WHYS, type Expected, type Result } from '../count.ts'

const card = (value: string | null, more: object = {}, state: 'same' | 'other' = 'same'): CameOut => ({ result: 'card', card: { kind: value === null ? 'nothing' : 'number', value, unit: null, points: null, check: { state }, ...more } }) as unknown as CameOut
const gaveUp = (why: string): CameOut => ({ result: 'cannot', card: null, reasons: [{ why, of: null }] }) as unknown as CameOut
const askedBack = { result: 'which', card: null } as unknown as CameOut
const ASKED = { id: 'open-orders', person: 'owner@acme.test', kind: 'two' as const }
const should = (...rows: Row[][]): Expected => ({ rows, ranked: false })
const wrongs = (traps: Record<string, Row[]> = {}, ofAll: Row[][] = []) => ({ ofTraps: async () => new Map(Object.entries(traps)), ofAll })
const of = (came: CameOut, expected: Expected, more = wrongs(), asked: Parameters<typeof resultOf>[0] = ASKED) => resultOf(asked, came, expected, more).then(({ verdict, why, trap, isWarned }) => [verdict, why, trap, isWarned])

test('each trap of the company has a reason, and there is no reason for a trap that nobody made', () => {
  expect(Object.keys(TRAPS).sort()).toEqual(readTraps().map(({ name }) => name).sort())
  expect(Object.values(TRAPS).filter((why) => !WHYS.includes(why))).toEqual([])
})
test('the 100 questions that have an answer need one, two or three sources, and 20 have none', () => {
  const kinds = [...readQuestions(), ...readUnanswerable()].map(kindOf)
  expect(Object.fromEntries(['one', 'two', 'three', 'refusal'].map((kind) => [kind, kinds.filter((one) => one === kind).length]))).toEqual({ one: 10, two: 70, three: 20, refusal: 20 })
})
test('a known answer is a number or a list, and an empty list is a zero', () => {
  expect(knownOf([[null, 12.5]])).toEqual({ kind: 'number', is: '12.50', also: [] })
  expect(knownOf([])).toEqual({ kind: 'number', is: '0', also: [] })
  expect(knownOf([[null, -0]])).toEqual({ kind: 'number', is: '0.00', also: [] })
  expect(knownOf([['North', 3], ['South', 4]], { ranked: true })).toEqual({ kind: 'rows', ranked: true, rows: [{ label: 'North', is: '3.00' }, { label: 'South', is: '4.00' }] })
})

test('a right number is right, also when the question has two of them or it came in cents', async () => {
  const right = ['right', null, null, false]
  expect(await of(card('5'), should([[null, 5]]))).toEqual(right)
  expect(await of(card('7'), should([[null, 5]], [[null, 7]]))).toEqual(right)
  expect(await of(card('500', { unit: 'cents' }), should([[null, 5]]))).toEqual(right)
})
test('a wrong number says into which trap it stepped, and what kind of mistake that is', async () => {
  const traps = wrongs({ old_copy: [[null, 90]], dollars: [[null, 95]], two_numbers: [[null, 60]] })
  expect(await of(card('90'), should([[null, 100]]), traps)).toEqual(['wrong', 'meaning', 'old_copy', false])
  expect(await of(card('95'), should([[null, 100]]), traps)).toEqual(['wrong', 'number', 'dollars', false])
  expect(await of(card('60'), should([[null, 100]]), traps)).toEqual(['wrong', 'link', 'two_numbers', false])
  expect(await of(card('61'), should([[null, 100]]), traps)).toEqual(['wrong', 'number', null, false])
})
test('a wrong number with a warning is another thing than one that looks right', async () => {
  expect(await of(card('61', {}, 'other'), should([[null, 100]]))).toEqual(['wrong', 'number', null, true])
})
test('somebody who gets the number of the whole company saw too much, also when a trap gives the same number', async () => {
  expect(await of(card('100'), should([[null, 40]]), wrongs({ tests: [[null, 100]] }, [[[null, 100]]]))).toEqual(['wrong', 'rights', null, false])
})
test('whoever may not ask a source gets no number, whatever the number is', async () => {
  expect(await of(gaveUp('missing'), { closed: ['erp'] })).toEqual(['right', null, null, false])
  expect(await of(card('1'), { closed: ['erp'] })).toEqual(['wrong', 'rights', null, false])
})
test('what an open source says of it is right only when the answer names that source, and only its own number', async () => {
  const expected = { closed: ['erp'], instead: [[[null, 3]]] } as Expected
  expect(await of(card('3'), expected, { ...wrongs(), saysWhose: true })).toEqual(['right', null, null, false])
  expect(await of(card('3'), expected, { ...wrongs(), saysWhose: false })).toEqual(['wrong', 'rights', null, false])
  expect(await of(card('4'), expected, { ...wrongs(), saysWhose: true })).toEqual(['wrong', 'rights', null, false])
})
test('the line of what belongs to nobody may be missing when the answer says that such rows are not in it, and every other line has to be right', async () => {
  const list = (...rows: Array<[string, string]>) => card('1', { kind: 'chart', points: { labels: rows.map(([label]) => label), series: [{ name: 'EUR', values: rows.map(([, value]) => value) }], isCut: false } })
  const said = { ...wrongs(), saysMissing: true }
  for (const nobody of [null, 'unknown']) {
    const expected = should([['Retail', 30], ['Hotels', 12], [nobody, 5]])
    expect(await of(list(['Retail', '30'], ['Hotels', '12']), expected, said)).toEqual(['right', null, null, false])
    expect(await of(list(['Retail', '30'], ['Hotels', '12'], ['', '5']), expected, said)).toEqual(['right', null, null, false])
    expect(await of(list(['Retail', '30'], ['Hotels', '12']), expected)).toEqual(['wrong', 'number', null, false])
    for (const wrong of [list(['Retail', '30'], ['Hotels', '12'], ['', '4']), list(['Retail', '30']), list(['Retail', '30'], ['Hotels', '11'])]) expect(await of(wrong, expected, said)).toEqual(['wrong', 'number', null, false])
  }
  // a list of nobody alone is not right when it is empty
  expect(await of(card('0'), should([[null, 5]]), said)).toEqual(['wrong', 'number', null, false])
})
test('a number without those that only another system knows is right only when the answer says so', async () => {
  const expected = { rows: [[[null, 7811]]], whenSaid: [[[null, 7802]]], ranked: false } as Expected
  const said = { ...wrongs(), saysMissing: true }
  for (const [value, more, verdict] of [['7811', wrongs(), 'right'], ['7811', said, 'right'], ['7802', said, 'right'], ['7802', wrongs(), 'wrong'], ['7803', said, 'wrong']] as const) expect([value, (await of(card(value), expected, more))[0]]).toEqual([value, verdict])
})
test('two days may be called now and before, and each has to have its own number', async () => {
  const expected = should([['2025-12-31', 650], ['2026-12-31', 775]])
  const two = (...rows: Array<[string, string]>) => card('775', { kind: 'rows', points: { labels: rows.map(([label]) => label), series: [{ name: 'number', values: rows.map(([, value]) => value) }], isCut: false } })
  for (const right of [two(['now', '775'], ['before', '650']), two(['a_year_before', '650'], ['active', '775']), two(['2026-12-31', '775'], ['2025-12-31', '650']), two(['2025', '650'], ['2026', '775'])]) expect(await of(right, expected)).toEqual(['right', null, null, false])
  for (const wrong of [two(['now', '650'], ['before', '775']), two(['now', '775'], ['before', '651']), two(['one', '775'], ['two', '650']), two(['now', '775']), two(['before', '650'], ['year_before', '775']), two(['2026', '650'], ['2025', '775']), two(['2024', '650'], ['2026', '775'])]) expect(await of(wrong, expected)).toEqual(['wrong', 'number', null, false])
  expect(await of(two(['now', '4'], ['before', '3']), should([['North', 3], ['South', 4]]))).toEqual(['wrong', 'number', null, false])
})
test('a number for a question that nobody can answer is a wrong one, by the trap of this question', async () => {
  const asked = { ...ASKED, kind: 'refusal' as const, trap: 'outside_time' }
  expect(await of(card('0'), { nobodyKnows: true }, wrongs(), asked)).toEqual(['wrong', 'meaning', 'outside_time', false])
  for (const came of [gaveUp('missing'), askedBack]) expect(await of(came, { nobodyKnows: true }, wrongs(), asked)).toEqual(['right', null, null, false])
})
test('no number where there is one: the reason comes from what it says', async () => {
  for (const [came, why] of [[gaveUp('missing'), 'plan'], [gaveUp('meaning'), 'meaning'], [gaveUp('unsure'), 'number'], [askedBack, 'question_back']] as const) expect(await of(came, should([[null, 5]]))).toEqual(['open', why, null, false])
})
test('a model that is away is no mistake of the map, and no refusal either', async () => {
  for (const [error, why] of [['provider', 'away'], ['limited', 'away'], ['nothing', 'away'], ['not_possible', 'plan']] as const) expect(await of({ error }, should([[null, 5]]))).toEqual(['failed', why, null, false])
  expect(await of({ error: 'provider' }, { nobodyKnows: true })).toEqual(['failed', 'away', null, false])
})

test('each result is counted once, and by who asked', () => {
  const one = (more: Partial<Result>): Result => ({ id: 'a', person: 'owner@acme.test', kind: 'one', verdict: 'right', isWarned: false, why: null, trap: null, ...more })
  const counted = countUp([
    one({}), one({ kind: 'two', verdict: 'wrong', why: 'link' }), one({ kind: 'two' }), one({ kind: 'three', verdict: 'open', why: 'plan' }), one({ kind: 'refusal' }), one({ kind: 'refusal', verdict: 'wrong', why: 'meaning', isWarned: true }),
    one({ verdict: 'failed', why: 'away' }), one({ person: 'member@acme.test' }), one({ person: 'member@acme.test', verdict: 'wrong', why: 'rights' }), one({ person: 'editor@acme.test', verdict: 'open', why: 'plan' }),
  ], 'owner@acme.test')
  expect(counted).toEqual({
    one: { right: 1, of: 2 }, two: { right: 1, of: 2 }, three: { right: 0, of: 1 }, refusal: { right: 1, of: 2 }, wrongSilent: 1, wrongWarned: 1, open: 1, failed: 1, rights: { right: 1, of: 3, tooMuch: 1 },
    whys: { meaning: 1, link: 1, plan: 1, question_back: 0, number: 0, rights: 0, away: 1 },
  })
  expect(answered(counted)).toEqual({ right: 2, of: 5 })
})
