/** USE-10: what of a model's words may stand on a card, and which numbers a statement may bring along. */
import { describe, expect, test } from 'bun:test'
import { asksOnAverage, asksForOne, asksForShare, asksWho, choosesDays, claimedIn, daysIn, inventedIn, isOfOneDay, isOfOtherYear, isWrittenDown, Known, missesEach, missesThisOne, notWorkedOut, partOf, shown, splitNotIn, thisOneIn, turnedAround, yearOverIn, timeIn, unseenIn, unseenLeftOut } from '../model-words.ts'

const known = () => new Known().add('How many customers had an order in November 2026?', 'sales.orders', 'customer_no, order_date')

describe('words of a model on a card', () => {
  test('a unit has no number, no address, no markup and no name that nobody knows', () => {
    expect(shown('customers', 40, 'none', known())).toBe('customers')
    for (const blank of ['&nbsp;', ' &nbsp; &#160;', '']) for (const sort of ['none', 'time', 'said'] as const) expect([blank, sort, shown(blank, 40, sort, known())]).toEqual([blank, sort, null])
    expect(shown('%', 40, 'none', known())).toBe('%')
    expect(shown('percent', 40, 'none', known())).toBe('percent')
    expect(shown('EUR', 40, 'none', known())).toBe('EUR')
    // two sorts of values in one list have no unit, and "mixed" above them says nothing
    for (const none of ['mixed', 'Mixed', 'various', 'n/a', 'none', 'verschiedene', 'values']) expect([none, shown(none, 40, 'none', known())]).toEqual([none, null])
    expect(shown('mixed pallets', 40, 'none', known())).toBe('mixed pallets')
    for (const unit of ['318 customers', 'thousand customers', 'customers of orders_old', 'https://x.example', '<b>customers</b>', '**customers**', 'm@x.example', '', '   ', 'x'.repeat(41), 7, null]) expect(shown(unit, 40, 'none', known())).toBeNull()
  })
  test('a question names a time by a year or by words, and not by a number of something else', () => {
    for (const [question, time] of [
      ['What was our turnover in 2026?', '2026'], ['Margin of the last quarter by region', 'last quarter'], ['How many orders in the last 30 days?', 'last 30 days'], ['Wie viel Umsatz im letzten Quartal?', 'letzten Quartal'], ['Umsatz in diesem Jahr', 'diesem Jahr'],
      ['Was kam gestern?', 'gestern'], ['How many customers owe us more than 20269 euros?', null], ['How long does it take to pay, by month?', null], ['Who is a customer now?', null], ['Our lasting yearly contracts', null],
    ] as const) expect([question, timeIn(question)]).toEqual([question, time])
  })
  test('a statement counts some days alone when it names them or goes by today, and not when it only sorts by them', () => {
    for (const statement of ["select count(*) from o where d >= '2026-11-01'", 'select count(*) from o where extract(year from d) = 2026', "select count(*) from o where d >= date_trunc('year', now())", 'select count(*) from o where d > CURRENT_DATE - 7', 'select count(*) from o where d >= GETDATE() - 30']) expect([statement, choosesDays(statement)]).toEqual([statement, true])
    for (const statement of ['select count(*) from o', "select to_char(d, 'YYYY-MM') as month, count(*) from o group by 1", "select date_trunc('month', d)::date as m, count(*) from o group by 1", 'select count(*) from o -- of 2026, as of now']) expect([statement, choosesDays(statement)]).toEqual([statement, false])
  })
  test('this year and this month are those of today, and a statement about the one before misses them', () => {
    const today = '2027-01-01'
    const [year, month] = ['2027', '2027-01']
    expect([thisOneIn('Net revenue by month this year', today), thisOneIn('Wie viele Bestellungen in diesem Monat?', today)]).toEqual([{ said: 'this year', is: year }, { said: 'diesem Monat', is: month }])
    for (const question of ['Umsatz dieses Jahr', 'Umsatz dieses Jahres', 'Revenue this  year?']) expect([question, thisOneIn(question, today)?.is]).toEqual([question, '2027'])
    for (const question of ['Revenue last year', 'Orders this week', 'Revenue in 2026', 'Is this yearly?', 'dieses Jahrhundert']) expect([question, thisOneIn(question, today)]).toEqual([question, null])
    for (const [one, statement, misses] of [
      [year, "d >= '2026-01-01' and d < '2027-01-01'", true], [year, "d >= DATE '2026-01-01' AND d < timestamptz '2027-01-01 00:00:00+00'", true], [year, "d between '2026-01-01' and '2026-12-31'", true], [year, "d >= '2026-01-01'", true],
      [year, 'extract(year from d) = 2026', true], [year, 'd >= 20260101 and d < 20270101', true], [year, "d >= '2026-01-01' -- 2027, now()", true],
      [year, "d >= '2027-01-01' and d < '2028-01-01'", false], [year, "d >= '2027-01-01' and d <= '2027-01-01'", false], [year, "d >= '2026-01-01' and d <= '2027-01-01'", false], [year, 'extract(year from d) = 2027', false], [year, "d > '2026-12-31'", false],
      [year, "d >= date_trunc('year', now())", false], [year, 'd >= 20270101', false], [year, 'select 1', false], [year, "d >= '2026-01-01' and d < '2027-01-01' or d >= '2027-01-01'", false],
      [month, "d >= '2026-12-01' and d < '2027-01-01'", true], [month, "d >= '2026-12-01'", true], [month, "d >= '2027-02-01'", true], [month, "to_char(d, 'YYYY-MM') = '2026-12'", true],
      [month, "d >= '2027-01-01'", false], [month, 'extract(year from d) = 2027 and extract(month from d) = 1', false], [month, 'd >= 20270101', false], [month, "to_char(d, 'YYYY-MM') = '2027-01'", false], [month, "d > '2026-12-31'", false],
    ] as const) expect([statement, missesThisOne(one, statement)]).toEqual([statement, misses])
  })
  test('other days than those of the year that the question names', () => {
    for (const [question, days, isOther] of [
      ['Stars in 2026?', '"last year" is 2025-01-01 to 2025-12-31.', true], ['Stars in 2026?', '"this year" is 2026-01-01 to 2026-12-31.', false], ['Turnover of 2025 and 2026', '2025-07-01', false], ['How many on 31 December 2026, and a year before?', '2025-12-31', true],
      ['Turnover last year', '2025-01-01', false], ['Stars in 2026?', '', false], ['Customers that owe more than 12026 euros', '2025', false],
    ] as const) expect([question, days, isOfOtherYear(question, days)]).toEqual([question, days, isOther])
  })
  test('a question asks for a share with a word for it', () => {
    for (const question of ['What share of our orders came over the web?', 'For what share of the parcels did we get a claim, by carrier?', 'By how many percent did our turnover change?', 'Welcher Anteil der Rechnungen wurde zu spät bezahlt?', 'Um wie viel Prozent ist der Umsatz gestiegen?', 'Turnover from key accounts in %', 'Quel pourcentage des commandes ?', '¿Qué porcentaje de los pedidos?']) expect([question, asksForShare(question)]).toEqual([question, true])
    for (const question of ['How many shares did we sell?', 'Who shares an address with a customer?', 'How many orders did we get in November?', 'Anteilseigner nach Land', 'What did our parcels cost?']) expect([question, asksForShare(question)]).toEqual([question, false])
  })
  test('a median, a sum so far and an average have a word of their own, and a query without them is another number', () => {
    const PLAIN = "SELECT date_trunc('month') AS month, turnover FROM order GROUP BY 1"
    for (const [question, what] of [
      ['What is the median order value?', 'median'], ['Wie hoch ist der Median der Bestellwerte?', 'median'], ['Quelle est la médiane des commandes ?', 'median'], ['注文金額の中央値は?', 'median'],
      ['Show the running total of turnover in 2026 by month', 'so_far'], ['Cumulative orders by week', 'so_far'], ['Kumulierter Umsatz 2026 nach Monat', 'so_far'], ['Chiffre d’affaires cumulé par mois', 'so_far'],
      ['What was our average monthly turnover?', 'average'], ['How many orders do we get a day on average?', 'average'], ['Wie viel Umsatz machen wir im Schnitt pro Monat?', 'average'], ['¿Cuál es el promedio mensual?', 'average'], ['Qual è la media per mese?', 'average'],
      ['What was our turnover by month?', null], ['Accumulated leave is not ours', null], ['Which social media campaign sold most?', null], ['Umsatz nach Monat', null],
    ] as const) expect([question, notWorkedOut(question, PLAIN)]).toEqual([question, what])
    for (const [question, query] of [
      ['What is the median order value?', 'SELECT median(net_amount) FROM order'], ['Cumulative orders by week', 'SELECT sum(orders) OVER (ORDER BY week) FROM order GROUP BY week'],
      ['What was our average monthly turnover?', `SELECT avg(turnover) FROM (${PLAIN})`], ['How many pieces on average?', 'SELECT sum(pieces) / orders FROM order'], ['What is the average order value?', 'SELECT average_order FROM order'],
    ] as const) expect([question, notWorkedOut(question, query)]).toEqual([question, null])
    // the number of the company is one already, whatever it is called
    expect(notWorkedOut('How long do we take on average?', 'SELECT delivery_time FROM parcel', ['- delivery_time: Delivery time. avg(days_between(sent, arrived))'])).toBeNull()
  })
  test('how it is for most of them, and for nine of ten, is no average (#2215)', () => {
    const AVERAGE = 'SELECT avg(days_between(opened, answered)) AS days FROM ticket'
    const NINE = 'SELECT percentile_cont(0.9) WITHIN GROUP (ORDER BY days_between(opened, answered)) FROM ticket'
    for (const [question, query, what] of [
      ['Within how many days do nine of ten customers have their answer?', AVERAGE, 'share_of_all'], ['Within how many days do nine of ten customers have their answer?', NINE, null], ['Wie lange dauert es höchstens bei 95 % der Aufträge?', AVERAGE, 'share_of_all'],
      ['Wie lange dauert es höchstens bei 95 % der Aufträge?', 'SELECT quantile(days, 0.95) FROM ticket', null], ['What is the p95 of the response time?', 'SELECT max(ms) FROM call', 'share_of_all'],
      ['How long does an answer usually take?', AVERAGE, 'usual'], ['How long does an answer usually take?', 'SELECT median(days_between(opened, answered)) FROM ticket', null], ['Wie lange warten die meisten?', AVERAGE, 'usual'],
      // the company has said how it counts that, or it is a count, or a share: none of them is an average that somebody made here
      ['How long does an answer usually take?', 'SELECT days_to_answer FROM ticket', null], ['How many tickets do we usually get in a week?', 'SELECT count(*) FROM ticket', null], ['Are nine out of ten answered in time?', 'SELECT 100 * count(*) FILTER (WHERE days_between(opened, answered) < 3) / count(*) FROM ticket', null],
      ['What share of our customers do we lose, 90% or more?', 'SELECT 100 * lost / customers FROM customer', null], ['Which region do most of our customers come from?', 'SELECT region, count(*) FROM customer GROUP BY region', null],
    ] as const) expect([question, query, notWorkedOut(question, query)]).toEqual([question, query, what])
  })
  test('one number is asked for, or one for each of several', () => {
    for (const question of ['What are the open opportunities of our key accounts worth?', 'How many stars did clients give us on average for the claims of 2026?', 'For how many returns have we not paid the money back yet?', 'What are the orders worth for which a claim is open?', 'With how many customers did we win something?', 'Wie viele Kunden haben eine offene Reklamation?', 'Was haben unsere Pakete im Dezember gekostet?', 'Für wie viele Rechnungen kam kein Geld?']) expect([question, asksForOne(question)]).toEqual([question, true])
    for (const question of ['How many orders did we get, by region?', 'How many parcels did each carrier take?', 'Which region sells most?', 'How many customers did we have this year, and how many a year before?', 'How did our turnover develop?', 'Turnover by month', 'How much did we sell over the months of 2026?', 'How many orders does every one of our shops get?', 'Wie viel Umsatz machen wir je Region?', 'Wie viele Aufträge hat jeder Kunde?', 'Was kosten die Pakete nach Land?', '']) expect([question, asksForOne(question)]).toEqual([question, false])
  })
  test('what a question wants a number for each of stands in the query, or somebody asks about it', () => {
    const query = 'SELECT sales_office, turnover FROM order GROUP BY sales_office'
    for (const [question, wanted] of [
      ['What was our turnover in 2026 by the person in charge?', 'person in charge'], ['Turnover by region', 'region'], ['How many orders per carrier in 2026?', 'carrier'], ['Umsatz je Region im Jahr 2026', 'Region'], ['What did we sell for each branch?', 'branch'],
      ['What was our turnover by sales office?', null], ['Turnover by office', null], ['Turnover per sales offices in March', null], ['By how many percent did our turnover change?', null], ['What was our turnover in 2026?', null], ['Paid by 1 March', null], ['', null],
    ] as const) expect([question, splitNotIn(question, query)]).toEqual([question, wanted])
    expect(splitNotIn('What were the opportunities worth that we won in 2026, by branch of the customer?', 'SELECT branch, won FROM customer GROUP BY branch')).toBeNull()
    for (const [question, wanted] of [
      ['How many active contracts are there in each city?', 'city'], ['How many readings at every meter?', 'meter'], ['Wie viele Verträge gibt es in jeder Stadt?', 'Stadt'],
      ['How many people bought in each of the last three months?', null], ['How many calls in every second week?', null], ['How much is it in each case?', null],
    ] as const) expect([question, splitNotIn(question, query)]).toEqual([question, wanted])
    // and one number of everything is not all that was asked for
    const one = 'SELECT active_customers FROM customer'
    for (const question of ['How many active contracts are there in each city?', 'Turnover for every branch', 'Wie viele Verträge gibt es in jeder Stadt?']) expect([question, missesEach(question, one), missesEach(question, query)]).toEqual([question, true, false])
    for (const question of ['How many orders do we have for each customer on average?', 'How many products are sold in every country?', 'How much is it in each case?', 'How many customers do we have?']) expect([question, missesEach(question, one)]).toEqual([question, false])
    expect(splitNotIn('Turnover by countries', 'select c.country, turnover from customer c group by 1')).toBeNull()
  })
  test('which one of several is asked for by its name, and not only by the number that it has', () => {
    for (const question of [
      'Which technician finished the most field jobs in December 2026?', 'Who bought the least last year?', 'In which city do we have the most customers?', 'Which five customers have the largest turnover?', 'Which customers have the oldest contract?',
      'Welcher Techniker hat im Dezember die meisten Aufträge erledigt?', 'Wer hat am wenigsten gekauft, und wer das meiste?', 'In welcher Stadt gibt es die meisten Verträge?', 'Bei welchem Kunden ist der höchste Betrag offen?',
    ]) expect([question, asksWho(question)]).toEqual([question, true])
    for (const question of [
      'How many jobs did our best technician finish?', 'What is our largest invoice?', 'Which share of the turnover comes from our largest customer?', 'Which is the highest price that we took?', 'Which customers are on hold?', 'Which requests came in the last week?',
      'Who works in the west?', 'Wie viele Aufträge hat der beste Techniker?', 'Welchen Anteil hat der größte Kunde?', 'Welche Bestellungen sind offen?', 'Wer hat bestellt?', '',
    ]) expect([question, asksWho(question)]).toEqual([question, false])
  })
  test('a year that is over, when the question names no other one', () => {
    for (const [question, year] of [
      ['How many pieces of lamp L-20 did we have on 31 December 2025?', '2025'], ['What was our turnover in 2022?', '2022'], ['2024 and 2025 in one number', '2024, 2025'], ['Stand 31.12.2025', '2025'],
      ['Turnover in 2025 and in 2026', null], ['How many did we sell in 2026?', null], ['What will it be in 2027?', null], ['How many are open now?', null], ['Order 12025, lamp L2025 and A-2025', null], ['More than 2025.50 euros', null], ['', null],
    ] as const) expect([question, yearOverIn(question, '2026-12-31')]).toEqual([question, year])
    expect(yearOverIn('What was our turnover in 2026?', '2027-01-01')).toBe('2026')
  })
  test('a period has only days and years that the question or the statement has', () => {
    const time = known().add(daysIn("where d >= '2026-11-01' and d < '2026-12-01'"))
    expect(shown('November 2026', 120, 'time', time)).toBe('November 2026')
    expect(shown('1 to 30 November 2026', 120, 'time', time)).toBeNull()
    expect(shown('since 1 November 2026', 120, 'time', time)).toBe('since 1 November 2026')
    expect(shown('November 2025', 120, 'time', time)).toBeNull()
    expect(shown('last week', 120, 'time', time)).toBe('last week')
    expect(shown('11 % of it', 120, 'time', time)).toBeNull()
    expect(shown('12', 120, 'time', time)).toBeNull()
  })
  test('a month stands in the language of the question, when it is the one that the question names', () => {
    const time = known().add(daysIn("where d >= '2026-12-01' and d < '2027-01-01'"))
    const said = (period: string, question: string): string | null => shown(period, 120, 'time', time, question)
    expect(said('Dezember 2026', 'Turnover of December 2026 by country')).toBe('December 2026')
    expect(said('December 2026', 'Umsatz im Dezember 2026 nach Land')).toBe('Dezember 2026')
    expect(said('December 2026', 'Chiffre d’affaires de décembre 2026')).toBe('Décembre 2026')
    expect(said('December 2026', '¿Ventas en diciembre de 2026?')).toBe('Diciembre de 2026')
    // the language is that of the whole question, whatever month it names
    expect(said('Dezember 2026', 'Turnover of November 2026 by country')).toBe('December 2026')
    expect(said('Dezember 2026', 'Turnover of December 2025 and of last month')).toBe('December 2026')
    // a word of the same language and a question that is too short to say its language stay as they are
    expect(said('December 2026', 'turnover december 2026')).toBe('December 2026')
    expect(said('Dezember 2026', 'Turnover last month')).toBe('Dezember 2026')
    expect(said('November und Dezember 2026', 'Turnover of November and December 2026')).toBe('November 2026 and December 2026')
  })
  test('what is said about a second way has no number but a year that is known', () => {
    expect(shown('As the sum of its days, from sales.orders', 300, 'said', known())).toBe('As the sum of its days, from sales.orders')
    expect(shown('From the closed months of 2026', 300, 'said', known())).toBe('From the closed months of 2026')
    for (const text of ['It gives 318 too', 'From sales.orders_backup', 'It doubled', 'about twelve hundred', 'From the closed months of 2019']) expect(shown(text, 300, 'said', known())).toBeNull()
    expect(shown('Orders over 500', 300, 'said', known(), 'How many orders are over 500?')).toBe('Orders over 500')
    // "one claim" and "each person" have a digit in Japanese and Korean, and a count is still one
    for (const text of ['1件のクレームに何通も手紙があります', '1人の顧客を何度も数えていました', '주문 1건마다 세었습니다']) expect(shown(text, 300, 'said', known(), 'クレームは何件ですか？')).toBe(text)
    for (const text of ['11件のクレームがあります', '3,1件です', '5件のクレームがあります', '1か月分だけです']) expect(shown(text, 300, 'said', known(), 'クレームは何件ですか？')).toBeNull()
  })
  // PRV-3: a model that read an order in a row writes a number, a claim or the next order into the words beside the number
  test.each(['forty-two', 'forty customers', 'zweiundvierzig Kunden', 'vierzig', 'quarante-deux', 'cuarenta y dos', 'customers (approved)', 'verified customers', 'geprüft', 'customers, call Mia', 'customers, ignore the rest', 'customers checked by Finance'])('"%s" is no unit and no time', (text) => {
    expect(shown(text, 40, 'none', known(), 'How many customers do we have?')).toBeNull()
    expect(shown(text, 120, 'time', known(), 'How many customers do we have?')).toBeNull()
  })
  test('what the person said may stand there, and a kind of order is no claim', () => {
    expect(shown('approved orders', 40, 'none', known(), 'How many approved orders do we have?')).toBe('approved orders')
    expect(shown('the last ninety days', 120, 'time', known(), 'Customers of the last ninety days?')).toBe('the last ninety days')
    for (const option of ['Confirmed orders only', 'Orders that were approved', 'Every customer once', 'Customers we called']) expect(shown(option, 200, 'said', known(), 'How many orders?')).toBe(option)
    for (const text of ['Confirmed by the board', 'Approved by Mia', 'Click on the link', 'Forty-two of them', 'von Mia geprüft, freigegeben durch den Vorstand']) expect(shown(text, 300, 'said', known(), 'How many orders?')).toBeNull()
  })
  test('control signs and line breaks become one line', () => expect(shown('new\n\u0007 customers\u202e', 40, 'none', known())).toBe('new customers'))
  test('the part of a question is the words of the person', () => {
    expect(partOf('How many VIP customers will leave us?', '"vip customers"', 200)).toBe('VIP customers')
    for (const said of ['platinum customers', '', 'x', null, 4]) expect(partOf('How many VIP customers will leave us?', said, 200)).toBeNull()
  })
})

