/** Tests that send a request to a route count as tests of the code behind it (#1332): the graph has no link for them. */
import { describe, expect, it } from 'bun:test'
import type { ReachOfChange } from '@nexgile/code-graph'
import type { CodeReached } from '@nexgile/shared/protocol'
import { askedRoutes, withRouteTests, type RouteTestCalls } from '../route-tests.ts'

const start = (routes: Array<[string, number]>, testedBy: string[] = []): ReachOfChange['starts'][number] => ({ state: 'found', things: [], thingsTotal: 1, column: null, matches: [], matchesTotal: 0, direct: 1, total: 1, tests: testedBy.length, testedBy: testedBy.map(name => ({ file: 'tests/ItemTests.cs', name })), routes: routes.map(([name, steps]) => ({ name, steps })), risk: 'low', more: false })
const linked = (over: Partial<CodeReached>): CodeReached => ({ name: 'x', what: 'method', file: 'tests/ItemTests.cs', line: 3, start: 1, end: 5, how: 'calls', steps: 1, through: null, in: null, test: true, print: 'p', from: [0], ...over })
/** Who calls which route: `PUT /items/{p1}` → the tests. */
const calls = (tests: Record<string, Array<[file: string, line: number, routine: string | null]>>, isCut = false): RouteTestCalls => async (routes, testsOf) => ({
  calls: routes.slice(0, testsOf).flatMap((route, at) => (tests[`${route.method.toUpperCase()} ${route.path}`] ?? []).map(([file, line, routine]) => ({ route: at, file, line, routine }))),
  isCut,
})

describe('the routes of a graph as an API describes them', () => {
  const said = (name: string) => askedRoutes(name).map(route => `${route.method} ${route.path}${route.numbers ? ` (${route.numbers})` : ''}`)

  it('knows how the frameworks write a value', () => {
    expect(said('PUT /api/items/{id:int}')).toEqual(['put /api/items/{p2} (p2)'])
    expect(said('GET /items/{name:minlength(1)}/pic')).toEqual(['get /items/{p1}/pic'])
    expect(said('GET /users/:userId/orders/:id(\\d+)')).toEqual(['get /users/{p1}/orders/{p3}'])
    expect(said('POST /polls/<int:id>/')).toEqual(['post /polls/{p1} (p1)'])
    expect(said('GET /shop/[slug]')).toEqual(['get /shop/{p1}'])
    expect(said('GET /openapi/{name}.json')).toEqual(['get /openapi/{name}.json'])
    // a page has no method
    expect(said('/cart')).toEqual(['get /cart'])
  })

  it('takes a value that may be left out both ways, and every method where the route has none of its own', () => {
    expect(said('GET /items/type/{typeId}/brand/{brandId?}')).toEqual(['get /items/type/{p2}/brand/{p4}', 'get /items/type/{p2}/brand'])
    expect(said('GET /items/:id?')).toEqual(['get /items/{p1}', 'get /items'])
    expect(said('ANY /refunds')).toEqual(['get /refunds', 'post /refunds', 'put /refunds', 'patch /refunds', 'delete /refunds'])
  })

  it('asks for no mount of a router: tests of other services have addresses that end like it', async () => {
    for (const name of ['USE /v0', 'use /api/v1/:tenant']) expect(said(name)).toEqual([])
    expect(said('GET /user')).toEqual(['get /user'])
    // `app.use('/v0', router)` in the file that starts the service, and the settings of a test of the gateway: `http://agent-manager/v0`
    const settings = calls(Object.fromEntries(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => [`${method} /v0`, [['gateway/test/config.spec.ts', 27, 'config']]])))
    const found = await withRouteTests({ starts: [start([['USE /v0', 0]]), start([['USE /v0', 1], ['GET /status/live', 0]])], rows: [], otherRoutes: ['USE /v0'], more: false }, settings)
    expect(found.starts.map(one => one.tests)).toEqual([0, 0])
    expect(found.rows).toEqual([])
  })

  it('asks for none that takes every address', () => {
    for (const name of ['ANY /identity/{*any}', 'GET /files/*', 'GET /docs/[...slug]', 'GET /:path*', 'GET /', '^articles/(\\d+)$']) expect(said(name)).toEqual([])
  })
})

