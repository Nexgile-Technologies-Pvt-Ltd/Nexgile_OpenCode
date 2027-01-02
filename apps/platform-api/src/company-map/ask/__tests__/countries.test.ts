import { describe, expect, test } from 'bun:test'
import { countriesIn, countryInMap, countryOfNobody, hasCountry } from '../countries.ts'

const codes = (question: string): string => countriesIn(question).map(({ code }) => code).join(' ')

describe('the countries that a question names', () => {
  test('in every language of the app, in small letters and without the right accents', () => {
    for (const [question, wanted] of [
      ['what we sold in poland this year', 'PL'], ['Umsatz in Österreich', 'AT'], ['umsatz in osterreich', 'AT'], ['ventes en Pologne', 'PL'], ['ventas en México', 'MX'], ['vendite in Svezia', 'SE'], ['vendas na Polônia', 'PL'], ['vendas na Polónia', 'PL'], ['omzet in België', 'BE'],
      ['ポーランドの売上', 'PL'], ['폴란드 매출', 'PL'], ['波兰的销售额', 'PL'], ['पोलैंड में बिक्री', 'PL'], ['المبيعات في بولندا', 'PL'], ['les clients de la Côte d’Ivoire', 'CI'],
    ] as const) expect([question, codes(question)]).toEqual([question, wanted])
  })
  test('by the short names that people use', () => {
    for (const [question, wanted] of [['turnover in the UK', 'GB'], ['USA vs. Germany', 'US DE'], ['in the U.S. last year', 'US'], ['customers in England', 'GB'], ['orders from Holland', 'NL'], ['in den Niederlanden', 'NL'], ['in den Vereinigten Staaten', 'US'], ['Czech Republic', 'CZ']] as const) expect([question, codes(question)]).toEqual([question, wanted])
  })
  test('the longest name, and each of them once', () => {
    for (const [question, wanted] of [['インドネシアの売上', 'ID'], ['Guinea-Bissau', 'GW'], ['Equatorial Guinea', 'GQ'], ['South Korea and North Korea', 'KR KP'], ['France, and France again', 'FR']] as const) expect([question, codes(question)]).toEqual([question, wanted])
  })
  test('and no word that only looks like one, such as the codes', () => {
    for (const question of ['How many parcels did we send in December 2026 by region?', 'is it in the shop, or no, as it is', 'après la réunion', 'que es lo que hay, me di de baja', 'Germanys', 'a polish for lamps', 'DE', '', 'us and them', 'che cosa']) expect([question, codes(question)]).toEqual([question, ''])
  })
  test('has a name that a model reads', () => expect(countriesIn('ポーランドの売上')).toEqual([{ code: 'PL', name: 'Poland' }]))
})

describe('whether a query takes the country', () => {
  test('by a code, by a name in any language, or by the beginning of one', () => {
    for (const value of ["country = 'PL'", "country = 'pl'", "country IN ('DE', 'POL')", "name = 'Polen'", "name LIKE 'Pol%'", "name = 'Poland'", "land = 'Pologne'"]) expect([value, hasCountry('PL', `SELECT turnover FROM order WHERE ${value}`)]).toEqual([value, true])
    for (const value of ["sales_office = 'O'", "country = 'DE'", "region = 'Ost'", "no = 'P'", "1 = 1", "note = ''"]) expect([value, hasCountry('PL', `SELECT turnover FROM order WHERE ${value}`)]).toEqual([value, false])
  })
  test('or by a number of the company that counts this country alone', () => {
    expect(hasCountry('PL', 'SELECT turnover_east FROM order', ['- turnover_east: Turnover in Poland and Czechia.'])).toBe(true)
    expect(hasCountry('PL', 'SELECT turnover_east FROM order', ['- turnover_east: Turnover of the office East.'])).toBe(false)
  })
})

describe('a country that nobody has named', () => {
  const taken = (where: string, said: string, before: string[] = []) => countryOfNobody(`SELECT orders FROM customer WHERE ${where} AND during('2026')`, said, before)?.name ?? null
  test('is told: it came out of an example, and not out of a question', () => {
    const said = 'What was our turnover in Poland in 2026?\nund in den Niederlanden?\nwie viele Bestellungen waren das?'
    expect(taken("country = 'FR'", said, ["SELECT turnover FROM customer WHERE country = 'NL'"])).toBe('France')
    for (const where of ["c.country = 'FR'", "country IN ('NL', 'FR')", "\"Country of the customer\" = 'France' AND country = 'FR'", "land = 'Frankreich'", "billing_country_code = 'fra' OR country = 'FR'", "pays = 'FR'"]) expect([where, taken(where, said)]).toEqual([where, 'France'])
  })
  test('is named by the question, by one before it, or by the query of one before it', () => {
    expect(taken("country = 'NL'", 'und in den Niederlanden?')).toBeNull()
    expect(taken("country IN ('PL', 'NL')", 'Turnover in Poland\nund in den Niederlanden?')).toBeNull()
    expect(taken("country = 'FR'", 'by month', ["SELECT turnover FROM customer WHERE country = 'FR'"])).toBeNull()
  })
  test('is named by its people or its language', () => {
    for (const [where, said] of [
      ["country = 'FR'", 'our French customers'], ["country = 'FR'", 'französische Kunden'], ["country = 'FR'", 'clients français'], ["country = 'NL'", 'niederländische Aufträge'], ["country = 'NL'", 'Dutch orders'], ["country = 'BE'", 'belgische Kunden'], ["country = 'AT'", 'Austrian customers'],
      ["country = 'AT'", 'österreichische Kunden'], ["country = 'PL'", 'polnische Kunden'], ["country = 'ES'", 'Spanish customers'], ["country = 'US'", 'American customers'], ["country = 'GB'", 'British customers'], ["country = 'CH'", 'Swiss customers'], ["country = 'SE'", 'clientes suecos in Sweden'],
    ] as const) expect([where, said, taken(where, said)]).toEqual([where, said, null])
    expect(taken("country = 'FR'", 'our Dutch customers')).toBe('France')
  })
  test('is none in a column of something else, in a comparison the other way round, and where the value is no country', () => {
    for (const where of ["region = 'FR'", "country <> 'DE'", "NOT country = ''", "country = 'XX'", "language = 'FR'", 'turnover > 5', "country IS NULL"]) expect([where, taken(where, 'How many orders?')]).toEqual([where, null])
  })
})

