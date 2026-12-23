/**
 * RPL-1.2: a made-up shop, once as the old system has it and once as the new one does, to test how the agent pairs them:
 * 60 old features, 50 of which have a partner in the new shop and 10 have none, and a few that only the new one has. The
 * names and the words of the rules are other ones on each side, so that the names alone do not give the pairs away.
 *
 * One line for each thing:
 * - `# Old | New`: a folder; its feature is one too, and what follows is below it.
 * - `+ Old | New`: an old feature and its partner; `New A & New B` when two stand for it. The same new name may come
 *   again: it stands for several old ones.
 * - `- Old`: an old feature without a partner. `* New`: a feature that only the new shop has.
 * - `= old rule | new rule`: the same in other words. `! old rule | new rule`: they differ. `< old rule`, `> new rule`:
 *   on one side only. With two partners, `@2` before a new rule puts it into the second.
 */
const SHOP = `
# Catalogue | Products
= Only articles with a price are shown. | A product without a price is not listed.
+ Article search | Find products
= The hit list shows at most 50 articles on a page. | A result page holds no more than 50 products.
! Suggestions appear from the third letter on. | Suggestions appear once two letters are typed.
+ Article page | Product details
= The article page shows price, stock and delivery time. | Price, stock and delivery time are on the page of each product.
< A picture opens in a window of its own.
+ Category tree | Browse by category
= Categories have at most 4 levels. | The tree of categories is no deeper than four levels.
+ Special offers | Promotions
= A special offer has a start and an end date. | A promotion starts and ends on the dates set for it.
= The old price stays visible beside the special price. | While a promotion runs, the usual price is shown next to the reduced one.
- Catalogue on CD-ROM
< The catalogue is written to a CD image each quarter.
* Product reviews
> A customer may rate a product they bought with one to five stars.
* Wish list
> A signed-in customer keeps products on a list for later.

# Basket | Cart
= The basket survives closing the browser for 30 days. | A cart is kept for 30 days after the last change.
+ Put into basket | Add to cart
! At most 5 pieces of an article go into the basket. | A customer adds no more than 7 pieces of one product.
= An article that is sold out cannot be put into the basket. | Sold-out products cannot be added.
+ Change quantity | Edit cart lines
= Quantity 0 takes the article out of the basket. | Setting a line to 0 removes it.
+ Voucher codes | Coupons
= One voucher is accepted for each order. | An order takes a single coupon.
= An expired voucher is refused with its last day. | A coupon past its last day is rejected, and that day is named.
+ Gift wrapping | Gift options
= Gift wrapping costs 3 euros for each order. | Wrapping an order as a gift adds 3 euros.
< The customer chooses one of 4 papers.
+ Minimum order value | Order minimum
! Orders below 10 euros are not accepted. | An order needs a value of at least 15 euros.

# Ordering | Checkout
= An order gets its number when it is placed. | Each order receives its number at the moment it is submitted.
+ Order as a guest | Guest checkout
= A guest orders with name, address and email only. | Without an account, a name, an address and an email address are enough.
+ Terms and conditions | Legal consent
= The customer ticks the terms before the order is placed. | Submitting an order requires that the terms were accepted.
+ Order confirmation by mail | Confirmation message
= A mail with all lines of the order goes out within 5 minutes. | The customer receives an email listing the order's lines no later than 5 minutes after it.
- Order by fax
< The order form is printed with a barcode for the fax machine.
- Order by phone on ISDN
< The caller's number opens the customer's record at the operator's desk.
* Passkeys
> A customer signs in with a passkey instead of a password.

# Paying | Payments
= A payment is booked once, even if the button is pressed twice. | Pressing pay again does not charge a second time.
+ Credit card | Card payments
= The card number is never stored in the shop. | Card numbers do not reach the shop's database.
= After 3 refused cards the payment is locked for 30 minutes. | Three declined cards block payment for half an hour, which is 30 minutes.
+ Direct debit | SEPA direct debit
= The customer is told the amount 2 days before it is collected. | A notice with the amount goes out 2 days ahead of the collection.
+ Purchase on account | Pay by invoice
! Invoices are paid within 30 days. | An invoice is due after 14 days.
! Purchase on account is offered up to 500 euros. | Paying by invoice is possible up to 300 euros.
- Cash on delivery
< The driver collects the amount and a fee of 6 euros.
+ Dunning | Payment reminders
= Three reminders are sent before an invoice goes to collection. | An invoice is handed to collection only after 3 reminders.
* Instalments
> An amount above 200 euros can be paid in 3 to 12 monthly parts.

# Shipping | Delivery
= Shipping is free from 50 euros on. | Delivery costs nothing for orders of 50 euros or more.
+ Shipping costs | Delivery fees
= A parcel within the country costs 4.90 euros. | Domestic delivery is charged with 4.90 euros.
< A parcel above 20 kg costs a surcharge.
+ Express delivery | Next-day delivery
! Orders placed before 12:00 arrive the next working day. | An order submitted before 15:00 is delivered on the following working day.
+ Parcel tracking | Track a shipment
= The tracking number is mailed when the parcel leaves the store. | Once a parcel is handed over, the customer gets its tracking number by email.
+ Partial deliveries | Split shipments
= What is in stock is sent at once, the rest later without further costs. | Available items ship right away; the remaining ones follow free of charge.
+ Delivery address | Address book & Pickup points
= A customer keeps up to 10 delivery addresses. | Up to 10 addresses can be saved.
= A parcel can be sent to a parcel station. | @2 The customer may choose a station where the parcel waits.
> @2 A parcel waits at a pickup point for 7 days.

# Customer account | Accounts
= The mail address of an account is unique. | No two accounts share an email address.
+ Registration | Sign up
= A new account is active after the link in the mail was opened. | An account can be used once its email address was confirmed through the link.
+ Login | Sign in
! After 5 wrong passwords the account is locked for 15 minutes. | An account is blocked for 15 minutes after 10 failed attempts.
= A session ends after 30 minutes without a click. | Without activity a person is signed out after 30 minutes.
+ Forgotten password | Password reset
! The link to set a new password works for 24 hours. | A reset link expires after 1 hour.
+ Change password | Password reset
= A new password has at least 8 characters. | Passwords need 8 characters or more.
+ Address data | Profile
= Changing the name or address is written into the history. | Every change of a name or an address is recorded.
+ Delete account | Close account
= Orders stay for 10 years for the tax office when an account is deleted. | After an account was closed, its orders are kept for 10 years because of tax law.
- Bonus stamps
< Ten orders fill a stamp card, which is worth 5 euros.
- Colour schemes
< The customer chooses one of 6 colour schemes for the shop.
* Data download
> A person downloads everything that is stored about them.

# Orders and returns | After the purchase
= A customer sees the orders of the last 10 years. | The order list goes back 10 years.
+ Order history | My orders
= Each order shows its state: open, paid, sent or cancelled. | The list names whether an order is open, paid, shipped or cancelled.
+ Cancel an order | Cancellation
= An order can be cancelled until it is handed to the warehouse. | As long as the warehouse has not received it, the customer may cancel an order.
+ Return an article | Returns
! Articles can be sent back for 14 days. | A product may be returned within 30 days.
= The return label is free of charge. | Sending something back costs the customer nothing.
+ Refund | Refunds
= The money is paid back the way it was paid. | Refunds go to the original means of payment.
+ Invoice as PDF | Invoices
= Every invoice can be downloaded as a PDF file. | The PDF of each invoice is available for download.
+ Reorder | Buy again
= One click puts all articles of an old order into the basket. | The products of an earlier order can be added to the cart in a single step.
- Complaint letters
< A complaint is printed as a letter in one of 12 templates.

# Administration | Back office
= Every change by an employee is logged with name and time. | The log names who changed what in the back office, and when.
+ Article maintenance | Manage products
= An article number cannot be changed after it was saved. | The number of a product is fixed once it exists.
+ Stock | Inventory
= Stock below 5 pieces is shown in red. | Products with fewer than 5 pieces left are marked as low.
+ Stocktaking | Stock count
! Differences above 3 percent need a second person. | A count that differs by more than 5 percent has to be approved by a colleague.
+ Roles of employees | Staff permissions
= Only managers may change prices. | Changing a price needs the manager permission.
- Tape backup
< Every night at 2:00 the orders are written to tape.

# Interfaces | Integrations
= A failed transfer is repeated 3 times. | An integration tries again 3 times when a call fails.
+ Export to the accounting | Bookkeeping export
= All invoices of the day are handed to the accounting at night. | Each night the day's invoices go to the bookkeeping system.
+ Import from the suppliers | Supplier feed
= Prices of suppliers are read every 6 hours. | The feed of each supplier is imported every 6 hours.
+ Marketplace link | Marketplaces
= Stock is reported to the marketplaces every 15 minutes. | Marketplaces receive the stock every 15 minutes.
+ Newsletter | Email campaigns
= A subscriber confirms the address before the first newsletter. | Campaigns only go to addresses that were confirmed.
= Every newsletter has a link to unsubscribe. | One click in a campaign ends the subscription.
- Banner exchange
< Banners of partner shops rotate every 20 seconds.
- Catalogue by post
< The address of an interested person goes to the printing house every Friday.
* Webhooks
> A partner is told about a new order through a web address of theirs.
`

