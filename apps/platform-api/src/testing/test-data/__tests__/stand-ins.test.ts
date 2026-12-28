/** What stands in for a real value (OLD-8): of its shape, always the same, never one of the originals and nobody's. */
import { describe, expect, test } from 'bun:test'
import { cardValid } from '../../../../../../packages/shared/src/personal-data/checks.ts'
import { isIban, isNationalNumber } from '../../../../../../packages/shared/src/personal-data/text.ts'
import { Chance } from '@nexgile/shared/test-data'
import { sameValue, SeenValues, StandIns, startOf, type StandInsOptions } from '../stand-ins.ts'

const seen = (values: Iterable<string>) => {
  const all = [...values]
  const out = new SeenValues(all.length)
  for (const v of all) out.add(sameValue(v))
  return out
}
const standIns = (kind: StandInsOptions['kind'], values: string[], more: Partial<StandInsOptions> = {}) => new StandIns({ kind, originals: seen(values), chance: new Chance('test'), ...more })
const shape = (value: string) => value.replace(/\p{Lu}/gu, 'A').replace(/\p{Ll}/gu, 'a').replace(/\d/g, '0')

describe('a stand-in', () => {
  test('of a code has its shape and the start that all have', () => {
    const values = Array.from({ length: 500 }, (_, i) => `P-${String(i * 7).padStart(5, '0')}/x`)
    const of = standIns(null, values, { kept: startOf(values) })
    const made = values.map((v) => of.of(v))
    expect(made.every((m) => /^P-\d{5}\/[a-z]$/.test(m))).toBe(true)
    expect(new Set(made).size).toBe(500)
    expect(made.filter((m) => values.includes(m))).toEqual([])
    expect(values.map((v) => of.of(v))).toEqual(made)
  })

  test('gets longer when every value of that length is taken: a thousand numbers of three digits', () => {
    const values = Array.from({ length: 1_000 }, (_, i) => String(i).padStart(3, '0'))
    const of = standIns(null, values)
    const made = values.map((v) => of.of(v))
    expect(new Set([...values, ...made]).size).toBe(2_000)
    expect(Math.max(...made.map((m) => m.length))).toBeLessThanOrEqual(6)
    // and for letters, signs only, and one single value
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
    const more = standIns(null, letters)
    expect(letters.map((l) => more.of(l)).every((m) => /^[A-Z][a-z]+$/.test(m))).toBe(true)
    expect(standIns(null, ['---']).of('---')).toMatch(/^---\d+$/)
    expect(standIns(null, []).of('  ')).toBe('  ')
  })

  test.each([
    ['person_name', ['Anna Schmidt', 'SCHMIDT, ANNA', 'Vogel', 'dr. eva maier', 'n/a', '王小明'], [/^\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+$/u, /^\p{Lu}+, \p{Lu}+$/u, /^\p{Lu}\p{Ll}+$/u, /^\p{Ll}+ \p{Ll}+$/u, /./, /./]],
    ['email', ['Anna.Schmidt@web.example', 'none'], [/^[a-z]+\.[a-z]+\.\d+@example\.test$/, /^[a-z]{4}$/]],
    ['phone', ['+49 171 2345678', '0049 30/123456', '(030) 123 45 67', '+1 415-555-0134', '+423 232 11 22', '110'], [/^\+49 000 \d{7}$/, /^0049 00\/0\d{5}$/, /^\(000\) 0\d\d \d\d \d\d$/, /^\+1 000-\d{3}-\d{4}$/, /^\+423 000 \d\d \d\d$/, /^\d{3}$/]],
    ['card', ['4111 1111 1111 1111', '5500-0000-0000-0004'], [/^4000 00\d\d \d{4} \d{4}$/, /^5000-00\d\d-\d{4}-\d{4}$/]],
    ['iban', ['DE89 3704 0044 0532 0130 00', 'GB82WEST12345698765432'], [/^DE\d\d 0000 0000 \d{4} \d{4} \d\d$/, /^GB\d\dXXXX\d{14}$/]],
    ['ip_address', ['84.17.200.9', '2a02:8109::1'], [/^(?:192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/, /^2001:db8:/]],
    ['address', ['Lange Straße 5, 10115 Berlin', '12 Mill Lane', 'postlagernd'], [/^\p{L}[\p{L} ]+ \d+, \d{5} \p{Lu}\p{Ll}{5}$/u, /^\d+ \p{L}/u, /^[a-z]{11}$/]],
  ] as Array<[StandInsOptions['kind'], string[], RegExp[]]>)('of the kind %s', (kind, values, like) => {
    const of = standIns(kind, values)
    for (const [i, value] of values.entries()) {
      const made = of.of(value)
      expect(made).toMatch(like[i]!)
      expect(sameValue(made)).not.toBe(sameValue(value))
    }
  })

  test('account and card numbers pass their check, and no national number does', () => {
    const ibans = standIns('iban', [])
    const cards = standIns('card', [])
    for (let i = 0; i < 200; i++) {
      expect(isIban(ibans.of(`DE89 3704 0044 0532 01${String(i).padStart(4, '0').slice(0, 2)} ${String(i % 100).padStart(2, '0')}`))).toBe(true)
      expect(cardValid(cards.of(`4111 1111 1111 ${1000 + i}`).replaceAll(' ', ''))).toBe(true)
    }
    const national = standIns('national_id', [])
    for (let i = 0; i < 500; i++) expect(isNationalNumber(national.of(`856-45-${String(i).padStart(4, '0')}`))).toBe(false)
  })

  test('more people than there are names, and more mail addresses', () => {
    const values = Array.from({ length: 20_000 }, (_, i) => `Person ${i}`)
    const names = standIns('person_name', values)
    expect(new Set(values.map((v) => names.of(v))).size).toBe(20_000)
    const single = standIns('person_name', [], { isFirstName: true })
    const made = Array.from({ length: 2_000 }, (_, i) => single.of(`Name${i}`))
    expect(new Set(made).size).toBe(2_000)
    expect(made[0]).toMatch(/^\p{Lu}\p{Ll}+$/u)
  })
})

test('a value that was seen is always known, and hardly another one', () => {
  const all = Array.from({ length: 50_000 }, (_, i) => `value ${i}`)
  const values = seen(all)
  expect(all.every((v) => values.has(v))).toBe(true)
  expect(Array.from({ length: 50_000 }, (_, i) => `other ${i}`).filter((v) => values.has(v)).length).toBeLessThan(500)
})

test('the start that all values have', () => {
  expect([startOf(['P-01', 'P-2', '']), startOf(['P-01', 'Q-01']), startOf(['KD-1', 'KE-1']), startOf(['AB', 'ABC']), startOf(['AB', 'AB']), startOf(['17']), startOf([]), startOf(['a very long start 1'])]).toEqual([2, 0, 1, 0, 0, 0, 0, 0])
})
