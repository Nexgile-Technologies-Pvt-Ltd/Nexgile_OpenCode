/** The comparison of our made-up Git hosts with the real ones' descriptions (scripts/real-apis.ts), on small made-up descriptions. */
import { afterAll, afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildSchema } from 'graphql'
import { sendsWrittenDown, writtenDown, type Exchange } from '../../infra/dev/exchanges.ts'
import { removeFolder } from '../../packages/shared/src/utils/remove-folder.ts'
import { differencesOf, HOSTS, Real, type Description, type Host } from '../real-apis.ts'
import { differences } from '../real-graphql.ts'
import { describeGoogle, describeSlack } from '../real-services.ts'
import { described, LibraryTypes } from '../real-types.ts'

const SHOP: Description = {
  paths: {
    '/shops/{id}': {
      parameters: [{ name: 'lang', in: 'query', schema: { type: 'string', enum: ['de', 'en'] } }],
      get: { parameters: [{ name: 'page', in: 'query', schema: { type: 'integer' } }], responses: { 200: { content: { 'application/json': { schema: { $ref: '#/components/schemas/shop' } } } } } },
      patch: {
        requestBody: { content: { 'application/json': { schema: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, open: { type: 'boolean' } } } } } },
        responses: { 200: { content: { 'application/json': { schema: { allOf: [{ $ref: '#/components/schemas/shop' }, { type: 'object', properties: { changed: { type: 'string' } } }] } } } } },
      },
    },
    '/shops/new': { get: { responses: { 200: { content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/shop' } } } } } } } },
    '/shops/{id}/files/{path}': { get: { responses: { 200: { content: { 'application/json': { schema: { oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'object', properties: { text: { type: 'string' } } }] } } } } } } },
  },
  components: {
    schemas: {
      shop: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, closed_at: { type: ['string', 'null'] }, tags: { type: 'object', additionalProperties: { type: 'integer' } } } },
    },
  },
  'x-webhooks': {
    'shop-opened': { post: { requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { action: { type: 'string' }, shop: { $ref: '#/components/schemas/shop' } } } } } } } },
  },
}
const host = (more: Partial<Host> = {}): Host => ({ name: 'shops', source: '', known: [], pathOf: (path) => (path.startsWith('/pages/') ? null : path), ...more })
const linesOf = (exchange: Partial<Exchange>, more?: Partial<Host>) =>
  differencesOf(host(more), new Real(SHOP), [{ host: 'shops', method: 'GET', url: '/shops/1', status: 200, ...exchange }]).found.map(({ line }) => line)

describe('what we ask', () => {
  it('nothing is said of what fits', () => {
    expect(linesOf({ url: '/shops/1?page=2&lang=de', answered: { id: 1, name: 'Lamps', closed_at: null, tags: { red: 2 } } })).toEqual([])
    expect(linesOf({ method: 'PATCH', asked: { name: 'Lamps' }, answered: { id: 1, changed: 'today' } })).toEqual([])
  })

  it('an address, a method, a question and a field that the host does not know', () => {
    expect(linesOf({ url: '/shop/1' })).toEqual(['asks  GET /shop/1  the address is not in the description'])
    expect(linesOf({ method: 'DELETE' })).toEqual(['asks  DELETE /shops/1  /shops/{id} takes no DELETE, only get, patch'])
    expect(linesOf({ url: '/shops/1?size=3&lang=fr&page=two' })).toEqual(['asks  GET /shops/{id}  ?lang: "fr" is none of de, en', 'asks  GET /shops/{id}  ?page: "two" is no whole number', 'asks  GET /shops/{id}  ?size: is not in the description'])
    expect(linesOf({ method: 'PATCH', asked: { open: 'yes', town: 'Ulm' } })).toEqual(['asks  PATCH /shops/{id}  body.name: is asked for and not sent', 'asks  PATCH /shops/{id}  body.open: string instead of boolean', 'asks  PATCH /shops/{id}  body.town: is not in the description'])
  })

  it('what was refused may have been wrong on purpose, and what is no part of the interface is left out', () => {
    expect(linesOf({ method: 'PATCH', asked: { open: 'yes' }, status: 422 })).toEqual([])
    expect(linesOf({ url: '/pages/1' })).toEqual([])
  })
})

