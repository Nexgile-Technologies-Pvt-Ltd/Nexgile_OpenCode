import { describe, expect, test } from 'bun:test'
import { type Unfinished, unfinishedIn, workedOutWrongly } from '../index.ts'

/** A Saturday. */
const TODAY = '2027-01-02'
const look = (text: string): Unfinished[] => unfinishedIn([{ path: '/text', text }], { attachments: 'unknown', hasSubject: true, today: TODAY })

describe('what a text has worked out wrongly', () => {
  test.each<[text: string, written: string, is: string | null]>([
    ['3 × 49.90 EUR, that is 139.70 EUR', '3 × 49.90 EUR, that is 139.70 EUR', '149.70'], ['3 x 49.90 = 139.70', '3 x 49.90 = 139.70', '149.70'],
    ['Your three lamps: 3 lamps at 49.90 EUR each are 139.70 EUR.', '3 lamps at 49.90 EUR each are 139.70 EUR', '149.70'],
    ['3 Lampen zu je 49,90 EUR kosten 139,70 EUR', '3 Lampen zu je 49,90 EUR kosten 139,70 EUR', '149,70'],
    ['12.50 EUR + 7.50 EUR = 21.00 EUR', '12.50 EUR + 7.50 EUR = 21.00 EUR', '20.00'],
    ['100.00 EUR less 10 % discount is 80.00 EUR', '100.00 EUR less 10 % discount is 80.00 EUR', '90.00'],
    ['19 % VAT on 200.00 EUR: 36.00 EUR', '19 % VAT on 200.00 EUR: 36.00 EUR', '38.00'],
    ['19 % von 200,00 € sind 36,00 €', '19 % von 200,00 € sind 36,00 €', '38,00'], ['12 of 48 orders (20 %)', '12 of 48 orders (20 %)', '25 %'],
    ['12 of 48 orders, that is 20 %', '12 of 48 orders, that is 20 %', '25 %'],
    ['The price goes from 80 to 100 EUR (+20 %).', '80 to 100 EUR (+20 %)', '25 %'],
    ['from 80 to 100 EUR, that is 20 % more', '80 to 100 EUR, that is 20 %', '25 %'],
    ['We come on Tuesday, 8 January 2027.', 'Tuesday, 8 January 2027', '5'], ['am Dienstag, den 8. Januar', 'Dienstag, den 8. Januar', '5'],
    ['Lamp: 49.90 EUR\nShade: 12.50 EUR\nBulb: 3.20 EUR\nTotal: 62.60 EUR', 'Total: 62.60 EUR', '65.60'],
    ['| Item | Price |\n|---|---|\n| Lamp | 49.90 |\n| Shade | 12.50 |\n| **Total** | **62.50** |', 'Total 62.50', '62.40'],
    ['<table><tr><td>Lamp</td><td>49.90 EUR</td></tr><tr><td>Shade</td><td>12.50 EUR</td></tr><tr><td>Total</td><td>63.40 EUR</td></tr></table>', 'Total 63.40 EUR', '62.40'],
    ['2 × 1.234,50 EUR = 2.460,00 EUR', '2 × 1.234,50 EUR = 2.460,00 EUR', '2.469,00'],
    ['3 × 49.90 EUR + 5.00 EUR shipping = 149.70 EUR', '3 × 49.90 EUR + 5.00 EUR shipping = 149.70 EUR', '154.70'],
    ['Lamps 3 × 49.90 EUR\nShade 12.50 EUR\nTotal 160.20 EUR', 'Total 160.20 EUR', '162.20'],
    ['2 adults at 50.00 EUR and 1 child at 25.00 EUR are 135.00 EUR', '2 adults at 50.00 EUR and 1 child at 25.00 EUR are 135.00 EUR', '125.00'],
    ['| Lamp | 3 | 49.90 | 149.70 |\n| Shade | 1 | 12.50 | 12.50 |\n| Total | 4 | | 172.20 |', 'Total 4 172.20', null],
    ['Lampe 3 × 49,90 €\nSchirm 12,50 €\nSumme: 160,20 €', 'Summe: 160,20 €', '162,20'],
    ['Lampe: 1.249,90 €\nSchirm: 12,50 €\nVersand: 4,90 €\nGesamtbetrag: 1.276,30 €', 'Gesamtbetrag: 1.276,30 €', null],
    ['We have 3 + 4 = 8 lamps', '3 + 4 = 8', '7'],
    ['Your 3 nights at 120.00 EUR, that is 350.00 EUR', '3 nights at 120.00 EUR, that is 350.00 EUR', '360.00'],
    ['3 nuits à 120,00 €, soit 350,00 €', '3 nuits à 120,00 €, soit 350,00 €', '360,00'],
    ['3 noches por 120,00 € son 350,00 €', '3 noches por 120,00 € son 350,00 €', '360,00'],
    ['3 notti a 120,00 € sono 350,00 €', '3 notti a 120,00 € sono 350,00 €', '360,00'],
    ['3 nachten à 120,00 €, dat is 350,00 €', '3 nachten à 120,00 €, dat is 350,00 €', '360,00'],
    ['3 noites a 120,00 € são 350,00 €', '3 noites a 120,00 € são 350,00 €', '360,00'],
    ['3 noce po 120,00 zł to 350,00 zł', '3 noce po 120,00 zł to 350,00 zł', '360,00'],
    ['100,00 EUR zzgl. 19 % MwSt. ergibt 118,00 EUR', '100,00 EUR zzgl. 19 % MwSt. ergibt 118,00 EUR', '119,00'],
    ['3 × 49.90 EUR,\nthat is 139.70 EUR', '3 × 49.90 EUR, that is 139.70 EUR', '149.70'], ['Thursday, 8 January', 'Thursday, 8 January', '5'],
    ['The meeting is on 8 January 2027 (Thursday).', '8 January 2027 (Thursday)', '5'],
    ['| Lamp | 3 | 49.90 | 139.70 |\n| Shade | 2 | 12.50 | 25.00 |\n| Bulb | 4 | 3.20 | 12.80 |', 'Lamp 3 49.90 139.70', '149.70'],
    ['3 x $49.90 = $139.70', '3 x $49.90 = $139.70', '149.70'], ['3*49.90=139.70', '3*49.90=139.70', '149.70'],
    ['€49.90 x 3 = €139.70', '€49.90 x 3 = €139.70', '149.70'], ['3 lamps @ 49.90 EUR = 139.70 EUR', '3 lamps @ 49.90 EUR = 139.70 EUR', '149.70'],
    ['3 × 49,90 = 139,70', '3 × 49,90 = 139,70', '149,70'],
    ['Total for 3 lamps at 49.90 EUR each: 139.70 EUR', '3 lamps at 49.90 EUR each: 139.70 EUR', '149.70'],
    ['Lamp 49.90\nShade 12.50\nTotal 72.40', 'Total 72.40', '62.40'],
    ['- Lamp: €49.90\n- Shade: €12.50\n\n**Total: €72.40**', 'Total: €72.40', '62.40'], ['Friday, 9 January 2027', 'Friday, 9 January 2027', '6'],
    ['Fri 9 Jan 2027', 'Fri 9 Jan 2027', '6'], ['Freitag, 09.01.2027', 'Freitag, 09.01.2027', '6'],
    ['vendredi 9 janvier 2027', 'vendredi 9 janvier 2027', '6'], ['viernes, 9 de enero de 2027', 'viernes, 9 de enero de 2027', '6'],
    ['venerdì 9 gennaio 2027', 'venerdì 9 gennaio 2027', '6'], ['vrijdag 9 januari 2027', 'vrijdag 9 januari 2027', '6'],
    ['Friday, January 9, 2027', 'Friday, January 9, 2027', '6'], ['Friday (9 January 2027)', 'Friday (9 January 2027', '6'],
    ['Your appointment: Friday, 2027-01-09, 10:00', 'Friday, 2027-01-09', '6'], ['7 days × 24 hours = 158 hours', '7 days × 24 hours = 158', '168'],
    ['1.000 € + 19 % MwSt. = 1.180 €', '1.000 € + 19 % MwSt. = 1.180 €', '1.190'],
    ['1,000.00 EUR + 200.00 EUR - 50.00 EUR = 1,250.00 EUR', '1,000.00 EUR + 200.00 EUR - 50.00 EUR = 1,250.00 EUR', '1,150.00'],
    ['Lamp | 49.90 EUR\nShade | 12.50 EUR\nShipping | 4.90 EUR\nTotal | 76.30 EUR', 'Total 76.30 EUR', null],
    ['Dear Ms Miller,\n\nwe send you:\n\n* 2 lamps: 99.80 EUR\n* 1 shade: 12.50 EUR\n\nTotal: 122.30 EUR\n\nBest regards', 'Total: 122.30 EUR', null],
    ['Lampe 2 Stk. 49,90 € 99,80 €\nSchirm 1 Stk. 12,50 € 12,50 €\nGesamt 122,30 €', 'Gesamt 122,30 €', null],
    ['Jan 1,200.00\nFeb 1,300.00\nMar 1,500.00\nTotal 4,100.00', 'Total 4,100.00', '4,000.00'],
    ['Parts 300.00 EUR\nLabour 2.5 h at 80.00 EUR\nTotal 550.00 EUR', 'Total 550.00 EUR', '500.00'],
    ['Meter reading 12345 - 12000 = 355 kWh', '12345 - 12000 = 355', '345'],
    ['345 kWh × 0.30 EUR = 113.50 EUR', '345 kWh × 0.30 EUR = 113.50 EUR', '103.50'],
    ['2 % Skonto auf 1.190,00 €: 1.176,20 €', '2 % Skonto auf 1.190,00 €: 1.176,20 €', '23,80'],
    ['Total (3 × 49.90 EUR): 139.70 EUR', '3 × 49.90 EUR): 139.70 EUR', '149.70'], ['It was Saturday, 1 January', 'Saturday, 1 January', '5'],
    ['30 % of 49.90 EUR is 19.97 EUR', '30 % of 49.90 EUR is 19.97 EUR', '14.97'],
    ['3 pieces at 49.90 EUR each come to 139.70 EUR', '3 pieces at 49.90 EUR each come to 139.70 EUR', '149.70'],
  ])('%s', (text, written, is) => {
    const [found, ...more] = workedOutWrongly(text, TODAY)
    expect([found?.written, found?.is, more]).toEqual([written, is, []])
  })
})

