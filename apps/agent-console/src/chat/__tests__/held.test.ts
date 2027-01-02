/** What a conversation says about the sentences of an answer (SAF-5). */
import { expect, test } from 'bun:test'
import { LOCALES, makeTexts } from '../../i18n/all.ts'
import { type Opened, heldInWords, leftOutOf, sourcesOfSentence } from '../held.ts'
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

test('the line below an answer that says something of its own work', () => {
  const said = (more: Partial<Held>): string => heldInWords(texts, held({ least: '1', ...more }))
  // only that was looked at: nothing is said about sources
  expect(said({ claims: 0, held: 0, deeds: { said: 0, held: 0 } })).toBe('')
  expect(said({ claims: 2, held: 2, deeds: { said: 2, held: 2 } })).toBe('What the answer says was done, or is going to be done, is true.')
  expect(said({ claims: 2, held: 1, deeds: { said: 2, held: 1 } })).toBe('2 sentences say that something was done, or is going to be done. True: 1.')
  expect(said({ claims: 1, held: 0, deeds: { said: 1, held: 0 } })).toBe('One sentence says that something was done, or is going to be done, and nothing shows it.')
  expect(said({ claims: 2, held: 0, deeds: null, without: 'model_away' })).toStartWith('The model that compares the meaning could not be asked')
  // and beside sources for every sentence, both
  expect(said({ least: '0.8', claims: 3, held: 2, deeds: { said: 1, held: 0 } })).toBe('2 of 3 sentences have a source. One sentence says that something was done, or is going to be done, and nothing shows it.')
})

test('the line below an answer that was held against what was asked, and what is missing in it', () => {
  const said = (more: Partial<Held>): string => heldInWords(texts, held({ claims: 0, held: 0, ...more }))
  // only that was looked at, or nothing else was claimed: nothing is said about sources
  expect(said({ asks: { asked: 0, answered: 0 } })).toBe('')
  expect(said({ asks: { asked: 2, answered: 2 } })).toBe('The answer deals with everything that was asked.')
  expect(said({ asks: { asked: 3, answered: 2 } })).toBe('3 things were asked. The answer deals with 2.')
  expect(said({ asks: { asked: 1, answered: 0 } })).toBe('One thing was asked, and the answer says nothing about it.')
  expect(said({ asks: null, without: 'model_away' })).toBe('Nobody could look whether the answer deals with everything that was asked.')
  expect(said({ asks: { asked: 2, answered: 1 }, deeds: { said: 0, held: 0 }, became: 'let_go' })).toBe('2 things were asked. The answer deals with 1. A person let the answer go on as it is.')
  // and beside sources for every sentence, both
  expect(said({ claims: 3, held: 2, least: '0.8', asks: { asked: 2, answered: 1 } })).toBe('2 of 3 sentences have a source. 2 things were asked. The answer deals with 1.')
  const asked = [{ quote: 'And the \u202ecolour?', says: '', is: 'left_out', by: [] }, { quote: 'Where is it?', says: 'where it is', is: 'answered', by: [0] }, { quote: 'Send it.', says: 'send the invoice', is: 'left_out', by: [] }, { quote: 'Call me.', says: 'call', is: 'put_off', by: [1] }]
  expect(leftOutOf(held({ asked } as never))).toEqual(['And the [U+202E]colour?', 'send the invoice'])
  expect([leftOutOf(held()), leftOutOf(null)]).toEqual([[], []])
})

test('a booking that waits says so beside its name', () => {
  const source = (state: string) => held({ passages: [{ source: 0, place: '', mark: 'm1', quote: null }] as never, sources: [{ kind: 'action', title: 'Book a refund', tool: 'action:book-refund', receipt: 'a1', state }] as never })
  expect(sourcesOfSentence(texts, source('open'), { by: [0] }, [])[0]!.name).toBe('Book a refund, waits for the yes of a person')
  expect(sourcesOfSentence(texts, source('done'), { by: [0] }, [])[0]!.name).toBe('Book a refund')
})
