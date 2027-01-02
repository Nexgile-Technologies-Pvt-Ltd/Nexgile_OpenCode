/** "And ordered nothing in the last 180 days" came as those who had ordered something before (#2481). */
import { expect, test } from 'bun:test'
import { askableOf, checkQuestion } from '@nexgile/agent-spec/asked'
import { link, number, object } from '../../../../../../packages/agent-spec/src/meanings/across/__tests__/company.ts'
import { noneLeftOut } from '../none-of-it.ts'

type Field = Parameters<typeof object>[3][string]
const code = { type: 'string', agents_may: ['show', 'group', 'join'] } as Field
const day = { type: 'string', format: 'date', agents_may: ['show', 'group'] } as Field
const flag = { type: 'boolean', agents_may: ['show', 'group'] } as Field
const objects = {
  bill: { ...object('bill', 'erp', ['no'], { no: code, buyer: code, net: { type: 'integer', agents_may: ['show', 'add_up'] } as Field, state: code, sent_on: day, paid_on: day }), title: 'Bill' },
  buyer: object('buyer', 'erp', ['id'], { id: code, town: code, is_test: flag, is_key: flag, left_at: day }),
  deal: object('deal', 'erp', ['no'], { no: code, buyer: code, begins_on: day, ends_on: day }),
}
const askable = askableOf({ objects, links: { a: link('a', 'bill', 'buyer', 'buyer', 'id'), b: link('b', 'deal', 'buyer', 'buyer', 'id') }, matches: {}, examples: {}, things: {},
  numbers: Object.fromEntries(([['turnover', 'sum(net)', 'state != "X"', 'Turnover'], ['bills', 'count()', 'state != "X"', 'Bills'], ['open', 'count()', 'state != "X" and is_missing(paid_on)', 'Open bills']] as const)
    .map(([id, formula, where, title]) => [id, { ...number(id, { object: 'bill', formula, where, day: 'bill.sent_on' }), title }])),
} as never, Object.keys(objects), () => true, ['sales'], { things: [], connections: ['erp'] })
function left(asking: string, query: string) {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 500, overLines: 1_000 })
  if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
  return noneLeftOut(asking, query, found.question, askable)
}
const NOTHING = 'How many buyers with a running deal have ordered nothing since July 2026?'
const RUNS = "EXISTS (SELECT 1 FROM deal d WHERE d.buyer = b.id AND d.begins_on <= '2026-12-31' AND (d.ends_on IS NULL OR d.ends_on >= '2026-12-31'))"
const of = (more: string) => `SELECT count(*) AS n FROM buyer b WHERE NOT b.is_test AND ${RUNS} AND ${more}`

test.each([
  // what every good query leaves out says nothing of it: test buyers, those that left, cancelled bills, and a deal without an end runs
  [of("EXISTS (SELECT 1 FROM bill o WHERE o.buyer = b.id AND o.state <> 'X' AND o.sent_on < '2026-07-01')")],
  [of("b.left_at IS NULL AND EXISTS (SELECT 1 FROM bill o WHERE o.buyer = b.id AND NOT (o.state = 'X') AND o.sent_on < '2026-07-01')")],
  [of('b.is_key')],
  [of('b.is_key').replace('d.ends_on IS NULL', 'is_missing(d.ends_on)')],
  [of('EXISTS (SELECT 1 FROM bill o WHERE o.buyer = b.id AND NOT is_missing(o.paid_on))')],
  ["SELECT count(DISTINCT buyer) AS n FROM bill WHERE state != 'X' AND sent_on < '2026-07-01'"],
  ['SELECT bills FROM bill'],
])('nothing says "nothing": %s', (query) => { expect(left(NOTHING, query)).toBe('nothing') })

test.each([
  [of("NOT EXISTS (SELECT 1 FROM bill o WHERE o.buyer = b.id AND o.sent_on >= '2026-07-01')")],
  ["SELECT count(*) AS n FROM buyer WHERE id NOT IN (SELECT buyer FROM bill WHERE sent_on >= '2026-07-01')"],
  ['SELECT count(*) AS n FROM buyer b LEFT JOIN bill o ON o.buyer = b.id WHERE o.no IS NULL'],
  ["SELECT b.id, count(o.no) AS n FROM buyer b LEFT JOIN bill o ON o.buyer = b.id GROUP BY b.id HAVING count(o.no) = 0"],
  ["SELECT b.id, count(o.no) AS n FROM buyer b LEFT JOIN bill o ON o.buyer = b.id GROUP BY b.id HAVING count(o.no) < 1"],
  ["SELECT buyer, max(sent_on) AS last_one FROM bill GROUP BY buyer HAVING max(sent_on) < '2026-07-01'"],
  // each of them never paid one of its bills
  [of('EXISTS (SELECT 1 FROM bill o WHERE o.buyer = b.id AND o.paid_on IS NULL)')],
  [of('EXISTS (SELECT 1 FROM bill o WHERE o.buyer = b.id AND is_missing(o.paid_on))')],
  [of('NOT b.is_key')],
  [of('b.is_key = false')],
  // the number of the company says it
  ['SELECT open FROM bill'],
])('something says it: %s', (query) => { expect(left(NOTHING, query)).toBeNull() })

test('hears it in each language, and not where nothing is asked for that is not there', () => {
  const query = of("EXISTS (SELECT 1 FROM bill o WHERE o.buyer = b.id AND o.sent_on < '2026-07-01')")
  for (const [asking, said] of [
    ['How many buyers never ordered?', 'never'], ['Wie viele Kunden haben seit Juli nichts bestellt?', 'nichts'], ['Wie viele Kunden haben noch nie bestellt?', 'nie'], ["Combien de clients n'ont rien commandé depuis juillet ?", 'rien'],
    ["Combien de clients n'ont jamais commandé ?", 'jamais'], ['¿Cuántos clientes no han comprado nada desde julio?', 'nada'], ['¿Cuántos clientes nunca compraron?', 'nunca'], ['Quanti clienti non hanno ordinato niente da luglio?', 'niente'],
    ['Quanti clienti non hanno mai ordinato?', 'mai'], ['Clienti che non ci hanno mai comprato niente', 'mai'], ['Quantos clientes nunca compraram?', 'nunca'], ['7月から何も注文していない顧客は何社？', '何も'], ['从未下单的客户有多少？', '从未'], ['7월 이후 아무것도 주문하지 않은 고객은 몇 곳인가요?', '아무것도'],
    ['कितने ग्राहकों ने कभी नहीं खरीदा?', 'कभी नहीं'], ['كم عميلا لم يطلب أي شيء؟', 'أي شيء'],
  ] as const) expect([asking, left(asking, query)]).toEqual([asking, said])
  // a state can say "not paid", "never missed" says that there is one each time, and a name holds such a word
  for (const asking of ['How many buyers ordered before July?', 'How many bills are not paid?', 'How many buyers never missed a month?', 'Combien de personnes ont commandé ?', 'How many buyers are in Nevers?', 'Wie viele Kunden haben im Mai 2026 bestellt?', 'Combien de clients ont commandé en mai ?', 'Kunden mit Auftrag im Mai', 'Turnover in May', 'Umsatz der Niederlassung', '']) expect([asking, left(asking, query)]).toEqual([asking, null])
})
test('takes no time over a long question', () => {
  const from = performance.now()
  left(`${'never nothing '.repeat(20_000)}`, of('b.is_key'))
  expect(performance.now() - from).toBeLessThan(500)
})
