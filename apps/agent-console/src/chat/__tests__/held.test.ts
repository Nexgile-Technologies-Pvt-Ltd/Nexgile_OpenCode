/** What a conversation says about the sentences of an answer (SAF-5). */
import { expect, test } from 'bun:test'
import { LOCALES, makeTexts } from '../../i18n/all.ts'
import { type Opened, heldInWords, sourcesOfSentence } from '../held.ts'
import type { Part } from '../talk.ts'

const texts = makeTexts('en', LOCALES.en)
type Held = Part<'held'>
const DOCUMENT = { document: 'returns', address: 'documents/returns.md', page: null, version: null }
const held = (more: Partial<Held> = {}): Held =>
  ({
    kind: 'held', claims: 3, held: 2, became: 'said', without: null, sentences: [],
    passages: [
      { source: 0, place: 'How long', mark: 'm1', quote: null }, { source: 0, place: 'How long', mark: 'm2', quote: null }, { source: 0, place: 'Broken goods', mark: 'm3', quote: null },
      { source: 1, place: '', mark: 'm4', quote: 'My order is 4711.' }, { source: 2, place: '', mark: 'm5', quote: null }, { source: 3, place: '', mark: 'm6', quote: null },
    ],
    sources: [
      { kind: 'document', title: 'Returns and refunds', tool: 'read:find-rules', receipt: 'r1', document: DOCUMENT }, { kind: 'person', title: '', tool: null, receipt: null, document: null },
      { kind: 'tool', title: 'Read an invoice', tool: 'read:get-invoice', receipt: 'r2', document: null, number: 2 }, { kind: 'package', title: '', tool: null, receipt: null, document: null },
    ],
    ...more,
  }) as unknown as Held
const CITED = [{ kind: 'source', number: 2, title: 'Read an invoice', tool: 'read:get-invoice', receipt: 'r2', document: null }] as unknown as Array<Part<'source'>>

test('each source of a sentence once, with the places in it that say the sentence', () => {
  const found = sourcesOfSentence(texts, held(), { by: [0, 1, 4] }, CITED)
  expect(found.map(({ name }) => name)).toEqual(['Returns and refunds, How long', 'Read an invoice'])
  expect(found[0]!.opens).toMatchObject({ kind: 'source', number: null, receipt: 'r1', marks: ['m1', 'm2'], document: { places: ['How long'] } })
  expect(found[1]!.opens).toMatchObject({ kind: 'source', number: 2, receipt: 'r2', marks: ['m5'], document: null })
  // two places in one document: the name says neither, and it opens at both
  expect(sourcesOfSentence(texts, held(), { by: [2, 0] }, [])).toMatchObject([{ name: 'Returns and refunds', opens: { marks: ['m3', 'm1'], document: { places: ['Broken goods', 'How long'] } } }])
})

test('what the person has written opens as their own words, and the instructions of the agent open nothing', () => {
  expect(sourcesOfSentence(texts, held(), { by: [3] }, [])).toEqual([{ name: 'What you wrote', opens: { kind: 'words', title: 'What you wrote', quotes: ['My order is 4711.'] } satisfies Opened }])
  expect(sourcesOfSentence(texts, held(), { by: [5] }, [])).toEqual([{ name: 'The instructions of the agent', opens: null }])
  // a passage or a source that is not there any more is passed over
  expect(sourcesOfSentence(texts, held({ sources: [] }), { by: [0, 99] }, [])).toEqual([])
})

test('the line below an answer', () => {
  const said = (more: Partial<Held>): string => heldInWords(texts, held(more))
  expect(said({})).toBe('2 of 3 sentences have a source.')
  expect(said({ held: 3, became: 'enough' })).toBe('Every sentence has a source.')
  expect(said({ claims: 0, held: 0, became: 'enough' })).toBe('The answer claims nothing that needs a source.')
  expect(said({ became: 'let_go' })).toBe('2 of 3 sentences have a source. A person let the answer go on as it is.')
  expect(said({ claims: 2, became: 'taken_out' })).toBe('Every sentence has a source. A person took sentences without a source out.')
  expect(said({ without: 'model_away' })).toEndWith('could not be asked about every sentence, so sentences can be marked here that have a source.')
  expect(said({ held: 3, without: 'model_away' })).toBe('Every sentence has a source.')
})
