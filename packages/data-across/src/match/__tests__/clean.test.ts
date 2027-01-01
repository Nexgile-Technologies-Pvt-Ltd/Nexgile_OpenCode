import { describe, expect, test } from 'bun:test'
import { isSameWord, isSlip, wordOf } from '../clean/letters.ts'
import { cleanName } from '../clean/names.ts'
import { cleanDay, cleanNumber, isNothing } from '../clean/nothing.ts'
import { cleanCountry, cleanPostalCode, cleanStreet, cleanTown } from '../clean/places.ts'
import { cleanMail, cleanPhone, phonesIn } from '../clean/reach.ts'
import { cleanRecord } from '../record.ts'

const words = (text: string) => cleanName(text)?.words.map(({ written }) => written).join(' ')
const named = (text: string) => { const name = cleanName(text); return name && [name.words.map(({ written }) => written).sort().join(' '), name.form, name.age] }

describe('names of companies', () => {
  test.each([
    // Germany
    ['Nordwerk Handels GmbH & Co. KG', 'nordwerk handels', 'gmbh kg'], ['Nordwerk Handels GmbH und Co. KG', 'nordwerk handels', 'gmbh kg'], ['Nordwerk UG (haftungsbeschränkt) u. Co. KG', 'nordwerk', 'gmbh kg'], ['Nordwerk AG und Co. OHG', 'nordwerk', 'ag kg'], ['Nordwerk und Co. KG', 'nordwerk', 'kg'], ['NORDWERK HANDELS GMBH + CO KG', 'nordwerk handels', 'gmbh kg'], ['Nordwerk AG', 'nordwerk', 'ag'], ['Nordwerk AG Hamburg', 'nordwerk hamburg', 'ag'],
    ['Firma Müller Bau G.m.b.H.', 'mueller bau', 'gmbh'], ['Lumera UG (haftungsbeschränkt)', 'lumera', 'ug'], ['Bäckerei Krüger e.K.', 'baeckerei krueger', 'ek'], ['Turnverein Talheim 1899 e. V.', 'turnverein talheim 1899', 'ev'],
    // France
    ['SARL Dupont & Fils', 'dupont', 'sarl'], ['Société Velmora S.A.S.', 'velmora', 'sas'], ['Ets. Garnier SA', 'garnier', 'sa'], ['Velmora SASU', 'velmora', 'sas'],
    // The United Kingdom
    ['The Kestrel Trading Company Limited', 'kestrel trading', 'ltd'], ['Kestrel Trading Co. Ltd.', 'kestrel trading', 'ltd'], ['Kestrel plc', 'kestrel', 'plc'], ['Hart & Lowe LLP', 'hart lowe', 'llp'],
    // Poland
    ['P.H.U. Brzoza Sp. z o.o.', 'p h u brzoza', 'zoo'], ['Brzoza spółka z ograniczoną odpowiedzialnością', 'brzoza', 'zoo'], ['Brzoza Spółka Akcyjna', 'brzoza', 'sa'], ['Dąb i Syn sp. j.', 'dab syn', 'sp j'],
    // The United States
    ['Halden Tools, Inc.', 'halden tools', 'inc'], ['Halden Tools Incorporated', 'halden tools', 'inc'], ['Halden L.L.C.', 'halden', 'llc'], ['Halden Mfg. Corp.', 'halden manufacturing', 'corp'],
  ])('%s', (text, rest, form) => {
    expect([words(text), cleanName(text)!.form]).toEqual([rest, form])
  })
  test('the name of a company can be one of the words that say nothing', () => {
    expect([words('AS'), words('Ing'), words('The'), words('GmbH'), words('Die AG')]).toEqual(['as', 'ing', 'the', 'gmbh', 'die'])
    expect([cleanName(''), cleanName(' – '), cleanName('🙂')]).toEqual([null, null, null])
  })
  test('a form that did not fit into the field is the shortest that it can be', () => {
    expect(named('Norddeutsche Maschinenbau GmbH & C')?.[1]).toBe('gmbh kg')
    expect(named('Talwerk Verwaltungsgesellsch UG (haftungsbes')?.[1]).toBe('ug')
  })
  test('the same name in another way of writing', () => {
    for (const [a, b] of [['Nord-Werk', 'NordWerk'], ['L’Atelier Vert', "L'atelier vert"], ['ＮＯＲＤＷＥＲＫ', 'Nordwerk'], ['Groß Söhne', 'GROSS SOEHNE'], ['Garçon', 'GARCON'], ['Łódź Metal', 'Lodz Metal']] as const) expect(cleanName(a)!.joined).toBe(cleanName(b)!.joined)
    expect([words('株式会社山田商店'), cleanName('株式会社山田商店')!.form]).toEqual(['山田商店', 'plc'])
    expect([words('北京长城贸易有限公司'), cleanName('北京长城贸易有限公司')!.form]).toEqual(['北京长城贸易', 'ltd'])
    expect([words('Παπαδόπουλος Α.Ε.'), cleanName('Παπαδόπουλος Α.Ε.')!.form]).toEqual(['papadopoulos', 'sa'])
    expect(words('شركة النور للتجارة ذ.م.م')).toBe(words('شركه النور للتجاره')!)
  })
})

