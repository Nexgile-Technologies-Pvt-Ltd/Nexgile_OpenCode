/**
 * DGN-1: what a run knows of a system before it writes: the names that people use, what goes over an arrow, and files that do not read.
 */
import { describe, expect, test } from 'bun:test'
import { CARRY_BYTES, CARRY_FILES, filesThatSpeak, thingOf, thingOfPath, withWords } from '../from-code/carries.ts'
import { brokenFiles } from '../from-code/containers.ts'
import { findParts, type FoundPart } from '../from-code/find.ts'
import { asPeopleCallThem } from '../from-code/names.ts'
import { asCodeSays } from '../from-code/reached.ts'
import { FIXTURE_MAPS } from './fixture-maps.ts'
import { arrowsOf, filesOfFixture, fixtures, readDeep } from './read-deep.ts'
import { MADE_UP, repositoryOf } from './repositories.ts'
import { SHOP_SECRETS, SMALL_SHOP, SMALL_SHOP_ARROWS, SMALL_SHOP_PARTS } from './small-shop.ts'

const REPOSITORY = 'acme/summit'
const read = (files: Record<string, string>, repository = REPOSITORY): FoundPart[] => readDeep([{ name: repository, files: repositoryOf(files) }])
/** The same of several repositories, which are one system. */
const readAll = (repositories: Record<string, Record<string, string>>): FoundPart[] => readDeep(Object.entries(repositories).map(([name, files]) => ({ name, files: repositoryOf(files) })))

describe('the small shop', () => {
  test('every part that a person listed, as people call it and as its files do, and no other', () => {
    expect(read(SMALL_SHOP).map((p) => [p.name, p.kind, p.called ?? null]).sort()).toEqual(SMALL_SHOP_PARTS.map((p) => [...p]).sort())
  })
  test('every arrow that a person listed, with what goes over it, and no other', () => {
    expect(arrowsOf(read(SMALL_SHOP))).toEqual(SMALL_SHOP_ARROWS.map(([from, to, word]) => `${from} > ${to}: ${word ?? '-'}`).sort())
  })
  test('no address, user, password or key of a settings file is in it', () => {
    const said = JSON.stringify(read(SMALL_SHOP))
    for (const secret of SHOP_SECRETS) expect(said).not.toContain(secret)
  })
})