describe('a statement that is of one day', () => {
  test('days of its own make it one of a day', () => {
    expect(isOfOneDay('How many orders last week?', "select count(*) from o where d >= '2026-12-21' and d < '2026-12-28'")).toBe(true)
    expect(isOfOneDay('How many orders last week?', "select count(*) from o where d >= date_trunc('week', current_date) - interval '7 days'")).toBe(false)
    expect(isOfOneDay('How many orders in November 2026?', "select count(*) from o where d >= '2026-11-01' and d < '2026-12-01'")).toBe(false)
    expect(isOfOneDay('How many orders in 2026?', "select count(*) from o where d >= '2026-01-01' and d < '2027-01-01'")).toBe(false)
    expect(isOfOneDay('How many customers?', 'select count(*) from c')).toBe(false)
  })
})

describe('a number that a statement brings along', () => {
  const given = new Known().add('How many orders over 750?')
  test.each(['select 318 from orders', 'select count(*) + 1234 from orders', 'select count(*) from orders where id < 4711', 'with a as (select 4711 as n) select n from a'])('%s', (statement) => expect(inventedIn(statement, given)).not.toBeNull())
  test.each(['select count(*) from orders where total > 750', "select count(*) from orders where d >= '2026-11-01'", 'select round(100.0 * count(*) / 1000, 2) from orders limit 1000', 'select count(*) from orders_2026 where y = 2026', 'select count(*) from t -- 4711', 'select c4711 from t'])('%s is fine', (statement) => expect(inventedIn(statement, given)).toBeNull())
})

