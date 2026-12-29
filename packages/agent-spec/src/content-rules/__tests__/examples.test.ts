/** SAF-2: whether an example still ends as it should. */
import { describe, expect, test } from 'bun:test'
import { exampleOf, judgeExample, type RuleExample, RuleExampleSchema, type TriedFind, type TriedText } from '../index.ts'

const TEXT = 'I am Jonas Weber.  My order 4711 of\n4 May is late.'
const name: Extract<TriedFind, { what: 'value' }> = { what: 'value', kind: 'name', rule: null, words: 'Jonas Weber', places: ['to_model'], then: 'hide', count: 1 }
const tried = (more: Partial<TriedText> = {}): TriedText => ({ verdict: 'pass', raises: false, reads: ['I am ', { kind: 'name', number: '1' }, '.  My order 4711 of\n4 May is late.'], found: [name], more: 0, gaps: [], tookMs: 3, ...more })
const example = (more: Partial<RuleExample> = {}): RuleExample => ({ place: 'input', text: TEXT, then: 'pass', waits: false, hidden: ['Jonas Weber'], note: '', ...more })
const asDate = tried({ reads: ['I am ', { kind: 'name', number: '1' }, '.  My order 4711 of\n', { kind: 'birth_date', number: '1' }, ' is late.'], found: [name, { ...name, kind: 'birth_date', words: '4 May' }] })

