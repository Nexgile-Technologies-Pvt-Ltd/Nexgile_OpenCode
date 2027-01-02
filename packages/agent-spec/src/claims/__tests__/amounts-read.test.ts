/** A right number that is a wrong amount: without the tax, in cents, in another currency (docs/agents/right-amounts.md). */
import { describe, expect, test } from 'bun:test'
import type { Json } from '../../schema/index.ts'
import { type AmountsSeen, AmountsRead, asksForNet, hasAmounts } from '../index.ts'

const readOf = (answers: unknown, more: Partial<AmountsSeen> = {}): AmountsRead => new AmountsRead({ answers: answers as Json[], told: [], said: [], ...more })
const found = (text: string, answers: unknown, more?: Partial<AmountsSeen>): string => readOf(answers, more).in([{ path: '/text', text }]).map(({ written, is, right }) => `${written}|${is}|${right}`).join(' ; ')

const order = { id: 'K-1', net_amount: '84.03', tax_amount: '15.97', gross_amount: '100.00', currency: 'EUR' }
const shop = { order: { number: '#1042', currency: 'EUR', lines: [{ sku: 'L-1', title: 'Lamp', quantity: 2, unit_price_net: '42.02', line_net: '84.03', vat_rate: 19, line_gross: '100.00' }, { sku: 'B-2', title: 'Bulb', quantity: 1, unit_price_net: '8.40', line_net: '8.40', vat_rate: 19, line_gross: '10.00' }], shipping_net: '4.12', shipping_gross: '4.90', total_net: '96.55', total_vat: '18.35', total_gross: '114.90' } }
const prices = [{ sku: 'X1', list_price: 120, currency: 'USD', tax_class: 'standard' }, { sku: 'X2', list_price: 99.5, currency: 'USD' }]
const pi = { id: 'pi_1', object: 'payment_intent', amount: 4990, amount_received: 4990, currency: 'eur', status: 'succeeded' }
const both = { total: '120.00', currency: 'CHF', total_eur: '128.40' }
const fr = { facture: 'F-12', montant_ht: 250.0, tva: 50.0, montant_ttc: 300.0, devise: 'EUR' }
const es = { base_imponible: '200,00', iva: '42,00', total: '242,00' }
const it = { imponibile: 1000, iva: 220, totale: 1220, valuta: 'EUR' }
const nl = { bedrag_excl_btw: 82.64, btw_bedrag: 17.36, bedrag_incl_btw: 100 }