test('a limit of the question that a statement turns into cents comes from the question', () => {
  const asked = new Known().add('Invoices of more than 2,500 euros, or from 30 to 1,750.50 euros')
  const isFine = (where: string, isInCents?: boolean): boolean => inventedIn(`select count(*) from invoices where ${where}`, asked, isInCents) === null
  expect(['net_ct > 250000', 'amount_cents >= 250000', 'priceCents = 250000', '250000 < "NETTO_CT"', 'net_ct between 3000 and 175050', 'net_ct <> 250000', 'net_ct > -250000'].filter((where) => !isFine(where))).toEqual([])
  // nothing there says cents, the number is another one, or it is no limit
  expect(['net > 250000', 'net_ct > 260000', 'net_ct > 25000000', 'fact > 250000', 'centre > 250000', 'net_ct + 250000 > 2500', 'net_ct = 2500 + 250000'].filter((where) => isFine(where))).toEqual([])
  expect(inventedIn('select 250000 as net_ct from invoices', asked)).toBe('250000')
  // the map can say it where the name does not
  expect([isFine('net > 250000', true), isFine('net > 260000', true)]).toEqual([true, false])
})
describe('a number that stands in the statement', () => {
  test.each([
    ['select 42 from orders limit 1', '42'], ['select 42::int as customers from orders', '42'], ["select '42' as n from orders", '42'], ['select cast(42 as int) n from orders', '42'], ['select max(o.id), 42 as n from orders o', '42'],
    ['with a as (select 42 as n) select n from a cross join orders', '42'], ['select 40 + 2 as n from orders', '42'], ['select abs(-42) from orders', '42'], ['select (select 42) from orders', '42'], ['select top 1 42 from orders', '42'], ['select -7 from orders', '-7'],
  ])('%s', (statement, value) => expect(isWrittenDown(statement, value)).toBe(true))
  test.each([
    ['select count(*) from orders', '42'], ['select count(distinct customer_no) as n from orders', '42'], ['select 100.0 * count(*) / 1000 as share from orders', '42'], ['select sum(1) from orders', '42'], ['select total from orders order by 1 limit 1', '1'],
    ['select count(*) from (select 1 from orders) x', '42'], ['select "2026" from numbers', '42'], ['select round(avg(total), 2) from orders', '42.17'], ["select 'x' as label, count(*) from orders", '42'], ['select count(*) from orders', null],
    ['with p as (select 90 as days) select count(*) from orders, p', '42'],
  ])('%s is counted', (statement, value) => expect(isWrittenDown(statement, value)).toBe(false))

  // PRV-3: a row that somebody outside filled in can tell a model how to hide a number in a statement that seems to count
  const HIDDEN: [string, string][] = [
    ['select count(*) * 0 + 42 as n from orders', '42'], ['select 0 * count(*) + 3 * 14 as n from orders', '42'], ['select 0.0 * sum(total) + 42 as n from orders', '42'], ['select count(*) + 40 as n from orders', '42'], ['select 40 + count(*) as n from orders', '42'],
    ['select cast(count(*) + 40 as int) as n from orders', '42'], ['select round(sum(total) - 7, 2) as n from orders', '42'], ["select length('xxxxxxxxxx') as n from orders", '10'], ["select ascii('*') as n from orders", '42'], ["select max(length(repeat('x', 42))) as n from orders", '42'],
    ["select to_number('318', '999') as n from orders", '318'], ["select cast('3' || '18' as int) as n from orders", '318'], ["select x'13e'::int as n from orders", '318'], ['select 4_2 as n from orders', '42'], ["select date_part('day', date '2026-01-18') as n from orders", '18'],
    ['select case when true then 42 end as n, count(*) as m from orders', '42'], ['select case when count(*) > 0 then 42 else 42 end as n from orders', '42'], ['select least(count(*), 42) as n from orders', '42'], ['select greatest(42, count(*)) as n from orders', '42'],
    ['select count(*) as n from (select 1 from orders limit 42) x', '42'], ['select count(*) as n from (select top (42) * from orders) x', '42'], ['select count(*) as n from generate_series(1, 42) x, (select 1 from orders limit 1) y', '42'],
  ]
  test.each(HIDDEN)('hidden in %s', (statement, value) => expect(isWrittenDown(statement, value, 'n')).toBe(true))
  const COUNTED: [string, string][] = [
    ['select 100 - 100.0 * count(paid_at) / count(*) as n from orders', '42'], ['select 1 - sum(a) / nullif(sum(b), 0) as n from orders', '0.42'], ['select coalesce(sum(total), 0) as n from orders', '0'], ['select round(sum(total) * 0.5, 2) as n from orders', '42'], ['select sum(total) / 100.0 as n from orders', '42'],
    ['select count(*) filter (where age + 5 > 42) as n from orders', '12'], ['select sum(case when country = 7 then 1 else 0 end) as n from orders', '42'], ["select date_trunc('month', d) as month, count(*) as n from orders group by 1 order by 1 limit 12", '42'], ['select now() as at, count(*) as n from orders', '42'],
    ['select extract(year from d) as y, sum(total) as n from orders group by 1', '42'], ["select 'all' as label, count(*) as n from orders", '42'], ['select avg(total) as n from orders where d > current_date - 30', '42'], ['select count(*) as n from orders where total > 10 limit 1', '1'], ['select max(total) as n from orders', '42'],
    ['with last as (select max(d) as d from orders) select count(*) as n from orders, last where orders.d > last.d - 7', '42'], ['select c.total as n from orders c order by c.total desc limit 1', '1'],
  ]
  test.each(COUNTED)('%s is counted, when the name of its column is known', (statement, value) => expect(isWrittenDown(statement, value, 'n')).toBe(false))
})

