/** The rules of the settings file and those that were written on top of them (BAS-2, #1981): whatever is added, nothing gets through that did not before. */
import { describe, expect, test } from 'bun:test'
import * as inStudio from '@nexgile/agent-spec/content'
import { CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, ORDER_MARKS } from '../../contracts/index.ts'
import { type ContentPolicy, DEFAULT_CONTENT_POLICY, joinPolicies, looserPlaces, parseContentPolicy, SHAPES_FOR_PEOPLE, withAtLeast, writeContentPolicy } from '../index.ts'

const policy = (input: Parameters<typeof parseContentPolicy>[0]): ContentPolicy => parseContentPolicy(input)
const wordsOf = (from: ContentPolicy, to: ContentPolicy) => looserPlaces(from, to).map(({ path, message }) => `${path.join('.')} ${message}`)

describe('joined', () => {
  test('the stricter of two rules, for each kind in each place, in both directions', () => {
    for (const place of CONTENT_PLACES) {
      for (const kind of CONTENT_SHAPES) {
        for (const [a, first] of CONTENT_RULES.entries()) {
          for (const [b, second] of CONTENT_RULES.entries()) {
            const [one, other] = [policy({ places: { [place]: { [kind]: first } } }), policy({ places: { [place]: { [kind]: second } } })]
            expect(joinPolicies(one, other).places[place][kind]).toBe(CONTENT_RULES[Math.max(a, b)]!)
            expect(looserPlaces(one, other).some(({ path }) => path.join('.') === `places.${place}.${kind}`)).toBe(b < a)
          }
        }
      }
    }
  })

  test('marks, a check that fails, own words and subjects', () => {
    const file = policy({ marks: { [ORDER_MARKS[0]!]: 'approval' }, outsideCheckFails: 'refuse', own: [{ name: 'Project', words: ['Bluebird'], then: 'refuse' }], topics: [{ name: 'Law', about: 'A question about the law', then: 'refuse' }] })
    const own = policy({ marks: Object.fromEntries(ORDER_MARKS.map((mark) => [mark, 'note'])), outsideCheckFails: 'note', own: [{ name: 'Project', words: ['Redwood'] }], topics: [{ name: 'Health', about: 'A question about an illness' }] })
    const both = joinPolicies(file, own)
    expect(both.marks[ORDER_MARKS[0]!]).toBe('approval')
    expect(both.outsideCheckFails).toBe('refuse')
    // two with one name: each finds what it finds
    expect(both.own.map(({ name, words }) => [name, words])).toEqual([['Project', ['Bluebird']], ['Project (2)', ['Redwood']]])
    expect(both.topics.map(({ name }) => name)).toEqual(['Law', 'Health'])
    expect(looserPlaces(file, both)).toEqual([])
    expect(looserPlaces(own, both)).toEqual([])
  })

  test('a name stays readable, and people see a value, only where the file has nothing against it', () => {
    const open = policy(undefined)
    const hides = policy({ places: { to_model: { name: 'hide', email: 'hide' } }, readable: ['Acme'], shownToPeople: ['name'] })
    const own = policy({ places: { to_model: { name: 'hide', email: 'hide' } }, readable: ['Acme', 'Rose & Partner'], shownToPeople: ['name', 'email'] })
    // the file lets every name and mailbox through: what is hidden on top of it can leave out some
    expect(joinPolicies(open, own)).toEqual(own)
    expect(looserPlaces(open, own)).toEqual([])
    // the file hides them itself
    const both = joinPolicies(hides, own)
    expect([both.readable, both.shownToPeople]).toEqual([['Acme'], ['name']])
    expect(wordsOf(hides, own)).toEqual(['readable.1 would stay readable, and before it did not', 'shownToPeople.email would be shown to people, and before it was not'])
    // and the list on top of it can be shorter than its own
    expect(joinPolicies(hides, policy({ readable: [], shownToPeople: [] }))).toMatchObject({ readable: [], shownToPeople: [] })
    // a kind that is only noted is read by everybody anyway; one that opens an account is hidden from the beginning
    expect(looserPlaces(policy({ places: { to_model: { phone: 'note' } } }), policy({ places: { to_model: { phone: 'hide' } }, shownToPeople: ['phone'] }))).toEqual([])
    expect(looserPlaces(open, policy({ shownToPeople: ['iban'] })).map(({ path }) => path)).toEqual([['shownToPeople', 'iban']])
  })

  test('what one of the two keeps nowhere is kept nowhere, and to keep it again is looser', () => {
    const [cards, ibans] = [policy({ notKept: ['card', 'nothing'] }), policy({ notKept: ['iban', 'card'] })]
    expect(cards.notKept).toEqual(['card'])
    expect(joinPolicies(cards, ibans).notKept).toEqual(['card', 'iban'])
    expect(joinPolicies(ibans, policy(undefined)).notKept).toEqual(['card', 'iban'])
    expect(looserPlaces(ibans, cards)).toEqual([{ path: ['notKept', 'iban'], message: 'is missing, so what is hidden of this kind would be kept, encrypted' }])
    expect(looserPlaces(cards, ibans)).toEqual([])
    // it is written only where somebody asked for it: every file and every digest of before stays the same
    expect(writeContentPolicy(cards).notKept).toEqual(['card'])
    expect(Object.keys(writeContentPolicy(DEFAULT_CONTENT_POLICY))).not.toContain('notKept')
  })

  test('with itself, and with the rules of nothing, it is the same', () => {
    const file = policy({ places: { to_model: { email: 'hide' } }, own: [{ name: 'A', pattern: 'a+b' }], topics: [{ name: 'Law', about: 'A question about the law' }] })
    expect(joinPolicies(file, file)).toEqual(file)
    expect(joinPolicies(DEFAULT_CONTENT_POLICY, file)).toEqual(file)
    expect(joinPolicies(file, DEFAULT_CONTENT_POLICY)).toEqual(file)
  })

  test('1,000 pairs at random: never looser than one of the two, and the order matters only for the two lists of a page', () => {
    let seed = 7
    const next = (most: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % most
    const pick = <T>(list: readonly T[]): T => list[next(list.length)]!
    const some = (lists: object = {}) =>
      policy({
        ...lists,
        places: { [pick(CONTENT_PLACES)]: { [pick(CONTENT_SHAPES)]: pick(CONTENT_RULES), [pick(CONTENT_SHAPES)]: pick(CONTENT_RULES) } },
        marks: { [pick(ORDER_MARKS)]: pick(['note', 'approval'] as const) },
        own: Array.from({ length: next(3) }, (_, at) => ({ name: `rule ${at}`, words: [pick(['alpha', 'beta', 'gamma']), 'delta'], then: pick(CONTENT_RULES) })),
        topics: Array.from({ length: next(3) }, (_, at) => ({ name: `topic ${at}`, about: pick(['A question about the law', 'A question about health']), then: pick(['note', 'approval', 'refuse'] as const) })),
        outsideCheckFails: pick(['note', 'approval', 'refuse'] as const),
        notKept: Array.from({ length: next(3) }, () => pick(CONTENT_SHAPES)),
        sources: pick([undefined, {}, { least: '0.95' }, { least: '0.5', below: 'say_so' }, { below: 'try_again' }] as const),
      })
    for (let round = 0; round < 1_000; round++) {
      const [one, other] = [some(), some()]
      const both = joinPolicies(one, other)
      expect([wordsOf(one, both), wordsOf(other, both)]).toEqual([[], []])
      expect(wordsOf(both, joinPolicies(other, one))).toEqual([])
      const lists = () => ({ readable: ['Acme', 'Rose', 'Mill'].slice(next(4)), shownToPeople: SHAPES_FOR_PEOPLE.filter(() => next(2) === 0) })
      const [file, own] = [some(lists()), some(lists())]
      const joined = joinPolicies(file, own)
      expect([wordsOf(file, joined), wordsOf(own, joined)]).toEqual([[], []])
      // what a page may set is what it gets
      if (wordsOf(file, own).length === 0) expect([joined.readable, joined.shownToPeople]).toEqual([own.readable, own.shownToPeople])
      expect(new Set(both.own.map(({ name }) => name)).size).toBe(both.own.length)
    }
  })
})

test('sources of answers: what lets more go on is named, and what cannot be read counts with the careful word', () => {
  const [none, usual, loose, strict] = [undefined, {}, { least: '0.5', below: 'say_so' }, { least: '1', below: 'try_again' }].map((sources) => policy({ sources }))
  expect([none, usual, loose, strict].map((one) => one!.sources)).toEqual([null, { least: '0.8', below: 'person' }, { least: '0.5', below: 'say_so' }, { least: '1', below: 'try_again' }])
  expect(DEFAULT_CONTENT_POLICY.sources).toBeNull()
  expect(wordsOf(usual!, none!)).toEqual(['sources is missing, so an answer would no longer need a source for each sentence'])
  expect(wordsOf(usual!, loose!)).toEqual(['sources.least is "0.5", and "0.8" asks for more', 'sources.below is "say_so", and "person" asks for more'])
  expect(wordsOf(none!, loose!)).toEqual([])
  expect(joinPolicies(loose!, strict!).sources).toEqual({ least: '1', below: 'try_again' })
  // a row that an older or a newer program has written
  expect(policy({ sources: { least: 'most', below: 'ask_twice' } }).sources).toEqual({ least: '0.8', below: 'person' })
  expect(policy({ sources: null }).sources).toBeNull()
})

test('at least this: a rule of a unit makes one kind in one place stricter, and changes nothing else', () => {
  const file = policy({ places: { to_model: { email: 'ask', iban: 'refuse' } }, readable: ['Acme'] })
  const joined = withAtLeast(file, [{ kind: 'email', place: 'to_model', rule: 'refuse' }, { kind: 'iban', place: 'to_model', rule: 'note' }, { kind: 'phone', place: 'to_system', rule: 'ask' }, { kind: 'phone', place: 'to_system', rule: 'hide' }])
  expect([joined.places.to_model.email, joined.places.to_model.iban]).toEqual(['refuse', 'refuse'])
  expect(joined.places.to_system.phone).toBe(CONTENT_RULES[Math.max(CONTENT_RULES.indexOf('ask'), CONTENT_RULES.indexOf('hide'), CONTENT_RULES.indexOf(file.places.to_system.phone))]!)
  expect(looserPlaces(file, joined)).toEqual([])
  expect({ ...joined, places: null }).toEqual({ ...file, places: null })
  for (const place of CONTENT_PLACES) for (const kind of CONTENT_SHAPES) if (!(place === 'to_model' && kind === 'email') && !(place === 'to_system' && kind === 'phone')) expect(joined.places[place][kind]).toBe(file.places[place][kind])
  // the policy of the file is another area's too
  expect(file.places.to_model.email).toBe('ask')
  expect(withAtLeast(file, [])).toBe(file)
})

test('Studio writes its rules in the words that the checks here have, in the same order', () => {
  expect([inStudio.CONTENT_PLACES, inStudio.CONTENT_SHAPES, inStudio.CONTENT_RULES]).toEqual([CONTENT_PLACES, CONTENT_SHAPES, CONTENT_RULES] as never)
})

test('what lets more through is named with its place, and never with the words of a rule', () => {
  const from = policy({ places: { to_model: { iban: 'refuse' } }, own: [{ name: 'Project', words: ['Bluebird', 'Redwood'], then: 'refuse' }], topics: [{ name: 'Law', about: 'A question about the law', then: 'refuse' }] })
  expect(wordsOf(from, policy({ places: { to_model: { iban: 'note' } }, own: [{ name: 'Project', words: ['Bluebird'], then: 'refuse' }], topics: [{ name: 'Law', about: 'A question about the law', then: 'note' }] }))).toEqual([
    'places.to_model.iban is "note", which lets more through than "refuse"', 'own.Project is missing, or finds less than before', 'topics.Law is missing, or keeps out less than before',
  ])
  expect(wordsOf(from, from)).toEqual([])
})

test('own words that let more through in one place alone are named, and so is another pattern', () => {
  const words = (more = {}) => policy({ own: [{ name: 'Project', words: ['Bluebird'], pattern: 'P-[0-9]{4}', then: 'refuse', ...more }] })
  for (const place of CONTENT_PLACES) {
    expect(wordsOf(words(), words({ places: { [place]: 'note' } }))).toEqual(['own.Project is missing, or finds less than before'])
    expect(wordsOf(words({ places: { [place]: 'note' } }), words())).toEqual([])
  }
  expect(wordsOf(words(), words({ pattern: 'P-[0-9]{5}' }))).toEqual(['own.Project is missing, or finds less than before'])
  expect(wordsOf(words({ pattern: undefined }), words())).toEqual([])
})

test('written as the settings file has it, and read again: the same', () => {
  for (const input of [
    undefined,
    { places: { to_model: { email: 'ask', iban: 'refuse' }, to_system: { phone: 'note' } }, marks: { [ORDER_MARKS[0]!]: 'note' }, outsideCheckFails: 'refuse' },
    { own: [{ name: 'One alone', words: ['Bluebird'] }] }, { topics: [{ name: 'Law', about: 'A question about the law' }] }, { readable: ['Acme'] },
    { sources: {} }, { sources: { least: '0.95', below: 'try_again' } }, { readable: ['Acme', '@acme.test'], shownToPeople: [] }, { shownToPeople: ['iban', 'name'] },
    { own: [{ name: 'Project "x"', words: ['Bluebird'], pattern: 'P-[0-9]{4}', places: { to_person: 'note' } }, { name: 'Only words', words: ['ab'], then: 'ask' }], topics: [{ name: 'Law', about: 'A question about the law', places: ['to_person'], then: 'approval' }] },
  ] as Array<Parameters<typeof parseContentPolicy>[0]>) {
    const read = policy(input)
    expect(policy(JSON.parse(JSON.stringify(writeContentPolicy(read))) as typeof input)).toEqual(read)
  }
})
