/** SAF-5: what an organisation or an area asks of the sentences of every answer, beside what an agent asks of itself. */
import { describe, expect, test } from 'bun:test'
import { addRules, BELOW_ORDER, changesOfRules, joinSourcesRules, joinWorkRules, looserSources, looserWork, OrganizationRulesSchema, readKnownRules, ruleOfAnswers, rulesOfAnswer, type SourcesRule, sourcesRuleOf, underSourcesRule } from '../index.ts'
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

describe('what an answer says of its own work', () => {
  test('alone each of its sentences has to be true, and beside sources for every sentence both hold', () => {
    expect(ruleOfAnswers(null, { below: 'say_so' }, null)).toEqual({ least: '1', below: 'say_so', deeds: 'only' })
    expect(ruleOfAnswers({ least: '0.9', below: 'say_so' }, { below: 'person' }, null)).toEqual({ least: '0.9', below: 'person', deeds: 'too' })
    expect(ruleOfAnswers({ least: '0.9', below: 'person' }, { below: 'say_so' }, null)).toEqual({ least: '0.9', below: 'person', deeds: 'too' })
    expect(ruleOfAnswers({ least: '0.9', below: 'person' }, null, null)).toEqual({ least: '0.9', below: 'person' })
    expect(ruleOfAnswers(null, null, null)).toBeNull()
  })

  test('as the file of an agent says it', () => {
    expect(rulesOfAnswer({ every_sentence: false })).toBeNull()
    expect(rulesOfAnswer({ every_sentence: true })).toEqual({ least: '0.8', below: 'person' })
    // a share is for sources: of its own work every sentence has to be true
    expect(rulesOfAnswer({ every_sentence: false, what_was_done: true, least: '0.5' })).toEqual({ least: '1', below: 'person', deeds: 'only' })
    expect(rulesOfAnswer({ every_sentence: true, what_was_done: true, least: '0.5', below: 'try_again' })).toEqual({ least: '0.5', below: 'try_again', deeds: 'too' })
  })

  test('an agent under a rule gets both, whoever asks for which', () => {
    const [work, sources] = [ruleOfAnswers(null, { below: 'try_again' }, null)!, sourcesRuleOf({ least: '0.7' })]
    expect(underSourcesRule(work, sources)).toEqual({ least: '0.7', below: 'try_again', deeds: 'too' })
    expect(underSourcesRule(sources, work)).toEqual({ least: '0.7', below: 'person', deeds: 'too' })
    expect(underSourcesRule(work, work)).toEqual(work)
  })

  test('two rules for it: the stricter word, and what lets more through is named', () => {
    for (const a of BELOW_ORDER) for (const b of BELOW_ORDER) {
      const both = joinWorkRules({ below: a }, { below: b })!
      expect(both.below).toBe(BELOW_ORDER[Math.max(BELOW_ORDER.indexOf(a), BELOW_ORDER.indexOf(b))]!)
      expect([looserWork({ below: a }, both), looserWork({ below: b }, both)]).toEqual([[], []])
    }
    expect([joinWorkRules(null, { below: 'person' }), joinWorkRules({ below: 'person' }, null), joinWorkRules(null, null)]).toEqual([{ below: 'person' }, { below: 'person' }, null])
    expect([looserWork({ below: 'person' }, null), looserWork({ below: 'person' }, { below: 'say_so' }), looserWork(null, { below: 'say_so' })]).toEqual([['all'], ['below'], []])
  })

  test('it has a place of its own in the rules, so that a Runtime that does not know it asks nobody for a source of every sentence', () => {
    const rules = { content: { whatWasDone: { below: 'say_so' as const } } }
    expect(OrganizationRulesSchema.safeParse(rules).success).toBeTrue()
    expect(readKnownRules(rules)).toEqual({ rules, notKnown: [] })
    expect(OrganizationRulesSchema.safeParse({ content: { whatWasDone: { least: '0.5' } } }).success).toBeFalse()
    expect(changesOfRules({}, rules)).toEqual([{ part: 'what_was_done', before: null, after: 'say_so' }] as never)
    expect(addRules(rules, { content: { whatWasDone: {}, sources: {} } }).content).toEqual({ whatWasDone: { below: 'person' }, sources: {} })
  })
})

describe('nothing that was asked is left out', () => {
  const [sources, work, questions] = [{ least: '0.9', below: 'say_so' }, { below: 'try_again' }, { below: 'person' }] as const
  test('alone, beside one of the others, and beside both', () => {
    expect(ruleOfAnswers(null, null, questions)).toEqual({ least: '1', below: 'person', asks: 'only' })
    expect(ruleOfAnswers(sources, null, questions)).toEqual({ least: '0.9', below: 'person', asks: 'too' })
    expect(ruleOfAnswers(null, work, questions)).toEqual({ least: '1', below: 'person', deeds: 'only', asks: 'too' })
    expect(ruleOfAnswers(sources, work, questions)).toEqual({ least: '0.9', below: 'person', deeds: 'too', asks: 'too' })
  })

  test('as the file of an agent says it', () => {
    expect(rulesOfAnswer({ every_sentence: false, every_question: true, least: '0.5' })).toEqual({ least: '1', below: 'person', asks: 'only' })
    expect(rulesOfAnswer({ every_sentence: true, what_was_done: true, every_question: true, below: 'try_again' })).toEqual({ least: '0.8', below: 'try_again', deeds: 'too', asks: 'too' })
  })

  test('in whatever order an agent and a rule ask for them, all of them hold', () => {
    const all = [ruleOfAnswers({ least: '0.7', below: 'person' }, null, null)!, ruleOfAnswers(null, { below: 'person' }, null)!, ruleOfAnswers(null, null, { below: 'person' })!]
    for (const [a, b, c] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] as const)
      expect(underSourcesRule(all[a]!, joinSourcesRules(all[b]!, all[c]!))).toEqual({ least: '0.7', below: 'person', deeds: 'too', asks: 'too' })
    expect(underSourcesRule(all[2]!, all[2]!)).toEqual(all[2]!)
  })

  test('it has a place of its own in the rules of an organisation', () => {
    const rules = { content: { everyQuestion: { below: 'say_so' as const } } }
    expect(OrganizationRulesSchema.safeParse(rules).success).toBeTrue()
    expect(OrganizationRulesSchema.safeParse({ content: { everyQuestion: { least: '0.5' } } }).success).toBeFalse()
    expect(changesOfRules({}, rules)).toEqual([{ part: 'every_question', before: null, after: 'say_so' }] as never)
    expect(addRules(rules, { content: { everyQuestion: {}, whatWasDone: {} } }).content).toEqual({ everyQuestion: { below: 'person' }, whatWasDone: {} })
  })
})
