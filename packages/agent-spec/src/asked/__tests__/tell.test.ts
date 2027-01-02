/** What a model reads of a map before it writes a query. */
import { describe, expect, test } from 'bun:test'
import type { BusinessObject, PackageNumber } from '../../schema/index.ts'
import { askableOf, checkQuestion, MOST_TOLD, QUERY_RULES, tellNamed, tellTables, type Askable } from '../index.ts'
import { isWordFor } from '../words.ts'
import { ASKABLE, FIGURES, said, TABLES, TODAY } from './world.ts'

const COLUMNS = Array.from({ length: 40 }, (_, at) => `column_${at}`)
/** Sixty tables of forty columns, among them the six of the example. */
function large(more: Record<string, Partial<BusinessObject>> = {}): Askable {
  const order = FIGURES.objects.order!
  const made = Object.fromEntries(Array.from({ length: 54 }, (_, at): [string, BusinessObject] => [`thing-${at}`, {
    ...order, id: `thing-${at}`, title: `Things of kind ${at}`, description: 'Something else that the company writes down.', key: ['column_0'], questions: { ...order.questions!, also: [] },
    fields: Object.fromEntries(COLUMNS.map((name) => [name, { type: 'string', title: `Column ${name.slice(7)}`, description: 'Nobody asks for this one in these questions.', agents_may: ['show', 'group'] }])),
  } as BusinessObject]))
  const objects = { ...FIGURES.objects, ...made, ...more } as Record<string, BusinessObject>
  return askableOf({ ...FIGURES, objects }, [...TABLES, ...Object.keys(made), ...Object.keys(more)], TODAY)
}

