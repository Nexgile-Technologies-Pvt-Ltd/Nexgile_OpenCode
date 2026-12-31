/** GRD-5: the topics that an agent speaks about and texts without sense, as people write them, and two levels of them for the same texts. */
import { describe, expect, test } from 'bun:test'
import {
  addRules, asksAsMuch, changesOfRules, ContentSchema, FIT_AWAY, FIT_LIMITS, FIT_RULES, joinOnlyTopics, joinSenseRules, looserSense, type OnlyTopics, onlyTopicsOf, OrganizationRulesSchema, readKnownRules, type SenseRule, senseRuleOf,
  SEVERAL_TOPICS, strictestOf, SURENESS,
} from '../index.ts'
import { PackageContentRulesSchema } from '../../schema/index.ts'

const TOPICS = [{ name: 'Computers', about: 'Laptops, screens and printers', examples: ['My screen stays black'] }, { name: 'Software', about: 'Programs of the company, and how to get one' }, { name: 'Rooms', about: 'Meeting rooms, keys and badges' }]
const problemsOf = (content: unknown, schema: { safeParse: typeof OrganizationRulesSchema.safeParse } = OrganizationRulesSchema) => {
  const read = schema.safeParse(schema === OrganizationRulesSchema ? { content } : content)
  return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
}
const ORDER = { note: 0, say: 1, ask_again: 1, refuse: 2 } as const

describe('as people write it', () => {
  test('one topic with a sentence is enough, and the rest is the usual word', () => {
    expect(problemsOf({ onlyTopics: { topics: [TOPICS[0]] } })).toEqual([])
    expect(onlyTopicsOf({ topics: TOPICS })).toEqual({ topics: TOPICS.map((topic) => ({ examples: [], ...topic })), sure: 'usual', several: 'allowed_part', then: 'say', says: null, away: 'go_on' })
    expect(problemsOf({ sense: {} })).toEqual([])
    expect(senseRuleOf({})).toEqual({ least: '0.8', then: 'ask_again', says: null })
  })
  test('one sentence for everybody, or one for each language', () => {
    for (const says of ['I can only help with computers.', { de: 'Ich helfe nur bei Computern.', any: 'I can only help with computers.' }]) {
      expect(problemsOf({ onlyTopics: { topics: TOPICS, says }, sense: { says } })).toEqual([])
      expect(onlyTopicsOf({ topics: TOPICS, says }).says).toEqual(typeof says === 'string' ? { any: says } : says)
    }
    for (const says of ['', ' ', {}, { German: 'x y' }, { de: '' }, 'x'.repeat(FIT_LIMITS.says + 1)]) expect(problemsOf({ sense: { says } }).join()).toStartWith('content.sense.says')
  })
  test('what it is not', () => {
    const topic = (more: object) => problemsOf({ onlyTopics: { topics: [{ ...TOPICS[0], ...more }] } })
    expect(problemsOf({ onlyTopics: {} })).toHaveLength(1)
    expect(problemsOf({ onlyTopics: { topics: [] } })).toEqual(['content.onlyTopics.topics: names no topic'])
    expect(problemsOf({ onlyTopics: { topics: [TOPICS[0], { ...TOPICS[1], name: 'COMPUTERS' }] } })).toEqual(['content.onlyTopics.topics: has the same name twice'])
    expect(problemsOf({ onlyTopics: { topics: Array.from({ length: FIT_LIMITS.topics + 1 }, (_, at) => ({ name: `T${at}`, about: 'A topic' })) } })).toEqual(['content.onlyTopics.topics: has more than 20'])
    expect(topic({ about: ' a ' })).toEqual(['content.onlyTopics.topics.0.about: needs a sentence that says what belongs to it'])
    // a name stands between other words in what the model reads
    for (const name of ['', 'a\nb', 'say "yes"', '[1]', '</data>', 'x'.repeat(81)]) expect(topic({ name })).toHaveLength(1)
    expect(topic({ examples: Array.from({ length: 11 }, () => 'My screen stays black') })).toEqual(['content.onlyTopics.topics.0.examples: has more than 10'])
    expect(topic({ examples: ['x'.repeat(301)] })).toHaveLength(1)
    for (const least of [0.8, '0.4', '1', '0.999', '80 %']) expect(problemsOf({ sense: { least } })).toHaveLength(1)
    for (const least of ['0.5', '0.8', '0.95', '0.99']) expect(problemsOf({ sense: { least } })).toEqual([])
    expect(problemsOf({ sense: { then: 'hide' } })).toHaveLength(1)
    expect(problemsOf({ onlyTopics: { topics: TOPICS, sure: 'very' } })).toHaveLength(1)
  })
  test('the settings of a Runtime take several lists, and a version of Studio has one', () => {
    const lists = [{ topics: TOPICS }, { topics: [TOPICS[0]] }]
    expect(ContentSchema.safeParse({ onlyTopics: lists }).success).toBe(true)
    expect(ContentSchema.safeParse({ onlyTopics: { topics: TOPICS } }).success).toBe(true)
    expect(ContentSchema.safeParse({ onlyTopics: [] }).success).toBe(false)
    expect(problemsOf({ onlyTopics: lists })).not.toEqual([])
  })
  test('a package writes the same in its own words', () => {
    const problems = (rules: unknown) => problemsOf(rules, PackageContentRulesSchema as never)
    expect(problems({ only_topics: { topics: TOPICS, sure: 'strict', several: 'refuse', then: 'refuse', says: { en: 'No.', de: 'Nein.' }, away: 'wait' }, sense: { least: '0.95', then: 'note', says: 'Please write it again.' } })).toEqual([])
    expect(problems({ sense: {} })).toEqual([])
    expect(problems({ only_topics: { topics: [TOPICS[0], TOPICS[0]] } })).toHaveLength(1)
    expect(problems({ only_topics: { topics: [{ name: 'A', about: '  x  ' }] } })).toEqual(['only_topics.topics.0.about: Write a sentence that says what belongs to it: "Laptops, screens and printers".'])
    expect(problems({ onlyTopics: { topics: TOPICS } })).not.toEqual([])
  })
  test('a program that is older than a word leaves this word out, and says so', () => {
    const read = readKnownRules({ content: { sense: { least: '0.9', and: 'more' }, onlyTopics: { topics: TOPICS } } })
    expect(JSON.stringify(read)).toContain('content.sense')
  })
})

