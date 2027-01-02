import { expect, test } from 'bun:test'
import { moneyNotCounted } from '../money-asked.ts'

test('a question that wants money, and a number that is something else', () => {
  for (const [question, said] of [
    ['What did we sell of each product group in 2026, in euros?', 'in euros'],
    ['Turnover of 2026 by month (EUR)', '(EUR)'],
    ['What are the open offers worth, in US dollars?', 'in US dollars'],
    ['Sales per region in thousands of euros', 'in thousands of euros'],
    ['How many euros did we sell in May?', 'How many euros'],
    ['Stock by plant in €', 'in €'],
    ['Stock by plant in EUR', 'in EUR'],
    ['Was haben wir 2026 je Warengruppe verkauft, in Tsd. Euro?', 'in Tsd. Euro'],
    ['Lagerwert je Werk in Schweizer Franken', 'in Schweizer Franken'],
    ["Qu'avons-nous vendu en milliers d'euros ?", "en milliers d'euros"],
    ['¿Qué vendimos en 2026, en euros?', 'en euros'],
    ['Cosa abbiamo venduto nel 2026, in euro?', 'in euro'],
    ['O que vendemos em 2026, em milhares de euros?', 'em milhares de euros'],
    ['2026年に商品グループごとに何をユーロで売りましたか', 'ユーロで'],
    ['2026년에 제품군별로 얼마나 팔았나요, 유로로', '유로로'],
    ['按欧元计算每个产品组的销售', '欧元计'],
  ] as const) expect([question, moneyNotCounted(question, 'pieces')]).toEqual([question, said])
})

test('nothing is said where the number is money, where it has no unit, and where the question counts something', () => {
  const sold = 'What did we sell in 2026, in euros?'
  for (const unit of ['EUR', 'eur', '€', 'euros', 'T€', 'kEUR', 'EUR per order', 'USD', 'Mio. Euro', 'turnover', 'net amount', 'ユーロ', '유로', null, '', ' ']) expect([unit, moneyNotCounted(sold, unit)]).toEqual([unit, null])
  for (const question of [
    'How many invoices did we write in euros?', 'Wie viele Rechnungen in Euro haben wir geschrieben?', 'Combien de factures en euros avons-nous ?', 'Number of orders paid in EUR', 'ユーロで払われた注文は何件ですか',
    'How many orders above 500 EUR came in May?', 'How many euro pallets did we ship in May?', 'Pieces sold of the Euro-Palette in 2026', 'How many customers do we have in Europe?',
    'What did we try in cop cars?', 'Claims in May', '병원으로 간 배송은 몇 건입니까', '직원으로 등록된 사람 목록', 'What is the euro area?',
  ]) expect([question, moneyNotCounted(question, 'pieces')]).toEqual([question, null])
})
test('money in Hindi and in Arabic, and no count of things', () => {
  for (const question of [
    'यूरो में कितनी बिक्री?', 'كم بعنا باليورو؟', 'المبيعات بالدولار', '売上をユーロで',
  ]) expect([question, moneyNotCounted(question, 'pieces') !== null]).toEqual([question, true])
  for (const question of [
    'यूरो में कितने ऑर्डर?', 'كم طلبًا باليورو؟', 'عدد الطلبات باليورو', 'हमने कितने बेचे?', 'कितने टुकड़े',
  ]) expect([question, moneyNotCounted(question, 'pieces')]).toEqual([question, null])
  for (const unit of ['يورو', 'यूरो', 'हज़ार रुपये', 'EUR']) expect([unit, moneyNotCounted('كم بعنا باليورو؟', unit)]).toEqual([unit, null])
})
