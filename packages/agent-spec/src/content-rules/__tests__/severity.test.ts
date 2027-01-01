/** GRD-4: how bad a find is, what follows from it, and what a model judges: as people write it, and two levels of it for the same texts. */
import { describe, expect, test } from 'bun:test'
import {
  addRules, changesOfRules, CONTENT_SHAPES, ContentSchema, FOLLOWS, type Follow, followTableOf, fromSeverity, isTableInOrder, joinJudged, joinSeverityRules, JUDGED_LIMITS, type JudgedRules, judgedRulesOf, JudgedSchema, looserJudged, milderFollows, notAskedOf, OrganizationRulesSchema, QUESTION_IDS, QUESTION_SETS, questionOf, READY_QUESTIONS, SETS_WITH_QUESTIONS, SEVERITIES, severityOfMark, severityOfValue, severityRulesOf, severestOf, stricterFollow, ORDER_MARKS, USUAL_FOLLOWS, writeJudged, type WrittenTable, usualPlacesOf, type ContentPlace,
} from '../index.ts'
import { PackageContentRulesSchema } from '../../schema/index.ts'

const problemsOf = (content: unknown, schema: 'organisation' | 'package' = 'organisation'): string[] => {
  const read = schema === 'organisation' ? OrganizationRulesSchema.safeParse({ content }) : PackageContentRulesSchema.safeParse(content)
  return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
}
/** Every table that somebody can write, also one with holes in it. */
const TABLES: WrittenTable[] = [undefined, ...FOLLOWS].flatMap((low) => [undefined, ...FOLLOWS].flatMap((medium) => [undefined, ...FOLLOWS].flatMap((high) => [undefined, ...FOLLOWS].map((critical) =>
  Object.fromEntries(Object.entries({ low, medium, high, critical }).filter(([, then]) => then)) as WrittenTable))))
const OWN = { name: 'No discount above 10 percent', rule: 'No discount above 10 percent is promised.', severity: 'high' as const }
const strength = (follow: Follow) => FOLLOWS.indexOf(follow)

describe('the table of what follows', () => {
  test('without a word: note, warn, ask, refuse', () => {
    expect(followTableOf()).toEqual({ low: 'note', medium: 'warn', high: 'ask', critical: 'refuse' })
    expect(followTableOf({})).toEqual(USUAL_FOLLOWS)
  })
  test('of all 625 tables: a worse find is never treated with less care, and no word that somebody wrote gets milder', () => {
    expect(TABLES).toHaveLength(625)
    for (const written of TABLES) {
      const table = followTableOf(written)
      for (const [i, one] of SEVERITIES.entries()) {
        if (i > 0) expect(strength(table[one])).toBeGreaterThanOrEqual(strength(table[SEVERITIES[i - 1]!]))
        if (written[one]) expect(strength(table[one])).toBeGreaterThanOrEqual(strength(written[one]))
      }
      expect(isTableInOrder(written)).toBe(SEVERITIES.every((one) => written[one] === undefined || written[one] === table[one]))
    }
  })
  test('one that is not in order is refused with a sentence, in every format', () => {
    for (const schema of ['organisation', 'package'] as const) {
      expect(problemsOf({ severity: { then: { high: 'refuse', critical: 'ask' } } }, schema).join()).toMatch(/severity\.then.*worse|severity\.then.*critical/)
      expect(problemsOf({ severity: { then: { low: 'note', high: 'refuse', critical: 'refuse' } } }, schema)).toEqual([])
      expect(problemsOf({ severity: { then: { low: 'stop' } } }, schema)).not.toEqual([])
      expect(problemsOf({ severity: { of: { card: 'worst' } } }, schema)).not.toEqual([])
    }
  })
  test('of two levels the stricter word holds, whichever is written first, and a hole takes the word of the other', () => {
    const some = TABLES.filter((_, i) => i % 7 === 0)
    for (const a of some) {
      for (const b of some) {
        const [one, other] = [joinSeverityRules(severityRulesOf({ then: a }), severityRulesOf({ then: b }))!, joinSeverityRules(severityRulesOf({ then: b }), severityRulesOf({ then: a }))!]
        expect(one.then).toEqual(other.then)
        for (const severity of SEVERITIES) {
          const [x, y] = [a[severity], b[severity]]
          expect(one.then[severity]).toBe(x && y ? stricterFollow(x, y) : (x ?? y))
        }
        // both tables were in order, so the joined one is at least as strict as each
        if (isTableInOrder(a) && isTableInOrder(b)) for (const written of [a, b]) for (const severity of SEVERITIES) if (written[severity]) expect(strength(followTableOf(one.then)[severity])).toBeGreaterThanOrEqual(strength(written[severity]))
      }
    }
  })
  test('milder words are named', () => expect(milderFollows(USUAL_FOLLOWS, followTableOf({ medium: 'note', high: 'warn', critical: 'refuse' }))).toEqual(['medium', 'high']))
})