describe('tests that call a route', () => {
  it('count for the code behind it, once for each test, as near as the route is', async () => {
    const asked: string[] = []
    const found = await withRouteTests({ starts: [start([['PUT /items/{id:int}', 1], ['PUT /items', 2]]), start([['PUT /items', 3]]), start([])], rows: [], otherRoutes: ['PUT /items/all', 'ANY /{*rest}'], more: false }, async (routes, testsOf) => {
      asked.push(...routes.map((route, at) => (at < testsOf ? route.path : `not ${route.path}`)))
      return calls({ 'PUT /items/{p1}': [['tests/ItemTests.cs', 12, 'Updates'], ['tests/ItemTests.cs', 19, 'Updates']], 'PUT /items': [['tests/ItemTests.cs', 11, 'Updates'], ['tests/old.http', 2, null]] })(routes, testsOf)
    })
    // each route once, however many places it leads to; the others only so that their calls are not taken for these
    expect(asked).toEqual(['/items/{p1}', '/items', 'not /items/all'])
    expect(found.starts.map(one => one.tests)).toEqual([2, 2, 0])
    expect(found.rows.map(row => [row.name, row.what, row.file, row.line, row.steps, row.through, row.from, row.test])).toEqual([
      ['Updates', 'function', 'tests/ItemTests.cs', 12, 1, 'PUT /items/{id:int}', [0, 1], true],
      ['old.http', 'file', 'tests/old.http', 2, 2, 'PUT /items', [0, 1], true],
    ])
  })

  it('a test that the graph has a link for counts once, and as near as it is', async () => {
    // `Reads` is too far from the first start for the graph to count it there
    const rows = [linked({ name: 'Updates' }), linked({ name: 'Reads', steps: 3, how: 'uses', through: 'Shop', from: [1, 2] })]
    const found = await withRouteTests({ starts: [start([['GET /items', 1]], ['Updates']), start([], ['Reads']), start([['GET /items', 2]])], rows, otherRoutes: [], more: false }, calls({ 'GET /items': [['tests/ItemTests.cs', 3, 'Updates'], ['tests/ItemTests.cs', 9, 'Reads']] }))
    expect(found.starts.map(one => one.tests)).toEqual([2, 1, 2])
    expect(found.rows).toEqual([linked({ name: 'Updates', from: [0, 2] }), linked({ name: 'Reads', steps: 1, how: 'calls', through: 'GET /items', line: 9, from: [0, 1, 2] })])
    expect(rows[1]).toMatchObject({ steps: 3, from: [1, 2] })
  })

  it('nobody knows whether code with a route has a test when not every file was looked at', async () => {
    const starts = [start([['GET /items', 1]]), start([['GET /other', 1]]), start([]), start([['GET /other', 1]], ['Reads'])]
    const tests = async (callsOf: RouteTestCalls) => (await withRouteTests({ starts, rows: [], otherRoutes: [], more: false }, callsOf)).starts.map(one => one.tests)
    expect(await tests(calls({ 'GET /items': [['t.ts', 1, 'lists']] }, true))).toEqual([1, undefined, 0, 1])
    expect(await tests(async () => null)).toEqual([undefined, undefined, 0, 1])
    expect(await tests(async () => { throw new Error('gone') })).toEqual([undefined, undefined, 0, 1])
  })

  it('does not look where no route leads to the code', async () => {
    const nothing: RouteTestCalls = async () => { throw new Error('asked') }
    expect((await withRouteTests({ starts: [start([]), start([['ANY /{*rest}', 1]])], rows: [], otherRoutes: ['GET /items'], more: false }, nothing)).starts.map(one => one.tests)).toEqual([0, 0])
  })
})
