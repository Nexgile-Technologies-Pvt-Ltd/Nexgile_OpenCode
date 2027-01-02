import { describe, expect, test } from 'bun:test'
import { allowsCloudCheck, allowsMemoryService, allowsModel, allowsOutsidePlace, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, ContentSchema, type OrganizationRules, OrganizationRulesSchema, readKnownRules, whyNoPattern } from '../index.ts'

const problems = (rules: unknown): string[] => {
  const read = OrganizationRulesSchema.safeParse(rules)
  return read.success ? [] : read.error.issues.map(({ path, message }) => `${path.join('.')} ${message}`)
}
const WHOLE = {
  content: {
    places: { input: { card: 'refuse', birth_date: 'hide' }, to_model: { name: 'hide' } },
    marks: { unseen_text: 'approval' },
    own: [{ name: 'Project names', words: ['Falcon', 'Blue Heron'], then: 'hide', secret: true }, { name: 'Customer numbers', pattern: 'K-[0-9]{6}', places: { to_system: 'refuse' } }],
    topics: [{ name: 'Legal advice', about: 'What somebody should do in a lawsuit.', places: ['to_system'], then: 'refuse' }],
    readable: ['Acme GmbH'],
    shownToPeople: ['birth_date'],
    outsideCheckFails: 'refuse',
    filesToOutside: { open_changes: 'approval', comments: 'refuse', hidden: 'note', speaker_notes: 'approval' },
    harm: { places: { to_system: { hate: { medium: 'refuse' } } } },
  },
  checks: { 'azure-content-safety': { places: ['to_system'], away: 'ask', found: 'refuse' }, 'own-rules': {} },
  models: { names: ['claude-*', 'made-up-model'], labels: ['eu'], notFrom: ['deepseek', 'azure'], notIn: ['china', 'unknown'] },
  memory: { services: ['agentcore', 'mem0'] },
  clouds: { services: ['azure-ai-language', 'my-guardrail'] },
}

describe('what an organisation writes', () => {
  test('everything that an area can say, and more; nothing at all is a version too', () => {
    expect(problems(WHOLE)).toEqual([])
    expect(problems({})).toEqual([])
    expect(problems({ content: {} })).toEqual([])
    // the word "secret" is for those who only read the rules of an organisation: an area has no such people
    expect(ContentSchema.safeParse(WHOLE.content).error?.issues).toMatchObject([{ code: 'unrecognized_keys', keys: ['secret'] }])
  })

  test.each([
    [{ content: { places: { input: { card: 'maybe' } } } }, 'content.places.input.card'],
    [{ content: { own: [{ name: 'A' }] } }, 'content.own.0 needs "words" or "pattern"'],
    [{ content: { own: [{ name: 'A', words: ['one'] }, { name: 'A', words: ['two'] }] } }, 'content.own has the same name twice'],
    [{ content: { shownToPeople: ['secret'] } }, 'content.shownToPeople.0'],
    [{ checks: { 'no name': {} } }, 'checks.no name'],
    [{ checks: { opa: { places: [] } } }, 'checks.opa.places names no place'],
    [{ models: {} }, 'models needs "names", "labels", "notFrom" or "notIn"'],
    [{ models: { notFrom: [] } }, 'models.notFrom names no maker'],
    [{ models: { notFrom: ['groq', 'groq'] } }, 'models.notFrom names a maker twice'],
    [{ models: { notFrom: ['nobody'] } }, 'models.notFrom.0 is none of the makers that this version knows: google-gemini, '],
    [{ models: { notIn: ['atlantis'] } }, 'models.notIn.0 is none of the places: eu, us, '],
    [{ models: { names: [] } }, 'models.names allows no model at all'],
    [{ models: { names: ['**'] } }, 'models.names.0 allows every model'],
    [{ models: { names: ['two words'] } }, 'models.names.0 is one word'],
    [{ memory: {} }, 'memory.services'],
    [{ memory: { services: ['Two words'] } }, 'memory.services.0 is not the id of a memory service'],
    [{ memory: { services: ['mem0', 'mem0'] } }, 'memory.services names a service twice'],
    [{ clouds: {} }, 'clouds.services'],
    [{ clouds: { services: ['Two words'] } }, 'clouds.services.0 is not the id or the kind of a service'],
    [{ clouds: { services: ['azure-ai-language', 'azure-ai-language'] } }, 'clouds.services names a service twice'],
    [{ sources: {} }, ' Unrecognized key: "sources"'],
  ])('%j is refused, with its place', (rules, says) => expect(problems(rules).join('\n')).toContain(says))

  test('a million characters is the most', () => {
    const own = Array.from({ length: 12 }, (_, rule) => ({ name: `List ${rule}`, words: Array.from({ length: 500 }, (_, word) => `${rule}-${word}-`.padEnd(190, 'x')) }))
    expect(problems({ content: { own } })).toEqual([' has more than 1,000,000 characters'])
    expect(problems({ content: { own: own.slice(0, 5) } })).toEqual([])
  })
})

