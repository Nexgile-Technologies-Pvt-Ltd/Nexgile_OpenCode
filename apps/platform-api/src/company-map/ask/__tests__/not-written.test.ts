import { describe, expect, test } from 'bun:test'
import { noneFits, notWritten, restAsked, takesThoseThatHave } from '../not-written.ts'

const TODAY = '2026-12-31'
const said = (question: string, query = 'SELECT claims FROM claim', lines: string[] = []): string | null => notWritten(question, query, lines, TODAY)?.said ?? null

describe('what the question says in digits, and the query does not', () => {
  test('is the code of one thing', () => {
    for (const [question, code] of [
      ['L-20: pieces in stock?', 'L-20'], ['How many pieces of lamp L-20 do we have?', 'L-20'], ['Stock of sku4711', 'sku4711'], ['What is open on INV-2026-001?', 'INV-2026-001'], ['Bestand der Lampe L-20', 'L-20'], ['L_20, please', 'L_20'],
    ] as const) expect([question, said(question, "SELECT stock FROM stock WHERE during('2026')")]).toEqual([question, code])
    for (const query of ["WHERE name = 'L-20'", "WHERE name LIKE '%L-20%'", "WHERE no = '000000000000000020'", "WHERE no = '20'", "WHERE name = 'L 020'"]) expect([query, said('Stock of L-20?', `SELECT stock FROM stock ${query}`)]).toEqual([query, null])
    expect(said('Stock of L-20?', "SELECT stock FROM stock WHERE during('2026')")).toBe('L-20')
  })
  test('is a long number, however it is written', () => {
    for (const [question, number] of [
      ['Orders above 10,000 euros', '10,000'], ['Aufträge über 10.000 Euro', '10.000'], ['Commandes de plus de 10 000 euros', '10 000'], ['Turnover of customer 104233', '104233'], ['Orders above ١٠٬٠٠٠ euros', '10,000'],
    ] as const) {
      expect([question, said(question)]).toEqual([question, number])
      expect([question, said(question, 'SELECT count(*) FROM order WHERE amount > 10000.00 OR no = 104233')]).toEqual([question, null])
    }
  })
  test('is a large number with a word for its noughts', () => {
    for (const [question, number, value] of [
      ['In which months was the turnover below 2 million euros?', '2 million', '2000000'], ['Regionen mit mehr als 1,5 Mio. Euro Umsatz', '1,5 Mio.', '1500000'], ['Customers above 15k', '15k', '15000'], ['Regions above a million euros', 'million', '1000000'],
      ['Clients de plus de 20 mille euros', '20 mille', '20000'], ['1万5千ユーロ以上の顧客', '1万5千', '15000'],
      ['Regions with more than half a million euros', 'half a million', '500000'], ['Regionen mit mehr als einer halben Million Euro', 'einer halben Million', '500000'], ['Above a quarter of a million euros', 'a quarter of a million', '250000'], ['Above one and a half million euros', 'one and a half million', '1500000'], ['Plus d’un demi-million d’euros', 'un demi-million', '500000'],
    ] as const) {
      expect([question, said(question)]).toEqual([question, number])
      expect([question, said(question, `SELECT region, turnover FROM customer GROUP BY region HAVING turnover > ${value}`)]).toEqual([question, null])
      expect([question, said(question, `SELECT region, turnover FROM customer GROUP BY region HAVING turnover > ${value}.00`)]).toEqual([question, null])
    }
    expect(said('Claims for every thousand orders', 'SELECT claims_per_thousand FROM order', ['- claims_per_thousand: Claims for each 1,000 orders.'])).toBeNull()
    expect(said('Claims for every 1,000 orders', 'SELECT 1000 * claims / orders FROM order')).toBeNull()
    for (const question of ['Lamps of the MIX series', 'Three lamps', 'Turnover in million euros', 'Cables of 42 m', 'The top five']) expect([question, said(question)]).toEqual([question, null])
  })
  test('and is called what it is, so that the model hears how such a thing is written', () => {
    const is = (question: string) => notWritten(question, 'SELECT claims FROM claim', [], TODAY)?.is
    expect(['Stock of L-20', 'above 10,000', 'within 14 days', 'within two weeks'].map(is)).toEqual(['code', 'number', 'span', 'span'])
  })
  test('is a span of time, in the words of six languages', () => {
    for (const [question, span] of [
      ['How many claims came within 14 days after the order?', '14 days'], ['How many claims came within two weeks?', 'two weeks'], ['Reklamationen innerhalb von 14 Tagen', '14 Tagen'], ['Reklamationen binnen zwei Wochen', 'zwei Wochen'],
      ['Réclamations dans les 14 jours', '14 jours'], ['Reclamaciones en 14 días', '14 días'], ['Reclami entro due settimane', 'due settimane'], ['Reclamações em duas semanas', 'duas semanas'], ['A 14-day trial', '14-day'], ['Customers for more than 2 years', '2 years'],
    ] as const) expect([question, said(question)]).toEqual([question, span])
    expect(said('Claims within two weeks', 'SELECT count(*) FROM claim WHERE days_between(sent_on, written_at) <= 14')).toBeNull()
    expect(said('Claims within 14 days', 'SELECT count(*) FROM claim WHERE days_between(sent_on, written_at) <= 14')).toBeNull()
  })
})

