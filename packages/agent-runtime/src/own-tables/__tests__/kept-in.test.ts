/** A file of a package has its amounts in cents, in thousands or in the smallest coin of each currency (#2215): the questions of `kept-in-tests.ts` have the answers of the amounts themselves. */
import { expect, test } from 'bun:test'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { AMOUNT_QUESTIONS, AMOUNTS, COIN_QUESTIONS, movedBy, PLACES } from '../../ontology-checks/__tests__/kept-in-tests.ts'
import { type AnswerTable, answerOf } from '../answer.ts'

const TODAY = '2027-01-01'
const amount = (more: object = {}) => ({ type: 'string', format: 'decimal', nullable: true, agents_may: ['show', 'group', 'add_up'], ...more })
const fields = {
  row_no: { type: 'integer', agents_may: ['show', 'group', 'join'] }, currency: { type: 'string', agents_may: ['show', 'group'] }, bound: amount(), real: amount(), paid: amount({ currency_field: 'currency' }),
  cents: amount({ kept_in: 'hundredths' }), thousands: amount({ kept_in: 'thousands' }), micros: amount({ kept_in: 'millionths' }), coins: amount({ kept_in: 'minor_units', currency_field: 'currency' }),
}
const askable = askableOf({ objects: { kept: { title: 'Kept', table: 'kept.csv', key: ['row_no'], fields, questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } } }, links: {}, numbers: {}, examples: {} } as never, ['kept'], () => true)
const rows = AMOUNTS.map(([of, currency], at) => {
  const by = (places: number): string | null => (of === null ? null : movedBy(of, places))
  return { row_no: at, currency, bound: '99.99', real: of, paid: of, cents: by(2), thousands: by(-3), micros: by(6), coins: by(PLACES[currency]!) }
})
const table: AnswerTable = { fields: askable.tables[0]!.fields, rows, zone: 'UTC', seen: null }
function ask(question: string): Array<Array<string | null>> {
  const found = checkQuestion(question, askable, { today: TODAY, limit: 1000 })
  if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
  return answerOf(found.question, () => table, { today: TODAY }).map((line) => line.map((cell) => (cell !== null && /^-?\d+\.\d+$/.test(cell) ? String(Number(cell)) : cell)))
}

test('each answer over a file is the one of the amounts themselves', () => {
  for (const question of AMOUNT_QUESTIONS) for (const way of ['cents', 'thousands', 'micros']) expect([question, way, ask(question.replaceAll('§', way))]).toEqual([question, way, ask(question.replaceAll('§', 'real'))])
  for (const question of COIN_QUESTIONS.flatMap((one) => (one.includes('¤') ? ['EUR', 'JPY', 'KWD', 'eur'].map((currency) => one.replaceAll('¤', currency)) : [one]))) {
    expect([question, ask(question.replaceAll('§', 'coins'))]).toEqual([question, ask(question.replaceAll('§', 'paid'))])
  }
  expect(ask('select sum(thousands) as total from kept')).toEqual(ask('select sum(real) as total from kept'))
  expect(ask("select coins from kept where currency = 'KWD' order by row_no")[0]).toEqual(['2.5'])
})
