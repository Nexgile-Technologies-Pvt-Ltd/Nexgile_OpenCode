/** "The share of each class of machine in percent", "which class grew most": a number that only its lines can split, in the whole question of whoever asked (#2481). */
import { expect, test } from 'bun:test'
import { link, number, object, thing } from '../../meanings/across/__tests__/company.ts'
import { askableOf, checkQuestion } from '../index.ts'

type Field = Parameters<typeof object>[3][string]
const key = { type: 'string', agents_may: ['show', 'group', 'join'] } as Field
const code = { type: 'string', agents_may: ['show', 'group'] } as Field
const day = { type: 'string', format: 'date', agents_may: ['show', 'group'] } as Field
const net = { type: 'integer', agents_may: ['show', 'add_up'] } as Field

const objects = {
  bill: { ...object('bill', 'erp', ['no'], { no: key, buyer: key, branch: key, net, kind: code, cancelled: code, sent_on: day, paid_on: day }), title: 'Bill' },
  buyer: object('buyer', 'erp', ['id'], { id: key, grp: code, town: code }),
  branch: object('branch', 'erp', ['id'], { id: key, town: code }),
  line: object('line', 'erp', ['no', 'pos'], { no: key, pos: key, product: key, net }),
  product: object('product', 'erp', ['id'], { id: key, class: code, maker: key }),
  island: object('island', 'erp', ['id'], { id: key, name: code }),
}
const links = { a: link('a', 'line', 'no', 'bill', 'no'), b: link('b', 'line', 'product', 'product', 'id'), c: link('c', 'bill', 'buyer', 'buyer', 'id'), d: link('d', 'bill', 'branch', 'branch', 'id'), e: link('e', 'product', 'maker', 'buyer', 'id') }
const askable = (more: Record<string, unknown> = {}) => askableOf({ objects, links, things: { customer: thing('customer', { erp: { object: 'buyer', key: 'id' } }) }, matches: {}, examples: {},
  numbers: { turnover: { ...number('turnover', { thing: 'customer', formula: 'sum(bill.net, bill.kind != "G") - sum(bill.net, bill.kind == "G")', where: 'bill.cancelled == "N"', day: 'bill.sent_on', ...more } as never), object: undefined, title: 'Turnover' }, bills: number('bills', { object: 'bill', formula: 'count()' } as never) },
} as never, Object.keys(objects), () => true, ['sales'], { things: ['customer'], connections: ['erp'] })
/** The question that the refusal hands over. Null: it holds none with the words of the one that was asked. */
const handed = (query: string, more: Record<string, unknown> = {}, overLines: number | undefined = 1_000): string | null => {
  const options = { today: '2026-12-31', limit: 500, ...(overLines !== undefined && { overLines }) } as never
  const found = checkQuestion(query, askable(more), options)
  if (found.ok) throw new Error(`Nobody refused it: ${query}`)
  const whole = /Write (SELECT .*): that is "Turnover" by its lines\.( Its time stands in WHERE too, as in .*)?$/.exec(found.problems[0]!.message)?.[1] ?? null
  if (whole !== null) expect(checkQuestion(whole, askable(more), options)).toMatchObject({ ok: true })
  return whole
}
const sum = (only = '') => `sum(line.net) FILTER (WHERE bill.kind <> 'G'${only}) - sum(line.net) FILTER (WHERE bill.kind = 'G'${only})`
const FROM = 'FROM line JOIN bill ON line.no = bill.no JOIN product ON line.product = product.id'
const RULE = "WHERE bill.cancelled = 'N'"
const LONG = 'product JOIN line ON line.product = product.id JOIN bill ON line.no = bill.no'
const IN_2026 = "during(bill.sent_on, '2026')"

