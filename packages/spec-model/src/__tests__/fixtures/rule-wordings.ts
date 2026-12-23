/**
 * RUL-6: twenty rules as two runs of the agent over the same code would word them, and rules that only one of the runs
 * wrote. Made up, and written down before the comparison was: what does not pair stays here as it is.
 */
export const RULE_WORDINGS: ReadonlyArray<readonly [first: string, second: string]> = [
  ['An order over 500 € needs the approval of a manager before it is sent.', 'Orders above 500 euros are only sent once a manager has approved them.'],
  ['A password has at least 12 characters.', 'Passwords shorter than 12 characters are refused.'],
  ['After five failed sign-ins the account is locked for 15 minutes.', 'Five wrong passwords in a row lock the account for 15 minutes.'],
  ['An invoice is due 30 days after it was issued.', 'The payment term of an invoice is 30 days from its issue date.'],
  ['A customer can cancel an order until it is shipped.', 'Once an order has been shipped, the customer can no longer cancel it.'],
  ['Refunds are possible for 14 days after delivery.', 'A customer can return goods and get the money back within 14 days of delivery.'],
  ['Only an administrator can delete a project.', 'Deleting a project is reserved for administrators.'],
  ['The exchange rates are updated every day at 06:00 from the European Central Bank.', 'Each morning at 06:00 the system fetches new exchange rates from the ECB.'],
  ['A discount code can be used once per customer.', 'Every customer may redeem a discount code a single time.'],
  ['An upload is refused when the file is larger than 25 MB.', 'Files of more than 25 MB cannot be uploaded.'],
  ['The total is rounded to two decimals.', 'Amounts in the total are rounded to 2 decimal places.'],
  ['An employee without a cost centre is left out of the payroll run.', 'The payroll run skips employees that have no cost centre.'],
  ['A reminder is sent three days before the appointment by text message.', 'Patients get an SMS reminder 3 days ahead of their appointment.'],
  ['Shipping is free from an order value of 50 €.', 'No shipping costs are charged for orders of 50 € or more.'],
  ['A vacation request that overlaps with another one of the same person is refused.', 'Two vacation requests of one employee must not cover the same days.'],
  ['The stock of an article is reserved when the order is paid.', 'Paying an order reserves the stock of its articles.'],
  ['Tax is 19 %, and 7 % for food and books.', 'Food and books are taxed at 7 %, everything else at 19 %.'],
  ['A session ends after 30 minutes without activity.', 'A user who does nothing for 30 minutes is signed out.'],
  ['Eine Bestellung über 1.000 € muss von der Einkaufsleitung freigegeben werden.', 'Bestellungen ab 1.000 € gibt die Einkaufsleitung frei.'],
  ['The customer gets a confirmation by email as soon as the order is paid.', 'When an order has been paid, a confirmation mail goes to the customer.'],
];

/** What only the first run wrote. */
export const ONLY_FIRST: readonly string[] = [
  'An order can have at most 50 items.',
  'The invoice number is the year and a consecutive number.',
  'An administrator can give other people the role Editor.',
  'A file that contains a virus is deleted, and its sender is told.',
  'A supplier is blocked after two complaints in a month.',
];

/** What only the second run wrote. */
export const ONLY_SECOND: readonly string[] = [
  'A customer can store several delivery addresses.',
  'Exchange rates that are older than three days raise a warning.',
  'An employee can take at most 10 days of vacation at a time.',
  'A project without members is archived after a year.',
  'Articles without a price are not shown in the shop.',
];

/** Twenty more, of other products. */
export const MORE_WORDINGS: ReadonlyArray<readonly [first: string, second: string]> = [
  ['A ticket without an answer for 7 days is closed automatically.', 'Tickets are closed on their own when nobody has replied for a week.'],
  ['A user can upload at most 10 pictures per listing.', 'Each listing holds up to 10 pictures.'],
  ['The seller is told by email when somebody makes an offer.', 'When an offer comes in, its seller receives an email.'],
  ['An offer below the minimum price is rejected without asking the seller.', 'Offers under the minimum price are declined automatically.'],
  ['The booking fee is 3 % of the price, at least 2 €.', 'A booking fee of 3 % is added, with a minimum of 2 euros.'],
  ['A room can be booked at most 365 days ahead.', 'Bookings are possible up to 365 days in advance.'],
  ['Guests under 18 cannot book a room by themselves.', 'A guest must be at least 18 years old to book.'],
  ['A deleted account is kept for 30 days and can be restored in that time.', 'Accounts can be restored within 30 days of their deletion.'],
  ['Two people cannot edit the same document at once.', 'A document that somebody is editing is locked for everyone else.'],
  ['A report shows at most 1,000 rows; the rest is in the CSV file.', 'Reports are cut after 1000 rows, and the CSV export has all of them.'],
  ['The API answers 429 after 100 requests in a minute.', 'More than 100 requests per minute are refused with the status 429.'],
  ['A gift card is valid for three years.', 'Gift cards expire 3 years after they were bought.'],
  ['Stock below 5 pieces is shown as "only a few left".', 'When fewer than 5 pieces are in stock, the shop says "only a few left".'],
  ['A driver has a break of 45 minutes after 4.5 hours at the wheel.', 'After 4.5 hours of driving, a break of 45 minutes is planned.'],
  ['The salary is paid on the 25th; on a weekend, on the Friday before.', 'Payday is the 25th of the month, or the last Friday when it falls on a weekend.'],
  ['A nurse cannot be planned for more than 5 night shifts in a row.', 'At most 5 consecutive night shifts are assigned to one nurse.'],
  ['A form with an error keeps what was typed.', 'Typed values stay in the form when it has an error.'],
  ['An admin sees all invoices, a member only their own.', 'Members see their own invoices; admins see every invoice.'],
  ['The VAT number is checked with the VIES service.', 'VAT numbers are validated against VIES.'],
  ['Ein Kunde kann eine Rechnung binnen 14 Tagen reklamieren.', 'Reklamationen einer Rechnung sind 14 Tage lang möglich.'],
];
export const MORE_ONLY_FIRST: readonly string[] = ['A listing without a picture is not shown.', 'A guest pays the full price when they do not come.', 'A document can be shared by a link.', 'Overtime is paid with 25 % more.'];
export const MORE_ONLY_SECOND: readonly string[] = ['A listing expires after 90 days.', 'A room is cleaned every day.', 'A nurse can swap a shift with somebody of the same ward.', 'Invoices are numbered without gaps.'];
