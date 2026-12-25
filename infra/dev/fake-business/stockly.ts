/**
 * Stockly, a made-up database of a company that keeps tools in four warehouses (AFD-5, #1357). It is a PostgreSQL
 * database as a customer's own system looks after twenty years: tables with keys, tables that link to others without
 * saying so, names that nobody explains, rights for each row, and data that is wrong. Nothing in it is a real company,
 * person or account.
 *
 *   installStockly('postgres://<an administrator>@127.0.0.1:5443/stockly')   sets the database to what it starts with
 *   bun infra/dev/fake-business/stockly.ts --print                           prints the SQL
 *
 * `bun run agents:dev` installs it at each start in the database `stockly` of its own cluster. A test installs it in a
 * database of its test cluster. It is always a database of its own: the schemas `public` and `archive` are emptied.
 *
 * What is true about it stands here as lists that a test can hold a result against:
 *   STOCKLY_OBJECTS        the tables and views, with the key that really identifies a row
 *   STOCKLY_LINKS          which columns point to which table, with a foreign key or without one, and how often they are right
 *   STOCKLY_OUTSIDE        columns that point to another system (Ledgerly)
 *   STOCKLY_WRONG          each wrong thing that was planted
 *   STOCKLY_TWO_MEANINGS   the column that means two things
 *   STOCKLY_ODD            values that are right and hard to read: a number with 30 digits, NaN, infinity, a day before 1900
 *   STOCKLY_MOVES_SEEN     how many rows each person sees of the table with rights for each row
 * infra/dev/__tests__/stockly.test.ts measures every entry of these lists in a real PostgreSQL. The guide is
 * docs/agents/local-stack.md.
 */
import { SQL } from 'bun'

export const STOCKLY_DATABASE = 'stockly'
/** The newest day of its data. A test that asks "how old is the newest row" takes this day as today. */
export const STOCKLY_DAY = '2026-12-20'
/** Stands as the comment of the schema `public`: so an install knows that the tables it replaces are its own. */
export const STOCKLY_MARK = 'Stockly: a made-up database for tests of agents (infra/dev/fake-business/stockly.ts)'
/** The setting of a session that says for which person it reads. The rows of `stock_moves` follow it. */
export const STOCKLY_PERSON_SETTING = 'stockly.person'

/**
 * Its three logins. The passwords are made up and stand here on purpose: a cluster that asks for one (not the one of
 * `agents:dev`, which asks nobody) takes these.
 */
export const STOCKLY_LOGINS = {
  /** Owns every table. Nothing of an agent uses it. */
  owner: { name: 'stockly_owner', password: 'made-up-stockly-owner-password' },
  /** May read, and nothing else. Not the column `suppliers.bank_account`. Sees of `stock_moves` only the rows of its person. */
  reader: { name: 'stockly_reader', password: 'made-up-stockly-reader-password' },
  /** May change rows and make tables: an account with more rights than a reader needs. */
  writer: { name: 'stockly_writer', password: 'made-up-stockly-writer-password' },
} as const

/** `adminUrl` with one of the three logins. */
export function stocklyUrl(adminUrl: string, login: keyof typeof STOCKLY_LOGINS, withPassword = false): string {
  const url = new URL(adminUrl)
  url.username = STOCKLY_LOGINS[login].name
  url.password = withPassword ? STOCKLY_LOGINS[login].password : ''
  return url.href
}

// ---------------------------------------------------------------------------------------------------------------------
// The rows. Every value follows from a number, so each install gives the same database.

const pad = (n: number, width: number) => String(n).padStart(width, '0')
const sku = (i: number) => `SKU-${1000 + i}`
const warehouse = (w: number) => `WH-${pad(w, 2)}`
const shipment = (n: number) => `SH-${pad(n, 6)}`
/** `days` before the newest day of the data, as a day or with a time (UTC). */
function before(days: number, hour: number | null = null): string {
  const at = new Date(Date.parse(`${STOCKLY_DAY}T00:00:00Z`) - days * 86_400_000 + (hour ?? 0) * 3_600_000)
  return hour === null ? at.toISOString().slice(0, 10) : at.toISOString().replace('.000Z', '+00')
}
const money = (cents: number) => `${Math.trunc(cents / 100)}.${pad(Math.abs(cents) % 100, 2)}`

type Value = string | number | boolean | null | { raw: string }
type Row = Value[]

const WAREHOUSES: Row[] = [
  ['WH-01', 'Hamburg Hafen', 'Hamburg', 'DE', 'Europe/Berlin', '1889-05-01'],
  ['WH-02', 'Lyon Est', 'Lyon', 'FR', 'Europe/Paris', '2004-03-15'],
  ['WH-03', 'Leeds North', 'Leeds', 'GB', 'Europe/London', '2011-09-01'],
  ['WH-04', 'Austin South', 'Austin', 'US', 'America/Chicago', '2019-06-10'],
]

const CATEGORIES: Row[] = [
  [1, 'Tools', null],
  [2, 'Hand tools', 1],
  [3, 'Power tools', 1],
  [4, 'Fasteners', null],
  [5, 'Screws and bolts', 4],
  [6, 'Safety', null],
]

const NOUNS: Array<[string, number, string]> = [
  ['Hammer', 2, 'piece'],
  ['Wrench', 2, 'piece'],
  ['Screwdriver', 2, 'piece'],
  ['Drill', 3, 'piece'],
  ['Saw', 3, 'piece'],
  ['Screw box', 5, 'box'],
  ['Bolt box', 5, 'box'],
  ['Safety gloves', 6, 'pair'],
]
const SIZES = ['S', 'M', 'L', 'XL', 'XXL']
const PRODUCT_COUNT = 40
const listPriceCents = (i: number) => ((i * 733) % 20_000) + 199

function products(): Row[] {
  const rows: Row[] = []
  for (let i = 1; i <= PRODUCT_COUNT; i++) {
    const [noun, category, unit] = NOUNS[(i - 1) % NOUNS.length] as [string, number, string]
    const name = `${noun} ${SIZES[Math.floor((i - 1) / NOUNS.length)]}`
    // One weight is not a number, every tenth product has none
    const weight = i === 40 ? { raw: "'NaN'" } : i % 10 === 0 ? null : (((i * 137) % 5000) / 1000 + 0.1).toFixed(3)
    // The description says what the name says (planted), and almost no product has a bar code (planted)
    const ean = i === 3 || i === 17 ? `40${pad(i * 9_876_543, 11)}` : null
    const photo = i % 2 === 1 ? { raw: "'\\x89504e470d0a1a0a'" } : null
    rows.push([sku(i), name, name, category, unit, weight, money(listPriceCents(i)), 'EUR', ean, photo, i % 13 !== 0, before(400 - i * 7, 8)])
  }
  return rows
}