const LISTS: OnlyTopics[] = [[0], [0, 1], [2], [0, 1, 2]].flatMap((which) =>
  SURENESS.flatMap((sure) => SEVERAL_TOPICS.flatMap((several) => FIT_RULES.map((then, at) => onlyTopicsOf({ topics: which.map((one) => TOPICS[one]!), sure, several, then, away: FIT_AWAY[at % 2]! })))))

describe('two levels', () => {
  test('all 9,216 pairs: each list stays, or a stricter one is there for it, and the order does not matter for what goes through', () => {
    expect(LISTS).toHaveLength(96)
    for (const a of LISTS) for (const b of LISTS) {
      const both = joinOnlyTopics([a], [b])
      expect([a, b].every((list) => both.some((one) => asksAsMuch(list, one)))).toBe(true)
      expect(joinOnlyTopics(both, both)).toEqual(both)
      const turned = joinOnlyTopics([b], [a])
      expect(both.every((list) => turned.some((one) => asksAsMuch(list, one)))).toBe(true)
    }
  })
  test('one more topic lets more through, and so does everything that is milder', () => {
    const was = onlyTopicsOf({ topics: TOPICS.slice(0, 2), sure: 'usual', several: 'refuse', then: 'say', away: 'wait' })
    const is = (more: Partial<OnlyTopics>) => asksAsMuch(was, { ...was, ...more })
    const topics = onlyTopicsOf({ topics: TOPICS }).topics
    expect([is({}), is({ topics: topics.slice(0, 1) }), is({ sure: 'strict' }), is({ then: 'refuse' }), is({ then: 'ask_again' }), is({ says: { any: 'No.' } })]).toEqual([true, true, true, true, true, true])
    expect([is({ topics }), is({ topics: [{ ...topics[0]!, about: 'All things' }] }), is({ sure: 'loose' }), is({ several: 'allowed_part' }), is({ then: 'note' }), is({ away: 'go_on' })]).toEqual([false, false, false, false, false, false])
  })
  test('texts without sense: of each part the stricter one, with the words of the level on top', () => {
    const rules: SenseRule[] = ['0.5', '0.8', '0.99'].flatMap((least) => FIT_RULES.map((then) => ({ least, then, says: null })))
    for (const a of rules) for (const b of rules) {
      const both = joinSenseRules(a, b)!
      expect([looserSense(a, both), looserSense(b, both)]).toEqual([[], []])
      expect([a.least, b.least]).toContain(both.least)
      expect(ORDER[both.then]).toBe(Math.max(ORDER[a.then], ORDER[b.then]) as never)
      expect(looserSense(both, joinSenseRules(b, a))).toEqual([])
    }
    expect(joinSenseRules(null, null)).toBeNull()
    const [own, other] = [{ least: '0.8', then: 'say', says: { any: 'Pardon?' } }, { least: '0.8', then: 'ask_again', says: null }] as const
    expect([joinSenseRules(own, other)?.says, joinSenseRules(other, own)?.says, joinSenseRules(null, own), joinSenseRules(own, null)]).toEqual([own.says, own.says, own, own])
    expect([looserSense(own, null), looserSense(null, own), looserSense(own, { least: '0.9', then: 'note', says: null })]).toEqual([['all'], [], ['least', 'then']])
  })
  test('of several lists the strictest rule follows', () => expect([[], ['note'], ['note', 'say'], ['ask_again', 'say'], ['say', 'refuse', 'note']].map((rules) => strictestOf(rules as never))).toEqual(['note', 'note', 'say', 'ask_again', 'refuse']))
})

