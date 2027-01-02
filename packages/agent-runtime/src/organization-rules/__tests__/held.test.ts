/** What the rules of the organisation mean beside those of an area (SAF-1, #2033): the stricter one wins, for each kind, each place and each choice. */
import { describe, expect, test } from 'bun:test'
import { FILE_EXTRA_RULES, FILE_EXTRAS, type OrganizationRules, type ReadRules } from '@nexgile/agent-spec/content-rules'
import { type AreaChecks, looserChecks } from '../../company-checks/index.ts'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY, looserPlaces, parseContentPolicy, KINDS_FOR_PEOPLE } from '../../content-checks/index.ts'
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, HARM_LEVELS, HARM_RULES, ORDER_MARKS } from '../../contracts/index.ts'
import { connectionNotAllowed, holdRules, notAllowed, whyNotThisCloud, whyNotThisMemory, whyNotThisModel, whyNotThisPlace, withChecks, withRules } from '../index.ts'

const SERVERS = [{ id: 'azure-one', kind: 'azure-content-safety' }, { id: 'azure-two', kind: 'azure-content-safety' }, { id: 'house', kind: 'http' }, { id: 'opa', kind: 'opa' }]
const version = (rules: OrganizationRules, notKnown: string[] = []): ReadRules =>
  ({ organization: { id: 'org-acme', name: 'Acme' }, number: 8, time: '2027-01-01T00:00:00Z', reason: 'why', written_by: ['person:adam@acme.test'], approved_by: 'person:olivia@acme.test', digest: 'd', signed_by: [], rules, notKnown })
const held = (rules: OrganizationRules, notKnown?: string[]) => holdRules(version(rules, notKnown), SERVERS)
const joined = (content: OrganizationRules['content'], area: unknown): ContentPolicy => withRules(held({ content }), parseContentPolicy(area))
/** Nothing that the organisation says may be missing in what holds. */
const isAsStrict = (content: OrganizationRules['content'], holds: ContentPolicy) => looserPlaces(held({ content }).content!, holds)

