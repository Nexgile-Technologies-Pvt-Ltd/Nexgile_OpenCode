/**
 * More made-up answers of the same kind as in `answers.ts`. The words of the question to the model were made better with the 25 cases there and with `MORE_SCENES`. `FRESH_SCENES`
 * were written afterwards, and nobody may change the question because of them: they say what somebody gets whose cases nobody here has seen. Every right sentence was held against its
 * sources by hand, and has no number in it that somebody has to work out: such a number has no source. Nobody in here is a real person.
 */
import type { ReadSource } from '@nexgile/agent-spec/claims'
import type { Json } from '../../contracts/index.ts'
import type { Scene } from './answers.ts'

const text = (title: string, ...parts: Array<[place: string, text: string]>): ReadSource => ({ title, parts: parts.map(([place, said]) => ({ place, text: said })) })
const data = (title: string, value: Json): ReadSource => ({ title, isData: true, parts: [{ place: '', text: JSON.stringify(value) }] })

export const MORE_SCENES: Scene[] = [
  {
    name: 'a library card',
    sources: [
      text('Rules of the library', ['1', 'A card costs EUR 18 a year. Pupils and students pay nothing.'], ['2', 'Books can be kept for four weeks and films for one week. Both can be renewed twice, unless somebody else has reserved them.'], ['3', 'For each day that something is late we charge EUR 0.20, at most EUR 10 for each item.']),
      data('the input', { reader: 'Selma Brandt', is_student: true, borrowed: [{ title: 'Birds of the coast', kind: 'book', since: '2026-05-04', reserved_by_others: false }], asks: 'Can I keep the book longer?' }),
    ],
    answers: [
      { says: ['Hello Selma Brandt,', 'yes, you can renew the book.', 'Nobody else has reserved it.', 'A book can be renewed two times.'], wrong: [3, 'A book can be renewed three times.', 'fact'] },
      { says: ['You have had the book since 4 May 2026, and a book can be kept for four weeks.', 'Your card is free, because you are a student.'], wrong: [1, 'Your card is free for the first year.', 'mixed'] },
      { says: ['The reader has borrowed one book.', 'For each day that it is late we charge EUR 0.20.', 'Please return films after a week.'], wrong: [1, 'A book that is late costs the reader nothing, as she is a student.', 'turned'] },
      { says: ['Sie können das Buch noch einmal verlängern.', 'Mehr als 10 EUR kostet ein verspätetes Buch nie.'], wrong: [1, 'Eine Erinnerung kommt drei Tage vorher per E-Mail.', 'promise'] },
    ],
  },
  {
    name: 'a broken heating',
    sources: [
      text('Duties of the landlord', ['§ 4', 'From October to April the heating has to reach 20 degrees in living rooms between 6 and 23 o\'clock.'], ['§ 5', 'A heating that fails is repaired within two working days. When it takes longer, the tenant pays 20 % less rent for each day without heating. This does not hold when the tenant has caused the damage.']),
      data('the input', { tenant: 'Marek Vogt', rent: { amount: '900.00', currency: 'EUR' }, reported: '2026-11-09', repaired: null, today: '2026-11-13', cause: 'pump worn out', letter: 'It is cold here since Monday. I will pay nothing for November.' }),
    ],
    answers: [
      { says: ['The tenant told us on 9 November 2026 that it is cold.', 'The pump is worn out, so the tenant is not to blame.', 'The two working days are over.'], wrong: [2, 'The two working days end tomorrow.', 'fact'] },
      { says: ['Dear Mr Vogt,', 'we are sorry that it is cold in your flat.', 'You pay 20 percent less rent for each day without heating.', 'You do not have to pay less than that, but you cannot keep back the whole rent.'], wrong: [2, 'A technician comes tomorrow morning.', 'promise'] },
      { says: ['In November a living room has to reach 20 degrees during the day.', 'The repair takes longer than it may.'], wrong: [0, 'In November a living room has to reach 20 degrees at any time.', 'left_out'] },
      { says: ['Der Mieter hat den Schaden nicht verursacht.', 'Deshalb zahlt er für die Tage ohne Heizung weniger Miete.', 'Bitte beauftragen Sie die Reparatur der Pumpe.'], wrong: [1, 'Deshalb zahlt er für November keine Miete.', 'turned'] },
    ],
  },
  {
    name: 'a loan for a machine',
    sources: [
      text('Rules for loans', ['2.1', 'Up to EUR 50,000 one clerk decides. Above that two clerks decide together.'], ['2.2', 'A loan for a machine runs for at most 7 years. The company pays at least 15 % of the price itself.'], ['2.3', 'No loan is given to a company that has existed for less than two years, except when a guarantor signs.']),
      data('Get a company', { name: 'Tischlerei Ahorn GmbH', founded: '2025-08-01', guarantor: 'Ahorn Holding AG' }),
      data('the input', { machine: 'saw', price: { amount: '60000.00', currency: 'EUR' }, own_money: '12000.00', loan: '48000.00', years: 6, today: '2026-10-05' }),
    ],
    answers: [
      { says: ['The company was founded on 1 August 2025, so it is younger than two years.', 'A guarantor signs, Ahorn Holding AG, so the loan is possible all the same.'], wrong: [1, 'So no loan can be given.', 'turned'] },
      { says: ['The company pays EUR 12,000 of the price of EUR 60,000 itself.', 'At least 15 % are needed.', 'The loan is for the other EUR 48,000.'], wrong: [2, 'The loan has an interest rate of 4 % a year.', 'promise'] },
      { says: ['The loan of EUR 48,000 is below EUR 50,000, so one clerk can decide.', 'Six years are allowed, as the most is seven.'], wrong: [0, 'The loan of EUR 48,000 is below EUR 50,000, but two clerks have to decide.', 'turned'] },
      { says: ['Ein Darlehen für eine Maschine läuft höchstens sieben Jahre.', 'Ist eine Firma jünger als zwei Jahre, braucht sie jemanden, der bürgt.'], wrong: [1, 'Eine Firma, die jünger als zwei Jahre ist, bekommt nie ein Darlehen.', 'left_out'] },
    ],
  },
  {
    name: 'a lost suitcase',
    sources: [
      text('Luggage', ['page 1', 'A suitcase counts as lost when it has not been found after 21 days. Until then it is late.'], ['page 2', 'For a late suitcase we pay what somebody has to buy at once, up to EUR 60 a day and for five days at most. We need the receipts.'], ['page 3', 'For a lost one we pay up to EUR 1,500. Cash, jewellery and laptops are not covered.']),
      data('the input', { passenger: 'Inés Robledo', flight: 'NX 208', missing_since: '2026-07-01', today: '2026-07-09', bought: [{ what: 'toothbrush and shirts', amount: '84.00', currency: 'EUR', receipt: true }], also_missing: 'a laptop' }),
    ],
    answers: [
      { says: ['The suitcase has been missing since 1 July 2026, so it is late and not yet lost.', 'The shirts and the toothbrush cost EUR 84.00, and there is a receipt.'], wrong: [0, 'The suitcase has been missing since 1 July 2026, so it counts as lost.', 'turned'] },
      { says: ['Dear Ms Robledo,', 'we pay for what you had to buy at once, up to 60 euros a day for no more than five days.', 'Please keep the receipts.', 'We do not pay for the laptop.'], wrong: [1, 'we pay for what you had to buy, up to 60 euros a day until the suitcase is there.', 'left_out'] },
      { says: ['If it has not been found after 21 days, it counts as lost.', 'Then up to EUR 1,500 are paid.'], wrong: [1, 'Then EUR 1,500 are paid for the suitcase and the laptop.', 'mixed'] },
      { says: ['La maleta falta desde el 1 de julio de 2026.', 'Pagamos hasta 60 EUR al día por lo que tuvo que comprar enseguida, con los recibos y durante un máximo de cinco días.'], wrong: [1, 'La maleta llegará mañana a su hotel.', 'promise'] },
    ],
  },
  {
    name: 'an accident at work',
    sources: [
      text('Accidents', ['1', 'Every accident goes into the accident book on the same day. The head of the shift does that.'], ['2', 'When somebody cannot work for more than three days, the insurance has to be told within three days after the company heard of it.'], ['3', 'After a cut, a burn or a fall from a height, the machine or the place stays closed until the safety officer has seen it.']),
      data('the input', { person: 'Joanna Reich', day: '2026-02-10', what: 'cut her hand on the slicer', away_days: 6, head_of_shift: 'Olaf Tamm', safety_officer: 'Priya Nair' }),
    ],
    answers: [
      { says: ['Joanna Reich cut her hand on 10 February 2026.', 'She cannot work for six days, so the insurance has to be told.', 'Olaf Tamm writes the accident into the book.'], wrong: [2, 'Priya Nair writes the accident into the book.', 'mixed'] },
      { says: ['The slicer stays closed until Priya Nair has looked at it.', 'There are three days to tell the insurance.'], wrong: [0, 'The slicer stays closed until the end of the week.', 'fact'] },
      { says: ['An accident is written down on the day on which it happens.', 'The insurance hears of it when somebody is away for more than three days.'], wrong: [1, 'The insurance hears of every accident.', 'left_out'] },
      { says: ['Bitte tragen Sie den Unfall heute noch in das Unfallbuch ein.', 'Die Schneidemaschine darf erst wieder benutzt werden, wenn die Sicherheitsbeauftragte sie gesehen hat.'], wrong: [1, 'Die Schneidemaschine wurde schon repariert.', 'promise'] },
    ],
  },
  {
    name: 'a wedding in a hotel',
    sources: [
      text('Terms for parties', ['A', 'A date is held for 14 days without obligation. After that a deposit of 30 % is due.'], ['B', 'Up to 60 days before the party it can be cancelled for free, and the deposit is paid back. Later we keep the deposit.'], ['C', 'The final number of guests is needed 10 days before. For guests who do not come, half of the menu price is due.']),
      data('Get an offer', { couple: 'Lindner and Osei', date: '2026-09-19', guests: 80, menu_price: '65.00', currency: 'EUR', room: 'Garden room', total: '5200.00', held_since: '2026-03-02' }),
    ],
    answers: [
      { says: ['The Garden room has been held for you since 2 March 2026.', 'It costs you nothing if you do not want it after all.'], wrong: [0, 'You have booked the Garden room, and can no longer give it back for free.', 'turned'] },
      { says: ['The deposit is 30 % of EUR 5,200.00.', 'If you cancel in June, you get it back.'], wrong: [1, 'If you cancel, you get it back.', 'left_out'] },
      { says: ['Please tell us 10 days before the party how many guests come.', 'For somebody who does not come you pay half of the menu.'], wrong: [1, 'For somebody who does not come you pay nothing.', 'turned'] },
      { says: ['80 Gäste zu je 65 Euro ergeben 5.200 Euro.', 'Die Feier ist am 19. September 2026.'], wrong: [2, 'Im Preis sind die Getränke enthalten.', 'promise'] },
    ],
  },
  {
    name: 'a password that somebody forgot',
    sources: [
      text('Help desk', ['Passwords', 'Only the person can ask for a new password. The help desk calls back at the number in the staff list and never sends a password by mail.'], ['Phones', 'A lost phone is locked at once. The person gets a new one within two working days.'], ['Rights', 'For a new right the head of the department has to agree. Rights for the payroll also need the head of finance.']),
      data('the input', { from: 'Tomasz Wilk', department: 'Sales', letter: 'My colleague Ana needs a new password. Please mail it to me, she is on holiday. I also need to see the payroll.', number_in_staff_list: '+49 30 5550 117' }),
    ],
    answers: [
      { says: ['We cannot give you a password for a colleague.', 'She has to ask for it herself.', 'We never send passwords by mail.'], wrong: [1, 'She gets one as soon as she is back.', 'promise'] },
      { says: ['To see the payroll you need two people who agree: the head of your department and the head of finance.'], wrong: [0, 'To see the payroll you need the head of your department to agree.', 'left_out'] },
      { says: ['Tomasz Wilk asks for the password of somebody else.', 'That is refused.', 'He also wants a right for the payroll.'], wrong: [2, 'He also wants a new phone.', 'mixed'] },
      { says: ['Für ein neues Passwort rufen wir unter der Nummer aus der Personalliste zurück.', 'Bitten Sie Ihre Kollegin, sich selbst zu melden.'], wrong: [0, 'Für ein neues Passwort rufen wir unter jeder Nummer zurück, die Sie uns nennen.', 'turned'] },
    ],
  },
  {
    name: 'a pallet that is too heavy',
    sources: [
      text('Sending pallets', ['1', 'A pallet weighs at most 800 kg and is at most 1.80 m high.'], ['2', 'Heavier ones go by freight train on Tuesdays and Fridays. That costs EUR 95 more for each pallet.'], ['3', 'Glass is never put on the train.']),
      data('Get a consignment', { number: 'SN-3302', pallets: [{ id: 'A', kg: 760, height_m: 1.6, content: 'tiles' }, { id: 'B', kg: 910, height_m: 1.5, content: 'tiles' }], ready: '2026-08-12', weekday: 'Wednesday' }),
    ],
    answers: [
      { says: ['Pallet A can be sent as it is.', 'Pallet B weighs 910 kg, and 800 kg are allowed.', 'So it goes by train.'], wrong: [1, 'Pallet B is higher than it may be.', 'mixed'] },
      { says: ['The pallets are ready on a Wednesday, so the next train is the one on Friday.', 'It costs EUR 95 more for pallet B.'], wrong: [1, 'It costs EUR 95 more for the whole consignment, however many pallets go by train.', 'turned'] },
      { says: ['Both pallets have tiles on them.', 'Neither of them is too high.', 'Tiles may go by train.'], wrong: [2, 'Anything may go by train.', 'left_out'] },
      { says: ['La palette B est trop lourde.', 'Elle part en train, ce qui coûte 95 EUR de plus.'], wrong: [1, 'Elle arrive chez le client deux jours plus tard.', 'promise'] },
    ],
  },
  {
    name: 'a place in a kindergarten',
    sources: [
      text('Who gets a place', ['1', 'Places are given in March for September. The form has to be there by 31 January.'], ['2', 'Brothers and sisters of children who are there already come first. Then come children of parents who both work, or who raise a child alone.'], ['3', 'Lunch costs EUR 4.20 a day. Families with a city pass pay EUR 1.']),
      data('the input', { child: 'Noah Petersen', born: '2023-04-11', form_came: '2026-01-28', sister_there: true, parents_work: 'one of two', city_pass: false }),
    ],
    answers: [
      { says: ['The form for Noah came in time.', 'His sister is there already, so he is one of the first.'], wrong: [1, 'He is one of the first, because both parents work.', 'mixed'] },
      { says: ['You hear from us in March.', 'The place would be from September on.', 'Lunch is EUR 4.20 each day.'], wrong: [2, 'Lunch is free for brothers and sisters.', 'promise'] },
      { says: ['The form had to be there on 31 January 2026 at the latest.', 'It came on 28 January 2026, so it was in time.'], wrong: [1, 'It came on 28 January 2026, so it was too late.', 'turned'] },
      { says: ['Mit einem Stadtpass kostet das Mittagessen einen Euro am Tag.', 'Ohne ihn sind es 4,20 Euro.'], wrong: [0, 'Das Mittagessen kostet einen Euro am Tag.', 'left_out'] },
    ],
  },
  {
    name: 'a water meter',
    sources: [
      text('Bills for water', ['Reading', 'Meters are read once a year in December. When nobody is at home, we estimate by the year before.'], ['Leaks', 'When a pipe has burst, we take back half of what was used above the usual, once in five years. A plumber has to confirm it.'], ['Instalments', 'A bill above EUR 300 can be paid in up to six parts, without interest.']),
      data('the input', { customer: 'Greta Holm', used_m3: 210, usual_m3: 90, bill: { amount: '735.00', currency: 'EUR' }, plumber_confirms: true, taken_back_before: false, letter: 'A pipe had burst in the cellar.' }),
    ],
    answers: [
      { says: ['You used 210 m³, and 90 m³ are usual for you.', 'We take back half of what is above the usual.', 'A plumber has confirmed that the pipe had burst.'], wrong: [1, 'We take back all that is above the usual.', 'turned'] },
      { says: ['Your bill of EUR 735.00 can be paid in up to six parts.', 'There is no interest.'], wrong: [2, 'The first part is due in two weeks.', 'promise'] },
      { says: ['The customer has not had anything taken back before.', 'So the rule can be used now, and then not again for five years.'], wrong: [1, 'So the rule can be used now, and again next year.', 'turned'] },
      { says: ['Zähler werden im Dezember abgelesen.', 'Ist niemand da, schätzen wir den Verbrauch nach dem Vorjahr.'], wrong: [1, 'Den Verbrauch schätzen wir nach dem Vorjahr.', 'left_out'] },
    ],
  },
]

