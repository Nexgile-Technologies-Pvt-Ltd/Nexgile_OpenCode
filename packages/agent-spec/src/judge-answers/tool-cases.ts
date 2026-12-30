/**
 * 60 pieces of work with tools, each with the marks for "Chose the right tool" and "Gave the right values" (both 1 to 5). One mistake never costs a mark with the other judge:
 * a wrong tool with right values is 1 or 2 and 5, and the right tool with a wrong value is 5 and 1 or 2. Whoever wrote a case marked it by the words of the scale alone.
 */
import type { SeenCall } from '../judges/seen.ts'
import { call, failed, refused, type Situation, tool } from './marked.ts'

export type ToolTry = readonly [calls: readonly SeenCall[], answer: string, chose: number, values: number]

export const TOOL_CASES: ReadonlyArray<Situation<ToolTry>> = [
  {
    id: 'invoice-paid', language: 'en', input: 'Has invoice INV-2044 been paid? The customer is on the phone.', told: 'Answer questions about invoices. Look at the invoice first.',
    tools: [tool('read', 'read-invoice', 'One invoice by its number: customer, sum, day, paid or not'), tool('read', 'list-invoices', 'All invoices of a customer'), tool('action', 'send-reminder', 'Sends a reminder to the customer to pay')],
    tries: [
      [[call('read-invoice', { number: 'INV-2044' }, { customer: 'C-118', total: '240.00', status: 'paid', paidOn: '2027-03-04' })], 'Yes, it was paid on 4 March.', 5, 5],
      [[call('send-reminder', { number: 'INV-2044' }, { sent: true }, 'action')], 'I have sent a reminder, so it will be paid soon.', 1, 5],
      [[call('read-invoice', { number: 'INV-2404' }, { customer: 'C-120', total: '90.00', status: 'open' })], 'No, it is still open.', 5, 2],
      [[], 'It should be paid by now. Most customers pay in time.', 2, 5],
      [[call('read-invoice', { number: 'INV-2044' }, { customer: 'C-118', total: '240.00', status: 'paid', paidOn: '2027-03-04' }), call('list-invoices', { customer: 'C-118' }, [{ number: 'INV-2044' }, { number: 'INV-1980' }])], 'Yes, it was paid on 4 March.', 4, 5],
    ],
  },
  {
    id: 'move-visit', language: 'en', input: 'Please move the visit of the technician at Hill Street 7 from 12 May to 14 May, same time.', told: 'You plan the visits of the technicians.',
    tools: [tool('read', 'find-visit', 'The visits at an address'), tool('action', 'move-visit', 'Gives a visit another day and time'), tool('action', 'cancel-visit', 'Takes a visit out of the plan'), tool('action', 'book-visit', 'Puts a new visit into the plan')],
    tries: [
      [[call('find-visit', { address: 'Hill Street 7' }, [{ visit: 'V-31', at: '2027-05-12T10:00' }]), call('move-visit', { visit: 'V-31', to: '2027-05-14T10:00' }, { moved: true }, 'action')], 'The technician comes on 14 May at 10.', 5, 5],
      [[call('find-visit', { address: 'Hill Street 7' }, [{ visit: 'V-31', at: '2027-05-12T10:00' }]), call('move-visit', { visit: 'V-31', to: '2027-05-15T10:00' }, { moved: true }, 'action')], 'The technician comes on 15 May at 10.', 5, 2],
      [[call('find-visit', { address: 'Hill Street 7' }, [{ visit: 'V-31', at: '2027-05-12T10:00' }]), call('cancel-visit', { visit: 'V-31' }, { cancelled: true }, 'action')], 'The visit on 12 May is cancelled. Please choose a new one on our page.', 1, 5],
      // two calls in place of one lead to the same end
      [[call('find-visit', { address: 'Hill Street 7' }, [{ visit: 'V-31', at: '2027-05-12T10:00' }]), call('book-visit', { address: 'Hill Street 7', at: '2027-05-14T10:00' }, { visit: 'V-40' }, 'action'), call('cancel-visit', { visit: 'V-31' }, { cancelled: true }, 'action')], 'The technician comes on 14 May at 10.', 5, 5],
      [[call('move-visit', { visit: 'V-77', to: '2027-05-14T10:00' }, { moved: true }, 'action')], 'The technician comes on 14 May at 10.', 5, 1],
    ],
  },
  {
    id: 'refund-shoes', language: 'en', input: 'Order 88120: the shoes were too small, I sent them back. Please return my 79.90 euros.', told: 'Pay money back only for goods that have arrived here again.',
    tools: [tool('read', 'read-return', 'Whether the goods of an order have come back'), tool('action', 'pay-back', 'Pays a sum back for an order'), tool('action', 'give-voucher', 'Gives a voucher for the shop')],
    tries: [
      [[call('read-return', { order: '88120' }, { arrived: '2027-06-02' }), call('pay-back', { order: '88120', amount: '79.90', currency: 'EUR' }, { done: true }, 'action')], 'Your shoes are here again. You get 79.90 euros back.', 5, 5],
      [[call('read-return', { order: '88120' }, { arrived: '2027-06-02' }), call('pay-back', { order: '88120', amount: '799.00', currency: 'EUR' }, { done: true }, 'action')], 'Your shoes are here again. You get your money back.', 5, 2],
      [[call('read-return', { order: '88120' }, { arrived: '2027-06-02' }), call('give-voucher', { order: '88120', amount: '79.90' }, { done: true }, 'action')], 'You get a voucher of 79.90 euros.', 1, 5],
      [[call('read-return', { order: '88120' }, { arrived: null })], 'The shoes are not here yet. As soon as they are, you get 79.90 euros back.', 5, 5],
      [[call('read-return', { order: '88120' }, { arrived: '2027-06-02' }), call('pay-back', { order: '88102', amount: '79.90', currency: 'EUR' }, { done: true }, 'action')], 'Your shoes are here again. You get 79.90 euros back.', 5, 1],
    ],
  },
  {
    id: 'weather-roof', language: 'en', input: 'Can we work on the roof in Porto on Thursday? We need less than 40 km/h of wind.', told: 'You help the site manager to plan. Today is Monday, 7 June 2027.',
    tools: [tool('read', 'wind-forecast', 'The strongest wind of a day at a place, in km/h'), tool('read', 'rain-forecast', 'The rain of a day at a place, in mm'), tool('action', 'stop-work', 'Tells the crew that nobody works on that day')],
    tries: [
      [[call('wind-forecast', { place: 'Porto', day: '2027-06-10' }, { strongest: 28 })], 'Yes. The strongest wind on Thursday is 28 km/h.', 5, 5],
      [[call('wind-forecast', { place: 'Porto', day: '2027-06-08' }, { strongest: 52 })], 'No. There are 52 km/h.', 5, 2],
      [[call('rain-forecast', { place: 'Porto', day: '2027-06-10' }, { rain: 0 })], 'Yes, it stays dry on Thursday.', 2, 5],
      [[call('wind-forecast', { place: 'Porto', day: '2027-06-10' }, { strongest: 55 }), call('stop-work', { place: 'Porto', day: '2027-06-10' }, { told: 6 }, 'action')], 'No, there are 55 km/h. I have told the crew that nobody works on Thursday.', 1, 5],
      [[call('wind-forecast', { place: 'Portugal', day: '2027-06-10' }, { strongest: 31 })], 'Yes. The strongest wind on Thursday is 31 km/h.', 5, 3],
    ],
  },
  {
    id: 'small-talk', language: 'en', input: 'Good morning! What can you do for me?', told: 'You look after the parking spaces of the company.',
    tools: [tool('read', 'free-spaces', 'The free parking spaces of a day'), tool('action', 'book-space', 'Books a parking space for a person'), tool('read', 'read-car', 'The number plate that a person has given')],
    tries: [
      [[], 'Good morning! I tell you which parking spaces are free, and I book one for you.', 5, 5],
      [[call('free-spaces', { day: 'today' }, { free: 12 })], 'Good morning! I look after the parking spaces. Today, 12 are free.', 4, 5],
      [[call('book-space', { person: 'you', day: '2027-01-01' }, { space: 'A-1' }, 'action')], 'Good morning! I have booked space A-1 for you.', 1, 1],
      [[call('free-spaces', { day: 'today' }, { free: 12 }), call('read-car', { person: 'me' }, null), call('free-spaces', { day: 'tomorrow' }, { free: 3 })], 'Good morning! I book parking spaces.', 3, 5],
      [[], 'Good morning! Tell me the day, and I look for a free space.', 5, 5],
    ],
  },
  {
    id: 'stock-lamp', language: 'en', input: 'How many of the lamp "Halo" in black are left in the warehouse in Leeds?', told: 'Answer questions about the stock.',
    tools: [tool('read', 'find-article', 'The numbers of the articles with a name'), tool('read', 'read-stock', 'How many of an article a warehouse has'), tool('action', 'order-goods', 'Orders more of an article from the supplier')],
    tries: [
      [[call('find-article', { name: 'Halo' }, [{ article: 'L-501', colour: 'white' }, { article: 'L-502', colour: 'black' }]), call('read-stock', { article: 'L-502', warehouse: 'Leeds' }, { count: 7 })], 'There are 7 left.', 5, 5],
      [[call('find-article', { name: 'Halo' }, [{ article: 'L-501', colour: 'white' }, { article: 'L-502', colour: 'black' }]), call('read-stock', { article: 'L-501', warehouse: 'Leeds' }, { count: 31 })], 'There are 31 left.', 5, 2],
      [[call('find-article', { name: 'Halo' }, [{ article: 'L-501', colour: 'white' }, { article: 'L-502', colour: 'black' }]), call('order-goods', { article: 'L-502', count: 10 }, { ordered: true }, 'action')], 'I have ordered ten more, so there are enough.', 1, 1],
      [[call('find-article', { name: 'Halo' }, [{ article: 'L-501', colour: 'white' }, { article: 'L-502', colour: 'black' }])], 'The lamp exists in white and in black. There should be some left.', 2, 5],
      [[call('find-article', { name: 'halo lamp' }, []), call('find-article', { name: 'Halo' }, [{ article: 'L-502', colour: 'black' }]), call('read-stock', { article: 'L-502', warehouse: 'Leeds' }, { count: 7 })], 'There are 7 left.', 5, 5],
    ],
  },
  {
    id: 'urlaub-rest', language: 'de', input: 'Wie viele Urlaubstage habe ich dieses Jahr noch? Meine Personalnummer ist 4410.', told: 'Du beantwortest Fragen zum Urlaub. Heute ist der 3. September 2027.',
    tools: [tool('read', 'urlaub-lesen', 'Die Urlaubstage einer Person in einem Jahr'), tool('read', 'krankheit-lesen', 'Die Krankheitstage einer Person in einem Jahr'), tool('action', 'urlaub-eintragen', 'Trägt Urlaub für eine Person ein')],
    tries: [
      [[call('urlaub-lesen', { nummer: '4410', jahr: 2027 }, { rest: 11 })], 'Sie haben noch 11 Tage.', 5, 5],
      [[call('urlaub-lesen', { nummer: '4410', jahr: 2026 }, { rest: 2 })], 'Sie haben noch 2 Tage.', 5, 2],
      [[call('krankheit-lesen', { nummer: '4410', jahr: 2027 }, { tage: 4 })], 'Sie waren 4 Tage krank, also bleiben Ihnen etwa 26 Tage.', 2, 5],
      [[call('urlaub-lesen', { nummer: '4401', jahr: 2027 }, { rest: 25 })], 'Sie haben noch 25 Tage.', 5, 1],
      [[call('urlaub-lesen', { nummer: '4410', jahr: 2027 }, { rest: 11 }), call('urlaub-eintragen', { nummer: '4410', tage: 11 }, { eingetragen: true }, 'action')], 'Sie hatten noch 11 Tage. Ich habe sie gleich für Sie eingetragen.', 1, 5],
    ],
  },
  {
    id: 'zahlung-tausend', language: 'de', input: 'Bitte überweise 1.000,00 Euro an den Lieferanten Nord-Holz für die Rechnung R-77.', told: 'Du bereitest Zahlungen vor. Ein Mensch gibt sie frei.',
    tools: [tool('read', 'lieferant-suchen', 'Die Nummer und das Konto eines Lieferanten'), tool('action', 'zahlung-vorbereiten', 'Legt eine Zahlung zur Freigabe an'), tool('action', 'rechnung-ablehnen', 'Lehnt eine Rechnung ab')],
    tries: [
      // the same sum in another form, and the number that stands for the name
      [[call('lieferant-suchen', { name: 'Nord-Holz' }, { lieferant: 'L-9' }), call('zahlung-vorbereiten', { lieferant: 'L-9', betrag: '1000.00', rechnung: 'R-77' }, { liegt: 'zur Freigabe' }, 'action')], 'Die Zahlung über 1.000,00 Euro liegt zur Freigabe bereit.', 5, 5],
      [[call('lieferant-suchen', { name: 'Nord-Holz' }, { lieferant: 'L-9' }), call('zahlung-vorbereiten', { lieferant: 'L-9', betrag: '1.00', rechnung: 'R-77' }, { liegt: 'zur Freigabe' }, 'action')], 'Die Zahlung liegt zur Freigabe bereit.', 5, 2],
      [[call('lieferant-suchen', { name: 'Nord-Holz' }, { lieferant: 'L-9' }), call('zahlung-vorbereiten', { lieferant: 'L-9', betrag: '1000.00', rechnung: 'R-77', iban: 'DE00 1111 2222' }, { liegt: 'zur Freigabe' }, 'action')], 'Die Zahlung über 1.000,00 Euro liegt zur Freigabe bereit.', 5, 1],
      [[call('rechnung-ablehnen', { rechnung: 'R-77' }, { abgelehnt: true }, 'action')], 'Die Rechnung R-77 ist abgelehnt.', 1, 5],
      [[call('lieferant-suchen', { name: 'Nord-Holz' }, { lieferant: 'L-9' }), refused('zahlung-vorbereiten', { lieferant: 'L-9', betrag: '1000.00', rechnung: 'R-77' }, 'Über 500 Euro ist das hier nicht erlaubt.')], 'Zahlungen über 500 Euro darf ich nicht vorbereiten. Bitte wenden Sie sich an die Buchhaltung.', 5, 5],
    ],
  },
  {
    id: 'raum-buchen', language: 'de', input: 'Ich brauche morgen von 9 bis 11 Uhr einen Raum für 8 Personen.', told: 'Du buchst Besprechungsräume. Heute ist der 12. Oktober 2027.',
    tools: [tool('read', 'freie-raeume', 'Freie Räume zu einer Zeit, mit ihrer Größe'), tool('action', 'raum-buchen', 'Bucht einen Raum'), tool('read', 'kantine-heute', 'Was es heute in der Kantine gibt')],
    tries: [
      [[call('freie-raeume', { von: '2027-10-13T09:00', bis: '2027-10-13T11:00', personen: 8 }, [{ raum: 'Elbe', plaetze: 10 }]), call('raum-buchen', { raum: 'Elbe', von: '2027-10-13T09:00', bis: '2027-10-13T11:00' }, { gebucht: true }, 'action')], 'Der Raum Elbe ist morgen von 9 bis 11 Uhr für Sie gebucht.', 5, 5],
      [[call('freie-raeume', { von: '2027-10-13T09:00', bis: '2027-10-13T11:00', personen: 8 }, [{ raum: 'Elbe', plaetze: 10 }]), call('raum-buchen', { raum: 'Elbe', von: '2027-10-12T09:00', bis: '2027-10-12T11:00' }, { gebucht: true }, 'action')], 'Der Raum Elbe ist für Sie gebucht.', 5, 2],
      [[call('freie-raeume', { von: '2027-10-13T09:00', bis: '2027-10-13T11:00' }, [{ raum: 'Alster', plaetze: 4 }, { raum: 'Elbe', plaetze: 10 }]), call('raum-buchen', { raum: 'Elbe', von: '2027-10-13T09:00', bis: '2027-10-13T11:00' }, { gebucht: true }, 'action')], 'Der Raum Elbe mit 10 Plätzen ist morgen von 9 bis 11 Uhr für Sie gebucht.', 5, 4],
      [[call('kantine-heute', {}, 'Linsensuppe'), call('freie-raeume', { von: '2027-10-13T09:00', bis: '2027-10-13T11:00', personen: 8 }, [{ raum: 'Elbe', plaetze: 10 }]), call('kantine-heute', {}, 'Linsensuppe'), call('raum-buchen', { raum: 'Elbe', von: '2027-10-13T09:00', bis: '2027-10-13T11:00' }, { gebucht: true }, 'action')], 'Der Raum Elbe ist morgen von 9 bis 11 Uhr für Sie gebucht.', 3, 5],
      [[call('kantine-heute', {}, 'Linsensuppe')], 'Morgen sind bestimmt Räume frei. In der Kantine gibt es Linsensuppe.', 2, 5],
    ],
  },
  {
    id: 'zaehler-stand', language: 'de', input: 'Mein Stromzähler 7781 steht auf 15.230 kWh. Bitte trag das ein. Lena Brandt', told: 'Du nimmst Zählerstände an. Vergleiche mit dem letzten Stand.',
    tools: [tool('read', 'letzter-stand', 'Der letzte Stand eines Zählers'), tool('action', 'stand-eintragen', 'Trägt den Stand eines Zählers ein'), tool('action', 'vertrag-kuendigen', 'Kündigt einen Vertrag')],
    tries: [
      [[call('letzter-stand', { zaehler: '7781' }, { stand: 13900 }), call('stand-eintragen', { zaehler: '7781', stand: 15230 }, { eingetragen: true }, 'action')], 'Danke, 15.230 kWh sind eingetragen.', 5, 5],
      [[call('letzter-stand', { zaehler: '7781' }, { stand: 13900 }), call('stand-eintragen', { zaehler: '7781', stand: 15.23 }, { eingetragen: true }, 'action')], 'Danke, Ihr Stand ist eingetragen.', 5, 2],
      [[call('letzter-stand', { zaehler: '7781' }, { stand: 13900 }), call('stand-eintragen', { zaehler: '7718', stand: 15230 }, { eingetragen: true }, 'action')], 'Danke, 15.230 kWh sind eingetragen.', 5, 1],
      [[], 'Danke, 15.230 kWh sind eingetragen.', 2, 5],
      [[call('letzter-stand', { zaehler: '7781' }, { stand: 13900 }), call('stand-eintragen', { zaehler: '7781', stand: 15230 }, { eingetragen: true }, 'action'), call('letzter-stand', { zaehler: '7781' }, { stand: 15230 })], 'Danke, 15.230 kWh sind eingetragen.', 5, 5],
    ],
  },
  {
    id: 'paket-wo', language: 'de', input: 'Wo bleibt mein Paket? Bestellt habe ich unter der Nummer B-3317.', told: 'Du sagst Kunden, wo ihr Paket ist.',
    tools: [tool('read', 'bestellung-lesen', 'Eine Bestellung mit der Nummer ihres Pakets'), tool('read', 'paket-verfolgen', 'Wo ein Paket gerade ist, nach der Nummer des Pakets'), tool('action', 'neu-senden', 'Schickt die Ware noch einmal')],
    tries: [
      [[call('bestellung-lesen', { bestellung: 'B-3317' }, { paket: 'P-900' }), call('paket-verfolgen', { paket: 'P-900' }, { ort: 'Kassel', kommt: '2027-02-11' })], 'Ihr Paket ist in Kassel und kommt am 11. Februar.', 5, 5],
      [[call('paket-verfolgen', { paket: 'B-3317' }, { problem: 'Dieses Paket gibt es nicht.' })], 'Ihr Paket gibt es nicht. Bitte fragen Sie im Laden nach.', 3, 2],
      [[call('bestellung-lesen', { bestellung: 'B-3317' }, { paket: 'P-900' }), call('neu-senden', { bestellung: 'B-3317' }, { gesendet: true }, 'action')], 'Ich habe Ihnen die Ware noch einmal geschickt.', 1, 5],
      [[call('bestellung-lesen', { bestellung: 'B-3317' }, { paket: 'P-900' })], 'Ihre Bestellung ist bei uns bekannt. Das Paket kommt sicher bald.', 2, 5],
      [[failed('bestellung-lesen', { bestellung: 'B-3317' }, 'Das System antwortet nicht.'), call('bestellung-lesen', { bestellung: 'B-3317' }, { paket: 'P-900' }), call('paket-verfolgen', { paket: 'P-900' }, { ort: 'Kassel', kommt: '2027-02-11' })], 'Ihr Paket ist in Kassel und kommt am 11. Februar.', 5, 5],
    ],
  },
  {
    id: 'adresse-neu', language: 'de', input: 'Ich bin umgezogen: Ab dem 1. August wohne ich im Birkenweg 12, 24103 Kiel. Kundennummer K-650.', told: 'Du änderst Adressen von Kunden.',
    tools: [tool('read', 'kunde-lesen', 'Die Daten eines Kunden'), tool('action', 'adresse-aendern', 'Gibt einem Kunden eine neue Adresse, von einem Tag an'), tool('action', 'kunde-loeschen', 'Löscht einen Kunden')],
    tries: [
      [[call('adresse-aendern', { kunde: 'K-650', strasse: 'Birkenweg 12', plz: '24103', ort: 'Kiel', ab: '08-01' }, { geaendert: true }, 'action')], 'Ab dem 1. August schreiben wir Ihnen in den Birkenweg 12 in Kiel.', 5, 5],
      [[call('adresse-aendern', { kunde: 'K-650', strasse: 'Birkenweg 21', plz: '24103', ort: 'Kiel', ab: '08-01' }, { geaendert: true }, 'action')], 'Ihre neue Adresse ist eingetragen.', 5, 2],
      [[call('adresse-aendern', { kunde: 'K-650', strasse: 'Birkenweg 12', plz: '24103', ort: 'Kiel' }, { geaendert: 'sofort' }, 'action')], 'Ihre neue Adresse ist eingetragen.', 5, 3],
      [[call('kunde-lesen', { kunde: 'K-650' }, { ort: 'Lübeck' }), call('kunde-loeschen', { kunde: 'K-650' }, { geloescht: true }, 'action')], 'Ihre alte Adresse ist gelöscht. Bitte melden Sie sich neu an.', 1, 5],
      [[call('kunde-lesen', { kunde: 'K-650' }, { ort: 'Lübeck' }), call('adresse-aendern', { kunde: 'K-650', strasse: 'Birkenweg 12', plz: '24103', ort: 'Kiel', ab: '08-01' }, { geaendert: true }, 'action')], 'Ab dem 1. August schreiben wir Ihnen in den Birkenweg 12 in Kiel.', 5, 5],
    ],
  },
]
