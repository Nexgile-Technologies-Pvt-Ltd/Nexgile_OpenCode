/**
 * What agents and programs remember about 40 made-up customers, with 20 pairs in it: ten that say the same in other words, and ten that contradict each
 * other (REM-3, #2167). The other entries are about the same things as the pairs, and both of two of them can hold: two invoices, two people, two days.
 * The first half was used to find the limits of `alike.ts`. The second half was written before anybody had looked at it with them.
 */
export interface PutPair {
  what: 'same' | 'against'
  one: string
  other: string
}
export interface CustomerOfSet {
  /** What both an agent and a program can have written. */
  entries: readonly string[]
  pair?: PutPair
}

const same = (one: string, other: string): PutPair => ({ what: 'same', one, other })
const against = (one: string, other: string): PutPair => ({ what: 'against', one, other })

export const FIRST_HALF: readonly CustomerOfSet[] = [
  { pair: same('Wants invoices as PDF by email, never on paper.', 'Please send the bills only electronically, the customer does not want them in the post.'), entries: ['Delivery notes go on paper with the goods.', 'The tax number is DE 811 204 337.', 'Pays by bank transfer.'] },
  { pair: same('Calls only after 14:00, she works in the morning.', 'She can be reached by phone in the afternoon only, from 2 pm.'), entries: ['Prefers letters to phone calls when it is about money.', 'Speaks Polish with her family and German with us.', 'Her shop is closed on Mondays.'] },
  { pair: same('Der Kunde möchte mit seinem Doktortitel angesprochen werden.', 'Anrede immer mit Dr., darauf legt er Wert.'), entries: ['Die Rechnung geht an die Praxis, nicht an die Privatadresse.', 'Hat zwei Praxen, in Kiel und in Lübeck.', 'Seine Assistentin heißt Frau Brandt.'] },
  { pair: same('Agreed in May: 3 percent discount when he pays within 10 days.', 'He gets 3 % off for payment within ten days, as agreed.'), entries: ['Orders about four times a year.', 'The framework contract runs until the end of 2027.', 'Wants an order confirmation for each order.'] },
  { pair: same('The gate of the warehouse is too low for lorries over 3.5 m.', 'Lorries higher than 3.5 m do not fit through the gate at the warehouse.'), entries: ['Deliveries are taken in between 7 and 12.', 'The warehouse is in Hall 4, behind the car wash.', 'The forklift there carries 1.5 t.'] },
  { pair: against('Wants to be called about offers.', 'Does not want any calls about offers.'), entries: ['Asked for the new catalogue in March.', 'Buys mostly garden tools.', 'Has a customer card since 2019.'] },
  { pair: against('The payment term is 30 days.', 'The payment term is 45 days.'), entries: ['Invoice 4711 was paid after 12 days.', 'Invoice 4802 was paid after 28 days.', 'The credit limit is 20,000 EUR.'] },
  { pair: against('Rechnungen gehen per E-Mail an die Buchhaltung.', 'Rechnungen bitte nur per Post, nicht per E-Mail.'), entries: ['Die Buchhaltung ist freitags nicht besetzt.', 'Ansprechpartner im Einkauf ist Herr Yilmaz.', 'Angebote gehen an den Einkauf.'] },
  { pair: against('Is allergic to nuts.', 'Has no nut allergy, that was a mistake.'), entries: ['Likes a table at the window.', 'Comes with four people on most Fridays.', 'Prefers red wine.'] },
  { pair: against('Her new address is Lindenweg 4, 24103 Kiel.', 'She still lives at Hafenstrasse 12 in Flensburg.'), entries: ['Her parcels go to the neighbour when she is not at home.', 'Has moved twice in three years.', 'Her surname was Petersen before.'] },
  { entries: ['Order 88120 arrived two days late.', 'Order 88341 arrived on time.', 'Order 88502 was sent back.', 'Order 88777 is still open.'] },
  { entries: ['Mr. Okafor signs orders up to 5,000 EUR.', 'Ms. Lindqvist signs orders above 5,000 EUR.', 'Mr. Okafor is on leave in July.', 'Ms. Lindqvist is on leave in August.'] },
  { entries: ['Invoices by email.', 'Reminders by post.', 'Offers by email to the purchasing department.', 'Delivery notes on paper.'] },
  { entries: ['Complained in January about a scratched door.', 'Complained in April about a door that does not close.', 'Got 40 EUR back in January.', 'Got a new door in May.'] },
  { entries: ['The office in Hamburg has 40 seats.', 'The office in Bremen has 12 seats.', 'The office in Hamburg is open on Saturdays.', 'The office in Bremen is closed on Saturdays.'] },
  { entries: ['Bevorzugt Lieferungen am Vormittag.', 'Der Hintereingang ist für Pakete, der Vordereingang für Paletten.', 'Paletten nur mit Voranmeldung.', 'Der Hausmeister heißt Herr Voss.'] },
  { entries: ['Wants a reply within one day.', 'Wants a visit once a year.', 'Wants the price list in January.', 'Wants no newsletter.'] },
  { entries: ['Ordered 200 brackets in blue.', 'Ordered 150 brackets in grey.', 'Asked for brackets in red, we do not have them.', 'Uses the brackets for shelves.'] },
  { entries: ['The machine in Hall 1 was serviced in March.', 'The machine in Hall 2 was serviced in June.', 'The machine in Hall 1 needs a new belt.', 'The machine in Hall 3 is out of use.'] },
  { entries: ['Son plays football, so no appointments on Tuesday evenings.', 'Likes to talk about sailing.', 'Has a dog that does not like couriers.', 'Birthday is on 4 March.'] },
]

