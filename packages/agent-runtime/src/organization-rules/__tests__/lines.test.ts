/** Which lines of an area come from the rules of the organisation, for the page that shows them (SAF-1, #2033). */
import { describe, expect, test } from 'bun:test'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { parseContentPolicy } from '../../content-checks/index.ts'
import { holdRules, linesOf, withRules } from '../index.ts'

const held = (rules: OrganizationRules) =>
  holdRules({ organization: { id: 'org-acme', name: 'Acme' }, number: 8, time: '2027-01-01T00:00:00Z', reason: 'why', written_by: ['person:adam@acme.test'], approved_by: 'person:olivia@acme.test', digest: 'd', signed_by: [], rules, notKnown: [] }, [{ id: 'house', kind: 'http' }])
const lines = (rules: OrganizationRules, area: unknown = {}) => {
  const [of, own] = [held(rules), parseContentPolicy(area)]
  return linesOf(of, own, withRules(of, own))
}

describe('a line comes from the organisation', () => {
  test('when what holds is what it asks for, also when the area asks for the same', () => {
    const rules: OrganizationRules = { content: { places: { input: { birth_date: 'hide', email: 'note' }, to_model: { card: 'refuse' } }, marks: { coded_part: 'approval' } } }
    expect(lines(rules).from).toEqual(['places.input.email', 'places.input.birth_date', 'places.to_model.card', 'marks.coded_part'])
    expect(lines(rules, { places: { input: { birth_date: 'hide' } } }).from).toContain('places.input.birth_date')
  })

  test('and not when the area is stricter, or the organisation only lets it through', () => {
    const { from } = lines({ content: { places: { input: { birth_date: 'note', phone: 'let_through' } } } }, { places: { input: { birth_date: 'hide' } } })
    expect(from).toEqual([])
  })

  test('a file for somebody outside: each thing in it by itself, unless the area asks for more or the organisation only notes it', () => {
    const rules: OrganizationRules = { content: { filesToOutside: { open_changes: 'refuse', comments: 'approval', hidden: 'note' } } }
    const from = (filesToOutside: object) => lines(rules, { filesToOutside }).from
    expect(from({ open_changes: 'note', comments: 'note', hidden: 'note' })).toEqual(['filesToOutside.open_changes', 'filesToOutside.comments'])
    expect(from({ comments: 'refuse' })).toEqual(['filesToOutside.open_changes'])
  })

  test('sources of answers, unless the area asks for more', () => {
    const rules: OrganizationRules = { content: { sources: { least: '0.9', below: 'try_again' } } }
    const from = (sources?: unknown) => lines(rules, { sources }).from
    expect([undefined, { least: '0.5', below: 'say_so' }, { least: '0.90', below: 'try_again' }].map(from)).toEqual([['sources'], ['sources'], ['sources']])
    expect([{ least: '0.95' }, { below: 'person' }].map(from)).toEqual([[], []])
    expect(lines({ content: { marks: { coded_part: 'approval' } } }, { sources: {} }).from).not.toContain('sources')
  })

  test('what an answer says was done, unless the area asks for more', () => {
    const from = (whatWasDone?: unknown) => lines({ content: { whatWasDone: { below: 'try_again' } } }, { whatWasDone }).from
    expect([undefined, { below: 'say_so' }, { below: 'try_again' }, {}].map(from)).toEqual([['whatWasDone'], ['whatWasDone'], ['whatWasDone'], []])
    expect(lines({ content: { sources: {} } }, { whatWasDone: {} }).from).toEqual(['sources'])
    // the words of the organisation below an email, unless the area has words of its own
    const below = (belowEmails?: unknown) => lines({ content: { belowEmails: { text: 'Example GmbH, Musterstadt' } } }, { belowEmails }).from
    expect([undefined, { text: 'Example GmbH, Musterstadt', except: ['acme.com'] }, { text: 'Example Services Ltd, London' }].map(below)).toEqual([['belowEmails'], ['belowEmails'], []])
    // as many messages to one person as the organisation says, unless the area is stricter in something
    const messages = (messagesToOne?: unknown) => lines({ content: { messagesToOne: { most: 3, except: ['acme.com'] } } }, { messagesToOne }).from
    expect([undefined, { most: 9, except: ['acme.com', 'x.example'] }, { most: 2, except: ['acme.com'] }, { over: 'refuse', except: ['acme.com'] }, {}].map(messages)).toEqual([['messagesToOne'], ['messagesToOne'], [], [], []])
  })

  test('what was asked and is not in an answer, unless the area asks for more', () => {
    const from = (everyQuestion?: unknown) => lines({ content: { everyQuestion: { below: 'try_again' } } }, { everyQuestion }).from
    expect([undefined, { below: 'say_so' }, { below: 'try_again' }, {}].map(from)).toEqual([['everyQuestion'], ['everyQuestion'], ['everyQuestion'], []])
    expect(lines({ content: { whatWasDone: {} } }, { everyQuestion: {} }).from).toEqual(['whatWasDone'])
  })

  test('what is left to read of a hidden date or link, unless the area leaves less of it, or hides none (GRD-7)', () => {
    const rules = (more: object = {}): OrganizationRules => ({ content: { places: { to_model: { date: 'hide', ...more } }, hiddenAs: { date: 'moved', link: 'person' } } })
    expect(lines(rules()).from).toEqual(['places.to_model.date', 'hiddenAs.date'])
    expect(lines(rules({ link: 'hide' })).from).toEqual(['places.to_model.link', 'places.to_model.date', 'hiddenAs.date', 'hiddenAs.link'])
    const area = (date: string) => lines(rules(), { places: { to_model: { date: 'hide' } }, hiddenAs: { date } }).from
    expect([area('moved'), area('year'), area('whole')]).toEqual([['places.to_model.date', 'hiddenAs.date'], ['places.to_model.date'], ['places.to_model.date']])
    // an area that lets dates through has nothing to say about how they look
    expect(lines(rules(), { hiddenAs: { date: 'whole' } }).from).toContain('hiddenAs.date')
  })

  test('texts without sense, unless the area asks for more, and each list of topics that the organisation has written', () => {
    const [computers, rooms] = [{ name: 'Computers', about: 'Laptops and screens' }, { name: 'Rooms', about: 'Meeting rooms' }]
    const rules: OrganizationRules = { content: { sense: { least: '0.8', then: 'say' }, onlyTopics: { topics: [computers, rooms] } } }
    expect(lines(rules).from).toEqual(['onlyTopics.0', 'sense'])
    expect(lines(rules, { sense: { least: '0.95', then: 'note' } }).from).toContain('sense')
    expect(lines(rules, { sense: { least: '0.7' } }).from).not.toContain('sense')
    // the area has fewer topics, so its list is the one that counts. With another topic, both do
    expect(lines(rules, { onlyTopics: { topics: [rooms] } }).from).toEqual(['sense'])
    const other = { onlyTopics: { topics: [rooms, { name: 'Shops', about: 'Shops near the office' }] } }
    const [of, area] = [held(rules), parseContentPolicy(other)]
    expect(withRules(of, area).onlyTopics.map(({ topics }) => topics.length)).toEqual([2, 2])
    expect(lines(rules, other).from.filter((path) => path.startsWith('onlyTopics'))).toHaveLength(1)
  })

  test('words and topics by their place in the list that holds, because both sides can use one name', () => {
    const own = (then: 'note' | 'refuse') => ({ name: 'Projects', words: ['Bluebird'], then })
    const rules: OrganizationRules = { content: { own: [own('refuse')], topics: [{ name: 'Law', about: 'Advice on the law', then: 'refuse' }] } }
    const [of, area] = [held(rules), parseContentPolicy({ own: [{ name: 'Projects', words: ['Kingfisher'] }], topics: [{ name: 'Taxes', about: 'Advice on taxes' }] })]
    const holds = withRules(of, area)
    const { from } = linesOf(of, area, holds)
    const named = from.map((path) => path.split('.')).map(([list, at]) => holds[list as 'own' | 'topics'][Number(at)]!)
    expect(named).toEqual([expect.objectContaining({ words: ['Bluebird'] }), expect.objectContaining({ about: 'Advice on the law' })] as never)
  })

  test('servers, and harmful content as the organisation says it', () => {
    const { from, harm } = lines({ content: { harm: { places: { input: { threats: { medium: 'refuse' } } } } }, checks: { house: { away: 'ask' } } }, { harm: { places: { input: { threats: 'refuse' } } } })
    expect(from).toEqual(['checks.house'])
    expect(harm?.places.input.threats).toEqual({ low: 'let_through', medium: 'refuse', high: 'refuse' })
    expect(lines({ checks: { house: {} } })).toEqual({ from: ['checks.house'], harm: null, leftOut: { readable: [], shownToPeople: [] } })
  })
})

test('what the area says in vain is named', () => {
  const area = { readable: ['Rose & Partner', 'Ada Lovelace'], shownToPeople: ['birth_date', 'email'] }
  const rules: OrganizationRules = { content: { places: { input: { name: 'hide', birth_date: 'hide' } }, readable: ['Rose & Partner'], shownToPeople: [] } }
  expect(lines(rules, area).leftOut).toEqual({ readable: ['Ada Lovelace'], shownToPeople: ['birth_date'] })
  // where the organisation hides nothing of the kind, only the area says it
  expect(lines({ content: { places: { input: { iban: 'hide' } } } }, area).leftOut).toEqual({ readable: [], shownToPeople: [] })
})
