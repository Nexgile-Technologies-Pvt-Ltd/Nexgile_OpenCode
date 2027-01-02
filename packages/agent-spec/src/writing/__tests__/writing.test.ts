import { describe, expect, test } from 'bun:test'
import { bareWord, inLatin, isArabicFormOf, isDense, placeOfWords, plainForm, tellingWords, writtenWords } from '../index.ts'

describe('the words of a text', () => {
  const texts: [text: string, words: string[]][] = [
    ['Open orders, Q3 (net)', ['Open', 'orders', 'Q3', 'net']],
    ["Chiffre d’affaires de l'année", ['Chiffre', 'd', 'affaires', 'de', 'l', 'année']],
    ['Выручка по клиентам', ['Выручка', 'по', 'клиентам']],
    ['先月の売上はいくらですか？', ['先月', 'の', '売上', 'は', 'いくら', 'です', 'か']],
    ['2026年第3四半期のEC売上', ['2026', '年', '第', '3', '四半期', 'の', 'EC', '売上']],
    ['ハードウェアの返品', ['ハードウェア', 'の', '返品']],
    ['我们的营业额不包括退货。', ['我们', '的', '营业', '额', '不', '包括', '退', '货']],
    ['지난달 지역별 매출은 얼마인가요?', ['지난달', '지역', '매출', '얼마인가요']],
    ['ग्राहक की कीमत', ['ग्राहक', 'की', 'कीमत']],
    ['ما هي المبيعات؟', ['ما', 'هي', 'مبيعات']],
    ['', []],
    [' -- ', []],
  ]
  for (const [text, words] of texts) test(`of "${text}"`, () => expect(writtenWords(text)).toEqual(words))
  test('are found again in a text, whatever stands around them', () => {
    const terms = { ja: '売上 受注残 出荷遅延 返品率 在庫回転率 新規顧客 休眠顧客 解約率 未払請求書 仕入先 平均単価 クレーム 納期遵守率 お客様'.split(' '), zh: '营业额 毛利率 未结订单 延迟发货 退货率 活跃客户 沉默客户 应收账款 供应商 客单价 成交率 门店'.split(' ') }
    const around = { ja: ['先月の{}はいくらですか', '{}が一番多い地域は？', '今年の{}と去年の{}を比べて', '{}とは、確定した金額のことです。'], zh: ['上个月的{}是多少', '{}最高的地区', '{}不包括税。', '今年{}和去年{}对比'] }
    for (const language of ['ja', 'zh'] as const) for (const term of terms[language]) for (const text of around[language]) {
      const whole = ` ${writtenWords(text.replaceAll('{}', term)).join(' ')} `
      expect(whole).toContain(` ${writtenWords(term).join(' ')} `)
    }
  })
})

describe('accents', () => {
  for (const [written, plain] of [['CAFÉ', 'cafe'], ['Umsätze', 'umsatze'], ['Straße', 'strasse'], ['Søren', 'soren'], ['commande livrée', 'commande livree'], ['devoluções', 'devolucoes'], ['ﬁnal', 'final'], ['مَبيعات', 'مبيعات'], ['ё', 'е']] as const) test(`"${written}" is "${plain}"`, () => expect(plainForm(written)).toBe(plain))
  for (const word of ['が', 'バス', 'कीमत', 'दिन', 'สินค้า', '매출']) test(`"${word}" has none`, () => expect(plainForm(word.normalize('NFD'))).toBe(word))
  test('letters of half a width are the usual ones', () => expect(plainForm('ﾊﾝﾊﾞｲ')).toBe('ハンバイ'))
})

describe('a word without what is written onto it', () => {
  for (const [written, bare] of [['매출은', '매출'], ['매출에서는', '매출'], ['고객들의', '고객'], ['고객이라고도', '고객'], ['업체라는', '업체'], ['지역별', '지역'], ['회의', '회의'], ['미수금', '미수금'], ['المبيعات', 'مبيعات'], ['بالمبيعات', 'مبيعات'], ['الى', 'الى'], ['orders', 'orders'], ['売上', '売上']] as const) test(`"${written}"`, () => expect(bareWord(written)).toBe(bare))
})

