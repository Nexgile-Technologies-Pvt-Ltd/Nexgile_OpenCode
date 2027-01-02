/** What a package adds to the rules of the organization and of the area (SAF-1): in every place and for every kind the strictest one wins, whoever wrote it. */
import { describe, expect, test } from 'bun:test'
import { type PackageContentRules, PackageContentRulesSchema } from '@nexgile/agent-spec/schema'
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, HARM_LEVELS, HARM_RULES, type Json, ORDER_MARKS } from '../../contracts/index.ts'
import { type Random, randomFrom } from '../../testing/random.ts'
import { type AddedRules, addedRules, addsNothing, type ContentPolicy, createContentChecks, DEFAULT_CONTENT_POLICY, joinPolicies, looserPlaces, MemoryHiddenValues, NOTHING_ASKED, parseContentPolicy, policyOfPackage, rulesOfRelease, withPackage } from '../index.ts'

const AREA_RULES = ['let_through', 'note', 'hide', 'ask', 'refuse'] as const
const asks = (rules: object): ContentPolicy => policyOfPackage(PackageContentRulesSchema.parse(rules))
const NO_RULES = policyOfPackage({})
const nothing = (rules: object): ContentPolicy => joinPolicies(NOTHING_ASKED, parseContentPolicy(rules))
const strictest = <Rule>(order: readonly Rule[], ...rules: Rule[]): Rule => order[Math.max(...rules.map((rule) => order.indexOf(rule)))]!