describe('what a model is told', () => {
  const all = tellTables(ASKABLE, ['How did turnover change?'])
  test('a small map in full, with the names, the kinds, the rights, the words and the links', () => {
    expect(all.onlyNamed).toEqual([])
    for (const name of TABLES) expect(all.text).toContain(`## ${name.replace('-', '_')}: `)
    expect(all.text).toContain("- region (text; show, group): The country to which we deliver. Also called country, market. Values such as 'DE', 'AT', 'CH', 'FR', 'IT', 'NL'. 'DACH' stands for 'DE', 'AT', 'CH'.")
    expect(all.text).toContain('- amount (amount in the currency that currency names; show, add up): Invoice amount.')
    expect(all.text).toContain('- turnover (in EUR): Turnover. What customers pay for their orders, without tax. An order that was cancelled does not count. Also called sales, revenue. It is sum(net_amount) of the rows with state != "cancelled", by order_day.')
    expect(all.text).toContain("- complaint JOIN order ON complaint.about_no = order.order_no: several rows of complaint for one of order, where complaint.about is 'order'")
  })
  test('what the map says of a code in the question, the column that names the rows first, and nothing of other words', () => {
    const order = FIGURES.objects.order!
    const objects = { ...FIGURES.objects, order: { ...order, fields: { ...order.fields, channel: { type: 'string', agents_may: ['show'], description: 'Such as W-20 or M-7.' }, [order.key[0]!]: { ...order.fields[order.key[0]!]!, description: '8 digits. 00000020 is the order W-20.' } } } } as Record<string, BusinessObject>
    const askable = askableOf({ ...FIGURES, objects }, TABLES, TODAY)
    const says = (question: string): string[] => tellTables(askable, [question]).text.split('\n\n').filter((part) => part.startsWith('What the map says of a code')).flatMap((part) => part.split('\n').slice(1))
    expect(says('How many pieces of w-20 did we sell?').map((line) => line.replace(/ \(.*?\)/, ''))).toEqual(['- "w-20": order.order_no: 8 digits. 00000020 is the order W-20.', '- "w-20": order.channel: Such as W-20 or M-7.'])
    for (const question of ['How many pieces did we sell?', 'Of W-2, W-200, AW-20 and 20', 'digits of an order', '']) expect([question, says(question)]).toEqual([question, []])
    const from = performance.now()
    says('a.b-'.repeat(20_000))
    expect(performance.now() - from).toBeLessThan(500)
  })
  test('no column that nobody may touch, no name of the database, and no rule about rows', () => {
    for (const hidden of ['bank_account', 'sales_person', 'iban', 'rep_mail', 'trade.orders', 'net_amt', 'role:', 'person.email']) expect(all.text).not.toContain(hidden)
  })
  test('a code by which one may group says where its name stands, and only where that is so', () => {
    const order = FIGURES.objects.order!
    const text = (more: object = {}, name: object = {}): string => {
      const objects = {
        ...FIGURES.objects,
        order: { ...order, fields: { ...order.fields, channel: { type: 'string', title: 'Channel', agents_may: ['show', 'group', 'join'], ...more } } },
        'channel-name': { ...order, id: 'channel-name', title: 'Names of channels', key: ['code'], fields: { code: { type: 'string', agents_may: ['show', 'group', 'join'] }, name: { type: 'string', agents_may: ['show', 'group'], ...name } }, questions: { ...order.questions!, also: [] } },
      } as unknown as Record<string, BusinessObject>
      const links = { ...FIGURES.links, 'order-channel': { ...Object.values(FIGURES.links)[0]!, id: 'order-channel', from: { object: 'order', fields: ['channel'] }, to: { object: 'channel-name', fields: ['code'] }, many: 'from', when: undefined } } as typeof FIGURES.links
      return tellTables(askableOf({ ...FIGURES, objects, links }, [...TABLES, 'channel-name'], TODAY), []).text
    }
    expect(text()).toContain('- channel (text; show, group, join) What people call each of them stands in channel_name: JOIN channel_name ON channel_name.code = order.channel, and group by channel_name.name.\n')
    for (const [more, name] of [[{ agents_may: ['show', 'join'] }], [{ enum: ['web', 'shop', 'phone'] }], [{ value_words: [{ word: 'web', values: ['10'] }] }], [{}, { agents_may: ['show'] }], [{}, { agents_may: 'never' }]] as const) expect(text(more, name)).not.toContain('What people call each')
  })
  test('the names of a thing stand in a table of their own, one for each language: its number says where, and so does the refusal to group by it', () => {
    const { product } = FIGURES.objects
    const withNames = (key: string[], own: object = {}): typeof FIGURES => {
      const { name: _name, ...fields } = product!.fields
      const texts = { product_no: { type: 'string', agents_may: ['show', 'join'] }, language: { type: 'string', agents_may: ['show', 'group'], ...own }, name: { type: 'string', agents_may: ['show', 'group'] } }
      const objects = { ...FIGURES.objects, product: { ...product!, fields }, 'product-name': { ...product!, id: 'product-name', title: 'Names of products', key, fields: texts, questions: { ...product!.questions!, also: [] } } } as unknown as Record<string, BusinessObject>
      return { ...FIGURES, numbers: {}, objects, links: { ...FIGURES.links, 'name-product': { ...Object.values(FIGURES.links)[0]!, id: 'name-product', from: { object: 'product-name', fields: ['product_no'] }, to: { object: 'product', fields: ['product_no'] }, many: 'from', when: undefined } } } as typeof FIGURES
    }
    const askable = askableOf(withNames(['product_no', 'language']), [...TABLES, 'product-name'], TODAY)
    const way = 'JOIN product_name ON product_name.product_no = product.product_no, and group by product_name.name. product_name has one row for each language, so choose one in WHERE (product_name.language = …): of several languages the one of the question.'
    expect(tellTables(askable, []).text).toContain(`What people call each of them stands in product_name: ${way}`)
    expect(said('select product_no, count(*) from product group by product_no', askable)).toEqual([`not_allowed: Nothing may be grouped by "product_no". It may only be shown and join two tables. Write ${way}`])
    expect(said("select product_name.name, count(*) from product join product_name on product_name.product_no = product.product_no where product_name.language = 'E' group by product_name.name", askable)).toEqual([])
    // one name for each needs no choice, and a language that nobody may ask for can be chosen by nobody
    expect(tellTables(askableOf(withNames(['product_no']), [...TABLES, 'product-name'], TODAY), []).text).toContain('and group by product_name.name.\n')
    expect(tellTables(askableOf(withNames(['product_no', 'language'], { agents_may: 'never' }), [...TABLES, 'product-name'], TODAY), []).text).not.toContain('What people call each')
    // where the name stands beside the number, nobody is sent away
    expect(tellTables(askableOf({ ...withNames(['product_no', 'language']), objects: { ...withNames(['product_no', 'language']).objects, product: product! } } as typeof FIGURES, [...TABLES, 'product-name'], TODAY), []).text).not.toContain('What people call each')
  })
  test('what most numbers of a table leave out is said of the table, for whoever counts there without one', () => {
    const turnover = FIGURES.numbers.turnover!
    const text = (...wheres: Array<string | undefined>): string => {
      const numbers = Object.fromEntries(wheres.map((where, at): [string, PackageNumber] => [`made-${at}`, { ...turnover, id: `made-${at}`, title: `Made ${at}`, where } as PackageNumber]))
      return tellNamed(askableOf({ ...FIGURES, numbers }, TABLES, TODAY), ['order']).text
    }
    const line = (...conditions: string[]): string => `What counts here: most numbers of the company take only the rows with ${conditions.join(' and ')}. When you count or add up these rows yourself, also inside of EXISTS, write the same conditions.`
    expect(text('state != "cancelled"', 'state != "cancelled"')).toContain(line("state != 'cancelled'"))
    // each condition counts alone, and " and " inside of a text or of brackets divides nothing
    expect(text('state != "cancelled" and region != "salt and sand"', 'region != "salt and sand" and net_amount > 0', 'region != "salt and sand" and state != "cancelled"')).toContain(line("state != 'cancelled'", "region != 'salt and sand'"))
    expect(text('(net_amount > 0 and region == "DE") and state != "cancelled"', 'state != "cancelled"', 'net_amount > 0')).toContain(line("state != 'cancelled'"))
    // what runs today is no habit of a question about last year
    expect(text('order_day <= today()', 'order_day <= today()')).toContain(`${line('order_day <= today()')} What is held against today() there belongs only to a question about now. One about a year, a month or what somebody ever had leaves it out.`)
    expect(text('state != "cancelled"', 'state != "cancelled"')).not.toContain('belongs only to a question about now')
    // one number alone, a choice, and what the smaller part of them says hold for nobody else
    for (const wheres of [['state != "cancelled"'], ['state != "cancelled"', undefined], ['state == "open" or net_amount > 0', 'state == "open" or net_amount > 0'], ['state != "cancelled"', 'state != "cancelled"', undefined, undefined, undefined]]) expect(text(...wheres)).not.toContain('What counts here')
  })
  test('the same text for the same map, whatever is asked, so that a vendor reads it once', () => {
    expect(tellTables(ASKABLE, ['How many complaints?']).text).toBe(all.text)
    expect(tellTables(ASKABLE, []).text).toBe(all.text)
  })
  test('of each query in the rules the program takes the form', () => {
    for (const query of [
      'SELECT region, turnover FROM order GROUP BY region',
      "SELECT 100 * sum(net_amount) FILTER (WHERE region = 'DE') / sum(net_amount) AS part FROM order",
      "SELECT date_trunc('month', order_day), turnover FROM order WHERE during('this year to date', 'last year to date') GROUP BY date_trunc('month', order_day)",
      "SELECT order_no FROM order WHERE during(shipped_day, 'last month') AND NOT contains(order_no, 'X') AND region IN ('DE') AND net_amount BETWEEN 1 AND 2 AND shipped_day IS NOT NULL AND starts_with(order_no, 'A') AND order_no LIKE 'A%'",
      "SELECT CASE WHEN net_amount > 100 THEN 'large' ELSE 'small' END AS size, count(*), avg(net_amount), min(net_amount), max(net_amount), count(DISTINCT customer), round(sum(net_amount), 0) FROM order GROUP BY 1",
      'SELECT year(order_day), quarter(order_day), month(order_day), weekday(order_day), turnover FROM order GROUP BY 1, 2, 3, 4',
      "SELECT date_trunc('month', order_day) AS month, turnover, 100 * turnover / sum(turnover) OVER () AS share, sum(turnover) OVER (ORDER BY month) AS so_far FROM order GROUP BY 1",
      'SELECT region, customer.segment, turnover FROM order JOIN customer ON order.customer = customer.customer_no GROUP BY region, customer.segment QUALIFY rank() OVER (PARTITION BY region ORDER BY turnover DESC) = 1',
      "SELECT avg(turnover) FROM (SELECT date_trunc('month', order_day) AS month, turnover FROM order GROUP BY 1)", 'SELECT median(net_amount) FROM order',
    ]) { const found = checkQuestion(query, ASKABLE, { today: TODAY, limit: 100, overLines: 100 }); expect([query, found.ok ? [] : found.problems]).toEqual([query, []]) }
    expect(QUERY_RULES.length).toBeLessThan(4_000)
  })
})

