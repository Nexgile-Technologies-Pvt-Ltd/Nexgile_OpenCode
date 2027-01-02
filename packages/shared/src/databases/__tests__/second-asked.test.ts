import { expect, test } from 'bun:test'
import { secondAsked } from '../second-asked.ts'

test('a question for two numbers is known by its words, in every language of the app', () => {
  for (const [question, said] of [
    ['How many credit notes did we write in December, and over what amount?', 'and over what amount'], ['How many transport orders are open, and what are they worth?', 'and what are they worth'], ['Wie viele Aufträge sind offen, und was sind sie wert?', 'und was sind sie wert'], ['How many jobs were opened in 2026 and how much did they cost?', 'and how much'], ['What did we sell in May, and for how much?', 'and for how much'],
    ['How many customers do we have and what is their average turnover?', null], ['How many invoices are open, and what total value do they have?', 'and what total value'],
    ['Wie viele Gutschriften haben wir im Dezember 2026 geschrieben, und über welche Summe?', 'und über welche Summe'], ['Wie viele Aufträge sind offen und in welcher Höhe?', 'und in welcher Höhe'], ['Umsatz im Norden im Dezember 2026, und wie viel im Februar?', 'und wie viel'],
    ['Wie viele Verträge laufen und wie hoch ist die Miete?', 'und wie hoch'], ['Wie viele Rechnungen sind offen und mit welchem Gesamtbetrag?', 'und mit welchem Gesamtbetrag'],
    ["Combien d'avoirs avons-nous émis en décembre, et pour quel montant ?", 'et pour quel montant'], ['Combien de factures et pour combien ?', 'et pour combien'], ['¿Cuántos abonos emitimos en diciembre y por qué importe?', 'y por qué importe'], ['¿Cuántas facturas hay y cuánto suman?', 'y cuánto'],
    ['Quante note di credito abbiamo emesso e per quale importo?', 'e per quale importo'], ['Quantas notas de crédito emitimos e por qual valor?', 'e por qual valor'], ['Hoeveel creditnota’s schreven we en voor welk bedrag?', 'en voor welk bedrag'],
    ['How many bills did we write in November, and on how many days?', 'and on how many'], ['How many orders came in, and from how many customers?', 'and from how many'], ['Wie viele Bestellungen kamen herein, und aus wie vielen Ländern?', 'und aus wie vielen'],
    ['Combien de commandes, et dans combien de pays ?', 'et dans combien'], ['¿Cuántos pedidos hay, y para cuántos clientes?', 'y para cuántos'], ['Quanti ordini sono arrivati, e da quanti clienti?', 'e da quanti'], ['Quantos pedidos temos, e para quantos clientes?', 'e para quantos'],
    ['Hoeveel facturen schreven we, en op hoeveel dagen?', 'en op hoeveel'],
    ['Number and value of the credit notes in December', 'Number and value'], ['Number of credit notes and their total value', 'Number of credit notes and their total value'], ['Anzahl und Summe der Gutschriften im Dezember', 'Anzahl und Summe'], ['Anzahl der Gutschriften und deren Gesamtwert', 'Anzahl der Gutschriften und deren Gesamtwert'],
    ['Nombre et montant des avoirs', 'Nombre et montant'], ['Número y valor de los abonos', 'Número y valor'], ["Numero e importo delle note", 'Numero e importo'], ['Número e valor das notas', 'Número e valor'], ['Aantal en bedrag van de creditnota’s', 'Aantal en bedrag'],
    ['12月のクレジットノートは何件で、金額はいくらですか', '何件で、金額はいくら'], ['12月开了多少张贷项通知单，金额是多少？', '多少张贷项通知单，金额是多少'], ['12월에 대변표는 몇 건이고 금액은 얼마입니까?', '몇 건이고 금액은 얼마'], ['दिसंबर में कितने क्रेडिट नोट लिखे और कितनी राशि के?', 'कितने क्रेडिट नोट लिखे और कितनी राशि'], ['كم إشعارا دائنا أصدرنا وكم المبلغ؟', 'كم إشعارا دائنا أصدرنا وكم المبلغ'],
  ] as const) expect([question, said === null ? null : secondAsked(question)]).toEqual([question, said])
})
test('and one number is one', () => {
  for (const question of [
    'How many customers do we have?', 'And how many of them came over the web?', 'Und wie viele davon sind neu?', '¿Y cuántos son nuevos?', 'Et combien en décembre ?', 'What did we charge for transport and packaging in 2026?', 'How much did customers in Bremen and Hamburg pay?', 'Turnover of pumps and valves in 2026',
    'How many orders and returns came in today?', 'Wie hoch war der Umsatz im Norden und im Süden zusammen?', 'Wie viele Kunden haben Umsatz und offene Posten?', 'Which customers bought lamps and which ones chairs?', 'How many jobs were planned for and done in December?',
    'كم كان متوسط قيمة الطلب الواحد في ديسمبر 2026؟', 'كم متوسط إجمالي الفاتورة؟', '몇 월에 매출 금액이 가장 높았습니까?', '2026년 몇 분기에 총액이 가장 컸나요?', '12月の注文1件あたりの平均金額はいくらですか？',
    '12月の売上はいくらですか', '去年的销售额是多少？', '我们有多少订单金额？', '12월 매출은 얼마입니까?', 'दिसंबर में कितनी बिक्री हुई?', 'كم بلغت المبيعات في ديسمبر؟',
  ]) expect([question, secondAsked(question)]).toEqual([question, null])
})
test('a long text of the same words takes no time', () => {
  const begun = performance.now()
  for (const text of ['number of a b c '.repeat(700), 'and what '.repeat(1_200), 'anzahl und '.repeat(900), '多少'.repeat(5_000), '多少，'.repeat(3_000), 'كم و '.repeat(2_500), '何件で'.repeat(3_000), 'कितने और '.repeat(1_200)]) secondAsked(text)
  expect(performance.now() - begun).toBeLessThan(400)
})
