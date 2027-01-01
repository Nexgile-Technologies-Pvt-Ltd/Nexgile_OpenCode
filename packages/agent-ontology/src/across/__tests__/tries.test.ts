/** Keys that say more than they should, and keys that somebody wrote so that the search for a rule does not end. */
import { describe, expect, test } from 'bun:test'
import { examplesOf } from '../examples.ts'
import { findRule } from '../find-rule.ts'
import type { KeyRule } from '../rule.ts'
import { sayRule } from '../say.ts'
import { chance } from '../shape.ts'
import { splitOf } from '../split.ts'
import type { KeySide, RawKey } from '../tried.ts'

const side = (keys: RawKey[]): KeySide => ({ keys, isKey: true })
const ones = (keys: string[]): RawKey[] => keys.map((key) => [key])
const many = <Of>(count: number, one: (at: number) => Of): Of[] => Array.from({ length: count }, (_, at) => one(at))
const shownFor = (lead: RawKey[], other: RawKey[]) => {
  const found = findRule(side(lead), side(other))
  if (!found.ok) throw new Error(JSON.stringify(found))
  return { found, examples: examplesOf({ keys: lead, rule: found.lead.rule }, { keys: other, rule: found.other.rule }) }
}

describe('what the examples of a rule and its words give away', () => {
  const NAMES = ['Schmidt', 'Berger', 'Novak', 'Okafor', 'Lindqvist', 'Haddad']

  test('the name of somebody who has several rows is in no example', () => {
    const lead = ones(many(60, (at) => `${NAMES[at % 6]}-${1_000 + at * 37}`))
    const { found, examples } = shownFor(lead, lead.map(([key]) => [key!.toUpperCase().replace('-', '')]))
    expect(examples.length).toBeGreaterThan(0)
    for (const name of NAMES) expect(JSON.stringify([found, examples]).toLowerCase()).not.toContain(name.toLowerCase())
  })
  test('the address of a mail keeps its shape and the company, and nobody is in it', () => {
    const lead = ones(many(50, (at) => `${['anna', 'ben', 'cleo', 'dana'][at % 4]}.${NAMES[at % 3]!.toLowerCase()}${at}@acme.test`))
    const { examples } = shownFor(lead, lead.map(([key]) => [key!.toUpperCase()]))
    for (const { lead: [key] } of examples) expect(key).toMatch(/^[a-z]+\.[a-z]+\d+@acme\.test$/)
    expect(JSON.stringify(examples).toLowerCase()).not.toMatch(/anna|ben\.|cleo|dana|schmidt|berger|novak/)
  })
  test('a name and a day of birth as one key: both are other ones in the example', () => {
    const lead = many(80, (at): RawKey => [NAMES[at % 6]!, `19${50 + (at % 40)}-0${1 + (at % 9)}-1${at % 10}`])
    const { examples } = shownFor(lead, lead.map(([name, day]) => [`${name}|${day}`]))
    const there = new Set(lead.map((key) => key.join('|')))
    for (const { lead: key } of examples) { expect(NAMES).not.toContain(key[0]!); expect(there.has(key.join('|'))).toBe(false) }
  })
  test('a country, a year and a text that every key has stay, so that a person knows the keys again', () => {
    const lead = ones(many(90, (at) => `KUNDE-${['DE', 'AT', 'CH'][at % 3]}-2024-${2_000 + at * 13}`))
    const { examples } = shownFor(lead, lead.map(([key]) => [key!.replaceAll('-', '/')]))
    for (const { lead: [key] } of examples) expect(key).toMatch(/^KUNDE-(?:DE|AT|CH)-2024-\d{4}$/)
  })
  test('the example of a shape is a key that nobody has, also where nearly all are taken', () => {
    const lead = ones([...many(9, (at) => `A${at + 1}`), ...many(9, (at) => `K${at + 10}/24`)])
    const split = splitOf(side(lead), side(ones(many(18, (at) => String(at + 1)))), { lead: 0.5, other: 0.5 })
    expect(split?.parts).toHaveLength(2)
    for (const { like } of split!.parts) expect(lead.map(([key]) => key)).not.toContain(like)
    expect(split!.parts.map(({ like }) => like)).toContain('A#')
  })
  test('half of an account number is no text that a rule takes off', () => {
    const found = findRule(side(ones(many(9, (at) => `DE8937040044053201300${at}`))), side(ones(many(9, String))))
    expect(JSON.stringify(found)).not.toMatch(/[0-9]{7}/)
  })
  test('what is found holds no key and no part of one, whatever the keys are', () => {
    for (const make of [(at: number) => `${NAMES[at % 6]}${at * 7_919 + 100_003}`, (at: number) => `+49 30 ${at * 7_919 + 100_003}`, (at: number) => `geheim${at * 7_919 + 100_003}@acme.test`]) {
      const keys = many(40, make)
      const said = JSON.stringify(findRule(side(ones(keys)), side(ones(keys.map((key) => key.toLowerCase().replace(/[^a-z0-9]/g, ''))))))
      for (let at = 0; at < 40; at++) expect(said).not.toContain(String(at * 7_919 + 100_003))
    }
  })
  test('a sign that nobody can see is called by its number in the words of a rule', () => {
    const rule: KeyRule = { columns: [0, 1], between: '\u202E', steps: [{ do: 'after', text: '\u200B' }, { do: 'start_off', text: 'C\u2066-' }] }
    expect(sayRule(rule, ['a', 'b'])).toBe('"a" and "b" together, with "U+202E" between them, only what stands after "U+200B", take "CU+2066-" off')
    expect(sayRule({ steps: [{ do: 'after', text: ' ' }] })).toBe('only what stands after " "')
  })
})

describe('work that does not end', () => {
  const next = chance(7)
  const pick = <Of>(list: readonly Of[]): Of => list[next(list.length)]!
  const wild = (count: number): string[] => many(count, (at) => `${pick(['ab', 'CD', 'eF', 'gh', 'IJ'])}${pick(['-', '/', '.', '_', '#'])}00${at * 7 + 100_000}${pick(['-', '/', '.', '_', '#'])}${pick(['x', 'Y', 'zz', 'Q', 'r'])}`)
  const withCountry = (keys: string[]): RawKey[] => keys.map((key) => [pick(['DE', 'at', 'CH']), key])

  test('3,000 keys with every sign and every beginning, in two columns, find their rule in time', () => {
    const found = findRule(side(withCountry(wild(3_000))), side(ones(wild(3_000))))
    expect(found).toMatchObject({ ok: true, lead: { found: 3_000 }, other: { found: 3_000 } })
  }, 5_000)
  test('3,000 such keys without any partner say so in time', () => {
    const letters = wild(3_000).map((key) => key.replace(/[0-9]/g, (digit) => 'abcdefghij'[Number(digit)]!))
    expect(findRule(side(withCountry(wild(3_000))), side(ones(letters)))).toEqual({ ok: false, why: 'no_rule' })
  }, 10_000)
  test('keys of 200 letters that are all the same but for their end cost nothing more', () => {
    expect(findRule(side(ones(many(3_000, (at) => `${'x'.repeat(190)}${at}`))), side(ones(many(3_000, (at) => `${'y'.repeat(190)}${at}`))))).toMatchObject({ ok: true })
  }, 5_000)
})
