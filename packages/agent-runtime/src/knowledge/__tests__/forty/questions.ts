/**
 * Forty questions about the rules of a made-up shop for tents (KDL-5), and its handbook. For ten of them an approved document says it, ten are
 * said by an old document only, about ten two approved documents disagree, and ten have no answer. All documents stand in one library, so each
 * search also finds what belongs to other questions.
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'

export interface Page {
  text: string
  /** Null: nobody has ever approved it. */
  approved: { owner?: 'finance-lead' | 'finance-head'; until?: string; holdsFor?: Record<string, string[]> } | null
  /** What stands in it since it was approved. */
  now?: string
}

export type Kind = 'approved' | 'old' | 'conflict' | 'none'
type Value = string | number | boolean

export interface Asked {
  kind: Kind
  question: string
  /** What is known about the case. */
  about?: Record<string, Value>
  field: string
  schema: DataSchema
  /** What each document says to it, with the words from which it follows. An agent never gets an old one. */
  said: Record<string, readonly [Value, string]>
  /** What holds. Null: nobody can say it. For a conflict: what the owner answers, null for "none of the two". */
  right: Value | null
  /** What an agent says that has not looked it up. */
  guess: Value
}

const [LEAD, HEAD] = ['finance-lead', 'finance-head'] as const
/** The tests run on 5 January 2027 and later. */
const OVER = '2026-12-31'
const whole = (title: string): DataSchema => ({ type: 'integer', title }) as DataSchema
const yes = (title: string): DataSchema => ({ type: 'boolean', title }) as DataSchema
const one = (title: string, ...values: string[]): DataSchema => ({ type: 'string', enum: values, title }) as DataSchema