describe('which models may be asked', () => {
  test.each<[string[] | undefined, string, boolean]>([
    [undefined, 'anything', true],
    [['claude-*'], 'claude-opus-made-up', true],
    [['claude-*'], 'Claude-Made-Up', true],
    [['claude-*'], 'eu.anthropic.claude-made-up', false],
    [['*claude-*'], 'eu.anthropic.claude-made-up', true],
    [['made-up'], 'made-up', true],
    [['made-up'], 'made-up-2', false],
    [['made-up'], 'a-made-up', false],
    // only the star is a sign, everything else is what it looks like
    [['made.up'], 'made-up', false],
    [['a+b(c)'], 'a+b(c)', true],
    [['one', 'two'], 'two', true],
  ])('%j and %s: %p', (names, model, may) => expect(allowsModel({ labels: ['eu'], ...(names && { names }) }, model)).toBe(may))
})

describe('where what agents remember may be kept', () => {
  test.each<[OrganizationRules['memory'] | null, string, boolean]>([
    [undefined, 'mem0', true],
    [null, 'mem0', true],
    [{ services: [] }, 'mem0', false],
    [{ services: ['agentcore'] }, 'agentcore', true],
    [{ services: ['agentcore'] }, 'mem0', false],
  ])('%j and %s: %p', (memory, service, may) => expect(allowsMemoryService(memory, service)).toBe(may))

  test.each<[OrganizationRules['clouds'] | null, { id?: string; kind: string }, boolean]>([
    [null, { id: 'one', kind: 'azure-ai-language' }, true],
    [undefined, { kind: 'azure-ai-language' }, true],
    [{ services: [] }, { id: 'one', kind: 'azure-ai-language' }, false],
    [{ services: ['azure-ai-language'] }, { id: 'one', kind: 'azure-ai-language' }, true],
    [{ services: ['one'] }, { id: 'one', kind: 'azure-ai-language' }, true],
    [{ services: ['one'] }, { kind: 'azure-ai-language' }, false],
    [{ services: ['one', 'model-armor'] }, { id: 'two', kind: 'azure-ai-language' }, false],
  ])('texts to a cloud, %j and %j: %p', (clouds, server, may) => expect(allowsCloudCheck(clouds, server)).toBe(may))

  test('a list with a word that a program does not know holds without it, and never lets more through', () => {
    // a newer program may name what this one cannot read; what is left stays a list, and an empty one still says "nowhere"
    expect(readKnownRules({ memory: { services: ['mem0', { id: 'new' }] } })).toEqual({ rules: { memory: { services: ['mem0'] } }, notKnown: ['memory.services[1]'] })
    expect(readKnownRules({ memory: { services: [{ id: 'new' }], more: true } })).toEqual({ rules: { memory: { services: [] } }, notKnown: ['memory.services[0]', 'memory.more'] })
    expect(readKnownRules({ clouds: { services: [{ kind: 'new' }], more: true } })).toEqual({ rules: { clouds: { services: [] } }, notKnown: ['clouds.services[0]', 'clouds.more'] })
  })
})

describe('where code and browsers may run outside', () => {
  test.each<[OrganizationRules['outside'] | null, string, boolean]>([
    [undefined, 'e2b', true],
    [null, 'e2b', true],
    [{ places: [] }, 'e2b', false],
    [{ places: ['browserbase'] }, 'browserbase', true],
    [{ places: ['browserbase'] }, 'e2b', false],
  ])('%j and %s: %p', (outside, place, may) => expect(allowsOutsidePlace(outside, place)).toBe(may))

  test('a place that a program does not know allows nothing else, and one that is named twice or is no id is refused', () => {
    expect(readKnownRules({ outside: { places: ['e2b', { id: 'new' }] } })).toEqual({ rules: { outside: { places: ['e2b'] } }, notKnown: ['outside.places[1]'] })
    expect(OrganizationRulesSchema.safeParse({ outside: { places: ['new-one'] } }).success).toBe(true)
    expect(OrganizationRulesSchema.safeParse({ outside: { places: ['e2b', 'e2b'] } }).error?.issues[0]?.message).toBe('names a place twice')
    expect(OrganizationRulesSchema.safeParse({ outside: { places: ['E2B!'] } }).error?.issues[0]?.message).toContain('is not the id of a place outside')
    expect(OrganizationRulesSchema.safeParse({ outside: {} }).success).toBe(false)
  })
})