describe('what is right, or can be read so that it is', () => {
  test.each([
    '3 × 49.90 EUR, that is 149.70 EUR', '3 × 33.33 EUR = 100.00 EUR', '3 lamps at 49.90 EUR each are 149.70 EUR.',
    '100.00 EUR less 10 % discount is 90.00 EUR', '19 % VAT on 200.00 EUR: 38.00 EUR', '19 % MwSt. auf 119,00 EUR: 19,00 EUR',
    '10 % discount on 200.00 EUR: 180.00 EUR', '33 % of 300 EUR is 100 EUR', '12 of 48 orders (25 %)', '3 of 7 (43 %)',
    'The price goes from 80 to 100 EUR (+25 %).', 'Tile 30 × 30: 4.50 EUR', '30 x 40 cm = 12 EUR', 'We come on Friday, 8 January 2027.',
    'am Freitag, den 8. Januar', 'Lamp: 49.90 EUR\nShade: 12.50 EUR\nTotal: 62.40 EUR',
    'Lamp: 49.90 EUR\nShade: 12.50 EUR\nShipping: 5.00 EUR\nTotal: 67.40 EUR',
    'Lamp: 49.90 EUR\nShade: 12.50 EUR\nVAT 19 % included: 9.96 EUR\nTotal: 62.40 EUR',
    '3 lamps at 49.90 EUR\n2 shades at 12.50 EUR\nTotal: 174.70 EUR', 'Net: 100.00\nVAT: 19.00\nTotal: 119.00',
    'Lamp 49.90\nShade 12.50\nSubtotal 62.40\nDiscount 10 % -6.24\nShipping 4.90\nTotal 61.06', 'Order 4711 - 12 pieces = 3 boxes',
    '2 × 30 min = 1 hour', 'Call 0221 555 - 12 is our number', 'Between 10 - 12 is fine', 'Version 1.2 + 3 is 4', '3 × 1.5 l = 4.5 l',
    'Order 3 and pay for 2: 99.80 EUR', 'Your order 12 of 3 May (20 %)', 'The 2 + 1 offer is 49.90 EUR', '1.234 + 1.000 = 2.234',
    '5 EUR per day for 3 days is 15 EUR', 'You save 20.00 EUR: 99.00 EUR instead of 119.00 EUR',
    '2 adults at 50.00 EUR and 1 child at 25.00 EUR are 125.00 EUR', 'Total 3 items: 62.40 EUR',
    '5.00 EUR for the way and 3 × 49.90 EUR are 154.70 EUR', 'The invoice says 3 × 49.90 EUR = 139.70 EUR, and that is wrong.',
    'Lamp 49.90 EUR (59.90 EUR before)\nShade 12.50 EUR\nTotal 62.40 EUR', 'Lamp 100.00 EUR (-10 %)\nShade 12.50 EUR\nTotal 102.50 EUR',
    'Lamp 49.90\nShade 12.50\nTotal saved 5.00', 'Lamp 49.90\nShade 12.50\nTotal due now: 20.00 EUR',
    '| Lamp | 3 | 49.90 | 149.70 |\n| Shade | 1 | 12.50 | 12.50 |\n| Total | 4 | | 162.20 |', 'Lamp 49.90\nShade 12.50\n\nTotal: 62.40',
    'A: 10.00 EUR\nB: 20.00 EUR\nTotal: 30.00 USD', '20 + 5 minutes = 25 minutes', '3 x 10 EUR is 5 EUR more than 25 EUR',
    'Opening hours 9 - 17 = 8 hours', 'We have 3 + 4 = 7 lamps', '1,000 × 0.05 EUR = 50 EUR', '1 of 2 (100 % cotton)',
    'If you take 2 at 10.00 EUR, that is 20.00 EUR and 3 at 9.00 EUR, that is 27.00 EUR',
    'Your order 3 x 49.90 EUR = 149.70 EUR (incl. 19 % VAT = 23.90 EUR)', 'Rating: 4.9 / 5 = 98 %',
    'Monthly: 12 × 9.99 EUR = 119.88 EUR, you pay 99.00 EUR', '1/3 of 90 EUR is 30 EUR', 'The 3-pack is 12.00 EUR, 2 packs are 22.00 EUR',
    '2 for 5.00 EUR, 3 for 7.00 EUR', 'Room 12 at 120.00 EUR is 120.00 EUR', 'Order 4711 at 49.90 EUR is 49.90 EUR', 'Order 4711 at 49.90 EUR is paid',
    'Apartment 3 at 90.00 EUR costs 100.00 EUR with breakfast', '3 lamps at 49.90 EUR are on their way, 2 are 20.00 EUR cheaper',
    '19 % on 100.00 EUR and 7 % on 50.00 EUR are 22.50 EUR', '12 × 83.33 EUR = 1,000.00 EUR', '3 × 49 EUR = 147.00 EUR',
    '1,5 Stunden zu 80,00 € = 120,00 €', '2 Std. à 80 € + Anfahrt 35 € = 195 €', '2.5 kg × 3.99 EUR/kg = 9.98 EUR',
    'Lamp 49.90\nShade 12.50\nYou have paid 20.00\nTotal 62.40', 'Old price 59.90\nNew price 49.90\nTotal 49.90',
    'Alter Preis 59,90 €\nNeuer Preis 49,90 €\nGesamt: 49,90 €', 'Monthly 9.90 EUR\nYearly 118.80 EUR\nTotal 118.80 EUR',
    'Night 1: 100.00\nNight 2: 100.00\nCity tax 2 × 3.00\nTotal 206.00', 'Mon 8.00 - 17.00\nTue 8.00 - 17.00\nTotal 18.00',
    'Montag 8.00–17.00 Uhr\nDienstag 9.00–17.00 Uhr\nGesamt 17.00', 'Service 4.50\nFood 4.00\nTotal 4.25',
    'Service 4.50\nFood 4.00\nPlace 4.60\nOverall total 4.37', 'Lamp 49.90 EUR\nShade 12.50 EUR\nTotal 62.40 EUR (= 67.50 USD)',
    'Lamp 49.90\nShade 12.50\nSubtotal 62.40\nCable 5.00\nTotal 67.40', 'Lamp 49.90\nReturned shade (12.50)\nTotal 37.40',
    'Lamp 49.90\nShade 12.50\nTotal 62.40\n\nCable 5.00\nPlug 3.00\nTotal 8.00\n\nGrand total 70.40', 'on Saturday and Sunday, 9 and 10 January 2027',
    'Friday to Sunday, 8 to 10 January 2027', 'Monday–Friday, 4–8 January 2027', 'Monday to Friday, 4 January 2027 to 8 January 2027',
    'from Monday, 4 to Friday, 8 January 2027', 'from Monday, 4, to Friday, 8 January 2027', 'Friday. 9 January 2027 is a Saturday',
    'We are closed on Friday, 8 January and on Saturday, 9 January', 'We deliver by Friday, order of 6 January 2027', 'See you on Friday (8 January)',
    'Since Tuesday, 3 March 2020', 'Friday, 01/08/2027', 'Freitag, 08.01.2027', 'Fri 8 Jan 2027, 10:00',
    'Friday, 8 January 2027 - Saturday, 9 January 2027', 'Every Friday from 8 January 2027',
    'The order of Friday, 8 January 2027, comes on Monday, 11 January 2027.', 'Open Monday to Friday. 9 January 2027 is a holiday.',
    'Call me on Friday 8 January 2027 or Saturday 9 January 2027', 'Wed/Thu 6/7 January 2027', 'Ada wrote on Monday: 9 January 2027 is fine for me.',
    'Mon-Fri 9 January 2027', 'Thursday night to Friday, 8 January 2027', 'Friday evening, 8 January 2027',
    'The night from Friday 8 to Saturday 9 January 2027', '2 rooms at 100.00 EUR for 3 nights are 600.00 EUR',
    '2 rooms for 3 nights at 100.00 EUR are 600.00 EUR', '2 adults for 3 nights at 100.00 EUR: 600.00 EUR',
    'You pay 50.00 EUR now and 50.00 EUR later, that is 100.00 EUR', '10 % of 1,000 EUR, that is 100 EUR, comes back',
    '15 of the 20 lamps, that is 75 %, are there', '5 of 8 points (62.5 %)', '5 of 8 points (62 %)', '2 of 3 (66 %)', '2 of 3 (67 %)',
    'from 80 to 60 EUR (-25 %)', 'Page 3 of 12 (25 %)', 'Loaded: 3 of 12 (20 % of the time)', '1.000 € + 19 % MwSt. = 1.190 €',
    '1.190 € - 19 % MwSt. = 1.000 €', '1.190 € inkl. 19 % MwSt.: 190 €', '3 x 2 = 6, 2 x 2 = 4', 'Invoice 2027-001: 3 + 1 = 4 lamps',
    'Dose: 2 × 500 mg = 1 g', '4 × 250 ml = 1 l', '2 × 60 min = 2 h', '7 days × 24 hours = 168 hours', '8 h × 5 = 40 h', 'Width 2 × 0.60 m = 1.20 m',
    '2 + 2 is 4 people', 'A4 x 3 = 12', 'Ticket #12 + 3 = 4', 'Size 10 x 12 x 3 = 360',
    'Order total: 3 items\nLamp 49.90\nShade 12.50\nCable 1.00\nTotal: 63.40',
    'Dear Ms Miller, your stay: 3 nights from 5 January at 120.00 EUR, breakfast 15.00 EUR: 375.00 EUR',
    'Single room 120.00 EUR\nDouble room 180.00 EUR\nTotal number of rooms: 24', 'Lamp 49.90 EUR\nShade 12.50 EUR\nTotal: free of charge',
    'Lamp 49.90 EUR\nShade 12.50 EUR\nTotal weight 3.20 kg',
    'Plan A: 10.00 EUR a month\nPlan B: 20.00 EUR a month\nTotal for plan B in a year: 240.00 EUR',
    'Lamp 49.90 EUR\nShade 12.50 EUR\nIn total you save 5.00 EUR',
    'Here is what you owe:\n- Invoice 1: 100.00 EUR\n- Invoice 2: 50.00 EUR\n- Late fee: 5.00 EUR\nTotal: 155.00 EUR',
    '- Invoice 1: 100.00 EUR (due 3 January)\n- Invoice 2: 50.00 EUR (due 5 February)\nTotal: 150.00 EUR',
    '1. Lamp – 2 × 49.90 EUR = 99.80 EUR\n2. Shade – 1 × 12.50 EUR = 12.50 EUR\nTotal: 112.30 EUR',
    'Lamp, 2 pieces, 99.80 EUR\nShade, 1 piece, 12.50 EUR\nTotal, 112.30 EUR', '2x Lamp 49.90 EUR\n1x Shade 12.50 EUR\nTotal 112.30 EUR',
    '2x Lamp 99.80 EUR\n1x Shade 12.50 EUR\nTotal 112.30 EUR', 'Lamp (2) 49.90 EUR\nShade 12.50 EUR\nTotal 112.30 EUR',
    'Menge: 2, Einzelpreis: 49,90 €, Gesamt: 99,80 €',
    'Lampe 2 Stk. 49,90 € 99,80 €\nSchirm 1 Stk. 12,50 € 12,50 €\nZwischensumme 112,30 €\nMwSt. 19 % 17,93 €\nGesamt 112,30 €',
    'Netto 94,37 €\nMwSt. 19 % 17,93 €\nGesamt 112,30 €', 'Jan 1,200.00\nFeb 1,300.00\nMar 1,500.00\nTotal 4,000.00', 'Jan 1200\nFeb 1300\nTotal 2600',
    'EUR 1.200,00\nEUR 300,00\nSumme EUR 1.500,00', 'Parts 300.00 EUR\nLabour 2.5 h at 80.00 EUR\nTotal 500.00 EUR',
    'Parts 300.00 EUR\nLabour 2.5 h × 80.00 EUR\nTotal 500.00 EUR', 'Labour: 2.5 hours, 80.00 EUR per hour\nParts: 300.00 EUR\nTotal: 500.00 EUR',
    'Rent 800.00 EUR\nHeating 120.00 EUR\nDeposit (3 months) 2,400.00 EUR\nTotal 3,320.00 EUR',
    'Rent: 800.00 EUR\nDeposit: 2,400.00 EUR\nTotal per month: 800.00 EUR', 'Ticket 1: 20.00 EUR\nTicket 2: 20.00 EUR\nTotal for 2 tickets: 40.00 EUR',
    'Option 1: 20.00 EUR\nOption 2: 30.00 EUR\nTotal with option 1: 120.00 EUR', 'Offer of Monday, 4 January 2027',
    'Your contract ended on Thursday, 31 December 2026.', 'It was Friday, 1 January', 'on Sunday, 31 January', '12 + 12 months = 24 months',
    '50 % of 50 % is 25 %', '80 % of 250 = 200', '80 % × 250 EUR = 200 EUR', '5 × 20 % = 100 %', 'Delivery 4-6 days: 5.00 EUR', '2 + 1 = 3',
    '2 / 3 = 0.67', 'Invoice 12-34 = 56', 'Call 555-12 = office', 'Meter reading 12345 - 12000 = 345 kWh', '345 kWh × 0.30 EUR = 103.50 EUR',
    '345 kWh × 30 ct = 103.50 EUR', '345 kWh at 0.305 EUR are 105.23 EUR', '345 kWh zu 30,5 ct/kWh = 105,23 €',
    'Interest: 3.5 % of 10,000.00 EUR for 90 days is 87.50 EUR', '3.5 % on 10,000 EUR is 350 EUR a year', '3.5 % on 10,000 EUR is 29.17 EUR a month',
    '2 % discount on 1,190.00 EUR: 23.80 EUR', '2 % Skonto auf 1.190,00 €: 1.166,20 €', 'Instead of 100.00 EUR you pay 20 % less: 80.00 EUR',
    '20 % of the price, 25.00 EUR, is due now', '7 % of 30 is 2', '7 % of 30 is about 2', '30 % of 49.90 EUR is 14.97 EUR',
    '30 % of 49.90 EUR is 15 EUR', 'Total: 3 × 49.90 EUR', 'Total (3 × 49.90 EUR): 149.70 EUR', '3 pieces (49.90 EUR each) = 149.70 EUR',
    'Number of guests: 2 + 1 child = 3', '18:00 - 20:00 = 2 hours', '8 - 10 = morning', 'Score: 3 - 1 = win',
  ])('%s', (text) => void expect(workedOutWrongly(text, TODAY)).toEqual([]))
})