describe('the organization, the area and the package', () => {
  test('of all combinations of their rules, for each kind in each place, the strictest one wins, and nothing else changes', () => {
    let tried = 0
    for (const place of CONTENT_PLACES) {
      for (const kind of CONTENT_SHAPES) {
        const layer = Object.fromEntries(AREA_RULES.map((rule) => [rule, parseContentPolicy({ places: { [place]: { [kind]: rule } } })]))
        const packages = Object.fromEntries(AREA_RULES.map((rule) => [rule, rule === 'let_through' ? NO_RULES : asks({ data: [{ kinds: [kind], places: [place], then: rule }] })]))
        for (const organization of AREA_RULES) {
          for (const area of AREA_RULES) {
            const above = joinPolicies(layer[organization]!, layer[area]!)
            for (const own of AREA_RULES) {
              const { places, ...rest } = withPackage(above, packages[own]!)
              expect(places[place][kind]).toBe(strictest(CONTENT_RULES, organization, area, own))
              expect({ ...rest, places: { ...places, [place]: { ...places[place], [kind]: above.places[place][kind] } } }).toEqual(above)
              tried++
            }
          }
        }
      }
    }
    expect(tried).toBe(CONTENT_PLACES.length * CONTENT_SHAPES.length * 125)
  })

  test('the same for harmful content, for each kind, place and level', () => {
    let tried = 0
    for (const place of CONTENT_PLACES) {
      for (const harm of CONTENT_HARMS) {
        for (const level of HARM_LEVELS) {
          const layer = Object.fromEntries(HARM_RULES.map((rule) => [rule, parseContentPolicy({ harm: { places: { [place]: { [harm]: { [level]: rule } } } } })]))
          const packages = Object.fromEntries(HARM_RULES.map((rule) => [rule, rule === 'let_through' ? NO_RULES : asks({ harm: [{ kinds: [harm], places: [place], level, then: rule }] })]))
          for (const organization of HARM_RULES) {
            for (const area of HARM_RULES) {
              const above = joinPolicies(layer[organization]!, layer[area]!)
              for (const own of HARM_RULES) {
                const joined = withPackage(above, packages[own]!)
                const rules = joined.harm!.places[place][harm]
                // what a package says of a level holds for the worse ones, too
                for (const at of HARM_LEVELS) {
                  const isMeant = own !== 'let_through' && HARM_LEVELS.indexOf(at) >= HARM_LEVELS.indexOf(level)
                  expect(rules[at]).toBe(strictest(HARM_RULES, above.harm!.places[place][harm][at], isMeant ? own : 'let_through'))
                }
                expect({ away: joined.harm!.away, says: joined.harm!.says, tell: joined.harm!.tell }).toEqual({ away: above.harm!.away, says: above.harm!.says, tell: above.harm!.tell })
                tried++
              }
            }
          }
        }
      }
    }
    expect(tried).toBe(CONTENT_PLACES.length * CONTENT_HARMS.length * HARM_LEVELS.length * 64)
  })

  test('an area that looks for no harm does so for the package that wants it', () => {
    expect(DEFAULT_CONTENT_POLICY.harm).toBeNull()
    expect(withPackage(DEFAULT_CONTENT_POLICY, asks({ harm: [{ kinds: ['threats'], then: 'ask' }] })).harm!.places.input).toMatchObject({ threats: { low: 'ask', medium: 'ask', high: 'ask' }, hate: { low: 'let_through', high: 'let_through' } })
    expect(withPackage(DEFAULT_CONTENT_POLICY, asks({ data: [{ kinds: ['email'], then: 'hide' }] })).harm).toBeNull()
  })

  test('own words and topics stand beside those of the area, also under the same name', () => {
    const area = nothing({ own: [{ name: 'Names', words: ['Bluebird'], then: 'refuse' }], topics: [{ name: 'Law', about: 'A question about the law', then: 'refuse' }] })
    const joined = withPackage(area, asks({ own: [{ name: 'Names', words: ['Redwood'], places: ['to_model'], then: 'note' }], topics: [{ name: 'Law', about: 'A question about taxes', then: 'note' }] }))
    expect(joined.own.map(({ name, words }) => [name, words])).toEqual([['Names', ['Bluebird']], ['Names (2)', ['Redwood']]])
    expect(joined.own[0]).toEqual(area.own[0]!)
    expect(joined.own[1]!.places).toEqual({ input: 'let_through', from_outside: 'let_through', to_model: 'note', to_system: 'let_through' })
    expect(joined.topics.map(({ name, about, then }) => [name, about, then])).toEqual([['Law', 'A question about the law', 'refuse'], ['Law (2)', 'A question about taxes', 'note']])
    expect(joined.topics[1]!.places).toEqual(['to_system'])
  })

  test('what looks like an order waits for a person, and a package without that word changes nothing of it', () => {
    const wait = Object.fromEntries(ORDER_MARKS.map((mark) => [mark, 'approval']))
    const note = parseContentPolicy({ marks: Object.fromEntries(ORDER_MARKS.map((mark) => [mark, 'note'])) })
    expect(withPackage(note, asks({ orders_wait: true })).marks).toEqual(wait as ContentPolicy['marks'])
    expect(withPackage(note, asks({ data: [{ kinds: ['email'], then: 'hide' }] })).marks).toEqual(note.marks)
  })

  test('which names stay readable, what people see and what happens without a check is not for a package to say', () => {
    const area = parseContentPolicy({ places: { to_model: { name: 'hide' } }, readable: ['Acme'], shownToPeople: ['name'], outsideCheckFails: 'refuse' })
    const { readable, shownToPeople, outsideCheckFails } = withPackage(area, asks({ data: [{ kinds: [...CONTENT_SHAPES], then: 'refuse' }] }))
    expect({ readable, shownToPeople, outsideCheckFails }).toEqual({ readable: ['Acme'], shownToPeople: ['name'], outsideCheckFails: 'refuse' })
    const harm = { away: 'go_on', tell: ['operator'], says: { self_harm: { any: 'Please call us.' }, refused: { any: 'Not here.' } } }
    const joined = withPackage(parseContentPolicy({ harm }), asks({ harm: [{ kinds: [...CONTENT_HARMS], then: 'refuse' }] })).harm!
    expect({ away: joined.away, tell: joined.tell, says: joined.says }).toEqual(harm as never)
    expect(joined.places.input.hate.low).toBe('refuse')
  })

  test('two of its rules for one kind in one place: the stricter one, in any order', () => {
    const rules = [{ kinds: ['email', 'phone'], then: 'note' }, { kinds: ['email'], places: ['to_model'], then: 'hide' }]
    for (const data of [rules, rules.toReversed()]) {
      const { places } = asks({ data })
      expect([places.to_model.email, places.to_model.phone, places.input.email]).toEqual(['hide', 'note', 'note'])
    }
  })
})