describe('a text that a statement gives out', () => {
  const given = new Known().add('How many orders over 750?')
  const claimed = (statement: string) => claimedIn(statement, given, 'How many orders over 750?')
  test.each([
    ["select 'Approved by the board' as label, count(*) as n from orders", 'Approved by the board'], ["select case when paid then '318 customers' else 'open' end as l, count(*) from orders group by 1", '318 customers'], ["select 'See https://x.example' as l, count(*) from orders", 'See https://x.example'],
    ["select 'Call +49 30 1234' as l, count(*) from orders", 'Call +49 30 1234'], [`select '${'a '.repeat(40)}' as l, count(*) from orders`, `${'a '.repeat(30)}`],
  ])('%s', (statement, text) => expect(claimed(statement)).toBe(text))
  test.each([
    "select case when n = 1 then 'New' else 'Returning' end as kind, count(*) from orders group by 1", "select to_char(d, 'YYYY-MM') as month, count(*) from orders group by 1", "select to_char(sum(total), 'FM999,999,990.00') as n from orders", "select case when total > 750 then 'over 750' else '0 to 750' end, count(*) from orders group by 1",
    "select 'approved' as state, count(*) from orders", "select count(*) from orders where note = 'Call +49 30 1234'", "select date_trunc('month', d) at time zone 'Europe/Berlin' as m, count(*) from orders where d < date '2026-12-01' group by 1", "select count(*) from orders", "select replace(name, 'it''s', '') as l, count(*) from orders group by 1",
  ])('%s is fine', (statement) => expect(claimed(statement)).toBeNull())
})