test('a ready beginning on top of a draft: the topics of the draft stay, and texts without sense get the stricter rule', () => {
  const [mine, more] = [{ content: { onlyTopics: { topics: [TOPICS[0]!] }, sense: { least: '0.9', says: 'Pardon?' } } }, { content: { onlyTopics: { topics: TOPICS }, sense: { then: 'refuse' as const } } }]
  expect(addRules(mine, more).content).toEqual({ onlyTopics: mine.content.onlyTopics, sense: { least: '0.8', then: 'refuse', says: 'Pardon?' } })
  expect(addRules({}, more).content).toEqual(more.content)
  expect(addRules(more, {}).content).toEqual(more.content)
})

test('what is different between two versions stands line by line', () => {
  const rules = (content: object) => OrganizationRulesSchema.parse({ content }) as Parameters<typeof changesOfRules>[0]
  const [none, all] = [rules({}), rules({ onlyTopics: { topics: TOPICS.slice(0, 2) }, sense: {} })]
  expect(changesOfRules(none, all)).toEqual([
    { part: 'only_topics', before: null, after: 'say' }, { part: 'only_topic', what: 'Computers', before: null, after: 'yes' }, { part: 'only_topic', what: 'Software', before: null, after: 'yes' },
    { part: 'only_topics_sure', before: null, after: 'usual' }, { part: 'only_topics_several', before: null, after: 'allowed_part' }, { part: 'only_topics_away', before: null, after: 'go_on' }, { part: 'sense', before: null, after: 'ask_again' }, { part: 'sense_least', before: null, after: '0.8' },
  ])
  expect(changesOfRules(all, rules({ onlyTopics: { topics: [{ ...TOPICS[0]!, examples: ['The printer is out of ink'] }, TOPICS[2]!], sure: 'strict', says: 'Only computers.' }, sense: { least: '0.80', says: 'Pardon?' } }))).toEqual([
    { part: 'only_topic', what: 'Computers', before: 'yes', after: 'yes', fields: ['examples'] }, { part: 'only_topic', what: 'Software', before: 'yes', after: null }, { part: 'only_topic', what: 'Rooms', before: null, after: 'yes' },
    { part: 'only_topics_sure', before: 'usual', after: 'strict' }, { part: 'only_topics_says', before: null, after: null }, { part: 'sense_says', before: null, after: null },
  ])
  // what is written out and what is left out is the same
  expect(changesOfRules(all, rules({ onlyTopics: { topics: TOPICS.slice(0, 2), sure: 'usual', then: 'say', several: 'allowed_part', away: 'go_on' }, sense: { least: '0.8', then: 'ask_again' } }))).toEqual([])
})
