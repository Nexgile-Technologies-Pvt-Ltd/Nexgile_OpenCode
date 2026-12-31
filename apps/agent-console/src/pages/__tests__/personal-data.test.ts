import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { BY_CHOICE, type Content, hideable, type Kind, kindsInWords, PERSONAL, type Rule } from '../kinds.ts'
import { hiddenHow, kindsShown, linesOf } from '../PersonalData.tsx'

const places = (rules: Partial<Record<Kind, Partial<Record<keyof Content['places'], Rule>>>>): Content['places'] => {
  const at = (place: keyof Content['places']) => Object.fromEntries([...PERSONAL, ...BY_CHOICE, 'secret' as const].map((kind) => [kind, rules[kind]?.[place] ?? 'let_through'])) as Content['places'][typeof place]
  return { input: at('input'), from_outside: at('from_outside'), to_model: at('to_model'), to_system: at('to_system') }
}
const everywhere = (rule: Rule) => ({ input: rule, from_outside: rule, to_model: rule, to_system: rule })

test('kinds with the same rules are one line, and those that only go through are the last one', () => {
  expect(linesOf(places({ email: everywhere('let_through'), name: { to_model: 'hide' }, card: everywhere('hide'), address: { to_model: 'hide' }, iban: everywhere('hide') }), new Set())).toEqual([
    { kinds: ['name', 'address'], rules: [{ rule: 'hide', at: ['to_model'], isOfOrganization: false }] },
    { kinds: ['card', 'iban'], rules: [{ rule: 'hide', at: ['input', 'from_outside', 'to_model', 'to_system'], isOfOrganization: false }] },
    { kinds: PERSONAL.filter((kind) => !['name', 'address', 'card', 'iban'].includes(kind)), rules: [{ rule: 'let_through', at: ['input', 'from_outside', 'to_model', 'to_system'], isOfOrganization: false }] },
  ])
})

test('a kind with several rules has the strictest one first', () => {
  const [line] = linesOf(places({ tax_id: { input: 'note', from_outside: 'ask', to_model: 'hide', to_system: 'refuse' } }), new Set())
  expect(line).toEqual({ kinds: ['tax_id'], rules: [{ rule: 'refuse', at: ['to_system'], isOfOrganization: false }, { rule: 'hide', at: ['to_model'], isOfOrganization: false }, { rule: 'ask', at: ['from_outside'], isOfOrganization: false }, { rule: 'note', at: ['input'], isOfOrganization: false }] })
})

test('what the organisation asks for stands in a line of its own, also where the rule is the same', () => {
  const from = new Set(['places.input.phone', 'places.to_model.phone', 'places.input.email', 'places.input.iban'])
  const rules = { input: 'hide', to_model: 'hide', to_system: 'hide' } as const
  expect(linesOf(places({ phone: rules, email: rules, iban: { input: 'ask' } }), from, ['email', 'phone', 'iban', 'card'])).toEqual([
    { kinds: ['email'], rules: [{ rule: 'hide', at: ['input'], isOfOrganization: true }, { rule: 'hide', at: ['to_model', 'to_system'], isOfOrganization: false }] },
    { kinds: ['phone'], rules: [{ rule: 'hide', at: ['input', 'to_model'], isOfOrganization: true }, { rule: 'hide', at: ['to_system'], isOfOrganization: false }] },
    { kinds: ['iban'], rules: [{ rule: 'ask', at: ['input'], isOfOrganization: true }] },
    { kinds: ['card'], rules: [{ rule: 'let_through', at: ['input', 'from_outside', 'to_model', 'to_system'], isOfOrganization: false }] },
  ])
})

test('kinds in a sentence: capitals only where a language has them', () => {
  expect(kindsInWords(textsOf('en'), ['ip_address', 'us_ssn', 'address', 'name'])).toBe('names of people, postal addresses, US social security numbers, IP addresses')
  expect(kindsInWords(textsOf('en'), ['address', 'name'], true)).toBe('Names of people, postal addresses')
  expect(kindsInWords(textsOf('de'), ['ip_address', 'address', 'name'])).toBe('Namen von Personen, Postanschriften und IP-Adressen')
})

test('each kind stands in exactly one line, and a key is no personal data', () => {
  const all = linesOf(places({ name: { input: 'hide' }, phone: { input: 'note' } }), new Set()).flatMap(({ kinds }) => kinds)
  expect(all.toSorted()).toEqual([...PERSONAL].toSorted())
  expect(all).not.toContain('secret')
  // one more kind in the Runtime does not compile here until the Console shows it
  const missing: Exclude<Kind, (typeof PERSONAL)[number] | (typeof BY_CHOICE)[number] | 'secret'>[] = []
  expect(missing).toEqual([])
})

test('a kind that an area asks for by name stands there only where it does something with it (GRD-7)', () => {
  expect(kindsShown(places({ name: { input: 'hide' } }))).toEqual(PERSONAL)
  const some = places({ date: { to_model: 'hide' }, age: { input: 'note' } })
  expect(kindsShown(some)).toEqual([...PERSONAL, 'date', 'age'])
  expect(linesOf(some, new Set()).map(({ kinds, rules }) => [kinds.length, kinds[0], rules[0]!.rule])).toEqual([[1, 'date', 'hide'], [1, 'age', 'note'], [PERSONAL.length, 'name', 'let_through']])
  expect(kindsInWords(textsOf('de'), ['age', 'date', 'name'])).toBe('Namen von Personen, Datumsangaben und Altersangaben')
})

test('how a hidden date looks to a model is said where one is hidden', () => {
  const how = (date: Rule, link: Rule, hiddenAs: Content['hiddenAs']) => hiddenHow({ places: places({ date: { to_model: date }, link: { input: link } }), hiddenAs }).map(({ said }) => said)
  expect(how('hide', 'refuse', { date: 'moved', link: 'person' })).toEqual(['content.hiddenAs.date.moved.said', 'content.hiddenAs.link.person.said'])
  expect(how('hide', 'hide', { date: 'year', link: 'whole' })).toEqual(['content.hiddenAs.date.year.said'])
  expect([how('note', 'let_through', { date: 'moved', link: 'person' }), how('hide', 'hide', { date: 'whole', link: 'whole' })]).toEqual([[], []])
})

test('a connection can be told to keep them back where the area has the part that finds them', () => {
  expect(hideable({ features: ['settings'] })).toEqual([...PERSONAL, 'secret'])
  expect(hideable({ features: ['organization_rules'] })).toEqual([...PERSONAL, ...BY_CHOICE, 'secret'])
})