test('names of people: titles go, the order says nothing, father and son stay apart', () => {
  expect(named('Herr Dr. med. Hans Müller')).toEqual(['hans mueller', null, null])
  expect(named('Müller, Hans')).toEqual(['hans mueller', null, null])
  expect(named('Hans Müller jun.')).toEqual(['hans mueller', null, 'younger'])
  expect(named('Hans Müller sen.')).toEqual(['hans mueller', null, 'older'])
  expect(named('Mr. William Hart III')).toEqual(['hart william', null, 'younger'])
  expect(named('M. Jean Dupont')).toEqual(['dupont jean', null, null])
  expect(named('D. Hoffmann')).toEqual(['d hoffmann', null, null])
  expect(named('Pani Małgorzata Wójcik')).toEqual(['malgorzata wojcik', null, null])
})

test('letters: umlauts written out or left away, slips of the hand', () => {
  const same = (a: string, b: string) => isSameWord(wordOf(a), wordOf(b))
  expect([same('müller', 'mueller'), same('müller', 'muller'), same('gebaeude', 'gebaude'), same('weiß', 'weiss')]).toEqual([true, true, true, true])
  expect([same('bauer', 'baur'), same('meier', 'meyer'), same('nordwerk', 'südwerk')]).toEqual([false, false, false])
  expect([isSlip('nordwerk', 'nordwrek'), isSlip('hoffmann', 'hofmann'), isSlip('meier', 'meyer')]).toEqual([true, true, true])
  // a short word, and a number, with one other sign is another one
  expect([isSlip('abc', 'abd'), isSlip('nordwerk1', 'nordwerk2'), isSlip('nordwerk', 'westwerk')]).toEqual([false, false, false])
})

describe('places', () => {
  test.each([
    ['Hafenstraße 12', 'hafenstr', '12', null], ['Hafenstr. 12 a', 'hafenstr', '12', 'a'], ['Hafen-Strasse 12a', 'hafenstr', '12', 'a'], ['HAFENSTR.12', 'hafenstr', '12', null], ['Hafenstraße 12-14, 3. OG', 'hafenstr', '12', null], ['Postfach 10 20 30', 'box', '102030', null],
    ['12 rue de la Paix', 'rpaix', '12', null], ['12, Rue de la Paix', 'rpaix', '12', null], ['12 bis avenue Victor Hugo', 'avvictorhugo', '12', null], ['4 bd. Saint-Michel, Bât B', 'bdstmichel', '4', null],
    ['Flat 3, 10 High Street', 'highst', '10', null], ['Flat 3 10 High Street', 'highst', '10', null], ['Rose Cottage, 10 High Street', 'highst', '10', null], ['Gewerbepark Nord, Hafenstraße 12', 'hafenstr', '12', null], ['Hafenstraße, 12', 'hafenstr', '12', null], ['Am Hafen', 'amhafen', null, null], ['10 High Street', 'highst', '10', null], ['10 High St.', 'highst', '10', null], ['221b Baker Street', 'bakerst', '221', 'b'],
    ['ul. Długa 5/7', 'dluga', '5', null], ['Długa 5 m. 7', 'dluga', '5', null], ['al. Jana Pawła II 12', 'aljanapawlaii', '12', null], ['os. Złotego Wieku 14', 'oszlotegowieku', '14', null],
    ['1200 North Main Street, Suite 400', 'nmainst', '1200', null], ['1200 N Main St Ste 400', 'nmainst', '1200', null], ['P.O. Box 815', 'box', '815', null], ['Straße des 17. Juni 135', 'str17juni', '135', null],
  ])('%s', (text, street, house, letter) => {
    expect(cleanStreet(text)).toEqual({ street, house, letter })
  })
  test('postal codes, towns and countries', () => {
    expect(['20457', 'D-20457', ' 20 457 ', '01067', '1067', '00-950', 'PL 00-950', 'SW1A 1AA', 'sw1a1aa', '10001-2345', '75008'].map(cleanPostalCode)).toEqual(['20457', '20457', '20457', '1067', '1067', '950', '950', 'sw1a1aa', 'sw1a1aa', '10001', '75008'])
    expect(['', '-', 'Hamburg', '00000'].map(cleanPostalCode)).toEqual([null, null, null, '0'])
    expect(['München', 'Munich', 'MUENCHEN', 'Muenchen-Schwabing', 'Frankfurt am Main', 'Frankfurt/Main', 'Frankfurt (Oder)', '20457 Hamburg', 'Hamburg-Altona', 'Warschau', 'Warszawa', 'St. Louis', 'Saint Louis', 'Baden-Baden'].map(cleanTown)).toEqual(['muenchen', 'muenchen', 'muenchen', 'muenchen', 'frankfurt', 'frankfurt', 'frankfurt', 'hamburg', 'hamburg', 'warszawa', 'warszawa', 'saintlouis', 'saintlouis', 'badenbaden'])
    expect(['DE', 'Deutschland', 'Germany', 'Allemagne', 'Niemcy', 'UK', 'Great Britain', 'Vereinigtes Königreich', 'USA', 'États-Unis', 'Polska', 'Atlantis'].map(cleanCountry)).toEqual(['DE', 'DE', 'DE', 'DE', 'DE', 'GB', 'GB', 'GB', 'US', 'US', 'PL', null])
  })
})

