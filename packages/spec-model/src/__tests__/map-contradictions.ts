/**
 * A requirements document of a made-up shop beside its company map (USE-5): 15 places that say something else than the map, and as many that only look like it. `byProgram`: a program can tell; the others
 * need somebody who knows what the words mean. Used by the tests of the check and by the run with a model (docs/specs/terms.md#when-a-requirement-says-something-else).
 */
import type { MapWord } from '../map-words.ts';

const word = (entry: string, title: string, meaning: string, also: string[] = []): MapWord => ({ entry, title, meaning, also, avoid: [] });
export const SHOP_MAP: readonly MapWord[] = [
  word('thing/customer', 'Customer', 'A company that bought from us at least once.', ['Kunde']),
  word('word/active-customer', 'Active customer', 'A customer with a paid order in the last 90 days.', ['aktiver Kunde']),
  word('word/open-order', 'Open order', 'An order that was paid and has not been delivered yet.', ['offene Bestellung']),
  word('word/large-order', 'Large order', 'An order of 5,000 EUR or more.'),
  word('word/vip-customer', 'VIP customer', 'A customer with more than 20 orders.'),
  word('word/goodwill', 'Goodwill', 'Money that we give back without having to.'),
  word('word/delivery-day', 'Delivery day', 'The day on which the parcel was handed to the carrier.'),
  word('word/return-period', 'Return period', '30 days from the day of delivery.'),
  word('word/fiscal-year', 'Fiscal year', 'The twelve months from 1 April to 31 March.'),
  word('number/turnover', 'Turnover', 'The net sum of all paid orders without returns, in EUR.', ['Umsatz']),
  word('number/returns-on-time', 'Returns paid on time', 'Of a hundred returns, how many were paid back within 5 days after they arrived.'),
  word('number/order-count', 'Number of orders', 'All orders of the month, without the orders of test customers.'),
];

export interface Planted { entry: string; text: string; byProgram: boolean }
export const PLANTED: readonly Planted[] = [
  { entry: 'word/active-customer', byProgram: true, text: 'WHEN an active customer (an order in the last 12 months) writes to us, THE shop SHALL show the message to the service first.' },
  { entry: 'number/turnover', byProgram: true, text: 'THE dashboard SHALL show the gross turnover of each month.' },
  { entry: 'number/turnover', byProgram: true, text: 'WHEN a month ends, THE report SHALL list turnover with returns for each country.' },
  { entry: 'word/vip-customer', byProgram: true, text: 'WHEN a company has more than 10 orders, THE shop SHALL treat it as a VIP customer.' },
  { entry: 'word/fiscal-year', byProgram: false, text: 'THE report SHALL close a fiscal year on 31 December.' },
  { entry: 'word/active-customer', byProgram: true, text: 'Ein aktiver Kunde ist ein Kunde, der in den letzten 6 Monaten bestellt hat.' },
  { entry: 'word/open-order', byProgram: false, text: 'WHEN an open order, that is, an order that nobody has paid yet, is older than a week, THE shop SHALL send a reminder to pay.' },
  { entry: 'word/delivery-day', byProgram: false, text: 'THE shop SHALL show as the delivery day the day on which the buyer signed for the parcel.' },
  { entry: 'word/active-customer', byProgram: true, text: 'WHEN a company has not bought anything for 6 months, THE shop SHALL no longer count it as an active customer.' },
  { entry: 'number/order-count', byProgram: false, text: 'THE dashboard SHALL show the number of orders including test customers.' },
  { entry: 'thing/customer', byProgram: false, text: 'WHEN somebody signs up and has never bought anything, THE shop SHALL list them as a customer.' },
  { entry: 'word/return-period', byProgram: true, text: 'WHEN the return period (14 days from the day of delivery) is over, THE shop SHALL refuse the return.' },
  { entry: 'word/goodwill', byProgram: false, text: 'WHEN the law obliges us to give money back, THE shop SHALL book the payment as goodwill.' },
  { entry: 'number/returns-on-time', byProgram: true, text: 'THE dashboard SHALL show returns paid on time (paid back within 10 days after they arrived).' },
];
/** The 15th stands in the document's own list of words. */
export const PLANTED_WORD: Planted = { entry: 'word/large-order', byProgram: true, text: '- **Large order**: An order of 10,000 EUR or more.' };

/** What only looks like it. */
export const HARMLESS: readonly string[] = [
  'WHEN an active customer sends back an order, THE shop SHALL pay back within 5 days.',
  'THE number returns paid on time SHALL stay above 95 %.',
  'WHEN an active customer signs in, THE shop SHALL greet them within 2 seconds.',
  'WHEN an active customer (a paid order in the last three months) asks for a voucher, THE shop SHALL send one of 20 EUR.',
  'THE dashboard SHALL show turnover with a chart for each of the last 24 months.',
  'THE report SHALL show turnover and gross margin beside each other.',
  'WHEN an active customer has more than 3 open orders, THE shop SHALL offer one delivery for all of them.',
  'WHEN an open order is older than 10 days, THE shop SHALL tell the warehouse.',
  'WHEN a VIP customer (more than twenty orders) calls, THE shop SHALL put them through at once.',
  'THE export SHALL hold turnover without returns, one line for each country.',
  'WHEN a large order comes in, THE shop SHALL ask for the approval of a second person within 2 hours.',
  'THE shop SHALL send the parcel to 14 Customer Street.',
  'WHEN a fiscal year ends, THE report SHALL be ready within 30 days.',
  'WHEN goodwill of more than 50 EUR is paid, THE shop SHALL ask for a reason.',
  'THE shop SHALL print the delivery day on the invoice.',
];

const criteria = (title: string, lines: readonly string[], at: number): string => `### Requirement ${at}: ${title}\n\n**User Story:** As a colleague, I want this, so that it works.\n\n#### Acceptance Criteria\n\n${lines.map((line, index) => `${index + 1}. ${line}`).join('\n')}\n`;
/** The document: requirement 1 holds what is planted, requirement 2 what is harmless. */
export const shopRequirements = (planted: readonly string[] = PLANTED.map(({ text }) => text), harmless: readonly string[] = HARMLESS, words: readonly string[] = [PLANTED_WORD.text]): string =>
  `# Requirements Document\n\n## Introduction\n\nReturns without a phone call.\n\n## Glossary\n\n${words.join('\n')}\n\n## Requirements\n\n${criteria('What the shop does', planted, 1)}\n${criteria('What the shop does as well', harmless, 2)}`;