describe('less than, more than and at least so many', () => {
  test('in digits and in words, in front of what is counted and behind it', () => {
    for (const [question, limit] of [
      ['How many of our active customers gave us less than three stars on average?', 'less than three'], ['Customers with at least 4 orders', 'at least 4'], ['Who has more than ten claims?', 'more than ten'], ['Customers below 3.5 stars, and more than 2.5', 'more than 2.5'],
      ['Wie viele Kunden gaben uns weniger als drei Sterne?', 'weniger als drei'], ['Kunden mit mindestens 4 Aufträgen', 'mindestens 4'], ['Clients avec au moins trois commandes', 'au moins trois'], ['Clients de moins de 3 étoiles', 'moins de 3'],
      ['Clientes con menos de tres estrellas', 'menos de tres'], ['Clienti con almeno quattro ordini', 'almeno quattro'], ['Clientes com pelo menos 4 pedidos', 'pelo menos 4'], ['3回以上注文した顧客は何人ですか', '3回以上'], ['订购超过三次的客户有多少', '超过三'],
      ['주문이 3개 이상인 고객은 몇 명입니까?', '3개 이상'],
    ] as const) expect([question, said(question, "SELECT count(*) FROM customer WHERE during('2026')")]).toEqual([question, limit])
    expect(notWritten('Customers with at least 4 orders', 'SELECT count(*) FROM customer', [], TODAY)?.is).toBe('limit')
  })
  test('"more than three" is "at least four" too, and the line of a number can say it', () => {
    const question = 'Customers with more than three orders'
    for (const limit of ['> 3', '>= 4', '>= 3.0']) expect([limit, said(question, `SELECT count(*) FROM (SELECT no FROM customer GROUP BY no HAVING orders ${limit})`)]).toEqual([limit, null])
    expect(said(question, 'SELECT count(*) FROM (SELECT no FROM customer GROUP BY no HAVING orders > 8)')).toBe('more than three')
    for (const line of ['- regulars: Regulars. Customers with more than three orders.', '- regulars: Regulars. It is count() of the rows with orders > 3.']) expect([line, said(question, 'SELECT regulars FROM customer', [line])]).toEqual([line, null])
  })
  test('one is any, and a share, a span of time and a word with noughts are read elsewhere', () => {
    for (const question of ['Customers with at least one order', 'Kunden mit mehr als einem Auftrag', 'Customers with more than 1 order', 'The best three regions', 'Three of our customers', 'One more than that']) expect([question, said(question)]).toEqual([question, null])
    for (const [question, is] of [['Regions with more than ten percent', 'limit'], ['In more than 10 % of the cases', 'share'], ['Claims after more than three days', 'span'], ['3日以上', 'span'], ['More than 2 million euros', 'number'], ['More than 1,500 euros', 'number']] as const) expect([question, notWritten(question, 'SELECT claims FROM claim', [], TODAY)?.is ?? null]).toEqual([question, is])
    for (const limit of ['share > 10', 'share > 0.1', 'n > 1.1 * before']) expect([limit, said('Groups with more than ten percent', `SELECT product.group FROM order GROUP BY product.group HAVING ${limit}`)]).toEqual([limit, null])
  })
})

