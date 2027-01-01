/** The questions of the Runtime itself have the words of the page, and those of a package keep their own. */
import { expect, test } from 'bun:test'
import { CONTENT_SHAPES } from '@nexgile/agent-spec/content-rules'
import { askedAbout, countedIn, titleOfPress } from '@nexgile/agent-spec/own-questions'
import { LANGUAGES, LOCALES, makeTexts } from '../../i18n/all.ts'
import { wordsOfQuestion } from '../own-question.ts'
import { answerInWords, deedOf, nameOfEntry, titleOfQuestion } from '../own-title.ts'

type Asked = Parameters<typeof wordsOfQuestion>[1]
const plain = (text: string): string => text.replace(/\u00a0/g, ' ')
const texts = (language: (typeof LANGUAGES)[number]) => makeTexts(language, LOCALES[language])
// as `HAND_FORM` of the Runtime has it
const form = { type: 'object', properties: { answer: { type: 'string', enum: ['done', 'cannot'], title: 'Is it done?' }, words: { type: 'string', title: 'What the agent should know' } }, required: ['answer'] }
const asked = (more: Partial<Asked> = {}): Asked => ({ title: 'Is it there?', text: 'Look at the shop.', form, details: { answer: { options: { done: 'It is done', cannot: 'It cannot be done' } } }, about: null, sentences: null, computer: null, ...more }) as Asked
const read = (language: (typeof LANGUAGES)[number], question: Asked) => wordsOfQuestion(texts(language), question).fields.map(({ title, options, words }) => [title, ...options.map((one) => words.get(one) ?? one)])

test('whoever is asked to work on a computer reads the choices in their own language', () => {
  expect(read('en', asked({ computer: 'code' }))).toEqual([['Is it done?', 'It is done', 'It cannot be done'], ['What the agent should know']])
  expect(read('de', asked({ computer: 'sign_in' }))).toEqual([['Ist es erledigt?', 'Es ist erledigt', 'Es geht nicht'], ['Was der Agent wissen sollte']])
  // when it is over, the server names no computer any more, and the words say which question it was
  const over = asked(askedAbout('code', { step: 'Order', site: 'shop.example.test' }))
  expect(read('de', over)[0]![0]).toBe('Ist es erledigt?')
  expect(wordsOfQuestion(texts('de'), over)).toMatchObject({ title: 'Order: ein Code für shop.example.test', own: { theirs: null } })
})

test('a question of a package stays as the package has it, also with the same names in its form', () => {
  for (const language of LANGUAGES) {
    expect(read(language, asked({ details: {} }))).toEqual([['Is it done?', 'done', 'cannot'], ['What the agent should know']])
    expect(wordsOfQuestion(texts(language), asked())).toMatchObject({ title: 'Is it there?', own: null })
  }
})

test('what was found has the same words in a question as in the story of a run', () => {
  for (const language of LANGUAGES) for (const kind of CONTENT_SHAPES) for (const count of [1, 2]) expect(countedIn(language, [{ kind, count }])).toBe(texts(language).t(`runs.content.kind.${kind}`, { count }))
})

test('what an approver asks back has the name of its field in the language of the page', () => {
  const back = asked({ title: 'Book a refund', text: 'Why today?', form: { type: 'object', properties: { text: { type: 'string', title: 'Answer' } } }, details: {}, about: { approval: '1', title: 'Book a refund', askedBy: 'Ada' } })
  expect(read('de', back)).toEqual([['Antwort']])
  expect(read('en', back)).toEqual([['Answer']])
  expect(wordsOfQuestion(texts('de'), back)).toMatchObject({ title: 'Book a refund', own: null })
})

test('a list has the titles in the language of the reader, and any other one stays as it is', () => {
  const { title } = askedAbout('sentences', { agent: 'Refunds', without: '1', claims: '2', sentences: 'sentences', have: 'has', percent: '50', least: '80', lines: '1. It is blue.', answer: 'It is blue.' })
  expect(titleOfQuestion(texts('en'), title)).toBe(title)
  expect(titleOfQuestion(texts('de'), title)).toBe('Darf die Antwort von „Refunds“ weitergehen? Sätze ohne Quelle: 1 von 2')
  expect(titleOfQuestion(texts('de'), 'Is the invoice right?')).toBe('Is the invoice right?')
  expect(titleOfQuestion(texts('de'), '')).toBe('')

  const de = texts('de')
  expect(nameOfEntry(de, { kind: 'question', title, amount: null })).toBe(titleOfQuestion(de, title))
  // the title of an action is of the package, whatever it says
  expect(nameOfEntry(de, { kind: 'approval', title, amount: null })).toBe(title)
  expect(nameOfEntry(de, { kind: 'approval', title: titleOfPress('Order at the shop', 'Buy now'), amount: null })).toBe('Order at the shop: „Buy now“ drücken')
  expect(nameOfEntry(de, { kind: 'approval', title: 'Book a refund', amount: { value: '480.00', currency: 'EUR' } })).toContain('480,00')
})

test('a sign that nobody sees is written out, wherever it stands in a question of the Runtime', () => {
  const { title } = askedAbout('model_of_agent', { agent: 'Re\u202efunds', step: 'a', what: '1 IBAN', reasons: null })
  for (const language of LANGUAGES) expect(titleOfQuestion(texts(language), title)).not.toContain('\u202e')
})

test('an answer in the story of a run has the names of its fields and choices', () => {
  const de = texts('de')
  const content = { title: askedAbout('model_of_step', { step: 'Sort', what: '1 IBAN', reasons: null }).title, step: 'sort/model-1/content' }
  expect(answerInWords(de, content, { letThrough: true })).toEqual({ 'Darf es an das Modell gehen': true })
  // a plan has the title of its step, and what an approver asks back the one of the approval
  expect(answerInWords(de, { title: 'Check all', step: 'check/look-2' }, { answer: 'change', words: 'Fewer' })).toEqual({ 'Was geschieht mit diesem Plan': 'Erst ändern', 'Was anders sein soll, oder warum nicht': 'Fewer' })
  expect(answerInWords(de, { title: 'Book a refund', step: 'about:1:2' }, { text: 'Because' })).toEqual({ Antwort: 'Because' })
  // of a package, of a record that is not whole, or without the values of the case
  for (const [question, answer] of [[{ title: 'Is it right?', step: 'ask' }, { answer: 'stop' }], [undefined, { letThrough: true }], [content, null], [content, 'gone'], [content, ['a']]] as const) expect(answerInWords(de, question, answer)).toEqual(answer as never)
})

test('the button says what happens, and hidden signs in it are seen', () => {
  expect(plain(deedOf(texts('en'), { title: 'Book the refund', amount: { value: '800.00', currency: 'EUR' } }))).toBe('Book the refund: EUR 800.00')
  expect(plain(deedOf(texts('de'), { title: 'Book the refund', amount: { value: '800.00', currency: 'EUR' } }))).toBe('Book the refund: 800,00 EUR')
  expect(deedOf(texts('en'), { title: 'Send \u202eit', amount: null })).toBe('Send [U+202E]it')
})