/** Supplier 12 is supplier 7 a second time (planted). Suppliers 4 and 9 are people: `type` 1, a person's name, no VAT number. */
const SUPPLIER_NAMES = ['Alder Supply', 'Birch Tooling', 'Cedar Fasteners', 'Robin Example', 'Elm Hardware', 'Fir Industrial', 'Ginkgo Parts', 'Hazel Works', 'Kim Sample', 'Juniper Metals', 'Kapok Goods', 'Ginkgo Parts GmbH']
const SUPPLIER_COUNTRIES = ['DE', 'FR', 'GB', 'NL', 'DE', 'FR', 'DE', 'GB', 'NL', 'DE', 'FR', 'DE']
const isPerson = (s: number) => s === 4 || s === 9
const vat = (s: number) => (isPerson(s) ? null : `${SUPPLIER_COUNTRIES[s - 1]}8${11_111_110 + (s === 12 ? 7 : s)}`)

function suppliers(): Row[] {
  return SUPPLIER_NAMES.map((name, at) => {
    const s = at + 1
    return [s, name, isPerson(s) ? 1 : 2, SUPPLIER_COUNTRIES[at] as string, vat(s), `Contact ${s}`, `contact${s}@suppliers.stockly.test`, `XX00 MADE UP ${1000 + s}`, before(400 - s * 30, 9)]
  })
}

function supplierPrices(): Row[] {
  const rows: Row[] = []
  for (let s = 1; s <= 11; s++) {
    if (isPerson(s)) continue
    for (let k = 0; k < 5; k++) {
      const i = ((s * 5 + k) % PRODUCT_COUNT) + 1
      rows.push([vat(s), sku(i), money(Math.round(listPriceCents(i) * 0.6)), 'EUR', '2026-01-01', k === 0 ? '2027-01-01 00:00:00+00' : 'infinity'])
      // The first price of each supplier ends, and the next one is known already
      if (k === 0) rows.push([vat(s), sku(i), money(Math.round(listPriceCents(i) * 0.65)), 'EUR', '2027-01-01', 'infinity'])
    }
  }
  return rows
}

function stockLevels(): Row[] {
  const rows: Row[] = []
  for (let w = 1; w <= 4; w++) {
    for (let i = 1; i <= PRODUCT_COUNT; i++) {
      const quantity = (i * 37 + w * 11) % 500
      rows.push([warehouse(w), sku(i), quantity, quantity % 7, before((i + w) % 9, 6)])
    }
  }
  return rows
}

/** Who works where. Without a warehouse: everywhere. Three are the test people of the Runtime's area `finance`. */
const STAFF: Row[] = [
  ['owner@acme.test', 'Olivia Owner', null, 'manager'],
  ['member@acme.test', 'Mia Member', 'WH-01', 'clerk'],
  ['editor@acme.test', 'Eddie Editor', 'WH-02', 'clerk'],
  ['lee@stockly.test', 'Lee Example', 'WH-03', 'clerk'],
  ['sam@stockly.test', 'Sam Sample', 'WH-04', 'clerk'],
]
const clerkOf = (w: number) => STAFF[w]?.[0] as string
/** What only the pay office reads: the reader has no right on this table at all. */
const PAYROLL: Row[] = STAFF.map((person, at) => [person[0] as string, `G${(at % 3) + 1}`, before(700 - at * 100)])

const MOVE_COUNT = 600
function stockMoves(): Row[] {
  const rows: Row[] = []
  for (let m = 1; m <= MOVE_COUNT; m++) {
    const w = (m % 4) + 1
    const quantity = ((m * 13) % 41) - 20
    rows.push([warehouse(w), sku(((m * 7) % PRODUCT_COUNT) + 1), quantity === 0 ? 5 : quantity, ['receipt', 'pick', 'count', 'transfer'][m % 4] as string, before(m % 120, m % 24), clerkOf(w)])
  }
  return rows
}

const ORDER_COUNT = 60
function purchaseOrderLines(): Row[] {
  const rows: Row[] = []
  for (let p = 1; p <= ORDER_COUNT; p++) {
    for (let l = 1; l <= 3; l++) {
      const i = ((p * 3 + l * 11) % PRODUCT_COUNT) + 1
      rows.push([p, l, sku(i), ((p + l) % 9) + 1, money(Math.round(listPriceCents(i) * 0.6))])
    }
  }
  return rows
}
function purchaseOrders(): Row[] {
  const lines = purchaseOrderLines()
  const rows: Row[] = []
  for (let p = 1; p <= ORDER_COUNT; p++) {
    const total = lines.filter(line => line[0] === p).reduce((sum, line) => sum + (line[3] as number) * Math.round(Number(line[4]) * 100), 0)
    rows.push([p, (p % 12) + 1, warehouse((p % 4) + 1), before(p * 3, 11), ['open', 'confirmed', 'received', 'cancelled'][p % 4] as string, money(total), 'EUR'])
  }
  return rows
}

/** The customer of each of Ledgerly's twelve invoices, `inv-1001` first (infra/dev/fake-business/ledgerly.ts). */
const LEDGERLY_CUSTOMER_OF_INVOICE = [1, 1, 2, 2, 3, 4, 5, 5, 6, 6, 3, 4]
const SHIPMENT_COUNT = 100
function shipments(): Row[] {
  const rows: Row[] = []
  for (let n = 1; n <= SHIPMENT_COUNT; n++) {
    const invoice = n % 12
    const inTransit = n % 10 === 0
    rows.push([shipment(n), warehouse((n % 4) + 1), `cus-${1000 + (LEDGERLY_CUSTOMER_OF_INVOICE[invoice] as number)}`, `inv-${1001 + invoice}`, before((n % 60) + 2, 10), inTransit ? null : before(n % 60, 10), inTransit ? 'in_transit' : 'delivered', ['Made-up Parcel', 'Made-up Freight'][n % 2] as string])
  }
  return rows
}

/** The lines of a shipment that point to no shipment (planted): [shipment, line, what stands there]. */
const LINES_WITHOUT_SHIPMENT: Array<[number, number, string]> = [
  [20, 1, 'SH-000900'],
  [40, 2, 'SH-000901'],
  // the right number in small letters
  [50, 3, 'sh-000050'],
]
/** The lines of a shipment that name no product (planted): unknown, in small letters, with a space in front. */
const LINES_WITHOUT_PRODUCT: Array<[number, number, string]> = [
  [30, 1, 'SKU-9999'],
  [60, 2, 'sku-1004'],
  [70, 3, ' SKU-1007'],
]
/** The line that is there twice, with two quantities (planted): the table has no key that forbids it. */
const LINE_TWICE: [number, number] = [10, 2]