describe('where words stand in a text', () => {
  const there: [text: string, words: string][] = [
    ['an open order is', 'open order'], ['当社の売上は返品を除く金額です。', '売上'], ['受注残は、まだ出荷していない注文の合計です。', '受注残'], ['我们的营业额不包括退货。', '营业额'], ['매출은 반품을 제외합니다.', '매출'],
    ['활성 고객에게는 90일 이내', '활성 고객'], ['รายได้ไม่รวมสินค้าคืน', 'รายได้'], ['لا تشمل المبيعات المرتجعات', 'مبيعات'], ['apiの設定', 'api'], ['कीमत है', 'कीमत'], ['(net)', 'net'], ['net', 'net'],
  ]
  for (const [text, words] of there) test(`"${words}" in "${text}"`, () => expect(text.slice(placeOfWords(text, words)).startsWith(words)).toBe(true))
  for (const [text, words] of [['reordered', 'order'], ['orders', 'order'], ['매출액은', '매출'], ['순매출은', '매출'], ['कीमती', 'कीमत'], ['клиентский', 'клиент'], ['anything', '']] as const) test(`not "${words}" in "${text}"`, () => expect(placeOfWords(text, words)).toBe(-1))
  test('the second time counts where the first is a part of another word', () => expect(placeOfWords('reorder, then order', 'order')).toBe(14))
})

test('two signs of these writings say as much as a long word of ours', () => {
  expect(['売上', '客户', '人', 'バス', '매출', 'お客'].filter((word) => !isDense(word))).toEqual([])
  expect(['の', 'です', 'いくら', 'DE', 'net', 'का', 'в', '90', '액'].filter(isDense)).toEqual([])
})
test('the words that say something by themselves, in one form', () => {
  expect(tellingWords('How many of the 120 Factures Impayées are in EU?')).toEqual(['how', 'many', 'the', '120', 'factures', 'impayees', 'are'])
  expect(tellingWords('売上はいくらですか')).toContain('売上')
  expect(tellingWords('매출은 얼마')).toEqual(['매출', '얼마'])
})
describe('a name in Latin letters', () => {
  test.each([
    ['고객', 'gogaek'], ['정시 출고율', 'jeongsi chulgoyul'], ['매출액', 'maechulaek'], ['주문_ID', 'jumun_ID'], ['キャンペーン', 'kyanpen'], ['しゃちょう', 'shachou'], ['チェック', 'chekku'], ['マッチ', 'matchi'], ['ﾌｧｲﾙ', 'fairu'], ['ヴィラ', 'vira'],
    ['Заказ', 'zakaz'], ['Платёжный день', 'platezhnyi den'], ['Πελάτες', 'pelates'], ['Τιμολόγιο αυτό', 'timologio afto'], ['Größe', 'Größe'], ['Orders', 'Orders'], ['', ''],
  ])('"%s" is "%s"', (name, latin) => expect(inLatin(name)).toBe(latin))
  test('what Chinese signs do not say stays, and the signs of Japanese beside them', () => { for (const name of ['顧客', '返品リスト', '客户表', 'العملاء', 'ลูกค้า']) expect(inLatin(name)).toBe(name) })
})

describe('the forms of a word in Arabic', () => {
  const word = (text: string): string => writtenWords(plainForm(text))[0]!
  test.each([
    ['عميل', 'العملاء'], ['الخامل', 'الخاملين'], ['طلب', 'طلبات'], ['فاتورة', 'الفواتير'], ['منتج', 'منتجات'], ['شركة', 'الشركات'], ['موظف', 'الموظفون'], ['شهر', 'أشهر'], ['سعر', 'الأسعار'], ['متجر', 'متاجر'], ['عقد', 'العقود'],
    ['تقرير', 'التقارير'], ['مشروع', 'مشاريع'], ['بضاعة', 'البضائع'], ['ضريبة', 'ضرائب'], ['وكيل', 'وكلاء'], ['عميل', 'عميلًا'], ['نوع', 'أنواع'],
  ])('"%s" and "%s" are one word', (one, other) => { expect(isArabicFormOf(word(one), word(other))).toBe(true); expect(isArabicFormOf(word(other), word(one))).toBe(true) })
  test.each([
    ['عميل', 'عامل'], ['كتاب', 'كاتب'], ['طلب', 'طالب'], ['عميل', 'عمل'], ['شركة', 'شريك'], ['مبيعات', 'مشتريات'], ['ربح', 'رابح'], ['عوامل', 'عميل'], ['منتج', 'منتجع'], ['فاتورة', 'فترة'], ['customer', 'customers'], ['דוח', 'דוחות'],
  ])('"%s" and "%s" are two', (one, other) => expect(isArabicFormOf(word(one), word(other))).toBe(false))
})
