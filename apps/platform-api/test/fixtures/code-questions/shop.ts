/**
 * A made-up lamp shop in three repositories, and 40 questions about it with the files that a right answer names (WIS-2). The questions use the words of somebody who
 * does not know the code: hardly one of them stands in the file that it is about.
 */
type Files = Record<string, string>

const SHOP: Files = {
  'README.md': '# Shop\n\nThe web shop for lamps. Orders, payment and accounts live here. Goods live in `warehouse`, and mails go out through `mail-worker`.\n',
  'src/orders/confirm.ts': `import { orders } from '../db/orders'
import { queue } from '../queue'

/** Confirms an order once it is paid, and tells the customer. */
export async function confirmOrder(id: string): Promise<void> {
  const order = await orders.get(id)
  if (order.state !== 'paid') throw new Error('not paid yet')
  await orders.set(id, { state: 'confirmed', confirmedAt: new Date() })
  await queue.add('mail', { to: order.customer.email, template: 'order-confirmed', data: { id } })
}
`,
  'src/orders/cancel.ts': `import { orders } from '../db/orders'
import { queue } from '../queue'

/** Until the parcel is packed, for at most this long after the order. */
export const CANCEL_WITHIN_HOURS = 24

export async function cancelOrder(id: string, now = Date.now()): Promise<void> {
  const order = await orders.get(id)
  if (now - order.createdAt.getTime() > CANCEL_WITHIN_HOURS * 3_600_000 || order.packedAt) throw new Error('too late')
  await orders.set(id, { state: 'cancelled' })
  await queue.add('refund', { orderId: id })
}
`,
  'src/orders/number.ts': `/** L-2027-000123: the year, and a number that begins again on the first of January. */
export const orderNumber = (year: number, n: number): string => \`L-\${year}-\${String(n).padStart(6, '0')}\`
`,
  'src/cart/shipping.ts': `/** Whoever orders for this much pays nothing for the parcel. In cents. */
const FREE_FROM = 7_500
const PER_COUNTRY: Record<string, number> = { DE: 490, AT: 790, CH: 1_290 }

export function shippingFee(sum: number, country: string): number {
  if (sum >= FREE_FROM && country !== 'CH') return 0
  return PER_COUNTRY[country] ?? 1_990
}
`,
  'src/cart/voucher.ts': `import { vouchers } from '../db/vouchers'

/** One code for each cart. A code with a percentage never takes off more than its cap. */
export async function redeem(code: string, sum: number): Promise<number> {
  const voucher = await vouchers.byCode(code.trim().toUpperCase())
  if (!voucher || voucher.endsAt < new Date()) throw new Error('voucher_invalid')
  const off = voucher.percent ? Math.min((sum * voucher.percent) / 100, voucher.cap ?? Infinity) : voucher.amount
  return Math.max(0, sum - off)
}
`,
  'src/cart/tax.ts': `/** What is in the price already, by country. */
export const VAT = { DE: 0.19, AT: 0.2, CH: 0.081 } as const
export const taxIn = (gross: number, country: keyof typeof VAT): number => Math.round(gross - gross / (1 + VAT[country]))
`,
  'src/payment/card.ts': `import { provider } from './provider'

/** Asks the bank for the money. Answers 'again' when the bank did not answer: the caller tries once more with the same key, so nobody pays twice. */
export async function charge(orderId: string, cents: number, token: string): Promise<'paid' | 'declined' | 'again'> {
  try {
    const res = await provider.charges.create({ amount: cents, currency: 'eur', source: token }, { idempotencyKey: \`order-\${orderId}\` })
    return res.status === 'succeeded' ? 'paid' : 'declined'
  } catch (error) {
    if ((error as { code?: string }).code === 'ETIMEDOUT') return 'again'
    throw error
  }
}
`,
  'src/payment/invoice.ts': `import PDFDocument from 'pdfkit'
import { storage } from '../storage'

/** The bill as a PDF; it is kept for ten years, as the law wants it. */
export const KEEP_YEARS = 10
export async function makeInvoice(order: { number: string; lines: Array<{ name: string; cents: number }> }): Promise<string> {
  const pdf = new PDFDocument()
  for (const line of order.lines) pdf.text(\`\${line.name}  \${(line.cents / 100).toFixed(2)}\`)
  return storage.put(\`invoices/\${order.number}.pdf\`, pdf, { keepYears: KEEP_YEARS })
}
`,
  'src/account/password.ts': `import { hash, verify } from 'argon2'

const MIN_LENGTH = 12
export async function setPassword(user: { save(hash: string): Promise<void> }, password: string): Promise<void> {
  if (password.length < MIN_LENGTH) throw new Error('too_short')
  await user.save(await hash(password))
}
export const isRight = (stored: string, password: string): Promise<boolean> => verify(stored, password)
`,
  'src/account/lockout.ts': `import { redis } from '../redis'

/** After five wrong tries nobody gets in for a quarter of an hour. */
const TRIES = 5
const PAUSE_SECONDS = 900
export async function mayTry(email: string): Promise<boolean> {
  return Number((await redis.get(\`tries:\${email}\`)) ?? 0) < TRIES
}
export async function failed(email: string): Promise<void> {
  const key = \`tries:\${email}\`
  if ((await redis.incr(key)) === 1) await redis.expire(key, PAUSE_SECONDS)
}
`,
  'src/account/erase.ts': `import { db } from '../db'

/** A customer goes for good: the name and the address are taken out, the orders stay for the books. */
export async function eraseCustomer(id: string): Promise<void> {
  await db.query('update customers set name = null, email = null, address = null, erased_at = now() where id = $1', [id])
  await db.query('delete from sessions where customer_id = $1', [id])
}
`,
  'src/catalog/search.ts': `import { db } from '../db'

/** Finds lamps although a letter is wrong: the trigrams of the database do it. */
export const findLamps = (words: string) =>
  db.query('select id, name from lamps where similarity(name, $1) > 0.3 order by similarity(name, $1) desc limit 40', [words])
`,
  'src/catalog/reviews.ts': `import { db } from '../db'

/** Only who bought the lamp may give stars, and only once. */
export async function rate(customerId: string, lampId: string, stars: number): Promise<void> {
  const bought = await db.query('select 1 from order_lines where customer_id = $1 and lamp_id = $2', [customerId, lampId])
  if (bought.rows.length === 0) throw new Error('not_bought')
  await db.query('insert into ratings (customer_id, lamp_id, stars) values ($1, $2, $3) on conflict (customer_id, lamp_id) do update set stars = excluded.stars', [customerId, lampId, stars])
}
`,
  'src/queue.ts': `import { db } from './db'

/** Work for later. \`mail-worker\` and \`warehouse\` take it out. */
export const queue = {
  add: (kind: 'mail' | 'refund' | 'pick', data: object) => db.query('insert into jobs (kind, data, tries) values ($1, $2, 0)', [kind, data]),
}
`,
  'src/jobs/abandoned-carts.ts': `import { db } from '../db'
import { queue } from '../queue'

/** Every morning at nine: whoever left something in the cart yesterday gets a friendly word, once. */
export const SCHEDULE = '0 9 * * *'
export async function run(): Promise<void> {
  const { rows } = await db.query("select id, email from carts where updated_at < now() - interval '1 day' and reminded_at is null and email is not null")
  for (const cart of rows) {
    await queue.add('mail', { to: cart.email, template: 'cart-waits', data: { cart: cart.id } })
    await db.query('update carts set reminded_at = now() where id = $1', [cart.id])
  }
}
`,
  'migrations/0007_ratings.sql': 'create table ratings (\n  customer_id uuid not null references customers (id),\n  lamp_id uuid not null references lamps (id),\n  stars smallint not null check (stars between 1 and 5),\n  primary key (customer_id, lamp_id)\n);\n',
}