test.each([
  ['its time, its order and how many lines', "SELECT product.class, turnover FROM product WHERE during('2026') GROUP BY product.class ORDER BY turnover DESC LIMIT 5", `SELECT product.class, ${sum()} AS turnover ${FROM} ${RULE} AND ${IN_2026} GROUP BY product.class ORDER BY turnover DESC LIMIT 5`],
  ['a share of the whole', "SELECT product.class, 100 * turnover / sum(turnover) OVER () AS \"in %\" FROM product WHERE during('2026') GROUP BY product.class", `SELECT product.class, 100 * (${sum()}) / sum((${sum()})) OVER () AS "in %" ${FROM} ${RULE} AND ${IN_2026} GROUP BY product.class`],
  ['two years beside each other', "SELECT p.class, turnover FILTER (WHERE during('2026')) AS now, turnover FILTER (WHERE during('2025')) AS before FROM product p GROUP BY p.class",
    `SELECT product.class, ${sum(` AND ${IN_2026}`)} AS now, ${sum(" AND during(bill.sent_on, '2025')")} AS before ${FROM} ${RULE} GROUP BY product.class`],
  ['one of the classes', "SELECT 100 * turnover FILTER (WHERE product.class = 'A' OR (product.class = 'B')) / turnover AS share FROM product WHERE during('2026')", `SELECT 100 * (${sum(" AND (product.class = 'A' OR (product.class = 'B'))")}) / (${sum()}) AS share ${FROM} ${RULE} AND ${IN_2026}`],
  ['each quarter', "SELECT date_trunc('quarter') AS q, product.class, turnover FROM product WHERE during('2026') GROUP BY date_trunc('quarter'), product.class ORDER BY 1", `SELECT date_trunc('quarter', bill.sent_on) AS q, product.class, ${sum()} AS turnover ${FROM} ${RULE} AND ${IN_2026} GROUP BY date_trunc('quarter', bill.sent_on), product.class ORDER BY 1`],
  ['each month of the year', 'SELECT month() AS m, product.class, turnover FROM product GROUP BY 1, 2', `SELECT month(bill.sent_on) AS m, product.class, ${sum()} AS turnover ${FROM} ${RULE} GROUP BY 1, 2`],
  ['rules of its own, with OR', "SELECT product.class, turnover FROM product WHERE (product.class = 'A') OR (product.class IN ('B', 'C')) GROUP BY product.class", `SELECT product.class, ${sum()} AS turnover ${FROM} ${RULE} AND ((product.class = 'A') OR (product.class IN ('B', 'C'))) GROUP BY product.class`],
  ['lines that are chosen', 'SELECT product.class, turnover() AS t FROM product GROUP BY product.class HAVING t > 5 AND (turnover < 100)', `SELECT product.class, ${sum()} AS t ${FROM} ${RULE} GROUP BY product.class HAVING t > 5 AND ((${sum()}) < 100)`],
  ['the largest of each', "SELECT product.class, turnover FROM product GROUP BY product.class QUALIFY rank() OVER (ORDER BY turnover DESC) <= 2", `SELECT product.class, ${sum()} AS turnover ${FROM} ${RULE} GROUP BY product.class QUALIFY rank() OVER (ORDER BY turnover DESC) <= 2`],
  ['one more table', 'SELECT b.town, p.class, turnover FROM product p JOIN branch b ON 1 = 1 GROUP BY b.town, p.class', `SELECT branch.town, product.class, ${sum()} AS turnover ${FROM} JOIN branch ON bill.branch = branch.id ${RULE} GROUP BY branch.town, product.class`],
  ['a share where nothing may be zero', "SELECT product.class, round(100.0 * turnover FILTER (WHERE during('2026')) / nullif(turnover, 0), 1) AS share FROM product GROUP BY product.class", `SELECT product.class, round(100.0 * (${sum(` AND ${IN_2026}`)}) / nullif((${sum()}), 0), 1) AS share ${FROM} ${RULE} GROUP BY product.class`],
  ['the one that grew most', "SELECT p.class, 100 * (turnover FILTER (WHERE during('2026')) / turnover FILTER (WHERE during('2025')) - 1) AS growth FROM product p GROUP BY p.class ORDER BY growth DESC LIMIT 1",
    `SELECT product.class, 100 * ((${sum(` AND ${IN_2026}`)}) / (${sum(" AND during(bill.sent_on, '2025')")}) - 1) AS growth ${FROM} ${RULE} GROUP BY product.class ORDER BY growth DESC LIMIT 1`],
  ['rules, one of them in brackets', "SELECT product.class, turnover FROM product WHERE (product.class = 'A' OR product.class = 'B') AND product.maker = 'x' GROUP BY product.class", `SELECT product.class, ${sum()} AS turnover ${FROM} ${RULE} AND (product.class = 'A' OR product.class = 'B') AND product.maker = 'x' GROUP BY product.class`],
  ['a number that goes by its name alone', 'SELECT product.class, turnover FROM product GROUP BY product.class HAVING turnover > 5', `SELECT product.class, ${sum()} AS turnover ${FROM} ${RULE} GROUP BY product.class HAVING turnover > 5`],
  ['a bracket in a text, and a name with signs', `SELECT product.class AS "a""b", turnover FROM product WHERE ((product.class <> ')') AND (product.class <> '(')) GROUP BY product.class HAVING ((turnover > 5) AND (turnover < 9))`,
    `SELECT product.class AS "a""b", ${sum()} AS turnover ${FROM} ${RULE} AND ((product.class <> ')') AND (product.class <> '(')) GROUP BY product.class HAVING ((turnover > 5) AND (turnover < 9))`],
  ['its own day with its table', `SELECT product.class, turnover FROM ${LONG} WHERE bill.sent_on >= '2026-01-01' GROUP BY product.class`, `SELECT product.class, ${sum()} AS turnover ${FROM} ${RULE} AND bill.sent_on >= '2026-01-01' GROUP BY product.class`],
  ['tables of which nobody asks anything', `SELECT product.class, turnover FROM ${LONG} JOIN buyer ON bill.buyer = buyer.id GROUP BY product.class`, `SELECT product.class, ${sum()} AS turnover ${FROM} ${RULE} GROUP BY product.class`],
  ['a table that is only split by', 'SELECT product.class, turnover FROM product JOIN branch ON 1 = 1 GROUP BY product.class, branch.town', `SELECT product.class, ${sum()} AS turnover ${FROM} JOIN branch ON bill.branch = branch.id ${RULE} GROUP BY product.class, branch.town`],
  ['names out of the same line', "SELECT product.class AS c, turnover FILTER (WHERE during('2026')) AS now, turnover FILTER (WHERE during('2025')) AS before, 100 * (now - before) / before AS growth FROM product GROUP BY c ORDER BY growth DESC",
    `SELECT product.class AS c, ${sum(` AND ${IN_2026}`)} AS now, ${sum(" AND during(bill.sent_on, '2025')")} AS before, 100 * ((${sum(` AND ${IN_2026}`)}) - (${sum(" AND during(bill.sent_on, '2025')")})) / (${sum(" AND during(bill.sent_on, '2025')")}) AS growth ${FROM} ${RULE} GROUP BY product.class ORDER BY growth DESC`],
  ['a name of the line that is a column of the rows too', "SELECT product.class AS maker, turnover FROM product WHERE maker = 'x' GROUP BY product.class", `SELECT product.class AS maker, ${sum()} AS turnover ${FROM} ${RULE} AND maker = 'x' GROUP BY product.class`],
  ['a sum around it', "SELECT product.class, sum(turnover) AS t, sum(turnover FILTER (WHERE during('2026'))) AS u FROM product GROUP BY product.class", `SELECT product.class, ${sum()} AS t, ${sum(` AND ${IN_2026}`)} AS u ${FROM} ${RULE} GROUP BY product.class`],
  ['a condition in front of OVER', "SELECT product.class, 100 * sum(turnover) FILTER (WHERE during('2026')) / sum(turnover) FILTER (WHERE during('2026')) OVER () AS share FROM product GROUP BY product.class",
    `SELECT product.class, 100 * (${sum(` AND ${IN_2026}`)}) / sum((${sum(` AND ${IN_2026}`)}))  OVER () AS share ${FROM} ${RULE} GROUP BY product.class`],
  ['the quarter of the number', "SELECT date_trunc('quarter', turnover) AS q, product.class, turnover FROM product WHERE during('2026') GROUP BY date_trunc('quarter', turnover), product.class", `SELECT date_trunc('quarter', bill.sent_on) AS q, product.class, ${sum()} AS turnover ${FROM} ${RULE} AND ${IN_2026} GROUP BY date_trunc('quarter', bill.sent_on), product.class`],
  ['the month of the number', 'SELECT month(turnover) AS m, product.class, turnover FROM product GROUP BY 1, 2', `SELECT month(bill.sent_on) AS m, product.class, ${sum()} AS turnover ${FROM} ${RULE} GROUP BY 1, 2`],
] as const)('%s', (_, query, whole) => { expect(handed(query)).toBe(whole) })
test('without a line for each class only the lines of one of them are added up', () => {
  expect(handed("SELECT turnover FROM product WHERE product.class = 'A' AND during('2026')")).toBe(`SELECT ${sum()} AS turnover ${FROM} ${RULE} AND product.class = 'A' AND ${IN_2026}`)
})
test('names without their table, and brackets inside of a text', () => {
  expect(handed("SELECT class, turnover FROM product WHERE class <> 'A)((' AND ((class <> '''') ) GROUP BY class")).toBe(`SELECT class, ${sum()} AS turnover ${FROM} ${RULE} AND class <> 'A)((' AND ((class <> '''') ) GROUP BY class`)
})
test('the sentence about its time stays where the question says none', () => {
  const said = (query: string) => { const found = checkQuestion(query, askable(), { today: '2026-12-31', limit: 500, overLines: 1_000 } as never); return found.ok ? '' : found.problems[0]!.message }
  expect(said('SELECT product.class, turnover FROM product GROUP BY product.class')).toEndWith("that is \"Turnover\" by its lines. Its time stands in WHERE too, as in during(bill.sent_on, '2026').")
  expect(said("SELECT product.class, turnover FROM product WHERE during('2026') GROUP BY product.class")).toEndWith('that is "Turnover" by its lines.')
})
test('what cannot be said in its own words is told as before, and never as another number', () => {
  const BY = 'GROUP BY product.class'
  const plain = (by = BY, only = RULE, from = FROM) => `SELECT product.class, ${sum()} ${from} ${only} ${by}`
  const SAME: Array<[string, string, string, Record<string, unknown>?]> = [
    ['the day of another meaning', `SELECT product.class, turnover FROM product JOIN bill ON 1 = 1 WHERE during(bill.paid_on, '2026') ${BY}`, plain()],
    ['the same without its table', `SELECT product.class, turnover FROM product JOIN bill ON 1 = 1 WHERE paid_on > '2026-01-01' ${BY}`, plain()],
    ['the same behind FILTER', `SELECT product.class, turnover FILTER (WHERE bill.paid_on >= '2026-01-01') AS t FROM ${LONG} ${BY}`, plain()],
    ['classes without any', `SELECT product.class, turnover FROM product LEFT JOIN line ON line.product = product.id ${BY}`, plain()],
    ['out of its lines', `SELECT avg(t) FROM (SELECT product.class, turnover AS t FROM product ${BY})`, plain()],
    ['another number beside it', `SELECT product.class, turnover, bills FROM product ${BY}`, plain()],
    ['another link to the same table', `SELECT product.class, buyer.town, turnover FROM product JOIN buyer ON product.maker = buyer.id ${BY}, buyer.town`, plain()],
    ['the same where the number needs that table too', `SELECT product.class, buyer.town, turnover FROM product JOIN buyer ON product.maker = buyer.id ${BY}, buyer.town`, plain(BY, "WHERE buyer.grp = 'A'", `${FROM} JOIN buyer ON bill.buyer = buyer.id`), { where: 'buyer.grp == "A"' }],
  ]
  for (const [why, query, whole, more] of SAME) expect([why, handed(query, more)]).toEqual([why, whole])
})
test('what was wrong in another way is told first', () => {
  const said = (query: string, more?: Record<string, unknown>) => { const found = checkQuestion(query, askable(more), { today: '2026-12-31', limit: 500, overLines: 1_000 } as never); return found.ok ? '' : found.problems[0]!.message }
  expect(said('SELECT product.class, turnover FROM product WHERE EXISTS (SELECT 1 FROM line WHERE line.product = product.id) GROUP BY product.class')).not.toContain('Write SELECT')
  expect(said("SELECT product.class, turnover FILTER (WHERE during('2026')) AS t FROM product GROUP BY product.class", { day: undefined })).not.toContain('Write SELECT')
  expect(said('SELECT product.class, island.name, turnover FROM product JOIN island ON 1 = 1 GROUP BY product.class, island.name')).not.toContain('Write SELECT')
})