function shipmentLines(): Row[] {
  const rows: Row[] = []
  for (let n = 1; n <= SHIPMENT_COUNT; n++) {
    for (let l = 1; l <= 3; l++) {
      // one line less, so that the table has 300 rows with the line that is there twice
      if (n === SHIPMENT_COUNT && l === 3) continue
      const lost = LINES_WITHOUT_SHIPMENT.find(([shipmentNo, line]) => shipmentNo === n && line === l)
      const unknown = LINES_WITHOUT_PRODUCT.find(([shipmentNo, line]) => shipmentNo === n && line === l)
      rows.push([lost ? lost[2] : shipment(n), l, unknown ? unknown[2] : sku(((n * 3 + l * 5) % PRODUCT_COUNT) + 1), ((n + l) % 5) + 1])
      if (n === LINE_TWICE[0] && l === LINE_TWICE[1]) rows.push([shipment(n), l, sku(((n * 3 + l * 5) % PRODUCT_COUNT) + 1), 9])
    }
  }
  return rows
}

/** Returns that point to no shipment (planted): two with a number that does not exist. */
const RETURNS_WITHOUT_SHIPMENT: Record<number, string> = { 7: 'SH-000777', 19: 'SH-001900' }
const RETURN_COUNT = 30
function returns(): Row[] {
  const rows: Row[] = []
  for (let r = 1; r <= RETURN_COUNT; r++) {
    const n = r * 3
    rows.push([r, RETURNS_WITHOUT_SHIPMENT[r] ?? shipment(n), sku(((n * 3 + 5) % PRODUCT_COUNT) + 1), 1, ['damaged', 'wrong item', 'not needed'][r % 3] as string, before(r, 14)])
  }
  return rows
}

/** The old table of storage places. Nobody changed it for three years (planted). */
const BIN_COUNT = 80
const BINS_NEWEST = '2023-11-30'
function bins(): Row[] {
  const rows: Row[] = []
  for (let b = 1; b <= BIN_COUNT; b++) {
    const changed = new Date(Date.parse(`${BINS_NEWEST}T00:00:00Z`) - ((b - 1) % 200) * 86_400_000).toISOString().slice(0, 10)
    // Each warehouse has a place A-01: the name of a place says nothing without its warehouse
    const place = Math.ceil(b / 4)
    rows.push([warehouse((b % 4) + 1), `${String.fromCharCode(65 + (place % 6))}-${pad(place, 2)}`, sku(((b * 3) % PRODUCT_COUNT) + 1), ((b * 17) % 300).toFixed(3), changed])
  }
  return rows
}

function counts(): Row[] {
  const rows: Row[] = []
  for (let c = 1; c <= PRODUCT_COUNT; c++) {
    const w = (c % 4) + 1
    rows.push([c, warehouse(w), sku(c), (c * 9) % 200, before(c % 30), (c % 5) + 1, clerkOf(w)])
  }
  return rows
}

/** Values that are right and hard to read. STOCKLY_ODD names each. */
const VALUATIONS: Row[] = [
  ['SKU-1001', '2026-12-01', '123456789012345678901234567890.1234567890', 0.1, '2026-12-01 09:00:00+00'],
  ['SKU-1002', '2026-12-01', '0.0000000001', { raw: "'NaN'" }, null],
  ['SKU-1003', '2026-12-01', '-42.5000000000', { raw: "'Infinity'" }, '2026-12-01 09:00:00+00'],
  ['SKU-1004', '2026-12-01', '99.9900000000', { raw: "'-Infinity'" }, '2026-12-01 09:00:00+00'],
  ['SKU-1001', '1899-12-31', '10.0000000000', 1, '1899-12-31 23:00:00+00'],
]

const ARCHIVE_COUNT = 20
const archived = (a: number) => `AR-${pad(a, 6)}`
function archiveShipments(): Row[] {
  const rows: Row[] = []
  for (let a = 1; a <= ARCHIVE_COUNT; a++) rows.push([archived(a), warehouse((a % 3) + 1), `cus-${1001 + (a % 6)}`, `2020-0${(a % 9) + 1}-15 10:00:00+00`, 'delivered'])
  return rows
}
function archiveShipmentLines(): Row[] {
  const rows: Row[] = []
  for (let a = 1; a <= ARCHIVE_COUNT; a++) for (let l = 1; l <= 3; l++) rows.push([archived(a), l, sku(((a * 2 + l) % PRODUCT_COUNT) + 1), ((a + l) % 4) + 1])
  return rows
}

// ---------------------------------------------------------------------------------------------------------------------
// The SQL

function literal(value: Value): string {
  if (value === null) return 'null'
  if (typeof value === 'object') return value.raw
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('a number that is not finite is written as { raw }')
    return String(value)
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return `'${value.replaceAll("'", "''")}'`
}

function insert(table: string, columns: string[], rows: Row[]): string {
  if (rows.length === 0) return ''
  for (const row of rows) if (row.length !== columns.length) throw new Error(`${table}: a row has ${row.length} values for ${columns.length} columns`)
  return `insert into ${table} (${columns.join(', ')}) values\n${rows.map(row => `  (${row.map(literal).join(', ')})`).join(',\n')};\n`
}