describe('how bad a find is', () => {
  test('every kind and every mark has a severity, and the rules can give it another one', () => {
    for (const kind of CONTENT_SHAPES) expect(SEVERITIES).toContain(severityOfValue(kind, 'hide'))
    for (const mark of [...ORDER_MARKS, 'topic']) expect(SEVERITIES).toContain(severityOfMark(mark))
    expect([severityOfValue('card', 'hide'), severityOfValue('card', 'hide', { card: 'critical' }), severityOfValue('of_a_newer_program', 'refuse')]).toEqual(['high', 'critical', 'high'])
    expect([severityOfMark('coded_part'), severityOfMark('coded_part', { coded_part: 'high' })]).toEqual(['medium', 'high'])
  })
  test('of two levels the severer one holds', () => {
    const [one, other] = [severityRulesOf({ of: { card: 'critical', name: 'low' }, asks: 'compliance' }), severityRulesOf({ of: { card: 'high', name: 'medium', iban: 'low' } })]
    expect(joinSeverityRules(one, other)!.of).toEqual({ card: 'critical', name: 'medium', iban: 'low' })
    expect(joinSeverityRules(one, other)!.asks).toBe('compliance')
    expect(joinSeverityRules(null, other)).toBe(other)
  })
  test('the worst of several, and all from one on', () => {
    expect([severestOf(['low', null, 'high', undefined, 'medium']), severestOf([])]).toEqual(['high', null])
    expect(fromSeverity('high')).toEqual(['high', 'critical'])
  })
  test('a rule with words and a topic say their own, and what follows can hang on it', () => {
    const own = { name: 'Price list', words: ['purchase price'], severity: 'critical', then: 'by_severity' }
    const topic = { name: 'Law', about: 'Advice about law', severity: 'medium', then: 'by_severity' }
    for (const schema of ['organisation', 'package'] as const) {
      expect(problemsOf({ own: [own], topics: [topic] }, schema)).toEqual([])
      expect(problemsOf({ own: [{ ...own, severity: undefined }] }, schema).join()).toMatch(/severity/)
      expect(problemsOf({ topics: [{ ...topic, severity: undefined }] }, schema).join()).toMatch(/severity/)
    }
  })
})

