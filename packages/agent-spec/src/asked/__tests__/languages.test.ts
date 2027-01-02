import { describe, expect, test } from 'bun:test'
import { fold, Question, wordsOf } from '../words.ts'

const has = (question: string, name: string): boolean => new Question([question]).has(name)
describe('a question names what the map calls so', () => {
  const named: [question: string, name: string][] = [
    ['先月の売上はいくらですか', '売上'], ['東京の受注残を教えて', '受注残'], ['未払請求書は何件ありますか', '未払請求書'], ['何人の顧客が注文しましたか', '顧客'], ['ＥＣ売上の推移', 'EC売上'],
    ['上个月的营业额是多少', '营业额'], ['有多少活跃客户', '活跃客户'], ['退货率最高的产品', '退货率'],
    ['지난달 매출은 얼마인가요', '매출'], ['활성 고객이 몇 명인가요', '활성 고객'], ['지역별 미수금을 보여 주세요', '미수금'],
    ["Quel est le chiffre d'affaires de mars", 'Chiffre d’affaires'], ['Combien de clients actifs avons-nous', 'Client actif'], ['les commandes livrées en retard', 'Commande livrée'],
    ['¿Cuántos pedidos abiertos hay?', 'Pedido abierto'], ['Quante fatture sono scadute', 'Fattura'], ['Quantas devoluções houve', 'Devolução'], ['How many active customers', 'Active customer'], ['Wie viele aktive Kunden', 'Aktiver Kunde'],
    ['ما هي المبيعات في مارس', 'مبيعات'], ['كم عدد العملاء الخاملين؟', 'العميل الخامل'], ['كم عميلا لدينا في جدة؟', 'العملاء'], ['عدد الفواتير المفتوحة', 'فاتورة مفتوحة'], ['इस महीने की बिक्री कितनी है', 'बिक्री'], ['ยอดขายเดือนที่แล้วเท่าไร', 'ยอดขาย'],
  ]
  for (const [question, name] of named) test(`"${name}" in "${question}"`, () => expect(has(question, name)).toBe(true))
  const others: [question: string, name: string][] = [
    ['先月の売上はいくらですか', '受注残'], ['كم عدد العاملين؟', 'العميل'], ['كم عدد العملاء النشطين؟', 'العميل الخامل'], ['上个月的营业额是多少', '退货率'], ['지난달 매출은 얼마인가요', '재고'], ['इस महीने के दान', 'दिन'], ['customers, active or not', 'Active customer'], ['Umsatzsteuer im März', 'Umsatz'], ['the order of the list', 'Border'],
  ]
  for (const [question, name] of others) test(`no "${name}" in "${question}"`, () => expect(has(question, name)).toBe(false))
})
describe('of many tables those come first that the question is about', () => {
  const lists: [language: string, question: string, titles: string[], first: string][] = [
    ['ja', '先月、東京の顧客からの返品は何件ですか', ['請求書', '返品', '仕入先', '在庫', '従業員'], '返品'],
    ['zh', '上个月哪个供应商延迟发货最多', ['发票', '客户', '供应商', '库存', '员工'], '供应商'],
    ['ko', '지난달 거래처별 반품은 몇 건인가요', ['송장', '재고', '반품', '직원', '계약'], '반품'],
    ['fr', 'Combien de factures impayées en mars', ['Commande', 'Facture', 'Client', 'Stock', 'Employé'], 'Facture'],
    ['it', 'Quante fatture non sono pagate', ['Ordine', 'Fattura', 'Cliente', 'Magazzino', 'Dipendente'], 'Fattura'],
  ]
  for (const [language, question, titles, first] of lists) test(language, () => {
    const fits = new Question([question]).fits(titles.map((title) => [{ words: wordsOf(title), weight: 6 }]))
    expect(titles[fits.indexOf(Math.max(...fits))]).toBe(first)
    expect(fits.filter((one) => one === Math.max(...fits)).length).toBe(1)
  })
  test('a column whose title the question says', () => {
    expect(new Question(['地域ごとの平均単価']).fitsColumn('f12', { type: 'string', title: '地域' } as never)).toBe(true)
    expect(new Question(['지역별 매출']).fitsColumn('f12', { type: 'string', title: '지역' } as never)).toBe(true)
  })
})
test('what somebody chose for a word is found again however it is written', () => {
  expect([fold('Umsätze'), fold('UMSÄTZE'), fold('ﾊﾞｲﾔｰ'), fold('매출'.normalize('NFD')), fold('Straße')]).toEqual(['umsatze', 'umsatze', 'バイヤー', '매출', 'strasse'])
  expect(fold('दिन')).not.toBe(fold('दान'))
})
test('a long talk is read in a moment', () => {
  const question = new Question(Array.from({ length: 200 }, (_, at) => `先月の売上はいくらですか customers of region ${at} and the orders of the month`))
  const from = performance.now()
  for (let at = 0; at < 10_000; at++) question.has(`orders of region ${at}`)
  expect(performance.now() - from).toBeLessThan(1_500)
})
test('so is one in Arabic, whose plurals do not begin as their words do', () => {
  const question = new Question(Array.from({ length: 200 }, (_, at) => `كم عدد العملاء الخاملين في المنطقة ${at} وكم بلغت قيمة الفواتير المفتوحة`))
  const from = performance.now()
  for (let at = 0; at < 1_000; at++) question.has(`طلبات المنطقة ${at}`)
  expect(question.has('عميل خامل')).toBe(true)
  expect(performance.now() - from).toBeLessThan(1_500)
})
