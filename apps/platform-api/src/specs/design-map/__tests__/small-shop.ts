/**
 * DGN-1: a small made-up shop with its code, and what a person who read it wrote down: every part as people call it, with the name in its files,
 * every arrow, and what goes over it. Five services, two applications, a queue and a database; beside them what is no part of the product.
 */
import type { DesignMapKind } from '@nexgile/platform-client'

const json = (value: unknown) => JSON.stringify(value, null, 2)
const service = (name: string, description: string, dependencies: string[]) => json({ name: `@summit/${name}`, description, main: 'src/index.ts', scripts: { start: 'node src/index.ts' }, dependencies: Object.fromEntries(dependencies.map((d) => [d, d.startsWith('@summit/') ? 'workspace:*' : '1.0.0'])) })

/** Values that no page, answer or log may ever show. */
export const SHOP_SECRETS = ['pw-7Hq2mZ', 'sk_live_51HqMadeUpKey', 'summit_admin', '10.20.30.40'] as const // gitleaks:allow: a test value, not a secret (OPS-05)

export const SMALL_SHOP: Record<string, string> = {
  'package.json': json({ name: 'summit', private: true, workspaces: ['apps/*', 'services/*', 'packages/*'] }),
  'README.md': '# Summit\n\nSells tents and boots.\n',
  'compose.yaml': `
services:
  storefront:
    build: apps/storefront
    environment: { CATALOG_URL: "http://catalog-api:4001", ORDERS_URL: "http://ordering-api:4002" }
  back-office:
    build: apps/back-office
    environment: { ORDERS_URL: "http://ordering-api:4002" }
  catalog-api:
    build: services/catalog-api
    environment: { DATABASE_URL: "postgres://summit_admin:pw-7Hq2mZ@db:5432/shop" }
  ordering-api:
    build: services/ordering-api
    environment:
      DATABASE_URL: "postgres://summit_admin:pw-7Hq2mZ@db:5432/shop"
      CATALOG_URL: "http://catalog-api:4001"
      PAYMENTS_URL: "http://payment-service:4003"
      BROKER_URL: "amqp://summit_admin:pw-7Hq2mZ@queue:5672"
  payment-service:
    build: services/payment-service
    environment: { STRIPE_SECRET_KEY: "${SHOP_SECRETS[1]}", ALLOWED: "10.20.30.40" }
  shipping:
    build: services/shipping
    environment: { BROKER_URL: "amqp://queue:5672", DATABASE_URL: "postgres://db:5432/shop" }
  mail-worker:
    build: services/mail-worker
    environment: { BROKER_URL: "amqp://queue:5672" }
  migrate:
    build: services/ordering-api
    command: npm run db:migrate
  db: { image: "postgres:17" }
  queue: { image: "rabbitmq:4-management" }
  mailpit: { image: axllent/mailpit }
`,
  'apps/storefront/package.json': json({ name: '@summit/storefront', description: 'Where customers look for things and buy them.', scripts: { start: 'next start' }, dependencies: { next: '16', react: '19', '@summit/money': 'workspace:*' } }),
  'apps/storefront/app/page.tsx': 'export default () => null\n',
  'apps/storefront/lib/config.ts': 'export const config = { catalogUrl: process.env.CATALOG_URL!, ordersUrl: process.env.ORDERS_URL! }\n',
  'apps/storefront/lib/catalog.ts': "import { config } from './config'\nexport const products = (q: string) => fetch(`${config.catalogUrl}/api/v1/products?q=${q}`)\nexport const product = (id: string) => fetch(`${config.catalogUrl}/api/v1/products/${id}`)\nexport const prices = () => fetch(config.catalogUrl + '/api/v1/price-lists')\n",
  'apps/storefront/lib/orders.ts': "import { config } from './config'\nexport const place = (body: unknown) => fetch(`${config.ordersUrl}/orders`, { method: 'POST', body: JSON.stringify(body) })\n",
  'apps/back-office/package.json': json({ name: '@summit/back-office', description: 'Orders and refunds, for the people of the shop.', scripts: { start: 'next start' }, dependencies: { next: '16', '@summit/money': 'workspace:*' } }),
  'apps/back-office/app/page.tsx': 'export default () => null\n',
  'apps/back-office/lib/api.ts': "import axios from 'axios'\nconst http = axios.create({ baseURL: process.env.ORDERS_URL })\nexport const orders = () => http.get('/orders')\nexport const refund = (id: string) => http.post(`/refunds/${id}`)\n",
  'services/catalog-api/package.json': service('catalog-api', 'Products, prices and pictures.', ['fastify', 'pg']),
  'services/catalog-api/src/index.ts': "import pg from 'pg'\nconst db = new pg.Pool()\nexport const all = () => db.query('select id, name from products order by name')\nexport const price = () => db.query(`select amount from price_lists l join products p on p.id = l.product_id`)\n",
  'services/ordering-api/package.json': service('ordering-api', 'Takes an order and follows it until it is shipped.', ['fastify', 'pg', 'amqplib', '@summit/money']),
  'services/ordering-api/src/index.ts': "import { publish } from './events.ts'\n// select everything from the attic\nexport const save = (db: any) => db.query('insert into orders (id) values ($1)')\nexport const lines = (db: any) => db.query('insert into order_lines (id) values ($1)')\nexport const placed = () => publish('order.placed', {})\n",
  'services/ordering-api/src/events.ts': 'export async function publish(topic: string, body: unknown) {}\n',
  'services/ordering-api/src/clients.ts': "const catalog = process.env.CATALOG_URL\nconst payments = process.env.PAYMENTS_URL\nexport const stock = (id: string) => fetch(`${catalog}/stock/${id}`)\nexport const pay = () => fetch(`${payments}/v2/payments`, { method: 'POST' })\n",
  'services/payment-service/package.json': service('payment-service', 'Takes the money.', ['express', 'stripe']),
  'services/payment-service/src/index.ts': 'export const pay = () => null\n',
  'services/shipping/package.json': service('shipping', 'Packs and sends.', ['fastify', 'amqplib', 'pg']),
  'services/shipping/src/index.ts': "export const start = (bus: any, db: any) => bus.subscribe('order.placed', () => db.query('insert into shipments (id) values ($1)'))\n",
  'services/mail-worker/package.json': service('mail-worker', 'Writes to customers.', ['amqplib']),
  'services/mail-worker/src/index.ts': "export const start = (channel: any) => { channel.consume('order.placed'); channel.consume('order.shipped') }\n",
  'packages/money/package.json': json({ name: '@summit/money', description: 'Amounts, currencies and rounding.', main: 'index.ts' }),
}