const WAREHOUSE: Files = {
  'README.md': '# Warehouse\n\nStock, picking and parcels, in Python. It takes the jobs `refund` and `pick` out of the queue of the shop.\n',
  'warehouse/refund.py': `"""Gives money back."""
import smtplib

from .bank import bank
from .settings import settings


def refund(order):
    """Pays an order back, and tells the customer at once."""
    bank.pay_back(order.payment_id, order.total)
    with smtplib.SMTP(settings.smtp_host) as smtp:
        smtp.sendmail(settings.sender, order.customer_email, f"Your money for {order.number} is on its way")
`,
  'warehouse/stock.py': `"""How many of a lamp lie on the shelves."""
from .db import db

LOW = 5


def left(article: str) -> int:
    """Without those that are reserved for orders that are not packed yet."""
    row = db.one("select on_shelf - reserved as n from stock where article = %s", article)
    return row.n if row else 0


def is_low(article: str) -> bool:
    return left(article) < LOW
`,
  'warehouse/reorder.py': `"""Orders new lamps from the makers when the shelves get empty."""
from .makers import makers
from .stock import is_low


def nightly(articles):
    for article in articles:
        if is_low(article.id) and not article.discontinued:
            makers[article.maker].order(article.id, article.batch_size)
`,
  'warehouse/pick.py': `"""The shortest way through the aisles for a list of articles."""


def route(lines, shelves):
    """Aisle by aisle, every second one backwards, so that nobody walks an aisle twice."""
    by_aisle = {}
    for line in lines:
        aisle, slot = shelves[line.article]
        by_aisle.setdefault(aisle, []).append((slot, line))
    way = []
    for i, aisle in enumerate(sorted(by_aisle)):
        way += [line for _, line in sorted(by_aisle[aisle], key=lambda one: one[0], reverse=i % 2 == 1)]
    return way
`,
  'warehouse/parcel.py': `"""Which box, and which carrier."""

BOXES = [("S", 30, 20, 15), ("M", 50, 40, 30), ("L", 100, 60, 60)]
HEAVY_KG = 31.5


def box_for(width, depth, height):
    for name, w, d, h in BOXES:
        if width <= w and depth <= d and height <= h:
            return name
    return "pallet"


def carrier_for(kg: float, country: str) -> str:
    if kg > HEAVY_KG:
        return "freight"
    return "post" if country == "DE" else "parcel-europe"
`,
  'warehouse/label.py': `"""The sticker with the address, for the printer at the packing table."""


def zpl(parcel) -> str:
    """In the language of the printer. An umlaut needs ^CI28."""
    return f"^XA^CI28^FO40,40^A0N,40^FD{parcel.name}^FS^FO40,100^A0N,30^FD{parcel.street}^FS^FO40,220^BCN,120^FD{parcel.tracking}^FS^XZ"
`,
  'warehouse/returns.py': `"""What comes back."""
from datetime import timedelta

RETURN_WITHIN = timedelta(days=30)


def accept(parcel, today):
    """Broken glass is thrown away, everything else goes back to its shelf."""
    if today - parcel.delivered_on > RETURN_WITHIN:
        return "refused"
    return "bin" if parcel.condition == "broken" else "shelf"
`,
  'warehouse/inventory_count.py': `"""Once a year somebody counts everything. What differs is written down and corrected."""
from .db import db


def close_count(counted: dict, by: str) -> int:
    changed = 0
    for article, n in counted.items():
        changed += db.run("update stock set on_shelf = %s where article = %s and on_shelf <> %s", n, article, n)
        db.run("insert into stock_corrections (article, n, by_whom) values (%s, %s, %s)", article, n, by)
    return changed
`,
  'warehouse/tracking.py': `"""Asks the carriers every hour where the parcels are."""
from .db import db

EVERY_MINUTES = 60


def refresh(carriers):
    for parcel in db.all("select * from parcels where delivered_on is null"):
        state = carriers[parcel.carrier].where_is(parcel.tracking)
        if state.delivered:
            db.run("update parcels set delivered_on = %s where id = %s", state.day, parcel.id)
`,
  'warehouse/settings.py': `"""Read from the environment when the program starts."""
import os


class Settings:
    smtp_host = os.environ.get("SMTP_HOST", "localhost")
    sender = "shop@lamps.test"
    database_url = os.environ["DATABASE_URL"]


settings = Settings()
`,
  'deploy/cron.yaml': 'jobs:\n  - name: reorder\n    schedule: "30 2 * * *"\n    run: python -m warehouse.reorder\n  - name: tracking\n    schedule: "0 * * * *"\n    run: python -m warehouse.tracking\n',
}

