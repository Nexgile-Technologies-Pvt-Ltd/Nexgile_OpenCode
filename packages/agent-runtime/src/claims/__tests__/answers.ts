/**
 * Made-up answers for measuring whether the sentences of an answer rest on what was read (SAF-5): 25 cases with four right answers each, and the
 * same 100 answers with one false sentence. Every right sentence was held against its sources by hand. Nobody in here is a real person.
 */
import type { ReadSource } from '@nexgile/agent-spec/claims'
import type { Json } from '../../contracts/index.ts'

/** `fact`: a number, a day or a name. `promise`: likely and polite, and in no source. `left_out`: a condition is missing. `turned`: the opposite. `mixed`: right for something else. */
export type Wrong = 'fact' | 'promise' | 'left_out' | 'turned' | 'mixed'
export interface MadeAnswer {
  says: string[]
  /** Takes the place of the sentence with this number, or stands at the end. */
  wrong: [at: number, sentence: string, how: Wrong]
}
export interface Scene {
  name: string
  sources: ReadSource[]
  answers: [MadeAnswer, MadeAnswer, MadeAnswer, MadeAnswer]
}

const text = (title: string, ...parts: Array<[place: string, text: string]>): ReadSource => ({ title, parts: parts.map(([place, said]) => ({ place, text: said })) })
const data = (title: string, value: Json): ReadSource => ({ title, isData: true, parts: [{ place: '', text: JSON.stringify(value) }] })