describe('the year in which something was', () => {
  const BEFORE = "SELECT count(DISTINCT customer_no) AS customers_2025 FROM order WHERE ordered_on < '2026-01-01'"
  const year = (question: string, query = BEFORE, lines: string[] = [], days = '') => { const found = notWritten(question, query, lines, TODAY, days); return found?.is === 'year' ? found.said : null }
  test('is missing where the query only ends before the next one', () => {
    for (const question of ['How many different customers ordered from us in 2025?', 'Wie viele Kunden haben im Jahr 2025 bestellt?', 'Wie viele Kunden haben in 2025 bestellt?', 'Combien de clients ont commandé en 2025 ?', '¿Cuántos clientes pidieron en 2025?',
      'Quanti clienti hanno ordinato nel 2025?', 'Quantos clientes compraram em 2025?', '2025年に注文した顧客は何人ですか', '2025年有多少客户下单？', '2025년에 주문한 고객은 몇 명입니까?']) expect([question, year(question)]).toEqual([question, '2025'])
    expect(year('Customers who ordered in 2025 and in 2026', "SELECT count(*) FROM order WHERE ordered_on >= '2026-01-01'")).toBe('2025')
  })
  test('and not where the query names it, or the question means one side of it', () => {
    for (const query of ["SELECT count(*) FROM order WHERE during(ordered_on, '2025')", "SELECT count(*) FROM order WHERE ordered_on >= '2025-01-01' AND ordered_on < '2026-01-01'", "SELECT count(*) FROM order WHERE extract(year from ordered_on) = 2025 AND sent_on < '2026-01-01'"]) expect([query, year('Who ordered in 2025?', query)]).toEqual([query, null])
    // the days of a word, and the line of a number of the company, can hold it too
    expect([year('Who ordered in 2025?', BEFORE, [], '2025-01-01 2025-12-31'), year('Who ordered in 2025?', BEFORE, ['- buyers_2025: Buyers of 2025.'])]).toEqual([null, null])
    for (const question of ['How many customers did we have at the end of 2025?', 'Customers by the end of 2025', 'Wie viele Kunden hatten wir Ende 2025?', 'Kunden bis 2025', 'Customers until 2025', '2025年末の顧客数', '2025년 말 고객 수', 'Order in 2025-10', 'The 2025 catalogue']) expect([question, year(question)]).toEqual([question, null])
    // no time at all is said elsewhere
    expect(year('Who ordered in 2025?', 'SELECT count(*) AS of_2025 FROM order')).toBeNull()
  })
})

