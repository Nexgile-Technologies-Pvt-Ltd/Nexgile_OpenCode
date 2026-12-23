/**
 * RPO-16: five made-up systems. Some of their features are the same capability under other names and in another language,
 * and some only share a word: "Orders" of a shop and "Order of steps" of a factory. `NEAR` holds how near their texts are for the
 * real language model (`meaningText`, measured on 23 December 2026), so that the tests judge what it says without it.
 */
import type { ScoredSystem } from '../score.ts'

interface MadeUp {
  title: string
  overview: string
  rules: string[]
  code: string[]
}

export const SYSTEMS = {
  shop: [
    { title: 'Orders', overview: 'A customer puts articles into the cart and places an order. The shop keeps the order with its lines and says when it is accepted.', rules: ['WHEN a customer places an order with an empty cart THE SYSTEM SHALL refuse it.', 'THE SYSTEM SHALL accept at most 10 pieces of one article in an order.', 'WHEN an order is accepted THE SYSTEM SHALL send a confirmation by email.', 'WHILE an order is not shipped THE SYSTEM SHALL let the customer cancel it.'], code: ["app.post('/orders', placeOrder)", 'insert into orders (customer_id, total) values ($1, $2)', 'insert into order_lines (order_id, article_id, pieces)'] },
    { title: 'Pricing', overview: 'What a customer pays: the list price of each article, a discount for large quantities, and the shipping fee.', rules: ['WHEN an order has more than 20 pieces THE SYSTEM SHALL take 5 percent off.', 'THE SYSTEM SHALL charge 4.90 EUR for shipping below 50 EUR.', 'THE SYSTEM SHALL round each line to whole cents.'], code: ['select list_price from price_list where article_id = $1', "app.get('/prices/:article', priceOf)"] },
    { title: 'Product search', overview: 'Customers find articles by words, brand and category, the most relevant first.', rules: ['THE SYSTEM SHALL list at most 24 articles a page.', 'WHEN nothing is found THE SYSTEM SHALL show the most sold articles.'], code: ['select id from articles where search_vector @@ $1'] },
    { title: 'Reviews', overview: 'Customers rate articles they bought with one to five stars and a text that others can read.', rules: ['THE SYSTEM SHALL take a review only from somebody who bought the article.', 'A review with a banned word waits for a moderator.'], code: ['insert into reviews (article_id, stars, text)'] },
    { title: 'Customer accounts', overview: 'People register with an email address and a password, sign in, and keep their addresses.', rules: ['A password has at least 12 characters.', 'After 5 wrong passwords the account is locked for 15 minutes.'], code: ['select password_hash from customers where email = $1'] },
  ],
  wholesale: [
    { title: 'Sales orders', overview: 'A clerk enters what a retailer wants to buy, on the phone or from a letter. The order is checked against the credit limit of the retailer and then released.', rules: ['WHEN the open amount is above the credit limit THE SYSTEM SHALL hold the order.', 'An order holds at most 200 positions.', 'WHEN an order is released THE SYSTEM SHALL print an order confirmation.', 'An order that was released can be cancelled by a supervisor only.'], code: ['INSERT INTO SALES_ORDER (ORDER_NO, RETAILER_NO) VALUES (:NO, :RET)', '@PostMapping("/sales-orders")'] },
    { title: 'Conditions', overview: 'Which price a retailer gets: the group price, the agreed rebate and what is added for freight.', rules: ['A retailer of group A gets 12 percent off the list price.', 'WHEN an order has more than 100 pieces THE SYSTEM SHALL take 8 percent off.', 'Freight is free above 500 EUR.'], code: ['SELECT PRICE FROM PRICE_LIST WHERE GROUP_ID = :G', 'SELECT REBATE FROM CONDITIONS'] },
    { title: 'Truck routes', overview: 'The dispatcher plans which truck brings which pallets to which retailer on a day.', rules: ['A truck takes at most 33 pallets.', 'A driver works at most 9 hours a day.'], code: ['SELECT * FROM ROUTES WHERE DAY = :D'] },
    { title: 'Stock counting', overview: 'Once a year the warehouse counts every shelf, and differences are booked.', rules: ['A shelf that is counted is locked for picking.', 'A difference above 100 EUR is counted again.'], code: ['UPDATE STOCK SET PIECES = :P WHERE SHELF = :S'] },
    { title: 'Commission', overview: 'Sales people get a share of what their retailers paid in a month.', rules: ['The commission is 2 percent of the paid amount.', 'Commission is paid on the 15th of the next month.'], code: ['SELECT SUM(AMOUNT) FROM PAYMENTS WHERE SALES_PERSON = :P'] },
  ],
  factory: [
    { title: 'Bestellungen der Filialen', overview: 'Eine Filiale bestellt Ware beim Werk. Die Bestellung hat Positionen und wird am selben Tag bestätigt.', rules: ['Eine Bestellung ohne Position wird abgelehnt.', 'Bestellungen nach 14 Uhr werden am nächsten Tag bearbeitet.', 'Eine Filiale kann eine Bestellung bis zur Auslieferung stornieren.'], code: ["router.post('/bestellungen', anlegen)", 'insert into bestellungen (filiale, datum)'] },
    { title: 'Preisfindung', overview: 'Was eine Filiale für die Ware zahlt: der Verrechnungspreis und ein Nachlass bei großen Mengen.', rules: ['Ab 50 Stück gibt es 3 Prozent Nachlass.', 'Preise gelten für ein Quartal.'], code: ['select preis from verrechnungspreise where artikel = $1'] },
    { title: 'Order of steps', overview: 'The steps to make a product stand in a fixed order: a machine starts a step only when the one before it is done.', rules: ['WHEN a step is not finished THE SYSTEM SHALL not start the next one.', 'A foreman can change the order of two steps before the first one starts.'], code: ['select step_no from work_steps where product_id = $1 order by step_no', "router.put('/steps/:id', moveStep)"] },
    { title: 'Machine maintenance', overview: 'Each machine is serviced after a number of hours, and stands still until somebody signs it off.', rules: ['A machine is serviced after 500 hours.', 'WHILE a machine is serviced THE SYSTEM SHALL plan no step on it.'], code: ['select hours from machines where id = $1'] },
    { title: 'Shift plan', overview: 'Who works when: early, late and night shift, with the rest time between two of them.', rules: ['Between two shifts are at least 11 hours.', 'A plan is published 14 days before.'], code: ['select person from shifts where day = $1'] },
  ],
  clinic: [
    { title: 'Appointments', overview: 'A patient books a time with a doctor, and is reminded the day before.', rules: ['An appointment lasts 15 minutes.', 'A patient can cancel until 24 hours before.'], code: ['insert into appointments'] },
    { title: 'Prescriptions', overview: 'A doctor prescribes a medicine, and the pharmacy reads it with a code.', rules: ['A prescription is valid for 28 days.'], code: ['select * from prescriptions'] },
    { title: 'Lab results', overview: 'The lab sends the values of a blood sample, and marks those out of range.', rules: ['A value out of range is marked red.'], code: ['insert into lab_values'] },
    { title: 'Patient record', overview: 'Diagnoses, allergies and letters of a patient in one place.', rules: ['Only the treating doctor opens a record.', 'Each access is logged.'], code: ['select * from diagnoses'] },
  ],
  bank: [
    { title: 'Payments', overview: 'A customer sends money to another account, at once or on a day.', rules: ['A payment above 10,000 EUR needs a second approval.', 'A payment on a holiday goes out on the next working day.'], code: ['insert into payments'] },
    { title: 'Sign in', overview: 'Customers sign in with their number, a PIN and a code from their phone.', rules: ['After 3 wrong PINs the access is locked.', 'A session ends after 5 minutes without a click.'], code: ['select pin_hash from logins'] },
    { title: 'Statements', overview: 'Each month the customer gets a list of all bookings as a PDF.', rules: ['Statements are kept for 10 years.'], code: ['select * from bookings'] },
    { title: 'Loans', overview: 'A customer asks for a loan, and the system says if it can be granted and at what rate.', rules: ['The rate depends on the score.', 'A loan runs for at most 84 months.'], code: ['insert into loan_requests'] },
  ],
} satisfies Record<string, MadeUp[]>
export type SystemName = keyof typeof SYSTEMS