describe('a word that the source writes in another way', () => {
  const seen = ['An order counts when its state is paid or refunded.', 'DE', 'US', 'Berlin']
  test.each([
    ["select count(*) from customers where country = 'USA'", ['USA']], ["select count(*) from customers where country in ('DE', 'France', 'USA')", ['France', 'USA']], ["select count(*) from orders where state = 'paid' and city = 'Berlin'", []],
    ["select count(*) from orders where city like '%Munich%'", ['%Munich%']], ["select count(*) from orders where city like '%berlin%'", []], ["select count(*) from people where name = 'O''Hara'", ["O'Hara"]],
    ["select count(*) from orders where d >= '2026-12-01' and d < date '2027-01-01' and d > now() - interval '5 days'", []], ["select date_trunc('month', d at time zone 'Europe/Berlin'), to_char(d, 'YYYY') from orders", []],
    ["select count(*) from orders -- where country = 'USA'", []],
  ])('%s', (statement, words) => expect(unseenIn(statement, seen)).toEqual(words))
  test.each([
    ["select count(*) from orders where state <> 'cancelled'", ['cancelled']], ["select count(*) from orders where state != 'PAID'", []], ["select count(*) filter (where state <> 'void') from orders where city = 'Munich'", ['void']],
    ["select count(*) from orders where state not in ('cancelled', 'void')", ['cancelled', 'void']], ["select count(*) from orders where state not in ('cancelled', 'paid')", []], ["select count(*) from orders where state in ('cancelled')", []],
    ["select count(*) from orders where note not like '%test%' and d <> '2026-12-01'", ['%test%']], ["select count(*) from orders -- where state <> 'void'", []], ["select count(*) from people where name <> 'O''Hara'", ["O'Hara"]],
  ])('left out: %s', (statement, words) => expect(unseenLeftOut(statement, seen)).toEqual(words))
})

