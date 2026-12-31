/** What the page says about a check of a database, an index, a model or a check of texts: whatever the Runtime can write has words in both languages. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { type Why, WHYS } from '@nexgile/agent-connectors/proof'
import type { PROOF_ENDS, PROOF_REFUSALS } from '@nexgile/agent-runtime/connection-proofs'
import type { Apart, ProofKind, ProofWhy, StepName } from '@nexgile/agent-runtime/proof'
import { textsOf } from '../../i18n/all.ts'
import { PROOF_KINDS } from '../address.ts'
import { apartWords, countsOf, endWords, factWords, inOrder, isBad, type LastProof, phraseWords, refusedKey, type Result, stepWords, whyWords } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const BOTH = [en, de]
/** What a page shows where a text is missing: its key. */
const KEY = /proofs\.|connections\.check\.|\{\{/
const result = (change: Partial<Result> = {}): Result => ({ step: 'sign_in', about: null, state: 'works', why: null, because: null, differs: [], facts: {}, ms: 12, ...change }) as Result

// what the Runtime can say: a name that is missing here is found by the type check
const APARTS = Object.keys({ kind: 0, value: 0, missing: 0, added: 0, right: 0, count: 0, slow: 0, refusal: 0, taken: 0, not_found: 0, not_ended: 0, ends: 0 } satisfies Record<Apart['what'], 0>) as Apart['what'][]
const MORE_WHYS = Object.keys({ not_there: 0, no_place: 0, only_reads: 0, has_key: 0, costs: 0, not_busy: 0, not_said: 0, takes_long: 0, own_index: 0, not_set: 0, keeps_files: 0 } satisfies Record<Exclude<ProofWhy, Why>, 0>)
const ALL_WHYS = [...MORE_WHYS, ...Object.keys(WHYS)] as ProofWhy[]
const STEPS = {
  database: steps<'database'>({ sign_in: 0, rights: 0, schema: 0, type: 0, zone: 0, clock: 0, rows: 0, count: 0, find: 0, more: 0, too_large: 0, too_slow: 0, stop: 0, person: 0, row_rights: 0, question: 0 }),
  index: steps<'index'>({ sign_in: 0, rights: 0, fields: 0, read: 0, words: 0, meaning: 0, one: 0, make: 0, write: 0, near: 0, readers: 0, change: 0, delete: 0, many: 0, slow: 0, other_size: 0, drop: 0 }),
  model: steps<'model'>({ answer: 0, tool: 0, shape: 0, stream: 0, picture: 0, longest: 0, too_long: 0, busy: 0, tokens: 0, no_key: 0, ends: 0 }),
  'cloud-check': steps<'cloud-check'>({ sign_in: 0, finds: 0, lets_through: 0, together: 0, long_text: 0, own: 0 }),
} satisfies Record<ProofKind, unknown>
function steps<Kind extends ProofKind>(all: Record<StepName<Kind>, 0>): StepName<Kind>[] {
  return Object.keys(all) as StepName<Kind>[]
}
const ENDS = Object.keys({ asked: 0, stop: 0, no_role: 0, not_for_tests: 0, changed: 0, gone: 0, sign_in: 0, away: 0, tries: 0 } satisfies Record<keyof typeof PROOF_ENDS, 0>) as (keyof typeof PROOF_ENDS)[]
const REFUSALS = Object.keys({ at_work: 0, is_over: 0, not_over: 0, nothing_left: 0, only_reads: 0, area_not_for_tests: 0, connection_not_for_tests: 0, not_its_place: 0, bad_schema: 0, is_stopped: 0 } satisfies Record<keyof typeof PROOF_REFUSALS, 0>)

// --- What stands in the source of the Runtime ---------------------------------------------------------------------------------------------------

const SRC = resolve(import.meta.dir, '../../../../../packages/agent-runtime/src')
const SOURCES = ['proof', 'connectors/sql/proof'].flatMap((folder) =>
  readdirSync(join(SRC, folder), { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.ts') && !path.includes('__tests__')).map((path) => readFileSync(join(SRC, folder, path), 'utf8')))
/** The arguments of the call whose bracket opens at `from`, as they are written. */
function argumentsAt(source: string, from: number): string[] {
  const all = ['']
  let [depth, quote] = [0, '']
  for (let at = from + 1; at < source.length; at++) {
    const sign = source[at]!
    if (quote === '' && depth === 0 && sign === ')') break
    if (quote === '' && depth === 0 && sign === ',') { all.push(''); continue }
    if (sign === quote) quote = ''
    else if (quote === '' && /['"`]/.test(sign)) quote = sign
    else if (quote === '' && '([{'.includes(sign)) depth++
    else if (quote === '' && ')]}'.includes(sign)) depth--
    all[all.length - 1] += sign
  }
  return all.map((one) => one.trim())
}
const calls = (pattern: RegExp): string[][] => SOURCES.flatMap((source) => [...source.matchAll(pattern)].map((found) => argumentsAt(source, found.index + found[0].length - 1)))
/** The phrases that stand in one argument, with a number in each hole. */
const phrasesIn = (argument: string): string[] => [...argument.replaceAll(/=== '[^']*'/g, '').matchAll(/'([^']+)'|`([^`]+)`/g)].map(([, plain, written]) => plain ?? written!.replaceAll(/\$\{[^}]*\}/g, '7')).filter((one) => one !== ', ')

const APART = calls(/\bapart\(/g).filter(([what]) => what!.includes("'"))
const LATE = calls(/\blate\(/g).filter((all) => all.length === 4)

describe('what is not as it should be', () => {
  test('each phrase that the Runtime writes has words in both languages', () => {
    const said = new Set([...APART, ...LATE].flatMap((all) => all.slice(-2)).flatMap(phrasesIn))
    expect([APART.length > 40, LATE.length > 3, said.size > 50]).toEqual([true, true, true])
    for (const texts of BOTH) expect([...said].filter((one) => { const words = phraseWords(texts, one); return words === null || KEY.test(words) })).toEqual([])
  })

  test('each value is said by its kind and its length, never by itself', () => {
    const kinds = ['nothing', 'yes or no', 'number of 1 digits', 'number of 28 digits', 'text of 4000 signs', 'list of 3', 'record of 2 fields']
    expect(kinds.map((one) => phraseWords(en, one))).toEqual(['nothing', 'yes or no', 'number of 1 digit', 'number of 28 digits', 'text of 4,000 characters', 'list of 3', 'record of 2 fields'])
    expect(kinds.map((one) => phraseWords(de, one))).toEqual(['nichts', 'Ja oder Nein', 'Zahl mit 1 Stelle', 'Zahl mit 28 Stellen', 'Text mit 4.000 Zeichen', 'Liste mit 3', 'Datensatz mit 2 Feldern'])
  })

  test('each way to be wrong is a sentence of its own, for each kind', () => {
    for (const texts of BOTH) {
      const said = APARTS.map((what) => apartWords(texts, 'database', { what, at: null, ours: '1 row', theirs: '2 rows' }))
      for (const words of said) expect(words).not.toMatch(KEY)
      expect(new Set(said).size).toBe(APARTS.length)
    }
    // an index that makes its own needs more than reading
    const right = { what: 'right', at: null, ours: 'an index of its own', theirs: 'everything' } as const
    expect(apartWords(en, 'index', right)).toBe('The login may do more than it should (everything). It needs the right to its own index.')
    expect(apartWords(en, 'database', { ...right, ours: 'only reads', theirs: 'insert, delete' })).toBe('The login may do more than it should (insert, delete). Give the connection one that can only read.')
    expect(apartWords(de, 'database', { what: 'value', at: 'largest', ours: 'number of 38 digits', theirs: 'number of 17 digits' })).toBe('Der größte Wert: Es gibt einen anderen Wert: Zahl mit 17 Stellen und nicht Zahl mit 38 Stellen.')
  })

  test('where it was is said too: a call, the end of a text, a language, a rule, or a name out of the settings', () => {
    const at = (texts: typeof en, where: string) => apartWords(texts, 'model', { what: 'count', at: where, ours: '812', theirs: '1000000' })
    expect(at(en, 'call 3')).toBe('Call 3: We count 812, and it says 1,000,000.')
    expect(at(de, 'call 3')).toBe('Aufruf 3: Wir zählen 812, und es sagt 1.000.000.')
    expect(['the end', 'the beginning', 'calls', 'write', 'search', 'de', 'iban', 'audience_field'].map((where) => at(en, where).split(':')[0])).toEqual(['At the end of the text', 'At the beginning of the text', 'The calls', 'When something is written', 'When somebody searches', 'German', 'account numbers (IBAN)', 'audience_field'])
    const own = new Set(APART.flatMap((all) => phrasesIn(all[1]!)))
    for (const where of own) for (const texts of BOTH) expect(at(texts, where)).not.toMatch(KEY)
  })

  test('a place in a text is said in the words of the reader, and a code of the system stays as it is', () => {
    expect(phraseWords(en, 'the place 5 to 27')).toBe('characters 5 to 27')
    expect(phraseWords(de, '5 to 12, 14 to 20')).toBe('Zeichen 5 bis 12, Zeichen 14 bis 20')
    expect(phraseWords(en, '2500 ms')).toBe('2.5\u00A0s')
    for (const unknown of ['ORA-01031', 'constructor', 'toString', '5 to', '']) expect(phraseWords(en, unknown)).toBeNull()
    // what comes from outside cannot turn the line around
    expect(apartWords(en, 'model', { what: 'refusal', at: null, ours: 'too_long', theirs: 'a\u202Eb' })).not.toContain('\u202E')
  })
})

test('each step of each kind has a name in both languages, and no two of one kind have the same', () => {
  expect(PROOF_KINDS.toSorted()).toEqual(Object.keys(STEPS).toSorted() as typeof PROOF_KINDS[number][])
  for (const texts of BOTH) for (const kind of PROOF_KINDS) {
    const said = STEPS[kind].map((step) => stepWords(texts, { step, about: step === 'zone' ? 'with its zone' : 'x1' }))
    for (const words of said) expect(words).not.toMatch(KEY)
    expect(new Set(said).size).toBe(STEPS[kind].length)
  }
  expect(stepWords(de, { step: 'finds', about: 'hate' })).toContain('Hass')
  expect(stepWords(en, { step: 'zone', about: 'with its zone' })).not.toBe(stepWords(en, { step: 'zone', about: 'without a zone' }))
})

test('why something was not tried is a sentence, and what stood before it is named', () => {
  for (const texts of BOTH) for (const why of ALL_WHYS) expect(whyWords(texts, result({ why }))).not.toMatch(KEY)
  expect(whyWords(en, result({ step: 'near', why: 'before', because: 'make' }))).toContain(stepWords(en, { step: 'make', about: null }))
  expect(whyWords(en, result({ step: 'near' }))).toBeNull()
  // the day on which its maker takes a model away stands without a reason
  expect(BOTH.map((one) => whyWords(one, result({ step: 'ends' as Result['step'], because: '2027-03-01' })))).toEqual(['1 March 2027', '1. März 2027'])
  // what somebody can repair has words, and any other code stays as the system gave it
  expect(BOTH.map((one) => whyWords(one, result({ state: 'refused', because: 'not_trusted' })))).toEqual(['its certificate is not trusted', 'das Zertifikat ist nicht vertrauenswürdig'])
  expect(whyWords(en, result({ state: 'refused', because: 'ORA-01017' }))).toBe('ORA-01017')
})

test('what it measured is said with its unit, and what nobody knows is left out', () => {
  expect(factWords(en, { rows: 100_000, reads: 4 })).toBe('100,000 rows, 4 reads')
  expect(factWords(en, { parts: 10_000, found_of_100: 98, slowest_ms: 42 })).toBe('10,000 parts, slowest answer 42\u00A0ms, 98 of 100 found')
  expect(factWords(en, { calls: 5, ours: 812, theirs: 812, apart: 0 })).toBe('5 questions, ours 812, invoice 812')
  expect(factWords(de, { calls: 5, ours: 812, theirs: 830, apart: 18 })).toBe('5 Fragen, unsere 812, Rechnung 830, Unterschied 18')
  expect([factWords(en, {}), factWords(en, { something_new: 5 })]).toEqual([null, null])
  // `facts: { parts: count, files, ...(isSaid && { found_of_100 }) }`: each name in it
  const names = new Set(SOURCES.flatMap((source) => [...source.matchAll(/\bfacts(?:: | = )\{(.*)/g)].flatMap(([, rest]) => [...rest!.matchAll(/(?<=^ |, |\{ )([a-z][a-z_0-9]*)(?=: |, | \})/g)].map(([, name]) => name!))).filter((name) => !['ours', 'theirs', 'apart', 'ms', 'null'].includes(name)))
  expect(names.size).toBeGreaterThan(15)
  for (const texts of BOTH) expect([...names].filter((name) => KEY.test(factWords(texts, { [name]: 5 }) ?? 'proofs.'))).toEqual([])
})

test('what somebody has to look at stands first, and all others keep their order', () => {
  const all = [result({ step: 'types' as Result['step'] }), result({ step: 'many' as Result['step'], state: 'refused' }), result({ step: 'zone' as Result['step'], state: 'differs' }), result({ state: 'refused' })]
  expect(all.map(isBad)).toEqual([false, false, true, true])
  expect(inOrder(all)).toEqual([all[2]!, all[3]!, all[0]!, all[1]!])
  expect(countsOf(all)).toEqual({ works: 1, refused: 2, differs: 1, not_tried: 0 })
})

test('how it ended, and why the Runtime did not begin, have words too', () => {
  for (const texts of BOTH) for (const why of [null, ...ENDS]) expect(endWords(texts, { why }, 'Books')).not.toMatch(KEY)
  for (const reason of REFUSALS) for (const { t } of BOTH) expect(t(refusedKey(reason)!)).not.toMatch(KEY)
  for (const reason of [null, 'constructor', 'moon']) expect(refusedKey(reason)).toBeNull()
})