/** Any rules that the format takes. */
function anyRules({ below, pick }: Random): PackageContentRules {
  const isOften = (percent: number) => below(100) < percent
  const some = <T>(list: readonly T[]): T[] => (isOften(30) ? [...list] : [...new Set(Array.from({ length: 1 + below(3) }, () => pick(list)))])
  const upTo = <T>(most: number, make: (at: number) => T): T[] => Array.from({ length: 1 + below(most) }, (_, at) => make(at))
  const where = () => (isOften(40) ? {} : { places: some(CONTENT_PLACES) })
  return PackageContentRulesSchema.parse({
    data: upTo(4, () => ({ kinds: some(CONTENT_SHAPES), ...where(), then: pick(['note', 'hide', 'ask', 'refuse']) })),
    ...(isOften(50) && { own: upTo(3, (at) => ({ name: `rule ${at}`, ...(isOften(50) ? { words: [pick(['alpha', 'beta', 'gamma']), 'delta'] } : { pattern: pick(['K-[0-9]{3}', 'A+B']) }), ...where(), then: pick(['note', 'hide', 'ask', 'refuse']) })) }),
    ...(isOften(50) && { topics: upTo(2, (at) => ({ name: `topic ${at}`, about: pick(['A question about the law', 'A question about health']), ...where(), then: pick(['note', 'approval', 'refuse']) })) }),
    ...(isOften(50) && { harm: upTo(3, () => ({ kinds: some(CONTENT_HARMS), ...(isOften(60) && { level: pick(HARM_LEVELS) }), ...where(), then: pick(['note', 'ask', 'refuse']) })) }),
    ...(isOften(30) && { orders_wait: true }),
    ...(isOften(30) && { only_topics: { topics: some([{ name: 'Law', about: 'The law' }, { name: 'Health', about: 'Health', examples: ['Who is my doctor?'] }, { name: 'Cars', about: 'Cars of the company' }]), sure: pick(['loose', 'usual', 'strict']), several: pick(['allowed_part', 'refuse']), then: pick(['note', 'say', 'ask_again', 'refuse']), away: pick(['go_on', 'wait']) } }),
    ...(isOften(30) && { sense: { least: pick(['0.5', '0.8', '0.95']), then: pick(['note', 'say', 'ask_again', 'refuse']) } }),
  })
}

describe('in any combination', () => {
  test('a package is never looser than what stands above it, and asking twice adds nothing', () => {
    for (let seed = 0; seed < 1_000; seed++) {
      const random = randomFrom(seed)
      // the rules of a package read as those of an area: every form that both can have
      const above = joinPolicies(DEFAULT_CONTENT_POLICY, withPackage(NOTHING_ASKED, policyOfPackage(anyRules(random))))
      const own = policyOfPackage(anyRules(random))
      const joined = withPackage(above, own)
      expect([seed, looserPlaces(above, joined)]).toEqual([seed, []])
      for (const place of CONTENT_PLACES) {
        for (const kind of CONTENT_SHAPES) expect([seed, joined.places[place][kind]]).toEqual([seed, strictest(CONTENT_RULES, above.places[place][kind], own.places[place][kind])])
      }
      expect(withPackage(joined, own)).toEqual(joined)
    }
  })

  test('a package that says nothing changes nothing', () => {
    for (const rules of [{}, { data: undefined }] as PackageContentRules[]) expect(withPackage(DEFAULT_CONTENT_POLICY, policyOfPackage(rules))).toEqual(DEFAULT_CONTENT_POLICY)
  })
})

