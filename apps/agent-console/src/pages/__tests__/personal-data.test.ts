import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { type Content, type Kind, kindsInWords, PERSONAL, type Rule } from '../kinds.ts'
import { linesOf } from '../PersonalData.tsx'

const places = (rules: Partial<Record<Kind, Partial<Record<keyof Content['places'], Rule>>>>): Content['places'] => {
  const at = (place: keyof Content['places']) => Object.fromEntries([...PERSONAL, 'secret' as const].map((kind) => [kind, rules[kind]?.[place] ?? 'let_through'])) as Content['places'][typeof place]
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
  const missing: Exclude<Kind, (typeof PERSONAL)[number] | 'secret'>[] = []
  expect(missing).toEqual([])
})
