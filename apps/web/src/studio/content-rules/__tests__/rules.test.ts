/** What a change on the page makes of the rules (SAF-1). In the browser: apps/web/e2e/studio/content-rules.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { CONTENT_HARMS, CONTENT_PLACES, HARM_AT_FIRST, HARM_CHOICES, HARM_LEVELS, HARM_RULES, type HarmChoice, type HarmLevels, isSameHarm, looksForAnyHarm, withHarm } from '@nexgile/agent-spec/content'
import type { ClassRule } from '@nexgile/agent-spec/classes'
import { changesOfRules, KNOWN_CLOUD_CHECKS, KNOWN_MEMORY_SERVICES, type OrganizationRules, OrganizationRulesSchema } from '@nexgile/agent-spec/content-rules'
import {
  type Change, checkAtFirst, checkOf, CLOUDS, differenceOf, harmOf, harmToChange, KIND_CHOICES, KINDS, type KindChoice, kindChoiceOf, kindLines, linesOf, ownChecks, type Rules, rulesOf, rulesOfKind, withCheck, withContent, withEntry, withHarmSetting,
  askedOf, belowOf, classesLeft, classRulesOf, listedChoiceOf, listedOf, messagesOf, sourcesOf, withAsked, withBelow, withClassRule, withKinds, withListed, withMessages, withOneListed, withoutCounting, withModels, withSources, withUnmarked, withWords, withWork, workOf,
} from '../rules'

const all = (...changes: Change[]): Rules => changes.reduce<Rules>((rules, change) => change(rules), {})
const isRight = (rules: Rules) => {
  const read = OrganizationRulesSchema.safeParse(rules)
  expect(read.success ? null : read.error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)).toBeNull()
}
const different = (a: Rules, b: Rules) => changesOfRules(a as OrganizationRules, b as OrganizationRules)

test('what an answer says was done: an empty rule is one, no rule leaves it to the agents, and the sources stay as they are', () => {
  expect([workOf({}), workOf({ content: { sources: {} } }), workOf({ content: { whatWasDone: {} } })]).toEqual([null, null, { below: 'person' }])
  const both = withWork({ below: 'say_so' })({ content: { sources: {} } })
  expect(both).toEqual({ content: { sources: {}, whatWasDone: { below: 'say_so' } } })
  expect(different({ content: { sources: {} } }, both).map(({ part }) => part)).toEqual(['what_was_done'])
  expect(withContent({ content: { whatWasDone: {} } }, { outsideCheckFails: 'refuse' })).toEqual({ content: { whatWasDone: {}, outsideCheckFails: 'refuse' } })
  expect([withWork(null)(both), withWork(null)({ content: { whatWasDone: {} } })]).toEqual([{ content: { sources: {} } }, {}])
  expect([askedOf({}), askedOf({ content: { whatWasDone: {} } }), askedOf({ content: { everyQuestion: {} } })]).toEqual([null, null, { below: 'person' }])
  const three = withAsked({ below: 'try_again' })(both)
  expect(three).toEqual({ content: { sources: {}, whatWasDone: { below: 'say_so' }, everyQuestion: { below: 'try_again' } } })
  expect(different(both, three).map(({ part }) => part)).toEqual(['every_question'])
  expect(withContent({ content: { everyQuestion: {} } }, { outsideCheckFails: 'refuse' })).toEqual({ content: { everyQuestion: {}, outsideCheckFails: 'refuse' } })
  expect([withAsked(null)(three), withAsked(null)({ content: { everyQuestion: {} } })]).toEqual([both, {}])
})

test('what stands below each email: each text changes alone, others stay as somebody else has written them meanwhile, and without any the version says nothing', () => {
  const [DE, ANY] = ['Example GmbH, Musterstadt', 'Example GmbH, Germany']
  const none = { added: [], gone: [] }
  expect([belowOf({}), belowOf({ content: { belowEmails: { text: ANY } } })]).toEqual([null, { text: { any: ANY }, except: [] }])
  const first = withBelow(null, { any: `\n${ANY}  \n\n` }, { added: ['acme.test'], gone: [] })({ content: { outsideCheckFails: 'refuse' } })
  expect(first).toEqual({ content: { outsideCheckFails: 'refuse', belowEmails: { text: { any: ANY }, except: ['acme.test'] } } })
  const was = belowOf(first)
  const meanwhile = { content: { belowEmails: { text: { any: 'Example GmbH, Neustadt', fr: 'Example GmbH, Allemagne' }, except: ['acme.test', 'globex.test'] } } }
  expect(withBelow(was, { de: DE }, { added: [], gone: ['acme.test'] })(meanwhile)).toEqual({ content: { belowEmails: { text: { any: 'Example GmbH, Neustadt', fr: 'Example GmbH, Allemagne', de: DE }, except: ['globex.test'] } } })
  // somebody has taken the rule away while a text for one language was written: it comes back whole
  expect(withBelow(was, { de: DE }, none)({})).toEqual({ content: { belowEmails: { text: { any: ANY, de: DE }, except: ['acme.test'] } } })
  expect(withBelow(was, { any: ' ' }, none)(first)).toEqual({ content: { outsideCheckFails: 'refuse' } })
  expect(withBelow(was, { any: '' }, none)(meanwhile)).toEqual({ content: { belowEmails: { text: { any: 'Example GmbH, Allemagne', fr: 'Example GmbH, Allemagne' }, except: ['acme.test', 'globex.test'] } } })
})

test('messages to one person: the first choice writes the usual number with it, and each choice changes its own part alone', () => {
  expect([messagesOf({}), messagesOf({ content: { messagesToOne: {} } })]).toEqual([null, { most: 3, over: 'ask', except: [] }])
  expect(withContent({ content: { messagesToOne: {} } }, { outsideCheckFails: 'refuse' })).toEqual({ content: { messagesToOne: {}, outsideCheckFails: 'refuse' } })
  const first = all(withMessages({ over: 'refuse' }))
  expect(first).toEqual({ content: { messagesToOne: { most: 3, over: 'refuse' } } })
  const five = all(() => first, withMessages({ most: 5 }), withoutCounting({ added: ['acme.test', '+49 30 1234567'], gone: [] }))
  expect(five).toEqual({ content: { messagesToOne: { most: 5, over: 'refuse', except: ['acme.test', '+49 30 1234567'] } } })
  for (const rules of [first, five]) isRight(rules)
  // what somebody else has added meanwhile stays, and what is gone from the list is gone from the version
  expect(withoutCounting({ added: [], gone: ['acme.test'] })({ content: { messagesToOne: { except: ['acme.test', 'globex.test'] } } })).toEqual({ content: { messagesToOne: { most: 3, over: 'ask', except: ['globex.test'] } } })
  expect([withMessages(null)(five), withoutCounting({ added: ['acme.test'], gone: [] })({})]).toEqual([{}, {}])
})

describe('sources of answers', () => {
  test('the first choice writes the usual share with it, and each choice changes its own part alone', () => {
    expect(sourcesOf({})).toBeNull()
    const first = all(withSources({ below: 'try_again' }))
    expect(first).toEqual({ content: { sources: { least: '0.8', below: 'try_again' } } })
    isRight(first)
    expect(withSources({ least: '0.95' })(first)).toEqual({ content: { sources: { least: '0.95', below: 'try_again' } } })
    expect(withSources({ below: 'say_so' })(withSources({ least: '0.95' })(first))).toEqual({ content: { sources: { least: '0.95', below: 'say_so' } } })
    expect(withSources(null)(first)).toEqual({})
    expect(different({}, first).map(({ part }) => part)).toEqual(['sources', 'sources_below'])
  })
  test('an empty one, as somebody has written it by hand, is not lost with another change', () => {
    const empty: Rules = { content: { sources: {} } }
    expect(sourcesOf(empty)).toEqual({ least: '0.8', below: 'person' })
    expect(withContent(empty, { outsideCheckFails: 'refuse' })).toEqual({ content: { sources: {}, outsideCheckFails: 'refuse' } })
    expect(withKinds(new Map([['email', KIND_CHOICES.hide]]))(empty).content!.sources).toEqual({})
  })
})

describe('kinds of data', () => {
  test('one kind is changed, and nothing else', () => {
    const before = all(withKinds(new Map([['name', KIND_CHOICES.hide], ['email', KIND_CHOICES.models]])))
    expect(before).toEqual({ content: { places: { input: { name: 'hide' }, from_outside: { name: 'hide' }, to_model: { email: 'hide', name: 'hide' }, to_system: { name: 'hide' } } } })
    isRight(before)
    const after = withKinds(new Map([['email', KIND_CHOICES.refuse]]))(before)
    expect(rulesOfKind(after, 'name')).toEqual(KIND_CHOICES.hide)
    expect(new Set(different(before, after).map(({ what }) => what))).toEqual(new Set(['email']))
  })
  test('left to each area, a kind is gone from the version, and an empty version says nothing at all', () => {
    const rules = all(withKinds(new Map([['email', KIND_CHOICES.hide]])))
    expect(withKinds(new Map([['email', KIND_CHOICES.let_through]]))(rules)).toEqual({})
  })
  test('each choice is found again, and another mixture is none of them', () => {
    for (const choice of Object.keys(KIND_CHOICES) as KindChoice[]) expect(kindChoiceOf(rulesOfKind(all(withKinds(new Map([['iban', KIND_CHOICES[choice]]]))), 'iban')), choice).toBe(choice)
    expect(kindChoiceOf({ ...KIND_CHOICES.note, to_system: 'refuse' })).toBeNull()
  })
  test('the table has each kind once: those with the same rules in one line, the strictest rule first, and what nobody speaks of at the end', () => {
    const lines = kindLines(all(withKinds(new Map([['email', KIND_CHOICES.models], ['phone', KIND_CHOICES.models], ['iban', { ...KIND_CHOICES.note, to_model: 'hide', to_system: 'refuse' }]]))))
    expect(lines.flatMap(({ kinds }) => kinds).toSorted()).toEqual([...KINDS].toSorted())
    expect(lines.find(({ kinds }) => kinds.includes('email'))!.kinds.toSorted()).toEqual(['email', 'phone'])
    expect(lines.find(({ kinds }) => kinds.includes('iban'))!.rules).toEqual([{ rule: 'refuse', at: ['to_system'] }, { rule: 'hide', at: ['to_model'] }, { rule: 'note', at: ['input', 'from_outside'] }])
    expect(lines.at(-1)!.rules).toEqual([])
    expect(lines.slice(0, -1).every(({ rules }) => rules.length > 0)).toBe(true)
  })
})

describe('harmful content', () => {
  const choose = (harm: (typeof CONTENT_HARMS)[number], choice: HarmChoice) => withHarmSetting((was) => withHarm(was, harm, HARM_CHOICES[choice]))
  test('nothing is looked for at first, and the first choice brings the care for whoever may hurt themselves', () => {
    expect(looksForAnyHarm(harmOf({}))).toBe(false)
    expect(harmToChange({})).toEqual(HARM_AT_FIRST)
    const rules = all(choose('hate', 'refuse_medium'))
    expect(rules).toEqual({ content: { harm: { places: { input: { hate: { medium: 'refuse' } }, from_outside: { hate: { medium: 'refuse' } }, to_system: { hate: { medium: 'refuse' } } } } } })
    expect(harmOf(rules).places.input.self_harm).toEqual(HARM_CHOICES.ask)
    isRight(rules)
  })
  test('only the usual care is an empty setting, which still says that somebody looks', () => {
    const rules = all(choose('hate', 'refuse'), choose('hate', 'let_through'))
    expect(rules).toEqual({ content: { harm: {} } })
    isRight(rules)
    expect(harmOf(rules)).toEqual(HARM_AT_FIRST)
    // a change of something else leaves it there
    expect(withContent(rules, { readable: ['Example Corp'] })).toEqual({ content: { harm: {}, readable: ['Example Corp'] } })
  })
  test('when nobody looks for anything any more, the version says nothing about it', () => {
    expect(all(choose('hate', 'refuse'), choose('hate', 'let_through'), choose('self_harm', 'let_through'))).toEqual({})
  })
  test('who is told, what people read, and what happens while the model is away stand only where they are not the usual ones', () => {
    const rules = all(withHarmSetting((was) => ({ ...was, tell: ['approver', 'operator'], away: 'go_on', says: { refused: { any: 'We cannot take this text in. Ask the works council.' } } })))
    expect(rules.content!.harm).toEqual({ away: 'go_on', tell: ['approver', 'operator'], says: { refused: { any: 'We cannot take this text in. Ask the works council.' } } })
    isRight(rules)
    expect(all(() => rules, withHarmSetting((was) => ({ ...was, tell: ['operator'], away: 'wait', says: {} })))).toEqual({ content: { harm: {} } })
  })
  test('whatever is chosen for every place and level is read again as it was chosen (400 times, made up by chance)', () => {
    let seed = 1
    const next = (most: number) => (seed = (seed * 48_271) % 2_147_483_647) % most
    for (let i = 0; i < 400; i++) {
      const levels = (): HarmLevels => {
        const [low, medium, high] = [next(4), next(4), next(4)].toSorted((a, b) => a - b).map((at) => HARM_RULES[at]!)
        return { low: low!, medium: medium!, high: high! }
      }
      const places = Object.fromEntries(CONTENT_PLACES.map((place) => [place, Object.fromEntries(CONTENT_HARMS.map((harm) => [harm, levels()]))])) as unknown as (typeof HARM_AT_FIRST)['places']
      const rules = all(withHarmSetting((was) => ({ ...was, places })))
      const read = harmOf(rules)
      for (const place of CONTENT_PLACES) for (const harm of CONTENT_HARMS) expect(isSameHarm(read.places[place][harm], places[place][harm]), JSON.stringify([i, place, harm, places[place][harm], rules])).toBe(true)
      isRight(rules)
    }
    expect(HARM_LEVELS).toHaveLength(3)
  })
})

describe('checks outside', () => {
  test('each has its own fields, and what is chosen is read again', () => {
    for (const id of [...CLOUDS, 'http', 'opa', 'valid-sql']) {
      const rules = all(withCheck(id, checkAtFirst(id)))
      isRight(rules)
      expect(Object.keys(rules.checks![id]!), id).toEqual([...(id === 'opa' ? [] : ['places']), 'away', // the rule of each kind of data says what follows a find of a service that finds only those
        ...(CLOUDS.includes(id) && id !== 'azure-ai-language' ? ['found'] : [])])
      if (id !== 'opa') expect(checkOf(rules, id), id).toEqual(checkAtFirst(id))
      // a model reads the same text many times, so nobody asks a service of a cloud there unless somebody chose it
      expect(checkAtFirst(id).places, id).toEqual(CLOUDS.includes(id) ? ['input', 'from_outside', 'to_system'] : ['to_system'])
    }
  })
  test('one is changed in its place, and gone when it is switched off', () => {
    const rules = all(withCheck('valid-sql', checkAtFirst('valid-sql')), withCheck('http', checkAtFirst('http')), withCheck('model-armor', checkAtFirst('model-armor')))
    expect(ownChecks(rules)).toEqual(['valid-sql', 'http'])
    const after = withCheck('valid-sql', { places: ['input', 'to_system'], away: 'go_on', found: 'ask' })(rules)
    expect(ownChecks(after)).toEqual(['valid-sql', 'http'])
    expect(checkOf(after, 'valid-sql')).toMatchObject({ places: ['input', 'to_system'], away: 'go_on' })
    expect([withCheck('valid-sql', null), withCheck('http', null), withCheck('model-armor', null)].reduce((was, change) => change(was), after)).toEqual({})
    expect(checkOf(after, 'gone')).toBeNull()
  })
  test('one written in a file with less in it has the usual values', () => {
    expect(checkOf({ checks: { http: {} } } as Rules, 'http')).toEqual({ places: ['to_system'], away: 'stop', found: 'ask' })
  })
})

describe('lists', () => {
  const [prices, plans] = [{ name: 'Prices', about: 'Prices that are not public.' }, { name: 'Plans', about: 'Plans that are not public.' }]
  test('an entry is added at the end, changed in its place under a new name, and taken away by its name', () => {
    const two = all(withEntry('topics', null, prices), withEntry('topics', null, plans))
    expect(two.content!.topics).toEqual([prices, plans])
    isRight(two)
    const renamed = withEntry('topics', prices, { ...prices, name: 'Discounts' })(two)
    expect(renamed.content!.topics!.map(({ name }) => name)).toEqual(['Discounts', 'Plans'])
    expect(withEntry('topics', plans, null)(withEntry('topics', { ...prices, name: 'Discounts' }, null)(renamed))).toEqual({})
  })
  test('an entry that somebody else took away meanwhile: a change of it adds it again, and taking it away changes nothing', () => {
    const one = all(withEntry('topics', null, plans))
    expect(withEntry('topics', prices, prices)(one).content!.topics).toEqual([plans, prices])
    expect(withEntry('topics', prices, null)(one)).toEqual(one)
  })
  test('only what the person changed goes into an entry that somebody else changed meanwhile', () => {
    const seen = { name: 'Projects', words: ['Bluebird', 'Kingfisher'], then: 'hide' as const }
    const theirs = { name: 'Projects', words: ['Bluebird', 'Kingfisher', 'Heron'], then: 'refuse' as const, secret: true }
    const mine = { ...seen, words: ['Kingfisher', 'Stork'], pattern: 'P-[0-9]{4}' }
    expect(withEntry('own', seen, mine)({ content: { own: [theirs] } })).toEqual({ content: { own: [{ name: 'Projects', words: ['Kingfisher', 'Heron', 'Stork'], then: 'refuse', secret: true, pattern: 'P-[0-9]{4}' }] } })
    // a field that the person emptied is gone
    expect(withEntry('own', mine, { name: 'Projects', words: mine.words })({ content: { own: [mine] } })).toEqual({ content: { own: [{ name: 'Projects', words: mine.words }] } })
    const check = { places: ['input' as const], away: 'stop' as const, found: 'ask' as const }
    const now = withCheck('model-armor', { ...check, found: 'refuse' })({})
    expect(checkOf(withCheck('model-armor', { ...check, away: 'go_on' }, check)(now), 'model-armor')).toEqual({ places: ['input'], away: 'go_on', found: 'refuse' })
    // switched off meanwhile: it is there again as the person wrote it
    expect(checkOf(withCheck('model-armor', { ...check, away: 'go_on' }, check)({}), 'model-armor')).toEqual({ ...check, away: 'go_on' })
  })
  test('words: what came and went goes into a list that is another one by now', () => {
    expect(differenceOf(['a', 'b', 'c'], ['b', 'd'])).toEqual({ added: ['d'], gone: ['a', 'c'] })
    expect(withWords(['a', 'b', 'c', 'x'], { added: ['d', 'x'], gone: ['a', 'c'] })).toEqual(['b', 'x', 'd'])
    expect(withWords(undefined, { added: [], gone: ['a'] })).toEqual([])
    expect(linesOf('  one \r\n\n two\none\n   \n')).toEqual(['one', 'two'])
  })
  test('models: an empty list allows every name, so it is not there', () => {
    const none = { added: [], gone: [] }
    const rules = all(withModels({ names: { added: ['claude-*'], gone: [] }, labels: { added: ['eu'], gone: [] } }))
    expect(rules).toEqual({ models: { names: ['claude-*'], labels: ['eu'] } })
    isRight(rules)
    expect(withModels({ names: { added: [], gone: ['claude-*'] }, labels: none })(rules)).toEqual({ models: { labels: ['eu'] } })
    expect(withModels({ names: { added: [], gone: ['claude-*'] }, labels: { added: [], gone: ['eu'] } })(rules)).toEqual({})
    // makers and places (BLD-1): in the order of the page, and only what this person ticked goes in or out
    const ticked = withModels({ names: none, labels: none, notFrom: { added: ['azure', 'groq'], gone: [] }, notIn: { added: ['china'], gone: [] } })
    expect(ticked({ models: { notFrom: ['xai'] } })).toEqual({ models: { notFrom: ['groq', 'xai', 'azure'], notIn: ['china'] } })
    expect(withModels({ names: none, labels: none, notFrom: { added: [], gone: ['azure', 'groq'] }, notIn: { added: [], gone: ['china'] } })(ticked({}))).toEqual({})
    // a change of the names alone leaves them
    expect(withModels({ names: none, labels: none })({ models: { notIn: ['unknown'] } })).toEqual({ models: { notIn: ['unknown'] } })
  })
})

describe.each([['memory', KNOWN_MEMORY_SERVICES, 'mem0'], ['clouds', KNOWN_CLOUD_CHECKS, 'azure-ai-language']] as const)('which services areas may use: %s', (part, known, one) => {
  const KNOWN = Object.keys(known)
  test('left to the areas, none, or some services: the choice begins with all, and each is taken away by itself', () => {
    expect([listedChoiceOf(part, {}), listedChoiceOf(part, all(withListed(part, 'nowhere'))), listedChoiceOf(part, all(withListed(part, 'some')))]).toEqual(['areas', 'nowhere', 'some'])
    const some = all(withListed(part, 'some'), withOneListed(part, one, false))
    isRight(some)
    expect(some).toEqual({ [part]: { services: KNOWN.filter((id) => id !== one) } })
    expect(listedOf(part, withOneListed(part, one, true)(some)).every(({ isAllowed }) => isAllowed)).toBe(true)
    // chosen once more, nothing is ticked again
    expect(withListed(part, 'some')(some)).toEqual(some)
    expect(withListed(part, 'areas')(some)).toEqual({})
  })
  test('without the last one it is nowhere, and never everywhere', () => {
    const none = all(withListed(part, 'some'), ...KNOWN.map((id) => withOneListed(part, id, false)))
    expect(none).toEqual({ [part]: { services: [] } })
    expect(listedChoiceOf(part, none)).toBe('nowhere')
  })
  test('one that this page does not know stays, and can be taken away', () => {
    const rules: Rules = { [part]: { services: ['house', one] } }
    expect(listedOf(part, rules).filter(({ isAllowed }) => isAllowed).map(({ id }) => id)).toEqual([one, 'house'])
    expect(withOneListed(part, 'house', false)(rules)).toEqual({ [part]: { services: [one] } })
    // somebody else has left it to the areas meanwhile
    expect(withOneListed(part, one, false)({})).toEqual({ [part]: { services: KNOWN.filter((id) => id !== one) } })
  })
})

describe('classes of information (GRD-3)', () => {
  const OFFICER: ClassRule = { from: 'protected', models: { connections: ['own-au'] }, systems: [], roles: ['case-officer'] }
  test('one rule for each class, from the lowest on, and without the last one nothing is said', () => {
    const rules = all(withClassRule(null, OFFICER), withClassRule(null, { from: 'official-sensitive', models: { labels: ['australia'] } }), withUnmarked('official'))
    expect(rules).toEqual({ content: { classes: { scheme: 'pspf', unmarked: 'official', rules: [{ from: 'official-sensitive', models: { labels: ['australia'] } }, OFFICER] } } })
    isRight(rules)
    expect(classesLeft(rules)).toEqual(['unofficial', 'official', 'secret', 'top-secret'])
    expect(different({}, rules).map(({ part }) => part)).toEqual(['class_unmarked', 'class_label', 'class_connection', 'class_nowhere', 'class_role'])
    expect(all(() => rules, withClassRule(OFFICER, null), withUnmarked(null))).toEqual({ content: { classes: { scheme: 'pspf', rules: [{ from: 'official-sensitive', models: { labels: ['australia'] } }] } } })
    // also what an unmarked case counts as: without a rule it means nothing
    expect(all(() => rules, withClassRule(OFFICER, null), withClassRule({ from: 'official-sensitive', models: { labels: ['australia'] } }, null))).toEqual({})
    expect(withUnmarked('official')({})).toEqual({})
  })
  test('each part can be said and taken back, and to go nowhere is something else than to say nothing', () => {
    const start = all(withClassRule(null, OFFICER))
    const everywhere: ClassRule = { from: 'protected', roles: ['case-officer'] }
    expect(classRulesOf(withClassRule(OFFICER, everywhere)(start))?.rules).toEqual([everywhere])
    expect(classRulesOf(withClassRule(everywhere, { ...everywhere, systems: [] })(all(withClassRule(null, everywhere))))?.rules).toEqual([{ ...everywhere, systems: [] }])
    expect(classRulesOf(withClassRule(OFFICER, { ...OFFICER, systems: ['registry'] })(start))?.rules).toEqual([{ ...OFFICER, systems: ['registry'] }])
    expect(classRulesOf(withClassRule({ ...OFFICER, systems: ['registry'] }, OFFICER)(all(withClassRule(null, { ...OFFICER, systems: ['registry'] }))))?.rules).toEqual([OFFICER])
  })
  test('under another class it is the same rule, and never a second one of a class', () => {
    const start = all(withClassRule(null, OFFICER), withClassRule(null, { from: 'secret', roles: ['reader'] }))
    const moved = withClassRule(OFFICER, { ...OFFICER, from: 'official-sensitive' })(start)
    expect(classRulesOf(moved)?.rules.map(({ from }) => from)).toEqual(['official-sensitive', 'secret'])
    // somebody else has written one for this class meanwhile
    expect(classRulesOf(withClassRule(null, { from: 'secret', systems: [] })(start))?.rules).toEqual([OFFICER, { from: 'secret', systems: [] }])
    isRight(moved)
  })
  test('what somebody else has written meanwhile stays, and what they took away does not come back by itself', () => {
    const theirs = all(withClassRule(null, { from: 'protected', models: { connections: ['own-au', 'own-nz'], labels: ['australia'] }, roles: ['case-officer', 'lawyer'] }))
    // the person saw OFFICER, and added a role
    expect(classRulesOf(withClassRule(OFFICER, { ...OFFICER, roles: ['case-officer', 'approver'] })(theirs))?.rules).toEqual([{ from: 'protected', models: { connections: ['own-au', 'own-nz'], labels: ['australia'] }, roles: ['case-officer', 'lawyer', 'approver'] }])
    // the rule is gone: the change writes it anew
    expect(classRulesOf(withClassRule(OFFICER, { ...OFFICER, roles: ['approver'] })({}))?.rules).toEqual([{ ...OFFICER, roles: ['approver'] }])
    expect(withClassRule(OFFICER, null)({})).toEqual({})
  })
})

describe('where code and browsers run', () => {
  test('the choices are those of the memory services, and neither touches the other', () => {
    const memory: Rules = { memory: { services: ['mem0'] } }
    const some = withListed('outside', 'some')(memory)
    isRight(some)
    expect(some).toEqual({ ...memory, outside: { places: ['browserbase', 'e2b'] } })
    expect(withOneListed('outside', 'e2b', false)(some)).toEqual({ ...memory, outside: { places: ['browserbase'] } })
    expect(withListed('outside', 'nowhere')(some)).toEqual({ ...memory, outside: { places: [] } })
    expect(withListed('outside', 'areas')(some)).toEqual(memory)
    expect([listedChoiceOf('outside', memory), listedChoiceOf('memory', { outside: { places: [] } })]).toEqual(['areas', 'areas'])
  })
})

test('a change never touches the rules that it was given, nor another part of them', () => {
  const start = all(withKinds(new Map([['email', KIND_CHOICES.hide]])), withHarmSetting((was) => withHarm(was, 'threats', HARM_CHOICES.refuse)), withCheck('http', checkAtFirst('http')), withEntry('own', null, { name: 'Projects', words: ['Bluebird'] }), withModels({ names: { added: ['gpt-*'], gone: [] }, labels: { added: [], gone: [] } }))
  isRight(start)
  const frozen = JSON.stringify(start)
  const changes: Array<[string, Change]> = [
    ['kind', withKinds(new Map([['phone', KIND_CHOICES.refuse]]))], ['harm', withHarmSetting((was) => withHarm(was, 'hate', HARM_CHOICES.note))], ['check', withCheck('opa', checkAtFirst('opa'))],
    ['own', withEntry('own', { name: 'Projects', words: ['Bluebird'] }, { name: 'Projects', words: ['Bluebird', 'Kingfisher'] })], ['topic', withEntry('topics', null, { name: 'Prices', about: 'Prices that are not public.' })], ['readable', (rules) => withContent(rules, { readable: ['Example Corp'] })],
    ['model', withModels({ names: { added: ['claude-*'], gone: [] }, labels: { added: [], gone: [] } })],
  ]
  for (const [part, change] of changes) {
    const after = change(start)
    isRight(after)
    expect([...new Set(different(start, after).map((one) => one.part))], part).toEqual([part as 'kind'])
    expect(JSON.stringify(start), part).toBe(frozen)
  }
  expect(rulesOf(null)).toEqual({})

})