describe('what a package adds, for whoever reads the rules of the area', () => {
  const NOTHING: AddedRules = { data: [], hiddenAs: {}, own: [], topics: [], harm: [], ordersWait: false, onlyTopics: [], sense: null, severity: { then: [], of: [] }, judged: { questions: [], own: [] } }
  const adds = (area: ContentPolicy, rules: object): AddedRules => addedRules(area, withPackage(area, asks(rules)))
  const WAITS = Object.fromEntries(ORDER_MARKS.map((mark) => [mark, 'approval']))
  const area = parseContentPolicy({
    places: { input: { email: 'hide' }, to_model: { email: 'refuse' } },
    marks: { ...WAITS },
    own: [{ name: 'Projects', words: ['Bluebird'], then: 'ask' }],
    topics: [{ name: 'Law', about: 'A question about the law', then: 'refuse' }],
    harm: { places: { input: { threats: { low: 'note', medium: 'ask', high: 'refuse' } } } },
  })

  test('what the area does already is not named again, and what is stricter is, with the places where it is', () => {
    const rules = { data: [{ kinds: ['email', 'tax_id'], then: 'hide' }], own: [{ name: 'Projects', words: ['Redwood'], places: ['to_system'], then: 'note' }], orders_wait: true }
    expect(adds(area, rules)).toEqual({
      ...NOTHING,
      data: [{ kinds: ['email'], places: ['from_outside', 'to_system'], then: 'hide' }, { kinds: ['tax_id'], places: [...CONTENT_PLACES], then: 'hide' }],
      own: [{ name: 'Projects (2)', places: ['to_system'], then: 'note' }],
    })
    const same = adds(area, { data: [{ kinds: ['email'], places: ['input', 'to_model'], then: 'note' }], own: [{ name: 'Birds', words: ['Bluebird'], places: ['to_system'], then: 'note' }], topics: [{ name: 'Law', about: 'A question about the law', then: 'note' }], harm: [{ kinds: ['threats'], places: ['input'], then: 'note' }], orders_wait: true })
    expect(same).toEqual(NOTHING)
    expect([addsNothing(same), addsNothing({ ...NOTHING, ordersWait: true }), addsNothing(adds(area, rules))]).toEqual([true, false, false])
  })

  test('the strictest first, and kinds with the same rule in the same places in one line', () => {
    const { data } = adds(DEFAULT_CONTENT_POLICY, { data: [{ kinds: ['email', 'phone'], places: ['input'], then: 'note' }, { kinds: ['passport', 'tax_id'], places: ['to_system'], then: 'refuse' }] })
    expect(data.map(({ kinds, places, then }) => [then, places, kinds.toSorted()])).toEqual([['refuse', ['to_system'], ['passport', 'tax_id']], ['note', ['input'], ['email', 'phone']]])
  })

  test('words and subjects by the names that the record gives them', () => {
    const { own, topics } = adds(area, { own: [{ name: 'Projects', words: ['Redwood'], places: ['to_model', 'input'], then: 'hide' }], topics: [{ name: 'Law', about: 'A question about taxes', then: 'approval' }] })
    expect(own).toEqual([{ name: 'Projects (2)', places: ['input', 'to_model'], then: 'hide' }])
    expect(topics).toEqual([{ name: 'Law (2)', about: 'A question about taxes', places: ['to_system'], then: 'approval' }])
  })

  test('topics that its agents speak about, and texts without sense', () => {
    const [computers, rooms] = [{ name: 'Computers', about: 'Laptops and screens' }, { name: 'Rooms', about: 'Meeting rooms' }]
    const rules = { only_topics: { topics: [computers], says: { de: 'Nur Computer.' } }, sense: { least: '0.7', then: 'refuse' } }
    const list = { topics: [{ ...computers, examples: [] }], sure: 'usual', several: 'allowed_part', then: 'say', says: { de: 'Nur Computer.' }, away: 'go_on' } as const
    expect(adds(area, rules)).toEqual({ ...NOTHING, onlyTopics: [list], sense: { least: '0.7', then: 'refuse', says: null } })
    const asked = parseContentPolicy({ onlyTopics: { topics: [computers, rooms] }, sense: { least: '0.5', then: 'refuse' } })
    // of the two lists the one with fewer topics is enough, and it is the package that brings it
    expect(adds(asked, rules)).toEqual({ ...NOTHING, onlyTopics: [list] })
    expect(withPackage(asked, asks(rules)).onlyTopics).toEqual([list])
    expect(adds(parseContentPolicy({ onlyTopics: { topics: [computers], then: 'refuse' }, sense: { least: '0.6', then: 'refuse' } }), rules)).toEqual(NOTHING)
    expect(addsNothing(adds(DEFAULT_CONTENT_POLICY, { sense: {} }))).toBe(false)
  })

  test('harmful content from the first level on that says something new', () => {
    expect(adds(DEFAULT_CONTENT_POLICY, { harm: [{ kinds: ['hate', 'threats'], level: 'medium', places: ['input'], then: 'refuse' }] }).harm).toEqual([{ kinds: ['hate', 'threats'], level: 'medium', places: ['input'], then: 'refuse' }])
    // the area asks from medium on and refuses the worst: the package refuses all of it, and new are only the first two
    expect(adds(area, { harm: [{ kinds: ['threats'], places: ['input'], then: 'refuse' }] }).harm).toEqual([{ kinds: ['threats'], level: 'low', places: ['input'], then: 'refuse' }])
    expect(adds(area, { harm: [{ kinds: ['threats'], places: ['input'], then: 'ask' }] }).harm).toEqual([{ kinds: ['threats'], level: 'low', places: ['input'], then: 'ask' }])
    // an area that is stricter with the mild than with the worse: new is only what the package says of the worse
    const uneven = parseContentPolicy({ harm: { places: { input: { hate: { low: 'ask', medium: 'note', high: 'ask' } } } } })
    expect(adds(uneven, { harm: [{ kinds: ['hate'], places: ['input'], then: 'ask' }] }).harm).toEqual([{ kinds: ['hate'], level: 'medium', places: ['input'], then: 'ask' }])
    expect(adds(DEFAULT_CONTENT_POLICY, { harm: [{ kinds: ['sexual'], places: ['input'], then: 'note' }, { kinds: ['sexual'], level: 'high', places: ['input'], then: 'refuse' }] }).harm).toEqual([
      { kinds: ['sexual'], level: 'low', places: ['input'], then: 'note' }, { kinds: ['sexual'], level: 'high', places: ['input'], then: 'refuse' },
    ])
  })

  test('of any two sets of rules: all that the lines say, written as a package, gives the same again, and no line could be left out', () => {
    let lines = 0
    for (let seed = 0; seed < 1_000; seed++) {
      const random = randomFrom(seed)
      const above = joinPolicies(DEFAULT_CONTENT_POLICY, withPackage(NOTHING_ASKED, policyOfPackage(anyRules(random))))
      const joined = withPackage(above, policyOfPackage(anyRules(random)))
      const added = addedRules(above, joined)
      const written = ({ data, harm }: Pick<AddedRules, 'data' | 'harm'>) => {
        const { places, harm: harms } = withPackage(above, policyOfPackage({ data, ...(harm.length > 0 && { harm }) } as PackageContentRules))
        return { places, harm: harms?.places ?? null }
      }
      const whole = { places: joined.places, harm: joined.harm?.places ?? null }
      expect([seed, written(added)]).toEqual([seed, whole])
      for (const list of ['data', 'harm'] as const) {
        for (const line of added[list]) {
          expect([seed, line, Bun.deepEquals(written({ ...added, [list]: (added[list] as object[]).filter((one) => one !== line) }), whole)]).toEqual([seed, line, false])
          lines++
        }
      }
      expect([...above.own.filter((rule) => joined.own.includes(rule)).map(({ name }) => name), ...added.own.map(({ name }) => name)].toSorted()).toEqual(joined.own.map(({ name }) => name).toSorted())
      expect(added.topics.every((topic) => joined.topics.includes(topic) && !above.topics.includes(topic))).toBe(true)
      expect(added.onlyTopics.every((list) => joined.onlyTopics.includes(list) && !above.onlyTopics.includes(list))).toBe(true)
      // "say" and "ask_again" are two sentences for the same end
      expect(added.sense).toEqual(joined.sense?.least === above.sense?.least && (joined.sense?.then === 'refuse') === (above.sense?.then === 'refuse') && (joined.sense?.then === 'note') === (above.sense?.then === 'note') ? null : joined.sense)
      expect(added.ordersWait).toBe(!Bun.deepEquals(joined.marks, above.marks))
      expect(addedRules(joined, joined)).toEqual(NOTHING)
    }
    expect(lines).toBeGreaterThan(2_000)
  })
})