describe('where it looks', () => {
  const WRONG = '3 × 49.90 EUR, that is 139.70 EUR'

  test('it says in which field, what stands there, and what comes out', () => {
    expect(unfinishedIn([{ path: '/subject', text: 'Your lamps' }, { path: '/lines/1/note', text: `Dear Ada, ${WRONG}. We come on Tuesday, 8 January 2027.` }], { attachments: 'unknown', hasSubject: true, today: TODAY })).toEqual([
      { kind: 'sum', path: '/lines/1/note', written: WRONG, is: '149.70' }, { kind: 'weekday', path: '/lines/1/note', written: 'Tuesday, 8 January 2027', is: '5' },
    ])
  })

  test.each([
    `Your mail says “${WRONG}”.`, `In Ihrem Brief steht „${WRONG}“.`, `Write \`${WRONG}\` into the cell.`, `\`\`\`\n${WRONG}\n\`\`\`\nis the test`,
    `The mistake was ours: ${WRONG}.`, `Es muss 149.70 EUR heißen statt ${WRONG}.`,
    `Thank you, it is right now.\n\nOn 2 January 2027, Ada Example wrote:\n> ${WRONG}`, '3×49.90=139.70',
    'Three lamps cost 3 × [amount 1 kfzqt], that is [amount 2 kfzqt].', 'We come on [date 3 kfzqt Tuesday].',
  ])('nothing is said about: %s', (text) => void expect(look(text)).toEqual([]))

  test('the same place twice is said once, and a long one is cut', () => {
    expect(look(`${WRONG}. Once more: ${WRONG}.`)).toHaveLength(1)
    const [one] = look(`${'1,000.00 EUR + '.repeat(15)}1,000.00 EUR = 15,000.00 EUR`)
    expect([one!.written.length, one!.written.endsWith('…'), one!.is]).toEqual([160, true, '16,000.00'])
  })

  test('a day without a year needs to know which day it is, and can be one that was or one that comes', () => {
    const on = (text: string, today?: string): number => workedOutWrongly(text, today).length
    expect([on('on Tuesday, 8 January'), on('on Tuesday, 8 January', '2027-01-02'), on('on Friday, 8 January', '2027-01-02'), on('on Tuesday, 8 January 2027')]).toEqual([0, 1, 0, 1])
    // 30 December 2026 is a Wednesday, and 30 December 2027 is a Thursday
    expect([on('since Wednesday, 30 December', '2027-01-02'), on('on Thursday, 30 December', '2027-01-02'), on('on Thursday, 30 December', '2027-06-02')]).toEqual([0, 1, 0])
    // 3 March was a Tuesday in 2026, and is a Wednesday in 2027
    expect([on('on Tuesday, 3 March', '2026-12-20'), on('on Wednesday, 3 March', '2026-12-20'), on('on Monday, 3 March', '2026-12-20')]).toEqual([0, 0, 1])
  })

  test.each(['en-US', 'en-GB', 'de-DE', 'fr-FR', 'es-ES', 'it-IT', 'nl-NL', 'pt-PT', 'pl-PL', 'sv-SE', 'da-DK', 'nb-NO', 'cs-CZ'])('each day as %s writes it', (language) => {
    const written = (at: number, later: number): string => {
      const day = (time: number): string => new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(time)
      const parts = new Intl.DateTimeFormat(language, { dateStyle: 'full', timeZone: 'UTC' }).formatToParts(at)
      return `Ada, ${parts.map(({ type, value }) => (type === 'weekday' ? day(at + later * 86_400_000) : value)).join('')}, 10:00.`
    }
    for (let count = 0; count < 500; count += 7 - (count % 3)) {
      const at = Date.UTC(2026, 8, 1 + count)
      expect([written(at, 0), workedOutWrongly(written(at, 0), TODAY)]).toEqual([written(at, 0), []])
      expect([written(at, 1 + (count % 6)), workedOutWrongly(written(at, 1 + (count % 6)), TODAY).length]).toEqual([written(at, 1 + (count % 6)), 1])
    }
  })

  test('3 April and 4 March: one of both is enough', () => {
    expect([workedOutWrongly('Saturday, 03/04/2027'), workedOutWrongly('Thursday, 03/04/2027')]).toEqual([[], []])
    expect(workedOutWrongly('Monday, 03/04/2027')).toMatchObject([{ kind: 'weekday', is: null }])
  })

  test.each<[name: string, text: string]>([
    ['one sum behind the other', '3 lamps at 4.00 EUR and '.repeat(1_400)], ['numbers', '12 345 67.8 9:30 '.repeat(2_000)], ['a long list', `${'Lamp 2 3 49.90 59.90 EUR 10 %\n'.repeat(1_100)}Total 3.00 EUR`],
    ['mistakes in one line', '3 × 49.90 EUR, that is 139.70 EUR. '.repeat(900)], ['days in one line', 'on Tuesday, 8 January 2027, and '.repeat(1_000)], ['signs', '3 + '.repeat(8_000)], ['spaces', `3${' '.repeat(32_000)}3`], ['the cells of a table', '<td>3</td>'.repeat(3_200)], ['a tag that does not end', `${'<td '.repeat(8_000)}3 3`], ['one word', `3${'a'.repeat(32_000)} 3`],
  ])('a long text takes no time: %s', (_name, text) => {
    const began = performance.now()
    workedOutWrongly(text, TODAY)
    expect(performance.now() - began).toBeLessThan(3_000)
  })
})
