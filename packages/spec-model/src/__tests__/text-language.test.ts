/** LNG-2: telling the language of a text: short, long, mixed and technical ones, codes, emoji and other languages. */
import { describe, expect, test } from 'bun:test'
import { detectLanguage, isTextLanguage, type TextLanguage } from '../text-language.ts'

const SENTENCES: ReadonlyArray<[TextLanguage, string]> = [
  ['en', 'All invoices are kept for ten years.'],
  ['de', 'Alle Rechnungen werden zehn Jahre aufbewahrt.'],
  ['fr', 'Toutes les factures doivent être archivées pendant dix ans.'],
  ['es', 'Las facturas se conservan durante diez años.'],
  ['it', 'Le fatture sono conservate per dieci anni.'],
  ['nl', 'Alle facturen worden tien jaar bewaard.'],
  ['pt', 'As faturas são guardadas durante dez anos.'],
  ['ja', '請求書は十年間保存します。'],
  ['zh', '发票保存十年。'],
  ['ko', '청구서는 10년 동안 보관합니다.'],
  ['th', 'เก็บใบแจ้งหนี้ไว้สิบปี'],
]

describe('detectLanguage', () => {
  test.each(SENTENCES.map(([l, s]) => [l, s] as const))('%s: one sentence', (language, sentence) => {
    expect(detectLanguage(sentence)).toBe(language)
  })

  test('a text of a few codes, code, a table or symbols says nothing', () => {
    for (const text of ['', '   ', 'RE-2024-17', 'const x = await fetch(url)', 'id;name;amount\n1;Smith;20\n2;Jones;30', '🙂🙂 🎉', '1234 5678', 'SKU AB12DE-7, AB13LE-9, AB14LA-1']) expect([text, detectLanguage(text)]).toEqual([text, null])
  })

  test('code, addresses and tags in a German text do not count', () => {
    const text = 'Die Rechnung wird mit `the invoice of the month` geprüft, siehe https://example.test/the/of/and/to/in und\n```\nif this is not the end of the file then return to the start\n```\n<a title="of the and to in">hier</a>.'
    expect(detectLanguage(text)).toBe('de')
  })

  test('a user story is English, whose small words "a" and "I" Italian has too', () => {
    expect(detectLanguage('**User Story:** As a caller, I want to leave a message, so that I am called back')).toBe('en')
    expect(detectLanguage('As a tester I want a report')).toBe('en')
    expect(detectLanguage('Come cliente voglio inviare i documenti a un collega, così i dati arrivano a tutti')).toBe('it')
    expect(detectLanguage('Como cliente quero enviar a fatura a um colega, para que a receba a tempo')).toBe('pt')
  })

  test('a short English page about a tariff "Plus" is not French, and one word said often is no language', () => {
    expect(detectLanguage('A paused contract costs 2.50 euros a month.\n| Tariff | Longest |\n| --- | --- |\n| Plus | 90 days |')).not.toBe('fr')
    expect(detectLanguage('Plus tariff, 20 euros. Plus tariff XL, 30 euros. Plus family.')).toBeNull()
    expect(detectLanguage('Tariff A, 10 GB. Tariff A, 20 GB. Tariff A, 30 GB.')).toBeNull()
    expect(detectLanguage('Une pause coûte plus cher après trois mois.')).toBe('fr')
  })

  test('paths and names of code between English words do not count', () => {
    const text =
      '- #[[file:shop/billing//apps/api/src/orders/a/i/store.go]] keeps the orders in `orders`.\n- The S6a client in apps/i/di/la/src/s6a_relay.py sends a request with read_all_i and v2 to s6a_proxy.\n- lte/cloud/go/services/x/del/y.go answers the caller.'
    expect(detectLanguage(text)).toBe('en')
    expect(detectLanguage('apps/a/i/the/of.go read_the_of the_and_to s6a s6a s6a shop-2-of-the')).toBeNull()
  })

  test('Japanese with English names is Japanese, and Han characters without kana are Chinese', () => {
    expect(detectLanguage('APIのレスポンスは JSON で返す')).toBe('ja')
    expect(detectLanguage('請求書保存期間')).toBe('zh')
    expect(detectLanguage('ﾃﾞｰﾀを保存する')).toBe('ja')
  })

  test('a language that is not one of ours is not taken for one', () => {
    for (const text of ['Fakturor sparas i tio år och får inte raderas innan dess.', 'Faktury przechowuje się przez dziesięć lat w archiwum firmy.', 'Счета хранятся в течение десяти лет.', 'Faturalar on yıl boyunca saklanır ve silinemez.']) expect([text, detectLanguage(text)]).toEqual([text, null])
  })

  test('an even mix of two languages is not certain, a clear majority is', () => {
    expect(detectLanguage('Die Rechnung ist da. The invoice is here. Der Betrag ist hoch. The amount is high.')).toBeNull()
    expect(detectLanguage('Die Rechnung ist da und der Betrag wird bis zum Ende des Monats bezahlt. Please note.')).toBe('de')
  })

  test('letters written as a base and a mark are the same letters', () => {
    expect(detectLanguage('Für die Prüfung müssen alle Belege da sein.'.normalize('NFD'))).toBe('de')
  })

  test('only the beginning of a very long text is read, in little time', () => {
    const started = performance.now()
    expect(detectLanguage('Die Rechnung wird geprüft und dann bezahlt. '.repeat(50_000))).toBe('de')
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

test('isTextLanguage', () => {
  expect(isTextLanguage('de')).toBe(true)
  for (const v of ['DE', 'german', '', null, 4]) expect(isTextLanguage(v)).toBe(false)
})
