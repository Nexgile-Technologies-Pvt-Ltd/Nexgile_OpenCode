import { describe, expect, test } from 'bun:test'
import { findRule } from '../find-rule.ts'
import { KeyReadingSchema } from '@nexgile/agent-spec/schema'
import { keyBy, readingOf } from '../rule.ts'
import { PAIRS, type Pair } from './pairs.ts'

/** Two raw keys meet by a rule exactly when they meet by what is right. */
const meets = (lead: readonly (readonly (string | null)[])[], other: readonly (readonly (string | null)[])[], left: (key: readonly (string | null)[]) => string | null, right: (key: readonly (string | null)[]) => string | null): string[] => {
  const there = new Map<string, string[]>()
  for (const key of other) { const common = right(key); if (common !== null) there.set(common, [...(there.get(common) ?? []), key.join('|')]) }
  return lead.flatMap((key) => { const common = left(key); return common === null ? [] : (there.get(common) ?? []).map((one) => `${key.join('|')} ${one}`) }).sort()
}
const filled = (keys: Pair['lead']) => keys.filter((key) => key.every((part) => part !== null && part.trim() !== ''))

describe('the rule of two columns', () => {
  expect(PAIRS.length).toBe(25)
  for (const pair of PAIRS) {
    test(pair.name, () => {
      const [isLead, isOther] = pair.isKey ?? [true, true]
      const found = findRule({ keys: pair.lead, isKey: isLead }, { keys: pair.other, isKey: isOther })
      if (pair.right === null) { expect(found).toMatchObject({ ok: false, why: pair.why! }); return }
      if (!found.ok) throw new Error(JSON.stringify(found))
      const [lead, other] = [filled(pair.lead), filled(pair.other)]
      expect(meets(lead, other, (key) => keyBy(found.lead.rule, key), (key) => keyBy(found.other.rule, key))).toEqual(meets(lead, other, pair.right[0], pair.right[1]))
      expect([found.lead.same, found.other.same]).toEqual([0, 0])
      // a file of the map takes each of them as it is
      for (const { rule } of [found.lead, found.other]) expect(KeyReadingSchema.safeParse(readingOf(rule, ['a', 'b']).reading).error?.issues).toBeUndefined()
      if (process.env.SAY) console.log(pair.name, JSON.stringify([found.lead.rule, found.other.rule]), found.lead.found, found.lead.keys, found.byChance)
    })
  }
})

describe('keys that are all in one range of numbers', () => {
  const range = Array.from({ length: 500 }, (_, at) => 77_310_000 + at * 37)
  const [crm, erp] = [range.map((number) => [`C-${number}`]), range.map((number) => [String(number).padStart(10, '0')])]

  test('the digits that all of them begin with stay in the key: the next range begins with others', () => {
    const found = findRule({ keys: crm, isKey: true }, { keys: erp, isKey: true })
    if (!found.ok) throw new Error(found.why)
    expect([keyBy(found.lead.rule, ['C-88000001']), keyBy(found.other.rule, ['0088000001'])]).toEqual(['88000001', '88000001'])
    expect(keyBy(found.lead.rule, ['C-88310000'])).not.toBe(keyBy(found.lead.rule, ['C-77310000']))
  })

  test('a rule that makes two customers one is not hidden behind one that takes those digits off', () => {
    const found = findRule({ keys: crm, isKey: true }, { keys: [...erp, [String(range[0])]], isKey: true })
    expect(found).toMatchObject({ ok: false, why: 'joins', pair: { other: { same: 1 } } })
  })
})
