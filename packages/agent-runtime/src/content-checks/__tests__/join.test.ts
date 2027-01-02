/** The rules of the settings file and those that were written on top of them (BAS-2, #1981): whatever is added, nothing gets through that did not before. */
import { describe, expect, test } from 'bun:test'
import * as inStudio from '@nexgile/agent-spec/content'
import { FILE_EXTRA_RULES, FILE_EXTRAS, FIT_AWAY, FIT_RULES, SEVERAL_TOPICS, SURENESS } from '@nexgile/agent-spec/content-rules'
import { CONTENT_PLACES, CONTENT_RULES, CONTENT_SHAPES, ORDER_MARKS } from '../../contracts/index.ts'
import { chosenLines, type ContentPolicy, DEFAULT_CONTENT_POLICY, joinPolicies, looserPlaces, NOTHING_ASKED, parseContentPolicy, KINDS_FOR_PEOPLE, withAtLeast, withoutChosen, writeContentPolicy } from '../index.ts'
import { movesDays } from '../policy.ts'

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
    // what nobody has said is the usual, and that is a person: with something looser from one of them it stays so
    expect(joinPolicies(policy({ filesToOutside: { comments: 'refuse', hidden: 'note' } }), policy({ filesToOutside: { comments: 'note', hidden: 'note' } })).filesToOutside).toEqual({ open_changes: 'approval', comments: 'refuse', hidden: 'note', speaker_notes: 'approval' })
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

  const [LAW, HEALTH] = [{ name: 'Law', about: 'A question about the law' }, { name: 'Health', about: 'A question about health' }]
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
        filesToOutside: { [pick(FILE_EXTRAS)]: pick(FILE_EXTRA_RULES) },
        notKept: Array.from({ length: next(3) }, () => pick(CONTENT_SHAPES)),
        onlyTopics: pick([undefined, [LAW, HEALTH], [LAW], [HEALTH]].map((topics) => topics && { topics, sure: pick(SURENESS), several: pick(SEVERAL_TOPICS), then: pick(FIT_RULES), away: pick(FIT_AWAY) })),
        sense: pick([undefined, {}, { least: '0.95' }, { least: '0.5', then: 'note' }, { then: 'refuse' }] as const),
        sources: pick([undefined, {}, { least: '0.95' }, { least: '0.5', below: 'say_so' }, { below: 'try_again' }] as const),
      })
    for (let round = 0; round < 1_000; round++) {
      const [one, other] = [some(), some()]
      const both = joinPolicies(one, other)
      expect([wordsOf(one, both), wordsOf(other, both)]).toEqual([[], []])
      expect(wordsOf(both, joinPolicies(other, one))).toEqual([])
      const lists = () => ({ readable: ['Acme', 'Rose', 'Mill'].slice(next(4)), shownToPeople: KINDS_FOR_PEOPLE.filter(() => next(2) === 0) })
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

test('what was asked and is not in an answer: what lets more go on is named, and it is asked apart from the others', () => {
  const [none, usual, loose, strict] = [undefined, {}, { below: 'say_so' }, { below: 'try_again' }].map((everyQuestion) => policy({ everyQuestion }))
  expect([none, usual, loose, strict].map((one) => one!.everyQuestion)).toEqual([null, { below: 'person' }, { below: 'say_so' }, { below: 'try_again' }])
  expect([DEFAULT_CONTENT_POLICY.everyQuestion, NOTHING_ASKED.everyQuestion, usual!.sources, usual!.whatWasDone, policy({ sources: {}, whatWasDone: {} }).everyQuestion]).toEqual([null, null, null, null, null])
  expect(wordsOf(usual!, none!)).toEqual(['everyQuestion is missing, so nobody would look whether an answer leaves out something that was asked'])
  expect(wordsOf(usual!, loose!)).toEqual(['everyQuestion.below is "say_so", and "person" asks for more'])
  expect([wordsOf(none!, loose!), wordsOf(loose!, strict!)]).toEqual([[], []])
  expect(joinPolicies(loose!, strict!).everyQuestion).toEqual({ below: 'try_again' })
  expect(joinPolicies(policy({ whatWasDone: {} }), loose!)).toMatchObject({ sources: null, whatWasDone: { below: 'person' }, everyQuestion: { below: 'say_so' } })
  // a row that an older or a newer program has written
  expect([policy({ everyQuestion: { below: 'ask_twice' } }).everyQuestion, policy({ everyQuestion: null }).everyQuestion]).toEqual([{ below: 'person' }, null])
})

test('what an answer says was done: what lets more go on is named, and it is asked apart from the sources', () => {
  const [none, usual, loose, strict] = [undefined, {}, { below: 'say_so' }, { below: 'try_again' }].map((whatWasDone) => policy({ whatWasDone }))
  expect([none, usual, loose, strict].map((one) => one!.whatWasDone)).toEqual([null, { below: 'person' }, { below: 'say_so' }, { below: 'try_again' }])
  expect([DEFAULT_CONTENT_POLICY.whatWasDone, NOTHING_ASKED.whatWasDone, usual!.sources, policy({ sources: {} }).whatWasDone]).toEqual([null, null, null, null])
  expect(wordsOf(usual!, none!)).toEqual(['whatWasDone is missing, so nobody would look whether it is true what an answer says was done'])
  expect(wordsOf(usual!, loose!)).toEqual(['whatWasDone.below is "say_so", and "person" asks for more'])
  expect([wordsOf(none!, loose!), wordsOf(loose!, strict!)]).toEqual([[], []])
  expect(joinPolicies(loose!, strict!).whatWasDone).toEqual({ below: 'try_again' })
  expect(joinPolicies(none!, loose!)).toMatchObject({ sources: null, whatWasDone: { below: 'say_so' } })
  // a row that an older or a newer program has written
  expect([policy({ whatWasDone: { below: 'ask_twice' } }).whatWasDone, policy({ whatWasDone: null }).whatWasDone]).toEqual([{ below: 'person' }, null])
})

test('what stands below each email: the words of an area take the place of the others, and only no words and more people without them are looser', () => {
  const [house, ours] = [{ text: { de: 'Example GmbH, Musterstadt', any: 'Example GmbH, Musterstadt, Germany' }, except: ['acme.com'] }, { text: 'Example Services Ltd, London', except: ['acme.com', 'else.example'] }]
  const [none, all, own] = [undefined, house, ours].map((belowEmails) => policy({ belowEmails }))
  expect([none, all, own].map((one) => one!.belowEmails)).toEqual([null, house, { text: { any: ours.text }, except: ours.except }])
  expect([DEFAULT_CONTENT_POLICY.belowEmails, NOTHING_ASKED.belowEmails]).toEqual([null, null])
  expect(wordsOf(all!, none!)).toEqual(['belowEmails is missing, so no email would say any more which company writes'])
  expect(wordsOf(all!, own!)).toEqual(['belowEmails.except names somebody whose emails had it before'])
  expect([wordsOf(own!, all!), wordsOf(none!, all!)]).toEqual([[], []])
  expect([joinPolicies(all!, own!), joinPolicies(all!, none!), joinPolicies(none!, own!)].map((one) => one.belowEmails)).toEqual([{ text: { any: ours.text }, except: ['acme.com'] }, house, { text: { any: ours.text }, except: ours.except }])
  // what this version cannot read is left out, and a text that is there stands below all of them
  expect([{ text: { de: house.text.de, german: 'x', fr: 7 }, except: ['acme', 7, 'acme.com'] }, { text: 'short' }, {}, 'Example GmbH, Musterstadt'].map((belowEmails) => policy({ belowEmails }).belowEmails)).toEqual([{ text: { any: house.text.de, de: house.text.de }, except: ['acme.com'] }, null, null, null])
})

test('how many messages one person gets: fewer count, a looser word is told, and what cannot be read is the usual', () => {
  const [none, usual, more, strict] = [undefined, {}, { most: 5, over: 'ask', except: ['acme.com'] }, { most: 2, over: 'refuse' }].map((messagesToOne) => policy({ messagesToOne }))
  expect([none, usual, more, strict].map((one) => one!.messagesToOne)).toEqual([null, { most: 3, over: 'ask', except: [] }, { most: 5, over: 'ask', except: ['acme.com'] }, { most: 2, over: 'refuse', except: [] }])
  expect([DEFAULT_CONTENT_POLICY.messagesToOne, NOTHING_ASKED.messagesToOne]).toEqual([null, null])
  expect(wordsOf(usual!, none!)).toEqual(['messagesToOne is missing, so nobody would count any more what one person gets from agents'])
  expect(wordsOf(strict!, more!)).toEqual(['messagesToOne.most is 5, and 2 lets less through', 'messagesToOne.over is "ask", and "refuse" lets less through', 'messagesToOne.except names somebody whose messages were counted before'])
  expect([wordsOf(more!, strict!), wordsOf(none!, usual!)]).toEqual([[], []])
  expect([joinPolicies(more!, strict!), joinPolicies(none!, more!)].map((one) => one.messagesToOne)).toEqual([{ most: 2, over: 'refuse', except: [] }, { most: 5, over: 'ask', except: ['acme.com'] }])
  expect(policy({ messagesToOne: { most: 0, over: 'wait_a_day', except: ['acme', 7, 'acme.com'] } }).messagesToOne).toEqual({ most: 3, over: 'ask', except: ['acme.com'] })
})

test('the topics that agents speak about and texts without sense: what lets more through is named, and what cannot be read keeps the careful word', () => {
  const [computers, rooms] = [{ name: 'Computers', about: 'Laptops, screens and printers' }, { name: 'Rooms', about: 'Meeting rooms and keys', examples: ['Where is room 4?'] }]
  const [none, one, two, strict] = [undefined, { topics: [computers] }, { topics: [computers, rooms], says: 'I can help with computers and rooms.' }, { topics: [computers], sure: 'strict', several: 'refuse', then: 'refuse', away: 'wait' }].map((onlyTopics) => policy({ onlyTopics }))
  expect([DEFAULT_CONTENT_POLICY.onlyTopics, DEFAULT_CONTENT_POLICY.sense, none!.onlyTopics, none!.sense]).toEqual([[], null, [], null])
  expect(wordsOf(one!, none!)).toEqual(['onlyTopics.0 is missing, or lets the agents speak about more than before'])
  expect([wordsOf(one!, two!), wordsOf(two!, one!), wordsOf(one!, strict!), wordsOf(strict!, one!)].map((words) => words.length)).toEqual([1, 0, 0, 1])
  // the organisation says computers and rooms, the area says rooms and shops: a text has to fit both lists
  const area = policy({ onlyTopics: { topics: [rooms, { name: 'Shops', about: 'Shops near the office' }] } })
  expect(joinPolicies(two!, area).onlyTopics).toEqual([...two!.onlyTopics, ...area.onlyTopics])
  expect(wordsOf(policy({ sense: {} }), none!)).toEqual(['sense is missing, so nobody would look for texts without sense'])
  expect(wordsOf(policy({ sense: {} }), policy({ sense: { least: '0.95', then: 'note' } }))).toEqual(['sense.least is "0.95", and "0.8" asks for more', 'sense.then is "note", and "ask_again" asks for more'])
  // a row that another program has written
  expect(policy({ sense: { least: 'much', then: 'laugh', says: { de: '', '!': 'x', en: 'Pardon?' } } }).sense).toEqual({ least: '0.8', then: 'ask_again', says: { en: 'Pardon?' } })
  expect(policy({ onlyTopics: [{ topics: [computers, { name: 'x' }, null], sure: 'very', then: 'refuse', says: 7 }, null] }).onlyTopics).toEqual([{ topics: [{ ...computers, examples: [] }], sure: 'usual', several: 'allowed_part', then: 'refuse', says: null, away: 'go_on' }])
  // a list of which nothing can be read lets nothing through, and it does not let everything through
  expect(policy({ onlyTopics: {} }).onlyTopics).toMatchObject([{ topics: [] }])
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
    { places: { to_model: { email: 'ask', iban: 'refuse' }, to_system: { phone: 'note' } }, marks: { [ORDER_MARKS[0]!]: 'note' }, outsideCheckFails: 'refuse' }, { filesToOutside: { open_changes: 'note', hidden: 'refuse' } },
    { own: [{ name: 'One alone', words: ['Bluebird'] }] }, { topics: [{ name: 'Law', about: 'A question about the law' }] }, { readable: ['Acme'] },
    { places: { to_model: { date: 'hide', link: 'hide' } }, hiddenAs: { date: 'moved', link: 'person' } }, { places: { input: { date: 'hide' } }, hiddenAs: { date: 'year' } },
    { sources: {} }, { sources: { least: '0.95', below: 'try_again' } }, { whatWasDone: {} }, { sources: {}, whatWasDone: { below: 'say_so' } }, { everyQuestion: {} }, { whatWasDone: {}, everyQuestion: { below: 'try_again' } }, { messagesToOne: {} }, { messagesToOne: { most: 7, over: 'refuse', except: ['acme.com', '+49 30 1234567'] } }, { belowEmails: { text: 'Example GmbH, Musterstadt' } }, { belowEmails: { text: { de: 'Example GmbH, Musterstadt', any: 'Example GmbH, Germany' }, except: ['acme.com'] } }, { sense: {} }, { sense: { least: '0.95', then: 'note', says: { de: 'Wie bitte?', any: 'Pardon?' } } },
    { onlyTopics: { topics: [{ name: 'Law', about: 'A question about the law', examples: ['May I …?'] }] } }, { onlyTopics: [{ topics: [{ name: 'Law', about: 'The law' }], says: 'Only the law.', then: 'ask_again' }, { topics: [{ name: 'Health', about: 'Health' }], sure: 'loose', several: 'refuse', away: 'wait' }] }, { readable: ['Acme', '@acme.test'], shownToPeople: [] }, { shownToPeople: ['iban', 'name'] },
    { own: [{ name: 'Project "x"', words: ['Bluebird'], pattern: 'P-[0-9]{4}', places: { to_person: 'note' } }, { name: 'Only words', words: ['ab'], then: 'ask' }], topics: [{ name: 'Law', about: 'A question about the law', places: ['to_person'], then: 'approval' }] },
  ] as Array<Parameters<typeof parseContentPolicy>[0]>) {
    const read = policy(input)
    expect(policy(JSON.parse(JSON.stringify(writeContentPolicy(read))) as typeof input)).toEqual(read)
  }
})

