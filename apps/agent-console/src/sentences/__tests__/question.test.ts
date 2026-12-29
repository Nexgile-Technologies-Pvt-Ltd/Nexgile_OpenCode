/** The forms of the Runtime itself have the words of the page, and the form of a package keeps its own. */
import { expect, test } from 'bun:test'
import { LANGUAGES, LOCALES, makeTexts } from '../../i18n/all.ts'
import { fieldsOfQuestion } from '../question.ts'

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
