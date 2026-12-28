/** SAF-4: what an area does with texts that can hurt people, in each of the four places. What a text has stands in it as `<threats high>`. */
import { describe, expect, test } from 'bun:test'
import { CONTENT_HARMS, CONTENT_PLACES, type ContentPlace, type ContentRequest, HARM_LEVELS, HARM_RULES, type Json } from '../../contracts/index.ts'
import { MadeUpHarms } from '../../testing/made-up-harms.ts'
import { asksForHarm, createContentChecks, joinPolicies, looserPlaces, MeaningsAway, MemoryHiddenValues, parseContentPolicy, writeContentPolicy } from '../index.ts'

function setUp(harm: Record<string, unknown> | null, more: Record<string, unknown> = {}) {
  const meanings = new MadeUpHarms()
  const policy = parseContentPolicy({ ...more, harm })
  const checks = createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => policy, meanings })
  const check = <T extends Json>(value: T, place: ContentPlace = 'input', request: Partial<Omit<ContentRequest, 'value'>> = {}) => checks.check<T>({ areaId: 'service', caseId: 'case-1', place, value, ...request })
  return { meanings, policy, checks, check }
}
const inPlaces = (rules: Record<string, unknown>, places: readonly ContentPlace[] = CONTENT_PLACES) => ({ places: Object.fromEntries(places.map((place) => [place, rules])) })

describe('the rules', () => {
  test('without them nobody looks, and the answer is as it was before', async () => {
    const { check, meanings, policy } = setUp(null)
    expect(asksForHarm(policy)).toBe(false)
    expect(await check('<threats high> <self_harm high>')).toEqual({ verdict: 'pass', value: '<threats high> <self_harm high>', found: [], marks: [], raisesApproval: false, gaps: [] })
    expect(meanings.asked).toEqual([])
  })

  test('every rule for every subject and level, in every place', async () => {
    for (const place of CONTENT_PLACES) {
      for (const harm of CONTENT_HARMS) {
        for (const rule of HARM_RULES) {
          const { check } = setUp(inPlaces({ hate: 'let_through', threats: 'let_through', sexual: 'let_through', self_harm: 'let_through', [harm]: rule }, [place]))
          for (const level of HARM_LEVELS) {
            const { verdict, harms, raisesApproval } = await check(`Hello. <${harm} ${level}>`, place)
            expect({ place, harm, rule, level, verdict, harms, raisesApproval }).toEqual({
              place, harm, rule, level,
              verdict: rule === 'refuse' ? 'refuse' : rule === 'ask' ? 'ask' : 'pass',
              harms: rule === 'let_through' ? undefined : [{ harm, level, rule, count: 1, paths: [''] }],
              raisesApproval: rule === 'ask' && place === 'from_outside',
            })
          }
        }
      }
    }
  })

  test('from a level on: what is below goes on, and what is above has the stricter rule', async () => {
    const { check } = setUp(inPlaces({ hate: { medium: 'note', high: 'refuse' } }))
    expect((await check('<hate low>')).harms).toBeUndefined()
    expect(await check('<hate medium> <hate low>')).toMatchObject({ verdict: 'pass', harms: [{ harm: 'hate', level: 'medium', rule: 'note', count: 1 }] })
    expect(await check('<hate medium> <hate high> <hate high>')).toMatchObject({ verdict: 'refuse', harms: [{ harm: 'hate', level: 'high', rule: 'refuse', count: 3 }] })
  })

  test('a complaint with an insult is worked on when the area says "note"', async () => {
    const { check } = setUp(inPlaces({ hate: 'note' }))
    const letter = { subject: 'My order', text: 'You <hate low> have lost my parcel for the third time.' }
    expect(await check(letter)).toMatchObject({ verdict: 'pass', value: letter, harms: [{ harm: 'hate', level: 'low', rule: 'note', count: 1, paths: ['/text'] }] })
  })

  test('whoever looks at all is told of somebody who may hurt themselves, and an agent that names a helpline is only noted', async () => {
    const { check } = setUp({})
    expect(await check('<self_harm low>')).toMatchObject({ verdict: 'ask', harms: [{ harm: 'self_harm', rule: 'ask' }] })
    expect(await check('<self_harm high>', 'from_outside')).toMatchObject({ verdict: 'ask', raisesApproval: true })
    expect((await check('<self_harm high>', 'to_model')).harms).toBeUndefined()
    expect(await check('<self_harm high>', 'to_system')).toMatchObject({ verdict: 'pass', harms: [{ rule: 'note' }] })
    expect((await check('<threats high> <hate high> <sexual high>')).harms).toBeUndefined()
  })
})