describe('nothing is missing', () => {
  test('where a number of the company says it in its own line', () => {
    const line = '- lost_parcels: Lost parcels. Parcels that left us more than 30 days ago and have not arrived.'
    expect(said('How many parcels left us more than 30 days ago?', 'SELECT lost_parcels FROM parcel')).toBe('30 days')
    expect(said('How many parcels left us more than 30 days ago?', 'SELECT lost_parcels FROM parcel', [line])).toBeNull()
    expect(said('Claims for every 1.000 orders', 'SELECT claims_per_thousand FROM order', ['- claims_per_thousand: Claims for each 1,000 orders.'])).toBeNull()
  })
  test('months that are written as days', () => {
    for (const [days, left] of [[90, null], [92, null], [84, null], [60, '3 months'], [3, null]] as const) expect([days, said('Customers without an order for 3 months', `SELECT count(*) FROM customer WHERE days_between(ordered_on, today()) > ${days}`)]).toEqual([days, left])
  })
  test('a span of time as Japanese, Chinese, Korean, Hindi and Arabic write it', () => {
    const counts = 'SELECT count(*) FROM claim'
    for (const [question, span, days] of [
      ['2026年のクレームのうち、注文品の出荷から14日以内に届いたものは何件ですか？', '14日以内', 14], ['二週間以内のクレーム', '二週間', 14], ['3か月以上注文がない顧客', '3か月', 90], ['5年以上の契約', '5年以上', 60],
      ['出货后14天内有多少投诉？', '14天', 14], ['三个月没有下单的客户', '三个月', 90], ['출고 후 14일 이내에 들어온 클레임은 몇 건인가요?', '14일 이내', 14], ['3개월 이상 주문이 없는 고객', '3개월', 90],
      ['ऑर्डर के हमारे यहाँ से निकलने के 14 दिन के भीतर कितनी शिकायतें आईं?', '14 दिन', 14], ['दो हफ़्ते के भीतर कितनी शिकायतें आईं?', 'दो हफ़्ते', 14], ['كم شكوى وصلت خلال ١٤ يومًا من خروج الطلب؟', '14 يومًا', 14], ['دون طلب منذ ثلاثة أشهر', 'ثلاثة أشهر', 90],
    ] as const) {
      expect([question, said(question, counts)]).toEqual([question, span])
      expect([question, said(question, `${counts} WHERE days_between(sent_on, written_at) <= ${days}`)]).toEqual([question, null])
    }
    // a day, a month, a year and the third week are none, and neither is what stands around a number
    for (const question of ['12月31日までの売上', '2026年の売上', '第3週の売上', '1日あたりの注文', '昨年12月31日 매출', '제3주 매출', '2026년 매출']) expect([question, notWritten(question, counts, [], TODAY)?.is === 'span']).toEqual([question, false])
    expect(said('過去90日の売上', "SELECT turnover FROM order WHERE during(ordered_on, '2026-10-03 to 2026-12-31')")).toBeNull()
    expect(said('过去30天的销售额', "SELECT turnover FROM order WHERE during('2026-12-02 to 2026-12-31')")).toBeNull()
    expect([said('製品L-20の在庫は何個ですか？', 'SELECT stock FROM stock_count'), said('1注文10,000円を超える顧客は？', counts)]).toEqual(['L-20', '10,000'])
  })
  test('where the days are worked out already', () => {
    const during = (days: string) => `SELECT count(*) FROM customer c WHERE NOT EXISTS (SELECT 1 FROM order o WHERE o.no = c.no AND during(o.ordered_on, '${days}'))`
    expect(said('ordered nothing in the last 180 days of 2026', during('2026-07-05 to 2026-12-31'))).toBeNull()
    expect(said('ordered nothing in the last 180 days of 2026', during('2026'))).toBe('180 days')
    expect(said('nobody has called them in 90 days', "SELECT count(*) FROM customer WHERE called_on < '2026-10-02'")).toBeNull()
    for (const days of ['last 6 months', '2026-07-01 to 2026-12-31', '2026-06-30 to 2026-12-31']) expect([days, said('nothing ordered for 6 months', during(days))]).toEqual([days, null])
    for (const query of ["during('last 24 months')", "ordered_on >= '2024-12-31'", "during('2025 to 2026')"]) expect([query, said('nothing ordered for two years', query)]).toEqual([query, null])
    expect(said('bought in each of the last three years', "during('2024') AND during('2025') AND during('2026')")).toBeNull()
    expect(said('bought in each of the last three years', "during('2026')")).toBe('three years')
  })
  test('for a day, a year, a quarter, a place in a row and what is no code', () => {
    for (const question of [
      'Turnover 11/2026', 'Turnover 2026-12-31', 'Turnover of 31.12.2026', 'Turnover Q3 2026', 'Umsatz im 3. Quartal 2026', 'Turnover H2 2026', 'Umsatz KW 12', 'Umsatz KW12', 'Turnover FY26', 'Turnover FY2026', 'the 5 largest customers', 'the top 10',
      'Turnover of 2025 and 2026', 'the 1st order', 'How many days late are we?', 'one day', 'Turnover by month', 'Sales in the 2nd week', '', 'L-', 'two sites', 'Turnover with B2B customers', 'Sheets of A4',
    ]) expect([question, said(question)]).toEqual([question, null])
  })
  test('and a long text is read in no time', () => {
    const begin = performance.now()
    for (const text of ['a'.repeat(20_000), '1'.repeat(20_000), '1,'.repeat(10_000), 'L-1-'.repeat(5_000), '10 '.repeat(7_000), `L${'-1'.repeat(10_000)}x`]) said(text, text)
    expect(performance.now() - begin).toBeLessThan(1_000)
  })
})

