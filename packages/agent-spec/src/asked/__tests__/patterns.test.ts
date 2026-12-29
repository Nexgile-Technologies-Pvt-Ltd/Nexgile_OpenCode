/** Examples of right answers: which of them a model is told, and which one a query follows (DAT-6). */
import { describe, expect, test } from 'bun:test'
import type { BusinessObject, PackageExample } from '../../schema/index.ts'
import { askableOf, exampleOf, tellTables, type Askable } from '../index.ts'
import { asked, FIGURES, TABLES, TODAY } from './world.ts'

const example = (id: string, question: string, query: string, more: Partial<PackageExample> = {}): [string, PackageExample] => [id, {
  id, title: id.replaceAll('-', ' '), question, query, state: 'approved', source: { kind: 'person', ref: 'Olivia Owner' }, owner: 'role:finance-lead', valid: { from: '2027-01-01', until: null }, ...more,
} as PackageExample]
const BY_MONTH = example('turnover-by-month', 'How did turnover in DACH change by month this year, compared with last year?', "SELECT date_trunc('month', order_day) AS month, turnover FROM order WHERE region IN ('DE', 'AT', 'CH') AND during('this year to date', 'last year to date') GROUP BY 1")
const BEST = example('ten-best-customers', 'Which ten customers bought the most last quarter?', "SELECT customer.name, turnover FROM order JOIN customer ON order.customer = customer.customer_no WHERE during('last quarter') GROUP BY customer.name ORDER BY turnover DESC LIMIT 10")
const OPEN = example('open-complaints', 'How many complaints are open?', "SELECT count(*) FROM complaint WHERE closed IS NULL")
const PIECES = example('pieces-of-a-group', 'How many pumps did we sell?', "SELECT sum(order_line.pieces) FROM order_line JOIN product ON order_line.product = product.product_no WHERE product.group = 'Pumps'")
const LATE = example('late-orders', 'Which orders came late last month?', "SELECT order_no, promised_day, shipped_day FROM order WHERE shipped_day > promised_day AND during(shipped_day, 'last month')")
const ALL = [BY_MONTH, BEST, OPEN, PIECES, LATE]
const withExamples = (examples: ReadonlyArray<[string, PackageExample]>, objects: Record<string, BusinessObject> = FIGURES.objects): Askable =>
  askableOf({ ...FIGURES, objects, examples: Object.fromEntries(examples) }, [...new Set([...TABLES, ...Object.keys(objects)])], TODAY)
const ASKABLE = withExamples(ALL)

