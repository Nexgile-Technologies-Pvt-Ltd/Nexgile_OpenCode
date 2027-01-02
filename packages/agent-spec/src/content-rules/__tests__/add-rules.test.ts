/** SAF-2: one set of rules on top of another one. */
import { describe, expect, test } from 'bun:test'
import { addRules, changesOfRules, CONTENT_RULES, HARM_RULES, harmLevels, HARM_LEVELS, type OrganizationRules, OrganizationRulesSchema } from '../index.ts'

const places = (then: string, place = 'to_model') => ({ content: { places: { [place]: { iban: then } } } }) as OrganizationRules
const harm = (rule: unknown) => ({ content: { harm: { places: { input: { hate: rule } } } } }) as OrganizationRules

describe('of each kind the stricter holds', () => {
  test('every pair of rules, in both orders', () => {
    for (const a of CONTENT_RULES) for (const b of CONTENT_RULES) {
      const wanted = CONTENT_RULES[Math.max(CONTENT_RULES.indexOf(a), CONTENT_RULES.indexOf(b))]
      expect([a, b, addRules(places(a), places(b)).content!.places!.to_model!.iban]).toEqual([a, b, wanted])
    }
  })
  test('in each place alone', () => {
    expect(addRules(places('hide', 'input'), places('refuse'))).toEqual({ content: { places: { input: { iban: 'hide' }, to_model: { iban: 'refuse' } } } })
  })
  test('harm, level by level; the same for all levels is one word', () => {
    const rules = [...HARM_RULES, { medium: 'refuse' }, { low: 'note', high: 'refuse' }, { high: 'ask' }]
    for (const a of rules) for (const b of rules) {
      const joined = addRules(harm(a), harm(b))
      expect(OrganizationRulesSchema.safeParse(joined).success).toBe(true)
      const [one, two, both] = [a, b, joined.content!.harm!.places!.input!.hate!].map((rule) => harmLevels(rule as never))
      for (const level of HARM_LEVELS) expect(HARM_RULES.indexOf(both![level])).toBe(Math.max(HARM_RULES.indexOf(one![level]), HARM_RULES.indexOf(two![level])))
      if (typeof a === 'string' && a === b) expect(joined.content!.harm!.places!.input!.hate).toBe(a as never)
    }
  })
  test('marks, what follows without an answer, and whom to tell', () => {
    const a: OrganizationRules = { content: { marks: { speaks_to_model: 'approval' }, outsideCheckFails: 'refuse', filesToOutside: { comments: 'approval', open_changes: 'approval' }, harm: { away: 'go_on', tell: ['operator'], says: { refused: { any: 'We cannot take this text in.' } } } } }
    const b: OrganizationRules = { content: { marks: { speaks_to_model: 'note', coded_part: 'approval' }, outsideCheckFails: 'note', filesToOutside: { comments: 'refuse', hidden: 'note' }, harm: { away: 'wait', tell: ['lead', 'operator'], says: { refused: { any: 'Another sentence for them.' }, self_harm: { any: 'Please call somebody.' } } } } }
    expect(addRules(a, b).content).toEqual({
      marks: { speaks_to_model: 'approval', coded_part: 'approval' }, outsideCheckFails: 'refuse', filesToOutside: { open_changes: 'approval', comments: 'refuse', hidden: 'note' },
      harm: { away: 'wait', tell: ['operator', 'lead'], says: { refused: { any: 'We cannot take this text in.' }, self_harm: { any: 'Please call somebody.' } } },
    } as never)
  })
  test('sources of answers: the higher share and the stricter word, and one that is alone stays as it is written', () => {
    const sources = (is: object) => ({ content: { sources: is } }) as OrganizationRules
    expect(addRules(sources({ least: '0.9', below: 'say_so' }), sources({ below: 'try_again' }))).toEqual(sources({ least: '0.9', below: 'try_again' }))
    expect(addRules(sources({ below: 'say_so' }), sources({}))).toEqual(sources({ least: '0.8', below: 'person' }))
    expect(addRules(sources({ least: '0.9' }), {})).toEqual(sources({ least: '0.9' }))
    expect(addRules({}, sources({ least: '0.9' }))).toEqual(sources({ least: '0.9' }))
    expect(addRules({}, sources({}))).toEqual(sources({}))
  })
  test('harm: written as short as somebody would write it, a level only where the rule changes', () => {
    const written = (a: unknown, b: unknown) => addRules(harm(a), harm(b)).content!.harm!.places!.input!.hate
    expect(written({ high: 'ask' }, { medium: 'note' })).toEqual({ medium: 'note', high: 'ask' })
    expect(written({ low: 'note' }, { high: 'refuse' })).toEqual({ low: 'note', high: 'refuse' })
    expect(written({ low: 'note', high: 'refuse' }, { medium: 'ask' })).toEqual({ low: 'note', medium: 'ask', high: 'refuse' })
    expect(written({ low: 'note' }, { medium: 'refuse' })).toEqual({ low: 'note', medium: 'refuse' })
    expect(written('note', { low: 'note' })).toBe('note')
  })

  test('who is told, when only one of the two says it', () => {
    const tells = (tell?: string[]) => ({ content: { harm: { ...(tell && { tell }) } } }) as OrganizationRules
    expect(addRules(tells(['operator']), tells())).toEqual(tells(['operator']))
    expect(addRules(tells(), tells(['operator']))).toEqual(tells(['operator']))
    expect(addRules(tells(), tells())).toEqual(tells())
  })

  test('nobody looked for harm before: now somebody does', () => {
    expect(addRules({ content: { harm: null } }, harm('ask'))).toEqual(harm('ask'))
    expect(addRules({ content: { harm: {} } }, {})).toEqual({ content: { harm: {} } })
  })
})

