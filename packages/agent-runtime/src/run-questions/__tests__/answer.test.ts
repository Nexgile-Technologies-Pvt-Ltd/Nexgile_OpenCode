/** What the model writes, as a person may read it (OBS-6). */
import { describe, expect, test } from 'bun:test'
import { checkSentences, marksIn, readAnswer } from '../answer.ts'
import { Facts } from '../facts.ts'

const world = () => {
  const facts = new Facts('Europe/Berlin')
  const filter = { package: 'refund' }
  return {
    facts,
    marks: [
      facts.mark({ kind: 'count', value: 38, filter }), facts.mark({ kind: 'ms', value: 14_200, filter }), facts.mark({ kind: 'usd', value: '0.0412', filter }), facts.mark({ kind: 'share', value: 0.018, filter }),
      facts.mark({ kind: 'day', value: '2026-12-25', filter }), facts.mark({ kind: 'release', value: 'r-1', name: 'Refunds 1.8.0', filter }), facts.mark({ kind: 'ms', value: 100, filter }), facts.mark({ kind: 'moment', value: '2026-12-25T08:12:00.000Z', filter }),
    ],
  }
}

test('a fact has a mark, and the same one has it again', () => {
  const { facts, marks } = world()
  expect(marks).toEqual(['{f1}=38', '{f2}=14.2 s', '{f3}=0.0412 USD', '{f4}=1.8 %', '{f5}=Fri, 25 Dec 2026', '{f6}=Refunds 1.8.0', '{f7}=100 ms', '{f8}=Fri, 25 Dec 2026, 09:12'])
  expect(facts.mark({ kind: 'count', value: 38, filter: { package: 'refund' } })).toBe('{f1}=38')
  expect(facts.mark({ kind: 'count', value: 38, filter: { package: 'other' } })).toBe('{f9}=38')
  // another program goes on with the same marks
  const again = new Facts('Europe/Berlin', facts.all())
  expect(again.mark({ kind: 'ms', value: 14_200, filter: { package: 'refund' } })).toBe('{f2}=14.2 s')
  expect(again.mark({ kind: 'count', value: 1, filter: {} })).toBe('{f10}=1')
})

describe('a sentence', () => {
  const known = ['Why are more than 20 refunds slower?', 'Refunds 1.8.0', 'List invoices']
  const check = (...sentences: string[]) => checkSentences(sentences, world().facts, known)
  test.each([
    ['with marks alone', 'Since {f6} {f1} runs took {f2}.', 'Since {f6} {f1} runs took {f2}.'],
    ['with the number copied behind the mark', 'It takes {f2}=14.2 s, before {f7}=100 ms.', 'It takes {f2}, before {f7}.'],
    ['with a unit that the number has already', 'It takes {f2} seconds, before {f7} ms, in {f4} percent, and costs USD {f3} USD.', 'It takes {f2}, before {f7}, in {f4}, and costs {f3}.'],
    ['in German', 'Es dauert {f2} Sekunden, bei {f4} Prozent.', 'Es dauert {f2}, bei {f4}.'],
    ['with a number that one tool gave, without its mark', 'It takes 14.2 s since Fri, 25 Dec 2026.', 'It takes {f2} since {f5}.'],
    ['with a number of the question', 'More than 20 refunds are slower: {f1}.', 'More than 20 refunds are slower: {f1}.'],
    ['with the version of a release', 'Release 1.8.0 has {f1} runs.', 'Release 1.8.0 has {f1} runs.'],
    ['without any', 'The other tools did not change.', 'The other tools did not change.'],
    ['with a word that begins with a unit', '{f2} minimum and {f7} secondly.', '{f2} minimum and {f7} secondly.'],
  ])('%s', (_, sentence, expected) => {
    expect(check(sentence)).toEqual({ sentences: [expected], wrong: [] })
  })
  test.each([
    ['a number of its own', 'There were 39 runs.', '39'],
    ['a longer number that begins like one of a tool', 'It takes 114.2 s.', '114.2'],
    ['one in words', 'It takes twice as long.', 'twice'],
    ['one in German words', 'Es dauert doppelt so lange.', 'doppelt'],
    ['one in other digits', 'There were ٣٩ runs.', '٣٩'],
    ['a plain number that a tool gave, because nobody knows which one is meant', 'There were 38 runs.', '38'],
    ['a mark that nobody gave', 'There were {f99} runs.', '{f99}'],
    ['something else in brackets', 'There were {many} runs.', '{f4}'],
  ])('with %s is sent back', (_, sentence, why) => {
    const { sentences, wrong } = check('{f1} runs.', sentence)
    expect(sentences).toEqual(['{f1} runs.'])
    expect(wrong).toEqual([{ sentence, why: expect.stringContaining(why) }])
  })
  test('of two facts with the same words nobody guesses which one is meant', () => {
    const { facts } = world()
    facts.mark({ kind: 'ms', value: 14_200, filter: { package: 'other' } })
    expect(checkSentences(['It takes 14.2 s.'], facts, []).wrong).toHaveLength(1)
  })
  test('the marks are read in their order, each once', () => {
    expect(marksIn(['{f2} and {f1}.', 'Again {f2}, then {f7}.'])).toEqual(['f2', 'f1', 'f7'])
  })
})

test('an answer in another shape says what is wrong with it', () => {
  expect(readAnswer({ language: 'de-DE', sentences: [' Eins \n zwei. ', ''] })).toEqual({ language: 'de', sentences: ['Eins zwei.'], cannot: null })
  expect(readAnswer({ language: 'en', sentences: 'One text' })).toEqual({ language: 'en', sentences: ['One text'], cannot: null })
  expect(readAnswer({ language: '???', sentences: [], cannot: 'future' })).toEqual({ language: 'en', sentences: [], cannot: 'future' })
  expect([readAnswer({}), readAnswer({ sentences: [1] }), readAnswer({ sentences: [], cannot: 'no' }), readAnswer({ sentences: Array(7).fill('x') }), readAnswer({ sentences: ['x'.repeat(501)] })]).toEqual([
    'The answer has no sentence.', '"sentences" is a list of texts.', expect.stringContaining('"cannot" is one of future'), expect.stringContaining('7 sentences'), expect.stringContaining('500 characters')])
})