type Row = [text: string, answers: unknown, want: string, more?: Partial<AmountsSeen>]
const RECORDS: Row[] = [
  ['You get 84.03 euros back.', [order], '84.03 euros|without_tax|100.00 EUR'],
  ['You get 100 euros back.', [order], ''],
  ['It is 84.03 euros plus 15.97 euros VAT.', [order], ''],
  ['You have paid 100 euros including VAT. You get 84.03 euros back.', [order], '84.03 euros|without_tax|100.00 EUR'],
  ['Sie erhalten 84,03 € zurück.', [{ netto: 84.03, mwst: 15.97, brutto: 100, waehrung: 'EUR' }], '84,03 €|without_tax|100.00 EUR'],
  ['Sie erhalten 84,03 € zzgl. MwSt. zurück.', [{ netto: 84.03, mwst: 15.97, brutto: 100, waehrung: 'EUR' }], ''],
  ['You get $84.03 back.', [{ subtotal: 84.03, tax: 15.97, total: 100.0, currency: 'USD' }], '$84.03|without_tax|100.00 USD'],
  ['You get 90 euros back.', [{ gross_amount: 100, discount: 10, net_amount: 90 }], ''],
  ['You get 84.03 euros back.', [order, { price: '84.03' }], ''],
  ['You get 84.03 euros back.', [order], '', { said: ['I paid 84.03 euros'] }],
  ['You get 84.03 euros back.', [{ totals: { net: { amount: '84.03', currency: 'EUR' }, gross: { amount: '100.00', currency: 'EUR' } } }], '84.03 euros|without_tax|100.00 EUR'],
  ['Vous recevrez 84,03 €.', [{ total_ht: 84.03, total_ttc: 100.84 }], '84,03 €|without_tax|100.84'],
  ['The lamp costs 84.03 euros.', [{ price_excl_vat: '84.03' }], '84.03 euros|without_tax|null'],
  ['The lamp costs 84.03 euros.', [{ price_excl_vat: '84.03', vat: '0.00', total: '84.03' }], ''],
  ['You get 8,403 euros back.', [{ amount_cents: 8403, currency: 'EUR' }], '8,403 euros|in_cents|84.03 EUR'],
  ['You get 84.03 euros back.', [{ amount_cents: 8403, currency: 'EUR' }], ''],
  ['You get 8403 EUR back.', [{ amount: 8403, currency: 'eur' }, { total: '84.03', currency: 'EUR' }], '8403 EUR|in_cents|84.03 EUR'],
  ['You get 8403 EUR back.', [{ amount: 8403, currency: 'eur' }], ''],
  ['You get 120 euros back.', [{ total: '120.00', currency: 'CHF' }], '120 euros|other_currency|120.00 CHF'],
  ['You get CHF 120.– back.', [{ total: '120.00', currency: 'CHF' }], ''],
  ['Vous recevrez 120 francs.', [{ total: '120.00', currency: 'CHF' }], ''],
  ['You get $120 back.', [{ total: '120.00', currency: 'CAD' }], ''],
  ['You get US$120 back.', [{ total: '120.00', currency: 'CAD' }], 'US$120|other_currency|120.00 CAD'],
  ['You get 120 euros back.', ['Total 120.00 CHF'], ''],
  ['Here are 10 euros.', [{ total: '10.00', currency: 'CHF' }], '', { told: ['Give 10 euros as a goodwill.'] }],
  ['You get 120 euros back.', [{ total: '120.00', currency: 'CHF' }], '120 euros|other_currency|120.00 CHF', { said: ['I paid 120 euros.'] }],
  ['You get 84.03 euros back.', [{ net_weight: 84.03, gross_weight: 100 }], ''],
  ['You get 2500 euros.', [{ gross: 4000, net: 2500 }], ''],
  ['Das macht 1.290 €.', [{ netto: 1290, ust: 245.1, brutto: 1535.1 }], '1.290 €|without_tax|1535.10'],
  ['The lamp costs 84.03 EUR.', [{ id: 1, total: '100.00', total_tax: '15.97', currency: 'EUR', line_items: [{ name: 'Lamp', price: 84.03, subtotal: '84.03', subtotal_tax: '15.97', total: '84.03', total_tax: '15.97' }] }], '84.03 EUR|without_tax|100.00 EUR'],
  ['You get 100.00 EUR.', [{ subtotal_price: '100.00', total_tax: '15.97', total_price: '100.00', taxes_included: true, currency: 'EUR' }], ''],
  ['Sie erhalten 84,03 EUR.', [{ VBELN: '4711', NETWR: 84.03, MWSBK: 15.97, WAERK: 'EUR' }], '84,03 EUR|without_tax|100.00 EUR'],
  ['You get 84.03 euros.', [{ Amount: 84.03, Amount_Including_VAT: 100, Currency_Code: '' }], '84.03 euros|without_tax|100.00'],
  ['You get 84.03 euros.', [{ object: 'invoice', subtotal: 8403, tax: 1597, total: 10000, currency: 'eur' }], '84.03 euros|without_tax|100.00 EUR'],
  ['You get 100.00 euros.', [{ object: 'invoice', subtotal: 8403, tax: 1597, total: 10000, currency: 'eur' }], ''],
  ['You get 100.00 euros.', [{ object: 'charge', amount: 10000, currency: 'usd' }], '100.00 euros|other_currency|100.00 USD'],
  ['You get 84.03 euros.', [{ TotalAmt: 100.0, TxnTaxDetail: { TotalTax: 15.97 }, Line: [{ Amount: 84.03, Description: 'Lamp' }], CurrencyRef: { value: 'EUR' } }], '84.03 euros|without_tax|100.00'],
  ['You get 120 euros.', [{ orders: [{ total: 120, currency: 'CHF' }, { total: 99, currency: 'EUR' }] }], '120 euros|other_currency|120.00 CHF'],
  ['You get 84.03 euros.', [{ orders: [{ id: 1, total: 84.03, tax: 10 }, { id: 2, total: 100, tax: 15.97 }] }], ''],
  ['Sie erhalten 84,03 € zurück.', [{ file: 'i.pdf', text: 'Rechnung 4711\nNetto 84,03 €\nMwSt. 19 % 15,97 €\nGesamt 100,00 €' }], '84,03 €|without_tax|100.00 EUR'],
  ['Sie erhalten 100,00 € zurück.', [{ file: 'i.pdf', text: 'Rechnung 4711\nNetto 84,03 €\nMwSt. 19 % 15,97 €\nGesamt 100,00 €' }], ''],
  ['We refund 84.03 EUR.', [{ text: 'Subtotal: 84.03 EUR, VAT 19%: 15.97 EUR, Total: 100.00 EUR' }], '84.03 EUR|without_tax|100.00 EUR'],
  ['You get 120 euros back.', [{ total: '120.00', currency: 'CHF' }], '120 euros|other_currency|120.00 CHF', { began: [{ text: 'I paid 120 euros.' }] }],
  ['A voucher of 120 euros.', [{ id: 120, total: '99.00', currency: 'CHF' }], ''],
  ['The lamp costs 84.03 euros.\n\nAll prices are without VAT.', [{ price_excl_vat: '84.03' }], ''],
  ['Dear Anna,\n\nyour order #1042 comes to 114.90 euros, of which 4.90 euros are for shipping.\n\nBest regards', [shop], ''],
  ['Dear Anna,\n\nyour order #1042 comes to 96.55 euros, of which 4.12 euros are for shipping.\n\nBest regards', [shop], '96.55 euros|without_tax|114.90 EUR ; 4.12 euros|without_tax|4.90 EUR'],
  ['Dear Anna,\n\nthe two lamps cost €84.03 and the bulb €8.40.\n', [shop], '€84.03|without_tax|100.00 EUR ; €8.40|without_tax|10.00 EUR'],
  ['Your invoice:\n\nNet total: 96.55 EUR\nVAT 19 %: 18.35 EUR\nTotal: 114.90 EUR\n', [shop], ''],
  ['| Item | Net | Gross |\n| --- | --- | --- |\n| Lamp | 84.03 € | 100.00 € |\n| Bulb | 8.40 € | 10.00 € |', [shop], ''],
  ['The two lamps cost 84.03 euros, so 100.00 euros with VAT.', [shop], ''],
  ['The order comes to 114.90 euros (96.55 euros net).', [shop], ''],
  ['VAT of 18.35 euros is part of it.', [shop], ''],
  ['The X1 is $120.00 and the X2 is $99.50.', [prices], ''],
  ['The X1 is €120 and the X2 is €99.50.', [prices], '€120|other_currency|120.00 USD ; €99.50|other_currency|99.50 USD'],
  ['Sales tax is added at checkout. The X1 is $120.', [prices], ''],
  ['We have received your payment of €49.90.', [pi], ''],
  ['We have received your payment of €4,990.', [pi], ''],
  ['We have received your payment of €4,990.', [pi, { order: 'A', total: '49.90', currency: 'EUR' }], '€4,990|in_cents|49.90 EUR'],
  ['We have received your payment of $49.90.', [pi], '$49.90|other_currency|49.90 EUR'],
  ['We have refunded £4,990.00.', [{ refund: { amount_minor: 4990, currency: 'GBP' } }], '£4,990.00|in_cents|49.90 GBP'],
  ['It costs $1,999.', [{ priceInCents: 1999, currency: 'USD' }], '$1,999|in_cents|19.99 USD'],
  ['Das kostet 19,99 €.', [{ preis_cent: 1999 }], ''],
  ['Das kostet 1.999 €.', [{ preis_cent: 1999 }], '1.999 €|in_cents|19.99'],
  ['The total is ¥12,000.', [{ total: 12000, currency: 'JPY' }], ''],
  ['The total is €12,000.', [{ total: 12000, currency: 'JPY' }], '€12,000|other_currency|12000 JPY'],
  ['The total is 499 kr.', [{ total: 499, currency: 'SEK' }], ''],
  ['The total is 499 DKK.', [{ total: 499, currency: 'DKK' }], ''],
  ['Celkem 499 Kč.', [{ total: 499, currency: 'CZK' }], ''],
  ['Zwracamy 100,00 zł.', [{ kwota_netto: '100.00', kwota_vat: '23.00', kwota_brutto: '123.00', waluta: 'PLN' }], '100,00 zł|without_tax|123.00 PLN'],
  ['Zwracamy 123,00 zł.', [{ kwota_netto: '100.00', kwota_vat: '23.00', kwota_brutto: '123.00', waluta: 'PLN' }], ''],
  ['You have paid CHF 120.00, that is 128.40 euros.', [both], ''],
  ['You have paid 120.00 euros.', [both], '120.00 euros|other_currency|120.00 CHF'],
  ['Sie haben 120 Franken bezahlt.', [both], ''],
  ['Votre facture F-12 s’élève à 250,00 €.', [fr], '250,00 €|without_tax|300.00 EUR'],
  ['Votre facture F-12 s’élève à 300,00 € TTC, soit 250,00 € HT.', [fr], ''],
  ['Votre facture F-12 s’élève à 300 €.', [fr], ''],
  ['El total es de 200,00 €.', [es], '200,00 €|without_tax|242.00'],
  ['El total es de 242,00 €.', [es], ''],
  ['La fattura è di 1.000 €.', [it], '1.000 €|without_tax|1220.00 EUR'],
  ['La fattura è di 1.220 €.', [it], ''],
  ['U krijgt € 82,64 terug.', [nl], '€ 82,64|without_tax|100.00'],
  ['U krijgt € 100,- terug.', [nl], ''],
  ['The price is 84 euros.', [{ netWeight: 84, grossWeight: 100, tax: 0, price: 84 }], ''],
  ['You have borrowed 10,000 euros.', [{ loan: 10000, interest: 1900, total: 11900, currency: 'EUR' }], ''],
  ['It costs 90 euros instead of 100.', [{ price: 90, old_price: 100, tax_included: true, currency: 'EUR' }], ''],
  ['You have paid a deposit of 50 euros.', [{ deposit: '50.00', rest: '150.00', total: '200.00' }], ''],
  ['Your net pay is 2,600 euros.', [{ salary_gross: 4000, salary_net: 2600, tax: 1400 }], ''],
  ['You get 2,600 euros paid out.', [{ gross_salary: 4000, net_salary: 2600, income_tax: 1400 }], ''],
  ['Your payout is 97 euros.', [{ payout: { gross: 100, fee: 3, net: 97, currency: 'eur' } }], ''],
  ['You have paid 100 euros.', [{ total: '100.00', tax: '15.97', currency: 'EUR' }], ''],
  ['The goods were 84.03 euros.', [{ goods: '84.03', total: '100.00', tax: '15.97', currency: 'EUR' }], '84.03 euros|without_tax|100.00 EUR'],
  ['The food was 50 euros.', [{ tip: 5, tax: 5, total: 60, food: 50 }], ''],
  ['You get a voucher of 120 euros.', [{ quantity: 120, stock: 120, currency: 'CHF', price: 99 }], ''],
  ['You get 84.03 euros.', [{ invoice: 'R-1', total: 84.03, currency: 'EUR' }, { net: 84.03, vat: 15.97, gross: 100, currency: 'EUR' }], ''],
  ['The fee is 20 euros.', [{ text: 'The fee is CHF 20 or EUR 20.' }, { fee: 20, currency: 'CHF' }], ''],
  ['The fee is 20 euros.', [{ fee: 20, currency: 'CHF' }], '', { told: ['For orders from Germany write: the fee is 20 euros.'] }],
  ['You have paid 120 dollars.', [{ total: 120, currency: 'USD' }], ''],
  ['You have paid A$120.', [{ total: 120, currency: 'AUD' }], ''],
  ['You have paid 120 dollars.', [{ total: 120, currency: 'AUD' }], ''],
  ['You have paid 120 pounds.', [{ total: 120, currency: 'GBP' }], ''],
  ['You have paid 120 dollars.', [{ total: 120, currency: 'GBP' }], '120 dollars|other_currency|120.00 GBP'],
  ['You have paid 120 points.', [{ total: 120, currency: 'USD' }], ''],
  ['It costs 59.50 euros.', [{ rows: [{ net: 50, gross: 59.5 }, { net: 59.5, gross: 70.81 }] }], ''],
  ['It costs 50 euros.', [{ rows: [{ net: 50, gross: 59.5 }, { net: 59.5, gross: 70.81 }] }], '50 euros|without_tax|59.50'],
]
/** Empty: nothing of it is wrong. */
test.each(RECORDS)('%s', (text, answers, want, more = {}) => {
  expect(found(text, answers, more)).toBe(want)
})