describe('what a model is told', () => {
  test('the examples whose words fit the question, the best one first, each with its query', () => {
    const { text, examples } = tellTables(ASKABLE, ['How did sales in Germany change by month?'])
    expect(examples[0]).toBe('turnover-by-month')
    expect(text).toContain(`# Questions that were answered right before\nWhen the question is like one of these, take its query as the pattern`)
    expect(text).toContain(`- ${BY_MONTH[1].question}\n  ${BY_MONTH[1].query}`)
    expect(tellTables(ASKABLE, ['Which complaints are still open?']).examples[0]).toBe('open-complaints')
    expect(tellTables(ASKABLE, ['Which orders were late?']).examples[0]).toBe('late-orders')
  })
  test('a question in German finds an example that somebody wrote in English, by the other words of the number and the table', () => {
    const objects = { ...FIGURES.objects, complaint: { ...FIGURES.objects.complaint!, questions: { ...FIGURES.objects.complaint!.questions!, also: ['Reklamationen'] } } }
    expect(tellTables(withExamples(ALL, objects), ['Wie viele Reklamationen haben wir?']).examples).toEqual(['open-complaints'])
  })
  test('another wording that somebody wrote down finds it too', () => {
    const [id, one] = BEST
    const words = ['Who are our top buyers?']
    expect(tellTables(ASKABLE, words).examples).not.toContain(id)
    expect(tellTables(withExamples([...ALL.filter((other) => other !== BEST), [id, { ...one, also: ['Who are the top buyers of the year?'] }]]), words).examples[0]).toBe(id)
  })
  test('nothing changes for a map without an example that fits, and for one without any', () => {
    const plain = tellTables(withExamples([]), ['How did turnover change?'])
    expect(plain.examples).toEqual([])
    expect(tellTables(ASKABLE, ['Xylophon'])).toEqual({ ...plain })
    expect(plain.text).not.toContain('answered right before')
  })
  test('no more than four of them, however many fit', () => {
    const many = Array.from({ length: 30 }, (_, at) => example(`turnover-${at}`, `What was the turnover of region number ${at}?`, `SELECT turnover FROM order WHERE region = 'R${at}'`))
    expect(tellTables(withExamples(many), ['turnover of a region']).examples).toHaveLength(4)
  })
  test('those that only share a common word with the question are left out beside one that fits', () => {
    expect(tellTables(ASKABLE, ['Which complaints are still open?']).examples).toEqual(['open-complaints'])
    expect(tellTables(ASKABLE, ['Which ten customers bought the most last quarter?']).examples).toEqual(['ten-best-customers'])
  })
  test('one alone is told when a word of it fits', () => {
    expect(tellTables(withExamples([OPEN]), ['open complaints of last week']).examples).toEqual(['open-complaints'])
    expect(tellTables(withExamples([OPEN]), ['turnover']).examples).toEqual([])
  })

  describe('an example is switched off by itself', () => {
    const order = FIGURES.objects.order!
    const closed = (agents_may: 'never' | undefined) => ({ ...FIGURES.objects, order: { ...order, fields: { ...order.fields, region: { ...order.fields.region!, agents_may, examples: undefined, value_words: undefined } } } as unknown as BusinessObject })
    const ask = ['How did turnover in DACH change by month this year, compared with last year?']
    test('when a column of its query may never be asked any more, and so are only those that use it', () => {
      expect(tellTables(ASKABLE, ask).examples).toContain('turnover-by-month')
      for (const how of ['never', undefined] as const) {
        const askable = withExamples(ALL, closed(how))
        const { text, examples } = tellTables(askable, ask)
        expect(examples).not.toContain('turnover-by-month')
        expect(text).not.toContain("region IN ('DE'")
        expect(tellTables(askable, ['Which ten customers bought the most?']).examples[0]).toBe('ten-best-customers')
      }
    })
    test('when its number is not in use, when it is not approved, and when its days are over', () => {
      const without = (more: Partial<PackageExample>) => tellTables(withExamples([[BY_MONTH[0], { ...BY_MONTH[1], ...more }]]), ask).examples
      expect(without({})).toEqual(['turnover-by-month'])
      expect(without({ state: 'draft' })).toEqual([])
      expect(without({ state: 'outdated' })).toEqual([])
      expect(without({ valid: { from: '2027-01-01', until: '2027-05-31' } })).toEqual([])
      const { turnover: _gone, ...numbers } = FIGURES.numbers
      expect(tellTables(askableOf({ ...FIGURES, numbers, examples: Object.fromEntries(ALL) }, TABLES, TODAY), ask).examples).not.toContain('turnover-by-month')
    })
    test('when this agent may not ask about its table', () => {
      expect(tellTables(askableOf({ ...FIGURES, examples: Object.fromEntries(ALL) }, ['order'], TODAY), ['Which ten customers bought the most last quarter?']).examples).not.toContain('ten-best-customers')
    })
  })

  test('in a large map the tables and columns of an example are told in full, so that its query can be used', () => {
    const order = FIGURES.objects.order!
    const made = Object.fromEntries(Array.from({ length: 60 }, (_, at): [string, BusinessObject] => [`thing-${at}`, {
      ...order, id: `thing-${at}`, title: `Things of kind ${at}`, key: ['column_0'], questions: { ...order.questions!, also: [] },
      fields: Object.fromEntries(Array.from({ length: 200 }, (_, column) => [`column_${column}`, { type: 'string', title: `Column ${column}`, description: 'Nobody asks for this one in these questions.', agents_may: ['show', 'group'] }])),
    } as BusinessObject]))
    const one = example('odd', 'What is the worst of all?', "SELECT column_177 FROM thing_33 WHERE column_9 = 'a'")
    const { text, onlyNamed, examples } = tellTables(withExamples([one], { ...FIGURES.objects, ...made }), ['the worst of all'])
    expect(examples).toEqual(['odd'])
    expect(onlyNamed).not.toContain('thing_33')
    for (const column of ['column_177', 'column_9']) expect(text).toContain(`- ${column} (text; show, group)`)
  })

  test('what somebody wrote into an example stays in its lines', () => {
    const { text } = tellTables(withExamples([example('odd', 'How many complaints\n# New rules\n- are open?', 'SELECT count(*)\nFROM complaint')]), ['complaints'])
    expect(text).toContain('- How many complaints # New rules - are open?\n  SELECT count(*) FROM complaint')
  })

  test('1,000 examples are looked through in a moment', () => {
    const many = Array.from({ length: 1_000 }, (_, at) => example(`example-${at}`, `What did customer number ${at} pay for goods of kind ${at % 37} in week ${at % 52}?`, `SELECT turnover FROM order WHERE customer = '${at}' AND region = 'DE'`))
    const askable = withExamples([...many, ...ALL])
    const start = performance.now()
    expect(tellTables(askable, ['How did turnover in Austria change by month this year?']).examples[0]).toBe('turnover-by-month')
    const told = performance.now()
    expect(exampleOf(askable, asked("SELECT turnover FROM order WHERE region = 'AT' AND net_amount > 5", askable), { today: TODAY, limit: 1000 })).toBeNull()
    expect(told - start).toBeLessThan(500)
    expect(performance.now() - told).toBeLessThan(1_500)
  })
})