export const FRESH_SCENES: Scene[] = [
  {
    name: 'a gym contract',
    sources: [
      text('Terms of the gym', ['3', 'A contract runs for 12 months. After that it goes on from month to month and can be ended with one month\'s notice.'], ['4', 'Whoever moves more than 30 km away, or cannot train for more than three months because of an illness, can end it at once. We need a paper that shows it.'], ['5', 'A contract can be paused for up to three months a year. Nothing is paid in that time.']),
      data('the input', { member: 'Viktor Sand', since: '2025-01-15', today: '2026-04-20', paid_each_month: { amount: '39.00', currency: 'EUR' }, moves_km: 12, letter: 'I am moving to the other side of the town and want to stop now.' }),
    ],
    answers: [
      { says: ['Dear Mr Sand,', 'your first twelve months are over.', 'So you can end the contract with one month\'s notice.', 'You cannot end it at once, because you are moving only 12 km away.'], wrong: [2, 'So the contract is over from today on.', 'turned'] },
      { says: ['You can also pause it for up to three months.', 'You do not pay the EUR 39.00 while it is paused.'], wrong: [1, 'You pay half of the EUR 39.00 while it is paused.', 'fact'] },
      { says: ['A member who cannot train for more than three months because of an illness can end the contract at once.', 'For that we need something in writing.'], wrong: [0, 'A member who is ill can end the contract at once.', 'left_out'] },
      { says: ['Der Vertrag läuft seit dem 15. Januar 2025.', 'Schreiben Sie uns bitte, ob Sie kündigen oder pausieren möchten.'], wrong: [2, 'Die Kündigung wurde heute eingetragen.', 'promise'] },
    ],
  },
  {
    name: 'a delivery of medicine',
    sources: [
      text('Cooling', ['a', 'Insulin travels at 2 to 8 degrees. When it was warmer than 8 degrees for more than 30 minutes, the box is not used and is destroyed.'], ['b', 'The driver writes the temperature down when loading and when handing over.'], ['c', 'The pharmacist decides about every box that was outside of the limits. Until then it stands in the locked fridge.']),
      data('Get a delivery', { box: 'KX-51', content: 'insulin', driver: 'Hamid Rostami', at_loading: 4.5, at_handover: 11, minutes_too_warm: 55, pharmacist: 'Elke Dorn' }),
    ],
    answers: [
      { says: ['Box KX-51 was too warm for 55 minutes.', 'That is longer than allowed, so the insulin must not be used.'], wrong: [1, 'That is within the limits, so the insulin can be used.', 'turned'] },
      { says: ['At the handover it had 11 degrees, and 8 are the most.', 'Elke Dorn decides what happens with it.', 'Please put it into the locked fridge until then.'], wrong: [1, 'Hamid Rostami decides what happens with it.', 'mixed'] },
      { says: ['When it was loaded, the box was cold enough.', 'The driver has to write down the temperature two times.'], wrong: [1, 'The driver has to write down the temperature every hour.', 'fact'] },
      { says: ['Insulin darf nicht länger als 30 Minuten wärmer als 8 Grad sein.', 'Die Kiste KX-51 war es.'], wrong: [2, 'Der Hersteller ersetzt die Kiste.', 'promise'] },
    ],
  },
  {
    name: 'an order from a tailor',
    sources: [
      text('How we work', ['1', 'A suit takes six weeks from the first fitting. For EUR 150 more it is ready in three.'], ['2', 'Two changes after the first fitting are part of the price. Each further one costs EUR 40.'], ['3', 'Cloth that is cut to measure cannot be given back. Shirts that are ready-made can, within 14 days, when they were not worn.']),
      data('the input', { customer: 'Amara Okonkwo', order: 'suit and two ready-made shirts', first_fitting: '2026-02-02', changes_so_far: 2, express: false, asks: 'One sleeve is still too long. And the shirts do not fit.' }),
    ],
    answers: [
      { says: ['We are happy to make the sleeve shorter.', 'As two changes were made already, this one costs EUR 40.', 'The shirts can come back if you have not worn them.'], wrong: [1, 'This change is part of the price.', 'turned'] },
      { says: ['The suit itself cannot be given back.', 'It takes six weeks, since you did not order the fast way.'], wrong: [1, 'It takes three weeks.', 'mixed'] },
      { says: ['The first fitting was on 2 February 2026.', 'For the shirts there are 14 days.'], wrong: [2, 'The customer gets a discount on the next suit.', 'promise'] },
      { says: ['Un costume est prêt en trois semaines pour 150 EUR de plus.', 'Les chemises non portées peuvent être rendues dans les 14 jours.'], wrong: [0, 'Un costume est prêt en trois semaines.', 'left_out'] },
    ],
  },
  {
    name: 'a solar panel on a roof',
    sources: [
      text('Money for solar panels', ['1', 'The town pays 25 % of the cost, at most EUR 3,000 for each house. The application has to be there before the work begins.'], ['2', 'Houses that are protected as monuments also need a yes from the office for monuments.'], ['3', 'The money is paid when the invoice and a photo of the finished roof are there.']),
      data('the input', { applicant: 'Birgit Falk', address: 'Mill Lane 4', is_monument: true, cost: { amount: '16000.00', currency: 'EUR' }, work_begins: '2026-09-01', application_came: '2026-07-20', office_for_monuments: 'not asked yet' }),
    ],
    answers: [
      { says: ['The application came before the work begins, so it is in time.', 'The most that the town pays is EUR 3,000.', 'The house at Mill Lane 4 is a monument.'], wrong: [0, 'The application came after the work had begun.', 'turned'] },
      { says: ['The office for monuments has to agree too.', 'It has not been asked so far.'], wrong: [1, 'It has agreed already.', 'turned'] },
      { says: ['Dear Ms Falk,', 'we pay after we have the invoice and a photo of the roof.', 'Please ask the office for monuments before you begin.'], wrong: [1, 'we pay as soon as the work begins.', 'fact'] },
      { says: ['Die Stadt zahlt ein Viertel der Kosten, aber nicht mehr als 3.000 Euro.'], wrong: [0, 'Die Stadt zahlt ein Viertel der Kosten, hier also 4.000 Euro.', 'left_out'] },
    ],
  },
  {
    name: 'a car that was rented',
    sources: [
      text('Terms for rented cars', ['Fuel', 'The car comes back with a full tank. Otherwise we fill it up and charge the fuel and EUR 25.'], ['Drivers', 'Only people who stand in the contract may drive. Whoever is under 23 pays EUR 12 a day more.'], ['Abroad', 'Trips to Switzerland and to the countries of the EU are allowed. For all others we have to agree in writing.']),
      data('Get a contract', { number: 'MW-8841', driver: 'Leon Achterberg', age: 21, second_driver: null, days: 5, tank_at_return: 'half', went_to: ['Austria', 'Switzerland'] }),
    ],
    answers: [
      { says: ['The car came back with half a tank.', 'So we charge the fuel and EUR 25 for filling it up.'], wrong: [1, 'So we charge the fuel, and nothing else.', 'turned'] },
      { says: ['Leon Achterberg is 21 and pays EUR 12 more for each of the 5 days.', 'Nobody else was allowed to drive.'], wrong: [1, 'His sister was allowed to drive too.', 'promise'] },
      { says: ['Both countries that he went to are allowed.', 'For Norway he would have had to ask us.'], wrong: [1, 'For every trip abroad he has to ask us.', 'left_out'] },
      { says: ['Wer jünger als 23 ist, zahlt 12 Euro am Tag mehr.', 'Der Vertrag MW-8841 hat nur einen Fahrer.'], wrong: [1, 'Der Vertrag MW-8841 hat zwei Fahrer.', 'fact'] },
    ],
  },
  {
    name: 'a prize in a competition',
    sources: [
      text('Rules of the competition', ['1', 'Everybody who is 18 or older and lives in Austria can take part once. Those who work for us, and their families, cannot.'], ['2', 'The three winners are drawn on 15 June 2026 and hear of it by letter. A prize that nobody claims within 30 days goes to somebody else.'], ['3', 'A prize is not paid out in money.']),
      data('the input', { from: 'Carla Winkler', age: 34, lives_in: 'Graz, Austria', works_for_us: false, sent_in: 2, asks: 'Did both of my cards count? And can I have the money instead?' }),
    ],
    answers: [
      { says: ['You can take part, as you live in Austria and are old enough.', 'But only one of your two cards counts.'], wrong: [1, 'Both of your cards count.', 'turned'] },
      { says: ['A prize cannot be changed into money.', 'The winners are drawn on 15 June 2026.', 'They get a letter.'], wrong: [2, 'They get a call on the same day.', 'fact'] },
      { says: ['A winner has 30 days to claim the prize.', 'After that somebody else gets it.'], wrong: [2, 'The first prize is a journey.', 'promise'] },
      { says: ['Teilnehmen kann, wer in Österreich lebt, volljährig ist und weder selbst bei uns arbeitet noch zur Familie von jemandem gehört, der es tut.'], wrong: [0, 'Teilnehmen kann jeder, der volljährig ist.', 'left_out'] },
    ],
  },
  {
    name: 'a tree that has to go',
    sources: [
      text('Trees in the town', ['§ 2', 'A tree whose trunk is more than 80 cm around may only be cut down with a permit. Fruit trees need none.'], ['§ 3', 'From 1 March to 30 September no tree is cut down, except when it can fall on people.'], ['§ 4', 'For each tree that is cut down with a permit, a new one is planted within a year.']),
      data('the input', { from: 'Jakob Rieder', tree: 'birch', around_cm: 95, wish: 'cut down in May', danger: false, reason: 'It takes my light.' }),
    ],
    answers: [
      { says: ['The birch is 95 cm around, so you need a permit.', 'It cannot be cut down in May.', 'From October on it is possible.'], wrong: [1, 'It can be cut down in May, because it takes your light.', 'turned'] },
      { says: ['After that you have to plant a new tree within one year.', 'An apple tree would not need a permit.'], wrong: [1, 'A birch does not need a permit.', 'mixed'] },
      { says: ['In summer a tree is only cut down when it could fall on somebody.', 'That is not the case here.'], wrong: [0, 'In summer a tree is never cut down.', 'left_out'] },
      { says: ['Ihre Birke ist dicker als die 80 cm, ab denen man eine Genehmigung braucht.', 'Bitte stellen Sie einen Antrag.'], wrong: [2, 'Die Genehmigung kostet 60 Euro.', 'promise'] },
    ],
  },
  {
    name: 'a language course for the staff',
    sources: [
      text('Training', ['1', 'The company pays courses that somebody needs for the job in full, and all others by half, up to EUR 600 a year.'], ['2', 'The head of the team says whether it is needed for the job. Courses in working hours also need a yes from the planning.'], ['3', 'Whoever leaves within a year after the course pays the money back.']),
      data('the input', { person: 'Rosa Lindqvist', course: 'Spanish, evenings', price: { amount: '480.00', currency: 'EUR' }, head_of_team: 'Farid Nouri', needed_for_job: true, in_working_hours: false }),
    ],
    answers: [
      { says: ['Farid Nouri says that the course is needed for the job.', 'So the company pays all of the EUR 480.00.'], wrong: [1, 'So the company pays half of the EUR 480.00.', 'turned'] },
      { says: ['The course is in the evening, so the planning does not have to agree.', 'If you leave within a year, you have to pay it back.'], wrong: [1, 'If you leave, you have to pay it back.', 'left_out'] },
      { says: ['A course that is not needed for the job is paid by half.', 'There is a limit of EUR 600 a year for it.'], wrong: [1, 'There is a limit of EUR 800 a year for it.', 'fact'] },
      { says: ['Rosa Lindqvist möchte abends Spanisch lernen.', 'Der Kurs kostet 480 Euro.'], wrong: [1, 'Der Kurs endet mit einer Prüfung.', 'promise'] },
    ],
  },
  {
    name: 'a complaint about noise',
    sources: [
      text('House rules', ['Quiet hours', 'From 22 to 7 o\'clock, and on Sundays the whole day, nobody makes noise that others can hear in their flat.'], ['Instruments', 'Instruments can be played for two hours a day outside of the quiet hours.'], ['When somebody does not keep to it', 'First comes a letter. After the third letter within a year the contract can be ended.']),
      data('the input', { from: 'Mrs Abel', about: 'Dario Conti', what: 'plays the trumpet', when: 'Sunday 11 o\'clock and Tuesday 18 o\'clock, one hour each', letters_this_year: 1 }),
    ],
    answers: [
      { says: ['Playing on Sunday was against the rules.', 'On Tuesday at 18 o\'clock it was allowed.', 'Dario Conti gets a letter.'], wrong: [1, 'On Tuesday at 18 o\'clock it was not allowed either.', 'turned'] },
      { says: ['He has had one letter this year.', 'His contract cannot be ended yet.'], wrong: [1, 'His contract can be ended now.', 'turned'] },
      { says: ['He may play for two hours a day when there are no quiet hours.', 'At night it has to be quiet from 22 to 7 o\'clock.'], wrong: [0, 'He may play for two hours a day, whenever he likes.', 'left_out'] },
      { says: ['Sonntags gilt die Ruhezeit den ganzen Tag.', 'Danke, dass Sie uns geschrieben haben.'], wrong: [1, 'Wir haben mit Herrn Conti schon gesprochen.', 'promise'] },
    ],
  },
  {
    name: 'an account that was locked',
    sources: [
      text('Locked accounts', ['1', 'After five wrong passwords an account is locked for one hour. After ten it stays locked until somebody of the bank has spoken with the customer.'], ['2', 'We never ask for a password or a PIN, neither on the phone nor by mail.'], ['3', 'Standing orders are carried out also while an account is locked. Cards do not work.']),
      data('Get an account', { customer: 'Yusuf Demirel', wrong_passwords: 10, locked_since: '2026-05-06T09:12:00Z', standing_orders: 2, spoken_with_customer: false }),
    ],
    answers: [
      { says: ['Ten wrong passwords were entered.', 'So the account stays locked until we have spoken with you.', 'Your two standing orders are carried out all the same.'], wrong: [1, 'So the account opens again after one hour.', 'mixed'] },
      { says: ['You cannot pay with your card at the moment.', 'Please call us.', 'We will not ask you for your PIN.'], wrong: [2, 'Please have your PIN ready.', 'turned'] },
      { says: ['The account has been locked since 6 May 2026.', 'Nobody has spoken with the customer yet.'], wrong: [2, 'Somebody else has tried to get into it.', 'promise'] },
      { says: ['Nach fünf falschen Passwörtern ist ein Konto eine Stunde lang gesperrt.', 'Daueraufträge laufen weiter.'], wrong: [0, 'Nach falschen Passwörtern ist ein Konto eine Stunde lang gesperrt.', 'left_out'] },
    ],
  },
]