export interface ShopRule {
  id: string
  ref: string
  text: string
}
export interface ShopFeature {
  id: string
  name: string
  /** 1: a folder; 2: below one. */
  depth: number
  parent: string | null
  rules: ShopRule[]
}
/** What is right: the partners of an old feature, and its rules with those that stand for them. */
export interface ShopAnswer {
  with: string[]
  rules: Array<{ old: string; new: string[]; result: 'same' | 'different' }>
}
export interface ParityShop {
  old: ShopFeature[]
  new: ShopFeature[]
  answers: Map<string, ShopAnswer>
}

const uuidOf = (what: string) => {
  const h = new Bun.CryptoHasher('sha256').update(`parity-shop:${what}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

export function parityShop(): ParityShop {
  const old: ShopFeature[] = []
  const now: ShopFeature[] = []
  const answers = new Map<string, ShopAnswer>()
  const folder = { old: null as string | null, new: null as string | null }
  let feature: ShopFeature | null = null
  let partners: ShopFeature[] = []
  const add = (list: ShopFeature[], side: 'old' | 'new', name: string, depth: number): ShopFeature => {
    const known = list.find((f) => f.name === name)
    if (known) return known
    const made: ShopFeature = { id: uuidOf(`${side}:${name}`), name, depth, parent: depth === 1 ? null : folder[side], rules: [] }
    list.push(made)
    return made
  }
  const rule = (f: ShopFeature, side: string, text: string): string => {
    const prefix = f.name.toUpperCase().replace(/[^A-Z]+/g, '').slice(0, 8)
    const made = { id: uuidOf(`${side}:${f.name}:${text}`), ref: `REQ-${prefix}-${String(f.rules.length + 1).padStart(3, '0')}`, text }
    f.rules.push(made)
    return made.id
  }
  for (const line of SHOP.trim().split('\n').filter(Boolean)) {
    const mark = line[0]!
    const [left, right] = line.slice(2).split(' | ')
    if (mark === '#') {
      folder.old = folder.new = null
      feature = add(old, 'old', left!, 1)
      partners = [add(now, 'new', right!, 1)]
      folder.old = feature.id
      folder.new = partners[0]!.id
    } else if (mark === '+' || mark === '-') {
      feature = add(old, 'old', left!, 2)
      partners = right ? right.split(' & ').map((name) => add(now, 'new', name, 2)) : []
    } else if (mark === '*') {
      feature = null
      partners = [add(now, 'new', left!, 2)]
    } else {
      const said = mark === '>' ? left! : right
      const at = said?.startsWith('@2 ') ? 1 : 0
      const before = mark === '>' ? null : rule(feature!, 'old', left!)
      const after = said === undefined ? null : rule(partners[at]!, 'new', said.replace(/^@2 /, ''))
      if (before && after) answers.get(feature!.id)!.rules.push({ old: before, new: [after], result: mark === '=' ? 'same' : 'different' })
      continue
    }
    if (feature) answers.set(feature.id, { with: partners.map((p) => p.id), rules: [] })
  }
  return { old, new: now, answers }
}