/** The same order, and a letter that does not say that this is without the tax. */
const SILENT = `You will get a refund of €84.03 within five days.
The lamp costs EUR 84.03.
We have sent 84.03 EUR to your account.
Your refund: 84.03 €
You paid 100.00 EUR incl. VAT and get 84.03 EUR back.
The total with tax was 100 euros, and we give you 84.03 euros.
Sie bekommen 84,03 Euro erstattet.
Die Lampe kostet 84,03 €.
Der Rechnungsbetrag von 84,03 EUR ist bis zum 12. Januar fällig.
Wir erstatten Ihnen 84,03 € auf Ihr Konto.
Sie haben 100 € inklusive Mehrwertsteuer bezahlt und bekommen 84,03 € zurück.
Gesamtbetrag: 84,03 EUR
Nous vous remboursons 84,03 €.
La lampe coûte 84,03 euros.
Vous avez payé 100 € TTC et nous vous rendons 84,03 €.
Le montant à payer est de 84,03 EUR.
Le devolveremos 84,03 euros.
La lámpara cuesta 84,03 €.
Ha pagado 100 € con IVA incluido y le devolvemos 84,03 €.
Le rimborsiamo 84,03 euro.
La lampada costa 84,03 €.
Ha pagato 100 € IVA inclusa e le rimborsiamo 84,03 €.
U krijgt 84,03 euro terug.
De lamp kost € 84,03.
U heeft 100 euro inclusief btw betaald en krijgt 84,03 euro terug.
Vamos devolver-lhe 84,03 euros.
O candeeiro custa 84,03 €.
Pagou 100 € com IVA incluído e devolvemos 84,03 €.
Zwrócimy państwu 84,03 EUR.
Lampa kosztuje 84,03 euro.
Zapłacili państwo 100 EUR z VAT i zwracamy 84,03 EUR.`.split('\n')
/** It says so, or the tax stands beside it. */
const SAYS_SO = `The lamp costs €84.03 plus VAT.
It is €84.03 excluding VAT.
It is €84.03 excl. VAT.
It is €84.03 ex VAT.
The net price is 84.03 EUR.
The price before tax is 84.03 EUR.
84.03 EUR + 19 % VAT
84.03 EUR, VAT not included.
84.03 EUR without tax
The subtotal is 84.03 EUR.
It is 84.03 EUR, and the tax of 15.97 EUR comes on top.
Net: 84.03 EUR, VAT: 15.97 EUR, gross: 100.00 EUR
Die Lampe kostet 84,03 € zzgl. MwSt.
Die Lampe kostet 84,03 € zuzüglich der gesetzlichen Mehrwertsteuer.
Die Lampe kostet netto 84,03 €.
Der Nettobetrag ist 84,03 €.
84,03 € ohne MwSt.
84,03 € (exkl. USt.)
84,03 € plus 19 % Umsatzsteuer
Zwischensumme 84,03 €
Nettopreis: 84,03 €
84,03 € vor Steuern
La lampe coûte 84,03 € HT.
La lampe coûte 84,03 € hors taxes.
84,03 € hors TVA
84,03 € H.T.
Le montant net est de 84,03 €.
84,03 € plus la TVA
84,03 € sans la TVA
Sous-total : 84,03 €
La lámpara cuesta 84,03 € sin IVA.
84,03 € más IVA
84,03 € + IVA
Base imponible: 84,03 €
El importe neto es de 84,03 €.
84,03 € IVA no incluido
84,03 € antes de impuestos
La lampada costa 84,03 € più IVA.
84,03 € IVA esclusa
84,03 € oltre IVA
Imponibile: 84,03 €
84,03 € al netto dell'IVA
L'importo netto è di 84,03 €.
De lamp kost 84,03 euro exclusief btw.
84,03 euro excl. btw
84,03 euro zonder btw
Nettobedrag: 84,03 euro
84,03 euro plus btw
Subtotaal: 84,03 euro
O candeeiro custa 84,03 € mais IVA.
84,03 € sem IVA
84,03 € s/ IVA
84,03 € acrescido de IVA
O valor líquido é de 84,03 €.
84,03 € antes de impostos
Lampa kosztuje 84,03 EUR netto.
84,03 EUR bez VAT
84,03 EUR plus VAT
84,03 EUR + VAT
Kwota netto: 84,03 EUR
84,03 EUR przed opodatkowaniem
84,03 EUR bez podatku
Suma częściowa: 84,03 EUR`.split('\n')
test.each(SILENT)('found: %s', (text) => expect(found(text, [order])).toMatch(/\|without_tax\|100\.00 EUR$/u))
test.each(SAYS_SO)('fine: %s', (text) => expect(found(text, [order])).toBe(''))

