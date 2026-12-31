import { describe, expect, test } from 'bun:test'
import { changesOfRules, CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, HARM_LEVELS, HARM_RULES, ORDER_MARKS, type OrganizationRules, OrganizationRulesSchema, withoutSecrets } from '../index.ts'

const TOPIC = { name: 'Legal advice', about: 'What somebody should do in a lawsuit.' }

describe('what is different between two versions', () => {
  test('dates of birth from counted to hidden, and one topic more', () => {
    const before: OrganizationRules = { content: { places: { input: { birth_date: 'note' }, to_model: { birth_date: 'note', name: 'hide' } } } }
    const after: OrganizationRules = { content: { places: { to_model: { name: 'hide', birth_date: 'hide' }, input: { birth_date: 'hide' } }, topics: [TOPIC] } }
    expect(changesOfRules(before, after)).toEqual([
      { part: 'kind', what: 'birth_date', place: 'input', before: 'note', after: 'hide' },
      { part: 'kind', what: 'birth_date', place: 'to_model', before: 'note', after: 'hide' },
      { part: 'topic', what: 'Legal advice', before: null, after: 'refuse' },
    ])
  })

  test('each kind in each place, each mark and each level of harmful content has a line of its own', () => {
    for (const place of CONTENT_PLACES) {
      for (const what of CONTENT_SHAPES) for (const rule of CONTENT_RULES) expect(changesOfRules({}, { content: { places: { [place]: { [what]: rule } } } })).toEqual([{ part: 'kind', what, place, before: null, after: rule }])
      for (const what of CONTENT_HARMS) {
        for (const rule of HARM_RULES) {
          expect(changesOfRules({ content: { harm: {} } }, { content: { harm: { places: { [place]: { [what]: rule } } } } })).toEqual([{ part: 'harm', what, place, before: null, after: rule }])
        }
        // a rule for every level and one from the lowest level on are the same
        expect(changesOfRules({ content: { harm: { places: { [place]: { [what]: 'refuse' } } } } }, { content: { harm: { places: { [place]: { [what]: { low: 'refuse' } } } } } })).toEqual([])
        expect(changesOfRules({ content: { harm: { places: { [place]: { [what]: 'note' } } } } }, { content: { harm: { places: { [place]: { [what]: { low: 'note', high: 'refuse' } } } } } })).toEqual([{ part: 'harm', what, place, level: 'high', before: 'note', after: 'refuse' }])
      }
    }
    for (const what of ORDER_MARKS) expect(changesOfRules({ content: { marks: { [what]: 'note' } } }, { content: { marks: { [what]: 'approval' } } })).toEqual([{ part: 'mark', what, before: 'note', after: 'approval' }])
    expect(HARM_LEVELS).toHaveLength(3)
  })

  test('harmful content that nobody looks for, and what else is said about it', () => {
    expect(changesOfRules({}, { content: { harm: null } })).toEqual([{ part: 'harm', before: null, after: 'off' }])
    expect(changesOfRules({ content: { harm: null } }, { content: { harm: { away: 'wait', tell: ['operator'], says: { refused: 'Please write to us again, in other words.' } } } })).toEqual([
      { part: 'harm', before: 'off', after: 'on' },
      { part: 'harm_away', before: null, after: 'wait' },
      { part: 'harm_says', before: null, after: null },
      { part: 'harm_tell', before: null, after: null, added: 1, removed: 0 },
    ])
  })

  test('a list of words: how many came and went, and never which', () => {
    const own = (words: string[], more = {}) => ({ content: { own: [{ name: 'Project names', words, ...more }] } }) satisfies OrganizationRules
    expect(changesOfRules(own(['Falcon', 'Heron']), own(['Falcon', 'Plover', 'Wren']))).toEqual([{ part: 'own', what: 'Project names', before: 'hide', after: 'hide', fields: ['words'], added: 2, removed: 1 }])
    expect(changesOfRules(own(['Falcon']), own(['Falcon'], { then: 'refuse', secret: true }))).toEqual([{ part: 'own', what: 'Project names', before: 'hide', after: 'refuse', fields: ['secret'] }])
    expect(changesOfRules(own(['Falcon']), {})).toEqual([{ part: 'own', what: 'Project names', before: 'hide', after: null, added: 0, removed: 1 }])
    expect(JSON.stringify(changesOfRules(own(['Falcon']), own(['Heron'])))).not.toMatch(/Falcon|Heron/)
    expect(changesOfRules({ content: { readable: ['Acme GmbH'], shownToPeople: ['email'] } }, { content: { readable: ['Acme Ltd'], shownToPeople: ['email', 'phone'] } })).toEqual([
      { part: 'readable', before: null, after: null, added: 1, removed: 1 },
      { part: 'shown', what: 'phone', before: null, after: 'yes' },
    ])
  })

  test('sources of answers: the share and what follows under it have a line each', () => {
    const sources = (is?: object) => ({ content: { ...(is && { sources: is }) } }) as OrganizationRules
    const share = { part: 'sources', before: '0.8' }
    expect(changesOfRules(sources(), sources({}))).toEqual([{ part: 'sources', before: null, after: '0.8' }, { part: 'sources_below', before: null, after: 'person' }])
    expect(changesOfRules(sources({}), sources())).toEqual([{ ...share, after: null }, { part: 'sources_below', before: 'person', after: null }] as never)
    expect(changesOfRules(sources({}), sources({ least: '0.95' }))).toEqual([{ ...share, after: '0.95' }] as never)
    expect(changesOfRules(sources({}), sources({ below: 'say_so' }))).toEqual([{ part: 'sources_below', before: 'person', after: 'say_so' }])
    // the same in other words
    expect(changesOfRules(sources({}), sources({ least: '0.80', below: 'person' }))).toEqual([])
    expect(changesOfRules(sources({ least: '1' }), sources({ least: '1.0' }))).toEqual([])
  })

  test('servers that are asked, and models that are allowed', () => {
    expect(changesOfRules({ checks: { 'own-rules': {} }, models: { names: ['claude-*'] } }, { checks: { 'own-rules': { places: ['input'], away: 'ask' }, 'azure-content-safety': { away: 'go_on' } }, models: { names: ['made-up-*'], labels: ['eu'] } })).toEqual([
      { part: 'check', what: 'own-rules', before: 'stop', after: 'ask', fields: ['places'] },
      { part: 'check', what: 'azure-content-safety', before: null, after: 'go_on' },
      { part: 'model', what: 'claude-*', before: 'yes', after: null },
      { part: 'model', what: 'made-up-*', before: null, after: 'yes' },
      { part: 'label', what: 'eu', before: null, after: 'yes' },
    ])
  })

  test('makers and places that get nothing', () => {
    expect(changesOfRules({ models: { notFrom: ['groq'] } }, { models: { notFrom: ['groq', 'deepseek'], notIn: ['china'] } })).toEqual([{ part: 'maker_not', what: 'deepseek', before: null, after: 'yes' }, { part: 'place_not', what: 'china', before: null, after: 'yes' }])
    expect(changesOfRules({ models: { notIn: ['china'] } }, {})).toEqual([{ part: 'place_not', what: 'china', before: 'yes', after: null }])
  })

  test('where what agents remember may be kept: left to the areas, nowhere outside, or some services', () => {
    expect(changesOfRules({}, { memory: { services: [] } })).toEqual([{ part: 'memory', before: null, after: 'nowhere' }])
    expect(changesOfRules({ memory: { services: [] } }, { memory: { services: ['mem0', 'agentcore'] } })).toEqual([
      { part: 'memory', before: 'nowhere', after: 'some' },
      { part: 'memory_service', what: 'mem0', before: null, after: 'yes' },
      { part: 'memory_service', what: 'agentcore', before: null, after: 'yes' },
    ])
    expect(changesOfRules({ memory: { services: ['mem0', 'agentcore'] } }, { memory: { services: ['agentcore'] } })).toEqual([{ part: 'memory_service', what: 'mem0', before: 'yes', after: null }])
    expect(changesOfRules({ memory: { services: ['mem0'] } }, {})).toEqual([{ part: 'memory', before: 'some', after: null }, { part: 'memory_service', what: 'mem0', before: 'yes', after: null }])
    expect(changesOfRules({ memory: { services: [] } }, { memory: { services: [] } })).toEqual([])
    expect(changesOfRules({ outside: { places: [] } }, { outside: { places: ['e2b'] } })).toEqual([{ part: 'outside_places', before: 'nowhere', after: 'some' }, { part: 'outside_place', what: 'e2b', before: null, after: 'yes' }])
    expect(changesOfRules({ outside: { places: ['e2b'] } }, { memory: { services: [] } })).toEqual([{ part: 'memory', before: null, after: 'nowhere' }, { part: 'outside_places', before: 'some', after: null }, { part: 'outside_place', what: 'e2b', before: 'yes', after: null }])
  })
  test('the services of clouds that may check texts, each with its own line', () => {
    expect(changesOfRules({}, { clouds: { services: [] } })).toEqual([{ part: 'clouds', before: null, after: 'nowhere' }])
    expect(changesOfRules({ clouds: { services: [] } }, { clouds: { services: ['azure-ai-language'] } })).toEqual([
      { part: 'clouds', before: 'nowhere', after: 'some' }, { part: 'cloud_service', what: 'azure-ai-language', before: null, after: 'yes' },
    ])
    expect(changesOfRules({ clouds: { services: ['azure-ai-language', 'model-armor'] } }, { clouds: { services: ['model-armor'] } })).toEqual([{ part: 'cloud_service', what: 'azure-ai-language', before: 'yes', after: null }])
    expect(changesOfRules({ clouds: { services: ['model-armor'] } }, {})).toEqual([{ part: 'clouds', before: 'some', after: null }, { part: 'cloud_service', what: 'model-armor', before: 'yes', after: null }])
  })

  test('one single difference is told, whatever it is', () => {
    const topic = (more = {}) => ({ content: { topics: [{ ...TOPIC, ...more }] } }) as OrganizationRules
    expect(changesOfRules(topic(), topic({ about: 'What a contract means.' }))).toEqual([{ part: 'topic', what: 'Legal advice', before: 'refuse', after: 'refuse', fields: ['about'] }])
    expect(changesOfRules(topic(), topic({ places: ['input'] }))).toEqual([{ part: 'topic', what: 'Legal advice', before: 'refuse', after: 'refuse', fields: ['places'] }])
    expect(changesOfRules(topic(), topic({ then: 'ask' }))).toEqual([{ part: 'topic', what: 'Legal advice', before: 'refuse', after: 'ask' }])
    expect(changesOfRules({ content: { readable: ['Acme GmbH'] } }, { content: { readable: ['Acme GmbH', 'Acme Ltd'] } })).toEqual([{ part: 'readable', before: null, after: null, added: 1, removed: 0 }])
    expect(changesOfRules({ content: { readable: ['Acme GmbH'] } }, {})).toEqual([{ part: 'readable', before: null, after: null, added: 0, removed: 1 }])
    expect(changesOfRules({ content: { shownToPeople: ['email', 'phone'] } }, { content: { shownToPeople: ['email', 'phone', 'iban'] } })).toEqual([{ part: 'shown', what: 'iban', before: null, after: 'yes' }])
    const check = (more = {}) => ({ checks: { 'own-rules': more } }) as OrganizationRules
    expect(changesOfRules(check(), check({ places: ['input'] }))).toEqual([{ part: 'check', what: 'own-rules', before: 'stop', after: 'stop', fields: ['places'] }])
    expect(changesOfRules(check(), check({ found: 'ask' }))).toEqual([{ part: 'check', what: 'own-rules', before: 'stop', after: 'stop', fields: ['found'] }])
  })

  test('what is only written in another way is no change', () => {
    const one: OrganizationRules = { content: { own: [{ name: 'Codes', pattern: 'K-[0-9]{6}' }], topics: [TOPIC], harm: { says: { refused: { de: 'Bitte schreiben Sie uns noch einmal.', en: 'Please write to us again, thank you.' } } } }, checks: { 'own-rules': {} } }
    const other: OrganizationRules = { checks: { 'own-rules': { places: ['to_system'], away: 'stop' } }, content: { topics: [{ then: 'refuse', places: ['to_system'], ...TOPIC }], harm: { says: { refused: { en: 'Please write to us again, thank you.', de: 'Bitte schreiben Sie uns noch einmal.' } } }, own: [{ then: 'hide', pattern: 'K-[0-9]{6}', name: 'Codes' }] } }
    expect([OrganizationRulesSchema.safeParse(one).success, OrganizationRulesSchema.safeParse(other).success]).toEqual([true, true])
    expect(changesOfRules(one, other)).toEqual([])
    expect(changesOfRules({}, { content: {}, checks: {} })).toEqual([])
  })
})

test('who only reads the rules sees the name of a secret list and how long it is', () => {
  const rules: OrganizationRules = { content: { own: [{ name: 'People of the board', words: ['A. Berg', 'B. Stein'], then: 'refuse', secret: true }, { name: 'Codes', pattern: 'K-[0-9]{6}', secret: true }, { name: 'Products', words: ['Falcon'] }] }, models: { labels: ['eu'] } }
  const shown = withoutSecrets(rules)
  expect(shown.content!.own).toEqual([{ name: 'People of the board', then: 'refuse', secret: true, hidden: { words: 2, pattern: false } }, { name: 'Codes', secret: true, hidden: { words: 0, pattern: true } }, { name: 'Products', words: ['Falcon'] }])
  expect(JSON.stringify(shown)).not.toMatch(/Berg|Stein|0-9/)
  expect(rules.content!.own![0]!.words).toHaveLength(2)
  expect(withoutSecrets({ models: { labels: ['eu'] } })).toEqual({ models: { labels: ['eu'] } })
})