test('where the map says in which country something is', () => {
  const told = `## order: Order
- order_no (number; show, join): Number of the order
- sales_office (text; show, group): Sales office. "N", "O".
## customer: Customer
- name (text; show): Name. "Landhaus Meyer".
- country (text; show, group): Country. "DE", "PL".
Numbers of the company:
- landings (in pages): Country pages.`
  expect(countryInMap(told, [], 'what we sold in poland')).toEqual({ country: 'Poland', code: 'PL', table: 'customer', column: 'country' })
  // a part of a thing is asked as the thing
  expect(countryInMap(told, [{ name: 'order', parts: [] }, { name: 'buyer', parts: ['account', 'customer'] }], 'what we sold in poland')).toMatchObject({ table: 'buyer', column: 'country' })
  for (const [line, column] of [['- billing_country (text; show): Where to.', 'billing_country'], ['- f3 (text; show, group): Land des Kunden.', 'f3'], ['- field_7 (text; show): 国コード.', 'field_7']] as const) expect([line, countryInMap(`## customer: Customer\n${line}`, [], 'Umsatz in Polen')?.column]).toEqual([line, column])
  for (const text of ['', '## order: Order\n- island (text; show): Island.', '## order: Order\n- country_no (number; show): Country.']) expect([text, countryInMap(text, [], 'in poland')]).toEqual([text, null])
  expect(countryInMap(told, [], 'what we sold in the East')).toBeNull()
})

describe('the names that people use, and words that only look like one', () => {
  test.each([
    ['What did we sell in Turkey?', 'TR'], ['Sales in Britain', 'GB'], ['Sales in the US', 'US'], ['US customers', 'US'], ['US-Kunden', 'US'], ['Sales in the UK and the US', 'GB US'], ['Ventes en Grande-Bretagne', 'GB'],
    ['Ventes en Angleterre', 'GB'], ['Ventas en Gran Bretaña', 'GB'], ['Ventas en Inglaterra', 'GB'], ['Vendite in Gran Bretagna', 'GB'], ['Vendite in Inghilterra', 'GB'], ['Vendas na Grã-Bretanha', 'GB'],
    ['Ventes aux Etats Unis', 'US'], ['Ventes aux Pays Bas', 'NL'], ['Umsatz in der Tschechei', 'CZ'], ['Sales in Korea', 'KR'], ['Sales in North Korea', 'KP'], ['Ventes en Corée', 'KR'], ['Sales in the Emirates', 'AE'],
    ['Ventes aux Émirats', 'AE'], ['Hong Kong orders', 'HK'], ['香港的销售额', 'HK'], ['Bosnia', 'BA'], ['Nordmazedonien', 'MK'], ['Macedonia', 'MK'], ['Kosovo', 'XK'], ['Ivory Coast', 'CI'], ['ब्रिटेन में', 'GB'],
    ['यूके में बिक्री', 'GB'], ['अमेरिका में', 'US'], ['यूएई में', 'AE'], ['भारत में', 'IN'], ['المبيعات في السعودية', 'SA'], ['مبيعات الإمارات', 'AE'], ['المبيعات في أمريكا', 'US'], ['بريطانيا', 'GB'], ['مصر', 'EG'],
    ['المبيعات بألمانيا', 'DE'], ['ألمانيا وفرنسا', 'DE FR'], ['للسعودية', 'SA'], ['한국 매출', 'KR'], ['한국에서 매출', 'KR'], ['미국과 영국', 'US GB'], ['인도에서의 매출', 'IN'], ['호주 매출', 'AU'], ['태국 매출', 'TH'], ['대한민국', 'KR'],
    ['タイの売上', 'TH'], ['日本の売上', 'JP'], ['インドの売上', 'IN'], ['インドネシアの売上', 'ID'], ['中国の売上', 'CN'], ['米国の売上', 'US'], ['アメリカとイギリス', 'US GB'], ['韓国', 'KR'], ['Chile', 'CL'], ['Jordan', 'JO'], ['Georgia', 'GE'],
    ['It was a man in Oman', 'OM'], ['China and India', 'CN IN'], ['Romania', 'RO'], ['Niger und Nigeria', 'NE NG'],
  ])('%s', (question, all) => { expect(codes(question).split(' ').toSorted()).toEqual(all.split(' ').toSorted()) })
  test('a tyre is not Thailand, a means of payment is not Sudan, and "us" and "turkey" are words', () => {
    for (const question of [
      'How many kilos of turkey did we sell?', 'Tell us the sales', 'Sales in US$', 'Umsatz in US-Dollar', 'TELL US THE SALES', 'تقرير مالي', 'العام المالي', '결제 수단별 매출', '인도일 기준', '고객이란?', '보호주의', '商品タイプ別の売上', 'タイヤの売上',
      '日本円で売上は？', '日本語の注文', 'インドア用ランプ', 'マリンスポーツ', '中国地方の売上', 'チリソース', 'ネクタイ', 'indie labels', 'a can of chili', 'Roman numbers',
    ]) expect([question, codes(question)]).toEqual([question, ''])
  })
})
