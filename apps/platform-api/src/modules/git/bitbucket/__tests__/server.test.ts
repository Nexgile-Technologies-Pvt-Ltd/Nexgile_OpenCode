/**
 * RPO-4: what a connection reads of a Bitbucket Data Center server (server.ts), against the made-up one: the repositories of
 * the server, a project and one repository; every thing that can be missing; whether the token writes; and the default
 * branches, which the server has one by one and counts as calls.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createFakeNetwork } from '../../../../../test/fakes/fake-network.ts'
import { createFakeBitbucketServer, type FakeServerToken } from '../../../../../test/fakes/fake-bitbucket-server.ts'
import { serveSources, type SourceServer } from '../../../../../test/fakes/source-server.ts'
import { BitbucketApi, createBitbucketShared, gitUsernameOf, type BitbucketPatience } from '../api.ts'
import { BitbucketPlaceError, type BitbucketPlaceInfo } from '../cloud.ts'
import { bitbucketProblem } from '../connection.ts'
import { bitbucketPlaceOf, storedPlace, type BitbucketPlace } from '../place.ts'
import { inspectServer, olderThan, serverAccount, type ServerInspection } from '../server.ts'

const servers: SourceServer[] = []
afterEach(async () => {
  for (const s of servers.splice(0)) await s.stop()
})

const ROOT = 'https://bitbucket.contoso.test/git'

async function world() {
  const clock = { now: Date.parse('2026-12-23T10:00:00Z') }
  const now = () => clock.now
  const fake = createFakeBitbucketServer({ basePath: '/git', now })
  const server = await serveSources([fake], { now })
  servers.push(server)
  const net = createFakeNetwork()
  net.route('bitbucket.contoso.test', { addresses: ['104.192.142.25'], port: server.port })
  const web = fake.repository('SHOP/web', { mainBranch: 'develop' })
  fake.repository('SHOP/order.service')
  fake.repository('~ada/notes', { public: true })
  const token = (value: string, kind: FakeServerToken['kind'], target: string, permission: FakeServerToken['permission'] = 'write') => fake.token(value, { kind, target, permission })
  token('person', 'person', '*')
  const slept: number[] = []
  const shared = { ...createBitbucketShared(), sleep: async (ms: number) => void (slept.push(ms), (clock.now += ms)) }
  const api = (value = 'person', patience?: BitbucketPatience, baseUrl = ROOT) => new BitbucketApi({ product: 'data_center', baseUrl, token: value, shared, rules: { resolve: net.resolve, fetch: net.fetch }, now, ...(patience ? { patience } : {}) })
  const inspect = (address: string, value?: string, more: ServerInspection = {}, patience?: BitbucketPatience): Promise<BitbucketPlaceInfo> => {
    const place = bitbucketPlaceOf(address) as BitbucketPlace
    return inspectServer(api(value, patience, place.baseUrl), place, { branches: new Map(), ...more })
  }
  let read = 0
  /** The calls since the last time, below the REST API. */
  const asked = () => {
    const part = server.seen.slice(read)
    read = server.seen.length
    return part.map((r) => r.path.replace('/git/rest/api/latest/', ''))
  }
  return { clock, fake, server, web, slept, token, api, inspect, asked }
}
const names = (info: BitbucketPlaceInfo) => info.repositories.map((r) => r.fullName)
const missing = (call: Promise<unknown>) =>
  call.then(
    () => 'nothing',
    (err: unknown) => (err instanceof BitbucketPlaceError ? `${err.problem} at ${err.path}` : (err as Error).name),
  )