/** Listed by hand: what people call it, its kind, and what its files call it. */
export const SMALL_SHOP_PARTS: ReadonlyArray<[name: string, kind: DesignMapKind, called: string | null]> = [
  ['Storefront', 'application', 'storefront'], ['Back office', 'application', 'back-office'],
  ['Catalog', 'service', 'catalog-api'], ['Ordering', 'service', 'ordering-api'], ['Payment', 'service', 'payment-service'], ['Shipping', 'service', 'shipping'],
  ['Mail worker', 'job', 'mail-worker'],
  ['PostgreSQL', 'store', 'db'], ['RabbitMQ', 'store', 'queue'],
  ['Stripe', 'outside', null], ['Money', 'piece', 'money'],
]
/** Listed by hand: who depends on whom, and what goes over it. */
export const SMALL_SHOP_ARROWS: ReadonlyArray<[from: string, to: string, word: string | null]> = [
  ['Storefront', 'Catalog', 'products, price lists'], ['Storefront', 'Ordering', 'orders'], ['Storefront', 'Money', null],
  ['Back office', 'Ordering', 'orders, refunds'], ['Back office', 'Money', null],
  ['Catalog', 'PostgreSQL', 'products, price lists'],
  ['Ordering', 'Catalog', 'stock'], ['Ordering', 'Payment', 'payments'], ['Ordering', 'PostgreSQL', 'orders, order lines'], ['Ordering', 'RabbitMQ', 'order placed'], ['Ordering', 'Money', null],
  ['Payment', 'Stripe', null],
  ['Shipping', 'RabbitMQ', 'order placed'], ['Shipping', 'PostgreSQL', 'shipments'],
  ['Mail worker', 'RabbitMQ', 'order placed, order shipped'],
]