describe('for a text of an area', () => {
  test('every kind in every place with every two choices: 30 kinds, 4 places, 5 by 5 choices', () => {
    let count = 0
    for (const place of CONTENT_PLACES) {
      for (const kind of CONTENT_SHAPES) {
        for (const [a, ofAll] of CONTENT_RULES.entries()) {
          for (const [b, own] of CONTENT_RULES.entries()) {
            const both = joined({ places: { [place]: { [kind]: ofAll } } }, { places: { [place]: { [kind]: own } } })
            expect(both.places[place][kind]).toBe(CONTENT_RULES[Math.max(a, b)]!)
            // and nothing else has changed
            expect({ ...both, places: { ...both.places, [place]: { ...both.places[place], [kind]: own } } }).toEqual({ ...parseContentPolicy({ places: { [place]: { [kind]: own } } }), readable: [], shownToPeople: both.shownToPeople })
            count++
          }
        }
      }
    }
    expect(count).toBe(3_000)
  })

  test('every harm in every place, at every level, with every two choices: 4 harms, 4 places, 3 levels, 4 by 4 choices', () => {
    let count = 0
    for (const place of CONTENT_PLACES) {
      for (const harm of CONTENT_HARMS) {
        for (const [at, level] of HARM_LEVELS.entries()) {
          for (const [a, ofAll] of HARM_RULES.entries()) {
            for (const [b, own] of HARM_RULES.entries()) {
              const both = joined({ harm: { places: { [place]: { [harm]: { [level]: ofAll } } } } }, { harm: { places: { [place]: { [harm]: { [level]: own } } } } })
              const levels = both.harm!.places[place][harm]
              HARM_LEVELS.forEach((one, i) => expect(levels[one]).toBe(i >= at ? HARM_RULES[Math.max(a, b)]! : 'let_through'))
              count++
            }
          }
        }
      }
    }
    expect(count).toBe(768)
  })

  test('every mark, and an outside check that cannot answer, with every two choices', () => {
    for (const mark of ORDER_MARKS) {
      for (const [ofAll, own, holds] of [['note', 'note', 'note'], ['note', 'approval', 'approval'], ['approval', 'note', 'approval'], ['approval', 'approval', 'approval']] as const) {
        expect(joined({ marks: { [mark]: ofAll } }, { marks: { [mark]: own } }).marks[mark]).toBe(holds)
      }
    }
    const fails = ['note', 'approval', 'refuse'] as const
    for (const [a, ofAll] of fails.entries()) for (const [b, own] of fails.entries()) expect(joined({ outsideCheckFails: ofAll }, { outsideCheckFails: own }).outsideCheckFails).toBe(fails[Math.max(a, b)]!)
    for (const what of FILE_EXTRAS) for (const [a, ofAll] of fails.entries()) for (const [b, own] of fails.entries()) expect(joined({ filesToOutside: { [what]: ofAll } }, { filesToOutside: { [what]: own } }).filesToOutside[what]).toBe(fails[Math.max(a, b)]!)
  })

  test('sources of answers: with every two choices, and an area alone or the organisation alone', () => {
    const below = ['say_so', 'try_again', 'person'] as const
    for (const [a, ofAll] of below.entries()) for (const [b, own] of below.entries()) for (const [one, other] of [['0.8', '0.95'], ['0.95', '0.8'], ['0.8', '0.8']] as const) {
      expect(joined({ sources: { least: one, below: ofAll } }, { sources: { least: other, below: own } }).sources).toEqual({ least: one === other ? '0.8' : '0.95', below: below[Math.max(a, b)]! })
    }
    expect(joined({ sources: {} }, {}).sources).toEqual({ least: '0.8', below: 'person' })
    expect(joined({}, { sources: { below: 'say_so' } }).sources).toEqual({ least: '0.8', below: 'say_so' })
    expect(joined({ places: {} }, {}).sources).toBeNull()
  })

  test('what was asked and is not in an answer: with every two choices, and an area alone or the organisation alone', () => {
    const below = ['say_so', 'try_again', 'person'] as const
    for (const [a, ofAll] of below.entries()) for (const [b, own] of below.entries()) expect(joined({ everyQuestion: { below: ofAll } }, { everyQuestion: { below: own } }).everyQuestion).toEqual({ below: below[Math.max(a, b)]! })
    expect([joined({ everyQuestion: {} }, {}), joined({}, { everyQuestion: { below: 'say_so' } }), joined({ whatWasDone: {} }, {})].map((one) => one.everyQuestion)).toEqual([{ below: 'person' }, { below: 'say_so' }, null])
  })

  test('what an answer says was done: with every two choices, and an area alone or the organisation alone', () => {
    const below = ['say_so', 'try_again', 'person'] as const
    for (const [a, ofAll] of below.entries()) for (const [b, own] of below.entries()) expect(joined({ whatWasDone: { below: ofAll } }, { whatWasDone: { below: own } }).whatWasDone).toEqual({ below: below[Math.max(a, b)]! })
    expect([joined({ whatWasDone: {} }, {}), joined({}, { whatWasDone: { below: 'say_so' } }), joined({ sources: {} }, {})].map((one) => one.whatWasDone)).toEqual([{ below: 'person' }, { below: 'say_so' }, null])
  })

  test('what a version does not say is left to the area, also the kinds that an area hides when it says nothing', () => {
    expect(withRules(held({}), DEFAULT_CONTENT_POLICY)).toBe(DEFAULT_CONTENT_POLICY)
    expect(withRules(null, DEFAULT_CONTENT_POLICY)).toBe(DEFAULT_CONTENT_POLICY)
    // an area that shows account numbers to its models may still do so
    const open = parseContentPolicy({ places: { to_model: { iban: 'let_through' } }, marks: { coded_part: 'note' }, outsideCheckFails: 'note' })
    expect(joined({ places: { input: { birth_date: 'hide' } } }, open)).toEqual({ ...open, places: { ...open.places, input: { ...open.places.input, birth_date: 'hide' } } })
  })

  test('words, patterns and subjects of both hold, and neither takes one of the other away by using its name', () => {
    const both = joined(
      { own: [{ name: 'Projects', words: ['Falcon'], then: 'refuse', secret: true }], topics: [{ name: 'Law', about: 'What somebody should do in a lawsuit.', places: ['to_system'] }] },
      { own: [{ name: 'Projects', words: ['Falcon'], then: 'let_through' }, { name: 'Ours', words: ['Heron'] }], topics: [{ name: 'Law', about: 'Something else that has this name.', then: 'note' }] },
    )
    expect(both.own.map(({ name, words, places }) => [name, words, places.to_system])).toEqual([['Projects', ['Falcon'], 'refuse'], ['Ours', ['Heron'], 'hide']])
    expect(both.topics.map(({ name, then }) => [name, then])).toEqual([['Law', 'refuse'], ['Law (2)', 'note']])
  })

  test('an area cannot get out of it with its lists of what stays readable and of what people see', () => {
    const area = { readable: ['Mia Kern', 'Acme GmbH'], shownToPeople: [...KINDS_FOR_PEOPLE] }
    const names = { places: { to_model: { name: 'hide' }, to_system: { card: 'hide' } } } as const
    // the organisation names what stays, and cards are nothing that somebody has to read to decide
    expect(joined({ ...names, readable: ['Acme GmbH', 'Acme'] }, area)).toMatchObject({ readable: ['Acme GmbH', 'Acme'], shownToPeople: expect.not.arrayContaining(['card']) })
    expect(joined(names, area).readable).toEqual([])
    expect(joined({ ...names, shownToPeople: ['card'] }, area).shownToPeople).toContain('card')
    // where the area hides names too, both have to let one stay
    expect(joined({ ...names, readable: ['Acme GmbH', 'Acme'] }, { ...area, places: { input: { name: 'hide' } } }).readable).toEqual(['Acme GmbH'])
    // and an organisation that says nothing of names leaves the lists as they are
    expect(joined({ places: { to_system: { card: 'refuse' } } }, { ...area, shownToPeople: ['name'] })).toMatchObject({ readable: area.readable, shownToPeople: ['name'] })
  })

  test('at random, 1,500 times: what holds is as strict as the organisation, as strict as the area, and no stricter than the two', () => {
    let seed = 13
    const next = (most: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % most
    const pick = <T>(list: readonly T[]): T => list[next(list.length)]!
    const some = (): NonNullable<OrganizationRules['content']> => ({
      places: Object.fromEntries(CONTENT_PLACES.map((place) => [place, Object.fromEntries([pick(CONTENT_SHAPES), pick(CONTENT_SHAPES), 'name' as const].map((kind) => [kind, pick(CONTENT_RULES)]))])),
      marks: { [pick(ORDER_MARKS)]: pick(['note', 'approval'] as const) },
      own: Array.from({ length: next(3) }, (_, at) => ({ name: `rule ${at}`, words: [pick(['alpha', 'beta', 'gamma']), 'delta'], then: pick(CONTENT_RULES) })),
      topics: Array.from({ length: next(3) }, (_, at) => ({ name: `topic ${at}`, about: pick(['A question about the law', 'A question about health']), then: pick(['note', 'approval', 'refuse'] as const) })),
      readable: ['Acme', 'Rose', 'Mill'].slice(next(4)),
      shownToPeople: KINDS_FOR_PEOPLE.filter(() => next(2) === 0),
      outsideCheckFails: pick(['note', 'approval', 'refuse'] as const),
      filesToOutside: { [pick(FILE_EXTRAS)]: pick(FILE_EXTRA_RULES) },
      ...(next(2) === 0 && { onlyTopics: { topics: ['the law', 'health', 'cars'].slice(next(3)).map((about, at) => ({ name: `about ${at}`, about })), sure: pick(['loose', 'usual', 'strict'] as const), then: pick(['note', 'say', 'ask_again', 'refuse'] as const) } }),
      ...(next(2) === 0 && { sense: { least: pick(['0.5', '0.8', '0.95']), then: pick(['note', 'say', 'ask_again', 'refuse'] as const) } }),
      ...(next(2) === 0 && { sources: { least: pick(['0.5', '0.8', '1']), below: pick(['person', 'say_so', 'try_again'] as const) } }),
      ...(next(2) === 0 && { belowEmails: { text: pick(['Example GmbH, Musterstadt', 'Example Services Ltd, London'] as const), ...(next(2) === 0 && { except: ['acme.com', 'eva@weber.example'].slice(next(2)) }) } }),
      ...(next(2) === 0 && { messagesToOne: { most: 1 + next(5), over: pick(['ask', 'refuse'] as const), ...(next(2) === 0 && { except: ['acme.com', 'eva@weber.example'].slice(next(2)) }) } }),
      ...(next(2) === 0 && { whatWasDone: { below: pick(['person', 'say_so', 'try_again'] as const) } }),
      ...(next(2) === 0 && { everyQuestion: { below: pick(['person', 'say_so', 'try_again'] as const) } }),
      ...(next(2) === 0 && { harm: { places: { [pick(CONTENT_PLACES)]: { [pick(CONTENT_HARMS)]: { [pick(HARM_LEVELS)]: pick(HARM_RULES) } } }, away: pick(['wait', 'go_on'] as const) } }),
    })
    for (let round = 0; round < 1_500; round++) {
      const [ofAll, own] = [some(), parseContentPolicy(some())]
      const holds = joined(ofAll, own)
      expect(isAsStrict(ofAll, holds)).toEqual([])
      expect(looserPlaces(own, holds)).toEqual([])
      const org = held({ content: ofAll }).content!
      for (const place of CONTENT_PLACES) for (const kind of CONTENT_SHAPES) expect([org.places[place][kind], own.places[place][kind]]).toContain(holds.places[place][kind])
      // what stays readable was readable to one of them, and is hidden from nobody who may read it
      expect(holds.readable.every((entry) => ofAll.readable!.includes(entry) || own.readable.includes(entry))).toBe(true)
      // joining once more changes nothing
      expect(looserPlaces(holds, withRules(held({ content: ofAll }), holds))).toEqual([])
      expect(looserPlaces(withRules(held({ content: ofAll }), holds), holds)).toEqual([])
    }
  })
})

describe('servers of the company', () => {
  const area: AreaChecks = { 'azure-one': { places: ['input'], away: 'go_on', found: 'note' } }

  test('a kind means all servers of this kind, an id means one, and the stricter one wins with every two choices', () => {
    const rules = held({ checks: { 'azure-content-safety': { places: ['to_system'], away: 'ask', found: 'refuse' }, house: {}, opa: { away: 'ask' } } })
    expect(rules.notHeld).toEqual([])
    expect(withChecks(rules, area)).toEqual({
      'azure-one': { places: ['input', 'to_system'], away: 'ask', found: 'refuse' }, 'azure-two': { places: ['to_system'], away: 'ask', found: 'refuse' }, house: { places: ['to_system'], away: 'stop' }, opa: { places: ['to_system'], away: 'ask' },
    })
    const [away, found] = [['go_on', 'ask', 'stop'], ['note', 'ask', 'refuse']] as const
    for (const [a, one] of away.entries()) {
      for (const [b, other] of away.entries()) {
        const both = withChecks(held({ checks: { 'azure-one': { places: ['input'], away: one, found: found[a]! } } }), { 'azure-one': { places: ['input'], away: other, found: found[b]! } })
        expect(both['azure-one']).toEqual({ places: ['input'], away: away[Math.max(a, b)]!, found: found[Math.max(a, b)]! })
        expect(looserChecks(area, withChecks(rules, area))).toEqual([])
      }
    }
  })

  test('one that this Runtime does not have, and a service of a cloud without places, are named; everything else holds', () => {
    const rules = held({ checks: { 'model-armor': { places: ['input'] }, 'azure-content-safety': {}, house: { places: ['input'] } }, content: { places: { input: { card: 'refuse' } } } }, ['voices'])
    expect(rules.notHeld).toEqual([{ what: 'voices', why: 'not_known' }, { what: 'checks.model-armor', why: 'no_server' }, { what: 'checks.azure-content-safety', why: 'no_places' }])
    expect(rules.checks).toEqual({ house: { places: ['input'], away: 'stop' } })
    expect(rules.content!.places.input.card).toBe('refuse')
  })

  test('a service of a cloud that may get no text is not asked, whoever asks for it; a server of the company still is', () => {
    const all: AreaChecks = { ...area, house: { places: ['input'], away: 'stop' }, opa: { places: ['to_system'], away: 'stop' } }
    const { 'azure-one': _, ...own } = all
    const nowhere = held({ clouds: { services: [] } })
    expect([withChecks(nowhere, all), [...nowhere.cloudsNotAllowed], nowhere.notHeld]).toEqual([own, ['azure-one', 'azure-two'], []])
    expect(whyNotThisCloud(nowhere, 'azure-one')).toBe('The rules of the organization let no text go to the service of a cloud to be checked.')
    expect([whyNotThisCloud(nowhere, 'house'), whyNotThisCloud(nowhere, 'opa'), whyNotThisCloud(null, 'azure-one')]).toEqual([null, null, null])
    // by its id one of two, by its kind both
    const one = held({ clouds: { services: ['azure-two'] } })
    expect(withChecks(one, all)).toEqual(own)
    expect(whyNotThisCloud(one, 'azure-one')).toBe('The rules of the organization name the services of clouds that may check texts, and this one is not among them.')
    expect(whyNotThisCloud(one, 'azure-two')).toBeNull()
    expect(withChecks(held({ clouds: { services: ['azure-content-safety'] } }), all)).toBe(all)
  })

  test('the same rules ask for a service and forbid it: no text goes there, and the version says that this part does not hold', () => {
    const rules = held({ checks: { 'azure-content-safety': { places: ['input'] }, house: {} }, clouds: { services: ['azure-two'] } })
    expect(rules.notHeld).toEqual([{ what: 'checks.azure-content-safety', why: 'not_allowed' }])
    expect(withChecks(rules, area)).toEqual({ 'azure-two': { places: ['input'], away: 'stop' }, house: { places: ['to_system'], away: 'stop' } })
  })

  test('without a word about servers, an area is as it was', () => {
    expect(withChecks(held({ content: {} }), area)).toBe(area)
    expect(withChecks(null, area)).toBe(area)
  })
})

test('models: by name, by the labels of their connection, and one on this machine needs no label', () => {
  const models = { names: ['made-up-*'], labels: ['eu', 'no-training'] }
  const vendor = (...labels: string[]) => ({ kind: 'anthropic' as const, labels })
  // as a version says them, and a version that says nothing allows all
  expect([held({ models }).models, held({ content: {} }).models]).toEqual([models, null])
  expect(whyNotThisModel(models, { model: 'made-up-large' }, vendor('eu', 'no-training', 'fast'))).toBeNull()
  expect(whyNotThisModel(models, { model: 'another' }, vendor('eu', 'no-training'))).toBe('The rules of the organization do not allow the model "another".')
  expect(whyNotThisModel(models, { model: 'made-up-large' }, vendor('eu'))).toBe('The rules of the organization ask for a connection with the label "no-training", which this one does not have in the settings file.')
  expect(whyNotThisModel(models, { model: 'another' }, { kind: 'on-this-machine', labels: [] })).toBeNull()
  expect(whyNotThisModel({ labels: ['eu'] }, { model: 'another' }, vendor('eu'))).toBeNull()
  expect(whyNotThisModel(null, { model: 'another' }, vendor())).toBeNull()
})

test('models: from no maker and at no place that the organisation forbids, whoever sends the text on (BLD-1)', () => {
  const at = (address: string, more: { labels?: string[]; maker?: string } = {}) => ({ kind: 'openai-compatible' as const, labels: [], address, ...more })
  const models = { notFrom: ['groq' as const], notIn: ['china' as const] }
  const [groq, deepseek, router, house] = [at('https://api.groq.com/openai/v1'), at('https://api.deepseek.com'), at('https://openrouter.ai/api/v1'), at('http://10.0.0.7:8000/v1')]
  expect(whyNotThisModel(models, { model: 'openai/gpt-oss-120b' }, groq)).toBe('The rules of the organization keep every text from Groq, and what is sent to this model can go there.')
  expect(whyNotThisModel(models, { model: 'deepseek-flash' }, deepseek)).toBe('The rules of the organization let no text go to China, and what is sent to this model can go there.')
  // the settings promise more than its maker does
  expect(notAllowed(models, { model: 'deepseek-flash' }, { ...deepseek, labels: ['eu'] })).toEqual({ labels: [], makers: [], places: ['china'] })
  // a service in between is no way round it, and neither is another name beside the address
  expect(notAllowed(models, { model: 'openai/gpt-oss-120b' }, router)).toEqual({ labels: [], makers: ['groq'], places: ['china'] })
  expect(notAllowed({ notFrom: ['groq'] }, { model: 'openai/gpt-6' }, router)).toBeNull()
  expect(notAllowed({ notFrom: ['openai'] }, { model: 'openai/gpt-6' }, router)).toMatchObject({ makers: ['openai'] })
  expect(notAllowed(models, { model: 'x' }, { ...groq, maker: 'mistral' })).toMatchObject({ makers: ['groq'] })
  // nobody knows where a server of one's own is, until the settings file says it
  expect(notAllowed(models, { model: 'x' }, house)).toBeNull()
  expect(notAllowed({ notIn: ['unknown'] }, { model: 'x' }, house)).toMatchObject({ places: ['unknown'] })
  expect(notAllowed({ notIn: ['unknown'] }, { model: 'x' }, { ...house, labels: ['eu'] })).toBeNull()
  expect(notAllowed({ notIn: ['us'] }, { model: 'x' }, { kind: 'amazon-bedrock', labels: [], region: 'eu-central-1' })).toBeNull()
  expect(notAllowed({ notIn: ['us'] }, { model: 'global.x.y' }, { kind: 'amazon-bedrock', labels: [], region: 'eu-central-1' })).toMatchObject({ places: ['us'] })
  // all at once: each reason stands there
  expect(whyNotThisModel({ ...models, labels: ['eu'], notIn: ['china', 'us'] }, { model: 'x' }, router)).toBe(
    'The rules of the organization keep every text from Groq, and what is sent to this model can go there. The rules of the organization let no text go to the United States or China, and what is sent to this model can go there. The rules of the organization ask for a connection with the label "eu", which this one does not have in the settings file.')
  // before there is a model, only the service itself is known
  expect(connectionNotAllowed(models, groq)).toEqual({ labels: [], makers: ['groq'], places: [] })
  // only the settings file gives a label, so whoever saves one on a page never has it
  expect(connectionNotAllowed({ labels: ['eu'] }, groq)).toEqual({ labels: ['eu'], makers: [], places: [] })
  expect(connectionNotAllowed({ notFrom: ['groq'] }, router)).toBeNull()
  expect(connectionNotAllowed(models, { kind: 'on-this-machine', labels: [] })).toBeNull()
  expect(connectionNotAllowed(null, groq)).toBeNull()
})

test('memory: outside only where the organisation says, and what it does not say is left to the areas', () => {
  expect([held({ memory: { services: ['mem0'] } }).memory, held({ content: {} }).memory]).toEqual([{ services: ['mem0'] }, null])
  expect([whyNotThisMemory(null, 'mem0'), whyNotThisMemory({ services: ['mem0'] }, 'mem0')]).toEqual([null, null])
  expect(whyNotThisMemory({ services: ['mem0'] }, 'agentcore')).toBe('The rules of the organization name the memory services that may be used, and this one is not among them.')
  expect(whyNotThisMemory({ services: [] }, 'agentcore')).toBe('The rules of the organization say that what agents remember stays in this network.')
})

test('places outside: only where the organisation says, and what it does not say is left to the areas', () => {
  expect([held({ outside: { places: ['e2b'] } }).outside, held({ content: {} }).outside]).toEqual([{ places: ['e2b'] }, null])
  expect([whyNotThisPlace(null, 'e2b'), whyNotThisPlace({ places: ['e2b'] }, 'e2b')]).toEqual([null, null])
  expect(whyNotThisPlace({ places: ['e2b'] }, 'browserbase')).toBe('The rules of the organization name the places outside in which code and browsers of agents may run, and this one is not among them.')
  expect(whyNotThisPlace({ places: [] }, 'e2b')).toBe('The rules of the organization say that code and browsers of agents run in this network alone.')
})

test('models: a deployment has the name that somebody gave it, so the model that it is has to be allowed as well', () => {
  const models = { names: ['made-up-*'] }
  const vendor = { kind: 'azure-openai' as const, labels: [] }
  expect(whyNotThisModel(models, { model: 'made-up-letters', knownAs: 'made-up-large' }, vendor)).toBeNull()
  expect(whyNotThisModel(models, { model: 'made-up-letters', knownAs: 'another' }, vendor)).toBe('The rules of the organization do not allow the model "another".')
  // nor does the name of an allowed model open the way for one that is called otherwise
  expect(whyNotThisModel(models, { model: 'letters', knownAs: 'made-up-large' }, vendor)).toBe('The rules of the organization do not allow the model "letters".')
  expect(whyNotThisModel(models, { model: 'made-up-letters', knownAs: null }, vendor)).toBeNull()
  expect(notAllowed(models, { model: 'made-up-letters', knownAs: 'another' }, vendor)).toEqual({ labels: [], makers: [], places: [] })
  expect(whyNotThisModel(models, { model: 'letters', knownAs: 'another' }, { kind: 'on-this-machine', labels: [] })).toBeNull()
})