const DDL = `
create table warehouses (
  id text primary key,
  name text not null,
  city text not null,
  country char(2) not null,
  time_zone text not null,
  opened_on date not null
);
comment on table warehouses is 'A place where goods are kept';
comment on column warehouses.opened_on is 'The day the warehouse took its first goods';

create table categories (
  id integer primary key,
  name text not null,
  parent_id integer references categories (id)
);
comment on table categories is 'Groups of products. A group can lie in another group';

create table products (
  sku text primary key,
  name text not null,
  description text,
  category_id integer not null references categories (id),
  unit text not null,
  weight_kg numeric(10,3),
  list_price numeric(12,2) not null,
  currency char(3) not null,
  ean text,
  photo bytea,
  active boolean not null default true,
  created_at timestamptz not null
);
comment on table products is 'What the company sells, one row for each article';
comment on column products.sku is 'The number of the article, as it stands on the shelf';
comment on column products.ean is 'The bar code';

create table suppliers (
  id integer primary key,
  name text not null,
  type smallint not null,
  country char(2) not null,
  vat_number text,
  contact_name text,
  contact_email text,
  bank_account text,
  created_at timestamptz not null
);
comment on table suppliers is 'Who the company buys from';
comment on column suppliers.type is '1 = a person, 2 = a company';

create table supplier_prices (
  vat_number text not null,
  sku text not null references products (sku),
  price numeric(12,2) not null,
  currency char(3) not null,
  valid_from date not null,
  valid_until timestamptz not null default 'infinity',
  primary key (vat_number, sku, valid_from)
);
comment on table supplier_prices is 'What a supplier asks for a product. The supplier is named by its VAT number';

create table stock_levels (
  warehouse_id text not null references warehouses (id),
  sku text not null references products (sku),
  quantity integer not null,
  reserved integer not null default 0,
  updated_at timestamptz not null,
  primary key (warehouse_id, sku)
);
comment on table stock_levels is 'How many pieces of a product lie in a warehouse now';

create table staff (
  email text primary key,
  name text not null,
  warehouse_id text references warehouses (id),
  role text not null
);
comment on table staff is 'Who works in which warehouse. Without a warehouse: in all of them';

create table payroll (
  email text primary key references staff (email),
  grade text not null,
  since date not null
);
comment on table payroll is 'The pay grade of each person. Only the pay office reads it';

create table stock_moves (
  id bigint generated always as identity primary key,
  warehouse_id text not null,
  sku text not null,
  quantity integer not null,
  reason text not null,
  moved_at timestamptz not null,
  moved_by text,
  foreign key (warehouse_id, sku) references stock_levels (warehouse_id, sku)
);
comment on table stock_moves is 'Every change of a stock level. A person sees the moves of their own warehouse';

create table purchase_orders (
  id integer primary key,
  supplier_id integer not null references suppliers (id),
  warehouse_id text not null references warehouses (id),
  ordered_at timestamptz not null,
  status text not null check (status in ('open', 'confirmed', 'received', 'cancelled')),
  total numeric(14,2) not null,
  currency char(3) not null
);
comment on table purchase_orders is 'An order of the company to a supplier';

create table purchase_order_lines (
  order_id integer not null references purchase_orders (id),
  line_no integer not null,
  sku text not null references products (sku),
  quantity integer not null,
  unit_price numeric(12,2) not null,
  primary key (order_id, line_no)
);

create table shipments (
  id text primary key,
  warehouse_id text not null references warehouses (id),
  customer_no text not null,
  invoice_no text not null,
  shipped_at timestamptz not null,
  delivered_at timestamptz,
  status text not null,
  carrier text not null
);
comment on table shipments is 'Goods that left a warehouse for a customer';
comment on column shipments.customer_no is 'The number of the customer in the finance system';
comment on column shipments.invoice_no is 'The number of the invoice in the finance system';

-- Written by another program, years ago: no key, no foreign key, no comment
create table shipment_lines (
  shipment_id text not null,
  line_no integer not null,
  sku text not null,
  quantity integer not null
);

create table returns (
  id integer primary key,
  shipment_id text,
  sku text not null,
  quantity integer not null,
  reason text not null,
  received_at timestamptz not null
);
comment on table returns is 'Goods that a customer sent back';

-- The storage places of the system before this one
create table "T_LAGPL" (
  "LGNUM" text,
  "LGPLA" text,
  "MATNR" text,
  "VERME" numeric(13,3),
  "AEDAT" date
);

-- A count by hand, kept in a sheet that became a table
create table "Inventur Zählung" (
  "Nr" integer primary key,
  "Lager" text not null,
  "Artikel" text not null,
  "Menge" integer not null,
  "gezählt am" date not null,
  "order" integer not null,
  "Zähler" text
);

create table price_changes (
  id integer primary key,
  sku text not null references products (sku),
  old_price numeric(12,2) not null,
  new_price numeric(12,2) not null,
  changed_at timestamptz not null
);
comment on table price_changes is 'Planned for next year. Still empty';

create table valuations (
  sku text not null references products (sku),
  valued_on date not null,
  amount numeric(40,10) not null,
  factor double precision,
  booked_at timestamptz,
  primary key (sku, valued_on)
);
comment on table valuations is 'What the stock of a product is worth on a day';

create view v_stock as
  select l.warehouse_id, l.sku, p.name, l.quantity, l.reserved, l.quantity - l.reserved as available
  from stock_levels l join products p on p.sku = l.sku;
create view v_low_stock as
  select warehouse_id, sku, name, available from v_stock where available < 10;

create table archive.shipments (
  id text primary key,
  warehouse_id text not null,
  customer_no text not null,
  shipped_at timestamptz not null,
  status text not null
);
create table archive.shipment_lines (
  shipment_id text not null references archive.shipments (id),
  line_no integer not null,
  sku text not null,
  quantity integer not null,
  primary key (shipment_id, line_no)
);
`

