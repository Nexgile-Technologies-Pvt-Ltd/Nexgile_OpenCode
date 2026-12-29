/** SAF-5: what an organisation or an area asks of the sentences of every answer, beside what an agent asks of itself. */
import { describe, expect, test } from 'bun:test'
import { BELOW_ORDER, joinSourcesRules, looserSources, OrganizationRulesSchema, readKnownRules, type SourcesRule, sourcesRuleOf, underSourcesRule } from '../index.ts'
import { BELOW } from '../../schema/index.ts'

const SHARES = ['0.5', '0.8', '0.95', '1']
const ALL: SourcesRule[] = SHARES.flatMap((least) => BELOW_ORDER.map((below) => ({ least, below })))
const problemsOf = (sources: unknown) => {
  const read = OrganizationRulesSchema.safeParse({ content: { sources } })
  return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
}

describe('two rules for the same answers', () => {
  test('of each part the stricter one, whichever comes first: all 144 pairs', () => {
    let count = 0
    for (const a of ALL) for (const b of ALL) {
      const both = joinSourcesRules(a, b)!
      expect(both).toEqual({ least: SHARES[Math.max(SHARES.indexOf(a.least), SHARES.indexOf(b.least))]!, below: BELOW_ORDER[Math.max(BELOW_ORDER.indexOf(a.below), BELOW_ORDER.indexOf(b.below))]! })
      expect([looserSources(a, both), looserSources(b, both)]).toEqual([[], []])
      expect(joinSourcesRules(both, a)).toEqual(both)
      count++
    }
    expect(count).toBe(144)
  })
  test('one alone is as it is, and none is none', () => {
    for (const one of ALL) expect([joinSourcesRules(one, null), joinSourcesRules(null, one)]).toEqual([one, one])
    expect(joinSourcesRules(null, null)).toBeNull()
  })
  test('the order knows each word of the format', () => expect([...BELOW_ORDER].sort()).toEqual([...BELOW].sort()))
  test('what lets more through is named', () => {
    const was: SourcesRule = { least: '0.8', below: 'try_again' }
    expect([null, { least: '0.79', below: 'try_again' } as const, { least: '0.8', below: 'say_so' } as const, { least: '0.5', below: 'say_so' } as const, { least: '0.80', below: 'person' } as const].map((is) => looserSources(was, is))).toEqual([['all'], ['least'], ['below'], ['least', 'below'], []])
    expect(looserSources(null, null)).toEqual([])
    expect(looserSources(null, was)).toEqual([])
  })
})

test('an agent under a rule: the higher share, and its own way unless that lets an answer go on without a person', () => {
  for (const own of ALL) {
    expect(underSourcesRule(own, null)).toBe(own)
    for (const rule of ALL) {
      const holds = underSourcesRule(own, rule)
      expect(holds.least).toBe(SHARES[Math.max(SHARES.indexOf(own.least), SHARES.indexOf(rule.least))]!)
      expect(holds.below).toBe(own.below === 'say_so' ? rule.below : own.below)
      // `say_so` is left only where both say it
      expect(holds.below === 'say_so').toBe(own.below === 'say_so' && rule.below === 'say_so')
    }
  }
})

describe('as people write it', () => {
  test('empty means 80 % and a person, and each part can stand alone', () => {
    expect([{}, { least: '0.9' }, { below: 'say_so' as const }].map(sourcesRuleOf)).toEqual([{ least: '0.8', below: 'person' }, { least: '0.9', below: 'person' }, { least: '0.8', below: 'say_so' }])
    for (const right of [{}, { least: '0.01' }, { least: '1' }, { least: '1.00', below: 'try_again' }]) expect(problemsOf(right)).toEqual([])
  })
  test('what it is not', () => {
    for (const wrong of [{ least: 0.8 }, { least: '0' }, { least: '0.805' }, { least: '1.1' }, { least: '80 %' }]) expect(problemsOf(wrong)).toEqual([expect.stringMatching(/^content\.sources\.least: /)])
    expect(problemsOf({ below: 'stop' })).toEqual([expect.stringMatching(/^content\.sources\.below: /)])
    // it is on when it is there, and which model reads is for the agent to say
    expect(problemsOf({ every_sentence: false })).toHaveLength(1)
    expect(problemsOf({ model: 'small' })).toHaveLength(1)
    expect(problemsOf(null)).toHaveLength(1)
  })
  test('a word of a newer Studio is left out, and the careful one holds', () => {
    expect(readKnownRules({ content: { sources: { least: '0.9', below: 'ask_twice' } } })).toEqual({ rules: { content: { sources: { least: '0.9' } } }, notKnown: ['content.sources.below'] })
  })
})