/** The pairs that are the same capability. */
export const SAME: ReadonlyArray<readonly [string, string]> = [
  ['Orders', 'Sales orders'],
  ['Orders', 'Bestellungen der Filialen'],
  ['Sales orders', 'Bestellungen der Filialen'],
  ['Pricing', 'Conditions'],
  ['Pricing', 'Preisfindung'],
  ['Conditions', 'Preisfindung'],
]

/** Ten thousand times the similarity of each feature to those before it, in the order of `SYSTEMS`. */
const NEAR = `
8810
8368 8434
8575 8310 8435
8297 7935 7842 7988
9193 8700 8366 8385 8253
8559 9119 8154 8238 7770 8737
8079 8334 7818 7460 7394 8203 8439
8356 8320 8262 8027 7881 8559 8487 7995
8155 8664 7718 8174 7647 8689 8645 8051 8275
8538 8104 7839 7981 7509 8782 8223 8176 8144 8305
7926 8819 7649 7553 7415 8422 8659 8035 8345 8586 8668
8451 7997 8078 7755 7501 8434 8018 7951 7991 7867 8284 7731
8194 8019 7822 7832 7664 8119 7696 8011 7986 7960 8075 7892 8492
7680 7840 7540 7601 7411 7958 8032 8279 8090 8073 8032 7822 8261 8302
8194 7765 7329 7676 7854 8030 7537 7600 7648 7882 8038 7667 7937 8297 8374
8383 8164 7789 8081 8139 8273 7857 7717 7689 7824 7800 7659 7911 7998 7987 8620
7633 7619 7562 7838 7659 7937 7612 7251 7963 7290 7504 7413 7630 7453 7523 7504 7701
7695 7368 7617 7765 7774 7734 7399 7217 7494 7342 7322 7251 7455 7546 7384 8429 7965 7496
8465 8267 7438 7920 8229 8493 8016 7746 7959 8335 8219 7912 7802 7938 7913 7856 7907 7469 7351
8365 7900 7887 7917 8846 8420 7734 7442 7969 8002 7820 7587 7874 7914 7518 7954 7810 7436 7827 8228
8088 7872 7913 7938 7873 8229 7812 7910 8270 8060 8095 7644 7897 7964 7969 8299 7763 7519 7962 7911 8034
8348 8144 7904 8222 7931 8634 7927 7641 7876 8093 7838 7685 7884 8315 7779 7882 8071 7728 7270 8238 7786 7939
`
  .trim()
  .split('\n')
  .map((line) => line.split(' ').map((n) => Number(n) / 10_000))

