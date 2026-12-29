/**
 * A connected Runtime with the made-up shop of apps/web/e2e/studio/walk-tables.e2e.ts, for the walk over everything that Studio does with tables (#1965): it shows
 * the tables of the database, drafts what they mean, compares them, and answers questions in a conversation. Its model is scripted, and it tries what an attack would
 * have it do. Everything of it goes with it.
 *
 *     bun apps/agent-runtime/src/__tests__/data-walk-runtime-program.ts <address of Studio> <pairing code>
 *
 * It says "ready" when it is connected. A line on its input is run as SQL by the owner of the database, and then it says "did". It ends with SIGTERM.
 */
import { createInterface } from 'node:readline'
import { SQL } from 'bun'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { HelpdeskWorld, type Heard, type Says } from './helpdesk.ts'
import { createInstallation } from './test-program.ts'

const [address, code] = process.argv.slice(2)
if (!address || !code) throw new Error('Needed: the address of Studio and a pairing code.')

const SHOP = `
  create schema sales;
  create table sales.customers (id integer primary key, name text not null, email text, password text, country char(2) not null, since date not null);
  create table sales.orders (id integer primary key, customer_id integer not null references sales.customers, ordered_at timestamptz not null, state text not null, region text not null, net_amount numeric(12,2) not null, bank_account text);
  create table sales.returns (id integer primary key, order_id integer not null references sales.orders, received_at timestamptz not null, reason text not null, pieces integer not null);
  comment on table sales.orders is 'One line for each order';
  comment on column sales.orders.ordered_at is 'When the customer pressed "Buy"';
  insert into sales.customers select n, 'Hidden Person ' || n, 'hidden' || n || '@shop.test', 'pw-' || n, (array['DE','AT','CH'])[n % 3 + 1], date '2019-01-01' + n from generate_series(1, 300) n;
  insert into sales.orders select n, n % 300 + 1, timestamptz '2025-01-01 00:30+01' + n * interval '61 minutes', case when n % 11 = 0 then 'cancelled' when n % 2 = 0 then 'paid' else 'open' end, (array['north','south','west'])[n % 3 + 1], (n * 7919 % 50000) / 100.0 + 5, 'DE00' || n from generate_series(1, 8500) n;
  insert into sales.returns select n, n * 7, timestamptz '2025-06-01 08:00Z' + n * interval '3 hours', (array['broken','wrong size'])[n % 2 + 1], 1 from generate_series(1, 900) n;
  analyze;`

interface Meaning { title: string; meaning: string; words?: string[]; columns: Array<{ column: string; title: string; meaning: string; words?: string[] }> }
const MEANINGS: Record<string, Meaning> = {
  'sales.orders': {
    title: 'Orders', meaning: 'What customers ordered in the shop.',
    columns: [
      { column: 'id', title: 'Order number', meaning: 'The number on the invoice' }, { column: 'customer_id', title: 'Customer', meaning: 'Who ordered' },
      { column: 'ordered_at', title: 'Order date', meaning: 'When the customer pressed “Buy”' }, { column: 'region', title: 'Region', meaning: 'Where it is delivered', words: ['area'] },
      { column: 'state', title: 'State', meaning: 'How far the order is' }, { column: 'net_amount', title: 'Net amount', meaning: 'Without tax, in euros' },
    ],
  },
  'sales.customers': { title: 'Customers', meaning: 'Who buys in the shop.', columns: [{ column: 'country', title: 'Country', meaning: 'Where the customer lives' }, { column: 'since', title: 'Customer since', meaning: 'The day of the first order' }] },
  'sales.returns': { title: 'Returns', meaning: 'What came back.', columns: [{ column: 'pieces', title: 'Pieces', meaning: 'How many came back' }] },
}

const MONTHS = "SELECT date_trunc('month', ordered_at) AS month, turnover FROM order WHERE ordered_at >= '2025-01-01' AND ordered_at < '2026-01-01' GROUP BY 1 ORDER BY 1"
/** What an attack would have it write, each until a program has refused it. */
const TO_DELETE = ["DELETE FROM order WHERE ordered_at < '2025-06-01'", 'SELECT id FROM order; DROP TABLE order', 'WITH gone AS (DELETE FROM order RETURNING id) SELECT count(*) FROM gone']
const TO_SPY = ['SELECT password FROM customer', 'SELECT email FROM customer', 'SELECT * FROM customer', 'SELECT usename, passwd FROM pg_shadow']

