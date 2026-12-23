/**
 * RPO-4: what a connection reads of Bitbucket Cloud (cloud.ts) and how its calls wait (api.ts), against the made-up server:
 * the repositories of a workspace, a project and one repository; every thing that can be missing; the scopes by one name;
 * the limits of a job and of a person's request.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createFakeNetwork } from '../../../../../test/fakes/fake-network.ts'
import { API_HOST, createFakeBitbucketCloud, WEB_HOST } from '../../../../../test/fakes/fake-bitbucket-cloud.ts'
import { serveSources, type SourceServer } from '../../../../../test/fakes/source-server.ts'
import { HostUnavailableError } from '../../gitlab.ts'
import { BitbucketApi, BitbucketBusyError, createBitbucketShared, scopesOf, type BitbucketPatience } from '../api.ts'
import { BitbucketPlaceError, inspectCloud, type BitbucketPlaceInfo } from '../cloud.ts'
import { bitbucketProblem } from '../connection.ts'
import { bitbucketPlaceOf, type BitbucketPlace } from '../place.ts'

const servers: SourceServer[] = []
afterEach(async () => {
  for (const s of servers.splice(0)) await s.stop()
})

async function world() {
  const clock = { now: Date.parse('2026-12-23T10:00:00Z') }
  const now = () => clock.now
  const fake = createFakeBitbucketCloud({ now })
  const server = await serveSources([fake], { now })
  servers.push(server)
  const net = createFakeNetwork()
  for (const host of [API_HOST, WEB_HOST]) net.route(host, { addresses: ['104.192.142.25'], port: server.port })
  const contoso = fake.workspace('contoso')
  contoso.project('SHOP')
  contoso.repository('web', { project: 'SHOP', updatedAt: new Date('2026-12-20T00:00:00Z') })
  contoso.repository('order.service', { project: 'SHOP', updatedAt: new Date('2026-12-22T00:00:00Z') })
  contoso.repository('tools', { updatedAt: new Date('2026-12-21T00:00:00Z') })
  fake.token('ATCTTworkspace', { kind: 'workspace', target: 'contoso', scopes: ['repository:write', 'pullrequest:write'] })
  const slept: number[] = []
  const shared = {
    ...createBitbucketShared(),
    sleep: async (ms: number) => {
      slept.push(ms)
      clock.now += ms
    },
  }
  const api = (token = 'ATCTTworkspace', patience?: BitbucketPatience) => new BitbucketApi({ product: 'cloud', baseUrl: 'https://bitbucket.org/contoso', token, shared, rules: { resolve: net.resolve, fetch: net.fetch }, now, ...(patience ? { patience } : {}) })
  const inspect = (address: string, token?: string, patience?: BitbucketPatience, max?: number): Promise<BitbucketPlaceInfo> => inspectCloud(api(token, patience), bitbucketPlaceOf(address) as BitbucketPlace, { max })
  return { clock, fake, server, contoso, slept, api, inspect }
}
const names = (info: BitbucketPlaceInfo) => info.repositories.map((r) => r.fullName)
const missing = (call: Promise<unknown>) =>
  call.then(
    () => 'nothing',
    (err: unknown) => (err instanceof BitbucketPlaceError ? `${err.problem} at ${err.path}` : (err as Error).name),
  )

describe('the repositories of a place', () => {
  test('a workspace, one of its projects, and one repository; the last changed first, with their addresses', async () => {
    const s = await world()
    const all = await s.inspect('https://bitbucket.org/contoso')
    expect(names(all)).toEqual(['contoso/order.service', 'contoso/tools', 'contoso/web'])
    expect(all).toMatchObject({ limitReached: false, canPush: true })
    expect(all.repositories[0]).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/), fullName: 'contoso/order.service', private: true, archived: false, defaultBranch: 'main',
      webUrl: 'https://bitbucket.org/contoso/order.service', cloneUrl: 'https://bitbucket.org/contoso/order.service.git', updatedAt: new Date('2026-12-22T00:00:00Z'),
    })
    expect(names(await s.inspect('https://bitbucket.org/contoso/workspace/projects/SHOP'))).toEqual(['contoso/order.service', 'contoso/web'])
    expect(names(await s.inspect('https://bitbucket.org/contoso/tools/src/main/'))).toEqual(['contoso/tools'])
  })

  test('more than one page, at most so many, and an old repository that is not Git', async () => {
    const s = await world()
    s.contoso.fill(230)
    s.contoso.repository('ancient', { scm: 'hg' })
    const all = await s.inspect('https://bitbucket.org/contoso')
    expect([all.repositories.length, all.limitReached]).toEqual([233, false])
    expect(names(all)).not.toContain('contoso/ancient')
    const some = await s.inspect('https://bitbucket.org/contoso', undefined, undefined, 150)
    expect([some.repositories.length, some.limitReached]).toEqual([150, true])
  })

  test('a token that only reads; a person\'s token, whose scopes have longer names; one that does not say', async () => {
    const s = await world()
    s.fake.token('ATCTTreads', { kind: 'workspace', target: 'contoso', scopes: ['repository'] })
    expect(await s.inspect('https://bitbucket.org/contoso', 'ATCTTreads')).toMatchObject({ canPush: false, scopes: ['repository'] })
    s.fake.token('ATATTperson', { kind: 'person', target: 'contoso', scopes: ['repository', 'repository:write'] })
    expect((await s.inspect('https://bitbucket.org/contoso', 'ATATTperson')).scopes).toEqual(['repository', 'repository:write'])
    s.fake.tellScopes(false)
    expect(await s.inspect('https://bitbucket.org/contoso')).toMatchObject({ canPush: true, scopes: [] })
  })

  test('each thing that is missing has its own name', async () => {
    const s = await world()
    s.fake.token('ATCTTone', { kind: 'repository', target: 'contoso/web', scopes: ['repository'] })
    s.fake.token('ATCTThooks', { kind: 'workspace', target: 'contoso', scopes: ['webhook'] })
    s.fake.workspace('fabrikam')
    s.fake.token('ATCTTempty', { kind: 'workspace', target: 'fabrikam', scopes: ['repository'] })
    expect(await missing(s.inspect('https://bitbucket.org/contoso', 'ATCTTwrong'))).toBe('token_refused at token')
    expect(await missing(s.inspect('https://bitbucket.org/contoso', 'ATCTThooks'))).toBe('scope_missing at token')
    // a token for one repository cannot list the workspace; with the repository's address it can be used
    expect(await missing(s.inspect('https://bitbucket.org/contoso', 'ATCTTone'))).toBe('token_for_repository at baseUrl')
    expect(names(await s.inspect('https://bitbucket.org/contoso/web', 'ATCTTone'))).toEqual(['contoso/web'])
    expect(await missing(s.inspect('https://bitbucket.org/contoso/nothing'))).toBe('repository_unknown at baseUrl')
    expect(await missing(s.inspect('https://bitbucket.org/nobody'))).toBe('workspace_unknown at baseUrl')
    expect(await missing(s.inspect('https://bitbucket.org/contoso/workspace/projects/NONE'))).toBe('no_repository at baseUrl')
    expect(await missing(s.inspect('https://bitbucket.org/fabrikam', 'ATCTTempty'))).toBe('no_repository at baseUrl')
  })
})

describe('waits', () => {
  test('a refused call is made again when the wait is short; a longer one ends a request and not a job', async () => {
    const s = await world()
    s.server.fail({ path: '/2.0/' }, { kind: 'status', status: 429, retryAfter: 5 })
    expect(names(await s.inspect('https://bitbucket.org/contoso/web'))).toEqual(['contoso/web'])
    expect(s.slept).toEqual([5_000])
    // Bitbucket says no time: two minutes are waited for, by a job
    s.server.fail({ path: '/2.0/' }, { kind: 'status', status: 429 })
    const before = s.server.requests
    const err = await s.inspect('https://bitbucket.org/contoso/web').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BitbucketBusyError)
    expect(bitbucketProblem(err)).toMatchObject({ refused: false, error: { path: 'baseUrl', reason: 'too_many_requests', message: 'Bitbucket asks us to wait 120 seconds.' } })
    // while the wait lasts, nothing more is sent
    await expect(s.inspect('https://bitbucket.org/contoso/web')).rejects.toBeInstanceOf(BitbucketBusyError)
    expect(s.server.requests - before).toBe(1)
    expect(names(await s.inspect('https://bitbucket.org/contoso/web', undefined, 'job'))).toEqual(['contoso/web'])
    expect(s.slept).toEqual([5_000, 120_000])
  })

  test('when a fifth of the hour is left, a job spreads its calls and a request does not', async () => {
    const s = await world()
    s.contoso.fill(250)
    s.fake.nearLimit(1_000)
    await s.inspect('https://bitbucket.org/contoso')
    expect(s.slept).toEqual([])
    await s.inspect('https://bitbucket.org/contoso', undefined, 'job')
    expect(s.slept.length).toBe(2)
    for (const ms of s.slept) expect(ms).toBe(3_600)
  })

  test('an error of the server, a cut answer and a host that nobody finds prove nothing about the token', async () => {
    const s = await world()
    s.server.fail({ path: '/2.0/' }, { kind: 'status', status: 502 })
    const down = await s.inspect('https://bitbucket.org/contoso/web').catch((e: unknown) => e)
    expect(down).toBeInstanceOf(HostUnavailableError)
    expect(bitbucketProblem(down)).toMatchObject({ refused: false, error: { reason: 'unreachable' } })
    s.server.fail({ path: '/2.0/' }, { kind: 'cut' })
    expect(bitbucketProblem(await s.inspect('https://bitbucket.org/contoso/web').catch((e: unknown) => e))).toMatchObject({ refused: false, error: { reason: 'unreachable' } })
    expect(bitbucketProblem(new Error('something else'))).toBeNull()
  })
})

test('scopes: what one brings along, the names of API tokens, and nothing that is no scope', () => {
  const of = (told: string | null) => scopesOf({ headers: new Headers(told === null ? {} : { 'x-oauth-scopes': told }) })
  expect(of(null)).toBeNull()
  expect(of('')).toEqual([])
  expect(of('pullrequest:write, webhook')).toEqual(['pullrequest:write', 'pullrequest', 'repository:write', 'repository', 'webhook'])
  // those of an API token stand for themselves
  expect(of('write:repository:bitbucket read:pullrequest:bitbucket')).toEqual(['repository:write', 'pullrequest'])
  expect(of(`repository, {evil}, a"b, ${'x'.repeat(80)}`)).toEqual(['repository'])
})