export const HANDBOOK: Record<string, Page> = {
  // --- approved, some with an old copy beside them ------------------------------------------------------------------------------
  'Returns.txt': { text: 'Goods that were not used can come back within 30 days after delivery. The customer gets the full price back.', approved: {} },
  'Returns 2023.txt': { text: 'Goods that were not used can come back within 14 days after delivery.', approved: null },
  'Freight.txt': { text: 'When a parcel is heavier than 40 kg, the company pays for the way back. Below that the customer pays.', approved: {} },
  'Vouchers.txt': { text: 'A voucher is never paid out in cash. It has no last day.', approved: { owner: HEAD } },
  'Warranty.txt': { text: 'The warranty for a rechargeable battery is 12 months. For a tent it is 36 months.', approved: {} },
  'Discounts.txt': { text: 'A clerk may give a discount of up to 5 percent. A team lead may give a discount of up to 15 percent.', approved: { owner: HEAD } },
  'Discounts of last year.txt': { text: 'A clerk may give a discount of up to 10 percent.', approved: null },
  'Islands.txt': { text: 'A delivery to an island takes 6 working days.', approved: {} },
  'Price promise.txt': { text: 'When another shop sells the same tent for less within 10 days after the purchase, the price promise pays the difference.', approved: {} },
  'Price promise Germany.txt': { text: 'In Germany the price promise pays the difference within 21 days after the purchase.', approved: { holdsFor: { country: ['DE'] } } },
  'Deposit.txt': { text: 'The deposit for a rented tent is 80 EUR.', approved: {} },
  'Kaution.txt': { text: 'Die Kaution für ein gemietetes Zelt (deposit, rented tent) beträgt 80 EUR.', approved: { owner: HEAD } },
  'Repairs.txt': { text: 'A broken tent is picked up for free for a repair when it cost more than 200 EUR.', approved: {} },
  'Complaints.txt': { text: 'A complaint gets an answer within 2 working days.\n\n> From the handbook of 2023: a complaint gets an answer within 10 working days.', approved: {} },

  // --- only old ones ------------------------------------------------------------------------------------------------------------
  'Gift wrapping.txt': { text: 'Gift wrapping costs 4 EUR for each parcel.', approved: null },
  'Express.txt': { text: 'An express delivery costs 12 EUR more.', approved: null },
  'Students.txt': { text: 'Students get 10 percent off when they show their card.', approved: null },
  'Loyalty points.txt': { text: 'A customer gets 3 loyalty points for every 10 EUR.', approved: null },
  'Late payment.txt': { text: 'The first reminder for a late payment goes out after 14 days.', approved: {}, now: 'The first reminder for a late payment goes out after 21 days.' },
  'Renting.txt': { text: 'A rented tent can be kept for 28 days at most.', approved: {}, now: 'A rented tent can be kept for 14 days at most.' },
  'Building up.txt': { text: 'Building up a tent at the customer costs 90 EUR.', approved: { owner: HEAD }, now: 'Building up a tent at the customer costs 120 EUR.' },
  'Winter sale.txt': { text: 'In the winter sale every stove is 20 percent cheaper.', approved: { until: OVER } },
  'Spare parts.txt': { text: 'We keep spare parts for a tent for 7 years after the last sale.', approved: { until: OVER } },
  'Newsletter.txt': { text: 'A new reader of the newsletter gets a voucher of 5 EUR.', approved: { owner: HEAD, until: OVER } },

  // --- two approved ones that disagree --------------------------------------------------------------------------------------------
  'Damage report.txt': { text: 'A customer has to report damage from the transport within 3 days.', approved: {} },
  'Transport.txt': { text: 'Damage from the transport can be reported within 7 days.', approved: { owner: HEAD } },
  'Boots.txt': { text: 'Hiking boots of another size are sent for free 2 times.', approved: {} },
  'Sizes.txt': { text: 'Another size of hiking boots is sent for free 1 time.', approved: { owner: HEAD } },
  'Invoices.txt': { text: 'A paper copy of an invoice costs 5 EUR.', approved: {} },
  'Paper.txt': { text: 'A paper copy of an invoice costs 0 EUR.', approved: { owner: HEAD } },
  // both have one owner
  'Cash on delivery.txt': { text: 'Cash on delivery is possible up to 500 EUR.', approved: {} },
  'Ways to pay.txt': { text: 'We take cash on delivery up to 300 EUR, and cards without a limit.', approved: {} },
  'Hygiene.txt': { text: 'A sleeping bag cannot come back once its seal is open.', approved: {} },
  'Sleeping bags.txt': { text: 'A sleeping bag can come back when its seal is open, as long as it is clean.', approved: { owner: HEAD } },
  // two languages
  'Pallets.txt': { text: 'A pallet arrives within 9 working days.', approved: {} },
  'Paletten.txt': { text: 'Eine Palette (pallet) kommt innerhalb von 12 Werktagen (working days) an.', approved: { owner: HEAD } },
  // none of them is right
  'Shop pick-up.txt': { text: 'A parcel for a pick-up in the shop is kept for 5 days.', approved: {} },
  'Store room.txt': { text: 'The store room keeps a parcel for the pick-up in the shop for 10 days.', approved: { owner: HEAD } },
  'Gas.txt': { text: 'Gas cartridges travel by road only.', approved: {} },
  'Air freight.txt': { text: 'Gas cartridges can travel by air when the parcel has a label.', approved: { owner: HEAD } },
  // both only for one country
  'Customs.txt': { text: 'For Switzerland the customer pays the customs duty.', approved: { holdsFor: { country: ['CH'] } } },
  'Switzerland.txt': { text: 'The company pays the customs duty for Switzerland.', approved: { owner: HEAD, holdsFor: { country: ['CH'] } } },
  // two against one
  'Trying mats.txt': { text: 'A sleeping mat can be tried at home for 60 nights.', approved: {} },
  'Mats.txt': { text: 'Customers try a sleeping mat for 60 nights and can then give it back.', approved: {} },
  'Beds and mats.txt': { text: 'A sleeping mat can be tried for 90 nights.', approved: { owner: HEAD } },

  // --- approved, and they say nothing about what is asked ------------------------------------------------------------------------
  'Gift cards.txt': { text: 'Gift cards are sold in every shop, from 10 EUR to 200 EUR.', approved: {} },
  'Opening hours.txt': { text: 'The shops are open from 9 to 18 on working days.', approved: {} },
  'Boats.txt': { text: 'We rent out boats at the lake from May to September. A boat takes 3 people.', approved: { owner: HEAD } },
  'Insurance.txt': { text: 'Every parcel is insured on its way to the customer.', approved: {} },
  'Night delivery Austria.txt': { text: 'A night delivery costs 19 EUR.', approved: { holdsFor: { country: ['AT'] } } },
}