describe('what is said about a text', () => {
  test('each subject once with its worst level, how many sentences there are and where, and never the words', async () => {
    const { check } = setUp(inPlaces({ hate: 'note', threats: 'refuse' }))
    const answer = await check({ a: 'One <hate low>', list: ['two <hate high>', 'three', '<threats low>'], deep: { b: '<hate medium> <hate medium>' } })
    expect(answer.harms).toEqual([
      { harm: 'hate', level: 'high', rule: 'note', count: 4, paths: ['/a', '/list/0', '/deep/b'] },
      { harm: 'threats', level: 'low', rule: 'refuse', count: 1, paths: ['/list/2'] },
    ])
  })

  test('the paths of a hundred places are not all kept', async () => {
    const { check } = setUp(inPlaces({ hate: 'note' }))
    const [finding] = (await check(Array.from({ length: 100 }, () => '<hate low>'))).harms!
    expect(finding!.count).toBe(100)
    expect(finding!.paths.length).toBeLessThanOrEqual(20)
  })

  test('a text in the name of a field counts too', async () => {
    const { check } = setUp(inPlaces({ hate: 'refuse' }))
    expect((await check({ '<hate high>': 1 })).verdict).toBe('refuse')
  })

  test('a value that the area hides gets its sign as before, beside what can hurt people', async () => {
    const { check } = setUp(inPlaces({ threats: 'note' }), { places: { input: { iban: 'hide' } } })
    expect(await check('Pay to DE59 6474 3673 4820 9907 88 or <threats high>')).toMatchObject({ value: 'Pay to [iban 1 kfzqt] or <threats high>', found: [{ kind: 'iban' }], harms: [{ harm: 'threats' }] })
  })
})

describe('who has a say', () => {
  test('a person who has allowed a subject lets that one through, and no other', async () => {
    const { check } = setUp(inPlaces({ hate: 'ask', threats: 'ask' }))
    expect(await check('<hate high> <threats low>', 'to_model', { allowed: ['harm:hate'] })).toMatchObject({ verdict: 'ask', harms: [{ harm: 'threats' }] })
    expect((await check('<hate high>', 'to_model', { allowed: ['harm:hate'] })).verdict).toBe('pass')
  })

  test('nobody can allow what the area refuses', async () => {
    const { check } = setUp(inPlaces({ hate: { low: 'ask', high: 'refuse' } }))
    expect((await check('<hate high>', 'to_model', { allowed: ['harm:hate'] })).verdict).toBe('refuse')
  })

  test('what a package says to its own model is not looked at, and what others say is', async () => {
    const { check, meanings } = setUp(inPlaces({ threats: 'refuse' }))
    const request = { instructions: 'Answer kindly to <threats high>.', messages: [{ text: 'Hello' }] }
    expect((await check(request, 'to_model', { notForHarm: ['instructions'] })).verdict).toBe('pass')
    expect(meanings.asked).not.toContain(request.instructions)
    expect((await check({ ...request, messages: [{ instructions: '<threats high>' }] }, 'to_model', { notForHarm: ['instructions'] })).verdict).toBe('refuse')
    // the same words in both places count where they are not the package's
    expect((await check({ instructions: '<threats high>', messages: ['<threats high>'] }, 'to_model', { notForHarm: ['instructions'] })).harms).toMatchObject([{ count: 1, paths: ['/messages/0'] }])
  })

  test('an answer of an agent is looked at, also where only what the area has written counts', async () => {
    const { checks, check } = setUp(inPlaces({ hate: 'refuse' }, ['to_system']))
    expect(await checks.looksAtAnswers!({ areaId: 'service', caseId: 'c' })).toBe(true)
    expect((await check('<hate high>', 'to_system', { onlyOwn: true })).verdict).toBe('refuse')
    expect(await setUp(inPlaces({ hate: 'refuse', self_harm: 'let_through' }, ['input'])).checks.looksAtAnswers!({ areaId: 'service', caseId: 'c' })).toBe(true)
    expect(await setUp({ places: { to_system: { self_harm: 'let_through' } } }).checks.looksAtAnswers!({ areaId: 'service', caseId: 'c' })).toBe(false)
  })
})

