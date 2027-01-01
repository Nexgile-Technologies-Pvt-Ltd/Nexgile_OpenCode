/** The questions in other languages ask what the English ones ask (PRV-2, #2477). Whether the words are good ones is for people who speak the language. */
import { expect, test } from 'bun:test'
import { OTHER_LANGUAGES, type OtherLanguage, readOtherLanguages, readQuestions, readUnanswerable, wordsIn } from '../questions.ts'

const LANGUAGES = Object.keys(OTHER_LANGUAGES) as OtherLanguage[]
const english = new Map([...readQuestions(), ...readUnanswerable()].map(({ id, question }) => [id, question]))
/** ٣ and ३ are 3, and “1.000”, “1 000” and “1,000” are the same number. */
const numbersOf = (text: string): string[] =>
  (text.replace(/\p{Nd}/gu, (digit) => String((digit.codePointAt(0)! - (/[٠-٩]/.test(digit) ? 0x660 : /[०-९]/.test(digit) ? 0x966 : 0x30)))).replace(/(\d)[.,\s](?=\d{3}(?!\d))/g, '$1').match(/\d+/g) ?? [])

test('each text belongs to a question that there is, and no German one stands in two files', () => {
  const inFirst = new Set(readQuestions().filter(({ de }) => de !== undefined).map(({ id }) => id))
  for (const { id, ...texts } of readOtherLanguages()) {
    expect({ id, isThere: english.has(id), isTwice: inFirst.has(id) && texts.de !== undefined, hasOne: Object.keys(texts).length > 0 }).toEqual({ id, isThere: true, isTwice: false, hasOne: true })
  }
})
test('all are there in German, and in each other language a part over all kinds', () => {
  expect([...english.keys()].filter((id) => !wordsIn('de').has(id))).toEqual([])
  const [questions, unanswerable] = [readQuestions(), readUnanswerable()]
  for (const language of LANGUAGES.filter((one) => one !== 'de')) {
    const has = wordsIn(language)
    const count = (all: ReadonlyArray<{ id: string }>): number => all.filter(({ id }) => has.has(id)).length
    const kinds = { one: count(questions.filter(({ sources }) => sources.length === 1)), two: count(questions.filter(({ sources }) => sources.length === 2)), three: count(questions.filter(({ sources }) => sources.length > 2)), nobody: count(unanswerable) }
    expect({ language, tooFew: Object.entries(kinds).filter(([kind, n]) => n < { one: 4, two: 10, three: 2, nobody: 8 }[kind as keyof typeof kinds]) }).toEqual({ language, tooFew: [] })
  }
})
test('a text says the same numbers and days as the English one', () => {
  const MONTH_BY_NUMBER = /(\d+)月/g
  for (const language of LANGUAGES) for (const [id, text] of wordsIn(language)) {
    // Japanese writes the month and the quarter as a number, and English as a word
    const mine = numbersOf(text.replace(MONTH_BY_NUMBER, ' ').replace(/第\d四半期/g, ' '))
    const inEnglish = numbersOf(english.get(id)!)
    expect({ language, id, missing: inEnglish.filter((one) => !mine.includes(one)) }).toEqual({ language, id, missing: [] })
  }
})
test('each text is written in the letters of its language', () => {
  const LETTERS: Record<OtherLanguage, RegExp> = { de: /\p{Script=Latin}/u, fr: /\p{Script=Latin}/u, hi: /\p{Script=Devanagari}/u, ja: /[\p{Script=Hiragana}\p{Script=Katakana}]/u, ar: /\p{Script=Arabic}/u }
  for (const language of LANGUAGES) for (const [id, text] of wordsIn(language)) expect({ language, id, isWritten: LETTERS[language].test(text), isEnglish: text === english.get(id) }).toEqual({ language, id, isWritten: true, isEnglish: false })
})