describe('the sample repositories, against what a person wrote down', () => {
  for (const [name, map] of Object.entries(FIXTURE_MAPS)) {
    test(name, () => {
      const parts = readDeep([{ name: `acme/${name}`, files: filesOfFixture(name) }])
      expect(parts.map((p) => [p.name, p.kind]).sort()).toEqual(map.parts.map((p) => [...p]).sort())
      expect(arrowsOf(parts)).toEqual([...map.arrows].sort())
    })
  }
  test('a new sample with a build file needs its list too', () => {
    const builds = /(^|\/)(package\.json|compose\.ya?ml|pom\.xml|go\.mod|pyproject\.toml)$|\.(sln|cbl|jcl)$/
    expect(fixtures().filter((f) => !(f in FIXTURE_MAPS) && [...filesOfFixture(f).paths].some((p) => builds.test(p)))).toEqual([])
  })
  test('nothing that has the answer lies in the shop’s repository: its texts name no arrow', () => {
    expect([...filesOfFixture('depth-shop').texts.values()].some((t) => /mermaid|```component/.test(t))).toBe(false)
  })
})

describe('one block of settings that every service has', () => {
  const block = 'x-env: &env\n  STOCK_URL: http://stock:1\n  PAY_URL: http://pay:2\n  MAIL_URL: http://mail:3\nservices:\n'
  const service = (name: string, files: Record<string, string>) => Object.fromEntries([[`${name}/package.json`, `{"name":"${name}","scripts":{"start":"node a.js"},"dependencies":{"express":"5"}}`], ...Object.entries(files).map(([p, t]) => [`${name}/${p}`, t])])
  const system = (files: { web?: Record<string, string>; pay?: Record<string, string>; stock?: Record<string, string>; mail?: Record<string, string> }, more: Record<string, string> = {}) => ({
    'compose.yaml': block + ['web', 'stock', 'pay', 'mail'].map((n) => `  ${n}: { build: ${n}, environment: *env }\n`).join(''),
    ...service('web', files.web ?? {}), ...service('pay', files.pay ?? {}), ...service('stock', files.stock ?? {}), ...service('mail', files.mail ?? {}), ...more,
  })
  const arrows = (...args: Parameters<typeof system>) => arrowsOf(read(system(...args))).map((a) => a.replace(/:.*/, ''))
  test('an arrow is there where the code names the setting', () => {
    expect(arrows({ web: { 'src/a.ts': 'fetch(process.env.STOCK_URL)\nfetch(process.env.PAY_URL)' }, pay: { 'src/a.ts': 'fetch(process.env.MAIL_URL)' }, stock: { 'src/a.ts': 'listen()' }, mail: { 'src/a.ts': 'fetch(process.env.STOCK_URL)' } })).toEqual(['Mail > Stock', 'Pay > Mail', 'Stock > Mail', 'Stock > Pay', 'Web > Pay', 'Web > Stock'])
  })
  test('also through what a shared file makes of it, and through the one that uses that', () => {
    const shared = {
      'common/src/settings.ts': "export const addresses = () => ({ stock: read('STOCK_URL'), pay: read('PAY_URL') })",
      'common/src/mail.ts': "const address = () => read('MAIL_URL')\nexport async function openMail() {\n  return connect(address())\n}\nexport async function tellPeople(text) {\n  const box = await openMail()\n  await box.send(text)\n}",
    }
    expect(arrows({ web: { 'src/a.ts': 'const { stock } = addresses()\nstock.ask()' }, pay: { 'src/a.ts': "import { tellPeople } from 'common'\ntellPeople('paid')" }, stock: { 'src/a.ts': 'const { pay } = addresses()' }, mail: { 'src/a.ts': "import { openMail } from 'common'" } }, shared)).toEqual(['Mail > Pay', 'Mail > Stock', 'Pay > Mail', 'Stock > Pay', 'Web > Stock'])
  })
  test('nothing is taken away where no code names a setting, and none from a part without code', () => {
    const all = ['Mail > Pay', 'Mail > Stock', 'Pay > Mail', 'Pay > Stock', 'Stock > Mail', 'Stock > Pay', 'Web > Mail', 'Web > Pay', 'Web > Stock']
    expect(arrows({})).toEqual(all)
    expect(arrows({ web: { 'src/a.ts': 'x' }, pay: { 'src/a.ts': 'y' }, stock: { 'src/a.ts': 'z' } })).toEqual(all)
  })
  test('a setting that only one part has stays an arrow, whatever its code says', () => {
    const parts = [{ name: 'Web', key: 'web', kind: 'service' as const, line: null, code: [{ repository: 'a/b', path: 'web' }], uses: ['pay'], reaches: [{ key: 'pay', setting: 'PAY_URL' }], seenIn: [] }, { name: 'Pay', key: 'pay', kind: 'service' as const, line: null, code: [{ repository: 'a/b', path: 'pay' }], uses: [], seenIn: [] }]
    expect(asCodeSays('a/b', parts, new Map([['web/a.ts', 'nothing'], ['pay/a.ts', 'process.env.PAY_URL']]))).toEqual(parts)
  })
})

describe('a setting that no start file has', () => {
  const service = (name: string, code: string, more: Record<string, string> = {}) => ({ [`services/${name}/package.json`]: JSON.stringify({ name, scripts: { start: 'node index.js' }, dependencies: { express: '5' } }), [`services/${name}/index.js`]: `const app = require('express')()\n${code}\napp.listen(8080)\n`, ...more })
  const asks = (setting: string, path = '/books') => `fetch(process.env.${setting} + '${path}')`

  test('its name says whom the code asks, and the call what for', () => {
    expect(arrowsOf(read({ ...service('stock', ''), ...service('pay', asks('STOCK_URL')), ...service('mail', `${asks('PAY_SERVICE_BASE_URL', '/payments/1')}\n${asks('STOCK_API_HOST')}`) }))).toEqual(['Mail > Pay: payments', 'Mail > Stock: books', 'Pay > Stock: books'])
  })
  test('also from the repository of one service into that of another', () => {
    const only = (name: string, code: string) => Object.fromEntries(Object.entries(service(name, code)).map(([path, text]) => [path.slice(`services/${name}/`.length), text]))
    expect(arrowsOf(readAll({ 'acme/stock': only('stock-service', ''), 'acme/pay': only('pay', asks('STOCK_URL')) }))).toEqual(['Pay > Stock: books'])
  })
  test('nothing is said of itself, of a page, of two that are called alike, in a remark, or when a start file gives another address', () => {
    expect(arrowsOf(read({ ...service('stock', asks('STOCK_URL')), ...service('pay', '') }))).toEqual([])
    expect(arrowsOf(read({ 'web/package.json': '{"name":"web","scripts":{"start":"vite"},"dependencies":{"react":"19"}}', ...service('pay', asks('WEB_URL')) }))).toEqual([])
    expect(arrowsOf(read({ ...service('stock', ''), ...service('stock-api', ''), ...service('pay', asks('STOCK_URL')) }))).toEqual([])
    expect(arrowsOf(read({ ...service('stock', ''), ...service('pay', `// ${asks('STOCK_URL')}`) }))).toEqual([])
    const elsewhere = { 'compose.yaml': 'services:\n  pay: { build: services/pay, environment: { STOCK_URL: "https://books.example.test/v1" } }\n  stock: { build: services/stock }\n' }
    const parts = read({ ...service('stock', ''), ...service('pay', asks('STOCK_URL')), ...elsewhere })
    expect(arrowsOf(parts)).toEqual([])
    expect(JSON.stringify(parts)).not.toMatch(/told|example\.test/)
  })
  test('of forty services that ask one another in a ring, every arrow is there', () => {
    const all = Array.from({ length: 40 }, (_, i) => service(`unit-${i + 1}`, asks(`UNIT_${((i + 1) % 40) + 1}_URL`)))
    expect(arrowsOf(read(Object.assign({}, ...all)))).toEqual(Array.from({ length: 40 }, (_, i) => `Unit ${i + 1} > Unit ${((i + 1) % 40) + 1}: books`).sort())
  })
})

describe('what a container starts', () => {
  const compose = (services: string, files: Record<string, string>) => read({ 'compose.yaml': `services:\n${services}`, ...files })
  test('the folder of the program is the part, and pages make it an application', () => {
    const parts = compose('  front: { build: ., command: bun apps/front/src/main.ts }\n  orders: { build: ., command: bun services/orders/src/main.ts }\n  sync: { build: ., command: python -m sync.main }\n', { 'package.json': '{"name":"all","workspaces":["apps/*"]}', 'apps/front/src/main.ts': '', 'apps/front/src/pages/home.tsx': '', 'services/orders/src/main.ts': '', 'services/orders/src/mail/letter.html': '', 'sync/main.py': '' })
    expect(parts.map((p) => [p.name, p.kind, p.code.map((c) => c.path)])).toEqual([['Front', 'application', ['apps/front']], ['Orders', 'service', ['services/orders']], ['Sync', 'service', ['sync']]])
  })
  test('a program that plays a system of others is that system when somebody reaches it, and nothing when nobody does', () => {
    const files = { 'package.json': '{"name":"all"}', 'services/pay/main.ts': 'fetch(process.env.BANK_URL)', 'tools/fake-bank.ts': '' }
    const bank = (settings: string) => compose(`  pay: { build: ., command: bun services/pay/main.ts${settings} }\n  bank: { build: ., command: bun tools/fake-bank.ts }\n`, files).map((p) => [p.name, p.kind])
    expect(bank(', environment: { BANK_URL: "http://bank:9" }')).toEqual([['Pay', 'service'], ['Bank', 'outside']])
    expect(bank('')).toEqual([['Pay', 'service']])
  })
  test('a line of the text at the root says what a folder is for', () => {
    const parts = compose('  orders: { build: ., command: bun services/orders/main.ts }\n', { 'README.md': '# All\n\n| Folder | What |\n| --- | --- |\n| `services/orders` | Orders until they are shipped |\n', 'services/orders/main.ts': '' })
    expect(parts[0]!.line).toBe('Orders until they are shipped')
  })
  test('values in memory that are called a queue are one, and others are not', () => {
    const names = (name: string) => compose(`  ${name}: { image: "valkey/valkey:8" }\n`, {}).map((p) => [p.name, p.line, p.product ?? null])
    expect(names('queue')).toEqual([['Queue', 'Messages between parts', 'Redis']])
    expect(names('cache')).toEqual([['Redis', 'Values in memory: a cache, a queue', null]])
  })
})

describe('names', () => {
  const service = (name: string) => ({ [`${name}/package.json`]: `{"name":"${name}","scripts":{"start":"node a.js"},"dependencies":{"express":"5"}}` })
  const names = (...folders: string[]) => read(Object.assign({}, ...folders.map(service))).map((p) => p.name).sort()
  test('the words for a machine are taken away, all of them', () => {
    expect(names('ordering-api', 'basket-service', 'identity-api-server', 'webhooks-svc', 'CatalogMicroservice')).toEqual(['Basket', 'Catalog', 'Identity', 'Ordering', 'Webhooks'])
  })
  test('never when nothing is left, or when another one has the shorter name', () => {
    expect(names('api', 'hr-api', 'server')).toEqual(['API', 'HR API', 'Server'])
    expect(names('orders-api', 'orders-service')).toEqual(['Orders API', 'Orders service'])
    expect(names('orders-api', 'orders')).toEqual(['Orders', 'Orders API'])
  })
  test('the three systems of the other tests keep their arrows', () => {
    for (const [, make] of MADE_UP) {
      const parts = findParts(make().repositories)
      const named = asPeopleCallThem(parts)
      expect(named.map((p) => p.uses.length)).toEqual(parts.map((p) => p.uses.length))
      const keys = new Set(named.map((p) => p.key))
      expect(keys.size).toBe(parts.length)
      expect(named.flatMap((p) => p.uses).filter((u) => !keys.has(u))).toEqual([])
    }
  })
})

describe('what goes over an arrow', () => {
  test('a thing out of a name, and none out of an id', () => {
    expect(['OrderPlaced', 'order.placed.v1', 'order_lines', 'orders', 'summit/order-paid', 'a1b2c3', 'x', '', 'one two three four five', 'z'.repeat(40)].map(thingOf)).toEqual(['order placed', 'order placed', 'order lines', 'orders', 'summit order paid', null, null, null, null, null])
  })
  test('a thing out of a path: its first word that says something', () => {
    expect(['/api/v1/orders/42/lines', '/orders?key=secret', '/v2/price-lists', '/health', '/:id/orders', '/${id}', '/', '/api', '/users/a@b.test'].map(thingOfPath)).toEqual(['orders', 'orders', 'price lists', null, null, null, null, null, 'users'])
  })
  const two = (client: string, more: Record<string, string> = {}) => ({
    'compose.yaml': 'services:\n  web: { build: web, environment: { STOCK_URL: "http://stock:1", PAY_URL: "http://pay:2" } }\n  stock: { build: stock }\n  pay: { build: pay }\n',
    'web/package.json': '{"name":"web-shop","scripts":{"start":"node a.js"},"dependencies":{"express":"5"}}', 'stock/package.json': '{"name":"stock","scripts":{"start":"node a.js"},"dependencies":{"express":"5"}}', 'pay/package.json': '{"name":"pay","scripts":{"start":"node a.js"},"dependencies":{"express":"5"}}',
    'web/src/client.ts': client, ...more,
  })
  const words = (client: string, more?: Record<string, string>) => Object.fromEntries((read(two(client, more)).find((p) => p.name === 'Web shop')!.words ?? []).map((w) => [w.key, w.word]))
  test('in the ways that people write a call', () => {
    expect(words('const s = await fetch(`${process.env.STOCK_URL}/shelves`)')).toEqual({ stock: 'shelves' })
    expect(words("fetch(process.env.STOCK_URL + '/shelves')")).toEqual({ stock: 'shelves' })
    expect(words("fetch(new URL('/shelves', process.env.STOCK_URL))")).toEqual({ stock: 'shelves' })
    expect(words("const stockApi = axios.create({ baseURL: process.env.STOCK_URL })\nstockApi.get<Shelf[]>('/shelves')")).toEqual({ stock: 'shelves' })
    expect(words('', { 'web/app/stock.py': 'STOCK_URL = os.environ["STOCK_URL"]\nr = requests.get(f"{STOCK_URL}/shelves/{id}")\n' })).toEqual({ stock: 'shelves' })
  })
  test('of two addresses in one file, only what stands at one of them', () => {
    expect(words('const a = process.env.STOCK_URL, b = process.env.PAY_URL\nfetch(`${process.env.PAY_URL}/refunds`)\nclient.get("/whose")')).toEqual({ pay: 'refunds' })
  })
  test('a remark, a test and somebody else’s folder say nothing', () => {
    expect(words('/* fetch(`${process.env.STOCK_URL}/attic`) */\n// fetch(`${process.env.STOCK_URL}/cellar`)\n')).toEqual({})
    expect(words('', { 'web/src/__tests__/client.test.ts': 'fetch(`${process.env.STOCK_URL}/attic`)', 'pay/src/client.ts': 'fetch(`${process.env.STOCK_URL}/attic`)' })).toEqual({})
  })
  test('at most three things, as many as fit on an arrow', () => {
    const said = words(['alphabet', 'butterflies', 'candlesticks', 'dandelions', 'elephants'].map((w) => `fetch(\`\${process.env.STOCK_URL}/${w}\`)`).join('\n')).stock!
    expect(said).toBe('alphabet, butterflies, candlesticks')
    expect(said.length).toBeLessThanOrEqual(40)
  })
  test('files that are read: of the parts alone, those that speak first, and not too many', () => {
    const many = Object.fromEntries(Array.from({ length: 900 }, (_, i) => [`web/src/deep/f${i}.ts`, 'x']))
    const all = repositoryOf(two('x', { ...many, 'other/a.ts': 'x', 'web/src/a.d.ts': 'x' }))
    const paths = filesThatSpeak(REPOSITORY, all.paths, findParts([{ name: REPOSITORY, files: all }]))
    expect(paths).toHaveLength(CARRY_FILES.part)
    expect(paths[0]).toBe('web/src/client.ts')
    expect(paths.filter((p) => !p.startsWith('web/') || p.endsWith('.d.ts'))).toEqual([])
  })
  test('a file written to keep the reader busy does not', () => {
    const parts = findParts([{ name: REPOSITORY, files: repositoryOf({ ...SMALL_SHOP }) }])
    for (const piece of ['/*', '*/', '//', 'select ', 'select from ', 'CATALOG_URL', 'CATALOG_URL = ', '${CATALOG_URL}/', 'a = CATALOG_URL ', 'publish(', "publish('", 'topic: [', '{', '`', "'/", '.get(', '.get<', 'new URL(', ' ', '\n', 'from ', 'join ', '-- ', '# ']) {
      const text = piece.repeat(Math.ceil(CARRY_BYTES / piece.length)).slice(0, CARRY_BYTES)
      const start = performance.now()
      withWords(REPOSITORY, parts, new Map([['services/ordering-api/src/clients.ts', text]]))
      const took = performance.now() - start
      if (took > 1500) throw new Error(`a file full of ${JSON.stringify(piece)} took ${Math.round(took)} ms`)
    }
  }, 60_000)
})

describe('several repositories', () => {
  const folder = (prefix: string) => Object.fromEntries(Object.entries(SMALL_SHOP).filter(([p]) => p.startsWith(prefix)).map(([p, t]) => [p.slice(prefix.length), t]))
  const web = { ...folder('apps/storefront/'), 'compose.yaml': 'services:\n  storefront: { build: ., environment: { CATALOG_URL: "http://catalog-api:4001", ORDERS_URL: "http://ordering-api.shop.svc.cluster.local:4002", HELP_URL: "https://catalog.help.example.test/x" } }\n' }
  const catalog = { ...folder('services/catalog-api/'), 'compose.yaml': 'services:\n  catalog-api: { build: . }\n' }
  const ordering = { ...folder('services/ordering-api/'), 'compose.yaml': 'services:\n  ordering-api: { build: ., environment: { CATALOG_URL: "http://catalog-api:4001" } }\n' }

  test('three repositories are one map, with the arrows from one into another and what goes over them', () => {
    const parts = readAll({ 'acme/web': web, 'acme/catalog': catalog, 'acme/ordering': ordering })
    expect(parts.map((p) => p.name)).toEqual(['Storefront', 'Catalog', 'Ordering', 'PostgreSQL', 'RabbitMQ'])
    expect(arrowsOf(parts)).toEqual([
      'Catalog > PostgreSQL: products, price lists', 'Ordering > Catalog: stock', 'Ordering > PostgreSQL: orders, order lines', 'Ordering > RabbitMQ: order placed', 'Storefront > Catalog: products, price lists', 'Storefront > Ordering: orders',
    ].sort())
  })
  test('a host that no repository starts is nowhere in the answer, and an address on the internet is no part', () => {
    const parts = readAll({ 'acme/web': web, 'acme/help': { 'package.json': '{"name":"help","scripts":{"start":"node a.js"},"dependencies":{"express":"5"}}' } })
    expect(parts.map((p) => [p.name, p.uses])).toEqual([['Storefront', []], ['Help', []]])
    expect(JSON.stringify(parts)).not.toMatch(/ordering|catalog-api|example\.test|open/)
  })
  test('the same service in two repositories is one part with both places', () => {
    const [part, ...more] = readAll({ 'acme/catalog': folder('services/catalog-api/'), 'acme/catalog-copy': folder('services/catalog-api/') }).filter((p) => p.kind === 'service')
    expect(more).toEqual([])
    expect(part!.code.map((c) => c.repository)).toEqual(['acme/catalog', 'acme/catalog-copy'])
  })
})

describe('code that parts share without a build file of its own (DGN-2)', () => {
  const service = (name: string, files: Record<string, string>) => ({
    [`services/${name}/package.json`]: JSON.stringify({ name, scripts: { start: 'node src/main.ts' }, dependencies: { express: '5' } }),
    ...Object.fromEntries(Object.entries(files).map(([path, text]) => [`services/${name}/${path}`, text])),
  })
  /** The pieces of two services whose files begin with these lines: name, folders, who uses it. */
  const pieces = (orders: string | Record<string, string>, stock: string | Record<string, string>, more: Record<string, string>, ending = 'ts') => {
    const files = (of: string | Record<string, string>) => (typeof of === 'string' ? { [`src/main.${ending}`]: of } : of)
    const parts = read({ ...service('orders', files(orders)), ...service('stock', files(stock)), ...more })
    return parts.filter((p) => p.kind === 'piece').map((p) => [p.name, p.code.map((c) => c.path).join(', '), parts.filter((o) => o.uses.includes(p.key)).map((o) => o.name).join(', ')])
  }
  const clock = "import { now } from '../../../packages/common/src/clock.ts'\n"
  const COMMON = { 'packages/common/src/clock.ts': 'export const now = 1' }
  const both = [['Common', 'packages/common', 'Orders, Stock']]

  test('a folder that two parts import is a piece, with the files that show it', () => {
    const parts = read({ ...service('orders', { 'src/main.ts': clock }), ...service('stock', { 'src/main.ts': 'x', 'src/deep/er.ts': "export * from '../../../../packages/common/src/clock.ts'" }), ...COMMON })
    expect(parts.find((p) => p.kind === 'piece')).toEqual({
      name: 'Common', key: 'common', kind: 'piece', line: null, code: [{ repository: REPOSITORY, path: 'packages/common' }], uses: [],
      seenIn: [`${REPOSITORY}//services/orders/src/main.ts`, `${REPOSITORY}//services/stock/src/deep/er.ts`],
    })
    expect(arrowsOf(parts)).toEqual(['Orders > Common: -', 'Stock > Common: -'])
  })
  test('what one part alone uses, nobody uses, or only a test uses is none', () => {
    expect(pieces(clock, 'x', COMMON)).toEqual([])
    expect(pieces('x', 'x', COMMON)).toEqual([])
    expect(pieces(clock, { 'test/clock.test.ts': clock }, COMMON)).toEqual([])
  })
  test('the ways in which code names a file by its path', () => {
    for (const line of [
      "import '../../../packages/common/src/clock.js'", "import('../../../packages/common/src/clock')", "const { now } = require(\"../../../packages/common/src/clock\")", "import type {\n  Clock,\n} from \"../../../packages/common/src/clock\"",
    ]) expect([line, pieces(line, clock, COMMON)]).toEqual([line, both])
    expect(pieces("import x from '../../../packages/common'", clock, { ...COMMON, 'packages/common/index.ts': 'x' })).toEqual(both)
    expect(pieces("require_relative '../../../packages/common/clock'", "require_relative('../../../packages/common/clock')", { 'packages/common/clock.rb': 'x' }, 'rb')).toEqual(both)
    expect(pieces("<?php require __DIR__ . '/../../../packages/common/clock.php';", "<?php require_once(__DIR__.'/../../../packages/common/clock.php');", { 'packages/common/clock.php': 'x' }, 'php')).toEqual(both)
    expect(pieces('from common.clock import now', 'import os\nimport common.clock', { 'common/clock.py': 'x', 'common/__init__.py': '' }, 'py')).toEqual([['Common', 'common', 'Orders, Stock']])
    expect(pieces('from common import now', 'from common.clock.now import x', { 'common/clock.py': 'x', 'common/__init__.py': '' }, 'py')).toEqual([['Common', 'common', 'Orders, Stock']])
  })
  test('a file that is not there, a path above the root, a remark and a library of others name nothing', () => {
    for (const line of ["import '../../../packages/common/src/gone.ts'", "import '../../../../../packages/common/src/clock.ts'", "// import '../../../packages/common/src/clock.ts'", "/* from '../../../packages/common/src/clock.ts' */", "import 'packages/common/src/clock.ts'"]) expect([line, pieces(line, clock, COMMON)]).toEqual([line, []])
    expect(pieces('from commons.clock import now', 'import common2', { 'common/clock.py': 'x' }, 'py')).toEqual([])
  })
  test('which folder it is: the outermost that is no part, holds more than others, and has a name of its own', () => {
    const shared = (file: string) => pieces(`import '../../../${file}'`, `import '../../../${file}'`, { [file]: 'x' })
    expect(shared('packages/common/src/a/b.ts')).toEqual(both)
    expect(shared('src/common/a/b.ts')).toEqual([['Common', 'src/common', 'Orders, Stock']])
    expect(shared('shared/src/a.ts')).toEqual([['Shared', 'shared', 'Orders, Stock']])
    expect(shared('lib/src/a.ts')).toEqual([['Lib', 'lib', 'Orders, Stock']])
    expect(shared('lib/a.ts')).toEqual([['Lib', 'lib', 'Orders, Stock']])
    // beside the services in their own folder
    expect(shared('services/kit/a.ts')).toEqual([['Kit', 'services/kit', 'Orders, Stock']])
    // files beside the parts, tools, migrations, tests, what others wrote
    for (const file of ['settings.ts', 'services/settings.ts', 'tools/seed/a.ts', 'packages/scripts/a.ts', 'db/migrations/a.ts', 'test/helpers/a.ts', 'vendor/kit/a.ts', 'packages/__generated__/a.ts']) expect([file, shared(file)]).toEqual([file, []])
  })
  test('two folders of one holder are two pieces, and a holder with code of its own is one', () => {
    const lines = "import '../../../libs/money/a.ts'\nimport '../../../libs/mail/b.ts'"
    const libs = { 'libs/money/a.ts': 'x', 'libs/mail/b.ts': 'x' }
    expect(pieces(lines, lines, libs).toSorted()).toEqual([['Mail', 'libs/mail', 'Orders, Stock'], ['Money', 'libs/money', 'Orders, Stock']])
    expect(pieces(lines, lines, { ...libs, 'libs/c.ts': 'x' })).toEqual([['Libs', 'libs', 'Orders, Stock']])
  })
  test('one with a build file is found by it and not twice, and code of a part is that part’s', () => {
    const uses = (name: string) => JSON.stringify({ name, scripts: { start: 'node src/main.ts' }, dependencies: { express: '5', '@acme/common': '*' } })
    expect(pieces({ 'src/main.ts': clock, 'package.json': uses('orders') }, { 'src/main.ts': clock, 'package.json': uses('stock') }, { ...COMMON, 'packages/common/package.json': '{"name":"@acme/common"}' })).toHaveLength(1)
    expect(pieces("import '../../stock/src/kit/a.ts'", { 'src/main.ts': "import './kit/a.ts'", 'src/kit/a.ts': 'x' }, {})).toEqual([])
  })
  test('one that is called like a part keeps a name of its own, and the part its code', () => {
    const line = "import '../../../packages/orders/src/a.ts'"
    const files = { ...service('orders', { 'src/main.ts': line }), ...service('stock', { 'src/main.ts': line }), 'packages/orders/src/a.ts': 'x' }
    expect(read(files).map((p) => [p.name, p.kind, p.code.map((c) => c.path)])).toEqual([['Orders', 'service', ['services/orders']], ['Stock', 'service', ['services/stock']], ['Shared orders', 'piece', ['packages/orders']]])
  })
  test('the same folder of two repositories is one piece with both places, as with a build file', () => {
    const one = (a: string, b: string) => ({ ...service(a, { 'src/main.ts': clock }), ...service(b, { 'src/main.ts': clock }), ...COMMON })
    const piece = readAll({ 'acme/shop': one('orders', 'stock'), 'acme/back': one('letters', 'bills') }).filter((p) => p.kind === 'piece')
    expect(piece.map((p) => [p.name, p.code.map((c) => c.repository)])).toEqual([['Common', ['acme/shop', 'acme/back']]])
  })
  test('of many, those that most parts use; a file of nothing but the word is read at once', () => {
    const names = Array.from({ length: 14 }, (_, i) => `kit${String.fromCharCode(97 + i)}`)
    const lines = (of: readonly string[]) => of.map((n) => `import '../../../packages/${n}/a.ts'`).join('\n')
    const files = { ...service('orders', { 'src/main.ts': lines(names) }), ...service('stock', { 'src/main.ts': lines(names) }), ...service('bills', { 'src/main.ts': lines(names.slice(-2)) }), ...Object.fromEntries(names.map((n) => [`packages/${n}/a.ts`, 'x'])) }
    const found = read(files).filter((p) => p.kind === 'piece').map((p) => p.name)
    expect(found).toHaveLength(10)
    expect(found).toEqual(expect.arrayContaining(['Kitm', 'Kitn']))
    const from = performance.now()
    expect(pieces('from ( '.repeat(18_000), `${'import '.repeat(18_000)}\n${"'../".repeat(1_000)}`, COMMON)).toEqual([])
    expect(performance.now() - from).toBeLessThan(2_000)
  })
})

describe('files that do not read', () => {
  test('are named, and the others are read', () => {
    const files = { ...SMALL_SHOP, 'services/shipping/package.json': '{"name": ', 'tools/compose.yaml': 'services: [\n', 'api/pyproject.toml': '= =', 'old/pom.xml': '<project><artifactId>x' }
    expect(brokenFiles(repositoryOf(files).texts)).toEqual(['api/pyproject.toml', 'old/pom.xml', 'services/shipping/package.json', 'tools/compose.yaml'])
    expect(read(files).map((p) => p.name)).toContain('Ordering')
  })
  test('a whole system, an empty file and a template of Helm have none', () => {
    expect(brokenFiles(repositoryOf(SMALL_SHOP).texts)).toEqual([])
    for (const [, make] of MADE_UP) for (const r of make().repositories) expect(brokenFiles(r.files.texts)).toEqual(r.name === 'acme/claims' ? ['k8s/broken.yaml'] : [])
    expect(brokenFiles(new Map([['package.json', ''], ['k8s/a.yaml', 'a: {{ .b }}'], ['compose.yaml', 'services: {}']]))).toEqual([])
  })
})

test('a site from before .NET Core is an application, and what it reads its data with is no part', () => {
  const site = { 'Shop.Web/Shop.Web.vbproj': '<Project ToolsVersion="15.0"><ItemGroup><ProjectReference Include="..\\Shop.Data\\Shop.Data.csproj" /></ItemGroup></Project>', 'Shop.Web/Web.config': '<configuration/>', 'Shop.Data/Shop.Data.csproj': '<Project Sdk="Microsoft.NET.Sdk"></Project>' }
  expect(read({ ...site, 'Shop.Web/Orders/Order.aspx': '' }).map((p) => [p.name, p.kind])).toEqual([['Shop web', 'application']])
  expect(read({ ...site, 'Shop.Web/Prices.asmx': '' }).map((p) => [p.name, p.kind])).toEqual([['Shop web', 'service']])
})