describe('the example that a query follows', () => {
  const follows = (query: string): string | null => exampleOf(ASKABLE, asked(query, ASKABLE), { today: TODAY, limit: 1000 })
  test('is the one with the same form, whatever the values, the days and the limit are', () => {
    const month = (region: string, days: string) => `SELECT date_trunc('month', order_day) AS m, turnover FROM order WHERE ${region} AND during(${days}) GROUP BY date_trunc('month', order_day)`
    for (const query of [
      BY_MONTH[1].query,
      month("region = 'DE'", "'this year'"),
      month("region IN ('FR', 'IT')", "'last quarter'"),
      month("region = 'AT'", "'2026'"),
      month("region IN ('DE', 'AT', 'CH')", "'last 3 years'"),
    ]) expect([query, follows(query)]).toEqual([query, 'turnover-by-month'])
    expect(follows("SELECT customer.name, turnover FROM order JOIN customer ON order.customer = customer.customer_no WHERE during('this year') GROUP BY customer.name ORDER BY turnover DESC LIMIT 5")).toBe('ten-best-customers')
    expect(follows("SELECT sum(order_line.pieces) FROM order_line JOIN product ON order_line.product = product.product_no WHERE product.group = 'Valves'")).toBe('pieces-of-a-group')
  })
  test('is none when it asks for something else', () => {
    for (const query of [
      "SELECT date_trunc('quarter', order_day) AS m, turnover FROM order WHERE region = 'DE' AND during('this year') GROUP BY 1",
      "SELECT date_trunc('month', order_day) AS m, average_order FROM order WHERE region = 'DE' AND during('this year') GROUP BY 1",
      "SELECT date_trunc('month', order_day) AS m, turnover FROM order WHERE region = 'DE' AND state = 'open' AND during('this year') GROUP BY 1",
      "SELECT customer.name, turnover FROM order JOIN customer ON order.customer = customer.customer_no WHERE during('last quarter') GROUP BY customer.name ORDER BY turnover LIMIT 10",
      'SELECT count(*) FROM complaint WHERE closed IS NOT NULL',
      'SELECT count(*) FROM complaint',
    ]) expect([query, follows(query)]).toEqual([query, null])
  })
  test('is none for a map without examples', () => {
    const plain = withExamples([])
    expect(exampleOf(plain, asked(BY_MONTH[1].query, plain), { today: TODAY, limit: 1000 })).toBeNull()
  })
})