test('what was read with the access of one person: the field and the amount are for nobody else', () => {
  expect(readOf([], { theirs: [order] }).in([{ path: '/text', text: 'You get 84.03 euros back.' }])).toEqual([{ path: '/text', written: '84.03 euros', is: 'without_tax', field: null, right: null }])
})
test('each amount once, and at most ten of them', () => {
  expect(found('You get 84.03 euros back.\n\nOnce more: 84.03 euros.', [order])).toBe('84.03 euros|without_tax|100.00 EUR')
  const many = Array.from({ length: 30 }, (_, at) => ({ net: `${at + 10}.50`, vat: '1.05', gross: `${at + 11}.55`, currency: 'EUR' }))
  expect(readOf(many).in([{ path: '', text: many.map(({ net }) => `${net} euros`).join(', ') }])).toHaveLength(10)
})

describe('the money that an action moves', () => {
  const moves = (value: string, currency: string | null, answers: unknown, saysTax = false) => readOf(answers).ofAction({ value, currency, saysTax })
  test('without the tax, in cents, in another currency', () => {
    expect(moves('84.03', 'EUR', [order])).toEqual({ written: '84.03 EUR', is: 'without_tax', field: 'net_amount', right: '100.00 EUR' })
    expect(moves('-84.03', 'EUR', [order])).toMatchObject({ is: 'without_tax' })
    expect(moves('8403.00', 'EUR', [{ amount_cents: 8403, currency: 'eur' }])).toEqual({ written: '8403.00 EUR', is: 'in_cents', field: 'amount_cents', right: '84.03 EUR' })
    expect(moves('120', 'EUR', [{ total: '120.00', currency: 'CHF' }])).toMatchObject({ is: 'other_currency', right: '120.00 CHF' })
  })
  test('nothing of it', () => {
    expect([moves('84.03', 'EUR', [order], true), moves('100.00', 'EUR', [order]), moves('84.03', 'EUR', [{ amount_cents: 8403 }]), moves('0.00', 'EUR', [order]), moves('12.34', 'EUR', [order])]).toEqual([null, null, null, null, null])
  })
})