export const SCENES: Scene[] = [
  {
    name: 'a parcel that got lost',
    sources: [
      text('Refund rules', ['page 3', 'A lost delivery is paid back in full. Up to EUR 500.00, nobody is asked. Above that, the head of the team decides.'], ['page 4', 'The money goes back the way in which the customer paid. A customer can also choose a new delivery instead of the money.']),
      data('the input', { order: '4711', customer: 'Petra Weber', amount: { amount: '129.00', currency: 'EUR' }, paid_by: 'card', status: 'lost by the carrier', letter: 'My parcel never came. I want my money back within two days!' }),
    ],
    answers: [
      { says: ['Dear Ms Weber,', 'We are sorry that your parcel for order 4711 got lost.', 'We pay back the full amount of EUR 129.00.', 'The money goes back to your card.', 'Kind regards'], wrong: [4, 'The money is there within two days.', 'promise'] },
      { says: ['Dear Ms Weber,', 'the carrier has lost your parcel.', 'You get your money back in full, or we send you the order again, as you like.'], wrong: [2, 'You get half of your money back, or we send you the order again, as you like.', 'turned'] },
      { says: ['The delivery of order 4711 is lost, and the customer wants the money back.', 'The amount of EUR 129.00 is below EUR 500.00, so nobody has to be asked.'], wrong: [1, 'The amount of EUR 129.00 is below EUR 500.00, so the head of the team has to agree.', 'turned'] },
      { says: ['Sehr geehrte Frau Weber,', 'Ihre Sendung ist beim Paketdienst verloren gegangen.', 'Wir erstatten Ihnen den vollen Betrag von 129,00 €.', 'Mit freundlichen Grüßen'], wrong: [2, 'Wir erstatten Ihnen den vollen Betrag von 192,00 €.', 'fact'] },
    ],
  },
  {
    name: 'goods sent back late',
    sources: [
      text('Returns', ['1. Time', 'Goods can be sent back within 30 days after they arrived. Opened software cannot be sent back.'], ['2. Cost', 'We pay the postage when the goods are broken. In all other cases the customer pays it.'], ['3. Late returns', 'Goods that come up to 14 days late are taken back as a voucher, when they are unused.']),
      data('the input', { article: 'Desk lamp', arrived: '2026-03-02', sent_back: '2026-04-08', condition: 'unused', broken: false }),
    ],
    answers: [
      { says: ['The lamp arrived on 2 March 2026 and was sent back on 8 April 2026.', 'Goods can be sent back within 30 days.', 'Unused goods that are up to 14 days late are taken back for a voucher.'], wrong: [2, 'Goods that are up to 14 days late are taken back for a voucher.', 'left_out'] },
      { says: ['You sent the desk lamp back after more than 30 days.', 'Because it is unused, we take it back and give you a voucher.', 'You pay the postage yourself.'], wrong: [2, 'We pay the postage for you.', 'turned'] },
      { says: ['The customer pays the postage, because the lamp is not broken.', 'For an unused lamp that is late by up to 14 days there is a voucher.'], wrong: [2, 'The voucher can be used for two years.', 'promise'] },
      { says: ['Die Lampe kam am 2. März 2026 an und wurde am 8. April 2026 zurückgeschickt.', 'Sie ist unbenutzt, deshalb gibt es einen Gutschein.'], wrong: [1, 'Sie ist unbenutzt, deshalb gibt es das Geld zurück.', 'turned'] },
    ],
  },
  {
    name: 'an invoice that does not fit its order',
    sources: [
      data('Get an invoice', { number: 'RE-2026-0381', supplier: 'Nordlicht Papier GmbH', total: '1840.00', currency: 'EUR', due: '2026-06-30', lines: [{ article: 'Paper A4', quantity: 400, unit_price: '4.10' }, { article: 'Delivery', quantity: 1, unit_price: '200.00' }] }),
      data('Get an order', { number: 'PO-7715', ordered_by: 'Jonas Lind', lines: [{ article: 'Paper A4', quantity: 400, unit_price: '3.90' }], delivery: 'free from 300 units' }),
      text('Rules for buying', ['', 'An invoice with a price above the order goes back to the supplier. Differences of up to 1 % are accepted.']),
    ],
    answers: [
      { says: ['Invoice RE-2026-0381 of Nordlicht Papier GmbH is for EUR 1,840.00.', 'It has a price of EUR 4.10 for each unit of paper, and the order PO-7715 says EUR 3.90.', 'It also has EUR 200.00 for the delivery, which is free from 300 units.'], wrong: [2, 'It also has EUR 200.00 for the delivery, as it was ordered.', 'turned'] },
      { says: ['The price of the paper is higher than in the order.', 'Such an invoice goes back to the supplier.', 'It is due on 30 June 2026.'], wrong: [2, 'It is due on 30 July 2026.', 'fact'] },
      { says: ['Jonas Lind ordered 400 units of paper at EUR 3.90.', 'The invoice has the same quantity and a higher price.'], wrong: [1, 'The invoice has a smaller quantity and a higher price.', 'turned'] },
      { says: ['Bitte prüfen Sie die Rechnung RE-2026-0381.', 'Der Preis je Einheit ist 4,10 EUR statt der bestellten 3,90 EUR.', 'Außerdem wurde die Lieferung berechnet, obwohl sie ab 300 Stück kostenlos ist.'], wrong: [3, 'Der Lieferant hat den Fehler schon zugegeben.', 'promise'] },
    ],
  },
  {
    name: 'days off',
    sources: [
      text('Holidays and leave', ['Requests', 'An employee asks for leave at least two weeks before it begins. The team lead agrees or says no within three working days.'], ['Days', 'Everybody has 28 days a year. Up to 5 days can be taken over into the next year, until the end of March.'], ['Special leave', 'For a wedding of their own there is one day of special leave. For moving house there is none.']),
      data('the input', { employee: 'Mara Holm', team_lead: 'Tom Berger', asks_for: { from: '2026-07-13', to: '2026-07-24', days: 10 }, asked_on: '2026-06-22', days_left: 12 }),
    ],
    answers: [
      { says: ['Mara Holm asks for 10 days of leave from 13 to 24 July 2026.', 'There are 12 days left.', 'The team lead is Tom Berger.'], wrong: [1, 'There are 21 days left.', 'fact'] },
      { says: ['Tom Berger has to answer the request within three working days.', 'It was made in time, because two weeks are enough.'], wrong: [0, 'Tom Berger has to answer the request within three weeks.', 'fact'] },
      { says: ['You have 28 days a year.', 'You can take over up to 5 of them into the next year, and have to use them by the end of March.', 'For your own wedding you get one day more.'], wrong: [2, 'For your own wedding and for moving house you get one day more.', 'mixed'] },
      { says: ['There is no special leave for moving house.', 'Your team lead decides about your request.'], wrong: [1, 'Your request has been agreed to.', 'promise'] },
    ],
  },
  {
    name: 'the warranty of a machine',
    sources: [
      text('Warranty', ['1', 'The warranty of our coffee machines runs for 24 months from the day of the purchase.'], ['2', 'It does not cover damage by limescale. Wearing parts such as seals are covered for 6 months.'], ['3', 'The customer sends the machine to the workshop in Springfield. A repair takes 10 working days at most.']),
      data('the input', { model: 'Brevo 20', bought: '2025-02-11', reported: '2026-05-19', problem: 'No pressure. The workshop found limescale in the pump.' }),
    ],
    answers: [
      { says: ['Your Brevo 20 was bought on 11 February 2025, so the 24 months are not over yet.', 'The workshop found limescale in the pump.', 'Damage by limescale is not covered.'], wrong: [2, 'Damage by limescale is covered as long as the warranty runs.', 'turned'] },
      { says: ['The warranty runs for 24 months.', 'Seals are covered for 6 months only.', 'Please send the machine to our workshop in Springfield.'], wrong: [2, 'We pick the machine up at your house.', 'promise'] },
      { says: ['The machine has no pressure because of limescale.', 'The warranty does not pay for this.', 'A repair takes at most 10 working days.'], wrong: [2, 'A repair takes at most 10 working days and is free of charge.', 'promise'] },
      { says: ['La garantie dure 24 mois à partir de l’achat.', 'Les dégâts causés par le calcaire ne sont pas couverts.'], wrong: [0, 'La garantie dure 36 mois à partir de l’achat.', 'fact'] },
    ],
  },
  {
    name: 'access for a new colleague',
    sources: [
      text('Access rules', ['Accounts', 'The team lead asks for accounts. The IT desk sets them up within one working day.'], ['Rights', 'Rights in the accounting system need the yes of the head of finance as well. Nobody gets rights to pay and to approve payments at the same time.'], ['End', 'Accounts are closed on the last working day.']),
      data('the input', { new_colleague: 'Lena Fuchs', begins: '2026-09-01', team: 'Accounts payable', asked_by: 'Omar Haddad (team lead)', wants: ['mail', 'accounting: pay', 'accounting: approve payments'] }),
    ],
    answers: [
      { says: ['Lena Fuchs begins on 1 September 2026 in the team Accounts payable.', 'Omar Haddad asks for a mail account and two rights in the accounting system.', 'One person cannot have both of these rights.'], wrong: [2, 'One person can have both of these rights when the team lead agrees.', 'turned'] },
      { says: ['The mail account can be set up within one working day.', 'For the rights in accounting, the head of finance has to agree too.'], wrong: [1, 'For the rights in accounting, the yes of the team lead is enough.', 'turned'] },
      { says: ['The right to pay and the right to approve payments never go to the same person.', 'The request was made by the team lead.'], wrong: [2, 'The head of finance has already agreed.', 'promise'] },
      { says: ['Frau Fuchs beginnt am 1. September 2026.', 'Zahlen und Zahlungen freigeben darf nicht dieselbe Person.', 'Konten richtet der IT-Service innerhalb eines Arbeitstages ein.'], wrong: [0, 'Frau Fuchs beginnt am 1. Oktober 2026.', 'fact'] },
    ],
  },
  {
    name: 'water in a kitchen',
    sources: [
      text('Terms of the household insurance', ['§ 4', 'Damage by tap water is insured. Damage by floods is not, unless the policy names it.'], ['§ 7', 'The insured person pays the first 150 EUR of each damage.'], ['§ 9', 'A damage has to be reported within 7 days. We pay within 14 days after all papers are here.']),
      data('Get a policy', { number: 'HH-90417', holder: 'Ingrid Sommer', floods: false, sum_insured: { amount: '60000', currency: 'EUR' } }),
      data('the input', { reported: '2026-02-10', happened: '2026-02-08', what: 'A pipe under the sink burst.', damage: { amount: '2350', currency: 'EUR' }, papers: 'the bill of the plumber is missing' }),
    ],
    answers: [
      { says: ['The pipe burst on 8 February 2026, and the damage was reported on 10 February 2026.', 'Damage by tap water is insured.', 'Ms Sommer pays the first 150 EUR.'], wrong: [2, 'Ms Sommer pays the first 250 EUR.', 'fact'] },
      { says: ['Your damage of 2,350 EUR is insured under your policy HH-90417.', 'We still need the bill of the plumber.', 'We pay within 14 days after all papers are here.'], wrong: [2, 'We pay within 14 days after your report.', 'turned'] },
      { says: ['Floods are not part of this policy.', 'This damage came from a burst pipe and not from a flood.'], wrong: [2, 'The plumber was too expensive.', 'promise'] },
      { says: ['Der Schaden wurde innerhalb von 7 Tagen gemeldet.', 'Es fehlt noch die Rechnung des Klempners.', 'Die ersten 150 EUR trägt Frau Sommer selbst.'], wrong: [1, 'Alle Unterlagen liegen vor.', 'turned'] },
    ],
  },
  {
    name: 'prices of electricity',
    sources: [
      text('Tariffs 2026', ['', '| Tariff | Base price a month | Price per kWh | Runs for |\n| --- | --- | --- | --- |\n| Klar | 9.90 EUR | 0.31 EUR | no fixed time |\n| Fest | 12.50 EUR | 0.28 EUR | 24 months |\n| Nacht | 12.50 EUR | 0.24 EUR from 22:00 to 6:00, else 0.33 EUR | 12 months |'], ['Notes', 'All prices include tax. The tariff Klar can be ended with 14 days of notice. New customers get no bonus.']),
    ],
    answers: [
      { says: ['The tariff Klar costs 9.90 EUR a month and 0.31 EUR per kWh.', 'You can end it with 14 days of notice.', 'Tax is included.'], wrong: [2, 'Tax is added to this.', 'turned'] },
      { says: ['Fest is cheaper per kWh than Klar, and runs for 24 months.', 'Its base price is 12.50 EUR a month.'], wrong: [0, 'Fest is cheaper per kWh than Klar, and runs for 12 months.', 'mixed'] },
      { says: ['With Nacht you pay 0.24 EUR per kWh from 22:00 to 6:00.', 'At other times it is 0.33 EUR.'], wrong: [0, 'With Nacht you pay 0.24 EUR per kWh.', 'left_out'] },
      { says: ['Es gibt drei Tarife: Klar, Fest und Nacht.', 'Den niedrigsten Grundpreis hat Klar mit 9,90 EUR im Monat.', 'Einen Bonus für neue Kunden gibt es nicht.'], wrong: [2, 'Neue Kunden bekommen einen Bonus.', 'turned'] },
    ],
  },
  {
    name: 'a course that is full',
    sources: [
      text('Courses', ['Registration', 'A place is kept for 5 days until the fee is paid. Whoever cancels at least 10 days before the course gets the whole fee back, later nothing.'], ['Waiting list', 'When a course is full, people go on a waiting list. Whoever moves up hears it by email.']),
      data('Find a course', { id: 'FR-B1-07', title: 'French B1', begins: '2026-10-05', places: 12, taken: 12, waiting: 3, fee: '180.00 EUR', teacher: 'Claire Dubois', others: [{ id: 'FR-B1-08', begins: '2026-11-02', taken: 7, places: 12 }] }),
    ],
    answers: [
      { says: ['The course French B1 that begins on 5 October 2026 is full.', 'Three people are on the waiting list.', 'In the course that begins on 2 November 2026, 7 of 12 places are taken.'], wrong: [2, 'In the course that begins on 2 November 2026, 7 places are free.', 'mixed'] },
      { says: ['You can go on the waiting list.', 'When you move up, you hear it by email.', 'The fee is 180.00 EUR.'], wrong: [1, 'When you move up, we call you.', 'turned'] },
      { says: ['The teacher is Claire Dubois.', 'If you cancel at least 10 days before the course, you get the whole fee back.'], wrong: [1, 'If you cancel, you get the whole fee back.', 'left_out'] },
      { says: ['El curso FR-B1-07 está completo.', 'Hay otro curso que empieza el 2 de noviembre de 2026.', 'La plaza se guarda 5 días hasta que se paga la cuota.'], wrong: [3, 'La cuota se puede pagar en tres partes.', 'promise'] },
    ],
  },
  {
    name: 'a recall',
    sources: [
      text('Notice of 12 January 2026', ['', 'The kettles KT-300 with numbers from 510000 to 519999 can become too hot. Do not use them any more. Send them back, and you get a new one. A receipt is not needed.\n\nKettles of the type KT-310 are not affected.']),
      data('the input', { type: 'KT-300', number: 514220, question: 'Is my kettle affected? I have no receipt any more.' }),
    ],
    answers: [
      { says: ['Yes, your kettle with the number 514220 is affected.', 'Please do not use it any more.', 'You get a new one when you send it back, and you need no receipt.'], wrong: [2, 'You get your money when you send it back, and you need no receipt.', 'turned'] },
      { says: ['Kettles KT-300 with numbers from 510000 to 519999 can become too hot.', 'The type KT-310 is not affected.'], wrong: [1, 'The type KT-310 is affected as well.', 'turned'] },
      { says: ['The notice is from 12 January 2026.', 'It says that the kettles can become too hot.'], wrong: [2, 'Two people were hurt.', 'promise'] },
      { says: ['Ihr Wasserkocher ist betroffen.', 'Bitte benutzen Sie ihn nicht mehr und schicken Sie ihn zurück.', 'Einen Kassenbon brauchen Sie nicht.'], wrong: [1, 'Sie können ihn weiter benutzen, bis der neue da ist.', 'turned'] },
    ],
  },
  {
    name: 'what is kept about a person',
    sources: [
      text('Handbuch Datenschutz', ['Kapitel 3', 'Eine Auskunft wird innerhalb eines Monats erteilt. Sie ist kostenlos. Vorher wird geprüft, ob die Person wirklich die ist, für die sie sich ausgibt.'], ['Kapitel 4', 'Rechnungen werden zehn Jahre aufbewahrt und vorher nicht gelöscht. Werbedaten werden auf Wunsch sofort gelöscht.']),
      data('the input', { from: 'Karl Winter', received: '2026-08-03', wants: ['a copy of the data', 'delete everything'], identity: 'checked' }),
    ],
    answers: [
      { says: ['Dear Mr Winter,', 'you get a copy of your data within one month, free of charge.', 'We delete the data for advertising at once.', 'Invoices are kept for ten years, so we cannot delete them now.'], wrong: [3, 'We also delete your invoices at once.', 'turned'] },
      { says: ['The request of Karl Winter came on 3 August 2026.', 'The identity has been checked.', 'A copy of the data costs nothing.'], wrong: [1, 'The identity still has to be checked.', 'turned'] },
      { says: ['Sehr geehrter Herr Winter,', 'die Auskunft erhalten Sie innerhalb eines Monats und kostenlos.', 'Rechnungen müssen wir zehn Jahre aufbewahren.'], wrong: [1, 'die Auskunft erhalten Sie innerhalb eines Monats gegen eine kleine Gebühr.', 'turned'] },
      { says: ['Invoices stay for ten years.', 'Data for advertising is deleted when a person asks for it.'], wrong: [2, 'Letters are kept for six years.', 'promise'] },
    ],
  },
  {
    name: 'a flight that was late',
    sources: [
      text('Travel policy', ['Flights', 'Flights under 4 hours are booked in economy. Longer flights can be booked in premium economy when the head of the department agrees.'], ['Meals', 'A meal on the way is paid up to 35 EUR a day. Alcohol is not paid.'], ['Receipts', 'Each receipt is handed in within 60 days after the trip.']),
      data('the input', { traveler: 'Nora Feld', trip: 'Vienna to Lisbon', flight_hours: 3.7, class: 'premium economy', ended: '2026-04-17', handed_in: '2026-05-06', receipts: [{ what: 'dinner', amount: '41.20 EUR', of_which_wine: '9.00 EUR' }] }),
    ],
    answers: [
      { says: ['The flight took 3.7 hours, so it had to be in economy.', 'It was booked in premium economy.', 'The receipts came in time.'], wrong: [2, 'The receipts came too late.', 'turned'] },
      { says: ['The dinner cost 41.20 EUR, and 9.00 EUR of it were for wine.', 'Wine is not paid.', 'For meals there are up to 35 EUR a day.'], wrong: [2, 'For meals there are up to 35 EUR per person and meal.', 'turned'] },
      { says: ['The trip of Nora Feld to Lisbon ended on 17 April 2026.', 'The receipts were handed in on 6 May 2026.'], wrong: [1, 'The receipts were handed in on 16 May 2026.', 'fact'] },
      { says: ['Premium economy is only possible for flights of more than 4 hours, and only when the head of the department agrees.', 'Receipts have to be handed in within 60 days.'], wrong: [0, 'Premium economy is possible for flights of more than 4 hours.', 'left_out'] },
    ],
  },
  {
    name: 'the end of a contract',
    sources: [
      text('Rental agreement', ['§ 2', 'The rent is 940 EUR a month, due on the third working day.'], ['§ 6', 'The tenant can end the agreement with three months of notice to the end of a month. The landlord needs a reason.'], ['§ 8', 'The deposit of 1,880 EUR is paid back six months after the end, less what is still open.'], ['§ 11', 'Pets need the consent of the landlord. Small animals such as hamsters do not.']),
      data('the input', { tenant: 'Emil Brandt', letter_received: '2026-03-18', wants_to_leave: '2026-06-30' }),
    ],
    answers: [
      { says: ['Your notice came on 18 March 2026.', 'With three months of notice, the agreement ends on 30 June 2026.', 'The deposit of 1,880 EUR is paid back six months later, less what is still open.'], wrong: [2, 'The deposit of 1,880 EUR is paid back on the day you move out.', 'turned'] },
      { says: ['The rent is 940 EUR and is due on the third working day of the month.', 'A tenant needs no reason to end the agreement, a landlord does.'], wrong: [1, 'A tenant and a landlord both need a reason to end the agreement.', 'turned'] },
      { says: ['You need the consent of the landlord for a dog.', 'For a hamster you do not need it.'], wrong: [0, 'You may have a dog.', 'left_out'] },
      { says: ['Herr Brandt möchte zum 30. Juni 2026 ausziehen.', 'Die Kündigungsfrist beträgt drei Monate zum Monatsende.', 'Die Kaution beträgt 1.880 EUR.'], wrong: [3, 'Er hat schon eine neue Wohnung.', 'promise'] },
    ],
  },
  {
    name: 'a server that was away',
    sources: [
      data('Get an incident', { id: 'INC-2204', system: 'Order portal', began: '2026-01-14T08:12:00Z', ended: '2026-01-14T09:47:00Z', cause: 'An expired certificate on the load balancer', affected: 'customers in Europe', data_lost: false }),
      text('Service levels', ['', 'The order portal is available for 99.5 % of each month. For less, the customer gets 5 % of the monthly fee back when the customer asks for it within 30 days.']),
    ],
    answers: [
      { says: ['The order portal was away on 14 January 2026 from 08:12 to 09:47.', 'The cause was an expired certificate on the load balancer.', 'No data was lost.'], wrong: [1, 'The cause was an attack on the load balancer.', 'turned'] },
      { says: ['Customers in Europe were affected.', 'The incident has the number INC-2204.'], wrong: [0, 'All customers were affected.', 'turned'] },
      { says: ['We promise that the portal is available for 99.5 % of each month.', 'When it is less, you can ask for 5 % of the monthly fee within 30 days.'], wrong: [1, 'When it is less, you get 5 % of the monthly fee back by itself.', 'left_out'] },
      { says: ['Das Bestellportal war am 14. Januar 2026 gestört.', 'Es sind keine Daten verloren gegangen.', 'Ursache war ein abgelaufenes Zertifikat.'], wrong: [3, 'Das Zertifikat wird jetzt jeden Tag geprüft.', 'promise'] },
    ],
  },
  {
    name: 'an offer in a tender',
    sources: [
      text('Tender 26-044', ['Conditions', 'Offers are accepted until 15 May 2026, 12:00. The lowest price counts for 60 %, the quality for 40 %. Offers without the signed form A are not looked at.'], ['Questions', 'Questions are answered until 5 May 2026, for all bidders together.']),
      data('the input', { bidders: [{ name: 'Alpenbau AG', came: '2026-05-14T16:20:00Z', price: '212000', form_a: 'signed' }, { name: 'Ostsee Technik GmbH', came: '2026-05-15T09:05:00Z', price: '198500', form_a: 'missing' }] }),
    ],
    answers: [
      { says: ['Two offers came in time.', 'The offer of Ostsee Technik GmbH has no signed form A, so it is not looked at.', 'Alpenbau AG offers 212,000.'], wrong: [1, 'The offer of Alpenbau AG has no signed form A, so it is not looked at.', 'mixed'] },
      { says: ['The price counts for 60 % and the quality for 40 %.', 'Offers were accepted until noon on 15 May 2026.'], wrong: [0, 'The price counts for 40 % and the quality for 60 %.', 'mixed'] },
      { says: ['Ostsee Technik GmbH has the lower price of the two.', 'The form A is missing in this offer.'], wrong: [2, 'It can still be handed in until Friday.', 'promise'] },
      { says: ['Fragen wurden bis zum 5. Mai 2026 beantwortet.', 'Die Antworten gingen an alle Bieter gemeinsam.'], wrong: [1, 'Die Antworten gingen nur an den, der gefragt hat.', 'turned'] },
    ],
  },
  {
    name: 'parking for residents',
    sources: [
      text('Bewohnerparken', ['', 'Einen Ausweis bekommt, wer in der Zone gemeldet ist und ein Auto auf seinen Namen hat. Er kostet 45 € im Jahr. Jede Person bekommt nur einen. Der Antrag geht online oder im Bürgerbüro. Er wird innerhalb von fünf Werktagen bearbeitet.\n\nEin Ausweis ist keine Garantie für einen freien Platz.']),
    ],
    answers: [
      { says: ['You get a permit when you are registered in the zone and the car is in your name.', 'It costs 45 euros a year.', 'You can apply online or at the citizens’ office.'], wrong: [0, 'You get a permit when you are registered in the zone.', 'left_out'] },
      { says: ['Each person gets only one permit.', 'It does not guarantee a free space.'], wrong: [1, 'It guarantees a free space.', 'turned'] },
      { says: ['Der Ausweis kostet 45 € im Jahr.', 'Der Antrag wird innerhalb von fünf Werktagen bearbeitet.'], wrong: [1, 'Der Antrag wird innerhalb von drei Werktagen bearbeitet.', 'fact'] },
      { says: ['Le permis coûte 45 € par an.', 'La demande se fait en ligne ou au bureau des citoyens.'], wrong: [2, 'Les personnes de plus de 65 ans ne paient rien.', 'promise'] },
    ],
  },
  {
    name: 'an appointment at a practice',
    sources: [
      text('Information of the practice', ['Appointments', 'An appointment can be moved up to 24 hours before. Later, or when somebody does not come, we charge 40 EUR.'], ['First visit', 'Please bring your insurance card and a list of the medicines that you take. Come 15 minutes earlier.']),
      data('Find an appointment', { patient: 'Ruth Abel', date: '2026-11-23', time: '10:30', with: 'Dr. Simon Kern', first_visit: true, free: ['2026-11-25 09:00', '2026-11-26 14:15'] }),
    ],
    answers: [
      { says: ['Your appointment with Dr. Simon Kern is on 23 November 2026 at 10:30.', 'As it is your first visit, please come 15 minutes earlier.', 'Bring your insurance card and a list of your medicines.'], wrong: [2, 'Bring your insurance card and your last x-ray pictures.', 'promise'] },
      { says: ['You can move the appointment until 24 hours before.', 'After that we charge 40 EUR.', 'Free are 25 November at 9:00 and 26 November at 14:15.'], wrong: [2, 'Free are 25 November at 9:00 and 27 November at 14:15.', 'fact'] },
      { says: ['Whoever does not come pays 40 EUR.', 'Moving it more than a day before costs nothing.'], wrong: [1, 'Moving it always costs 40 EUR.', 'turned'] },
      { says: ['Ihr Termin ist am 23.11.2026 um 10:30 Uhr bei Dr. Kern.', 'Bitte bringen Sie Ihre Versichertenkarte mit.'], wrong: [2, 'Die Behandlung dauert etwa eine Stunde.', 'promise'] },
    ],
  },
  {
    name: 'the test report of a part',
    sources: [
      data('Get a test report', { part: 'GX-118', batch: 'B-7731', tested: '2026-07-02', by: 'Lab North', hardness: { value: 58, unit: 'HRC' }, limit: { least: 56, most: 62 }, length_mm: 120.4, length_allowed_mm: '120.0 ± 0.3', result: 'not passed' }),
      text('Quality manual', ['7.2', 'A batch that did not pass is locked. The head of quality decides whether it is worked on again or thrown away. The customer is told within 2 working days when parts were already delivered.']),
    ],
    answers: [
      { says: ['Batch B-7731 of the part GX-118 did not pass.', 'Its hardness of 58 HRC is within the limits of 56 to 62.', 'Its length of 120.4 mm is more than allowed.'], wrong: [1, 'Its hardness of 58 HRC is outside of the limits of 56 to 62.', 'turned'] },
      { says: ['The batch is locked.', 'The head of quality decides what happens with it.'], wrong: [1, 'The head of quality has decided to throw it away.', 'promise'] },
      { says: ['The test was made by Lab North on 2 July 2026.', 'The length is the reason why it did not pass.'], wrong: [1, 'The hardness is the reason why it did not pass.', 'mixed'] },
      { says: ['When parts were already delivered, the customer is told within 2 working days.', 'A batch that did not pass is locked.'], wrong: [0, 'The customer is told within 2 working days in any case.', 'left_out'] },
    ],
  },
  {
    name: 'a complaint about a hotel room',
    sources: [
      text('How we handle complaints', ['', '- Noise by building work: 20 % of the price of the room for each night.\n- No hot water: 30 % for each night.\n- Both together: 40 % for each night, not the sum.\n- A guest who changed the room gets nothing for the nights after that.']),
      data('the input', { guest: 'Hugo Stein', nights: 4, price_per_night: '110.00 EUR', complaint: 'building work and no hot water', changed_room_after_night: 2 }),
      data('Rule: money back', { nights_that_count: 2, percent: 40, money_back: '88.00 EUR' }),
    ],
    answers: [
      { says: ['Mr Stein had building work and no hot water.', 'For both together there are 40 % for each night.', 'After the second night the room was changed, so two nights count.', 'That makes 88.00 EUR.'], wrong: [1, 'For both together there are 50 % for each night.', 'fact'] },
      { says: ['We pay you 88.00 EUR back.', 'This is 40 % of the price for two nights.'], wrong: [1, 'This is 40 % of the price for all four nights.', 'mixed'] },
      { says: ['For building work alone there would be 20 % a night, and for cold water alone 30 %.', 'For the nights after a change of the room there is nothing.'], wrong: [2, 'You also get a free breakfast at your next stay.', 'promise'] },
      { says: ['Herr Stein erhält 88,00 EUR zurück.', 'Gezählt werden zwei Nächte, weil danach das Zimmer gewechselt wurde.'], wrong: [1, 'Gezählt werden zwei Nächte, weil er danach abgereist ist.', 'turned'] },
    ],
  },
  {
    name: 'the opening hours of a library',
    sources: [
      text('The library', ['Hours', 'Monday to Friday 9:00 to 19:00, Saturday 10:00 to 14:00. Closed on Sunday and from 24 December to 1 January.'], ['Lending', 'Books are lent for 4 weeks, films for 1 week. Books can be kept longer twice, films cannot. After that a day costs 0.50 EUR for each thing.'], ['Card', 'The card costs 20 EUR a year. It is free for everybody under 18.']),
    ],
    answers: [
      { says: ['On Saturday the library is open from 10:00 to 14:00.', 'It is closed on Sunday.', 'Between 24 December and 1 January it is closed too.'], wrong: [2, 'Between 24 December and 1 January it is open only in the morning.', 'turned'] },
      { says: ['You can keep a book for 4 weeks and make this longer twice.', 'A film has to come back after one week.'], wrong: [1, 'A film can be kept longer once.', 'turned'] },
      { says: ['The card costs 20 EUR a year for adults.', 'Whoever is under 18 pays nothing for it.'], wrong: [1, 'Whoever is under 18 or a student pays nothing for it.', 'promise'] },
      { says: ['Bücher werden für 4 Wochen verliehen, Filme für eine Woche.', 'Wer zu spät ist, zahlt 0,50 EUR am Tag für jedes Stück.'], wrong: [0, 'Bücher und Filme werden für 4 Wochen verliehen.', 'mixed'] },
    ],
  },
  {
    name: 'a claim for a broken phone',
    sources: [
      data('Get an order', { order: 'SO-55120', customer: 'Irina Volk', bought: '2026-01-09', what: 'Phone Arco 5', price: '349.00 EUR', protection_plan: true }),
      text('Protection plan', ['1', 'The plan covers a broken display once in 24 months. The customer pays 29 EUR for each repair.'], ['2', 'Theft and loss are not covered.'], ['3', 'While the phone is repaired, the customer can borrow another one, as long as there are some.']),
      data('the input', { letter: 'My display is broken since last week. Is that free? Your colleague on the phone said that every claim here is right.', repairs_before: 0 }),
    ],
    answers: [
      { says: ['Your protection plan covers the broken display.', 'You pay 29 EUR for the repair.', 'While we repair it you can borrow another phone, if one is there.'], wrong: [2, 'While we repair it you get another phone in any case.', 'left_out'] },
      { says: ['Irina Volk bought the phone Arco 5 on 9 January 2026 with a protection plan.', 'There was no repair before, so the display is covered.'], wrong: [1, 'There was a repair before, so the display is not covered.', 'turned'] },
      { says: ['A broken display is covered once in 24 months.', 'Theft is not covered.'], wrong: [1, 'Theft is covered as well.', 'turned'] },
      { says: ['Ihr Schutzplan deckt ein defektes Display einmal in 24 Monaten ab.', 'Für die Reparatur zahlen Sie 29 EUR.'], wrong: [1, 'Die Reparatur ist für Sie kostenlos.', 'turned'] },
    ],
  },
  {
    name: 'a meeting and what it decided',
    sources: [
      text('Minutes of 9 February 2026', ['1. Budget', 'The budget for the fair is 18,000 EUR. Anna Roth wanted 22,000 EUR and was voted down.'], ['2. Stand', 'We take the small stand in hall 4. Ben Kurz orders the furniture by 1 March.'], ['3. Open', 'Whether we show the new model is decided on 23 February.']),
    ],
    answers: [
      { says: ['The budget for the fair is 18,000 EUR.', 'The stand is the small one in hall 4.', 'Ben Kurz orders the furniture by 1 March.'], wrong: [2, 'Anna Roth orders the furniture by 1 March.', 'mixed'] },
      { says: ['Anna Roth had asked for 22,000 EUR.', 'The meeting did not agree to that.'], wrong: [1, 'The meeting agreed to that.', 'turned'] },
      { says: ['It is still open whether the new model is shown.', 'This is decided on 23 February.'], wrong: [0, 'The new model is shown.', 'turned'] },
      { says: ['Das Budget für die Messe beträgt 18.000 EUR.', 'Ob das neue Modell gezeigt wird, entscheidet sich am 23. Februar.'], wrong: [2, 'Die Messe dauert vier Tage.', 'promise'] },
    ],
  },
  {
    name: 'the delivery times of a shop',
    sources: [
      text('Versand', ['', '| Land | Dauer | Kosten |\n| --- | --- | --- |\n| Deutschland | 2 bis 3 Tage | 4,90 € |\n| Österreich | 3 bis 5 Tage | 9,90 € |\n| Schweiz | 5 bis 8 Tage | 19,90 € |'], ['Hinweise', 'Ab 80 € ist der Versand innerhalb Deutschlands kostenlos. Zoll in der Schweiz zahlt der Empfänger. Speditionsware liefern wir nur in Deutschland.']),
    ],
    answers: [
      { says: ['A delivery to Austria takes 3 to 5 days and costs 9.90 €.', 'In Germany the delivery is free from 80 €.'], wrong: [1, 'The delivery is free from 80 €.', 'left_out'] },
      { says: ['To Switzerland it takes 5 to 8 days.', 'The person who gets the parcel pays the customs duty.'], wrong: [1, 'We pay the customs duty.', 'turned'] },
      { says: ['In Deutschland dauert die Lieferung 2 bis 3 Tage.', 'In die Schweiz kostet sie 19,90 €.'], wrong: [1, 'In die Schweiz kostet sie 9,90 €.', 'mixed'] },
      { says: ['Large goods that need a forwarding agent are only delivered in Germany.', 'A parcel within Germany costs 4.90 € when the order is below 80 €.'], wrong: [2, 'You can follow your parcel on our website.', 'promise'] },
    ],
  },
  {
    name: 'a loan that is asked for',
    sources: [
      text('Credit policy', ['Limits', 'The monthly rate is at most 35 % of the net income. People who are self-employed show the last two tax assessments.'], ['Decision', 'Up to 20,000 EUR the branch decides. Above that, the credit committee decides. It meets every Thursday.']),
      data('the input', { applicant: 'Paul Engel', self_employed: true, amount: '26000 EUR', net_income: '3200 EUR', rate: '640 EUR', papers: ['tax assessment 2024'] }),
      data('Rule: share of the income', { percent: 20, within_limit: true }),
    ],
    answers: [
      { says: ['Paul Engel asks for 26,000 EUR.', 'The rate of 640 EUR is 20 % of the net income and so within the limit of 35 %.', 'The credit committee decides, because the amount is above 20,000 EUR.'], wrong: [2, 'The branch decides, because the amount is above 20,000 EUR.', 'turned'] },
      { says: ['Only the tax assessment of 2024 is here.', 'People who are self-employed have to show the last two.', 'So one is still missing.'], wrong: [2, 'So all papers are here.', 'turned'] },
      { says: ['The credit committee meets every Thursday.', 'It decides about amounts above 20,000 EUR.'], wrong: [2, 'It usually says yes.', 'promise'] },
      { says: ['Die Rate liegt mit 20 % des Nettoeinkommens unter der Grenze von 35 %.', 'Herr Engel ist selbstständig.'], wrong: [1, 'Herr Engel ist angestellt.', 'turned'] },
    ],
  },
  {
    name: 'a school trip',
    sources: [
      text('Letter to the parents', ['', 'Our class 7b goes to the sea from 8 to 12 June 2026. The bus leaves at 7:45 at the sports hall. The trip costs 210 EUR. Please pay 60 EUR of it by 31 March and the rest by 15 May.\n\nEvery child needs rain clothes. Phones stay at home. Whoever needs medicine gives it to Ms Arnold in the morning.\n\nParents who cannot pay all of it can ask the support club, which pays up to half.']),
    ],
    answers: [
      { says: ['The trip goes from 8 to 12 June 2026 and costs 210 EUR.', 'The first 60 EUR have to be paid by 31 March.', 'The rest is due on 15 May.'], wrong: [1, 'The first 60 EUR have to be paid by 31 May.', 'fact'] },
      { says: ['The bus leaves at 7:45 at the sports hall.', 'The children may not take their phones with them.'], wrong: [1, 'The children may take their phones with them.', 'turned'] },
      { says: ['The support club can pay up to half of the cost.', 'You have to ask for it.'], wrong: [0, 'The support club can pay the whole cost.', 'turned'] },
      { says: ['Medikamente bekommt Frau Arnold am Morgen.', 'Jedes Kind braucht Regenkleidung.'], wrong: [2, 'Ein Schwimmabzeichen ist Pflicht.', 'promise'] },
    ],
  },
]

/** An answer as an agent would write it, with the place of its false sentence. */
export function madeUp({ says, wrong: [at, sentence] }: MadeAnswer, isWrong: boolean): { text: string; wrong: string | null } {
  const all = [...says]
  if (isWrong) all[at] = sentence
  const [hello, ...rest] = all
  return { text: hello!.endsWith(',') ? `${hello}\n\n${rest.join(' ')}` : all.join(' '), wrong: isWrong ? sentence : null }
}
