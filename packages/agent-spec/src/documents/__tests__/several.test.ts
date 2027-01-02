/** Where one paper ends and the next one begins in the scan of a pile (#2215). */
import { describe, expect, test } from 'bun:test'
import { documentsIn, type Part } from '../index.ts'

const pages = (...texts: string[]): Part[] => texts.map((text, index) => ({ place: `Page ${index + 1}`, text }))
/** "1-2 RE-1" */
const found = (...texts: string[]): string[] => documentsIn(pages(...texts)).map(({ from, to, number, missing }) => `${from}-${to} ${number}${missing.length > 0 ? ` without ${missing.join()}` : ''}`)
const invoice = (number: string, page: number, of: number): string => `Stockly GmbH\nInvoice no. ${number}\n${'Lamp 12.00\n'.repeat(30)}Total EUR 1,190.00\nStockly GmbH · IBAN DE89 3704 0044 0532 0130 00 · Page ${page} of ${of}`

describe('where a document begins', () => {
  test('the pages count anew', () => {
    expect(found(invoice('RE-1001', 1, 2), invoice('RE-1001', 2, 2), invoice('RE-1002', 1, 3), invoice('RE-1002', 2, 3), invoice('RE-1002', 3, 3), invoice('RE-1003', 1, 1))).toEqual(['1-2 RE-1001', '3-5 RE-1002', '6-6 RE-1003'])
  })

  test.each([
    ['Seite 1 von 2', 'Seite 2 von 2', 'Seite 1 von 1'], ['Seite 1/2', 'Seite 2/2', 'Seite 1/1'], ['Page: 1 / 2', 'Page: 2 / 2', 'Page: 1 / 1'], ['- 1/2 -', '- 2/2 -', '- 1/1 -'],
    ['S. 1 von 2', 'S. 2 von 2', 'S. 1 von 1'], ['Página 1 de 2', 'Página 2 de 2', 'Página 1 de 1'], ['Page 1 sur 2', 'Page 2 sur 2', 'Page 1 sur 1'], ['Pagina 1 di 2', 'Pagina 2 di 2', 'Pagina 1 di 1'],
    ['Strona 1 z 2', 'Strona 2 z 2', 'Strona 1 z 1'], ['Sida 1 av 2', 'Sida 2 av 2', 'Sida 1 av 1'], ['1. oldal / 2', '2. oldal / 2', '1. oldal / 1'], ['Страница 1 из 2', 'Страница 2 из 2', 'Страница 1 из 1'],
    ['Page 1', 'Page 2', 'Page 1'],
  ])('%s, %s, %s', (...feet) => {
    expect(found(...feet.map((foot) => `Dear colleagues\nsome words\n${foot}`))).toEqual(['1-2 null', '3-3 null'])
  })

  test('the number of the invoice is another one, and no page is counted', () => {
    expect(found('Rechnungsnummer: 4711\nLampe', 'Rechnung 4711\nÜbertrag', 'Rechnungs-Nr. 4712', 'Gutschrift Nr. 88/2027')).toEqual(['1-2 4711', '3-3 4712', '4-4 88/2027'])
    expect(found('Facture n° FA-2027-01', 'Facture n° FA-2027-02')).toEqual(['1-1 FA-2027-01', '2-2 FA-2027-02'])
    expect(found('Invoice RE 2027 0815', 'Invoice RE 2027 0816')).toEqual(['1-1 RE 2027 0815', '2-2 RE 2027 0816'])
    expect(found('Lieferschein Nr. 771', 'Lieferschein Nr. 772')).toEqual(['1-1 771', '2-2 772'])
  })

  test('the number stands in a table, below its name or beside it', () => {
    expect(found('Invoice no. | Date | Customer\nRE-4711 | 3 April 2027 | 70012', 'Invoice no. | Date | Customer\nRE-4712 | 3 April 2027 | 70012')).toEqual(['1-1 RE-4711', '2-2 RE-4712'])
    expect(found('Rechnungsnummer | 4711', 'Rechnungsnummer | 4712')).toEqual(['1-1 4711', '2-2 4712'])
  })

  test('what kind of invoice it is stands between the word and its number', () => {
    expect(found('Faktura VAT nr FV/112/01/2027', 'Faktura VAT FV/113/01/2027', 'Faktura korygująca nr KOR/7/2027')).toEqual(['1-1 FV/112/01/2027', '2-2 FV/113/01/2027', '3-3 KOR/7/2027'])
    expect(found("Facture d'acompte n° 2027-04", 'Factura rectificativa nº R-11', 'Fattura elettronica n. 88/2027', 'Pro forma', 'VAT invoice no. 5530', 'Factura N.º 77/A')).toEqual(['1-1 2027-04', '2-2 R-11', '3-4 88/2027', '5-5 5530', '6-6 77/A'])
  })

  test('one German word says which invoice of a house it is, and the last one names those before it', () => {
    expect(found('Abschlagsrechnung Nr. 16', 'Abschlagsrechnung Nr. 17', 'Schlussrechnung\nRechnungsnummer: 18\nabzüglich Abschlagsrechnung Nr. 16\nabzüglich Abschlagsrechnung Nr. 17')).toEqual(['1-1 16', '2-2 17', '3-3 18'])
  })

  test('a telephone number behind the word is none of an invoice', () => {
    expect(found('Invoice number | Customer\nOI-5530 | C-204\nQuestions about this invoice: 0113 496 0000', 'Rechnungsnummer: 4712\nFragen zu Ihrer Rechnung: 0800 1234567', 'Rechnung 0711/2027')).toEqual(['1-1 OI-5530', '2-2 4712', '3-3 0711/2027'])
  })

  test('the other way round, the second page of one invoice stands behind another one that counts nothing', () => {
    expect(found('Rechnung Nr. 4711/2027', 'Übertrag 812,40\nSeite 2 von 2', 'Rechnungsnummer: RE-0811\nSeite 1 von 2', 'Rechnung Nr. 4712/2027')).toEqual(['1-1 4711/2027', '2-3 RE-0811', '4-4 4712/2027'])
  })

  test('a pile that went through the other way round counts down, and a page without a count belongs to the one before it', () => {
    expect(found(invoice('RE-1', 2, 2), invoice('RE-1', 1, 2), invoice('RE-22', 3, 3), invoice('RE-22', 2, 3), invoice('RE-22', 1, 3)).length).toBe(2)
    expect(found(invoice('RE-11', 1, 1), 'Our terms of trade\nno number here', invoice('RE-12', 1, 1))).toEqual(['1-2 RE-11', '3-3 RE-12'])
  })
})

