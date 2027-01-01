import { expect, test } from 'bun:test'
import { beside, type Field, FIELDS, type MatchRow, type Part } from '../index.ts'

type Said = { [F in Field]?: string }
const row = (fields: Said): MatchRow => ['1', ...FIELDS.map((field) => fields[field] ?? null)]
const ALL = new Set<Field>(FIELDS)
/** The words that differ stand between stars. */
const text = (parts: Part[] | null): string | null => parts && parts.map(({ text: one, differs }) => (differs ? `*${one}*` : one)).join('')
const see = (from: Said, to: Said, compared: ReadonlySet<Field> = new Set([...Object.keys(from), ...Object.keys(to)] as Field[])) =>
  beside(row(from), row(to), compared).map(({ as, is, from: a, to: b }) => [as, is, text(a), text(b)])

test('the pair of the picture: the same house and the same phone, and one word more in the name', () => {
  expect(see(
    { name: 'Nordwerk GmbH', street: 'Hafenstr. 12', postalCode: '20457', phone: '040/12 34-711' },
    { name: 'Nordwerk Handels GmbH', street: 'Hafenstraße 12', postalCode: 'D-20457', phone: '+49 40 1234711' },
  )).toEqual([
    ['name', 'other', 'Nordwerk GmbH', 'Nordwerk *Handels* GmbH'], ['street', 'same', 'Hafenstr. 12', 'Hafenstraße 12'], ['postalCode', 'same', '20457', 'D-20457'], ['phone', 'same', '…4711', '…4711'],
  ])
})
test('what is written in another way is the same; a slip, another form and another house are marked', () => {
  expect(see({ name: 'Müller & Größl Bau GmbH' }, { name: 'MUELLER & GROESSL BAU GMBH' })).toEqual([['name', 'same', 'Müller & Größl Bau GmbH', 'MUELLER & GROESSL BAU GMBH']])
  for (const other of ['Lang und Söhne GmbH und Co. KG', 'Lang and Söhne GmbH + Co KG']) expect(see({ name: 'Lang & Söhne GmbH & Co. KG' }, { name: other })[0]!.slice(0, 2)).toEqual(['name', 'same'])
  expect(see({ name: 'Lang und Huber' }, { name: 'Lang & Berg' })).toEqual([['name', 'other', 'Lang und *Huber*', 'Lang & *Berg*']])
  expect(see({ name: 'Jan Meier' }, { name: 'Jan Maier' })).toEqual([['name', 'other', 'Jan *Meier*', 'Jan *Maier*']])
  expect(see({ name: 'Nordwerk GmbH' }, { name: 'Nordwerk AG' })).toEqual([['name', 'other', 'Nordwerk *GmbH*', 'Nordwerk *AG*']])
  expect(see({ street: 'Hafenstr. 12' }, { street: 'Hafenstraße 14' })[0]!.slice(0, 2)).toEqual(['street', 'other'])
  expect(see({ name: 'Masch. Werner' }, { name: 'Maschinenbau Werner' })).toEqual([['name', 'other', 'Masch. Werner', '*Maschinenbau* Werner']])
  expect(see({ born: '31.12.1970', number: 'C-004971' }, { born: '1970-12-31', number: '4971' }).map(([, is]) => is)).toEqual(['same', 'same'])
})
test('of a phone and a mail address only a part, and more where the parts would look alike', () => {
  expect(see({ phone: '040 1234711' }, { phone: '040 9994711' })).toEqual([['phone', 'other', '*…34711*', '*…94711*']])
  expect(see({ mail: 'jan.meier@nordwerk.test' }, { mail: 'julia@nordwerk.test' })).toEqual([['mail', 'other', '*ja…*@nordwerk.test', '*ju…*@nordwerk.test']])
  expect(see({ mail: 'Info@Nordwerk.test' }, { mail: 'info@nordwerk.test' })).toEqual([['mail', 'same', 'I…@Nordwerk.test', 'i…@nordwerk.test']])
  expect(see({ mail: 'a@nordwerk.test' }, { mail: 'ab@nordwerk.test' })).toEqual([['mail', 'other', '*a*@nordwerk.test', '*a…*@nordwerk.test']])
  expect(see({ mail: 'jan@nordwerk.test' }, { mail: 'jan@suedwerk.test' })).toEqual([['mail', 'other', '*j…@nordwerk.test*', '*j…@suedwerk.test*']])
  // the one that both have stands first, and the others are no reason to doubt
  expect(see({ phone: '0171 5558899, 040 1234711' }, { phone: '+49 40 1234711' })).toEqual([['phone', 'same', '…4711, …8899', '…4711']])
  for (const [, , from, to] of see({ phone: '040 1234711', mail: 'brettschneider@nordwerk.test' }, { phone: '0431 556677', mail: 'einkauf@nordwerk.test' })) {
    expect(from).not.toContain('1234711')
    expect(`${from} ${to}`).not.toMatch(/brett|einkauf/)
  }
})
test('nothing on one side says nothing, and a field that is not compared is not shown', () => {
  expect(see({ name: 'Nordwerk', phone: '040 1234711' }, { name: 'Nordwerk', phone: ' ' })).toEqual([['name', 'same', 'Nordwerk', 'Nordwerk'], ['phone', 'missing', '…4711', null]])
  expect(beside(row({ name: 'Nordwerk', town: 'Kiel' }), row({ name: 'Nordwerk' }), new Set(['name'])).map(({ as }) => as)).toEqual(['name'])
  expect(beside(row({}), row({}), ALL).every(({ is, from, to }) => is === 'missing' && from === null && to === null)).toBe(true)
})
test('other letters, tags and very long names come as they were typed', () => {
  const long = `<b>${'Brettschneider '.repeat(20)}</b> 🚲`
  for (const name of [long, 'شركة الواحة للتجارة', '长城贸易']) {
    const [[, is, from] = []] = see({ name }, { name: 'Nordwerk' })
    expect([is, from?.replaceAll('*', '')]).toEqual(['other', name.trim()])
  }
})
test('two names of which each word is in the other one are marked as a whole, so that somebody sees that they differ', () => {
  expect(see({ name: 'Werner Franz' }, { name: 'Franz Werner' })).toEqual([['name', 'other', '*Werner Franz*', '*Franz Werner*']])
})
