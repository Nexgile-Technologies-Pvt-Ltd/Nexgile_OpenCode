import { describe, expect, test } from 'bun:test'
import { documentEvidence } from '../../evidence/document.ts'
import { evidenceOf, saysDays } from '../../drafting/numbers/index.ts'
import { countsFirstDay } from '../../drafting/numbers/evidence.ts'
import { QuoteBook, readDocument } from '../../from-documents/index.ts'
import { compareTexts, isSameTerm } from '../../sayings/index.ts'
import { checkMeanings, holdsFromOf, holdsSentence, isMadeOf, nameKey, standsIn } from '../index.ts'

/** A handbook of the same made-up company in each language: what a word means, its other names, and a sentence that says nothing of it. */
const HANDBOOKS = {
  ja: { text: '# 営業ハンドブック\n\n2026年10月1日改訂\n\n## 顧客\n\n休眠顧客とは、90日以上注文のない顧客のことです。スリープ顧客とも呼びます。売上は返品を除いた金額です。', word: '休眠顧客', quote: '休眠顧客とは、90日以上注文のない顧客のことです。', also: 'スリープ顧客', other: '新規顧客', from: '2026-10-01' },
  zh: { text: '# 销售手册\n\n生效日期：2026年10月1日\n\n## 客户\n\n沉默客户是指90天以上没有订单的客户。也叫休眠客户。营业额不包括退货。', word: '沉默客户', quote: '沉默客户是指90天以上没有订单的客户。', also: '休眠客户', other: '新客户', from: '2026-10-01' },
  ko: { text: '# 영업 핸드북\n\n시행일: 2026년 10월 1일\n\n## 고객\n\n휴면 고객은 90일 이상 주문이 없는 고객입니다. 비활성 고객이라고도 합니다. 매출은 반품을 제외합니다.', word: '휴면 고객', quote: '휴면 고객은 90일 이상 주문이 없는 고객입니다.', also: '비활성 고객', other: '신규 고객', from: '2026-10-01' },
  fr: { text: "# Manuel des ventes\n\nEn vigueur depuis le 1er octobre 2026\n\n## Clients\n\nUn client dormant est un client sans commande depuis 90 jours. On l'appelle aussi client inactif. Le chiffre d'affaires ne comprend pas les retours.", word: 'Client dormant', quote: 'Un client dormant est un client sans commande depuis 90 jours.', also: 'client inactif', other: 'nouveau client', from: '2026-10-01' },
  es: { text: '# Manual de ventas\n\nVigente desde el 1 de octubre de 2026\n\n## Clientes\n\nUn cliente inactivo es el que no ha hecho ningún pedido en 90 días. También se llama cliente dormido.', word: 'Cliente inactivo', quote: 'Un cliente inactivo es el que no ha hecho ningún pedido en 90 días.', also: 'cliente dormido', other: 'cliente nuevo', from: '2026-10-01' },
  ar: { text: '# دليل المبيعات\n\n## العملاء\n\nالعميل الخامل هو الذي لم يطلب شيئا منذ 90 يوما. ويسمى أيضا العميل النائم.', word: 'العميل الخامل', quote: 'العميل الخامل هو الذي لم يطلب شيئا منذ 90 يوما.', also: 'العميل النائم', other: 'العميل الجديد', from: null },
} as const

describe('a handbook in another language', () => {
  for (const [language, { text, word, quote, also, other, from }] of Object.entries(HANDBOOKS)) test(language, () => {
    const document = readDocument({ name: `${language}.md`, text })
    const said = (names: string[]) => checkMeanings({ meanings: [{ word, about: 'word', also: names, tables: [], quotes: [{ block: 0, quote }] }], dates: [], in_charge: [] }, { blocks: document.blocks }, new QuoteBook(document))
    const { meanings: [found], notTaken } = said([also, other])
    expect(found).toMatchObject({ word, also: [also] })
    expect(found!.sentences.map((one) => one.text)).toEqual([quote])
    // what nobody wrote is no other name of it
    expect(notTaken.names).toBe(1)
    expect(holdsFromOf(document)).toBe(from)
  })
})

