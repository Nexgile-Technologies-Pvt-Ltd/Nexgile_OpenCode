/** QAL-2: which words of a search may be missing when nothing holds all of them. */
import { describe, expect, test } from 'bun:test'
import { MOST_WORDS_TRIED, readQuestion, someWordsQuestion, typedWords, wordsToTry } from '../words.ts'

describe('what may be missing', () => {
  test('each word may; a phrase and an excluded word are meant', () => {
    expect(typedWords('contract ends because nobody pays')).toEqual({ words: ['contract', 'ends', 'because', 'nobody', 'pays'], kept: [], phrases: 0 })
    expect(typedWords('basket "ninety  days" -email -"by post" clears')).toEqual({ words: ['basket', 'clears'], kept: ['"ninety  days"', '-email', '-"by post"'], phrases: 1 })
    // a quote that is not closed runs to the end, as in the search itself
    expect(typedWords('basket "ninety days')).toEqual({ words: ['basket'], kept: ['"ninety days"'], phrases: 1 })
  })

  test('nothing may where somebody wrote "or"; in quotes and excluded it is a word', () => {
    for (const typed of ['basket or cart', 'basket OR cart', 'or basket']) expect(typedWords(typed)).toBeNull()
    expect(typedWords('basket "or" cart')?.kept).toEqual(['"or"'])
    expect(typedWords('basket -or cart')).toEqual({ words: ['basket', 'cart'], kept: ['-or'], phrases: 0 })
  })

  test('signs alone are no words', () => {
    expect(typedWords('… - "" "?!" -- 🧺')).toEqual({ words: [], kept: [], phrases: 0 })
    expect(typedWords('')).toEqual({ words: [], kept: [], phrases: 0 })
    expect(typedWords('sign-in, 30 days?')?.words).toEqual(['sign-in,', '30', 'days?'])
  })

  test('a sentence without spaces is taken apart into its terms, and the words beside them stay words', () => {
    expect(typedWords('請求書の保存期間')?.words).toEqual(['請求書', '保存期間'])
    expect(typedWords('APIの設定 確認')?.words).toEqual(['API', '設定', '確認'])
    expect(typedWords('"請求書の保存" 期間')).toEqual({ words: ['期間'], kept: ['"請求書の保存"'], phrases: 1 })
  })
})

test('of a long question the words that say the most are tried: with a digit, then the longest, as they were typed', () => {
  const few = ['a', 'bb', 'ccc', 'dddd', 'eeeee', 'ffffff']
  expect(few).toHaveLength(MOST_WORDS_TRIED)
  expect(wordsToTry(few)).toEqual(few)
  expect(wordsToTry(['what', 'happens', 'customer', 'logs', 'basket', 'reminder', '30', 'invoice', 'day'])).toEqual(['happens', 'customer', 'basket', 'reminder', '30', 'invoice'])
  // of two that are as long the first one stays
  expect(wordsToTry(['one', 'two', 'six', 'ten', 'day', 'pay', 'end'])).toEqual(['one', 'two', 'six', 'ten', 'day', 'pay'])
})

describe('the question for some of the words', () => {
  test('each way to take so many of them, with what is meant in each', () => {
    expect(someWordsQuestion(['a', 'b', 'c'], 2, [])).toBe('a b or a c or b c')
    expect(someWordsQuestion(['a', 'b', 'c'], 3, [])).toBe('a b c')
    expect(someWordsQuestion(['a', 'b'], 1, ['"x y"', '-z'])).toBe('a "x y" -z or b "x y" -z')
    expect(someWordsQuestion(['a', 'b'], 0, ['"x y"'])).toBe('"x y"')
  })

  test('is read as so many alternatives, each without the excluded word', () => {
    const { groups } = readQuestion(someWordsQuestion(['basket', 'cart', '請求書'], 2, ['-email']))
    expect(groups.map((g) => [g.words, g.runs !== null, g.not])).toEqual([['basket cart', false, ['email']], ['basket', true, ['email']], ['cart', true, ['email']]])
  })
})