describe('what the made-up host answers', () => {
  it('a field that only it has, one of another kind, and one that is empty', () => {
    expect(linesOf({ answered: { id: '1', name: null, owner: 'Ada', tags: { red: 'two' } } })).toEqual([
      'reads  GET /shops/{id}  answer.id: string instead of integer', 'reads  GET /shops/{id}  answer.name: is empty, and the description gives string',
      'reads  GET /shops/{id}  answer.owner: is not in the description', 'reads  GET /shops/{id}  answer.tags.*: string instead of integer',
    ])
    expect(linesOf({ answered: { id: '1', name: null } }, { leavesOutEmpty: true })).toEqual(['reads  GET /shops/{id}  answer.id: string instead of integer'])
  })

  it('the address in words goes before the one with a gap, and a path goes on over its slashes', () => {
    expect(linesOf({ url: '/shops/new', answered: [{ id: 1, town: 'Ulm' }] })).toEqual(['reads  GET /shops/new  answer[].town: is not in the description'])
    for (const answered of [['a', 'b'], { text: 'a' }]) expect(linesOf({ url: '/shops/1/files/src/a.ts', answered })).toEqual([])
    expect(linesOf({ url: '/shops/1/files/src/a.ts', answered: { words: 'a' } })).toEqual(['reads  GET /shops/{id}/files/{path}  answer: object instead of array'])
  })

  it('a status that the host does not give', () => {
    expect(linesOf({ status: 204 })).toEqual(['reads  GET /shops/{id}  answers 204, the description knows 200'])
  })

  it('what it sends by itself', () => {
    expect(linesOf({ method: 'SENDS', url: 'shop', status: 0, answered: { action: 'opened', shop: { id: 1, owner: 'Ada' } } })).toEqual(['reads  sends shop-opened  body.shop.owner: is not in the description'])
    expect(linesOf({ method: 'SENDS', url: 'shop', status: 0, answered: { action: 'burned' } })).toEqual(['reads  sends shop-burned  the description knows no such webhook'])
  })
})

it('a known difference has its reason, and each is counted', () => {
  const same: Exchange = { host: 'shops', method: 'GET', url: '/shops/1', status: 200, answered: { owner: 'Ada', town: 'Ulm' } }
  expect(differencesOf(host({ known: [[/answer\.owner: /, 'a preview']] }), new Real(SHOP), [same, same])).toEqual({
    operations: 1,
    found: [{ line: 'reads  GET /shops/{id}  answer.owner: is not in the description', times: 2, why: 'a preview' }, { line: 'reads  GET /shops/{id}  answer.town: is not in the description', times: 2 }],
  })
})

it('the addresses of each host become those of its description', () => {
  const pathOf = (name: string, url: string) => HOSTS.find((one) => one.name === name)!.pathOf(url)
  expect(pathOf('github', 'api.github.com/repos/a/b')).toBe('/repos/a/b')
  expect(pathOf('github', '/api/v3/repos/a/b')).toBe('/repos/a/b')
  expect(pathOf('github', '/login/oauth/authorize')).toBeNull()
  expect(pathOf('gitlab', 'gitlab.test/group/api/v4/projects/1')).toBe('/api/v4/projects/1')
  expect(pathOf('bitbucket-cloud', 'api.bitbucket.org/2.0/user')).toBe('/user')
  expect(pathOf('bitbucket-server', 'code.test/rest/api/1.0/projects/A')).toBe('/api/latest/projects/A')
  expect(pathOf('azure-devops', 'dev.azure.com/acme/Shop/_apis/git/Repositories')).toBe('/_apis/git/repositories')
  expect(pathOf('jira', 'x.atlassian.net/rest/api/3/issue/A-1')).toBe('/rest/api/3/issue/A-1')
})