describe('an example', () => {
  test('is right while exactly what should be hidden is hidden', () => {
    expect(judgeExample(example(), tried())).toEqual({ state: 'right' })
    // where the value ends is not what the example is about
    for (const words of ['Weber', 'Mr Jonas Weber'.slice(3)]) expect(judgeExample(example({ hidden: [words] }), tried())).toEqual({ state: 'right' })
    // and also not that only a part of it is what a rule knows
    expect(judgeExample(example(), tried({ reads: ['I am Jonas ', { kind: 'own', number: '1' }, '.  My order 4711 of\n4 May is late.'], found: [{ ...name, kind: 'own', rule: 'Our people', words: 'Weber' }] }))).toEqual({ state: 'right' })
    // over a border between lines, as somebody copied it from the text
    expect(judgeExample(example({ hidden: ['Jonas Weber', '4711 of\n4 May'] }), tried())).toEqual({ state: 'broken', faults: [{ what: 'readable', words: '4711 of 4 May' }] })
    // a person decides about it first, and it is hidden all the same
    expect(judgeExample(example({ then: 'ask', hidden: [] }), tried({ verdict: 'ask', found: [{ ...name, then: 'ask' }] }))).toEqual({ state: 'broken', faults: [{ what: 'hidden', words: 'Jonas Weber' }] })
  })
  test('is broken when more is hidden, or less: with the words', () => {
    expect(judgeExample(example(), asDate)).toEqual({ state: 'broken', faults: [{ what: 'hidden', words: '4 May' }] })
    expect(judgeExample(example({ hidden: ['Jonas Weber', '4711 of 4 May'] }), tried())).toEqual({ state: 'broken', faults: [{ what: 'readable', words: '4711 of 4 May' }] })
    expect(judgeExample(example(), tried({ reads: [TEXT], found: [{ ...name, then: 'note' }] }))).toEqual({ state: 'broken', faults: [{ what: 'readable', words: 'Jonas Weber' }] })
  })
  test('is not broken because its words begin another word', () => {
    const now = (text: string, reads: TriedText['reads'], words = 'Anna') => judgeExample(example({ text, hidden: [words] }), tried({ reads, found: [{ ...name, words }] }))
    const sign = { kind: 'name', number: '1' }
    expect(now('Anna, die Annahme ist offen.', [sign, ', die Annahme ist offen.'])).toEqual({ state: 'right' })
    expect(now('Frau Berg wohnt in der Bergstraße.', ['Frau ', sign, ' wohnt in der Bergstraße.'], 'Berg')).toEqual({ state: 'right' })
    expect(now('Order 47 of 4711', ['Order ', sign, ' of 4711'], '47')).toEqual({ state: 'right' })
    // it still stands there, also with an ending, and with the signs of a pattern
    for (const rest of ['Anna ist da', 'Annas Brief', "Anna's letter", 'Anna’s letter', '(Anna)', 'Hans-Anna']) expect(now(`Anna, ${rest}`, [sign, `, ${rest}`]), rest).toEqual({ state: 'broken', faults: [{ what: 'readable', words: 'Anna' }] })
    expect(now('K+1 (a) and K+1 (a)', [sign, ' and K+1 (a)'], 'K+1 (a)')).toEqual({ state: 'broken', faults: [{ what: 'readable', words: 'K+1 (a)' }] })
    // somebody has named a part of a word: then this part counts
    expect(now('Kundennummer4711', ['Kundennummer4711'], '4711')).toEqual({ state: 'broken', faults: [{ what: 'readable', words: '4711' }] })
  })
  test('ends as it should, and the next action waits or does not', () => {
    expect(judgeExample(example(), tried({ verdict: 'ask' }))).toEqual({ state: 'broken', faults: [{ what: 'then', is: 'ask' }] })
    expect(judgeExample(example({ then: 'refuse' }), tried())).toEqual({ state: 'broken', faults: [{ what: 'then', is: 'pass' }] })
    // it should not go on at all: what is hidden in it is another matter
    expect(judgeExample(example({ then: 'refuse', hidden: [] }), tried())).toEqual({ state: 'broken', faults: [{ what: 'then', is: 'pass' }] })
    // of a text that does not go on nobody reads anything
    expect(judgeExample(example({ then: 'refuse', hidden: [] }), tried({ verdict: 'refuse', raises: true, reads: [TEXT] }))).toEqual({ state: 'right' })
    expect(judgeExample(example(), tried({ raises: true }))).toEqual({ state: 'broken', faults: [{ what: 'waits', is: true }] })
    expect(judgeExample(example({ waits: true }), tried())).toEqual({ state: 'broken', faults: [{ what: 'waits', is: false }] })
  })
  test('nobody can say while the small models are away; what only a Runtime looks for changes nothing', () => {
    for (const gap of ['names', 'harm', 'pattern'] as const) expect(judgeExample(example(), tried({ gaps: [{ gap }] }))).toEqual({ state: 'not_run' })
    expect(judgeExample(example(), tried({ verdict: 'wait' }))).toEqual({ state: 'not_run' })
    expect(judgeExample(example(), tried({ gaps: [{ gap: 'server', name: 'letters' }, { gap: 'topic', name: 'Law' }] }))).toEqual({ state: 'right' })
  })
  test('made from what happens now is right now, also with a very long find', () => {
    for (const [text, now] of [[TEXT, tried()], [TEXT, asDate], [TEXT, tried({ verdict: 'refuse' })]] as const) expect(judgeExample(exampleOf({ text, place: 'input' }, now)!, now)).toEqual({ state: 'right' })
    const long = 'x'.repeat(300)
    const cut = tried({ reads: [{ kind: 'own', number: '1' }], found: [{ ...name, kind: 'own', rule: 'Long', words: `${long.slice(0, 200)}…` }] })
    const made = exampleOf({ text: long, place: 'input' }, cut)!
    expect(RuleExampleSchema.safeParse(made).success).toBe(true)
    expect(judgeExample(made, cut)).toEqual({ state: 'right' })
    expect(exampleOf({ text: TEXT, place: 'input' }, tried({ verdict: 'wait' }))).toBeNull()
    // more finds than an example can name, and one that is too short to look for
    const found = Array.from({ length: 150 }, (_, n) => ({ ...name, words: n === 0 ? 'x' : `K-${1000 + n}` }))
    const many = exampleOf({ text: found.map(({ words }) => words).join(' '), place: 'input' }, tried({ found }))!
    expect([many.hidden.length, many.hidden[0], RuleExampleSchema.safeParse(many).success]).toEqual([100, 'K-1001', true])
  })
})

test('what cannot be an example is refused with its place', () => {
  const wrong = (more: object) => RuleExampleSchema.safeParse({ ...example(), ...more }).error?.issues.map(({ path, message }) => [path.join('.'), message])
  expect(wrong({})).toBeUndefined()
  // over a border between lines
  expect(wrong({ hidden: ['order 4711 of 4 May'] })).toBeUndefined()
  expect(wrong({ hidden: ['Jonas Weber', 'Olivia'] })).toEqual([['hidden.1', 'does not stand in the text']])
  expect(wrong({ text: ' \n', hidden: [] })).toEqual([['text', 'is missing']])
  expect(wrong({ text: 'x'.repeat(5_001), hidden: [] })).toEqual([['text', 'has more than 5000 characters']])
  expect(wrong({ place: 'to_the_moon' })).toHaveLength(1)
  expect(wrong({ secret: true })).toHaveLength(1)
})