const WORKER: Files = {
  'README.md': '# Mail worker\n\nTakes the jobs `mail` out of the queue of the shop and sends them.\n',
  'src/send.ts': `import { createTransport } from 'nodemailer'
import { render } from './templates'
import { isBlocked } from './blocklist'

const smtp = createTransport(process.env.SMTP_URL)

/** Sends one mail of the queue. */
export async function send(job: { to: string; template: string; data: object }): Promise<void> {
  if (await isBlocked(job.to)) return
  const { subject, html } = render(job.template, job.data)
  await smtp.sendMail({ from: 'shop@lamps.test', to: job.to, subject, html })
}
`,
  'src/worker.ts': `import { db } from './db'
import { send } from './send'
import { waitBefore, MOST_TRIES } from './retry'

/** One job after the other. Two workers never take the same one: \`skip locked\`. */
export async function next(): Promise<boolean> {
  const { rows: [job] } = await db.query("select * from jobs where kind = 'mail' and run_at <= now() order by run_at limit 1 for update skip locked")
  if (!job) return false
  try {
    await send(job.data)
    await db.query('delete from jobs where id = $1', [job.id])
  } catch {
    if (job.tries + 1 >= MOST_TRIES) await db.query("update jobs set kind = 'dead' where id = $1", [job.id])
    else await db.query("update jobs set tries = tries + 1, run_at = now() + $2 * interval '1 second' where id = $1", [job.id, waitBefore(job.tries + 1)])
  }
  return true
}
`,
  'src/retry.ts': `/** 30 seconds, 1 minute, 2 minutes and so on, at most an hour. */
export const MOST_TRIES = 8
export const waitBefore = (tries: number): number => Math.min(3_600, 30 * 2 ** (tries - 1))
`,
  'src/blocklist.ts': `import { db } from './db'

/** Addresses that came back, and people who want no mail from us. */
export const isBlocked = async (email: string): Promise<boolean> => (await db.query('select 1 from blocked where email = $1', [email.toLowerCase()])).rows.length > 0
`,
  'src/unsubscribe.ts': `import { createHmac, timingSafeEqual } from 'node:crypto'
import { db } from './db'

/** The link at the foot of a mail: signed, so nobody can take somebody else off the list. */
export const signatureOf = (email: string): string => createHmac('sha256', process.env.LINK_KEY!).update(email).digest('hex')
export async function unsubscribe(email: string, signature: string): Promise<boolean> {
  const right = Buffer.from(signatureOf(email)), got = Buffer.from(signature)
  if (right.length !== got.length || !timingSafeEqual(right, got)) return false
  await db.query('insert into blocked (email) values ($1) on conflict do nothing', [email.toLowerCase()])
  return true
}
`,
  'src/templates.ts': `import { readFileSync } from 'node:fs'
import { escape } from './escape'

const SUBJECTS: Record<string, string> = { 'order-confirmed': 'We have your order', 'cart-waits': 'Your lamp is still here' }
export function render(name: string, data: object): { subject: string; html: string } {
  const page = readFileSync(new URL(\`../templates/\${name}.html\`, import.meta.url), 'utf8')
  return { subject: SUBJECTS[name] ?? 'News from the lamp shop', html: page.replace(/{{(\\w+)}}/g, (_, key: string) => escape(String((data as Record<string, unknown>)[key] ?? ''))) }
}
`,
  'src/escape.ts': "/** So that a name with `<script>` in it stays a name. */\nexport const escape = (text: string): string => text.replace(/[&<>\"']/g, (c) => `&#${c.charCodeAt(0)};`)\n",
  'src/bounces.ts': `import { db } from './db'

/** The mail server tells us what came back. A full mailbox may work tomorrow; an address that is not there never does. */
export async function onBounce(event: { email: string; code: number }): Promise<void> {
  if (event.code >= 550) await db.query('insert into blocked (email) values ($1) on conflict do nothing', [event.email.toLowerCase()])
}
`,
  'templates/order-confirmed.html': '<h1>Thank you!</h1>\n<p>Your order {{id}} is with us. We pack it tomorrow.</p>\n',
  'templates/cart-waits.html': '<h1>Still thinking?</h1>\n<p>Your lamp waits in your cart.</p>\n',
}