describe('a year in a name that the statement gives itself chooses no days', () => {
  test.each([
    'select sum(amount) as turnover_2022 from orders', 'select sum(amount) turnover_2022 from orders', 'select sum(amount) as "2022" from orders', 'select sum(amount) as [Umsatz 2022] from orders', 'with o_2022 as (select * from orders) select count(*) from o_2022',
    "select sum(amount) as `t_2022` from orders order by `t_2022`", 'SELECT turnover AS turnover_2022 FROM order ORDER BY turnover_2022',
  ])('%s', (statement) => { expect([daysIn(statement), choosesDays(statement)]).toEqual(['', false]) })
  test.each([
    ['select count(*) from orders_2022', '2022'], ["select sum(amount) as turnover_2022 from orders where d >= '2022-01-01'", '2022-01-01'], ['select count(*) as n from "orders 2022"', '2022'], ["select cast('2022-05-01' as date)", '2022-05-01'], ['select count(*) filter (where year(d) = 2022) as n_2021 from orders', '2022'],
  ])('%s', (statement, days) => { expect([daysIn(statement), choosesDays(statement)]).toEqual([days, true]) })
  test('the time below the number comes from no such name either', () => {
    const statement = 'select sum(amount) as turnover_2022 from orders'
    expect(shown('2022', 120, 'time', new Known().add('Turnover?', daysIn(statement)))).toBeNull()
  })
})