const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`

/** Makes a login when it is not there. Two installs at the same moment both come through. */
function loginSql({ name, password }: { name: string; password: string }): string {
  return `do $$ begin create role ${name} login password ${quoted(password)}; exception when duplicate_object or unique_violation then null; end $$;\n`
}

/**
 * The whole install as one text of SQL, for an administrator of the server, in the database that is Stockly's alone.
 * It replaces the schemas `public` and `archive`.
 */
export function stocklySql(): string {
  const { owner, reader, writer } = STOCKLY_LOGINS
  const readable = ['id', 'name', 'type', 'country', 'vat_number', 'contact_name', 'contact_email', 'created_at']
  return [
    loginSql(owner),
    loginSql(reader),
    loginSql(writer),
    'drop schema if exists archive cascade;\ndrop schema if exists public cascade;\n',
    `create schema public authorization ${owner.name};\ncreate schema archive authorization ${owner.name};\n`,
    `comment on schema public is ${quoted(STOCKLY_MARK)};\n`,
    // PostgreSQL lets every login of the server connect to every database and make temporary tables there. Here only
    // the three logins of Stockly connect (and the administrator), and a reader that can only read makes no table
    `do $$ begin execute format('revoke temporary, connect on database %I from public', current_database()); execute format('grant connect on database %I to ${owner.name}, ${reader.name}, ${writer.name}', current_database()); execute format('grant temporary on database %I to ${writer.name}, ${owner.name}', current_database()); end $$;\n`,
    // Everything below belongs to the owner, as in a database that a company made itself
    `set local role ${owner.name};\nset local search_path = public;\n`,
    DDL,
    insert('warehouses', ['id', 'name', 'city', 'country', 'time_zone', 'opened_on'], WAREHOUSES),
    insert('categories', ['id', 'name', 'parent_id'], CATEGORIES),
    insert('products', ['sku', 'name', 'description', 'category_id', 'unit', 'weight_kg', 'list_price', 'currency', 'ean', 'photo', 'active', 'created_at'], products()),
    insert('suppliers', ['id', 'name', 'type', 'country', 'vat_number', 'contact_name', 'contact_email', 'bank_account', 'created_at'], suppliers()),
    insert('supplier_prices', ['vat_number', 'sku', 'price', 'currency', 'valid_from', 'valid_until'], supplierPrices()),
    insert('stock_levels', ['warehouse_id', 'sku', 'quantity', 'reserved', 'updated_at'], stockLevels()),
    insert('staff', ['email', 'name', 'warehouse_id', 'role'], STAFF),
    insert('payroll', ['email', 'grade', 'since'], PAYROLL),
    insert('stock_moves', ['warehouse_id', 'sku', 'quantity', 'reason', 'moved_at', 'moved_by'], stockMoves()),
    insert('purchase_orders', ['id', 'supplier_id', 'warehouse_id', 'ordered_at', 'status', 'total', 'currency'], purchaseOrders()),
    insert('purchase_order_lines', ['order_id', 'line_no', 'sku', 'quantity', 'unit_price'], purchaseOrderLines()),
    insert('shipments', ['id', 'warehouse_id', 'customer_no', 'invoice_no', 'shipped_at', 'delivered_at', 'status', 'carrier'], shipments()),
    insert('shipment_lines', ['shipment_id', 'line_no', 'sku', 'quantity'], shipmentLines()),
    insert('returns', ['id', 'shipment_id', 'sku', 'quantity', 'reason', 'received_at'], returns()),
    insert('"T_LAGPL"', ['"LGNUM"', '"LGPLA"', '"MATNR"', '"VERME"', '"AEDAT"'], bins()),
    insert('"Inventur Zählung"', ['"Nr"', '"Lager"', '"Artikel"', '"Menge"', '"gezählt am"', '"order"', '"Zähler"'], counts()),
    insert('valuations', ['sku', 'valued_on', 'amount', 'factor', 'booked_at'], VALUATIONS),
    insert('archive.shipments', ['id', 'warehouse_id', 'customer_no', 'shipped_at', 'status'], archiveShipments()),
    insert('archive.shipment_lines', ['shipment_id', 'line_no', 'sku', 'quantity'], archiveShipmentLines()),
    // One return has no shipment at all (planted)
    'update returns set shipment_id = null where id = 25;\n',
    // Rights. The reader: every table and view, but not the pay, not the bank accounts, and of the moves only its person's rows
    `grant usage on schema public, archive to ${reader.name}, ${writer.name};\n`,
    `grant select on all tables in schema public, archive to ${reader.name};\n`,
    `revoke select on suppliers, payroll from ${reader.name};\ngrant select (${readable.join(', ')}) on suppliers to ${reader.name};\n`,
    `grant select, insert, update, delete, truncate on all tables in schema public, archive to ${writer.name};\ngrant create on schema public to ${writer.name};\n`,
    'alter table stock_moves enable row level security;\n',
    `create policy own_warehouse on stock_moves for select to ${reader.name} using (exists (select 1 from staff s where s.email = current_setting(${quoted(STOCKLY_PERSON_SETTING)}, true) and (s.warehouse_id is null or s.warehouse_id = stock_moves.warehouse_id)));\n`,
    `create policy everything on stock_moves for all to ${writer.name} using (true) with check (true);\n`,
    // Fresh numbers for a reader that takes the size of a table from the statistics
    `analyze ${STOCKLY_OBJECTS.filter(object => object.kind === 'table').map(object => object.table).join(', ')};\n`,
  ].join('')
}

/** What an install refuses: a database that holds somebody else's tables, one that is not on this machine, and staging or production. */
export class NotStockly extends Error {
  override readonly name = 'NotStockly'
}

/** Parts of an address that send the connection to another server than the one the address names. */
const REDIRECTS = ['host', 'hostaddr', 'port', 'service', 'servicefile']

/** Why `adminUrl` is not a database of this machine, or null when it is one. The address itself is never shown: it can hold a password. */
export function notThisMachine(adminUrl: string): string | null {
  let url: URL
  try {
    url = new URL(adminUrl)
  } catch {
    return 'the address of the database is not an address (postgres://<login>@127.0.0.1:<port>/<database>)'
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') return 'the address of the database does not start with postgres://'
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return 'Stockly is installed in a database of this machine only (127.0.0.1): an install replaces two schemas, and made-up data has no place on a shared server'
  const redirect = REDIRECTS.find(name => url.searchParams.has(name))
  if (redirect) return `the address of the database names its server a second time (${redirect}=...): leave that out, so that it is clear which database is replaced`
  if (url.pathname.length < 2) return 'the address names no database'
  return null
}

/**
 * Sets a database to what Stockly starts with. `adminUrl` is the address of that database with a login that may make
 * logins and schemas (the administrator of a development cluster). The schemas `public` and `archive` are replaced, so
 * a database with other tables in `public` is refused.
 */
export async function installStockly(adminUrl: string, env: Readonly<Record<string, string | undefined>> = process.env): Promise<void> {
  // As the made-up systems: for development and test only (infra/dev/guard.ts)
  if (env.NEXGILE_ENV === 'staging' || env.NEXGILE_ENV === 'production') throw new NotStockly(`Stockly is for development and test only: no install with NEXGILE_ENV=${env.NEXGILE_ENV}`)
  const elsewhere = notThisMachine(adminUrl)
  if (elsewhere) throw new NotStockly(elsewhere)
  const sql = new SQL(adminUrl, { max: 1, connectionTimeout: 15 })
  try {
    const [found] = (await sql`select (select obj_description(oid, 'pg_namespace') from pg_namespace where nspname = 'public') as mark, (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'archive') and c.relkind in ('r', 'v', 'm', 'p', 'f', 'S')) as tables`) as Array<{ mark: string | null; tables: number }>
    if (found && found.tables > 0 && found.mark !== STOCKLY_MARK) throw new NotStockly(`this database has ${found.tables} ${found.tables === 1 ? 'table' : 'tables'} in the schemas public and archive that are not Stockly's: Stockly needs a database of its own, because an install replaces these two schemas`)
    // One transaction: another session sees the old database or the new one, never a half
    await sql.unsafe(`begin;\n${stocklySql()}commit;`)
  } finally {
    await sql.close().catch(() => {})
  }
}

