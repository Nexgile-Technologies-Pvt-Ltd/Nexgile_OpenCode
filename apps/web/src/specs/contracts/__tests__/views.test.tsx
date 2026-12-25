/**
 * What the contract pages show (DSI-1), rendered with the real English strings: the reading view of a file of the
 * worker (routes, channels, one route with its inputs, outputs and example), the states before it and without it, and
 * the comparison with its breaking changes, its notes and new routes, or the sentence said instead. Names and examples
 * of the file are text, never markup.
 */
import { describe, expect, test } from 'bun:test'
import type { ContractComparisonResult, SpecContract } from '@nexgile/platform-client'
import type { ContractOutline, ContractRouteDetails } from '@nexgile/spec-model/contracts/view'
import { compareContracts } from '@nexgile/spec-model/contracts/compare'
import { ASYNCAPI_PAIRS, OPENAPI_PAIRS } from '../../../../../../packages/spec-model/src/contracts/__tests__/pairs'
import { en, render, textOf } from '../../__tests__/fixtures'
import { baseTextOf, Comparison, ContractChanges, firstBase } from '../ContractChanges'
import { ContractReading, ContractRouteBody, ROUTES_SHOWN, type OutlineState } from '../ContractReading'
import { runContractTask } from '../contract-tasks'
import { changePlace, changeText } from '../model'
import type { ContractClient } from '../worker-client'

const EVIL = '<img src=x onerror=alert(1)>'
const API = `openapi: 3.1.0
info: { title: "Orders ${EVIL}", version: "2.4", description: Everything about orders. }
servers: [{ url: "https://api.example.test" }]
paths:
  /orders/{id}:
    get:
      tags: [Orders]
      summary: Read an order
      x-requirements: ["1.2"]
      deprecated: true
      parameters:
        - { name: id, in: path, required: true, schema: { type: string } }
      responses:
        "200":
          description: The order
          content:
            application/json:
              schema: { $ref: "#/components/schemas/Order" }
  /health:
    get:
      responses:
        "204": { description: It runs }
components:
  schemas:
    Order:
      type: object
      required: [id]
      properties:
        id: { type: string, description: "${EVIL}" }
        state: { type: string, enum: [open, paid] }
        items: { type: array, items: { type: object, properties: { price: { type: number } } } }
`
const EVENTS = `asyncapi: 3.0.0
info: { title: Order events, version: "1" }
channels:
  created: { address: orders.created, messages: { created: { payload: { type: object, properties: { id: { type: string } } } } } }
operations:
  onCreated: { action: send, channel: { $ref: "#/channels/created" } }
`
const PATH = 'orders/api/orders.yaml'
const AT = '2026-12-22T10:00:00.000Z'
const texts = (text: string) => ({ path: PATH, text, others: [] })
const ready = (text: string): OutlineState => ({ status: 'ready', texts: texts(text), outline: (runContractTask({ task: 'outline', ...texts(text) }) as { outline: ContractOutline }).outline })
const client: ContractClient = { run: async (task) => runContractTask(task) as never, dispose() {} }
const noop = () => undefined
const reading = (state: OutlineState) => render(<ContractReading state={state} client={client} requirementsHref="/o/acme/specs/NEX/s/orders/requirements" onRetry={noop} onShowLine={noop} />)
const routeOf = (text: string, route: string) => textOf(render(<ContractRouteBody details={runContractTask({ task: 'route', route, ...texts(text) }) as ContractRouteDetails} />))