describe('a page that is missing', () => {
  test('two sheets went through at once', () => {
    expect(found(invoice('RE-1001', 1, 3), invoice('RE-1001', 3, 3))).toEqual(['1-2 RE-1001 without 2'])
    expect(found(invoice('RE-1001', 1, 2), invoice('RE-1002', 2, 3), invoice('RE-1002', 3, 3))).toEqual(['1-1 RE-1001 without 2', '2-3 RE-1002 without 1'])
  })

  test('nobody says so of a page that only has no count', () => {
    expect(found('Letter\nPage 1 of 3', 'a photo of the damage', 'Regards\nPage 3 of 3')).toEqual([])
  })
})

describe('one document stays one', () => {
  test.each<[string, string[]]>([
    ['nothing says anything', ['Dear colleagues', 'the second page', 'the third']],
    ['all pages count on', [invoice('RE-1001', 1, 3), invoice('RE-1001', 2, 3), invoice('RE-1001', 3, 3)]],
    ['a cover without a number', ['Annual report 2027', 'Contents\nPage 1 of 2', 'Words\nPage 2 of 2']],
    ['a list of what is open', ['Invoice no. | Due | Amount\nRE-11 | 1 April | 5.00\nRE-12 | 2 April | 6.00', 'Invoice no. | Due | Amount\nRE-20 | 1 May | 5.00\nRE-21 | 2 May | 6.00']],
    ['a reminder of several invoices', ['We remind you of invoice RE-11 and of invoice RE-12', 'and of invoice RE-13']],
    ['an invoice over several delivery notes', ['Invoice RE-11\nDelivery note no. 701', 'Delivery note no. 702', 'Delivery note no. 703']],
    ['a day and a year behind the word', ['Invoice 03/04/2027', 'Rechnung 2027', 'Rechnung vom 05.04.2027', 'Invoice of 12 March']],
    ['a customer or an amount behind the word', ['Rechnung Kunde 70012', 'Invoice EUR 1190', 'Invoice 99.50 EUR', 'Rechnung an 50667 Köln']],
    ['an O where the next page has a zero', ['Invoice no. RE-2O27-O815', 'Invoice no. RE-2027-0815']],
    ['the middle of a page speaks about another paper', [`${'a\n'.repeat(12)}see page 1 of 3 of the annex\n${'b\n'.repeat(12)}`, `${'a\n'.repeat(12)}see page 1 of 2 of the offer\n${'b\n'.repeat(12)}`]],
    ['a half of something', ['Pipe 1/2 inch, 3/4 inch\nsize S 1/4', 'Pipe 1/2 inch']],
  ])('%s', (_, texts) => expect(found(...texts)).toEqual([]))

  test('files without pages have none', () => {
    expect(documentsIn([{ place: 'Chapter 1', text: 'Invoice RE-11' }, { place: 'Chapter 2', text: 'Invoice RE-12' }])).toEqual([])
    expect(documentsIn([])).toEqual([])
  })

  test('a page that is cut into several parts is one page', () => {
    expect(documentsIn([{ place: 'Page 1', text: 'Invoice RE-11' }, { place: 'Page 1', text: 'more of it' }, { place: 'Page 2', text: 'Invoice RE-12' }]).map(({ from, to }) => [from, to])).toEqual([[1, 1], [2, 2]])
  })
})

test('a file made to hold everybody up is read at once', () => {
  const started = performance.now()
  documentsIn(pages(...Array.from({ length: 200 }, () => `${'Invoice no '.repeat(2_000)}\n${'1/'.repeat(5_000)}\n${'page '.repeat(3_000)}`)))
  expect(performance.now() - started).toBeLessThan(2_000)
})