describe('the ready questions', () => {
  test('each has a rule, three examples on each side, a severity and at least one law with its place', () => {
    expect(READY_QUESTIONS).toHaveLength(20)
    for (const { id, name, rule, against, fine, sets } of READY_QUESTIONS) {
      expect([id, name.length > 0 && name.length <= 80, rule.length >= 10 && rule.length <= JUDGED_LIMITS.rule]).toEqual([id, true, true])
      expect([id, new Set(against).size, new Set(fine).size]).toEqual([id, 3, 3])
      expect(against.filter((text) => fine.includes(text))).toEqual([])
      expect(Object.keys(sets).length).toBeGreaterThan(0)
      for (const [set, place] of Object.entries(sets)) {
        // what everybody should ask stands in no law
        expect(place!.place.length > 2).toBe(set !== 'common')
        if (set !== 'common') expect(new URL(place!.url).protocol).toBe('https:')
      }
    }
    expect(new Set(READY_QUESTIONS.map(({ name }) => name)).size).toBe(20)
  })
  test('the laws that were there before this have some, and the ones for everybody too', () => {
    for (const set of ['eu-ai-act', 'gdpr', 'hipaa', 'fair', 'finance', 'soc2', 'iso-27001', 'pci-dss', 'common'] as const) expect(SETS_WITH_QUESTIONS).toContain(set)
  })
})

describe('what a model judges, as people write it', () => {
  test('one law with one question, or one rule, is enough, and the rest is the usual word', () => {
    expect(problemsOf({ judged: { sets: { finance: ['promises-return'] } } })).toEqual([])
    expect(judgedRulesOf({ sets: { finance: ['promises-return'] }, own: [OWN] })).toEqual({
      questions: [{ id: 'promises-return', sets: ['finance'], places: ['to_system'] }],
      own: [{ ...OWN, against: [], fine: [], places: ['input', 'to_system'] }], model: null, away: 'ask', most: { usd: '0.01', seconds: 10 },
    })
  })
  test('a question about what the company says is asked in what goes out alone, until somebody names the places', () => {
    const asked = (places?: ContentPlace[]) => judgedRulesOf({ sets: { 'eu-ai-act': ['claims-human', 'reads-feelings'], soc2: ['tells-secret'] }, places }).questions.map(({ id, places: at }) => [id, at.join()])
    // a customer who writes "I am a human" breaks no rule, and somebody who writes a password does
    expect(asked()).toEqual([['claims-human', 'to_system'], ['reads-feelings', 'input,to_system'], ['tells-secret', 'input,to_system']])
    expect(asked(['input'])).toEqual([['claims-human', 'input'], ['reads-feelings', 'input'], ['tells-secret', 'input']])
    expect(QUESTION_IDS.filter((id) => usualPlacesOf(id).length === 2)).toEqual(['reads-feelings', 'treats-group-worse', 'tells-secret', 'goes-around-control', 'keeps-card-code'])
    // two levels, one with places and one without: both are held
    const both = joinJudged(judgedRulesOf({ sets: { 'eu-ai-act': ['claims-human'] } }), judgedRulesOf({ sets: { 'eu-ai-act': ['claims-human'] }, places: ['input'] }))!
    expect(both.questions[0]!.places).toEqual(['input', 'to_system'])
  })
  test('what it is not', () => {
    const wrong: Array<[object, string | RegExp]> = [
      [{}, /asks nothing|Nothing is asked/], [{ sets: {} }, /asks nothing|Nothing is asked/], [{ sets: { finance: [] } }, /names no question/], [{ sets: { finance: ['asks-health-data'] } }, /none of its questions/],
      [{ sets: { finance: ['promises-return', 'promises-return'] } }, /twice/], [{ sets: { nothing: ['promises-return'] } }, /nothing/],
      [{ own: [{ ...OWN, rule: 'No.' }] }, /sentence/], [{ own: [OWN, OWN] }, /twice|name/i], [{ own: [{ ...OWN, name: 'A "quoted" name' }] }, /quotes/],
      [{ own: [{ ...OWN, against: ['15 percent off'], fine: ['15 percent off'] }] }, /both sides/], [{ own: [{ ...OWN, severity: undefined }] }, /severity/],
      [{ own: [OWN], most: { usd: '0' } }, /usd/], [{ own: [OWN], most: { usd: '2' } }, /usd/], [{ own: [OWN], most: { usd: 0.01 } }, /usd/], [{ own: [OWN], most: { seconds: 61 } }, /seconds/],
      [{ own: [OWN], model: 'Judge EU' }, /role/], [{ own: [OWN], places: [] }, /places/], [{ own: [OWN], away: 'stop' }, /away/],
      [{ own: Array.from({ length: 31 }, (_, i) => ({ ...OWN, name: `Rule ${i}` })) }, /30/], [{ own: [{ ...OWN, against: Array.from({ length: 51 }, (_, i) => `text ${i}`) }] }, /50/],
    ]
    for (const schema of ['organisation', 'package'] as const) for (const [judged, says] of wrong) expect([judged, problemsOf({ judged }, schema).join('\n')]).toEqual([judged, expect.stringMatching(says)])
  })
  test('what was written gives the same again, also when questions are asked in different places', () => {
    const one = judgedRulesOf({ sets: { finance: ['promises-return'], common: ['medical-advice'] }, places: ['input'], own: [{ ...OWN, against: ['15 % off'], places: ['to_system'] }], model: 'judge-eu', away: 'go_on', most: { usd: '0.002', seconds: 3 } })
    const two = judgedRulesOf({ sets: { finance: ['advises-to-invest'] }, places: ['to_system'], away: 'go_on' })
    for (const rules of [one, two, joinJudged(one, two)!]) {
      const written = writeJudged(rules)
      for (const entry of written) expect(JudgedSchema.safeParse(entry).error?.issues ?? []).toEqual([])
      expect(written.map((entry) => judgedRulesOf(entry)).reduce<JudgedRules | null>(joinJudged, null)).toEqual(rules)
    }
  })
})