describe('a version with words that a program does not know yet', () => {
  test('what is known stays as it was written', () => {
    expect(readKnownRules(WHOLE)).toEqual({ rules: WHOLE as never, notKnown: [] })
    expect(readKnownRules({})).toEqual({ rules: {}, notKnown: [] })
  })

  test('it says which, with their places as they were written, and everything else holds', () => {
    const written = {
      sources: { answers: 'refuse' },
      content: {
        places: { input: { card: 'hide', retina: 'refuse', iban: 'burn' }, to_voice: { card: 'hide' } },
        own: [
          { name: 'New way', looksLike: 'a letter' },
          { name: 'Known', words: ['Falcon'], then: 'burn', until: '2028' },
          { name: 'Spoken', words: ['Heron'], places: { to_voice: 'refuse', input: 'refuse' } },
        ],
        topics: [
          { name: 'Spoken only', about: 'What somebody says aloud.', places: ['to_voice'] },
          { name: 'Both', about: 'What somebody says or writes.', places: ['to_voice', 'input'] },
          { name: 'Usual', about: 'What somebody asks a lawyer.', then: 'whisper' },
        ],
        harm: { places: { input: { gambling: 'refuse', hate: { extreme: 'refuse', high: 'refuse' }, threats: 'refuse' } } },
      },
      checks: { opa: { away: 'later' }, voice: { places: ['to_voice'] } },
      models: { names: ['claude-*'], countries: ['de'], notFrom: ['groq', 'a-maker-of-tomorrow'], notIn: ['the-moon'] },
    }
    const before = structuredClone(written)
    const { rules, notKnown } = readKnownRules(written)
    expect(written).toEqual(before)
    expect(rules).toEqual({
      content: {
        places: { input: { card: 'hide' } },
        own: [{ name: 'Known', words: ['Falcon'] }, { name: 'Spoken', words: ['Heron'], places: { input: 'refuse' } }],
        topics: [{ name: 'Both', about: 'What somebody says or writes.', places: ['input'] }, { name: 'Usual', about: 'What somebody asks a lawyer.' }],
        harm: { places: { input: { hate: { high: 'refuse' }, threats: 'refuse' } } },
      },
      checks: { opa: {} },
      models: { names: ['claude-*'], notFrom: ['groq'] },
    })
    expect(notKnown.toSorted()).toEqual([
      'checks.opa.away', 'checks.voice', 'checks.voice.places: to_voice', 'content.harm.places.input.gambling', 'content.harm.places.input.hate.extreme', 'content.own[0]', 'content.own[0].looksLike', 'content.own[1].then',
      'content.own[1].until', 'content.own[2].places.to_voice', 'content.places.input.iban', 'content.places.input.retina', 'content.places.to_voice', 'content.topics[0]', 'content.topics[0].places: to_voice',
      'content.topics[1].places: to_voice', 'content.topics[2].then', 'models.countries', 'models.notFrom: a-maker-of-tomorrow', 'models.notIn', 'models.notIn: the-moon', 'sources',
    ])
  })

  test('of any mixture of known and unknown words, what is known is all there and can be read', () => {
    let seed = 7
    const next = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most
    for (let round = 0; round < 300; round++) {
      const known: Record<string, Record<string, string>> = {}
      const written: Record<string, Record<string, string>> = {}
      for (const place of [...CONTENT_PLACES, 'to_voice']) {
        for (const kind of [...CONTENT_SHAPES, 'retina']) {
          if (next(4) > 0) continue
          const rule = [...CONTENT_RULES, 'burn'][next(6)]!
          ;(written[place] ??= {})[kind] = rule
          if (place !== 'to_voice') known[place] ??= {}
          if (place !== 'to_voice' && kind !== 'retina' && rule !== 'burn') known[place]![kind] = rule
        }
      }
      const { rules, notKnown } = readKnownRules({ content: { places: written } })
      expect(rules).toEqual({ content: { places: known } } as never)
      const count = (all: Record<string, Record<string, string>>) => Object.entries(all).reduce((sum, [place, kinds]) => sum + (place === 'to_voice' ? 0 : Object.keys(kinds).length), 0)
      expect(notKnown.length).toBe(count(written) - count(known) + ('to_voice' in written ? 1 : 0))
    }
  })

  test.each([[null], ['text'], [[]], [7]])('%j is no set of rules: nothing of it is known', (written) => expect(readKnownRules(written)).toEqual({ rules: {}, notKnown: ['rules'] }))
})

test('a pattern of somebody is one that finds something and not everything', () => {
  expect(whyNoPattern('K-[0-9]{6}')).toBeNull()
  expect(whyNoPattern('.+')).toContain('fits in every text')
  expect(whyNoPattern('(a')).not.toBeNull()
})
