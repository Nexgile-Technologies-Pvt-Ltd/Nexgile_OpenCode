import { describe, expect, test } from 'bun:test'
import { API_CALL_LIMITS, fieldKey, findApiCalls, type ApiCalls, type ApiDescription } from '../index.ts'
import { ORDER_FIELDS, ORDERS_API, SERVICES } from './services.ts'

const inRepository = (files: Readonly<Record<string, string>>, api: ApiDescription = ORDERS_API, fields: readonly string[] = ORDER_FIELDS): Promise<ApiCalls> =>
  findApiCalls({ files: Object.keys(files), read: async path => files[path] ?? null }, api, fields)

const readBy = (got: ApiCalls, call: number) => got.calls[call]!.readers.map(r => got.readers[r]!)

describe('three made-up services', () => {
  test('both callers of a route are found, one through a configured address, and the service that offers it is none', async () => {
    const web = await inRepository(SERVICES['shop/web']!)
    const invoicing = await inRepository(SERVICES['shop/invoicing']!)
    const orders = await inRepository(SERVICES['shop/orders']!)
    expect(web.calls.map(({ readers: _, ...c }) => c)).toEqual([
      { route: 1, file: 'src/api/orders.ts', line: 2, routine: 'loadOrder', how: 'address', isSure: true, through: null, isTest: false },
      { route: 1, file: 'src/pages/OrderPage.test.tsx', line: 2, routine: null, how: 'address', isSure: true, through: null, isTest: true },
    ])
    expect(invoicing.calls.map(({ readers: _, ...c }) => c)).toEqual([
      {
        route: 1, file: 'src/main/java/shop/invoicing/OrdersGateway.java', line: 15, routine: 'load', how: 'configured', isSure: true,
        through: { key: 'services.orders.url', file: 'src/main/resources/application.yml', line: 5 }, isTest: false,
      },
    ])
    expect(orders.calls).toEqual([])
  })

  test('the caller that reads a field is told from the one that does not', async () => {
    const web = await inRepository(SERVICES['shop/web']!)
    const invoicing = await inRepository(SERVICES['shop/invoicing']!)
    const names = (got: ApiCalls) => [...new Set(readBy(got, 0).flatMap(f => f.names.map(n => n.name)))].sort()
    expect(names(web)).toEqual(['id', 'state'])
    expect(names(invoicing)).toEqual(['id', 'orderId', 'total'])
    // the gateway names the type, the type and the service that uses the gateway name the field
    expect(readBy(invoicing, 0).filter(f => f.names.some(n => n.name === 'total')).map(f => [f.file, f.names.find(n => n.name === 'total')!.line])).toEqual([
      ['src/main/java/shop/invoicing/OrderDto.java', 3],
      ['src/main/java/shop/invoicing/InvoiceService.java', 8],
    ])
  })

  test('no address, no value of a setting and no line of code is in an answer', async () => {
    for (const files of Object.values(SERVICES)) expect(JSON.stringify(await inRepository(files))).not.toMatch(/https?:|:8080|fetch|getForObject/)
  })
})

describe('the names of fields', () => {
  test.each([
    ['totalAmount', 'total_amount'],
    ['getTotalAmount', 'totalAmount'],
    ['TotalAmount', 'total-amount'],
    ['isPaid', 'paid'],
  ])('%s and %s are one', (a, b) => {
    expect(fieldKey(a)).toBe(fieldKey(b))
  })
  test('get, island and settings are words of their own', () => {
    expect([fieldKey('get'), fieldKey('island'), fieldKey('settings')]).toEqual(['get', 'island', 'settings'])
  })
})

describe('limits', () => {
  test('the calls past the limit are counted, the sure ones first', async () => {
    const lines = Array.from({ length: API_CALL_LIMITS.calls + 20 }, (_, i) => `await fetch('https://api.shop.test/v2/orders/${i + 1}')`)
    const got = await inRepository({ 'src/many.ts': lines.join('\n'), 'src/a.ts': "await fetch('/orders/7')" })
    expect(got.calls).toHaveLength(API_CALL_LIMITS.calls)
    expect(got.more).toBe(21)
    expect(got.calls.every(c => c.isSure)).toBe(true)
  })

  test('what was not read in time is said', async () => {
    let reads = 0
    const files = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`src/f${i}.ts`, "await fetch('https://api.shop.test/v2/orders/7')"]))
    const got = await findApiCalls({ files: Object.keys(files), read: async path => (reads++, files[path]!), isLate: () => reads > 20 }, ORDERS_API, [])
    expect(got.isCut).toBe(true)
  })

  test('files that hold anything are read to their end: odd quotes, brackets that never close, one long line', async () => {
    const odd = ["'", '"`${', '((((((((((', '/* never closed', '"""', "'''", '`${`${`${', '{'.repeat(5_000), `${'a+'.repeat(20_000)}b`, 'x="/orders/' + '\\'.repeat(999), '$({#{%{:<', '\u0000\u0001', '<a href="/orders/1">don\'t</a>']
    for (const ending of ['ts', 'py', 'java', 'cs', 'rb', 'php', 'sh', 'vb', 'go', 'html', 'yml', 'json', 'env', 'xml', 'sql', 'vue', 'lua', 'rs']) {
      const files = Object.fromEntries(odd.map((text, i) => [`src/f${i}.${ending}`, `${text}\n/orders/ getOrder( .getOrder(\n${text}`]))
      expect((await inRepository(files)).isCut).toBe(false)
    }
  })
})
