/** IMP-4: a summary of a log as callers of a contract's routes, and what is refused of it. Every name here is made up. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { apiSurface } from '@nexgile/spec-model/contracts/surface'
import { ApiLogRefused, isWholeAddress, logColumns, personalColumns, readLogFile } from '../log-file.ts'
import { dayOrder, loggedRoute, prefixesOf, readCount, readDay, readLogRows, RouteTable } from '../log-rows.ts'

const API = `openapi: 3.1.0
info: {title: Orders, version: "2"}
servers: [{url: https://orders.example.test/shop/v2}]
paths:
  /orders: {get: {}, post: {}}
  /orders/export: {get: {}}
  /orders/{id}: {get: {}, delete: {}}
  /orders/{id}/lines/{line}: {get: {}}
`
const orders = apiSurface('checkout/api/orders.openapi.yaml', API)!
const csv = (...lines: string[]) => new TextEncoder().encode(`${lines.join('\n')}\n`)
const read = (lines: string[], given: Parameters<typeof readLogRows>[3] = {}, api = orders) => {
  const table = readLogFile(csv(...lines))
  return readLogRows(table, logColumns(table, {}), api, given)
}
const fault = (run: () => unknown): unknown => {
  try {
    run()
  } catch (err) {
    if (err instanceof ApiLogRefused) return { fault: err.fault, ...err.at }
    throw err
  }
  return null
}

describe('the columns of a log', () => {
  test.each([
    ['Kong', 'route,consumer,count,last_seen', { route: 'route', caller: 'consumer', calls: 'count', lastSeen: 'last_seen' }],
    ['Loki', '"method","path","client","c","last"', { method: 'method', route: 'path', caller: 'client', calls: 'c', lastSeen: 'last' }],
    ['CloudWatch', 'httpMethod,resourcePath,apiKeyName,requests,maxTime', { method: 'httpMethod', route: 'resourcePath', caller: 'apiKeyName', calls: 'requests', lastSeen: 'maxTime' }],
    ['Azure', 'Operation;Subscription name;Total calls;Last call', { route: 'Operation', caller: 'Subscription name', calls: 'Total calls', lastSeen: 'Last call' }],
    ['a table of its own', 'What,Who,When', {}],
    ['API Gateway', 'resourcePath,httpMethod,apiKeyId,calls,last_seen', { method: 'httpMethod', route: 'resourcePath', caller: 'apiKeyId', calls: 'calls', lastSeen: 'last_seen' }],
  ])('%s', (_, heading, want) => {
    const sign = heading.includes(';') ? ';' : ','
    expect(logColumns(readLogFile(csv(heading, heading.split(sign).map(() => 'x').join(sign))), {})).toEqual(want)
  })

  test('the table that the guide for administrators shows is read as it stands there', () => {
    const guide = readFileSync(join(import.meta.dir, '../../../../../../docs/specs/export-api-logs.md'), 'utf8').replace(/\r\n/g, '\n')
    const table = readLogFile(new TextEncoder().encode(/^```\n(method,route.+?)^```/ms.exec(guide)![1]))
    const columns = logColumns(table, {})
    expect(columns).toEqual({ route: 'route', method: 'method', caller: 'caller', calls: 'calls', lastSeen: 'last_seen' })
    expect(personalColumns(table, columns)).toEqual([])
    expect(readLogRows(table, columns, orders, {}).counts).toMatchObject({ rows: 3, matched: 3, leftOut: 0, callers: 2 })
  })

  test('a heading that nobody knows is the route\'s when it is the one column of addresses', () => {
    const columns = (text: string) => logColumns(readLogFile(csv(...text.split('\n'))), {})
    expect(columns('Called path;Application;Last call\n/orders/1;Shop;2026-12-01\nGET /orders/2;Till;2026-12-02').route).toBe('Called path')
    expect(columns('Called path;Application;Last call\n/orders/1;Shop;2026-12-01\nunknown;Till;2026-12-02').route).toBeUndefined()
    expect(columns('Called;Came from;Application\n/orders/1;/cart;Shop').route).toBeUndefined()
  })

  test('chosen ones count by their headings, whatever the case; one that is not there, or is chosen twice, is named', () => {
    const table = readLogFile(csv('What,Who,When', 'x,y,z'))
    expect(logColumns(table, { route: 'what', caller: 'WHO', lastSeen: ' When' })).toEqual({ route: 'What', caller: 'Who', lastSeen: 'When' })
    expect(fault(() => logColumns(table, { route: 'Path' }))).toEqual({ fault: 'column_unknown', column: 'Path' })
    expect(fault(() => logColumns(table, { route: 'What', caller: 'what' }))).toEqual({ fault: 'column_twice', column: 'What' })
  })

  test('a file that is no table says why', () => {
    expect(fault(() => readLogFile(csv('')))).toMatchObject({ fault: 'empty' })
    expect(fault(() => readLogFile(csv('route,caller')))).toMatchObject({ fault: 'no_rows' })
    expect(fault(() => readLogFile(csv('just one', 'column')))).toMatchObject({ fault: 'one_column' })
    expect(fault(() => readLogFile(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0])))).toMatchObject({ fault: 'old_excel' })
    expect(fault(() => readLogFile(csv('a,b', 'x,y'), 'Sheet1'))).toMatchObject({ fault: 'sheet_unknown' })
    expect(fault(() => readLogFile(csv(Array.from({ length: 51 }, (_, i) => `c${i}`).join(','), Array.from({ length: 51 }, () => 'x').join(','))))).toMatchObject({ fault: 'too_many_columns', count: 51, max: 50 })
    expect(fault(() => readLogFile(csv('a,b', ...Array.from({ length: 50_001 }, () => 'x,y'))))).toMatchObject({ fault: 'too_many_rows' })
  })
})

describe('what may not be in the file', () => {
  const found = (heading: string, ...rows: string[]) => {
    const table = readLogFile(csv(heading, ...rows))
    return personalColumns(table, logColumns(table, {}))
  }
  const H = 'route,consumer,count,last_seen'
  const R = '/orders,Warehouse sync,12,2026-12-01'

  test('a column of user names, whatever it is called, is named; so are other columns about people', () => {
    for (const name of ['user_name', 'Username', 'userId', 'User ID', 'remote_user', 'users', 'login', 'Principal ID', 'sub', 'Employee No', 'Benutzername', 'account name', 'endUser']) expect(found(`${H},${name}`, `${R},jdoe`)).toEqual([{ column: name, kind: 'person' }])
    expect(found(`${H},Surname`, `${R},Lindqvist`)).toEqual([{ column: 'Surname', kind: 'person' }])
    expect(found(`${H},Contact`, `${R},Mara Lindqvist`)).toEqual([{ column: 'Contact', kind: 'person' }])
    expect(found(`${H},E-Mail`, `${R},mara@example.test`)).toEqual([{ column: 'E-Mail', kind: 'email' }])
    expect(found(`${H},Phone`, `${R},+49 30 901820`)).toEqual([{ column: 'Phone', kind: 'phone' }])
    // the values count as well as the heading, also where the same two people stand in every row
    expect(found(`${H},Who`, ...Array.from({ length: 10 }, (_, i) => `${R},${i % 2 ? 'mara' : 'omar'}@example.test`))).toEqual([{ column: 'Who', kind: 'email' }])
    expect(found(`${H},Who`, `${R},night batch`, `${R},mara@example.test`, `${R},`)).toEqual([{ column: 'Who', kind: 'email' }])
  })

  test('a whole network address is refused, a range is a caller', () => {
    for (const address of ['203.0.113.7', '10.1.2.3', '203.0.113.7:4431', '203.0.113.7/32', '2001:db8::7', '[2001:db8::7]:443', '::1']) {
      expect(isWholeAddress(address)).toBe(true)
      expect(found(H, R, `/orders,${address},3,2026-12-02`)).toEqual([{ column: 'consumer', kind: 'ip_address' }])
    }
    for (const range of ['203.0.113.0/24', '203.0.113.*', '2001:db8::/48', 'v1.2.3', '1.2.3', 'orders:read', '999.1.1.1']) expect(isWholeAddress(range)).toBe(false)
    expect(found(H, R, '/orders,203.0.113.0/24,3,2026-12-02')).toEqual([])
  })

  test('one person among the callers is enough, and so are keys instead of their names', () => {
    expect(found(H, R, '/orders,mara@example.test,3,2026-12-02')).toEqual([{ column: 'consumer', kind: 'email' }])
    for (const phone of ['+49 170 1234567', '+441632960961']) expect(found(H, R, `/orders,${phone},3,2026-12-02`)).toEqual([{ column: 'consumer', kind: 'phone' }])
    expect(found('route,api_key,count,last_seen', '/orders,9f2c1ab47de0418c9b13a7e55c02d1f8,3,2026-12-02')).toEqual([{ column: 'api_key', kind: 'secret' }])
    expect(found(H, `/orders,${['gh', 'p_'].join('')}${'a1B2'.repeat(9)},3,2026-12-02`)).toEqual([{ column: 'consumer', kind: 'secret' }])
    expect(found(`${H},Authorization`, `${R},Basic`)).toEqual([{ column: 'Authorization', kind: 'secret' }])
  })

  test('names of clients and keys, their ids, numbers and days are taken, and an empty column says nothing', () => {
    expect(found('Client name,path,requests,last seen,region,user_name', 'Warehouse sync,/orders,12,2026-12-01,eu,', 'Partner Portal,/orders,7,2026-12-01,eu,')).toEqual([])
    expect(found(H, '/orders,+1 partner,3,2026-12-02', '/orders,2026-12,3,2026-12-02')).toEqual([])
    expect(found(H, '/orders,0191f3a0-7a6e-7c3b-9d2e-3b1f0c5a7e42,3,2026-12-02')).toEqual([])
    expect(found('route,key name,count,last_seen', '/orders,erp-key-2,1204331,2026-12-02T10:11:12Z')).toEqual([])
  })

  test('an address under a heading that nobody knows for a route is no key', () => {
    for (const path of ['/magma/v1/lte/coral_net1/subscribers/4711/state', 'shop/v2/customers/4711/orders/0815-22']) {
      expect(found('Pfad,Anwendung,Anzahl,Tag', `${path},billing,3,2026-12-02`)).toEqual([])
    }
    const key = '9f2c1ab47de0418c9b13a7e55c02d1f8' // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(found('Pfad,Anwendung,Anzahl,Tag', `/orders,${key},3,2026-12-02`)).toEqual([{ column: 'Anwendung', kind: 'secret' }])
    expect(found('Pfad,Anwendung,Anzahl,Tag', `/orders,${key.slice(0, 20)}/${key}=,3,2026-12-02`)).toEqual([{ column: 'Anwendung', kind: 'secret' }])
  })

  test('the numbers of a mobile network are accounts of people', () => {
    for (const heading of ['IMSI', 'msisdn', 'Subscriber ID', 'subscriber', 'subscriberNumber']) {
      expect(found(`route,${heading},count,last_seen`, '/orders,001010000000001,3,2026-12-02')).toEqual([{ column: heading, kind: 'person' }])
    }
    expect(found('route,subscription name,count,last_seen', '/orders,Warehouse,3,2026-12-02')).toEqual([])
  })
})

describe('days and numbers', () => {
  test.each([
    ['2026-12-23', '2026-12-23'],
    ['2026-12-23T23:59:59.123Z', '2026-12-23'],
    ['2026/12/3 08:00', '2026-12-03'],
    ['23.12.2026 08:00', '2026-12-23'],
    ['23/Dec/2026:16:00:00 +0000', '2026-12-23'],
    ['Wed, 23 Dec 2026 16:00:00 GMT', '2026-12-23'],
    ['December 23, 2026', '2026-12-23'],
    ['1798041600', '2026-12-23'],
    ['1798041600000', '2026-12-23'],
    ['3/4/26', '2026-04-03'],
    ['31/02/2026', null],
    ['2026-13-01', null],
    ['1999-01-01', null],
    ['yesterday', null],
    ['', null],
  ])('%s is %s', (text, want) => expect(readDay(text, 'day_first')).toBe(want))

  test('the day and the month are told apart by the other rows, or not at all', () => {
    expect(dayOrder(['03/04/2026', '23/04/2026'])).toBe('day_first')
    expect(dayOrder(['03/04/2026', '04/23/2026'])).toBe('month_first')
    expect(dayOrder(['03/04/2026', '05/05/2026'])).toBe('ambiguous')
    expect(dayOrder(['05/05/2026', '2026-01-02', 'x'])).toBe('clear')
    expect(readDay('03/04/2026', 'month_first')).toBe('2026-03-04')
  })

  test('numbers with separators of either kind', () => {
    expect(['1204331', '1,204,331', '1.204.331', '1 204 331', "1'204'331", '1.2e6', '12.0', '12,5', '0', '-3', 'many', ''].map(readCount)).toEqual([1204331, 1204331, 1204331, 1204331, 1204331, 1_200_000, 12, 13, 0, null, null, null])
  })
})

describe('routes of a log', () => {
  const table = new RouteTable(orders.routes)
  const match = (cell: string, method?: string) => prefixesOf(orders.servers, undefined).map((p) => (loggedRoute(cell, method) ? table.match(loggedRoute(cell, method)!, p.length) : null)).find((r) => r !== null) ?? null
  test.each([
    ['GET /orders/{orderId}', undefined, 'GET /orders/{}'],
    ['/orders/:id', 'get', 'GET /orders/{}'],
    ['/orders/<int:id>', 'DELETE', 'DELETE /orders/{}'],
    ['GET /shop/v2/orders/8157?expand=lines HTTP/1.1', undefined, 'GET /orders/{}'],
    ['https://orders.example.test/shop/v2/orders/8157/lines/3/', 'GET', 'GET /orders/{}/lines/{}'],
    // a word of the contract is more than its parameter
    ['/orders/export', 'GET', 'GET /orders/export'],
    ['/orders/{id}', 'POST', null],
    ['/orders/a/b', 'GET', null],
    // no method: only where the path has one route
    ['/orders/export', undefined, null],
    ['/orders/1/lines/2', undefined, 'GET /orders/{}/lines/{}'],
    ['-', 'GET', null],
  ])('%s (%s) is %s', (cell, method, want) => expect(match(cell, method)).toBe(want))

  // ASP.NET answers `catalogBrands` and `catalogbrands` alike: a call left out would make the route look as if nobody called it
  test('an address in other capitals is the same route, unless one is written exactly so', () => {
    const catalog = apiSurface('a/api/c.yaml', `openapi: 3.0.1
info: {title: Catalog, version: "1"}
servers: [{url: https://shop.example.test/Shop/V2}]
paths:
  /api/Catalog/items: {get: {}}
  /api/Catalog/items/by: {get: {}}
  /api/Catalog/items/{id}: {get: {parameters: [{name: id, in: path, schema: {type: integer}}]}}
  /api/Catalog/items/{id}/pic: {get: {parameters: [{name: id, in: path, schema: {type: integer}}]}}
  /api/Tags/{name}: {get: {}}
  /api/tags/Top: {get: {}}
`)!
    const routes = new RouteTable(catalog.routes)
    const key = (cell: string) => prefixesOf(catalog.servers, undefined).filter((p) => p.length === 0 || /shop/i.test(cell)).map((p) => routes.match(loggedRoute(cell, 'GET')!, p.length)).find((r) => r !== null) ?? null
    expect(key('/api/catalog/Items')).toBe('GET /api/Catalog/items')
    expect(key('/API/CATALOG/ITEMS/17/PIC')).toBe('GET /api/Catalog/items/{}/pic')
    // `By` is no number: it is the word of the other route
    expect(key('/api/Catalog/items/By')).toBe('GET /api/Catalog/items/by')
    expect(key('/api/catalog/items/{ID}')).toBe('GET /api/Catalog/items/{}')
    // a number that somebody replaced by a word of their own is still the only route left
    expect(key('/api/Catalog/items/XXXX')).toBe('GET /api/Catalog/items/{}')
    // a parameter that takes any text, with its words as they are written, wins over a word in other capitals
    expect(key('/api/Tags/top')).toBe('GET /api/Tags/{}')
    expect(key('/api/tags/Top')).toBe('GET /api/tags/Top')
    const got = read(['route,method,consumer,last_seen', '/shop/v2/api/catalog/items,GET,Shop,2026-12-01', '/Shop/V2/api/Catalog/items,GET,Shop,2026-12-02', '/api/catalog/brands,GET,Shop,2026-12-02'], {}, catalog)
    expect(got.callers).toEqual([{ route: 'GET /api/Catalog/items', caller: 'Shop', calls: null, lastSeen: '2026-12-02' }])
    expect(got.unmatched).toEqual([{ route: 'GET /api/catalog/brands', rows: 1 }])
  })

  test('the channels of an AsyncAPI contract by their address', () => {
    const events = apiSurface('a/api/e.yaml', 'asyncapi: 2.6.0\ninfo: {title: E, version: "1"}\nchannels: {"orders.{shop}.created": {subscribe: {message: {payload: {type: object}}}}}\n')!
    const got = read(['route,consumer,last_seen', 'orders.berlin.created,Mailer,2026-12-01', 'sends orders.{shop}.created,Search,2026-12-02', 'orders.created,Mailer,2026-12-02'], {}, events)
    expect(got.callers).toEqual([
      { route: 'sends orders.{}.created', caller: 'Mailer', calls: null, lastSeen: '2026-12-01' },
      { route: 'sends orders.{}.created', caller: 'Search', calls: null, lastSeen: '2026-12-02' },
    ])
    expect(got.unmatched).toEqual([{ route: 'orders.created', rows: 1 }])
  })
})

describe('the rows of a log', () => {
  test('rows of one caller and route add up, with the last of their days', () => {
    const got = read(['route,method,consumer,count,last_seen', '/orders/1,GET,Shop,"1,200",2026-11-30', '/orders/2,GET,Shop,5,2026-12-02', '/orders/3,GET,  ERP   sync ,x,2026-12-01', '/orders,GET,Shop,1,2026-12-01', ',GET,Shop,1,2026-12-01', '/orders,GET,,1,2026-12-01', '/orders,GET,Shop,1,soon'])
    expect(got.callers).toEqual([
      { route: 'GET /orders', caller: 'Shop', calls: 1, lastSeen: '2026-12-01' },
      { route: 'GET /orders/{}', caller: 'ERP sync', calls: null, lastSeen: '2026-12-01' },
      { route: 'GET /orders/{}', caller: 'Shop', calls: 1205, lastSeen: '2026-12-02' },
    ])
    expect(got).toMatchObject({ counts: { rows: 7, matched: 4, unmatched: 0, leftOut: 3, routes: 2, callers: 2 }, days: { first: '2026-11-30', last: '2026-12-02', order: 'clear' }, prefix: null })
  })

  test('what no route fits is counted and shown without its values', () => {
    const got = read(['route,method,consumer,last_seen', '/carts/8157/items,GET,Shop,2026-12-01', '/carts/9/items,GET,Shop,2026-12-01', '/people/mara@example.test,GET,Shop,2026-12-01', '/orders,PUT,Shop,2026-12-01', '/orders,GET,Shop,2026-12-01'])
    expect(got.counts).toMatchObject({ matched: 1, unmatched: 4 })
    expect(got.unmatched).toEqual([{ route: 'GET /carts/{…}/items', rows: 2 }, { route: 'GET /people/{…}', rows: 1 }, { route: 'PUT /orders', rows: 1 }])
  })

  test('what a gateway puts in front is found when most rows have it, or given', () => {
    const rows = ['route,method,consumer,last_seen', ...['orders', 'orders/7', 'orders/export'].map((r) => `/edge/eu/${r},GET,Shop,2026-12-01`), '/health,GET,Probe,2026-12-01']
    expect(read(rows)).toMatchObject({ prefix: '/edge/eu', counts: { matched: 3, unmatched: 1 } })
    expect(read(rows, { prefix: '/edge/eu/' })).toMatchObject({ prefix: '/edge/eu/', counts: { matched: 3 } })
    expect(read(rows, { prefix: '/other' })).toMatchObject({ prefix: '/other', counts: { matched: 0 } })
  })

  test('a number in the address of the API itself, which the query of an export replaced as well, still is the route', () => {
    const rows = ['method,route,caller,calls,last_seen', 'GET,/api/{id}/lamps/{id},Shop,2,2026-12-01', 'GET,/api/2/lamps/47,Shop,1,2026-12-02', 'GET,/api/{id}/lamps/export,Shop,1,2026-12-02', 'GET,/api/{id}/chairs,Shop,1,2026-12-02']
    const inPaths = apiSurface('lamps.yaml', 'openapi: 3.1.0\ninfo: {title: Lamps, version: "2"}\npaths:\n  /api/2/lamps/{id}: {get: {}}\n  /api/2/lamps/export: {get: {}}\n')!
    const inServer = apiSurface('lamps.yaml', 'openapi: 3.1.0\ninfo: {title: Lamps, version: "2"}\nservers: [{url: https://lamps.example.test/api/2}]\npaths:\n  /lamps/{id}: {get: {}}\n  /lamps/export: {get: {}}\n')!
    for (const [api, start] of [[inPaths, '/api/2'], [inServer, '']] as const) {
      const got = read(rows, {}, api)
      expect(got.counts).toMatchObject({ rows: 4, matched: 3, unmatched: 1 })
      expect(got.callers).toEqual([
        { route: `GET ${start}/lamps/export`, caller: 'Shop', calls: 1, lastSeen: '2026-12-02' },
        { route: `GET ${start}/lamps/{}`, caller: 'Shop', calls: 3, lastSeen: '2026-12-02' },
      ])
    }
  })

  test('more pairs of a route and a caller than are kept are refused', () => {
    const rows = Array.from({ length: 5_001 }, (_, i) => `/orders,GET,client ${i},2026-12-01`)
    expect(fault(() => read(['route,method,consumer,last_seen', ...rows]))).toEqual({ fault: 'too_many_callers', count: 5_001, max: 5_000 })
  })

  test('50,000 rows of addresses are read within a few seconds', () => {
    const rows = Array.from({ length: 50_000 }, (_, i) => `/shop/v2/orders/${i},GET,client ${i % 40},2026-12-${String((i % 28) + 1).padStart(2, '0')}`)
    const started = performance.now()
    expect(read(['route,method,consumer,last_seen', ...rows]).counts).toMatchObject({ rows: 50_000, matched: 50_000, callers: 40 })
    expect(performance.now() - started).toBeLessThan(10_000)
  })
})
