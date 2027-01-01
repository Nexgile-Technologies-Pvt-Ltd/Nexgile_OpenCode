/** The lists for others, and every route with the wrong right, the wrong organisation and the wrong words (SCN-4). */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PACKAGE_ANSWER_ROUTES } from '@nexgile/platform-client'
import { unzipSync } from 'fflate'
import { callWith, type MintedToken, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { npmLock, packagesWorld, type PackagesWorld } from './packages-world.ts'

setDefaultTimeout(60_000)
let p: PackagesWorld
const P = () => p.f.ctx.members.A
const db = () => p.f.w.t.admin
const ids: Record<string, string> = {}
beforeAll(async () => {
  p = await packagesWorld('packages-routes')
  await p.flag('cloud.start_outside', true)
  const shop = await p.repository('acme/shop', { 'package-lock.json': npmLock('left-stream@2.4.0!>small@1.0.0', 'small@1.0.0'), 'web/yarn.lock': '<<<<<<< ours\na\n=======\nb\n>>>>>>> theirs\n' })
  shop.host.push('v1', { 'package-lock.json': npmLock('left-stream@1.0.0!') }, 'main')
  const other = await p.repository('acme/Größe shop', { 'requirements.txt': 'flask==2.0.0\n' })
  await p.repository('ACME/SHOP', {})
  Object.assign(ids, { shop: shop.id, other: other.id })
  await p.later(0)
  const marked = await p.ask(P().editor, 'POST', '/versions', { repositoryId: shop.id, type: 'branch', name: 'v1' })
  for (const place of marked.body.places) ids[place.name] = place.id
  await p.later(0)
}, 120_000)
afterAll(() => p?.close())
const fileOf = async (path: string, who = P().viewer, org = p.f.org) => {
  const response = await p.app.fetch(`${BASE}/api/v1/orgs/${org}/security/packages${path}`, { headers: { cookie: who.cookie } })
  return { status: response.status, headers: response.headers, bytes: new Uint8Array(await response.arrayBuffer()) }
}
const exported = async () => (await db()`select actor_id as who, details from audit_events where org_id = ${p.f.org} and action = 'security.packages_exported' order by occurred_at, id`).map((row: { who: string; details: unknown }) => [row.who, row.details])

describe('the lists for others', () => {
  test('one version as a file, and that somebody took it is written down', async () => {
    const before = (await exported()).length
    const { status, headers, bytes } = await fileOf(`/versions/${ids.main}/file`)
    const list = JSON.parse(Buffer.from(bytes).toString('utf8'))
    expect([status, headers.get('content-type'), headers.get('content-disposition'), headers.get('cache-control'), headers.get('x-content-type-options')]).toEqual([200, 'application/vnd.cyclonedx+json', expect.stringContaining('acme-shop-main.cdx.json'), 'private, no-store', 'nosniff'])
    expect([list.metadata.component.name, list.components.map((one: { purl: string }) => one.purl), list.compositions[0].aggregate]).toEqual(['acme/shop', ['pkg:npm/left-stream@2.4.0', 'pkg:npm/small@1.0.0'], 'incomplete'])
    expect(list.dependencies[1]).toEqual({ ref: 'pkg:npm/left-stream@2.4.0', dependsOn: ['pkg:npm/small@1.0.0'] })
    expect((await exported()).slice(before)).toEqual([[P().viewer.userId, { repositories: 1 }]])
  })
  test('all at once: one file for each default branch, and with the marked versions when somebody wants them', async () => {
    const before = (await exported()).length
    const [main, all] = [await fileOf('/file'), await fileOf('/file?marked=true')]
    expect([main.status, main.headers.get('content-type'), Object.keys(unzipSync(main.bytes)).sort()]).toEqual([200, 'application/zip', ['ACME-SHOP-main-2.cdx.json', 'acme-Größe-shop-main.cdx.json', 'acme-shop-main.cdx.json']])
    expect(Object.keys(unzipSync(all.bytes)).sort()).toEqual(['ACME-SHOP-main-2.cdx.json', 'acme-Größe-shop-main.cdx.json', 'acme-shop-main.cdx.json', 'acme-shop-v1.cdx.json'])
    expect((await exported()).slice(before).map(([, details]: unknown[]) => details)).toEqual([{ repositories: 3 }, { repositories: 4 }])
  })
  test('a version that was not read yet, and an organisation with nothing', async () => {
    const waits = await p.ask(P().editor, 'POST', '/versions', { repositoryId: ids.shop, type: 'tag', name: 'later' })
    const place = waits.body.places.find((one: { name: string }) => one.name === 'later')
    expect((await fileOf(`/versions/${place.id}/file`)).status).toBe(409)
    expect((await p.ask(P().editor, 'DELETE', `/versions/${place.id}`)).status).toBe(204)
    const empty = await fileOf('/file', p.f.ctx.members.B.owner, p.f.ctx.orgB.id)
    expect([empty.status, JSON.parse(Buffer.from(empty.bytes).toString('utf8')).error.details]).toEqual([409, { reason: 'not_read' }])
  })
})

describe('reading again', () => {
  test('somebody does not want to wait: it is read at once, and only once', async () => {
    const host = p.hosts.get(ids.shop!)!
    host.push('main', { 'package-lock.json': npmLock('left-stream@2.4.1!') })
    const all = await Promise.all([1, 2, 3].map(() => p.ask(P().editor, 'POST', `/versions/${ids.main}/reading`)))
    expect(all.map(({ status }) => status)).toEqual([202, 202, 202])
    expect((await db()`select count(*)::int as n from jobs where kind = 'security.packages_read' and status in ('queued', 'running') and payload ->> 'placeId' = ${ids.main}`)[0].n).toBe(1)
    await p.work()
    expect((await p.question('left-stream before 2.4.1')).items.map((hit) => hit.place.name)).toEqual(['v1'])
  })
})

const ROUTES = Object.keys(PACKAGE_ANSWER_ROUTES) as Array<keyof typeof PACKAGE_ANSWER_ROUTES>
const call = (id: keyof typeof PACKAGE_ANSWER_ROUTES): [string, string, unknown?] => {
  const { method } = PACKAGE_ANSWER_ROUTES[id]
  const PATHS: Record<keyof typeof PACKAGE_ANSWER_ROUTES, [string, unknown?]> = {
    'security.packages.get': [''], 'security.packages.ask': ['/answer?q=left-stream'], 'security.packages.repositories': ['/repositories'], 'security.packages.repair': ['/repair', { q: 'left-stream before 2' }],
    'security.packages.mark': ['/versions', { repositoryId: ids.other, type: 'branch', name: 'x' }], 'security.packages.unmark': [`/versions/${ids.v1}`], 'security.packages.read': [`/versions/${ids.main}/reading`], 'security.packages.file': [`/versions/${ids.main}/file`], 'security.packages.files': ['/file'],
  }
  return [method, ...PATHS[id]]
}
describe('every route', () => {
  test('without signing in, from another organisation, with an id of another one, and with words that are none', async () => {
    for (const id of ROUTES) {
      const [method, path, body] = call(id)
      expect([id, (await p.ask(null, method, path, body)).status]).toEqual([id, 401])
      expect([id, (await p.ask(p.f.ctx.members.B.owner, method, path, body)).status]).toEqual([id, 404])
      // the own organisation with the ids of the other one
      const foreign = await p.ask(p.f.ctx.members.B.owner, method, path, body, p.f.ctx.orgB.id)
      expect([id, foreign.status, foreign.text.includes('acme/shop')]).toEqual([id, path.includes('/versions') ? 404 : id === 'security.packages.repair' || id === 'security.packages.files' ? 409 : 200, false])
      if (path.includes(ids.main!) || path.includes(ids.v1!)) for (const wrong of ['x', Bun.randomUUIDv7(), '..%2F..']) expect([id, wrong, [400, 404].includes((await p.ask(P().owner, method, path.replace(ids.main!, wrong).replace(ids.v1!, wrong), body)).status)]).toEqual([id, wrong, true])
      if (body) for (const wrong of [null, [], 'x', { ...(body as object), more: 1 }]) expect([id, wrong, (await p.ask(P().owner, method, path, wrong)).status]).toEqual([id, wrong, 400])
    }
    expect((await p.ask(P().owner, 'GET', '?more=1')).status).toBeLessThan(500)
  })
  test('a role that only reads changes nothing, a token does what it was made for', async () => {
    const reads = await mintToken(p.f.w, p.f.org, P().owner, ['security:read'])
    const other = await mintToken(p.f.w, p.f.org, P().owner, ['usage:read'])
    const writes = await mintToken(p.f.w, p.f.org, P().owner, ['security:read', 'security:write'])
    expect((await callWith(p.app, writes, 'POST', `/api/v1/orgs/${p.f.org}/security/packages/versions/${ids.main}/reading`, undefined)).status).toBe(202)
    for (const id of ROUTES) {
      const [method, path, body] = call(id)
      const isChange = method !== 'GET'
      expect([id, (await p.ask(P().viewer, method, path, body)).status]).toEqual([id, isChange ? 403 : 200])
      const withToken = async (token: MintedToken) => (await callWith(p.app, token, method, `/api/v1/orgs/${p.f.org}/security/packages${path}`, body)).status
      // agents are started by a person who is signed in, as every group of repairs is
      if (id === 'security.packages.repair') expect([await withToken(reads), await withToken(other), await withToken(writes)]).toEqual([401, 401, 401])
      else expect([id, await withToken(reads), await withToken(other)]).toEqual([id, isChange ? 403 : 200, 403])
    }
  })
  test('with the switch off none of them is there', async () => {
    await p.flag('cloud.findings', false)
    try {
      for (const id of ROUTES) {
        const [method, path, body] = call(id)
        const answer = await p.ask(P().owner, method, path, body)
        expect([id, answer.status, answer.body.error.code]).toEqual([id, 403, 'feature_disabled'])
      }
    } finally {
      await p.flag('cloud.findings', true)
    }
  })
  test('too often is refused', async () => {
    const all = []
    for (let i = 0; i < 31; i++) all.push((await p.ask(P().admin, 'GET', `/versions/${ids.main}/file`)).status)
    expect([all.slice(0, 30).every((status) => status === 200), all[30]]).toEqual([true, 429])
  })
})