test('no line that fits is an answer, where the statement chooses among its lines', () => {
  const told = noneFits('SELECT region, turnover FROM customer GROUP BY region\nhaving turnover > 1000000', 'count them')
  expect(told).toStartWith(' No line passes HAVING')
  expect(told).toContain('of its number, count them, and say in unit')
  expect(noneFits("SELECT name FROM product_group g WHERE NOT\n EXISTS (SELECT 1 FROM product p WHERE p.group = g.group)", 'count them')).toStartWith(' No line passes NOT EXISTS, and that can be the answer: there is none.')
  for (const query of ['SELECT region, turnover FROM customer GROUP BY region', "SELECT count(*) FROM call WHERE subject = 'having lunch'", 'SELECT having_it FROM t', "SELECT name FROM g WHERE EXISTS (SELECT 1 FROM p WHERE p.says = 'not exists')", '']) expect([query, noneFits(query, 'count them')]).toEqual([query, ''])
})

describe('which ones did not, and the query shows those that did', () => {
  const sold = "SELECT g.name, turnover FROM product_group g WHERE during('2026-12') GROUP BY g.name"
  test('in every language', () => {
    for (const question of [
      'Which product groups did we not sell at all?', "Which customers haven't ordered?", 'Who never complained?', 'Which regions have no open orders?', 'Welche Produktgruppen haben wir gar nicht verkauft?', 'Welche Kunden haben keine Aufträge?', 'Wer hat nie bestellt?',
      'Quels clients n’ont pas commandé ?', 'Quels clients sont sans commande ?', '¿Qué clientes no compraron nada?', '¿Qué clientes nunca compraron?', 'Quali clienti non hanno ordinato?', 'Quali clienti non hanno mai ordinato?', 'Quais clientes não compraram?', 'Quais clientes estão sem pedidos?', 'Welke klanten hebben niets besteld, en welke niet?',
      '注文がないのはどの顧客ですか？', '哪些客户没有下单？', '어떤 고객이 주문하지 않았나요?', 'किन ग्राहकों ने ऑर्डर नहीं दिया?', 'أي العملاء لم يطلبوا شيئا؟',
    ]) expect([question, takesThoseThatHave(question, sold)]).toEqual([question, true])
  })
  test('and not when the query leaves out, or the question wants a number, or those that did', () => {
    for (const [question, query] of [
      ['Which product groups did we not sell?', 'SELECT name FROM product_group g WHERE NOT EXISTS (SELECT 1 FROM product p WHERE p.group = g.group)'], ['Which product groups did we not sell?', 'SELECT name, turnover FROM product_group GROUP BY name HAVING turnover = 0'],
      ['Which bills are not paid?', "SELECT no FROM bill WHERE state <> 'paid'"], ['Which bills are not paid?', 'SELECT no FROM bill WHERE paid_on IS NULL'], ['Which customers have no more than three orders?', 'SELECT name FROM customer GROUP BY name HAVING orders <= 3'],
      ['How many customers did not order?', sold], ['Which product is no. 1?', sold], ['Who has no more than three?', sold], ['Which product groups sold best?', sold], ['Which notes came from Norway?', sold], ['Turnover without the North', sold], ['Welche Produktgruppen haben sich im Mai verkauft?', sold], ['Quels clients ont commandé en mai ?', sold], ['哪些客户购买了不同的产品？', sold], ['', sold],
    ] as const) expect([question, query, takesThoseThatHave(question, query)]).toEqual([question, query, false])
    expect(takesThoseThatHave('Which ones did not?', "SELECT name FROM t WHERE says = 'is not < here'")).toBe(true)
  })
})