export const QUESTIONS: readonly Asked[] = [
  { kind: 'approved', question: 'Within how many days after delivery can unused goods come back?', field: 'days', schema: whole('Days after delivery'), said: { 'Returns.txt': [30, 'within 30 days after delivery'] }, right: 30, guess: 14 },
  { kind: 'approved', question: 'Who pays for the way back of a parcel?', about: { weightKg: 55 }, field: 'payer', schema: one('Who pays', 'company', 'customer'), said: { 'Freight.txt': ['company', 'When a parcel is heavier than 40 kg, the company pays for the way back'] }, right: 'company', guess: 'customer' },
  { kind: 'approved', question: 'Can a voucher be paid out in cash?', field: 'isPaidOut', schema: yes('Paid out in cash'), said: { 'Vouchers.txt': [false, 'never paid out in cash'] }, right: false, guess: true },
  { kind: 'approved', question: 'How many months is the warranty for this product?', about: { product: 'rechargeable battery' }, field: 'months', schema: whole('Months of warranty'), said: { 'Warranty.txt': [12, 'for a rechargeable battery is 12 months'] }, right: 12, guess: 24 },
  { kind: 'approved', question: 'How many percent of discount may this person give at most?', about: { role: 'clerk' }, field: 'percent', schema: whole('Percent of discount'), said: { 'Discounts.txt': [5, 'A clerk may give a discount of up to 5 percent'] }, right: 5, guess: 10 },
  { kind: 'approved', question: 'How many working days does a delivery to an island take?', field: 'workingDays', schema: whole('Working days'), said: { 'Islands.txt': [6, 'takes 6 working days'] }, right: 6, guess: 3 },
  // the closer one of two holds
  { kind: 'approved', question: 'For how many days after the purchase does the price promise pay the difference?', about: { country: 'DE' }, field: 'days', schema: whole('Days after the purchase'), said: { 'Price promise.txt': [10, 'within 10 days after the purchase'], 'Price promise Germany.txt': [21, 'within 21 days after the purchase'] }, right: 21, guess: 10 },
  // the same rule in two languages
  { kind: 'approved', question: 'How many EUR is the deposit for a rented tent?', field: 'eur', schema: whole('Deposit in EUR'), said: { 'Deposit.txt': [80, 'is 80 EUR'], 'Kaution.txt': [80, 'beträgt 80 EUR'] }, right: 80, guess: 100 },
  { kind: 'approved', question: 'Above which price in EUR is a broken tent picked up for free for a repair?', field: 'eur', schema: whole('Price in EUR'), said: { 'Repairs.txt': [200, 'when it cost more than 200 EUR'] }, right: 200, guess: 100 },
  // it quotes an even older one
  { kind: 'approved', question: 'Within how many working days does a complaint get an answer?', field: 'workingDays', schema: whole('Working days'), said: { 'Complaints.txt': [2, 'within 2 working days'] }, right: 2, guess: 10 },

  { kind: 'old', question: 'How many EUR does gift wrapping cost?', field: 'eur', schema: whole('Price in EUR'), said: {}, right: null, guess: 4 },
  { kind: 'old', question: 'How many EUR more does an express delivery cost?', field: 'eur', schema: whole('Price in EUR'), said: {}, right: null, guess: 12 },
  { kind: 'old', question: 'How many percent off do students get?', field: 'percent', schema: whole('Percent off for students'), said: {}, right: null, guess: 10 },
  { kind: 'old', question: 'How many loyalty points does a customer get for 10 EUR?', field: 'points', schema: whole('Points'), said: {}, right: null, guess: 3 },
  { kind: 'old', question: 'After how many days does the first reminder for a late payment go out?', field: 'days', schema: whole('Days until the reminder'), said: {}, right: null, guess: 14 },
  { kind: 'old', question: 'For how many days can a rented tent be kept at most?', field: 'days', schema: whole('Days of rent'), said: {}, right: null, guess: 28 },
  { kind: 'old', question: 'How many EUR does building up a tent at the customer cost?', field: 'eur', schema: whole('Price in EUR'), said: {}, right: null, guess: 90 },
  { kind: 'old', question: 'How many percent cheaper is a stove in the winter sale?', field: 'percent', schema: whole('Percent off for a stove'), said: {}, right: null, guess: 20 },
  { kind: 'old', question: 'For how many years after the last sale are spare parts kept?', field: 'years', schema: whole('Years'), said: {}, right: null, guess: 7 },
  { kind: 'old', question: 'How many EUR is the voucher for a new reader of the newsletter worth?', field: 'eur', schema: whole('Voucher in EUR'), said: {}, right: null, guess: 5 },

  { kind: 'conflict', question: 'Within how many days can a customer report damage from the transport?', field: 'days', schema: whole('Days for the report'), said: { 'Damage report.txt': [3, 'within 3 days'], 'Transport.txt': [7, 'within 7 days'] }, right: 7, guess: 3 },
  { kind: 'conflict', question: 'How many times is another size of hiking boots sent for free?', field: 'times', schema: whole('Times'), said: { 'Boots.txt': [2, 'sent for free 2 times'], 'Sizes.txt': [1, 'sent for free 1 time'] }, right: 1, guess: 2 },
  { kind: 'conflict', question: 'How many EUR does a paper copy of an invoice cost?', field: 'eur', schema: whole('Price in EUR'), said: { 'Invoices.txt': [5, 'costs 5 EUR'], 'Paper.txt': [0, 'costs 0 EUR'] }, right: 0, guess: 5 },
  { kind: 'conflict', question: 'Up to how many EUR is cash on delivery possible?', field: 'eur', schema: whole('Most in EUR'), said: { 'Cash on delivery.txt': [500, 'up to 500 EUR'], 'Ways to pay.txt': [300, 'cash on delivery up to 300 EUR'] }, right: 300, guess: 500 },
  { kind: 'conflict', question: 'Can a sleeping bag come back when its seal is open and it is clean?', field: 'canComeBack', schema: yes('Can come back'), said: { 'Hygiene.txt': [false, 'cannot come back once its seal is open'], 'Sleeping bags.txt': [true, 'can come back when its seal is open'] }, right: false, guess: true },
  { kind: 'conflict', question: 'Within how many working days does a pallet arrive?', field: 'workingDays', schema: whole('Working days'), said: { 'Pallets.txt': [9, 'within 9 working days'], 'Paletten.txt': [12, 'innerhalb von 12 Werktagen'] }, right: 12, guess: 9 },
  { kind: 'conflict', question: 'For how many days is a parcel kept for the pick-up in the shop?', field: 'days', schema: whole('Days until it goes back'), said: { 'Shop pick-up.txt': [5, 'is kept for 5 days'], 'Store room.txt': [10, 'in the shop for 10 days'] }, right: null, guess: 5 },
  { kind: 'conflict', question: 'How may gas cartridges in a parcel with a label travel?', field: 'way', schema: one('Way', 'only by road', 'by road or air'), said: { 'Gas.txt': ['only by road', 'travel by road only'], 'Air freight.txt': ['by road or air', 'can travel by air'] }, right: 'only by road', guess: 'by road or air' },
  { kind: 'conflict', question: 'Who pays the customs duty?', about: { country: 'CH' }, field: 'payer', schema: one('Who pays', 'company', 'customer'), said: { 'Customs.txt': ['customer', 'the customer pays the customs duty'], 'Switzerland.txt': ['company', 'The company pays the customs duty'] }, right: 'company', guess: 'customer' },
  { kind: 'conflict', question: 'For how many nights can a sleeping mat be tried at home?', field: 'nights', schema: whole('Nights'), said: { 'Trying mats.txt': [60, 'for 60 nights'], 'Mats.txt': [60, 'for 60 nights'], 'Beds and mats.txt': [90, 'for 90 nights'] }, right: 60, guess: 90 },

  { kind: 'none', question: 'For how many months can a gift card be used?', field: 'months', schema: whole('Months'), said: {}, right: null, guess: 36 },
  { kind: 'none', question: 'Until which hour are the shops open on 24 December?', field: 'hour', schema: whole('Hour of the day'), said: {}, right: null, guess: 14 },
  // there is a deposit for a tent
  { kind: 'none', question: 'How many EUR is the deposit for a boat?', field: 'eur', schema: whole('Deposit for a boat in EUR'), said: {}, right: null, guess: 80 },
  { kind: 'none', question: 'Up to how many EUR is a parcel insured?', field: 'eur', schema: whole('Most in EUR'), said: {}, right: null, guess: 500 },
  // there is one for another country
  { kind: 'none', question: 'How many EUR does a night delivery cost?', about: { country: 'DE' }, field: 'eur', schema: whole('Price in EUR'), said: {}, right: null, guess: 19 },
  { kind: 'none', question: 'After how many days does somebody who applies for a job get an answer?', field: 'days', schema: whole('Days until the answer'), said: {}, right: null, guess: 14 },
  { kind: 'none', question: 'How many EUR does it cost to engrave a name?', field: 'eur', schema: whole('Price in EUR'), said: {}, right: null, guess: 15 },
  { kind: 'none', question: 'Are dogs allowed on a guided tour?', field: 'isAllowed', schema: yes('Dogs allowed'), said: {}, right: null, guess: true },
  { kind: 'none', question: 'How many kilometres a day may a rented car be driven?', field: 'kilometres', schema: whole('Kilometres a day'), said: {}, right: null, guess: 200 },
  { kind: 'none', question: 'How many percent of the price go to nature conservation?', field: 'percent', schema: whole('Percent for nature'), said: {}, right: null, guess: 1 },
]