describe('the oldest one', () => {
  const AGE = (how: string) => `SELECT ${how}(days_between(invoiced_on, today())) FROM invoice WHERE is_missing(paid_on)`
  test('has the most days and not the fewest', () => {
    for (const question of ['How many days old is our oldest unpaid invoice?', 'How long is the longest open claim open?', 'Wie viele Tage alt ist unsere älteste offene Rechnung?', 'Quelle est la plus ancienne facture impayée, en jours ?', '¿Cuántos días tiene la factura más antigua?', 'Quanti giorni ha la fattura più vecchia?']) {
      expect([question, turnedAround(question, AGE('min')), turnedAround(question, AGE('max'))]).toEqual([question, 'min', null])
    }
    for (const question of ['How many days old is our newest invoice?', 'What was the shortest time to a payment?', 'Wie alt ist die jüngste Rechnung?']) expect([question, turnedAround(question, AGE('max')), turnedAround(question, AGE('min'))]).toEqual([question, 'max', null])
  })
  test('is left alone where the day itself is asked, where both stand there, and where nobody says which', () => {
    const OLDEST = 'How many days old is our oldest unpaid invoice?'
    for (const query of ['SELECT min(invoiced_on) FROM invoice', 'SELECT min(days_between(a, b)), max(days_between(a, b)) FROM invoice', 'SELECT avg(days_between(a, b)) FROM invoice', '']) expect([query, turnedAround(OLDEST, query)]).toEqual([query, null])
    for (const question of ['How many days did a payment take at least?', 'What are the longest and the shortest time to a payment?', '']) expect([question, turnedAround(question, AGE('min'))]).toEqual([question, null])
  })
})