describe('a country and a month that the query leaves out', () => {
  const is = (question: string, query: string, days = '') => { const found = notWritten(question, query, [], TODAY, days); return found && `${found.is}: ${found.said}` }
  test('the office that lies near a country is not the country', () => {
    expect(is('what we sold in poland in 2026', "SELECT turnover FROM order WHERE during('2026') AND sales_office = 'O'")).toBe('country: Poland')
    expect(is('what we sold in poland in 2026', "SELECT turnover FROM customer WHERE during('2026') AND country = 'PL'")).toBeNull()
    expect(is('Turnover in France and in Italy', "SELECT country, turnover FROM customer WHERE country = 'FR' GROUP BY country")).toBe('country: Italy')
  })
  test('a month without a time in the query, or with another one', () => {
    for (const [question, said] of [['avg order value dec', 'dec'], ['average order value in December', 'December'], ['Umsatz im März', 'März'], ['ventas de diciembre', 'diciembre'], ['12月の売上', '12月'], ['orders in May', 'May']] as const)
      expect([question, is(question, 'SELECT average_order FROM order')]).toEqual([question, `month: ${said}`])
    expect(is('orders in December', "SELECT orders FROM order WHERE during('last month')", '"last month" is 2026-11-01 to 2026-11-30.')).toBe('month: December')
    expect(is('orders in November and December', "SELECT orders FROM order WHERE during('2026-11')", '"2026-11" is 2026-11-01 to 2026-11-30.')).toBe('month: December')
  })
  test('a quarter too', () => {
    expect(is('umstaz 4. quartal nach regoin', 'SELECT region.name, turnover FROM order GROUP BY region.name')).toBe('month: 4. quartal')
    expect(is('And in the fourth quarter?', "SELECT margin FROM order WHERE during('2026-Q3')", '"2026-Q3" is 2026-07-01 to 2026-09-30.')).toBe('month: fourth quarter')
    // the quarter of the first order stands inside `exists`, and the day before it beside that
    const first = (when: string) => `SELECT count(*) FROM customer c WHERE EXISTS (SELECT 1 FROM order o WHERE o.customer_no = c.customer_no AND during(o.ordered_on, '${when}')) AND NOT EXISTS (SELECT 1 FROM order o WHERE o.customer_no = c.customer_no AND o.ordered_on < '2026-07-01')`
    expect(is('How many customers placed their very first order in the fourth quarter of 2026?', first('2026-Q4'))).toBe(null)
    expect(is('How many customers placed their very first order in the second half of 2026?', first('2026-H2'))).toBe(null)
    expect(is('How many customers placed their very first order in the second quarter of 2026?', first('2026-Q4'))).toBe('month: second quarter')
    for (const [query, days] of [["SELECT margin FROM order WHERE during('2026-Q4')", '"2026-Q4" is 2026-10-01 to 2026-12-31.'], ["SELECT date_trunc('quarter'), margin FROM order GROUP BY 1", '']] as const) expect(is('Umsatz im 4. Quartal', query, days)).toBeNull()
  })
  test('a half of a year, and no quarter or half of a business year: that one has other months', () => {
    const during = (days: string): string => `SELECT turnover FROM order WHERE during('${days}')`
    for (const [question, query] of [['Turnover in the first half of 2026', during('2026-01-01 to 2026-03-31')], ['Umsatz im 2. Halbjahr 2026', during('2026-01 to 2026-06')], ['दिसम्बर की बिक्री', 'SELECT turnover FROM order'], ['十二月的销售额', 'SELECT turnover FROM order']] as const) expect([question, notWritten(question, query, [], '2027-01-02')?.is]).toEqual([question, 'month'])
    for (const [question, query, days] of [
      ['Turnover in the first half of 2026', during('2026-01 to 2026-06'), ''], ['H2 2026', during('2026-07 to 2026-12'), ''], ['Umsatz im 4. Quartal des Geschäftsjahres', during('this business year q4'), '"this business year q4" is 2026-07-01 to 2026-09-30.'],
      ['First half of the fiscal year', during('2026-10 to 2027-03'), ''],
    ] as const) expect([question, notWritten(question, query, [], '2027-01-02', days)]).toEqual([question, null])
  })
  test('nothing is missing where its days are in the query, however they are written', () => {
    for (const [question, query, days] of [
      ['orders in December', "SELECT orders FROM order WHERE during('this month')", '"this month" is 2026-12-01 to 2026-12-31.'], ['orders on 31 December 2026', "SELECT orders FROM order WHERE during('2026-12-31')", ''], ['orders from October to December', "SELECT orders FROM order WHERE during('2026-Q4')", '"2026-Q4" is 2026-10-01 to 2026-12-31.'],
      ['orders from November to January', "SELECT orders FROM order WHERE during('2025-11 to 2026-01')", ''], ['orders since March', "SELECT count(*) FROM order WHERE order_day >= '2026-03-01' AND order_day < '2027-01-01'", ''], ['orders in June', "SELECT count(*) FROM order WHERE order_day >= '2026-03-01' AND order_day < '2027-01-01'", ''],
      ['in which years was December the best month', "SELECT count(*) FROM order WHERE month_of_year(order_day) = 12", ''], ['was December better than November', "SELECT date_trunc('month'), orders FROM order WHERE during('2026') GROUP BY 1", ''],
      ['How much rent is unpaid on 31 December 2026?', 'SELECT unpaid FROM rent', ''], ['orders in December 2026', 'SELECT orders FROM order', ''],
      ['May we see all orders?', 'SELECT orders FROM order', ''], ['orders of the last 3 months', "SELECT orders FROM order WHERE during('last 3 months')", ''],
    ] as const) expect([question, is(question, query, days)]).toEqual([question, null])
  })
})