describe('whether a name is in a text', () => {
  for (const [text, name] of [['当社の売上は返品を除く金額です。', '売上'], ['我们的营业额不包括退货。', '营业额'], ['매출은 반품을 제외합니다.', '매출'], ['รายได้ไม่รวมสินค้าคืน', 'รายได้'], ['Les délais de livraison', 'Délai de livraison'], ['लक्ष्य से कम कीमत', 'कीमत']] as const) test(`"${name}"`, () => expect(isMadeOf(name, text)).toBe(true))
  for (const [text, name] of [['当社の売上は返品を除く金額です。', '受注残'], ['매출은 반품을 제외합니다.', '재고'], ['दान', 'दिन']] as const) test(`not "${name}"`, () => expect([isMadeOf(name, text), standsIn(text, name)]).toEqual([false, false]))
  test('two names are one only when they say the same', () => {
    expect([nameKey('고객들'), nameKey('지역별 매출')]).toEqual([nameKey('고객'), nameKey('매출 지역')])
    expect(isSameTerm('활성 고객', '활성 고객은')).toBe(true)
    for (const [one, other] of [['दिन', 'दान'], ['はつか', 'ばつが'], ['売上', '売上原価'], ['客户', '客户数']] as const) expect([isSameTerm(one, other), nameKey(one) === nameKey(other)]).toEqual([false, false])
  })
})

describe('a sentence of a paper that somebody may not open', () => {
  const closed = '休眠顧客とは、90日以上注文のない顧客のことです。'
  for (const words of [closed, `${closed}担当は営業部です。`, '90日以上注文のない顧客', '休眠顧客とは、90日以上注文のない顧客のことです']) test(`is seen in "${words}"`, () => expect(holdsSentence(words, [closed])).toBe(true))
  for (const words of ['休眠顧客', '顧客', '30日以上注文のない顧客のことです。']) test(`is not in "${words}"`, () => expect(holdsSentence(words, [closed])).toBe(false))
})

describe('what a sentence says of a number', () => {
  const times: [text: string, days: number][] = [
    ['90日以内に注文した顧客', 90], ['3か月以内', 90], ['三ヶ月以上', 90], ['1年以内', 365], ['2週間以内に出荷', 14], ['90天内有订单的客户', 90], ['三个月内', 90], ['两周内', 14], ['十五天', 15], ['90일 이내', 90], ['3개월 이내', 90], ['두 달 동안', 60],
    ['depuis trois mois', 90], ['il y a un an', 365], ['en los últimos tres meses', 90], ['hace más de un mes', 30], ['entro due settimane, cioè 14 giorni', 14], ['nos últimos 90 dias', 90],
  ]
  for (const [text, days] of times) test(`${days} days in "${text}"`, () => expect([evidenceOf([text]).hasNumber(days, true), saysDays([text])]).toEqual([true, true]))
  for (const text of ['A customer with an order that is due once.', 'Um eine Bestellung, sei es auch nur eine.', '4月の売上', 'Mes clients']) test(`no time in "${text}"`, () => expect([saysDays([text]), evidenceOf([text]).hasNumber(365, true), evidenceOf([text]).hasNumber(30, true)]).toEqual([false, false, false]))
  for (const [text, code] of [['金額は円で表示', 'JPY'], ['10,000円以上', 'JPY'], ['以人民币计算', 'CNY'], ['10000원 이상', 'KRW'], ['ユーロで', 'EUR'], ['en dólares', 'USD']] as const) test(`${code} in "${text}"`, () => expect(evidenceOf([text]).hasCurrency(code)).toBe(true))
  test('the first of these days counts', () => expect([['この90日の初日は今日です。', 90], ['今天是这90天的第一天。', 90], ['오늘이 90일의 첫날입니다.', 90], ['90日以内', 90]].map(([text, days]) => countsFirstDay([text as string], days as number))).toEqual([true, true, true, false]))
})

test('a sentence that was changed is found again', () => {
  const text = '# 顧客\n\n休眠顧客とは、120日以上注文のない顧客のことです。売上は返品を除いた金額です。'
  const now = { book: new QuoteBook(readDocument({ name: 'ja.md', text })), digest: 'sha256:new' }
  const { missing } = documentEvidence({ ref: 'ja.md', sentences: [{ quote: '休眠顧客とは、90日以上注文のない顧客のことです。', digest: 'sha256:old' }] } as never, now)
  expect(missing[0]!.instead).toBe('Perhaps it is this one now: “休眠顧客とは、120日以上注文のない顧客のことです。”')
})
test('two sentences say the same in Korean and Japanese', () => expect([compareTexts('매출은 반품을 제외합니다.', '매출은 반품을 제외합니다'), compareTexts('90日以内の注文。', '90日以内の注文')]).toEqual([{ is: 'same' }, { is: 'same' }]))