describe('a service whose maker publishes only a library', () => {
  const folder = mkdtempSync(join(tmpdir(), 'library-'))
  afterAll(() => removeFolder(folder))
  const write = (path: string, text: string): string => {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
    return join(folder, path)
  }

  it('its types become a description: what may be empty, lists, words, enumerations, and a thing that holds itself', () => {
    const file = write('shop.d.ts', `
      /** A { brace } in a remark. */
      export declare enum State { Open = 0, Closed = 1 }
      type Maybe<T> = T | null
      export interface Base { id?: string; at?: Date }
      export interface Shop extends Base { name: string; owner?: Maybe<{ id: string }>; kind?: 'small' | 'large'; state?: State; isLocked?: boolean; above?: Shop; tags?: Array<string | number>; close(): void }
      export type Answer = { ok: boolean; [more: string]: unknown } & { shop?: Shop; counts?: Record<string, number> }
    `)
    const types = new LibraryTypes([file])
    const real = new Real(described(types, [['get', '/shops/{id}', 'Answer'], ['get', '/shops', 'Shop[]'], ['post', '/shops', '', 'Shop']], (name) => types.exported(file, name), (items) => ({ type: 'object', properties: { value: { type: 'array', items } } })))
    const look = (url: string, answered: unknown, method = 'GET', asked?: unknown) => real.look(url, { method, url, status: 200, answered, asked })
    expect(look('/shops/1', { ok: true, shop: { id: '1', at: 'today', name: 'Lamps', owner: null, kind: 'small', state: 'open', isLocked: false, above: { name: 'Light' }, tags: ['a', 1] }, counts: { lamps: 3 } }).reads).toEqual([])
    expect(look('/shops/1', { ok: 'yes', town: 'Ulm', shop: { owner: { id: 1, name: 'Ada' }, kind: 'tiny', state: 'burned', above: { above: { town: 'Ulm' } } }, counts: { lamps: 'three' } }).reads).toEqual([
      'answer.ok: string instead of boolean', 'answer.town: is not in the description', 'answer.shop.owner.id: integer instead of string', 'answer.shop.owner.name: is not in the description',
      'answer.shop.kind: "tiny" is none of small, large', 'answer.shop.state: "burned" is none of Open, Closed', 'answer.shop.above.above.town: is not in the description', 'answer.counts.*: string instead of number',
    ])
    expect(look('/shops', { value: [{ name: 1 }] }).reads).toEqual(['answer.value[].name: integer instead of string'])
    expect(look('/shops', undefined, 'POST', { id: '1' }).asks).toEqual(['body.name: is asked for and not sent'])
    expect(() => types.exported(file, 'Town')).toThrow('exports no type Town')
  })

  it('each method of Slack with what it takes, also out of a form, and what it sends', () => {
    write('@slack/web-api/dist/methods.d.ts', `
      type Takes<A, R> = (options: A) => Promise<R>
      export declare class Methods { apiCall: (method: string) => Promise<unknown>; chat: { postMessage: Takes<{ channel: string; unfurl?: boolean; limit?: number; blocks?: { type: 'divider' | 'section' }[] }, { ok: boolean; ts?: string }> } }
    `)
    write('@slack/types/dist/events/index.d.ts', `
      interface Said { type: 'message'; subtype: undefined; text?: string }
      interface Changed { type: 'message'; subtype: 'message_changed'; message: Said }
      export type SlackEvent = Said | Changed | { type: 'app_home_opened'; user: string }
    `)
    const slack = HOSTS.find(({ name }) => name === 'slack')!
    const exchange = (more: Partial<Exchange>): Exchange => ({ host: 'slack', method: 'POST', url: 'slack.com/api/chat.postMessage', status: 200, ...more })
    const lines = (...all: Partial<Exchange>[]) => differencesOf(slack, new Real(describeSlack(folder)), all.map(exchange)).found.map(({ line }) => line)
    expect(lines({ isForm: true, asked: { channel: '7', unfurl: 'false', limit: '20', blocks: '[{"type":"divider"}]' }, answered: { ok: true, ts: '1.2' } }, { url: 'slack.com/api/chat.postMessage?channel=7', method: 'GET' })).toEqual([])
    expect(lines({ isForm: true, asked: { unfurl: 'maybe', blocks: '[{"type":"lamp"}]' }, answered: { ok: true, when: 1 } })).toEqual([
      'asks  POST /api/chat.postMessage  body.blocks[].type: "lamp" is none of divider, section', 'asks  POST /api/chat.postMessage  body.channel: is asked for and not sent',
      'asks  POST /api/chat.postMessage  body.unfurl: string instead of boolean', 'reads  POST /api/chat.postMessage  answer.when: is not in the description',
    ])
    expect(lines({ method: 'SENDS', url: 'event_callback/message', answered: { event: { type: 'message', text: 'Hello', lamp: 1 } } }, { method: 'SENDS', url: 'block_actions', answered: {} })).toEqual(['reads  sends message  body.lamp: is not in the description'])
  })

  it('the form in which Google describes its interfaces', () => {
    const real = new Real(describeGoogle(JSON.stringify({
      servicePath: 'drive/v3/', parameters: { fields: { type: 'string', location: 'query' } }, schemas: { File: { id: 'File', type: 'object', properties: { name: { type: 'string' }, above: { $ref: 'File' } } } },
      resources: { files: { methods: { get: { httpMethod: 'GET', path: 'files/{fileId}', parameters: { fileId: { location: 'path', type: 'string' }, acknowledge: { location: 'query', type: 'boolean' } }, response: { $ref: 'File' } } }, resources: { notes: { methods: { add: { httpMethod: 'POST', path: 'files/{fileId}/notes', request: { $ref: 'File' } } } } } } },
    })))
    const url = '/drive/v3/files/1'
    expect(real.look(url, { method: 'GET', url: `${url}?fields=name&size=1`, status: 200, answered: { name: 'a', above: { town: 'Ulm' } } })).toEqual({ at: 'GET /drive/v3/files/{fileId}', asks: ['?size: is not in the description'], reads: ['answer.above.town: is not in the description'] })
    expect(real.look(`${url}/notes`, { method: 'POST', url: `${url}/notes`, status: 200, asked: { name: 1 } }).asks).toEqual(['body.name: integer instead of string'])
  })
})