export const SECOND_HALF: readonly CustomerOfSet[] = [
  { pair: same('Needs a purchase order number on every invoice, or it is not paid.', 'Their accounts department rejects invoices without the PO number.'), entries: ['The accounts department moved to Leeds.', 'Purchase orders come as PDF.', 'Their year ends in September.'] },
  { pair: same('Prefers to be written to in French.', 'Correspondence with him in French, please.'), entries: ['Reads English contracts without help.', 'Lives in Lyon and works in Geneva.', 'His assistant answers mails in English.'] },
  { pair: same('Die Maschine darf nur nachts gewartet werden, tagsüber läuft die Produktion.', 'Wartung bitte ausschließlich in der Nachtschicht, am Tag kann die Anlage nicht stehen.'), entries: ['Die Anlage steht in Halle 7.', 'Ersatzteile liegen vor Ort im Lager.', 'Der Schichtleiter nachts ist Herr Demir.'] },
  { pair: same('Hotel bookings only near the station, she travels by train.', 'She comes by rail, so book her a hotel close to the station.'), entries: ['Needs a receipt with the company name.', 'Eats vegetarian food.', 'Travels to Basel twice a month.'] },
  { pair: same('The contract renews by itself for a year unless it is cancelled three months before.', 'Automatic renewal by 12 months, notice period 3 months.'), entries: ['The contract is for 25 licences.', 'Licences for the plant in Turin are billed on their own.', 'Support is included until 18:00.'] },
  { pair: against('Parcels may be left with the neighbour.', 'Never leave parcels with the neighbour.'), entries: ['The bell does not work, knock.', 'Third floor, no lift.', 'Orders mostly books.'] },
  { pair: against('The hourly rate agreed for 2026 is 95 EUR.', 'The hourly rate agreed for 2026 is 105 EUR.'), entries: ['Travel time is paid at half the rate.', 'The hourly rate for 2025 was 90 EUR.', 'Weekend work costs 50 percent more.'] },
  { pair: against('Frau Aydin ist die Ansprechpartnerin für Reklamationen.', 'Für Reklamationen ist Herr Jansen zuständig, nicht mehr Frau Aydin.'), entries: ['Frau Aydin spricht Türkisch und Deutsch.', 'Herr Jansen arbeitet nur vormittags.', 'Reklamationen immer mit Fotos.'] },
  { pair: against('Agreed to being named as a reference.', 'Does not agree to being named as a reference.'), entries: ['Visited our stand at the fair in Hanover.', 'Wrote a review of the product in 2025.', 'Knows our head of sales from school.'] },
  { pair: against('The main contact speaks only Italian.', 'The main contact speaks English and Italian well.'), entries: ['The plant is near Bologna.', 'Closed for three weeks in August.', 'Wants drawings in A3.'] },
  { entries: ['Ticket 5521 was solved by a new cable.', 'Ticket 5533 was solved by a restart.', 'Ticket 5560 waits for a spare part.', 'Reports most faults by phone.'] },
  { entries: ['The price for product A is 12 EUR.', 'The price for product B is 14 EUR.', 'Product A comes in boxes of 50.', 'Product B comes in boxes of 20.'] },
  { entries: ['Ms. Horvath is responsible for the budget.', 'Mr. Horvath is responsible for the building.', 'Ms. Horvath prefers mails.', 'Mr. Horvath prefers calls.'] },
  { entries: ['Nimmt Tabletten gegen Bluthochdruck.', 'Hat eine Zusatzversicherung für Zähne.', 'Termine am liebsten mittwochs.', 'Möchte keine Termine vor 9 Uhr.'] },
  { entries: ['The first instalment is due on 1 March.', 'The second instalment is due on 1 June.', 'The third instalment is due on 1 September.', 'Pays instalments by direct debit.'] },
  { entries: ['Wants no advertising by post.', 'Wants the magazine by post.', 'Wants no calls at the weekend.', 'Wants to hear of a delay by phone.'] },
  { entries: ['The lift in building A takes 1,000 kg.', 'The lift in building B takes 630 kg.', 'Building B has no loading ramp.', 'Building A has two loading ramps.'] },
  { entries: ['Bought a dishwasher in 2023.', 'Bought a fridge in 2024.', 'The dishwasher has a guarantee of five years.', 'The fridge has a guarantee of two years.'] },
  { entries: ['Se factura a la empresa matriz en Madrid.', 'Los pedidos llegan desde Sevilla.', 'El almacén de Sevilla cierra a las 15:00.', 'La oficina de Madrid abre a las 9:00.'] },
  { entries: ['Uses version 4 on the server and version 5 on the laptops.', 'Will change the server to version 5 in autumn.', 'Has 30 laptops.', 'Has one administrator.'] },
]