describe('the repositories of a place', () => {
  test('the server, a project, a person\'s own project, and one repository by its page and by its clone address', async () => {
    const s = await world()
    const all = await s.inspect(ROOT)
    expect(names(all)).toEqual(['SHOP/order.service', 'SHOP/web', '~ada/notes'])
    expect(all).toMatchObject({ limitReached: false, canPush: true, scopes: [], branchesLeft: 0 })
    expect(all.repositories[1]).toEqual({ id: String(s.web.id), fullName: 'SHOP/web', private: true, archived: false, defaultBranch: 'develop', webUrl: `${ROOT}/projects/SHOP/repos/web`, cloneUrl: `${ROOT}/scm/shop/web.git`, updatedAt: null })
    expect(all.repositories[2]).toMatchObject({ private: false, webUrl: `${ROOT}/projects/~ada/repos/notes`, cloneUrl: `${ROOT}/scm/~ada/notes.git` })
    // the repositories of a public project do not say that everybody sees them
    s.fake.publicProjects.add('SHOP')
    const shop = await s.inspect(`${ROOT}/projects/SHOP`)
    expect(shop.repositories.map((r) => [r.fullName, r.private])).toEqual([['SHOP/order.service', false], ['SHOP/web', false]])
    expect(names(await s.inspect(`${ROOT}/users/ada`))).toEqual(['~ada/notes'])
    for (const address of [`${ROOT}/projects/SHOP/repos/web/browse/src`, `${ROOT}/scm/shop/web.git`]) expect(names(await s.inspect(address))).toEqual(['SHOP/web'])
    expect(storedPlace(bitbucketPlaceOf(`${ROOT}/scm/shop/web.git`) as BitbucketPlace)).toEqual({ accountLogin: 'SHOP/web', accountType: 'repository' })
  })

  test('more than one page, at most so many, and what is no repository of Git or not there yet', async () => {
    const s = await world()
    s.fake.pageMax = 100
    s.fake.fill('BIG', 230)
    const all = await s.inspect(`${ROOT}/projects/BIG`, undefined, { branches: null })
    expect([all.repositories.length, all.limitReached]).toEqual([230, false])
    const some = await s.inspect(`${ROOT}/projects/BIG`, undefined, { branches: null, max: 150 })
    expect([some.repositories.length, some.limitReached]).toEqual([150, true])
  })

  test('a repository that was renamed or moved to another project is found by its id, and another with its name is not taken for it', async () => {
    const s = await world()
    const repositoryId = String(s.web.id)
    s.web.slug = 'shop-web'
    expect(names(await s.inspect(`${ROOT}/projects/SHOP/repos/web`, undefined, { repositoryId }))).toEqual(['SHOP/shop-web'])
    s.fake.repository('SHOP/web')
    s.web.project = 'OLD'
    expect(names(await s.inspect(`${ROOT}/projects/SHOP/repos/web`, undefined, { repositoryId }))).toEqual(['OLD/shop-web'])
    s.fake.removeRepository('OLD/shop-web')
    expect(await missing(s.inspect(`${ROOT}/projects/SHOP/repos/web`, undefined, { repositoryId }))).toBe('repository_unknown at baseUrl')
  })

  test('whether the token writes: a permission to read only, and one for another project', async () => {
    const s = await world()
    s.token('reads', 'project', 'SHOP', 'read')
    s.token('writes', 'project', 'SHOP')
    s.token('one', 'repository', 'SHOP/web')
    expect(await s.inspect(`${ROOT}/projects/SHOP`, 'reads')).toMatchObject({ canPush: false })
    expect(await s.inspect(`${ROOT}/projects/SHOP`, 'writes')).toMatchObject({ canPush: true })
    expect(await s.inspect(`${ROOT}/projects/SHOP/repos/web`, 'one')).toMatchObject({ canPush: true })
    // it sees the public repository and writes to none there
    expect(await s.inspect(`${ROOT}/users/ada`, 'writes')).toMatchObject({ canPush: false })
  })

  test('each thing that is missing has its own name', async () => {
    const s = await world()
    s.token('shop', 'project', 'SHOP')
    s.token('one', 'repository', 'SHOP/web')
    s.fake.repository('OTHER/secret')
    expect(await missing(s.inspect(ROOT, 'wrong'))).toBe('token_refused at token')
    expect(await missing(s.inspect(`${ROOT}/projects/NONE`))).toBe('project_unknown at baseUrl')
    expect(await missing(s.inspect(`${ROOT}/projects/OTHER`, 'shop'))).toBe('project_unknown at baseUrl')
    expect(await missing(s.inspect(`${ROOT}/projects/SHOP/repos/none`))).toBe('repository_unknown at baseUrl')
    expect(await missing(s.inspect(`${ROOT}/projects/OTHER/repos/secret`, 'shop'))).toBe('repository_unknown at baseUrl')
    s.fake.removeRepository('~ada/notes')
    s.fake.removeRepository('SHOP/web')
    expect(await missing(s.inspect(ROOT, 'one'))).toBe('no_repository at baseUrl')
    s.fake.revoke('person')
    expect(await missing(s.inspect(ROOT))).toBe('token_refused at token')
    s.fake.version = '8.9.12'
    expect(await missing(s.inspect(ROOT, 'shop'))).toBe('version_old at baseUrl')
  })

  test('a server that is no Bitbucket says so, whatever it answers', async () => {
    const s = await world()
    expect(await missing(s.inspect('https://bitbucket.contoso.test/elsewhere'))).toBe('not_bitbucket at baseUrl')
    s.server.fail({ path: '/application-properties' }, { kind: 'status', status: 200, body: { version: '10.3.5', displayName: 'Jira' } })
    expect(await missing(s.inspect(ROOT))).toBe('not_bitbucket at baseUrl')
  })
})

