/** The forms of the Runtime itself have the words of the page, and the form of a package keeps its own. */
import { expect, test } from 'bun:test'
import { LANGUAGES, LOCALES, makeTexts } from '../../i18n/all.ts'
import { titleOfQuestion } from '../../runs/sentenced.ts'
import { fieldsOfQuestion, nameOfEntry } from '../question.ts'

type Asked = Parameters<typeof fieldsOfQuestion>[1]
// as `HAND_FORM` of the Runtime has it
const form = { type: 'object', properties: { answer: { type: 'string', enum: ['done', 'cannot'], title: 'Is it done?' }, words: { type: 'string', title: 'What the agent should know' } }, required: ['answer'] }
const asked = (more: Partial<Asked> = {}): Asked => ({ form, details: { answer: { options: { done: 'It is done', cannot: 'It cannot be done' } } }, sentences: null, computer: null, ...more }) as Asked
const read = (language: (typeof LANGUAGES)[number], question: Asked) => fieldsOfQuestion(makeTexts(language, LOCALES[language]), question).map(({ title, options, words }) => [title, ...options.map((one) => words.get(one) ?? one)])

test('whoever is asked to work on a computer reads the choices in their own language', () => {
  expect(read('en', asked({ computer: 'code' }))).toEqual([['Is it done?', 'It is done', 'It cannot be done'], ['What the agent should know']])
  expect(read('de', asked({ computer: 'sign_in' }))).toEqual([['Ist es erledigt?', 'Es ist erledigt', 'Es geht nicht'], ['Was der Agent wissen sollte']])
})

test('the same names in the form of a package stay as the package has them', () => {
  for (const language of LANGUAGES) expect(read(language, asked({ details: {} }))).toEqual([['Is it done?', 'done', 'cannot'], ['What the agent should know']])
})

test('the question whether an answer goes on has a title in the language of the reader, and any other one stays as it is', () => {
  // as `titleOfAsked` of @nexgile/agent-spec/claims writes it
  const title = 'May the answer of "Refunds" go on? 1 of its 2 sentences has no source.'
  const told = (language: (typeof LANGUAGES)[number], text: string) => titleOfQuestion(makeTexts(language, LOCALES[language]), text)
  expect(told('en', title)).toBe('May the answer of “Refunds” go on? Sentences without a source: 1 of 2')
  expect(told('de', title)).toBe('Darf die Antwort von „Refunds“ weitergehen? Sätze ohne Quelle: 1 von 2')
  expect(told('de', 'Is the invoice right?')).toBe('Is the invoice right?')
  expect(told('de', '')).toBe('')

  const de = makeTexts('de', LOCALES.de)
  expect(nameOfEntry(de, { kind: 'question', title, amount: null })).toBe(told('de', title))
  // the title of an action is of the package, whatever it says
  expect(nameOfEntry(de, { kind: 'approval', title, amount: null })).toBe(title)
  expect(nameOfEntry(de, { kind: 'approval', title: 'Book a refund', amount: { value: '480.00', currency: 'EUR' } })).toContain('480,00')
})
