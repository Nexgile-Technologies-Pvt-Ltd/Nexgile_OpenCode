/**
 * DGN-1: what a run knows of a system before it writes: the names that people use, what goes over an arrow, and files that do not read.
 */
import { describe, expect, test } from 'bun:test'
import { CARRY_BYTES, CARRY_FILES, filesThatSpeak, thingOf, thingOfPath, withWords } from '../from-code/carries.ts'
import { brokenFiles } from '../from-code/containers.ts'
import { asOneSystem, filesToRead, findParts, partsOfRepository, type FoundPart } from '../from-code/find.ts'
import { asPeopleCallThem } from '../from-code/names.ts'
import { MADE_UP, repositoryOf } from './repositories.ts'
import { SHOP_SECRETS, SMALL_SHOP, SMALL_SHOP_ARROWS, SMALL_SHOP_PARTS } from './small-shop.ts'

const REPOSITORY = 'acme/summit'
/** As a run reads a repository: the build files, then the files that speak to others. */
function read(files: Record<string, string>, repository = REPOSITORY): FoundPart[] {
  const all = repositoryOf(files)
  const texts = (paths: readonly string[]) => new Map(paths.flatMap((p) => (all.texts.has(p) ? [[p, all.texts.get(p)!] as const] : [])))
  const found = findParts([{ name: repository, files: { paths: all.paths, texts: texts(filesToRead(all.paths)) } }])
  return asPeopleCallThem(withWords(repository, found, texts(filesThatSpeak(repository, all.paths, found))))
}
/** The same of several repositories, which are one system. */
function readAll(repositories: Record<string, Record<string, string>>): FoundPart[] {
  const all = Object.entries(repositories).map(([name, files]) => ({ name, files: repositoryOf(files) }))
  let parts = asOneSystem(all.flatMap((r) => partsOfRepository(r.name, r.files)))
  for (const { name, files } of all) parts = withWords(name, parts, new Map(filesThatSpeak(name, files.paths, parts).flatMap((p) => (files.texts.has(p) ? [[p, files.texts.get(p)!] as const] : []))))
  return asPeopleCallThem(parts)
}
const arrowsOf = (parts: readonly FoundPart[]) => {
  const names = new Map(parts.map((p) => [p.key, p.name]))
  return parts.flatMap((p) => p.uses.map((u) => `${p.name} > ${names.get(u)}: ${p.words?.find((w) => w.key === u)?.word ?? '-'}`)).sort()
}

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
      'Catalog > PostgreSQL: products, price lists', 'Ordering > Catalog: stock', 'Ordering > PostgreSQL: order lines, orders', 'Ordering > RabbitMQ: order placed', 'Storefront > Catalog: products, price lists', 'Storefront > Ordering: orders',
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
