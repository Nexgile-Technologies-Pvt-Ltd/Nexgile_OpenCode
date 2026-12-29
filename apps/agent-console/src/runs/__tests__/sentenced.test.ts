/** The names of the sources of a sentence, in the language of whoever reads them. */
import { expect, test } from 'bun:test'
import { LOCALES, makeTexts } from '../../i18n/all.ts'
import { sourceName, sourcesOf } from '../sentenced.ts'

const [en, de] = [makeTexts('en', LOCALES.en), makeTexts('de', LOCALES.de)]
const source = (more: object) => ({ kind: 'read', title: 'Refund rules', tool: null, receipt: null, place: '', quote: null, document: null, ...more })

test('a source has its own name, with the page or the chapter', () => {
  expect(sourceName(en, source({ place: 'Page 3' }))).toBe('Refund rules, page 3')
  expect(sourceName(de, source({ place: 'Page 3' }))).toBe('Refund rules, Seite 3')
  expect(sourceName(de, source({ place: 'Line 12' }))).toBe('Refund rules, Zeile 12')
  expect(sourceName(de, source({ place: 'Returns > Exceptions' }))).toBe('Refund rules, Returns > Exceptions')
  expect(sourceName(en, source({}))).toBe('Refund rules')
})

test('what has no name of its own is said in the language of the reader', () => {
  const names = (texts: typeof en) => ['input', 'person', 'earlier', 'memory'].map((kind) => sourceName(texts, source({ kind, title: 'A name of the Runtime' })))
  expect(names(en)).toEqual(['What the step was given', 'What the person wrote', 'What was said earlier', 'What is remembered from earlier cases'])
  expect(names(de)).toEqual(['Was der Schritt bekommen hat', 'Was die Person geschrieben hat', 'Was früher gesagt wurde', 'Was aus früheren Fällen gemerkt wurde'])
  expect(sourceName(de, source({ kind: 'package', title: 'The instructions of the agent' }))).toBe('Die Anweisungen des Agenten')
  expect(sourceName(de, source({ kind: 'package', title: 'Rückgabe' }))).toBe('Rückgabe')
  // a kind that a newer Runtime knows
  expect(sourceName(de, source({ kind: 'letter' }))).toBe('Refund rules')
})

test('a source with two passages for one sentence is named once', () => {
  expect(sourcesOf(en, { by: [source({ place: 'Page 3' }), source({ place: 'Page 3', quote: 'another' }), source({ place: 'Page 4' })] })).toEqual(['Refund rules, page 3', 'Refund rules, page 4'])
})