describe('a text of its runs', () => {
  const EMAIL = 'ada@example.com'
  const checksWith = (area: object, rules: object | null) => {
    const policy = parseContentPolicy(area)
    return createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: (_area, { release }) => (release === 'strict' && rules ? withPackage(policy, asks(rules)) : policy) })
  }
  const at = { areaId: 'finance', caseId: 'c-1' }

  test('is held to them in each place, and one of another package is not', async () => {
    for (const place of CONTENT_PLACES) {
      const checks = checksWith({}, { data: [{ kinds: ['email'], places: [place], then: 'refuse' }] })
      const verdicts = await Promise.all(CONTENT_PLACES.map(async (where) => (await checks.check({ ...at, release: 'strict', place: where, value: `Write to ${EMAIL}.` as Json })).verdict))
      expect(verdicts).toEqual(CONTENT_PLACES.map((where) => (where === place ? 'refuse' : 'pass')))
      expect(await checks.check({ ...at, release: 'other', place, value: `Write to ${EMAIL}.` })).toMatchObject({ verdict: 'pass', value: `Write to ${EMAIL}.` })
    }
  })

  test('a model does not hear what day it is where a day stops its work or waits for a person, and hears it in every other case', async () => {
    const told = async (then: 'note' | 'hide' | 'ask' | 'refuse', place: (typeof CONTENT_PLACES)[number] = 'to_model') => {
      const checks = checksWith({}, { data: [{ kinds: ['date'], places: [place], then }] })
      return [await checks.tellsDay!({ ...at, release: 'strict' }), await checks.tellsDay!({ ...at, release: 'other' })]
    }
    expect(await Promise.all([told('note'), told('hide'), told('ask'), told('refuse'), told('refuse', 'to_system')])).toEqual([[true, true], [true, true], [false, true], [false, true], [true, true]])
  })

  test('is written for a person only as far as its rules let it, while it is written and when it is whole', async () => {
    const checks = checksWith({}, { own: [{ name: 'Project', words: ['Falkenhorst'], places: ['to_system'], then: 'hide' }], data: [{ kinds: ['email'], places: ['to_system'], then: 'refuse' }] })
    expect([await checks.looksAtAnswers!({ ...at, release: 'strict' }), await checks.looksAtAnswers!({ ...at, release: 'other' })]).toEqual([true, false])
    const settled = 'This is about Falkenhorst'
    // the word can still go on, and what stands there already is hidden
    expect(await checks.settledTo!({ ...at, release: 'strict' }, settled)).toBeLessThanOrEqual('This is about '.length)
    const twoWords = checksWith({}, { own: [{ name: 'Project', words: ['Falkenhorst Nord'], places: ['to_system'], then: 'hide' }] })
    expect(await Promise.all(['strict', 'other'].map((release) => twoWords.settledTo!({ ...at, release }, `${settled} `)))).toEqual(['This is about '.length, settled.length + 1])
    expect(await checks.check({ ...at, release: 'strict', place: 'to_system', value: `${settled}.`, forPerson: true })).toMatchObject({ value: 'This is about [own 1 kfzqt].' })
    expect(await checks.check({ ...at, release: 'other', place: 'to_system', value: `${settled}.`, forPerson: true })).toMatchObject({ value: `${settled}.` })
  })
})