describe('kinds that an area asks for by name (GRD-7)', () => {
  const dates = (then: string, more: object = {}) => policy({ places: { to_model: { date: then, link: then } }, ...more } as never)

  test('how a value is hidden: the stricter one of those that hide it, whoever joins whom', () => {
    const moved = { hiddenAs: { date: 'moved', link: 'person' } }
    for (const [one, other, as] of [
      [dates('hide', moved), dates('hide', moved), { date: 'moved', link: 'person' }],
      [dates('hide', moved), dates('hide'), { date: 'whole', link: 'whole' }],
      [dates('hide', moved), dates('hide', { hiddenAs: { date: 'year' } }), { date: 'year', link: 'whole' }],
      // who lets it through has no say in how it is hidden
      [dates('hide', moved), dates('let_through'), { date: 'moved', link: 'person' }],
      [dates('note'), dates('hide', moved), { date: 'moved', link: 'person' }],
      [dates('hide', moved), dates('ask'), { date: 'whole', link: 'whole' }],
    ] as const) {
      expect(joinPolicies(one, other).hiddenAs).toEqual(as)
      expect(joinPolicies(other, one).hiddenAs).toEqual(as)
    }
  })

  test('a rule that says more of a value than before is named, and one that says less is not', () => {
    const as = (date: string, link = 'whole') => dates('hide', { hiddenAs: { date, link } })
    expect(wordsOf(as('whole'), as('moved')).map((line) => line.split(' ')[0])).toEqual(['hiddenAs.date'])
    expect(wordsOf(as('whole'), as('year')).map((line) => line.split(' ')[0])).toEqual(['hiddenAs.date'])
    expect(wordsOf(as('year'), as('moved', 'person')).map((line) => line.split(' ')[0])).toEqual(['hiddenAs.date', 'hiddenAs.link'])
    expect([wordsOf(as('moved', 'person'), as('year')), wordsOf(as('moved'), as('moved')), wordsOf(dates('let_through'), as('moved'))]).toEqual([[], [], []])
  })

  test('without the part nobody looks for them, and everything else holds as before', () => {
    const all = dates('hide', { hiddenAs: { date: 'moved' }, notKept: ['date', 'card'], places: { to_model: { date: 'hide', email: 'hide' }, input: { age: 'refuse' } } })
    expect(chosenLines(all)).toEqual(['content.places.input.age', 'content.places.to_model.date', 'content.hiddenAs', 'content.notKept'])
    const without = withoutChosen(all)
    expect([without.places.to_model.date, without.places.input.age, without.places.to_model.email, without.hiddenAs, without.notKept]).toEqual(['let_through', 'let_through', 'hide', { date: 'whole', link: 'whole' }, ['card']])
    expect(chosenLines(without)).toEqual([])
    const plain = policy({ places: { to_model: { email: 'hide' } } })
    expect(withoutChosen(plain)).toBe(plain)
  })

  test('a day that nobody keeps moves for nobody', () => {
    const all = { hiddenAs: { date: 'moved' } }
    expect([movesDays(dates('hide', all)), movesDays(dates('hide', { ...all, notKept: ['date'] })), movesDays(dates('note', all)), movesDays(dates('hide'))]).toEqual([true, false, false, false])
  })
})