it('the part of a GraphQL interface against the whole', () => {
  const whole = buildSchema('type Query { shop(id: ID!, lang: String): Shop } type Shop { name: String! state: State } enum State { OPEN }')
  expect(differences(buildSchema('type Query { shop(id: ID!): Shop } type Shop { name: String! }'), whole)).toEqual([])
  expect(differences(buildSchema('type Query { shop(town: String): Shop } type Shop { name: String owner: String state: State } enum State { OPEN SHUT }'), whole).sort()).toEqual([
    'Query.shop(id): is asked for, and the part does not name it', 'Query.shop(town): there is no such argument', 'Shop.name: String, and it is String!', 'Shop.owner: there is no such field', 'State: has no value SHUT',
  ])
})

describe('the exchanges are written down', () => {
  const before = process.env.NEXGILE_WRITE_EXCHANGES
  afterEach(() => {
    if (before === undefined) delete process.env.NEXGILE_WRITE_EXCHANGES
    else process.env.NEXGILE_WRITE_EXCHANGES = before
  })
  const answer = async (req: Request) => Response.json({ got: req.method === 'POST' ? await req.json() : null }, { status: 201 })

  it('only where a folder is named: else the server stays as it is', () => {
    delete process.env.NEXGILE_WRITE_EXCHANGES
    expect(writtenDown('shops', answer)).toBe(answer)
  })

  it('what was asked and answered, three times at most, and the server still gets all of it', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'exchanges-'))
    try {
      process.env.NEXGILE_WRITE_EXCHANGES = folder
      const handle = writtenDown('shops', answer)
      for (let i = 0; i < 5; i++) {
        const res = (await handle(new Request('http://shops.test/shops?page=1', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"Lamps"}' })))!
        expect(await res.json()).toEqual({ got: { name: 'Lamps' } })
      }
      await handle(new Request('http://shops.test/_dev/reset'))
      sendsWrittenDown('hooks')('shop', '{"action":"opened"}')
      const read = (name: string) => readdirSync(folder).filter((file) => file.startsWith(name)).flatMap((file) => readFileSync(join(folder, file), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Exchange))
      expect(read('shops')).toEqual(Array.from({ length: 3 }, () => ({ host: 'shops', method: 'POST', url: '/shops?page=1', asked: { name: 'Lamps' }, status: 201, answered: { got: { name: 'Lamps' } } })))
      expect(read('hooks')).toEqual([{ host: 'hooks', method: 'SENDS', url: 'shop', status: 0, answered: { action: 'opened' } }])
    } finally {
      await removeFolder(folder)
    }
  })
})