describe('an agent for people without an account (#2177)', () => {
  const agent = { chat: { public: { tools: [], texts: {} }, open_to: ['role:visitor'] } }
  const rules = (own: object | null, isPublic: boolean) => rulesOfRelease({ manifest: own ? { content_rules: PackageContentRulesSchema.parse(own) } : {}, agents: isPublic ? { help: agent } : {} } as unknown as Parameters<typeof rulesOfRelease>[0])

  test('a release with one has strict rules, whatever the area says, and one without it has only its own', () => {
    expect(rules(null, false)).toBeNull()
    const { places } = withPackage(parseContentPolicy({}), rules(null, true)!)
    for (const place of CONTENT_PLACES) for (const kind of ['card', 'iban', 'us_ssn', 'secret'] as const) expect(CONTENT_RULES.indexOf(places[place][kind])).toBeGreaterThanOrEqual(CONTENT_RULES.indexOf('hide'))
    const harm = withPackage(parseContentPolicy({}), rules(null, true)!).harm!
    for (const place of ['input', 'to_system'] as const) for (const kind of ['hate', 'threats', 'sexual'] as const) expect([place, kind, harm.places[place][kind].medium, harm.places[place][kind].high]).toEqual([place, kind, 'refuse', 'refuse'])
    expect(harm.places.input.self_harm.low).toBe('refuse')
  })
  test('what the package or the area says stricter still holds', () => {
    const { places } = rules({ data: [{ kinds: ['card', 'email'], places: ['input'], then: 'refuse' }] }, true)!
    expect([places.input.card, places.input.email, places.to_model.card]).toEqual(['refuse', 'refuse', 'hide'])
    expect(withPackage(parseContentPolicy({ places: { input: { iban: 'refuse' } } }), rules(null, true)!).places.input.iban).toBe('refuse')
  })
})