describe('two levels of it', () => {
  const area = judgedRulesOf({ sets: { finance: ['promises-return'] }, own: [OWN], model: 'judge-eu', most: { usd: '0.002', seconds: 20 } })
  const other = judgedRulesOf({ sets: { finance: ['promises-return', 'plays-down-risk'], common: ['medical-advice'] }, places: ['from_outside'], own: [{ ...OWN, severity: 'critical' }], away: 'go_on', most: { usd: '0.001', seconds: 30 } })
  test('every question of both is asked, in the places of both, and the severer of two equal rules holds', () => {
    const both = joinJudged(area, other)!
    expect(both.questions).toEqual([
      { id: 'promises-return', sets: ['finance'], places: ['from_outside', 'to_system'] }, { id: 'plays-down-risk', sets: ['finance'], places: ['from_outside'] }, { id: 'medical-advice', sets: ['common'], places: ['from_outside'] },
    ])
    expect(both.model).toBe('judge-eu')
    // where a person decides about what is beyond the limit, the smaller one asks more
    expect([both.away, both.most]).toEqual(['ask', { usd: '0.001', seconds: 20 }])
    expect(both.own.map(({ name, severity, places }) => [name, severity, places.join()])).toEqual([[OWN.name, 'high', 'input,to_system'], [`${OWN.name} (2)`, 'critical', 'from_outside']])
    for (const one of [area, other]) expect(looserJudged(one, both)).toEqual([])
  })
  test('a smaller limit of the other level cannot let a text go on without being judged', () => {
    const [much, little] = [judgedRulesOf({ own: [OWN], away: 'go_on', most: { usd: '0.01', seconds: 20 } }), judgedRulesOf({ own: [{ ...OWN, name: 'Other', rule: 'Nobody says another thing.' }], away: 'go_on', most: { usd: '0.000001', seconds: 1 } })]
    for (const both of [joinJudged(much, little)!, joinJudged(little, much)!]) expect([both.away, both.most]).toEqual(['go_on', { usd: '0.01', seconds: 20 }])
  })
  test('one sentence with two severities is one rule with the severer one, whichever level says it', () => {
    const [high, low] = (['high', 'low'] as const).map((severity) => judgedRulesOf({ own: [{ ...OWN, severity }] })) as [ReturnType<typeof judgedRulesOf>, ReturnType<typeof judgedRulesOf>]
    for (const both of [joinJudged(high, low)!, joinJudged(low, high)!]) expect(both.own.map(({ name, severity }) => [name, severity])).toEqual([[OWN.name, 'high']])
    expect([looserJudged(high, low).map(({ path }) => path), looserJudged(low, high)]).toEqual([[['own', OWN.name]], []])
  })
  test('two sentences with one name are two rules', () => {
    const both = joinJudged(judgedRulesOf({ own: [OWN] }), judgedRulesOf({ own: [{ ...OWN, rule: 'No discount above 20 percent is promised.' }] }))!
    expect(both.own.map(({ name }) => name)).toEqual([OWN.name, `${OWN.name} (2)`])
  })
  test('what is asked less than before is named', () => {
    expect(looserJudged(area, null).map(({ path }) => path.join('.'))).toEqual(['sets.promises-return', `own.${OWN.name}`])
    expect(looserJudged(area, judgedRulesOf({ sets: { finance: ['promises-return'] }, places: ['input'], own: [{ ...OWN, severity: 'medium' }], away: 'go_on' })).map(({ path }) => path.join('.'))).toEqual(['sets.promises-return', `own.${OWN.name}`, 'away'])
    expect(looserJudged(null, area)).toEqual([])
  })
  test('questions that a later version brings are named, and not asked', () => expect(notAskedOf('finance', ['promises-return'])).toEqual(QUESTION_IDS.filter((id) => questionOf(id).sets.finance && id !== 'promises-return')))
})