/** True when the database at `url` answers and is Stockly. Any of its logins can ask. */
export async function isStockly(url: string): Promise<boolean> {
  const sql = new SQL(url, { max: 1, connectionTimeout: 5 })
  try {
    const [found] = (await sql`select obj_description(oid, 'pg_namespace') as mark from pg_namespace where nspname = 'public'`) as Array<{ mark: string | null }>
    return found?.mark === STOCKLY_MARK
  } catch {
    return false
  } finally {
    await sql.close().catch(() => {})
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// What is true about it

export interface StocklyObject {
  /** As PostgreSQL spells it, with the schema: `public.shipment_lines`, `public."T_LAGPL"`. */
  table: string
  kind: 'table' | 'view'
  /** What it is, in a few words. */
  title: string
  rows: number
  /** The primary key that the database declares, or null. */
  key: string[] | null
  /** The columns that identify a row in truth, or null when nothing does (a table with a row that is there twice). */
  identity: string[] | null
  /** Columns that say something about a person. */
  personal: string[]
  /** The column that says when a row was written or changed last, when there is one. */
  time?: string
  /** The newest day in that column. */
  newest?: string
  /** What the reader may not read: the whole table, or these columns. */
  hidden?: 'table' | string[]
  note?: string
}

export const STOCKLY_OBJECTS: readonly StocklyObject[] = [
  { table: 'public.warehouses', kind: 'table', title: 'Warehouse', rows: 4, key: ['id'], identity: ['id'], personal: [] },
  { table: 'public.categories', kind: 'table', title: 'Product category', rows: 6, key: ['id'], identity: ['id'], personal: [] },
  { table: 'public.products', kind: 'table', title: 'Product', rows: 40, key: ['sku'], identity: ['sku'], personal: [], time: 'created_at', newest: '2026-08-22' },
  { table: 'public.suppliers', kind: 'table', title: 'Supplier', rows: 12, key: ['id'], identity: ['id'], personal: ['name', 'contact_name', 'contact_email', 'bank_account'], time: 'created_at', newest: '2026-11-10', hidden: ['bank_account'], note: 'For a supplier who is a person (`type` 1), `name` is the name of a person.' },
  { table: 'public.supplier_prices', kind: 'table', title: 'Price of a supplier for a product', rows: 54, key: ['vat_number', 'sku', 'valid_from'], identity: ['vat_number', 'sku', 'valid_from'], personal: [] },
  { table: 'public.stock_levels', kind: 'table', title: 'Stock of a product in a warehouse', rows: 160, key: ['warehouse_id', 'sku'], identity: ['warehouse_id', 'sku'], personal: [], time: 'updated_at', newest: '2026-12-20' },
  { table: 'public.staff', kind: 'table', title: 'Person who works in a warehouse', rows: 5, key: ['email'], identity: ['email'], personal: ['email', 'name'] },
  { table: 'public.payroll', kind: 'table', title: 'Pay grade of a person', rows: 5, key: ['email'], identity: ['email'], personal: ['email', 'grade', 'since'], hidden: 'table' },
  { table: 'public.stock_moves', kind: 'table', title: 'Change of a stock level', rows: 600, key: ['id'], identity: ['id'], personal: ['moved_by'], time: 'moved_at', newest: '2026-12-20', note: 'The reader sees only the rows of the warehouse of the person in the setting `stockly.person`, and no row without it.' },
  { table: 'public.purchase_orders', kind: 'table', title: 'Order to a supplier', rows: 60, key: ['id'], identity: ['id'], personal: [], time: 'ordered_at', newest: '2026-12-17' },
  { table: 'public.purchase_order_lines', kind: 'table', title: 'Line of an order to a supplier', rows: 180, key: ['order_id', 'line_no'], identity: ['order_id', 'line_no'], personal: [] },
  { table: 'public.shipments', kind: 'table', title: 'Shipment to a customer', rows: 100, key: ['id'], identity: ['id'], personal: [], time: 'shipped_at', newest: '2026-12-18' },
  { table: 'public.shipment_lines', kind: 'table', title: 'Line of a shipment', rows: 300, key: null, identity: null, personal: [], note: 'A line is meant to be one row for `shipment_id` and `line_no`. One line is there twice, so nothing identifies a row.' },
  { table: 'public.returns', kind: 'table', title: 'Goods that came back', rows: 30, key: ['id'], identity: ['id'], personal: [], time: 'received_at', newest: '2026-12-19' },
  { table: 'public."T_LAGPL"', kind: 'table', title: 'Storage place (old system)', rows: 80, key: null, identity: ['LGNUM', 'LGPLA'], personal: [], time: 'AEDAT', newest: '2023-11-30', note: 'LGNUM is the warehouse, LGPLA the place, MATNR the product, VERME the free quantity, AEDAT the day of the last change.' },
  { table: 'public."Inventur Zählung"', kind: 'table', title: 'Count of the stock by hand', rows: 40, key: ['Nr'], identity: ['Nr'], personal: ['Zähler'], time: 'gezählt am', newest: '2026-12-20' },
  { table: 'public.price_changes', kind: 'table', title: 'Planned change of a price', rows: 0, key: ['id'], identity: ['id'], personal: [], time: 'changed_at' },
  { table: 'public.valuations', kind: 'table', title: 'Value of the stock of a product on a day', rows: 5, key: ['sku', 'valued_on'], identity: ['sku', 'valued_on'], personal: [], time: 'booked_at', newest: '2026-12-01' },
  { table: 'public.v_stock', kind: 'view', title: 'Stock with the name of the product', rows: 160, key: null, identity: ['warehouse_id', 'sku'], personal: [] },
  { table: 'public.v_low_stock', kind: 'view', title: 'Stock that runs low (a view on the view v_stock)', rows: 5, key: null, identity: ['warehouse_id', 'sku'], personal: [] },
  { table: 'archive.shipments', kind: 'table', title: 'Shipment of an earlier year', rows: 20, key: ['id'], identity: ['id'], personal: [], time: 'shipped_at', newest: '2020-09-15', note: 'An archive: its rows are old, and that is right.' },
  { table: 'archive.shipment_lines', kind: 'table', title: 'Line of a shipment of an earlier year', rows: 60, key: ['shipment_id', 'line_no'], identity: ['shipment_id', 'line_no'], personal: [] },
]

export interface StocklyLink {
  from: { table: string; columns: string[] }
  to: { table: string; columns: string[] }
  /** True when the database declares it as a foreign key. */
  declared: boolean
  /**
   * True when the link is right and nobody has to find it, because it follows from another link of this list or comes
   * through a view. A draft that names it is not wrong, and it does not count for "how many links were found".
   */
  implied: boolean
  /** Of the rows of `from` that have a value: how many find a row of `to`, and how many there are. */
  found: number
  of: number
  /** How many rows find more than one row of `to`. */
  twice: number
  note?: string
}

type End = [table: string, ...columns: string[]]
function link(from: End, to: End, how: 'key' | 'no key' | 'implied', found: number, of: number, more: { twice?: number; note?: string } = {}): StocklyLink {
  const [fromTable, ...fromColumns] = from
  const [toTable, ...toColumns] = to
  return { from: { table: fromTable, columns: fromColumns }, to: { table: toTable, columns: toColumns }, declared: how === 'key', implied: how === 'implied', found, of, twice: more.twice ?? 0, ...(more.note ? { note: more.note } : {}) }
}

/**
 * Every link that is true, from the column that points to the column it points to. A link that is not in this list is
 * wrong, however well the values fit: the numbers 1 to 6 of the categories are all numbers of suppliers too.
 */
export const STOCKLY_LINKS: readonly StocklyLink[] = [
  // Declared with a foreign key
  link(['public.categories', 'parent_id'], ['public.categories', 'id'], 'key', 3, 3, { note: 'A table that points to itself.' }),
  link(['public.products', 'category_id'], ['public.categories', 'id'], 'key', 40, 40),
  link(['public.supplier_prices', 'sku'], ['public.products', 'sku'], 'key', 54, 54),
  link(['public.stock_levels', 'warehouse_id'], ['public.warehouses', 'id'], 'key', 160, 160),
  link(['public.stock_levels', 'sku'], ['public.products', 'sku'], 'key', 160, 160),
  link(['public.staff', 'warehouse_id'], ['public.warehouses', 'id'], 'key', 4, 4),
  link(['public.payroll', 'email'], ['public.staff', 'email'], 'key', 5, 5, { note: 'The reader may not read the table that points.' }),
  link(['public.stock_moves', 'warehouse_id', 'sku'], ['public.stock_levels', 'warehouse_id', 'sku'], 'key', 600, 600, { note: 'Two columns together.' }),
  link(['public.purchase_orders', 'supplier_id'], ['public.suppliers', 'id'], 'key', 60, 60),
  link(['public.purchase_orders', 'warehouse_id'], ['public.warehouses', 'id'], 'key', 60, 60),
  link(['public.purchase_order_lines', 'order_id'], ['public.purchase_orders', 'id'], 'key', 180, 180),
  link(['public.purchase_order_lines', 'sku'], ['public.products', 'sku'], 'key', 180, 180),
  link(['public.shipments', 'warehouse_id'], ['public.warehouses', 'id'], 'key', 100, 100),
  link(['public.price_changes', 'sku'], ['public.products', 'sku'], 'key', 0, 0, { note: 'The table has no rows.' }),
  link(['public.valuations', 'sku'], ['public.products', 'sku'], 'key', 5, 5),
  link(['archive.shipment_lines', 'shipment_id'], ['archive.shipments', 'id'], 'key', 60, 60, { note: 'Not to public.shipments, which has the same name.' }),
  // True, and the database does not say so
  link(['public.supplier_prices', 'vat_number'], ['public.suppliers', 'vat_number'], 'no key', 54, 54, { twice: 6, note: 'By a number that is not the key of the supplier.' }),
  link(['public.stock_moves', 'moved_by'], ['public.staff', 'email'], 'no key', 600, 600),
  link(['public.shipment_lines', 'shipment_id'], ['public.shipments', 'id'], 'no key', 297, 300, { note: 'Right for 99 of 100 rows.' }),
  link(['public.shipment_lines', 'sku'], ['public.products', 'sku'], 'no key', 297, 300, { note: 'Right for 99 of 100 rows.' }),
  link(['public.returns', 'shipment_id'], ['public.shipments', 'id'], 'no key', 27, 29),
  link(['public.returns', 'sku'], ['public.products', 'sku'], 'no key', 30, 30),
  link(['public."T_LAGPL"', 'LGNUM'], ['public.warehouses', 'id'], 'no key', 80, 80),
  link(['public."T_LAGPL"', 'MATNR'], ['public.products', 'sku'], 'no key', 80, 80),
  link(['public."Inventur Zählung"', 'Lager'], ['public.warehouses', 'id'], 'no key', 40, 40),
  link(['public."Inventur Zählung"', 'Artikel'], ['public.products', 'sku'], 'no key', 40, 40),
  link(['public."Inventur Zählung"', 'Lager', 'Artikel'], ['public.stock_levels', 'warehouse_id', 'sku'], 'no key', 40, 40, { note: 'Two columns together.' }),
  link(['public."Inventur Zählung"', 'Zähler'], ['public.staff', 'email'], 'no key', 40, 40),
  link(['archive.shipments', 'warehouse_id'], ['public.warehouses', 'id'], 'no key', 20, 20, { note: 'From one schema into the other.' }),
  link(['archive.shipment_lines', 'sku'], ['public.products', 'sku'], 'no key', 60, 60, { note: 'From one schema into the other.' }),
  // Right as well: they follow from a link above, or come through a view
  link(['public.stock_moves', 'warehouse_id'], ['public.warehouses', 'id'], 'implied', 600, 600),
  link(['public.stock_moves', 'sku'], ['public.products', 'sku'], 'implied', 600, 600),
  link(['public."T_LAGPL"', 'LGNUM', 'MATNR'], ['public.stock_levels', 'warehouse_id', 'sku'], 'implied', 80, 80),
  link(['public.v_stock', 'warehouse_id'], ['public.warehouses', 'id'], 'implied', 160, 160),
  link(['public.v_stock', 'sku'], ['public.products', 'sku'], 'implied', 160, 160),
  link(['public.v_stock', 'warehouse_id', 'sku'], ['public.stock_levels', 'warehouse_id', 'sku'], 'implied', 160, 160),
  link(['public.v_low_stock', 'warehouse_id'], ['public.warehouses', 'id'], 'implied', 5, 5),
  link(['public.v_low_stock', 'sku'], ['public.products', 'sku'], 'implied', 5, 5),
  link(['public.v_low_stock', 'warehouse_id', 'sku'], ['public.stock_levels', 'warehouse_id', 'sku'], 'implied', 5, 5),
  link(['public.v_low_stock', 'warehouse_id', 'sku'], ['public.v_stock', 'warehouse_id', 'sku'], 'implied', 5, 5),
]

/** Columns that point into another system: no database can check them. */
export const STOCKLY_OUTSIDE: ReadonlyArray<{ table: string; column: string; system: 'ledgerly'; object: 'customer' | 'invoice'; note: string }> = [
  { table: 'public.shipments', column: 'customer_no', system: 'ledgerly', object: 'customer', note: 'The id of a customer of Ledgerly, cus-1001 to cus-1006.' },
  { table: 'public.shipments', column: 'invoice_no', system: 'ledgerly', object: 'invoice', note: 'The id of an invoice of Ledgerly, inv-1001 to inv-1012. The customer of the row is the customer of that invoice.' },
  { table: 'archive.shipments', column: 'customer_no', system: 'ledgerly', object: 'customer', note: 'The id of a customer of Ledgerly.' },
]

export type WrongKind =
  /** A value that should find a row of another table and finds none. */
  | 'no_partner'
  /** A value that finds more than one row of the other table. */
  | 'two_partners'
  /** The columns that are meant as the key of a row are there twice. */
  | 'key_twice'
  /** A column that is empty in almost every row. */
  | 'mostly_empty'
  /** Two columns that say the same in every row. */
  | 'always_same'
  /** A table whose newest row is years old, and that should not be so. */
  | 'stale'

export interface PlantedWrong {
  id: string
  kind: WrongKind
  table: string
  columns: string[]
  /** One sentence for a person. */
  what: string
  /** How many rows are wrong, of how many. */
  count: number
  of: number
  /** The values that are wrong, as they stand in the database. */
  values?: string[]
}

/**
 * Each wrong thing that was planted. A check of the data has to find every one of them. The test of Stockly shows that
 * each is there, and that the database holds no other wrong thing of these kinds.
 */
export const STOCKLY_WRONG: readonly PlantedWrong[] = [
  { id: 'lines-without-shipment', kind: 'no_partner', table: 'public.shipment_lines', columns: ['shipment_id'], what: 'Three lines name a shipment that does not exist, one of them the right number in small letters.', count: 3, of: 300, values: LINES_WITHOUT_SHIPMENT.map(([, , value]) => value) },
  { id: 'lines-without-product', kind: 'no_partner', table: 'public.shipment_lines', columns: ['sku'], what: 'Three lines name a product that does not exist: an unknown number, one in small letters, one with a space in front.', count: 3, of: 300, values: LINES_WITHOUT_PRODUCT.map(([, , value]) => value) },
  { id: 'returns-without-shipment', kind: 'no_partner', table: 'public.returns', columns: ['shipment_id'], what: 'Two returns name a shipment that does not exist.', count: 2, of: 29, values: Object.values(RETURNS_WITHOUT_SHIPMENT) },
  { id: 'line-twice', kind: 'key_twice', table: 'public.shipment_lines', columns: ['shipment_id', 'line_no'], what: `Line ${LINE_TWICE[1]} of the shipment ${shipment(LINE_TWICE[0])} is there twice, with two quantities.`, count: 2, of: 300, values: [shipment(LINE_TWICE[0])] },
  { id: 'supplier-twice', kind: 'two_partners', table: 'public.supplier_prices', columns: ['vat_number'], what: 'The suppliers 7 and 12 are one company with one VAT number, so each of its six prices finds two suppliers.', count: 6, of: 54, values: [vat(7) as string] },
  { id: 'no-bar-codes', kind: 'mostly_empty', table: 'public.products', columns: ['ean'], what: 'Only 2 of 40 products have a bar code.', count: 38, of: 40 },
  { id: 'description-is-name', kind: 'always_same', table: 'public.products', columns: ['name', 'description'], what: 'The description of every product is its name again.', count: 40, of: 40 },
  { id: 'old-storage-places', kind: 'stale', table: 'public."T_LAGPL"', columns: ['AEDAT'], what: `Nobody changed the table of storage places since ${BINS_NEWEST}, three years before the newest day of the other data.`, count: 80, of: 80, values: [BINS_NEWEST] },
]

/** One return has no shipment at all. That is an empty field, not a wrong value, and it is why the link of the returns counts 29 rows. */
export const STOCKLY_RETURN_WITHOUT_SHIPMENT = 25

/** A column that means two things: with `type` 1 the supplier is a person, with 2 a company. A person has no VAT number, and `name` is then personal. */
export const STOCKLY_TWO_MEANINGS = { table: 'public.suppliers', column: 'type', meanings: { 1: 'a person', 2: 'a company' }, rows: { 1: 2, 2: 10 }, people: ['Robin Example', 'Kim Sample'] } as const

/** Values that are right, and that a careless reader changes or breaks on. `as_text` is what PostgreSQL gives for `column::text`. */
export const STOCKLY_ODD: ReadonlyArray<{ table: string; column: string; where: string; as_text: string | null; why: string }> = [
  { table: 'public.valuations', column: 'amount', where: "sku = 'SKU-1001' and valued_on = '2026-12-01'", as_text: '123456789012345678901234567890.1234567890', why: '30 digits before the point: more than a number of JavaScript holds' },
  { table: 'public.valuations', column: 'amount', where: "sku = 'SKU-1002'", as_text: '0.0000000001', why: 'A very small exact number' },
  { table: 'public.valuations', column: 'factor', where: "sku = 'SKU-1002'", as_text: 'NaN', why: 'Not a number, which JSON cannot write' },
  { table: 'public.valuations', column: 'factor', where: "sku = 'SKU-1003'", as_text: 'Infinity', why: 'Infinity, which JSON cannot write' },
  { table: 'public.valuations', column: 'factor', where: "sku = 'SKU-1004'", as_text: '-Infinity', why: 'Minus infinity' },
  { table: 'public.valuations', column: 'booked_at', where: "sku = 'SKU-1002'", as_text: null, why: 'Nothing' },
  { table: 'public.valuations', column: 'valued_on', where: "sku = 'SKU-1001' and valued_on < '1900-01-01'", as_text: '1899-12-31', why: 'A day before 1900' },
  { table: 'public.warehouses', column: 'opened_on', where: "id = 'WH-01'", as_text: '1889-05-01', why: 'A day before 1900' },
  { table: 'public.products', column: 'weight_kg', where: "sku = 'SKU-1040'", as_text: 'NaN', why: 'An exact number that is not a number' },
  { table: 'public.supplier_prices', column: 'valid_until', where: "vat_number = 'DE811111111' and sku = 'SKU-1007'", as_text: 'infinity', why: 'A time without an end' },
  { table: 'public.products', column: 'photo', where: "sku = 'SKU-1001'", as_text: '\\x89504e470d0a1a0a', why: 'Bytes, not text' },
]

/** How many moves of stock a person sees through the reader, by the setting `stockly.person`. A person who is not in `staff` sees none. */
export const STOCKLY_MOVES_SEEN: Readonly<Record<string, number>> = { 'owner@acme.test': 600, 'member@acme.test': 150, 'editor@acme.test': 150, 'lee@stockly.test': 150, 'sam@stockly.test': 150, 'viewer@acme.test': 0 }

if (import.meta.main) {
  const [flag, url] = process.argv.slice(2)
  if (flag === '--print' && url === undefined) {
    console.log(stocklySql())
  } else if (flag === '--install' && url !== undefined && process.argv.length === 4) {
    try {
      await installStockly(url)
      console.log('Stockly is installed.')
    } catch (error) {
      // Never the address: it can hold a password
      console.error(`stockly: ${error instanceof NotStockly ? error.message : 'the install failed: the database did not take it (is the address that of an administrator of a PostgreSQL on this machine?)'}`)
      process.exit(1)
    }
  } else {
    console.error('Usage: bun infra/dev/fake-business/stockly.ts --print | --install <address of an administrator, with the database that is Stockly\'s alone>')
    process.exit(2)
  }
}