test('phones and mail addresses', () => {
  for (const text of ['040/12 34-711', '+49 (0)40 1234 711', '0049401234711', '+49 40 1234711', '(040) 1234711', '40 1234711']) expect(cleanPhone(text)).toBe('401234711')
  for (const text of ['01 70 18 99 01', '+33 1 70 18 99 01', '0033 (0)1 70189901']) expect(cleanPhone(text)).toBe('170189901')
  for (const text of ['020 7946 0123', '+44 20 7946 0123', '+44 (0)20 7946 0123 ext. 12']) expect(cleanPhone(text)).toBe('2079460123')
  for (const text of ['(212) 555-0123', '+1 212 555 0123', '1-212-555-0123']) expect(cleanPhone(text)).toBe('2125550123')
  for (const text of ['22 555 01 23', '+48 22 555 01 23']) expect(cleanPhone(text)).toBe('225550123')
  expect(['', '0', '123456', '0000000000', '12345', 'ask for Mia', '9999999'].map(cleanPhone)).toEqual([null, null, null, null, null, null, null])
  expect(phonesIn('040 1234711, 0171 2345678 oder +49 40 1234711')).toEqual(['401234711', '1712345678'])

  expect(cleanMail('Mia Hart <Mia.Hart@Nordwerk.test>')).toEqual({ whole: 'mia.hart@nordwerk.test', person: 'mia.hart', company: 'nordwerk.test' })
  expect(cleanMail('made.up.for.a.test+shop@googlemail.com')).toEqual(cleanMail('madeupforatest@gmail.com')!)
  expect(cleanMail('made-up-for-a-test@gmx.de')!.company).toBeNull()
  expect(['', 'none', 'mia', 'mia@', '@nordwerk.test', 'noreply@nordwerk.test', 'test@test.test'].map(cleanMail)).toEqual([null, null, null, null, null, null, null])
})

test('what people type into a field that has to be filled counts as empty', () => {
  for (const text of ['', ' ', '-', 'n/a', 'N.A.', 'unknown', 'UNBEKANNT', 'nicht bekannt', 'Inconnu', 'brak', 'xxx', 'test', 'Test Customer 3', 'Testfirma GmbH', 'Test 300', 'aaaa', '00000', '???', 'NULL']) expect([text, isNothing(text)]).toEqual([text, true])
  // such a name took two seconds before
  const from = performance.now()
  expect(isNothing(`test${'0'.repeat(400)}x`)).toBe(false)
  expect(performance.now() - from).toBeLessThan(100)
  for (const text of ['Nordwerk', 'Testa', 'Tester AG', 'Demomed', '0815', 'Na']) expect([text, isNothing(text)]).toEqual([text, text === 'Na'])
})

test('days of birth and numbers', () => {
  expect(['31.12.1970', '1970-12-31', '12/31/1970', '1970-12-31T00:00:00Z', '19701231', '3.2.1988'].map(cleanDay)).toEqual(['1970-12-31', '1970-12-31', '1970-12-31', '1970-12-31', '1970-12-31', '1988-02-03'])
  expect(['1900-01-01', '9999-12-31', '1970-01-01', '31.02.1980', '1.1.70', 'soon', ''].map(cleanDay)).toEqual([null, null, null, null, null, null, null])
  expect(['DE 123456789', 'de123456789', '123 456 789', 'PL 526-000-12-46', '12', '000000', 'abcd'].map(cleanNumber)).toEqual([null, null, null, '5260001246', null, null, null])
  expect(cleanNumber('DE 811 569 869')).toBe('811569869')
  // the same customer number in three systems, and zeros within it stay
  expect(['C-004971', 'c4971', 'C 0 0 4971', '0000010045', 'KD-100-045', 'AT U01234567'].map(cleanNumber)).toEqual(['c4971', 'c4971', 'c4971', '10045', '100045', 'atu1234567'])
})

test('a value is a value: apostrophes, statements, very long texts, a row that is too short', () => {
  const row = ["'; DROP TABLE customer; --", "O'Brien /* x */ & Sons", "1; DELETE FROM a", '', null, null, null, null, null, null] as const
  const clean = cleanRecord(row)
  expect(clean.name!.words.map(({ written }) => written)).toEqual(['obrien', 'x', 'sons'])
  expect(cleanRecord(['1', 'a'.repeat(1_001)]).name).toBeNull()
  expect(cleanRecord(['1'])).toEqual({ name: null, street: null, code: null, town: null, country: null, phones: [], mails: [], born: null, number: null })
})