describe('what somebody has written stays', () => {
  const own = (name: string, then: 'hide' | 'note' | 'refuse' = 'hide') => ({ name, words: ['Bluebird'], then })
  test('a rule or a subject with the same name is not touched, and new ones come after', () => {
    const topic = { name: 'Law', about: 'Advice about a lawsuit.' }
    const joined = addRules({ content: { own: [own('Projects', 'note')], topics: [topic] } }, { content: { own: [own('Projects', 'refuse'), own('Numbers')], topics: [{ ...topic, then: 'note' }, { name: 'Medicine', about: 'Advice about an illness.' }] } })
    expect(joined.content!.own).toEqual([own('Projects', 'note'), own('Numbers')])
    expect(joined.content!.topics!.map(({ name, then }) => [name, then])).toEqual([['Law', undefined], ['Medicine', undefined]])
  })
  test('the lists that let more through, the servers, the models, the memory services, the places outside and the clouds are its own; the other one brings none of them', () => {
    const mine: OrganizationRules = { content: { readable: ['Acme'], shownToPeople: ['iban'] }, checks: { letters: {} }, models: { names: ['claude-*'] }, memory: { services: [] }, outside: { places: [] }, clouds: { services: [] } }
    expect(addRules(mine, { content: { readable: ['Globex'], shownToPeople: ['card'] }, checks: { others: {} }, models: { labels: ['eu'] }, memory: { services: ['mem0'] }, outside: { places: ['e2b'] }, clouds: { services: ['model-armor'] } })).toEqual(mine)
    expect(addRules({}, { content: { readable: ['Globex'] }, checks: { others: {} } })).toEqual({})
  })
  test('nothing added is nothing changed, and twice is once', () => {
    const rules: OrganizationRules = { content: { places: { input: { iban: 'hide' } }, harm: {} }, models: { labels: ['eu'] } }
    expect(changesOfRules(rules, addRules(rules, {}))).toEqual([])
    expect(changesOfRules(rules, addRules({}, rules))).toMatchObject([{ part: 'label' }])
    expect(addRules(rules, rules)).toEqual(rules)
    expect(addRules({}, {})).toEqual({})
  })
})