/** Vectors of length one that are as near to each other as the model's (the Cholesky factors of their similarities). */
function vectors(): Float32Array[] {
  const size = NEAR.length + 1
  const out = Array.from({ length: size }, () => new Float64Array(size))
  const dot = (i: number, j: number, upTo: number) => out[i]!.subarray(0, upTo).reduce((sum, n, at) => sum + n * out[j]![at]!, 0)
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < i; j++) out[i]![j] = (NEAR[i - 1]![j]! - dot(i, j, j)) / out[j]![j]!
    out[i]![i] = Math.sqrt(1 - dot(i, i, i))
  }
  return out.map((v) => Float32Array.from(v))
}
const VECTORS = vectors()
const TITLES = Object.values(SYSTEMS).flatMap((features) => features.map((f) => f.title))
/** What the language model says of a feature of these systems, by its title. */
export const vectorOf = (title: string): Float32Array | null => VECTORS[TITLES.indexOf(title)] ?? null

/** These systems, read by the language model or not; a feature's id is its title. */
export const madeUp = (names: readonly SystemName[], opts: { read: boolean }): ScoredSystem[] =>
  names.map((name) => ({ id: name, features: SYSTEMS[name].map((f) => ({ id: f.title, ...f, vector: opts.read ? vectorOf(f.title) : null })) }))