describe('the reading view', () => {
  test('the title, the version, the servers and the routes by group, each closed', () => {
    const html = reading(ready(API))
    const text = textOf(html)
    expect(text).toContain(`Orders ${EVIL}`)
    expect(html).not.toContain('<img')
    expect(text).toContain('2.4')
    expect(text).toContain('Everything about orders.')
    expect(text).toContain('https://api.example.test')
    expect([...html.matchAll(/data-contract-route="([^"]+)"/g)].map((m) => m[1])).toEqual(['GET /orders/{id}', 'GET /health'])
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(2)
    // deprecated is a word, not only a line through the path
    expect(text.toLowerCase()).toContain('deprecated')
    expect(html).toContain('data-contract-count="2"')
  })

  test('the route that the address names is open, also far down in a long file; a name that is not there opens none', () => {
    const at = (state: OutlineState, name: string) => render(<ContractReading state={state} client={client} part={{ kind: 'route', name, turn: 0 }} requirementsHref={null} onRetry={noop} onShowLine={noop} />)
    const openOnes = (html: string) => [...html.matchAll(/data-contract-route="([^"]+)"><button[^>]*aria-expanded="true"/g)].map((m) => m[1])
    expect(openOnes(at(ready(API), 'GET /health'))).toEqual(['GET /health'])
    expect(openOnes(at(ready(API), 'GET /gone'))).toEqual([])
    const long = `openapi: 3.1.0\ninfo: { title: Long, version: "1" }\npaths:\n${Array.from({ length: ROUTES_SHOWN + 60 }, (_, i) => `  /p${i}: { get: { responses: { "200": { description: ok } } } }`).join('\n')}\n`
    const html = at(ready(long), `GET /p${ROUTES_SHOWN + 49}`)
    expect(openOnes(html)).toEqual([`GET /p${ROUTES_SHOWN + 49}`])
    expect(html.match(/data-contract-route="/g)).toHaveLength(ROUTES_SHOWN + 50)
  })

  test('a component is found where the text has it now', () => {
    const place = (component: string, text = API) => runContractTask({ task: 'component', component, text }) as number | null
    expect(API.slice(place('schemas/Order')!)).toStartWith('    Order:\n      type: object')
    expect(place('responses/Order')).toBeNull()
    expect(place('schemas/Order', 'paths: [')).toBeNull()
  })

  test('one route: what goes in, what comes out, the fields by name for who hears them, an example', () => {
    const html = render(<ContractRouteBody details={runContractTask({ task: 'route', route: 'GET /orders/{id}', ...texts(API) }) as ContractRouteDetails} />)
    expect(html).toContain('data-contract-input="id"')
    expect(html).toContain('data-contract-output="200"')
    expect(html).toContain('data-contract-row="items[].price"')
    expect(html).toContain('data-contract-example')
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain('open, paid')
    expect(routeOf(API, 'GET /health')).toContain('It runs')
  })

  test('what the file says about a route is Markdown: lists, code and links are drawn, and nothing of it is cut away', () => {
    const file = `openapi: 3.1.0
info: { title: Things, version: "1", description: "See [the guide](https://docs.example.test/guide)." }
paths:
  /things:
    get:
      parameters:
        - name: fields
          in: query
          schema: { type: string }
          description: |-
            Fields to return.

            #### Selectable fields

            * \`thingId\`
            * \`attributes\`

            ${'More words about it. '.repeat(120)}The last word.
      responses:
        "200":
          description: "A list, _sorted_ by **id**. [Run](javascript:alert(1))"
`
    const outline = reading(ready(file))
    expect(outline).toContain('href="https://docs.example.test/guide"')
    const html = render(<ContractRouteBody details={runContractTask({ task: 'route', route: 'GET /things', ...texts(file) }) as ContractRouteDetails} />)
    expect(html).toContain('role="heading"')
    expect(html.match(/<li>/g)).toHaveLength(2)
    expect(textOf(html)).toContain('The last word.')
    expect(textOf(html)).not.toMatch(/####|\*|`/)
    expect(html).toContain('<strong>id</strong>')
    expect(html).not.toContain('javascript:')
  })

  test('events: channels it sends on', () => {
    const html = reading(ready(EVENTS))
    expect(html).toContain('data-contract-reading="asyncapi"')
    expect(textOf(html)).toContain('orders.created')
    const { routes } = (ready(EVENTS) as { outline: ContractOutline }).outline
    expect(routeOf(EVENTS, routes[0]!.id)).toContain('id')
  })

  test('only the first 200 routes are drawn, and the number of all of them is said', () => {
    const many = `openapi: 3.1.0\ninfo: { title: Big, version: "1" }\npaths:\n${Array.from({ length: ROUTES_SHOWN + 30 }, (_, i) => `  /r${i}: { get: { responses: { "204": { description: ok } } } }`).join('\n')}\n`
    const html = reading(ready(many))
    expect(html.match(/data-contract-route="/g)).toHaveLength(ROUTES_SHOWN)
    expect(html).toContain(`data-contract-count="${ROUTES_SHOWN + 30}"`)
    expect(textOf(html)).toContain('30 more')
  })

  test('without routes, while it is read, for a text that is no contract and after a failure', () => {
    expect(reading(ready('openapi: 3.1.0\ninfo: { title: None, version: "1" }\npaths: {}\n'))).toContain('data-contract-no-routes')
    for (const status of ['loading', 'unreadable', 'failed'] as const) expect(textOf(reading({ status }))).not.toContain('specs.')
    expect(reading({ status: 'failed' })).toContain('<button')
  })
})

describe('the comparison', () => {
  const comparison = (before: string, after: string, extra: Partial<ContractComparisonResult> = {}): ContractComparisonResult => {
    const compared = compareContracts({ path: PATH, text: before, others: new Map() }, { path: PATH, text: after, others: new Map() })
    if (!compared.ok) throw new Error(compared.failure)
    const changes = [...compared.breaking, ...compared.notes].map((change) => ({ ...change, place: '' }) as ContractComparisonResult['changes'][number])
    return { documentId: 'd', revision: 4, state: 'compared', base: null, ...compared.counts, changes, omitted: compared.omitted, complete: compared.complete, routes: compared.routes, callers: null, plan: null, ...extra }
  }

  test('the breaking changes first, each with its sentence, its route and its line; then the notes and the new routes', () => {
    const after = API.replace('state: { type: string', 'status: { type: string').replace('  /health:', '  /orders:\n    get:\n      responses:\n        "200": { description: All of them }\n  /health:')
    const result = comparison(API, after)
    expect(result.breaking).toBeGreaterThan(0)
    const html = render(<Comparison result={result} onShowLine={noop} />)
    const text = textOf(html)
    expect(html).toContain(`data-contract-breaking="${result.breaking}"`)
    expect(text).toContain(`${result.breaking} breaking change`)
    expect(html.indexOf('data-contract-change-group="breaking"')).toBeLessThan(html.indexOf('data-contract-change-group="added"'))
    expect(text).toContain('GET /orders/{id}')
    expect(text).toContain('GET /orders')
    expect(html).toMatch(/data-contract-line="\d+"/)
    // without the text beside it (the approval), no line to go to
    expect(render(<Comparison result={result} />)).not.toContain('data-contract-line=')
  })

  test('the releases that hold the contract are offered as a base, and the outcome names the one compared with', () => {
    const contract = { id: 'd', specId: 's', projectId: 'p', name: 'orders.yaml', format: 'openapi', revision: 4, sizeBytes: 1, lock: 'none', repository: null, approved: null, createdAt: AT, updatedAt: AT, releases: [{ id: 'r1', name: 'June <b>2</b>', at: AT }] } as unknown as SpecContract
    const never = { call: () => new Promise(() => undefined) } as never
    const off = { callersOn: false, mayPlan: true, callersHref: '/callers' }
    // IMP-4: what clients have now is a base only where callers are known
    const bases = (callersOn: boolean) => render(<ContractChanges client={never} orgId="o" contract={contract} {...off} callersOn={callersOn} onShowLine={noop} onChooseFile={null} />)
    expect(bases(false)).not.toContain('value="last"')
    expect(bases(true)).toMatch(/<option value="last" selected=""/)
    const html = render(<ContractChanges client={never} orgId="o" contract={contract} {...off} onShowLine={noop} onChooseFile={null} />)
    expect(html).toContain(`<optgroup label="${en('specs.contracts.compare.releases')}">`)
    expect(html).toContain('value="release:r1"')
    expect(html).not.toContain('<b>2</b>')
    expect(render(<ContractChanges client={never} orgId="o" contract={{ ...contract, releases: [] }} {...off} onShowLine={noop} onChooseFile={null} />)).not.toContain(en('specs.contracts.compare.releases'))
    const base = { kind: 'release', versionId: 'v', versionKind: 'baseline', versionName: null, revision: 3, at: AT, release: { id: 'r1', name: 'June 2' }, repository: null } as const
    const said = textOf(render(<Comparison result={comparison(API, API, { base })} />))
    expect(said).toContain('Compared with the release "June 2", frozen on ')
    expect(said).not.toContain('Compared with the version of')
  })

  test('the same text: nothing changed; a comparison that reached its limit says so', () => {
    const same = textOf(render(<Comparison result={comparison(API, API)} />))
    expect(same).toContain('No breaking changes')
    // A new field of an answer breaks nobody and is not listed, so the page must not say that there is no difference.
    const added = comparison(API, API.replace('        id: {', '        note: { type: string }\n        id: {'))
    expect(added.changes).toEqual([])
    expect(textOf(render(<Comparison result={added} />))).toContain('New fields that nobody has to send, and changed descriptions, are not listed.')
    const cut = comparison(API, API, { complete: false, omitted: 7 })
    expect(textOf(render(<Comparison result={cut} />))).toContain('7')
    expect(textOf(render(<Comparison result={cut} />)).length).toBeGreaterThan(same.length)
  })

  test('names of the file are text in a change too', () => {
    const html = render(<Comparison result={comparison(API.replace('state:', `"${EVIL}":`), API)} />)
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain('<img')
  })

  test('a base to begin with: what clients have; without IMP-4 the approved version, else the file of the repository, else none', () => {
    const [approved, repository] = [{ versionId: 'v' } as never, { path: 'a.yaml' } as never]
    expect(firstBase({ approved, repository }, true)).toBe('last')
    expect(firstBase({ approved: null, repository: null }, true)).toBe('last')
    expect(firstBase({ approved, repository }, false)).toBe('approved')
    expect(firstBase({ approved: null, repository }, false)).toBe('repository')
    expect(firstBase({ approved: null, repository: null }, false)).toBe('')
  })

  test('another file or another approval is compared with at once, also while the base is what clients have', () => {
    const file = (path: string, versionId?: string) => ({ approved: versionId ? ({ versionId } as never) : null, repository: { repositoryId: 'r', path } as never })
    for (const base of ['last', 'repository']) {
      expect(baseTextOf(base, file('b.yaml'))).not.toBe(baseTextOf(base, file('a.yaml')))
      expect(baseTextOf(base, file('a.yaml'))).toBe(baseTextOf(base, file('a.yaml')))
      expect(baseTextOf(base, file('a.yaml'))).not.toBe(baseTextOf(base, { approved: null, repository: null }))
    }
    for (const base of ['last', 'approved']) expect(baseTextOf(base, file('a.yaml', 'v2'))).not.toBe(baseTextOf(base, file('a.yaml', 'v1')))
    // a version that was chosen never changes
    expect(baseTextOf('01a2', file('b.yaml', 'v2'))).toBe(baseTextOf('01a2', file('a.yaml', 'v1')))
  })

  test('IMP-4: under each breaking change stands whom it touches, and never under a note', () => {
    const result = comparison(API, API.replace('state: { type: string', 'status: { type: string'))
    const breaking = result.changes.find((c) => c.breaking)!
    const callers = { lookedAt: AT, period: null, changes: result.changes.map((c) => ({ changeId: c.id, reach: { kind: 'field' as const, name: 'state' }, inside: 1, maybe: 0, isSearched: true, hidden: 0, outside: 0, calls: [{ repository: 'acme/shop', file: 'src/orders.ts', line: 7, url: null, routine: null, isSure: true, owners: [], route: 'GET /orders/{id}', isTouched: 'yes' as const }], callers: [] })) }
    const html = render(<Comparison result={{ ...result, callers }} />)
    expect(html.match(/data-api-touched="/g)).toHaveLength(result.breaking)
    expect(html).toContain('data-api-touched-call="src/orders.ts:7"')
    expect(breaking.breaking).toBe(true)
    // nothing to compare with yet has words of its own for what clients have
    const none = { ...result, state: 'never_approved' as const, changes: [], breaking: 0 }
    expect(textOf(render(<Comparison result={none} base="last" />))).toBe(en('specs.apiCallers.noLast'))
    expect(textOf(render(<Comparison result={none} base="approved" />))).not.toBe(en('specs.apiCallers.noLast'))
  })

  test.each(['never_approved', 'no_repository_file', 'repository_file_missing', 'base_unreadable', 'unreadable', 'other_format'] as const)('%s has its own sentence', (state) => {
    const html = render(<Comparison result={{ documentId: 'd', revision: 1, state, base: null, breaking: 0, notes: 0, changes: [], omitted: 0, complete: true, routes: { before: 0, after: 0, added: [] }, callers: null, plan: null }} />)
    expect(html).toContain(`data-contract-comparison="${state}"`)
    expect(textOf(html).length).toBeGreaterThan(20)
    expect(textOf(html)).not.toContain('specs.')
  })

  test('every change of the example pairs has a sentence in the page\'s words, with all of its values', () => {
    let said = 0
    for (const { before, after } of [...OPENAPI_PAIRS, ...ASYNCAPI_PAIRS]) {
      for (const change of comparison(before, after).changes) {
        const words = `${changeText({ ...change, message: 'NO WORDS' }, en)} · ${changePlace(change, en)}`
        expect(words).not.toMatch(/\{\{|specs\.|NO WORDS|undefined/)
        said++
      }
    }
    expect(said).toBeGreaterThan(20)
  })

  test('so has every problem of a file', () => {
    const broken = [
      '', 'a: [', 'a: 1', 'openapi: 9.9.9', 'swagger: "2.0"', 'openapi: 3.1.0\nopenapi: 3.1.0', 'openapi: 3.1.0\ninfo: *none', 'openapi: &a [*a]',
      'openapi: 3.1.0\ninfo: { title: 1, version: "1", colour: red }\npaths:\n  orders: {}\n  /a/{id}: { get: { operationId: x, responses: { "200": { $ref: "#/no" } } } }\n  /a/{other}: { get: { operationId: x, parameters: [{ name: q, in: query }, { name: q, in: query }, { name: z, in: path, required: true, schema: { type: colour } }], responses: { "200": { $ref: "https://example.test/x.yaml" } } } }\n  /b: { $ref: "./no.yaml#/b" }\n',
      `a: ${'['.repeat(300)}${']'.repeat(300)}`,
    ]
    const codes = new Set<string>()
    for (const text of broken) {
      const { findings } = runContractTask({ task: 'check', name: 'orders.yaml', ...texts(text) }) as { findings: Array<{ code: string; messageKey?: string; values?: Record<string, unknown> }> }
      expect(findings.length).toBeGreaterThan(0)
      for (const finding of findings) {
        codes.add(finding.code)
        expect(en(finding.messageKey!, finding.values)).not.toMatch(/\{\{|specs\.|undefined/)
      }
    }
    expect(codes.size).toBeGreaterThan(12)
  })
})