describe('a share that the question says (#2481)', () => {
  const ON_TIME = '- orders_on_time (in %): Orders on time. Left the house on the promised day or before. It is 100 * count(state is "shipped") / count(), by promised_on.'
  const by = (having: string): string => `SELECT date_trunc('month') AS month, orders_on_time FROM order WHERE during('2026') GROUP BY 1${having}`
  test('and the query does not: every month came back for "less than 78 percent"', () => {
    for (const [question, share] of [
      ['In which months did less than 78 percent leave on time?', '78 percent'], ['Months below 78%', '78%'], ['Monate unter 78 Prozent', '78 Prozent'], ['Mois en dessous de 78 %', '78 %'], ['Meses por debajo del 78 por ciento', '78 por ciento'], ['Mesi sotto il 7,5 percento', '7,5 percento'],
      ['78パーセント未満の月', '78パーセント'], ['78퍼센트 미만인 달', '78퍼센트'], ['किन महीनों में 78 प्रतिशत से कम', '78 प्रतिशत'], ['الأشهر التي تقل عن ٧٨ في المئة', '78 في المئة'],
    ] as const) expect([question, notWritten(question, by(''), [ON_TIME], TODAY)]).toEqual([question, { said: share, is: 'share' }])
    expect(said('Months below 78%', by(' HAVING orders_on_time < 78'), [ON_TIME])).toBeNull()
    expect(said('Months in which more than 22% were late', by(' HAVING orders_on_time < 78'), [ON_TIME])).toBeNull()
    expect(said('Mesi sotto il 7,5 percento', by(' HAVING orders_on_time < 7.50'), [ON_TIME])).toBeNull()
  })
  test('is 78 of a number in percent, and may be 0.78 of everything else', () => {
    expect(said('Months below 78%', by(' HAVING orders_on_time < 0.78'), [ON_TIME])).toBe('78%')
    expect(said('Months below 78%', by(' HAVING orders_on_time < 0.78'), [JSON.stringify({ title: 'Orders on time', unit: '%' })])).toBe('78%')
    for (const query of ['SELECT name FROM product WHERE discount >= 0.1', 'SELECT name FROM product WHERE discount >= .10', 'SELECT name FROM product WHERE discount >= 10', 'SELECT month FROM order GROUP BY 1 HAVING now > 1.1 * before', 'SELECT month FROM order GROUP BY 1 HAVING now < 0.9 * before', 'SELECT 100 * now / before AS x FROM order HAVING x > 110'])
      expect([query, said('Products and months with 10 % more or less', query, ['- turnover (in EUR): Turnover.'])]).toEqual([query, null])
    expect(said('Products with 10 % off', 'SELECT name FROM product')).toBe('10 %')
  })
  test('is none where it is the whole, where the map says it, or where no share is said', () => {
    for (const question of ['How many out of 100 % were late?', 'What percentage left on time?', 'How many percent?', 'Turnover of 2026', 'Line 78 percentiles']) expect([question, said(question, by(''), [ON_TIME])]).toEqual([question, null])
    expect(said('Customers with more than 20 % off', 'SELECT good_customers FROM customer', ['- good_customers (in customers): Good customers. More than 20 % off.'])).toBeNull()
  })
  test('is the rest of a number that counts the others: "too late" was answered with those on time', () => {
    const query = "SELECT orders_on_time AS share FROM order WHERE during('2026-12')"
    for (const [question, late] of [
      ['How many of a hundred left too late?', 'too late'], ['Share of delayed orders', 'delayed'], ['Wie viel Prozent gingen zu spät raus?', 'zu spät'], ['Anteil verspäteter Aufträge', 'verspäteter'], ['Part des commandes parties en retard', 'en retard'],
      ['Porcentaje de pedidos con retraso', 'con retraso'], ['Quanti ordini in ritardo, in percento?', 'in ritardo'], ['Percentual de pedidos atrasados', 'atrasados'], ['遅れた注文の割合', '遅れ'], ['늦게 나간 주문의 비율', '늦'], ['晚发货的订单比例', '晚'],
    ] as const) expect([question, restAsked(question, query, [ON_TIME])]).toEqual([question, { said: late, name: 'orders_on_time' }])
    expect(restAsked('Share of late orders', query, [JSON.stringify({ title: 'Pünktliche Aufträge', unit: '%' })])).toEqual({ said: 'late', name: null })
    // the rest is there already, the question says both, and a number of what is late is no rest
    expect(restAsked('How many left too late?', "SELECT 100 - orders_on_time AS late FROM order", [ON_TIME])).toBeNull()
    for (const question of ['How many left on time, and how many too late?', 'How many left the house on time?', 'Share of orders by plate', 'Latest orders']) expect([question, restAsked(question, query, [ON_TIME])]).toEqual([question, null])
    for (const line of ['- late_parcels (in %): Late parcels. Arrived after the promised day, and not on time.', '- orders_on_time (in orders): Orders on time.', '- returns (in %): Returns.']) expect([line, restAsked('How many were too late?', query, [line])]).toEqual([line, null])
  })
})