describe('of a map that is too large for one question', () => {
  const askable = large()
  const told = (...words: string[]) => tellTables(askable, words)
  test('the tables that fit its words are told in full, and all others by their names', () => {
    const { text, onlyNamed } = told('Welche Kunden aus der Schweiz haben im März am meisten Umsatz (turnover) gemacht?')
    expect(text).toContain('## order: Orders')
    expect(text.length).toBeLessThan(MOST_TOLD * 1.6)
    expect(onlyNamed.length).toBeGreaterThan(50)
    expect(onlyNamed).not.toContain('order')
    for (const name of onlyNamed) expect(text).toContain(`- ${name}: `)
    expect(text).toContain('- complaint: Complaints. What customers were not happy with, about an order or about a product. Also called cases. Numbers: Days to an answer.')
  })
  test('each of the examples of the agent finds its tables', () => {
    const fits = (question: string, ...wanted: string[]) => { const { onlyNamed } = told(question); expect([question, wanted.filter((name) => onlyNamed.includes(name))]).toEqual([question, []]) }
    fits('How did turnover in DACH change by month this year, compared with last year?', 'order')
    fits('Which ten customers bought the most last quarter?', 'customer')
    fits('How long do complaints about damaged goods stay open?', 'complaint')
    fits('How many pumps and valves did we sell to key accounts?', 'product', 'customer')
    fits('Which invoices in CHF are overdue?', 'invoice')
    fits('How many pieces of each product group were ordered?', 'product', 'order_line')
  })
  test('a table between two that fit comes along, because the way from one to the other goes through it', () => {
    const { text } = told('turnover (orders) by product group')
    expect(text).toContain('## order_line: Order lines')
  })
  test('what a person has said before counts too: "and without Austria?" is about the same tables', () => {
    expect(told('and without Austria?', 'How long do complaints stay open?').onlyNamed).not.toContain('complaint')
  })
  test('a question in another language than a large map names the tables with numbers first, and says why nothing fitted', () => {
    const { text, onlyNamed } = tellTables(askable, ['製品グループ別の苦情は何件ですか？'], MOST_TOLD, 10)
    expect(onlyNamed).toHaveLength(10)
    const counted = new Set(askable.numbers.map(({ table }) => askable.tables.find(({ id }) => id === table)!.name))
    expect(counted.size).toBeGreaterThan(0)
    expect([...counted].slice(0, 10).filter((name) => !onlyNamed.includes(name))).toEqual([])
    expect(text).toContain('- and 50 others. No word of the question stands in any of them: it may be written in another language than the map.')
    // with a word of it the others only fit less
    expect(tellTables(askable, ['How long do complaints stay open?'], MOST_TOLD, 10).text).toContain('others that fit less. Search with other words to see them.')
  })
  test('words that fit nothing leave the names, and the model can look one up', () => {
    const { text, onlyNamed } = told('Wie ist das Wetter?')
    expect([onlyNamed.length, text.includes('##')]).toEqual([60, false])
    const found = tellNamed(askable, ['order-line', 'product', 'made_up'])
    expect(found.unknown).toEqual(['made_up'])
    expect(found.text).toContain('## order_line: Order lines')
    expect(found.text).toContain('order_line JOIN product ON')
    expect(tellNamed(askable, []).text).toBe('')
  })
  test('of thousands of tables only the names that fit best stand there, in the order of the map, and how many others there are', () => {
    const words = ['How long do complaints about damaged goods stay open?']
    const all = tellTables(askable, words)
    const few = tellTables(askable, words, MOST_TOLD, 12)
    expect([few.onlyNamed.length, all.onlyNamed.filter((name) => few.onlyNamed.includes(name))]).toEqual([12, few.onlyNamed])
    expect(few.text).toContain(`- and ${all.onlyNamed.length - 12} others that fit less. Search with other words to see them.`)
    expect(few.text.match(/^## .*$/gm)).toEqual(all.text.match(/^## .*$/gm))
    expect(all.text).not.toContain('others that fit less')
    // the nearest one that has no room is among them
    const small = tellTables(askable, words, 1, 1)
    expect([small.text.match(/^## /gm)?.length, small.onlyNamed.length]).toEqual([1, 1])
  })
  test('is ready in a moment', () => {
    const began = performance.now()
    for (let count = 0; count < 5; count++) told('How did turnover in DACH change by month this year, compared with last year?')
    expect(performance.now() - began).toBeLessThan(1_500)
  })
  test('of a table with hundreds of columns the ones that fit, the key and the days of its numbers are told, and the names of the others', () => {
    const wide = Object.fromEntries(Array.from({ length: 300 }, (_, at) => [`field_${at}`, { type: 'string', title: `Field ${at}`, description: 'One of many fields of this table.', agents_may: ['show', 'group'] }]))
    const { text } = tellTables(large({ order: { ...FIGURES.objects.order!, fields: { ...FIGURES.objects.order!.fields, ...wide } } as BusinessObject }), ['turnover by region'])
    for (const name of ['order_no', 'order_day', 'region', 'customer']) expect(text).toContain(`\n- ${name} (`)
    expect(text).toContain('More columns: ')
    expect(text).toMatch(/More columns: .*field_17,.* and \d+ others\./)
    expect(text).not.toContain('- field_17 (')
  })
})

describe('a word that means two things', () => {
  const numbers = { ...FIGURES.numbers, 'pieces-sold': { ...FIGURES.numbers['pieces-sold']!, also: ['sales'] } as PackageNumber }
  const askable = askableOf({ ...FIGURES, numbers }, TABLES, TODAY)
  test('is named with its meanings, so that the person is asked back', () => {
    const { text } = tellTables(askable, ['What were our sales last month?'])
    expect(text).toContain('Unless the person has said which, ask back:\n- "sales": the number pieces_sold (Pieces sold) or the number turnover (Turnover)')
  })
  test('is not spoken of when nobody has said it', () => {
    for (const question of ['turnover last month', 'What is the turnover of the salesman?', '']) expect(tellTables(askable, [question]).text).not.toContain('ask back')
  })
})

test('a word is found in its other forms, and not in another word', () => {
  for (const [a, b] of [['order', 'orders'], ['umsatz', 'umsatze'], ['quartalsumsatz', 'umsatz'], ['umsatzentwicklung', 'umsatz'], ['de', 'de']] as const) expect([a, b, isWordFor(a, b), isWordFor(b, a)]).toEqual([a, b, true, true])
  for (const [a, b] of [['de', 'der'], ['order', 'border'], ['in', 'invoice'], ['region', 'religion'], ['cost', 'accost'], ['art', 'article']] as const) expect([a, b, isWordFor(a, b)]).toEqual([a, b, false])
})