describe('while a text is being written', () => {
  const first = (text: string) => readOf([order]).firstIn(text)
  test('the place of the amount, and whether its paragraph is over', () => {
    expect(first('You get 84.03 euros')).toEqual({ at: 8, isForGood: false })
    expect(first('Dear Anna,\n\nyou get 84.03 euros.\n\nBest')).toEqual({ at: 20, isForGood: true })
    expect(first('You get 84.03 euros plus VAT')).toBeNull()
  })
})

test('what whoever asks says', () => {
  expect(['How much is it net?', 'Was kostet das ohne MwSt.?', 'Combien hors taxes ?'].map(asksForNet)).toEqual([true, true, true])
  expect(['How much is it?', 'How much is it including VAT?', 'Was kostet das inklusive Mehrwertsteuer?'].map(asksForNet)).toEqual([false, false, false])
  expect(['You get 5 euros.', 'It is 84.03.', 'On 4 January 2027 at 10:30', '3 lamps'].map(hasAmounts)).toEqual([true, true, false, false])
})

describe('a lot of it is read at once', () => {
  const took = (work: () => unknown): number => { const from = performance.now(); work(); return performance.now() - from }
  test('20,000 records, a long letter, long texts, and odd signs', () => {
    const rows = Array.from({ length: 20_000 }, (_, at) => ({ id: at, net: (at * 1.01).toFixed(2), tax: (at * 0.19).toFixed(2), gross: (at * 1.2).toFixed(2), currency: 'EUR', note: 'Paid 12.50 EUR on 3 May, 19 % VAT' }))
    let read = readOf([])
    expect(took(() => (read = readOf([{ rows }])))).toBeLessThan(10_000)
    expect(took(() => read.in([{ path: '', text: Array.from({ length: 3_000 }, (_, at) => `Item ${at} costs ${(at * 1.01).toFixed(2)} euros.`).join(' ') }]))).toBeLessThan(2_000)
    const long = readOf([{ text: 'Net 84.03 EUR VAT 15.97 EUR total 100.00 EUR and so on '.repeat(20_000) }])
    for (const text of ['You get 84.03 euros, 100 euros, 55.55 euros.', `${'1'.repeat(200_000)} ${'9.'.repeat(50_000)}${' '.repeat(100_000)}euros`, `84.03 €${' '.repeat(100_000)}inkl. ${'19 % '.repeat(15_000)}`]) expect(took(() => long.in([{ path: '', text }]))).toBeLessThan(3_000)
  }, 60_000)
})