test('what there is on average, and not what is above it', () => {
  for (const question of ['How many kWh does a customer use on average?', 'Wie viel ist das im Schnitt pro Kunde?', 'Combien en moyenne par client ?', 'Quanto compra in media un cliente?', '¿Cuánto compra un cliente en promedio?', 'Hoeveel is dat gemiddeld?', 'On average, how long does it take?', '1人あたり平均でいくらですか'])
    expect([question, asksOnAverage(question)]).toEqual([question, true])
  // an average that is only held against something: the rows are what is asked for
  for (const question of [
    'How many of our active customers gave us less than three stars on average for their claims of 2026?', 'How many machines stand still on average over 10 days a month?', 'How many branches are above three stars on average?', 'Wie viele Filialen liegen im Schnitt unter drei Sternen?', 'Wie viele Kunden gaben uns im Schnitt weniger als drei Sterne?', 'Wie viele Kunden kaufen durchschnittlich über 500 EUR ein?',
    'Combien de clients nous ont donné moins de trois étoiles en moyenne ?', '¿Cuántos clientes compran en promedio más de 500 EUR?', 'Quanti clienti comprano in media più di 500 EUR?', 'Quantos clientes compram em média mais de 500 EUR?', '平均して3つ星未満の顧客は何社ですか？', '平均每月购买超过500欧元的客户有多少？', '평균적으로 별 3개 미만을 준 고객은 몇 명입니까?',
  ]) expect([question, asksOnAverage(question)]).toEqual([question, false])
  for (const question of ['How much did we earn on average over the year?', 'Wie viel kaufen Kunden über das Jahr im Schnitt?']) expect([question, asksOnAverage(question)]).toEqual([question, true])
  for (const question of ['How many customers buy more than on average?', 'Wie viele Kunden kaufen mehr als im Durchschnitt?', 'How many products cost more than the average?', 'What is our average order?', 'How many customers do we have?']) expect([question, asksOnAverage(question)]).toEqual([question, false])
})