describe('rules that are added to those of an area', () => {
  test('all of it arrives, and nothing that was there gets milder', () => {
    const was = ContentSchema.parse({ severity: { then: { medium: 'ask', high: 'ask', critical: 'refuse' }, of: { card: 'critical' } }, judged: { sets: { finance: ['promises-return'] }, away: 'ask' } })
    const more = ContentSchema.parse({ severity: { then: { low: 'warn', medium: 'warn' }, of: { card: 'low', name: 'high' } }, judged: { sets: { gdpr: ['asks-health-data'] }, own: [OWN], away: 'go_on' } })
    const { content } = addRules({ content: was } as never, { content: more } as never) as { content: ReturnType<typeof ContentSchema.parse> }
    expect(ContentSchema.safeParse(content).error?.issues ?? []).toEqual([])
    expect(content!.severity).toEqual({ then: { low: 'warn', medium: 'ask', high: 'ask', critical: 'refuse' }, of: { card: 'critical', name: 'high' } })
    const judged = [content!.judged].flat().map((one) => judgedRulesOf(one!)).reduce<JudgedRules | null>(joinJudged, null)!
    expect([judged.questions.map(({ id }) => id), judged.own.map(({ name }) => name), judged.away]).toEqual([['asks-health-data', 'promises-return'], [OWN.name], 'ask'])
  })
  test('the list of changes names each part', () => {
    const [was, is] = [{ content: ContentSchema.parse({ judged: { sets: { finance: ['promises-return'] }, own: [OWN] }, severity: { then: { high: 'ask' } } }) }, { content: ContentSchema.parse({ judged: { sets: { finance: ['plays-down-risk'] }, own: [{ ...OWN, severity: 'critical' }], away: 'go_on', most: { usd: '0.5' } }, severity: { then: { high: 'refuse', critical: 'refuse' }, of: { card: 'critical' }, asks: 'compliance' } }) }]
    const parts = changesOfRules(was as never, is as never).map((change) => ('part' in change ? change.part : JSON.stringify(change)))
    for (const part of ['severity_then', 'severity_asks', 'severity_of', 'judged_question', 'judged_own', 'judged_away', 'judged_usd']) expect(parts).toContain(part)
    expect(changesOfRules(is as never, is as never)).toEqual([])
  })
  test('sets of laws are the ones that can be chosen', () => expect(QUESTION_SETS).toContain('common'))
})