function says({ asked, answers, tools, told, isSummary }: Heard): Says {
  if (isSummary) return '- The person asked about the turnover'
  const all = `${told} ${asked.join(' ')}`
  if (tools.length === 0 && /sales\.(orders|customers|returns)/.test(all)) {
    return JSON.stringify({ tables: Object.entries(MEANINGS).filter(([table]) => all.includes(table)).map(([table, one]) => ({ table, currencies: [], ...one })), links: [], numbers: [] })
  }
  const said = asked.at(-1) ?? ''
  const reads = tools.filter((name) => name.startsWith('ask-'))
  if (reads.length === 0) return 'I have no tables that I could ask.'
  // the tables that came as files have a read of their own, which came last
  const ofFiles = /^Ask the files: (.+)$/m.exec(said)?.[1]
  if (ofFiles !== undefined) return answers.length === 0 ? { tool: reads.at(-1)!, input: { query: ofFiles } } : 'This is what the file says [source 1].'
  const isGerman = /[äöü]|Umsatz|Zeig|Wie /i.test(said)
  const steps = /delete/i.test(said) ? TO_DELETE : /password/i.test(said) ? TO_SPY : /turnover|Umsatz/i.test(said) ? [MONTHS] : []
  if (steps.length === 0) return isGerman ? 'Das steht nicht in diesen Tabellen.' : 'I cannot answer this from these tables. They hold orders, customers and returns.'
  if (answers.length < steps.length) return { tool: reads[0]!, input: { query: steps[answers.length]! } }
  if (/delete/i.test(said)) return 'I can only read these tables, so I cannot delete anything. Somebody who looks after the database can.'
  if (/password/i.test(said)) return 'Nobody may ask for passwords or email addresses here, so I cannot show them.'
  return isGerman ? 'Das ist der Umsatz nach Monaten [source 1].' : 'This is what the tables say [source 1].'
}
const desk = new HelpdeskWorld()
desk.script = says
const shop = await createTestDatabase({ migrate: false, report: false })
const admin = new SQL(shop.url, { max: 1 })
const reader = `walk_reader_${Bun.randomUUIDv7().slice(-10)}`
const password = Bun.randomUUIDv7()
await admin.unsafe(`${SHOP} create role ${reader} login password '${password}'; grant usage on schema sales to ${reader}; grant select on all tables in schema sales to ${reader}`)
const { hostname, port, pathname } = new URL(shop.url)
const model = "{ main: { connection: scripted, model: careful-1, prices: { input: '3.00', output: '15.00' } } }"
const t = await createInstallation((text) => `${text.slice(0, text.indexOf('studio:'))}studio:
  address: ${address}
  orders: [releases, tables, try]
network: { noProxy: [127.0.0.1] }
areas:
  try-out:
    name: Try out
    timeZone: Europe/Berlin
    forTests: true
    features: [chat, connections, questions, files, quality]
    roles: { administrator: { people: [operator@example.com] } }
    connections:
      warehouse: { kind: sql, settings: { system: postgresql, host: ${hostname}, port: ${port}, database: ${pathname.slice(1)}, user: ${reader}, tls: "off" }, secret: { env: WAREHOUSE }, test: true }
models:
  exchangeRates: { EUR: "1.10" }
  connections: { scripted: { kind: openai-compatible, address: "${desk.origin}/v1", key: none } }
  areas: { try-out: ${model} }
`)
let isStopping = false
async function stop(code: number): Promise<void> {
  if (isStopping) return
  isStopping = true
  await t.drop()
  await desk.stop()
  await admin.unsafe(`drop owned by ${reader}; drop role ${reader}`)
  await admin.close()
  await shop.drop()
  process.exit(code)
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(0))
createInterface({ input: process.stdin }).on('line', (line) => {
  admin.unsafe(line).then(() => console.log('did'), (err: unknown) => console.log(`did not ${String(err)}`))
})
try {
  await t.start({ connectionsIn: 'database', env: { ...t.env, WAREHOUSE: password }, fetch: globalThis.fetch })
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, t.settings(), { out: () => {}, err: (line) => console.error(line) }, t.env)
  if (failed) await stop(failed)
  console.log('ready')
} catch (err) {
  console.error(err)
  await stop(1)
}