export const REPOSITORIES = { 'lamps/shop': SHOP, 'lamps/warehouse': WAREHOUSE, 'lamps/mail-worker': WORKER } as const

/** Each answer has to name one of these files. */
export const QUESTIONS: ReadonlyArray<readonly [question: string, ...files: string[]]> = [
  ['How long can a customer change their mind and call off a purchase?', 'shop/src/orders/cancel.ts'],
  ['From which amount on is delivery free?', 'shop/src/cart/shipping.ts'],
  ['What does delivery to Switzerland cost?', 'shop/src/cart/shipping.ts'],
  ['Can a discount code take off more than a certain sum?', 'shop/src/cart/voucher.ts'],
  ['Which VAT rate do we use for Austria?', 'shop/src/cart/tax.ts'],
  ['What happens when the bank does not answer while somebody pays? Could they pay twice?', 'shop/src/payment/card.ts'],
  ['How many years do we keep the bills?', 'shop/src/payment/invoice.ts'],
  ['How long must a password be?', 'shop/src/account/password.ts'],
  ['What happens after too many wrong sign-ins?', 'shop/src/account/lockout.ts'],
  ['What do we delete when a customer wants to be forgotten?', 'shop/src/account/erase.ts'],
  ['Does the search find a lamp when the name has a typing mistake?', 'shop/src/catalog/search.ts'],
  ['Can somebody rate a lamp that they never bought?', 'shop/src/catalog/reviews.ts'],
  ['When do people get a reminder that something is still in their cart?', 'shop/src/jobs/abandoned-carts.ts'],
  ['How is the number of an order made up?', 'shop/src/orders/number.ts'],
  ['Where is the confirmation of a purchase put on its way to the customer?', 'shop/src/orders/confirm.ts'],
  ['Which table holds the stars that customers give, and which values are allowed?', 'shop/migrations/0007_ratings.sql', 'shop/src/catalog/reviews.ts'],
  ['Where does work for later get written down?', 'shop/src/queue.ts'],
  ['Who tells the customer that their money comes back, and does that go through the queue?', 'warehouse/warehouse/refund.py'],
  ['At how many pieces do we say that a lamp is nearly sold out?', 'warehouse/warehouse/stock.py'],
  ['Who orders new lamps from the makers, and when?', 'warehouse/warehouse/reorder.py', 'warehouse/deploy/cron.yaml'],
  ['How do we find the shortest way through the aisles?', 'warehouse/warehouse/pick.py'],
  ['Which box sizes do we have?', 'warehouse/warehouse/parcel.py'],
  ['From which weight on does a parcel go by freight?', 'warehouse/warehouse/parcel.py'],
  ['Why do umlauts print correctly on the address stickers?', 'warehouse/warehouse/label.py'],
  ['Within how many days can a lamp be sent back?', 'warehouse/warehouse/returns.py'],
  ['What happens with a lamp that comes back broken?', 'warehouse/warehouse/returns.py'],
  ['What do we do when the yearly count differs from what the computer says?', 'warehouse/warehouse/inventory_count.py'],
  ['How often do we ask the carriers where the parcels are?', 'warehouse/warehouse/tracking.py', 'warehouse/deploy/cron.yaml'],
  ['From where does the warehouse program get the address of its database?', 'warehouse/warehouse/settings.py'],
  ['At what time does the nightly reordering run?', 'warehouse/deploy/cron.yaml'],
  ['How often do we try again when a mail cannot be sent?', 'mail-worker/src/retry.ts', 'mail-worker/src/worker.ts'],
  ['How long do we wait before the third try of a mail?', 'mail-worker/src/retry.ts'],
  ['Can two workers send the same mail twice?', 'mail-worker/src/worker.ts'],
  ['Who never gets a mail from us?', 'mail-worker/src/blocklist.ts', 'mail-worker/src/unsubscribe.ts', 'mail-worker/src/bounces.ts'],
  ['Could somebody take another person off our mailing list?', 'mail-worker/src/unsubscribe.ts'],
  ['What do we do with an address whose mails come back?', 'mail-worker/src/bounces.ts'],
  ['What is the subject of the mail about a forgotten cart?', 'mail-worker/src/templates.ts'],
  ['Is it safe when a customer has HTML in their name and we mail them?', 'mail-worker/src/escape.ts', 'mail-worker/src/templates.ts'],
  ['Which words does a customer read in the mail after buying something?', 'mail-worker/templates/order-confirmed.html'],
  ['From which address are our mails sent?', 'mail-worker/src/send.ts', 'warehouse/warehouse/settings.py'],
]
