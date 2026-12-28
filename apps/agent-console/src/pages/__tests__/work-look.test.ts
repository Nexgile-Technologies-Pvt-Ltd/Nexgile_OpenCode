import { expect, test } from 'bun:test'
import { changesOfLook, isSameLook, lookIn, problemsOfLook, valueOfLook } from '../work-look.ts'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const WHOLE = { name: 'Acme', colour: '#00857A', sign: PNG, about: { en: 'Acme runs this.', de: 'Acme betreibt das.', fr: 'Bonjour' }, contact: 'help@acme.test' }

test('what the setting says stands in the fields, and comes out as it was: a text in a third language is not lost', () => {
  expect(valueOfLook(lookIn(WHOLE))).toEqual(WHOLE)
  // one text for every language
  expect(lookIn({ about: 'Acme runs this.' }).about).toEqual({ en: '', de: '', any: 'Acme runs this.' })
  expect(valueOfLook(lookIn({ about: 'Acme runs this.' }))).toEqual({ about: { any: 'Acme runs this.' } })
})

test('what is empty does not hold, and what is no text is none', () => {
  for (const nothing of [null, undefined, {}, { name: '  ', about: { en: ' \n' } }]) expect(valueOfLook(lookIn(nothing))).toEqual({})
  expect(valueOfLook(lookIn({ name: 7, about: { en: null }, colour: '#112233' }))).toEqual({ colour: '#112233' })
})

test('which fields are different, in the order of the page: a space at the end and capital letters of a colour are nothing new', () => {
  const was = lookIn(WHOLE)
  expect(changesOfLook(was, { ...was, name: 'Acme ', colour: '#00857a' })).toEqual([])
  expect(isSameLook(lookIn({ about: { en: 'x' } }), lookIn({ about: { en: 'x', de: '' } }))).toBe(true)
  expect(changesOfLook(was, { name: 'A', sign: 'A', colour: '', about: { ...was.about, de: '', any: 'x' }, contact: '' })).toEqual(['name', 'sign', 'colour', 'about.de', 'about.any', 'contact'])
})

test('what the Runtime would refuse is said at its field', () => {
  const problems = (value: object) => [...problemsOfLook(lookIn(value))].map(([field, { text }]) => [field, text])
  expect(problems(WHOLE)).toEqual([])
  expect(problems({ name: 'x'.repeat(60), contact: 'x'.repeat(200), about: { de: 'ä'.repeat(600) }, sign: 'Öü' })).toEqual([])
  expect(problems({ name: 'x'.repeat(61), contact: 'x'.repeat(201), about: { de: 'ä'.repeat(601) } })).toEqual([['name', 'look.tooLong'], ['contact', 'look.tooLong'], ['about.de', 'look.tooLong']])
  // signs that nobody sees, or that turn the direction of what follows
  expect(problems({ name: 'Ac\u202Eme', contact: 'a\nb', about: { en: 'a\u200Bb', any: 'a\nb' } })).toEqual([['name', 'look.notSeen'], ['contact', 'look.notSeen'], ['about.en', 'look.notSeen']])
  for (const colour of ['teal', '#123', '#12345g', 'rgb(0,0,0)']) expect(problems({ colour })).toEqual([['colour', 'look.colour.wrong']])
  for (const sign of ['ABC', 'A B', '\u200BA', 'https://acme.test/logo.png']) expect(problems({ sign })).toEqual([['sign', 'look.sign.wrong']])
})
