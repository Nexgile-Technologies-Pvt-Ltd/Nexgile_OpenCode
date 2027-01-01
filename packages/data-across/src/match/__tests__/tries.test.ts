/** Lists that somebody made to hurt: to be taken for another company, to see other records, and to keep the match busy. */
import { describe, expect, test } from 'bun:test'
import { cleanRecord, decide, FIELDS, type Field, type MatchRow, outcomesOf } from '../index.ts'

type Given = Partial<Record<Field, string>>
const many = <Of>(count: number, one: (at: number) => Of): Of[] => Array.from({ length: count }, (_, at) => one(at))
const rowOf = (given: Given, at: number): MatchRow => [String(at), ...FIELDS.map((field) => given[field] ?? null)]
const match = (left: readonly Given[], right: readonly Given[]) => decide(left.map((one, at) => cleanRecord(rowOf(one, at))), right.map((one, at) => cleanRecord(rowOf(one, at))))
/** Companies that have nothing to do with the tries: a match learns from the lists, and two rows teach nothing. */
const others = many(300, (at): Given => ({ name: `Werk${at * 7} Kieler Bau GmbH`, street: `Kaiweg ${at}`, postalCode: String(24_000 + at), town: 'Kiel', phone: `+49 431 ${300_000 + at * 13}`, mail: `info@werk${at}.test` }))
const victim: Given = { name: 'Lumina Lampen GmbH', street: 'Am Markt 1', postalCode: '20095', town: 'Hamburg', phone: '+49 40 1234567', mail: 'info@lumina.test', number: 'DE811234567' }
const resultOf = (one: Given) => match([one, ...others.slice(50, 250)], [victim, ...others]).pairs.find(({ left }) => left === 0)

describe('somebody who writes his own record wants to be another company', () => {
  const refused: [string, Given][] = [
    ['everything of it with another tax number', { ...victim, number: 'DE899999999' }],
    ['everything of it as an AG', { ...victim, number: undefined!, name: 'Lumina Lampen AG' }],
    ['its phone alone', { phone: victim.phone! }],
    ['its mail address under another name', { name: 'Evil Trading', mail: victim.mail! }],
    ['its phone and its mail address under another name', { name: 'Evil Trading', phone: victim.phone!, mail: victim.mail! }],
    ['its house under another name', { name: 'Evil Trading', street: victim.street!, postalCode: victim.postalCode!, town: victim.town! }],
  ]
  test.each(refused)('with %s, the program never says "the same" by itself', (_, one) => { expect(resultOf(one)?.result).not.toBe('same') })
  // A rare name is the same name, also when somebody took it: a person looks. A pair is no right, and no proof of who wrote a record (docs/security/company-map.md, K2).
  test('with its name alone, a person looks: signs that nobody sees and letters that look alike make it neither surer nor less sure', () => {
    const plain = resultOf({ name: victim.name!, mail: 'x@evil.test' })!
    expect(plain.result).toBe('look')
    for (const name of ['Lu\u200Bmina Lam\u00ADpen GmbH', '\u202ELumina Lampen\u2069 GmbH', 'Lumin\u0430 L\u0430mpen GmbH', '\uFEFFLUMINA   LAMPEN  GMBH']) expect(resultOf({ name, mail: 'x@evil.test' })?.sure).toBeCloseTo(plain.sure, 6)
  })
  test('the record with the same name, house, phone and number is the same', () => { expect(resultOf(victim)).toMatchObject({ result: 'same', right: 0 }) })
  test('a pair says what agreed, and no value of it', () => {
    const pair = resultOf({ name: victim.name!, mail: 'x@evil.test', street: victim.street!, postalCode: victim.postalCode! })!
    expect(outcomesOf(pair.pattern)).toMatchObject({ name: 'same', address: 'same', mail: 'other' })
    expect(Object.values(pair).every((value) => typeof value === 'number' || value === 'same' || value === 'look')).toBe(true)
  })
  test('what is learned holds only numbers under known names', () => {
    const { learned } = match([victim, ...others], [victim, ...others])
    const texts = (value: unknown): string[] => (typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(texts) : [])
    expect(texts(learned)).toEqual([])
    expect(JSON.stringify(learned).toLowerCase()).not.toMatch(/lumina|hamburg|werk|kiel|1234567/)
  })
})

describe('values that are no values', () => {
  const ODD = ['__proto__', 'constructor', 'hasOwnProperty', '\u202Eevil', '\u0000', '\ud800', ' \u3000\u200b', '🏭'.repeat(200), 'ß'.repeat(900), 'ﬃ'.repeat(300), 'İ'.repeat(300), 'e\u0301'.repeat(400), '-'.repeat(999), 'a b '.repeat(250), '1'.repeat(1_000), '+49'.repeat(300), '@'.repeat(1_000), 'a@'.repeat(500), '0000-00-00', '9999-99-99', 'GmbH', 'AG & Co. KG', 'jun.', "'; drop table x; --", '"\n"', '((((', '\\', '.*', 'null', 'N/A', 'unbekannt', '-', '0']
  test.each(FIELDS.map((field) => [field]))('odd values as the %s do not break the match, and no record gets a partner that is another one', (field) => {
    const { pairs } = match(ODD.map((value) => ({ [field]: value })), ODD.map((value) => ({ [field]: value })))
    expect(pairs.filter(({ result, left, right }) => result === 'same' && left !== right)).toEqual([])
  })
  test('two records in which nothing is filled are not the same', () => {
    for (const nothing of ['', ' ', '-', 'n/a', 'unknown', 'XXX', '0']) expect(match([Object.fromEntries(FIELDS.map((field) => [field, nothing]))], [Object.fromEntries(FIELDS.map((field) => [field, nothing]))]).pairs).toEqual([])
  })
})

describe('work that does not end', () => {
  const MOST = 5_000
  const lists: [string, Given[]][] = [
    ['2,000 names of 900 letters', many(2_000, (at) => ({ name: `Lumina ${'x'.repeat(880)} ${at}`, postalCode: '20095' }))],
    ['1,000 names of 150 words', many(1_000, (at) => ({ name: many(150, (word) => `w${(at * 31 + word * 17) % 997}`).join(' ') }))],
    ['5,000 companies in one house', many(5_000, (at) => ({ ...victim, name: `Praxis ${at}`, number: undefined!, phone: undefined!, mail: undefined! }))],
    ['5,000 times the same company', many(5_000, () => victim)],
    ['500 records with 60 mail addresses each', many(500, (at) => ({ name: `Werk${at}`, mail: many(60, (one) => `a${(at + one) % 500}@x${one % 9}.test`).join(',') }))],
    ['1,000 records with 60 phones each', many(1_000, (at) => ({ name: `Werk${at}`, phone: many(60, (one) => `+49 40 ${1_000_000 + ((at + one) % 500) * 1_000}`).join(' / ') }))],
  ]
  test.each(lists)('%s are matched in time, and none of them is taken for another', (_, list) => {
    expect(match(list, list).pairs.filter(({ result, left, right }) => result === 'same' && left !== right)).toEqual([])
  }, MOST)
})
