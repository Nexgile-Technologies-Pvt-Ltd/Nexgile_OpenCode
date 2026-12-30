import { describe, expect, test } from 'bun:test'
import type { MeasuredQuestion, MeasurementView, QuestionView } from '@nexgile/agent-runtime/knowledge-bases'
import { measuredTable, questionTable, readQuestionTable, settingsText, type QuestionTable } from '../question-table.ts'

const read = (text: string) => readQuestionTable(new TextEncoder().encode(text)) as QuestionTable
const written = (bytes: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
const lines = (bytes: Uint8Array) => written(bytes).replace('\uFEFF', '').trimEnd().split('\r\n')

describe('what somebody brings', () => {
  test('a row for each place, in the words of both languages, and in the order of the file', () => {
    const table = read('Text,Question,Document,Right or wrong\nAfter 14 days.,When?,times,right\nNever.,When?,times,WRONG\n,How much?,limits,\n,Who?,,\n')
    expect(table).toEqual({
      given: [
        { question: 'When?', right: [{ document: 'times', text: 'After 14 days.' }] }, { question: 'When?', right: [{ document: 'times', text: 'Never.', isWrong: true }] },
        { question: 'How much?', right: [{ document: 'limits', text: null }] }, { question: 'Who?', right: [] },
      ],
      lines: [2, 3, 4, 5], problems: [],
    })
    expect(read('Frage;Dokument;Stelle;Richtig oder falsch\nWann?;Zeiten;"Nach 14 Tagen; nie früher.";falsch\n').given).toEqual([{ question: 'Wann?', right: [{ document: 'Zeiten', text: 'Nach 14 Tagen; nie früher.', isWrong: true }] }])
  })
  test('the questions alone are enough, and columns that we do not know are passed over', () => {
    expect(read('No;question\n1;When?\n2;How much?\n').given).toEqual([{ question: 'When?', right: [] }, { question: 'How much?', right: [] }])
  })
  test('a file of an old spreadsheet, not in UTF-8, keeps its letters', () => {
    const bytes = Uint8Array.from('Frage;Dokument\nWie hoch für Übernachtung?;Sätze\n', (letter) => letter.charCodeAt(0))
    expect((readQuestionTable(bytes) as QuestionTable).given).toEqual([{ question: 'Wie hoch für Übernachtung?', right: [{ document: 'Sätze', text: null }] }])
  })
  test('a row with a mistake is named by its line, and the others come', () => {
    const table = read('question,document,text,right or wrong\nWhen?,times,,perhaps\n,,,\nHow much?,,80 euros,\nWho?,people,,right\n')
    expect(table.given.map(({ question }) => question)).toEqual(['Who?'])
    expect(table.lines).toEqual([5])
    expect(table.problems).toEqual([{ line: 2, why: 'not_right_or_wrong', document: 'times' }, { line: 4, why: 'no_document', document: null }])
  })
  test('a sign that a spreadsheet would calculate is the text that it was', () => {
    expect(read(`question,document\n'=SUM(A1),limits\n'quoted',limits\n`).given.map(({ question }) => question)).toEqual(['=SUM(A1)', `'quoted'`])
  })
  test.each([
    ['nothing', ''], ['a table without the column', 'name,answer\na,b\n'], ['a head alone', 'question,document\n'], ['a picture', '\u0089PNG\r\n\u001a\n\u0000\u0000\u0000'],
  ])('%s is no table, and a sentence says so', (_, text) => {
    expect(readQuestionTable(Uint8Array.from(text, (letter) => letter.charCodeAt(0)))).toMatch(/^[A-Z].*\.$/s)
  })
  test('more than 5,000 rows are too many', () => {
    const rows = (count: number) => `question\n${Array.from({ length: count }, (_, at) => `How ${at}?`).join('\n')}\n`
    expect(read(rows(5_000)).given).toHaveLength(5_000)
    expect(readQuestionTable(new TextEncoder().encode(rows(5_001)))).toBe('The table has more than 5,000 rows. Bring it in several parts.')
  })
})

const at = new Date('2026-12-28T10:00:00Z')
const known = (question: string, marks: QuestionView['marks'] = []): QuestionView => ({ id: question, question, state: 'known', from: 'hand', madeBy: { kind: 'person', id: 'mia' }, madeAt: at, changedAt: at, marks }) as QuestionView
const mark = (more: Partial<QuestionView['marks'][number]>): QuestionView['marks'][number] => ({ name: 'limits', title: 'Limits', place: '', passage: null, isRight: true, isHidden: false, ...more })

describe('what somebody takes away', () => {
  const all = [known('How "much"?', [mark({ passage: 'The refund is 80 euros;\nno more, never.' }), mark({ name: 'old', passage: 'Nothing.', isRight: false })]), known('=1+1'), known('Who?', [mark({ isHidden: true })])]

  test('has the sign of the region, whatever the language, and comes back all the same', () => {
    const english = questionTable(all, 'en', 'semicolon')
    expect(written(english)).toStartWith('\uFEFFQuestion;Document;Text;Right or wrong\r\n')
    expect(readQuestionTable(english)).toEqual(readQuestionTable(questionTable(all, 'en')))
    expect(written(questionTable(all, 'de', 'comma'))).toStartWith('\uFEFFFrage,Dokument,Textstelle,Richtig oder falsch\r\n')
  })
  test.each(['en', 'de'] as const)('comes back as it was (%s)', (language) => {
    const bytes = questionTable(all, language)
    expect(written(bytes)).toStartWith(language === 'en' ? '\uFEFFQuestion,Document,Text,Right or wrong\r\n' : '\uFEFFFrage;Dokument;Textstelle;Richtig oder falsch\r\n')
    expect((readQuestionTable(bytes) as QuestionTable).given).toEqual([
      { question: 'How "much"?', right: [{ document: 'limits', text: 'The refund is 80 euros;\nno more, never.' }] }, { question: 'How "much"?', right: [{ document: 'old', text: 'Nothing.', isWrong: true }] },
      { question: '=1+1', right: [] }, { question: 'Who?', right: [{ document: 'limits', text: null }] },
    ])
    expect((readQuestionTable(bytes) as QuestionTable).problems).toEqual([])
  })

  test('a measurement has a row for each question in each of the settings, and a text that begins like a formula is not calculated', () => {
    const own = { place: 1, wrongPlace: 3, why: null, lacks: null, ms: 1_204, found: [{ name: 'limits', title: 'Limits', part: 2, score: 0.83, is: 'right' as const }, { name: null, title: null, part: 1, score: 0.41, is: null }] }
    const ways = [{ tries: null }, { tries: { by: 'words', meaning: 0.7 } }] as MeasurementView['ways']
    const questions: MeasuredQuestion[] = [
      { id: 'a', question: '=How much?', right: [{ name: 'limits', title: 'Limits' }], ways: [own, { ...own, place: 6, wrongPlace: null, lacks: 'meaning: away', found: [] }] },
      { id: 'b', question: 'Who?', right: [], ways: [{ ...own, place: null, wrongPlace: null, why: 'not_marked', found: [] }, null] },
    ]
    expect(lines(measuredTable({ ways }, questions, 'en'))).toEqual([
      'Question,Right documents,Settings,Counts,Why it does not count,Place of the right part,Among the first 5,Place of a wrong part,What was missing,Milliseconds,Found 1,Found 2,Found 3,Found 4,Found 5',
      `'=How much?,limits,as the knowledge base,yes,,1,yes,3,,1204,"limits, part 2, 0.83, right","(deleted), part 1, 0.41",,,`,
      `'=How much?,limits,"by=words, meaning=0.7",yes,,6,no,,meaning: away,1204,,,,,`,
      'Who?,,as the knowledge base,no,nobody has marked a right part,,no,,,1204,,,,,',
    ])
    const german = lines(measuredTable({ ways }, questions, 'de'))
    expect(german[1]).toBe(`'=How much?;limits;wie die Wissensbasis;ja;;1;ja;3;;1204;limits, Stelle 2, 0.83, richtig;(gelöscht), Stelle 1, 0.41;;;`)
    expect(new Set(german.map((line) => line.split(';').length))).toEqual(new Set([15]))
  })
  test('settings are said by their names, and conditions as they are', () => {
    expect(settingsText({ by: 'words', where: [{ field: 'country', is: 'one_of', values: ['AT'], today: false, orEmpty: false }] })).toBe('by=words, where=[{"field":"country","is":"one_of","values":["AT"],"today":false,"orEmpty":false}]')
  })
})
