/** A file of a package has the exchange rate of each invoice in its row (#2215): the questions of `rate-tests.ts` have the answers of the amounts in euros. */
import { expect, test } from 'bun:test'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { IN_EUROS, nearly, RATE_COLUMNS, RATE_QUESTIONS, RATED, rateFields } from '../../ontology-checks/__tests__/rate-tests.ts'
import { type AnswerTable, answerOf } from '../answer.ts'

const TODAY = '2027-01-01'
const objects = { rated: { title: 'Rated', table: 'rated.csv', key: ['row_no'], fields: rateFields((name) => name), questions: { connection: 'c', time_zone: 'UTC', rows: [{ who: 'all', all: true }] } } }
const askable = askableOf({ objects, links: {}, numbers: {}, examples: {} } as never, ['rated'], () => true)
const rows = RATED.map((row, at) => ({ row_no: at, bound: '9.50', ...Object.fromEntries(RATE_COLUMNS.map((name, index) => [name, row[index]!])) }))
const table: AnswerTable = { fields: askable.tables[0]!.fields, rows, zone: 'UTC', seen: null }
function ask(question: string): unknown[][] {
  const found = checkQuestion(question, askable, { today: TODAY, limit: 1000 })
  if (!found.ok) throw new Error(`${question}: ${found.problems[0]!.message}`)
  return nearly(answerOf(found.question, () => table, { today: TODAY }))
}

test.each(Object.keys(IN_EUROS) as Array<keyof typeof IN_EUROS>)('over a file, %s has the answers of the amounts in euros', (way) => {
  for (const question of RATE_QUESTIONS) {
    // one line has no rate in ten-thousandths
    const only = way === 'whole' ? question.replace(/ from rated( where)?/, (_, where) => ` from rated where row_no < 15${where ? ' and' : ''}`) : question
    expect([only, way, ask(only.replaceAll('§', IN_EUROS[way]))]).toEqual([only, way, ask(only.replaceAll('§', 'euros'))])
  }
})
test('into the currency of each company code, and the rate alone is what stands there', () => {
  for (const question of ['select home, sum(§) as total from rated group by home order by home', "select sum(§) as total from rated where home = 'CHF'"]) expect([question, ask(question.replaceAll('§', 'net * to_home'))]).toEqual([question, ask(question.replaceAll('§', 'in_home'))])
  expect(ask('select count(*) as n from rated where kurs = 0')).toEqual([['3']])
})
