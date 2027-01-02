/** The comparison of our made-up Git hosts with the real ones' descriptions (scripts/real-apis.ts), on small made-up descriptions. */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSchema } from 'graphql'
import { sendsWrittenDown, writtenDown, type Exchange } from '../../infra/dev/exchanges.ts'
import { removeFolder } from '../../packages/shared/src/utils/remove-folder.ts'
import { differencesOf, HOSTS, Real, type Description, type Host } from '../real-apis.ts'
import { schemasOf } from '../real-azure.ts'
import { differences } from '../real-graphql.ts'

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

it('the types of a library become a description', () => {
  const schemas = schemasOf('GitInterfaces', `
    /** A { brace } in a remark. */
    export interface GitRef { name?: string; statuses?: GitStatus[]; isLocked?: boolean; creator?: { id?: string; }; }
    export declare enum GitStatus { Open = 0, Closed = 1 }
  `, new Map([['GitRef', 'GitInterfaces.GitRef'], ['GitStatus', 'GitInterfaces.GitStatus']]))
  const real = new Real({ paths: { '/refs': { get: { responses: { 200: { content: { 'application/json': { schema: { $ref: '#/components/schemas/GitInterfaces.GitRef' } } } } } } } }, components: { schemas } })
  const read = (answered: unknown) => real.look('/refs', { method: 'GET', url: '/refs', status: 200, answered }).reads
  expect(read({ name: 'main', isLocked: false, statuses: ['open'], creator: { id: '1' } })).toEqual([])
  expect(read({ name: 1, url: 'x', creator: { name: 'Ada' } })).toEqual(['answer.name: integer instead of string', 'answer.url: is not in the description', 'answer.creator.name: is not in the description'])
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