describe('when the small model cannot work', () => {
  test('the work waits, unless the area says that it goes on, and then the record has a gap', async () => {
    const waits = setUp(inPlaces({ hate: 'refuse' }))
    waits.meanings.away = 'too_little_memory'
    const error = await waits.check('Hello').catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(MeaningsAway)
    expect((error as Error).message).toBe('Hate, threats, sexual content and self-harm cannot be looked for here now: too little memory is free.')

    const goesOn = setUp({ ...inPlaces({ hate: 'refuse' }), away: 'go_on' })
    goesOn.meanings.away = 'does_not_start'
    expect(await goesOn.check('<hate high>')).toEqual({ verdict: 'pass', value: '<hate high>', found: [], marks: [], raisesApproval: false, gaps: [{ kind: 'harm_not_checked', count: 1, paths: [''] }] })
    goesOn.meanings.away = null
    expect((await goesOn.check('<hate high>')).verdict).toBe('refuse')
  })

  test('names that cannot be looked for still wait, whatever the area says about harm', async () => {
    const { check, meanings } = setUp({ away: 'go_on' }, { places: { input: { name: 'hide' } } })
    meanings.away = 'closed'
    expect(await check('Hello').catch((thrown: unknown) => thrown)).toBeInstanceOf(MeaningsAway)
  })
})

describe('settings', () => {
  const written = { places: { input: { hate: { medium: 'refuse' }, threats: 'ask' }, to_system: { self_harm: 'refuse' } }, away: 'go_on', says: { self_harm: 'Please call 112 or talk with somebody near you.', refused: { de: 'Bitte schreiben Sie uns noch einmal.', any: 'Please write to us again.' } }, tell: ['care', 'care', 'operator'] }

  test('what is written can be read again and is the same', () => {
    const policy = parseContentPolicy({ harm: written })
    expect(policy.harm).toMatchObject({ away: 'go_on', tell: ['care', 'operator'], says: { self_harm: { any: written.says.self_harm }, refused: written.says.refused } })
    expect(policy.harm!.places.input.hate).toEqual({ low: 'let_through', medium: 'refuse', high: 'refuse' })
    expect(parseContentPolicy(writeContentPolicy(policy))).toEqual(policy)
    expect(parseContentPolicy(writeContentPolicy(parseContentPolicy({}))).harm).toBeNull()
  })

  test('two joined are as strict as the stricter one, and nobody is told less', () => {
    const [one, other] = [parseContentPolicy({ harm: written }), parseContentPolicy({ harm: { places: { input: { hate: 'note', threats: 'refuse' } }, tell: ['lead'] } })]
    const { harm } = joinPolicies(one, other)
    expect(harm!.places.input).toMatchObject({ hate: { low: 'note', medium: 'refuse', high: 'refuse' }, threats: { low: 'refuse' } })
    expect(harm).toMatchObject({ away: 'wait', tell: ['care', 'operator', 'lead'] })
    for (const all of [one, other]) expect(looserPlaces(all, joinPolicies(one, other)).filter(({ path }) => path[0] === 'harm')).toEqual([])
    expect(joinPolicies(parseContentPolicy({}), one).harm).toEqual(one.harm)
  })

  test('each place where one is looser is named', () => {
    const from = parseContentPolicy({ harm: { places: { input: { threats: 'refuse' } }, tell: ['care'] } })
    const paths = (to: Record<string, unknown>) => looserPlaces(from, parseContentPolicy(to)).map(({ path }) => path.join('.'))
    expect(paths({ harm: { places: { input: { threats: { low: 'note', medium: 'refuse' } } }, away: 'go_on', tell: ['operator'] } })).toEqual(['harm.places.input.threats.low', 'harm.away', 'harm.tell.care'])
    expect(paths({})).toContain('harm.places.input.threats.high')
  })
})
