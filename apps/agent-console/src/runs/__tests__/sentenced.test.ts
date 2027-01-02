/** The names of the sources of a sentence, in the language of whoever reads them. */
import { expect, test } from 'bun:test'
import { LOCALES, makeTexts } from '../../i18n/all.ts'
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { indexRun } from '../run-index.ts'
import { sentenceOf } from '../sentence.ts'
import { sourceName, sourcesOf } from '../source-name.ts'
import { minutes, NAMES, started, views, wordsFor } from './made-up.ts'

const [en, de] = [makeTexts('en', LOCALES.en), makeTexts('de', LOCALES.de)]
const source = (more: object) => ({ kind: 'read', title: 'Refund rules', tool: null, receipt: null, place: '', quote: null, document: null, state: null, ...more })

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

test('what a person chose for an answer without enough sources is told in the words of the question', () => {
  const tell = (language: 'en' | 'de', answer: unknown, title = 'May the answer of "Letters" go on? 1 of its 3 sentences has no source.') => {
    const events = views([started, { type: 'question.asked', v: 1, questionId: 'q', step: 'write/sentences-1', title, role: 'approver', deadline: minutes(60) }, { type: 'question.answered', v: 2, questionId: 'q', result: 'answered', answer, person: 'person-3', channel: null }] as RunEvent[])
    return sentenceOf(events[2]!, indexRun(events, NAMES), wordsFor(language, events)).facts
  }
  const label = (texts: typeof en) => texts.t('runs.fact.answer')
  expect(tell('en', { answer: 'go' })).toEqual([{ label: label(en), values: [{ name: 'What becomes of the answer', value: 'It goes on as it is' }] }])
  expect(tell('en', { answer: 'without', take_out: ['1'] })).toEqual([{ label: label(en), values: [{ name: 'What becomes of the answer', value: 'It goes on without sentences that have no source' }] }])
  expect(tell('de', { answer: 'stop' })).toEqual([{ label: label(de), values: [{ name: 'Was wird aus der Antwort', value: 'Sie geht nicht weiter' }] }])
  // a question of the package that looks like it, a word that no version knows, and the deleted values of the case
  expect(tell('en', { answer: 'go' }, 'May the answer go on?')[0]!.values).toEqual([{ name: 'answer', value: 'go' }])
  expect(tell('en', { answer: 'toString' })[0]!.values).toEqual([{ name: 'What becomes of the answer', value: 'toString' }])
  expect(tell('en', null)).toEqual([])
})