describe('the default branches', () => {
  test('one call each, those that are not known first; what is left is for the next check', async () => {
    const s = await world()
    s.fake.fill('BIG', 25)
    const known = new Map<string, string>()
    const keep = (info: BitbucketPlaceInfo) => {
      for (const r of info.repositories) if (r.defaultBranch !== null) known.set(r.id, r.defaultBranch)
      return [known.size, info.branchesLeft]
    }
    const check = () => s.inspect(`${ROOT}/projects/BIG`, undefined, { branches: known, asked: 10 })
    s.asked()
    const first = await check()
    expect(keep(first)).toEqual([10, 15])
    expect(s.asked().filter((p) => p.endsWith('/default-branch'))).toHaveLength(10)
    expect(keep(await check())).toEqual([20, 5])
    expect(keep(await check())).toEqual([25, 0])
    // one that was not asked for has none yet, and nothing that was known is lost
    expect(first.repositories.filter((r) => r.defaultBranch === null)).toHaveLength(15)
    expect((await s.inspect(`${ROOT}/projects/BIG`, undefined, { branches: known, asked: 0 })).repositories.every((r) => r.defaultBranch === 'main')).toBe(true)
  })

  test('known ones are read again in turns, so that a changed one is found', async () => {
    const s = await world()
    s.fake.fill('BIG', 6)
    const big = s.fake.repository('BIG/r-0005')
    const branches = new Map((await s.inspect(`${ROOT}/projects/BIG`)).repositories.map((r) => [r.id, r.defaultBranch!]))
    big.mainBranch = 'trunk'
    const at = async (turn: number) => (await s.inspect(`${ROOT}/projects/BIG`, undefined, { branches, asked: 3, turn })).repositories.find((r) => r.fullName === 'BIG/r-0005')!.defaultBranch
    expect([await at(0), await at(1), await at(2), await at(3)]).toEqual(['main', 'trunk', 'main', 'trunk'])
  })

  test('a repository without one has none, and it does not keep the others back', async () => {
    const s = await world()
    s.fake.silent.add('SHOP/web')
    const info = await s.inspect(`${ROOT}/projects/SHOP`)
    expect(info.repositories.map((r) => r.defaultBranch)).toEqual(['main', null])
    expect(info.branchesLeft).toBe(0)
  })

  test('when the server asks to wait for longer than the caller does, the list is kept and the rest is asked for another time; a job waits', async () => {
    const s = await world()
    s.fake.fill('BIG', 8)
    const [address, fifth] = [`${ROOT}/projects/BIG`, 'projects/BIG/repos/r-0005/default-branch']
    const branches = (info: BitbucketPlaceInfo) => info.repositories.map((r) => r.defaultBranch !== null)
    s.server.fail({ path: fifth }, { kind: 'status', status: 429, retryAfter: 60 })
    const info = await s.inspect(address)
    expect(branches(info).slice(0, 5)).toEqual([true, true, true, true, false])
    expect([info.repositories.length, info.branchesLeft]).toEqual([8, 0])
    expect(s.slept).toEqual([])
    s.clock.now += 60_000
    s.server.fail({ path: fifth }, { kind: 'status', status: 429, retryAfter: 60 })
    expect(branches(await s.inspect(address, undefined, {}, 'job'))).toEqual(Array(8).fill(true))
    expect(s.slept.length).toBeGreaterThan(0)
  })

  test('an error that proves nothing about the token is no refusal', async () => {
    const s = await world()
    s.server.fail({ path: '/repos' }, { kind: 'status', status: 503 })
    expect(bitbucketProblem(await s.inspect(ROOT).catch((e: unknown) => e))).toMatchObject({ refused: false, error: { reason: 'unreachable' } })
  })
})

test('whose token it is: a person with their address; a project\'s or a repository\'s token is nobody\'s', async () => {
  const s = await world()
  s.fake.token('jose', { kind: 'person', target: '*', permission: 'write', user: s.fake.user('jose.müller', 'José Müller') })
  s.token('shop', 'project', 'SHOP')
  expect(await serverAccount(s.api('jose'))).toEqual({ username: 'jose.müller', name: 'José Müller', email: 'jose.m-ller@contoso.test' })
  expect(await serverAccount(s.api('shop'))).toBeNull()
  // a check tells it to who asks for it, for Git takes a person's token with their name only
  expect((await s.inspect(`${ROOT}/projects/SHOP`, 'jose', { account: true })).account).toBe('jose.müller')
  expect((await s.inspect(`${ROOT}/projects/SHOP`, 'shop', { account: true })).account).toBeNull()
  s.asked()
  expect((await s.inspect(`${ROOT}/projects/SHOP`, 'jose')).account).toBeUndefined()
  expect(s.asked().filter((p) => p.startsWith('users'))).toEqual([])
})

test('the user name for Git: the person of the token, and `x-token-auth` for the others and for a name that Git cannot send', () => {
  expect(['jose.müller', 'CONTOSO\\jose', 'jo smith', null, undefined, '', 'a:b', 'a\nb', 'x'.repeat(101)].map(gitUsernameOf)).toEqual(['jose.müller', 'CONTOSO\\jose', 'jo smith', ...Array.from({ length: 6 }, () => 'x-token-auth')])
})

test('versions are compared number by number, and one that is not understood is taken', () => {
  for (const [version, older] of [['8.18.4', true], ['8.19', false], ['8.19.0', false], ['8.20.1', false], ['9.0', false], ['10.0.1', false], ['7.21.99', true], ['8', true], ['unknown', false]] as const) expect([version, olderThan(version, '8.19')]).toEqual([version, older])
})
