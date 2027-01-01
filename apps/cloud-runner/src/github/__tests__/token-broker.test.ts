/**
 * RUN-03's token broker: cache, refresh when less than 5 minutes remain, one request in flight, jittered backoff
 * from 1 s to 60 s, a valid token kept through failures, the error text once none is left, and no token in logs.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { GitCredential, GitHubCredential } from '@nexgile/platform-client/internal'
import { clearSecretValues, setLogWriters } from '../../log.ts'
import { createPlatformApi, type PlatformApi } from '../../platform-api.ts'
import { readGitHubHost } from '../host.ts'
import { GitHubAccessError, GitHubTokenBroker, MAX_BACKOFF_MS, NO_CREDENTIALS_COPY_MESSAGE, NO_CREDENTIALS_MESSAGE, tokenForRepository, UNAVAILABLE_MESSAGE } from '../token-broker.ts'

const host = readGitHubHost(name => ({ GITHUB_API_URL: 'http://127.0.0.1:4110', GITHUB_WEB_URL: 'http://127.0.0.1:4110' } as Record<string, string>)[name], 'test', []).github

const lines: string[] = []
let restore: () => void
beforeEach(() => {
  lines.length = 0
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => {
  restore()
  clearSecretValues()
})

/** A fake platform API: `git-credentials` answers from `answer()`; counts calls. */
function fakeApi(answer: (n: number) => Promise<unknown> | unknown, asked?: (body: unknown) => void) {
  let calls = 0
  const api: PlatformApi = {
    baseUrl: 'http://platform.test',
    async call(req) {
      calls++
      if (req.route === 'workspace') return { id: '0190a000-0000-7000-8000-0000000000a1', orgId: '0190a000-0000-7000-8000-0000000000a2', name: 'W', kind: 'standard', repositories: [{ id: 'r1', fullName: 'Acme-Dev/Hello-World', cloneUrl: 'http://127.0.0.1:4110/acme-dev/hello-world.git', defaultBranch: 'main', mountPath: '/data/workspace/acme-dev/hello-world' }], repositoriesVersion: '2' } as never
      asked?.(req.body)
      const value = await answer(calls)
      return (req.schema ? req.schema.parse(value) : value) as never
    },
  }
  return { api, calls: () => calls }
}

function credential(token: string, expiresAt: number, extra: Partial<GitHubCredential> = {}): { credentials: GitCredential[] } {
  return {
    credentials: [{
      provider: 'github',
      host: '127.0.0.1:4110',
      apiUrl: 'http://127.0.0.1:4110',
      username: 'x-access-token',
      token,
      expiresAt: new Date(expiresAt).toISOString(),
      repositories: ['acme-dev/hello-world'],
      botLogin: 'nexgile-dev[bot]',
      commitIdentity: { name: 'nexgile-dev[bot]', email: '100001001+nexgile-dev[bot]@users.noreply.github.com' },
      ...extra,
    }],
  }
}

const MIN = 60_000

describe('GitHubTokenBroker', () => {
  test('caches the token and refreshes it once less than 5 minutes remain', async () => {
    let now = 1_000_000
    const tokens = ['ghs_first_aaaaaaaaaaaaaaaaaaaaaaaa', 'ghs_second_bbbbbbbbbbbbbbbbbbbbbbb']
    const { api, calls } = fakeApi(n => credential(tokens[n - 1]!, now + 6 * MIN))
    const seen: string[] = []
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host, now: () => now, onAccess: a => seen.push(a.botLogin) })
    expect((await broker.get()).token).toBe(tokens[0])
    expect((await broker.get()).token).toBe(tokens[0])
    expect(calls()).toBe(1)
    now += 50_000 // 5 min 10 s left
    expect((await broker.get()).token).toBe(tokens[0])
    now += 20_000 // 4 min 50 s left
    expect((await broker.get()).token).toBe(tokens[1])
    expect(calls()).toBe(2)
    expect(seen).toEqual(['nexgile-dev[bot]', 'nexgile-dev[bot]'])
    expect(broker.current()!.commitIdentity.email).toBe('100001001+nexgile-dev[bot]@users.noreply.github.com')
    const refreshes = lines.filter(l => l.includes('github.token_refresh'))
    expect(refreshes).toHaveLength(2)
    expect(refreshes[0]).toContain('"repositoryCount":1')
    expect(lines.join('\n')).not.toContain('ghs_first')
    expect(lines.join('\n')).not.toContain('ghs_second')
  })

  // An App that is taken off the account and installed again ends its tokens at once, and pushes failed with "Invalid
  // username or token" until the hour was over.
  test('a token that GitHub refuses is replaced at the next question, at most once a minute', async () => {
    let now = 1_000_000
    const { api, calls } = fakeApi(n => credential(`ghs_number${n}_aaaaaaaaaaaaaaaaaaaaaaaa`, now + 60 * MIN))
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host, now: () => now })
    const first = (await broker.get()).token
    expect(broker.refused('ghs_another_one')).toBe(false)
    expect((await broker.get()).token).toBe(first)
    expect(broker.refused(first)).toBe(true)
    const second = (await broker.get()).token
    expect(second).not.toBe(first)
    // A command that still had the old one says so late: the new one stays.
    expect(broker.refused(first)).toBe(false)
    // The new one is refused as well (the App has no access any more): not a request for every try of the agent.
    expect(broker.refused(second)).toBe(false)
    expect((await broker.get()).token).toBe(second)
    expect(calls()).toBe(2)
    now += MIN
    expect(broker.refused(second)).toBe(true)
    expect((await broker.get()).token).not.toBe(second)
    expect(lines.join('\n')).not.toContain('ghs_number')
  })

  test('one request in flight at a time', async () => {
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const { api, calls } = fakeApi(async () => {
      await gate
      return credential('ghs_single_cccccccccccccccccccccccc', Date.now() + 60 * MIN)
    })
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host })
    const all = Promise.all(Array.from({ length: 20 }, () => broker.get()))
    release()
    const results = await all
    expect(new Set(results.map(r => r.token)).size).toBe(1)
    expect(calls()).toBe(1)
  })

  test('a repository that is opened while a token is on its way gets one that covers it, asked for once (WIS-1)', async () => {
    const [bodies, gates]: [unknown[], Array<() => void>] = [[], []]
    const { api, calls } = fakeApi(async () => {
      const ids = (bodies.at(-1) as { repositoryIds: string[] }).repositoryIds
      await new Promise<void>(r => { gates.push(r) })
      return credential(`ghs_for_${ids.join('_')}_eeeeeeeeeeeeeeeeeeee`, Date.now() + 60 * MIN, { repositories: ids.map(id => `acme-dev/${id}`) })
    }, body => bodies.push(body))
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host })
    broker.setConnected(['acme-dev/one'], ['one'])
    const first = broker.get()
    // The next one is opened before the platform has answered
    broker.setConnected(['acme-dev/one', 'Acme-dev/Two'], ['one', 'two'])
    const second = broker.get()
    gates[0]!()
    while (gates.length < 2) await new Promise(r => setTimeout(r, 1))
    gates[1]!()
    for (const access of await Promise.all([first, second])) expect(access.repositories).toEqual(['acme-dev/one', 'acme-dev/two'])
    expect(bodies).toEqual([{ repositoryIds: ['one'] }, { repositoryIds: ['one', 'two'] }])
    // One that no token covers, because the App was taken off it, is asked for once and not at every question
    broker.setConnected(['acme-dev/one', 'acme-dev/two', 'acme-dev/gone'], ['one', 'two'])
    const third = broker.get()
    while (gates.length < 3) await new Promise(r => setTimeout(r, 1))
    gates[2]!()
    await third
    await broker.get()
    expect(calls()).toBe(3)
  })

  test('keeps a valid token through failures, backs off from 1 s to 60 s with jitter, then gives the error text', async () => {
    let now = 5_000_000
    let up = true
    const { api, calls } = fakeApi(() => {
      if (!up) throw new Error('down')
      return credential('ghs_kept_dddddddddddddddddddddddddd', now + 4.9 * MIN) // already under 5 minutes: refresh on every get
    })
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host, now: () => now, random: () => 1 })
    expect((await broker.get()).token).toBe('ghs_kept_dddddddddddddddddddddddddd')
    up = false
    // The refresh fails: the cached token is kept, and the next try waits 1 s.
    expect((await broker.get()).token).toBe('ghs_kept_dddddddddddddddddddddddddd')
    const before = calls()
    expect((await broker.get()).token).toBe('ghs_kept_dddddddddddddddddddddddddd')
    expect(calls()).toBe(before) // inside the backoff: no request
    const waits: number[] = []
    for (let i = 0; i < 9; i++) {
      const retry = /"retryInMs":(\d+)/.exec(lines.filter(l => l.includes('"result":"error"')).at(-1)!)![1]!
      waits.push(Number(retry))
      now += Number(retry)
      await broker.get()
    }
    expect(waits.slice(0, 7)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000])
    expect(Math.max(...waits)).toBe(MAX_BACKOFF_MS)
    // The token runs out: callers get the broker's text.
    now += 5 * MIN
    const error = await broker.get().then(() => null, e => e)
    expect(error).toBeInstanceOf(GitHubAccessError)
    expect((error as Error).message).toBe(UNAVAILABLE_MESSAGE)
    expect((error as GitHubAccessError).code).toBe('platform_unavailable')
    // The platform comes back: the next try after the backoff gets a new token, without a restart.
    up = true
    now += MAX_BACKOFF_MS
    expect((await broker.get()).token).toBe('ghs_kept_dddddddddddddddddddddddddd')
    expect(lines.join('\n')).not.toContain('ghs_kept')
  })

  test('jitter stays between half the step and the step, never under 1 s', async () => {
    let now = 0
    const { api } = fakeApi(() => { throw new Error('down') })
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host, now: () => now, random: () => 0 })
    await broker.get().catch(() => {})
    await broker.get().catch(() => {})
    const retries = lines.map(l => /"retryInMs":(\d+)/.exec(l)?.[1]).filter(Boolean).map(Number)
    expect(retries[0]).toBe(1_000)
    now += 1_000
    await broker.get().catch(() => {})
    const last = lines.map(l => /"retryInMs":(\d+)/.exec(l)?.[1]).filter(Boolean).map(Number).at(-1)!
    expect(last).toBe(1_000) // 2 s step, half of it with random 0
  })

  test('an answer without an entry for this host is "no GitHub access", not "platform down"', async () => {
    const { api } = fakeApi(() => credential('ghs_other_eeeeeeeeeeeeeeeeeeeeeeeee', Date.now() + 60 * MIN, { host: 'github.com' }))
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host })
    const error = await broker.get().then(() => null, e => e)
    expect((error as GitHubAccessError).code).toBe('no_credentials')
    expect((error as Error).message).toBe(NO_CREDENTIALS_MESSAGE)
    // A second call inside the backoff gives the same error, without a request.
    expect(((await broker.get().then(() => null, e => e)) as Error).message).toBe(NO_CREDENTIALS_MESSAGE)
    // RPO-17: a workspace with uploaded code is not told to connect a repository, which would not help
    const copy = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host, hasCopy: true })
    expect(await copy.get().then(() => null, e => e)).toMatchObject({ code: 'no_credentials', message: NO_CREDENTIALS_COPY_MESSAGE })
  })

  test('accepts a stateless ghs_<app id>_<JWT> token of any length and keeps it out of logs', async () => {
    const jwt = `eyJhbGciOiJSUzI1NiJ9.${'eyJpc3MiOjEwMDAwMX0'.repeat(30)}.${'c2ln'.repeat(80)}`
    const token = `ghs_100001_${jwt}`
    const { api } = fakeApi(() => credential(token, Date.now() + 60 * MIN))
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host })
    expect((await broker.get()).token).toBe(token)
    const { logEvent } = await import('../../log.ts')
    logEvent('git.credential_request', { echo: `token=${token}`, part: jwt.slice(0, 40) })
    expect(lines.join('\n')).not.toContain(token)
    expect(lines.join('\n')).not.toContain('ghs_100001_')
  })

  test('allows only the connected list, case-insensitive; refreshRepositories updates it', async () => {
    const { api } = fakeApi(() => credential('ghs_x_ffffffffffffffffffffffffffff', Date.now() + 60 * MIN))
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host })
    expect(broker.allows('acme-dev/hello-world')).toBe(false)
    broker.setConnected(['acme-dev/specs-demo'])
    expect(broker.allows('ACME-DEV/SPECS-DEMO')).toBe(true)
    const info = await broker.refreshRepositories()
    expect(info.repositoriesVersion).toBe('2')
    expect(broker.allows('acme-dev/hello-world')).toBe(true)
    expect(broker.allows('acme-dev/specs-demo')).toBe(false)
  })

  test('RPO-5.1: while one is open on demand the token is asked for by id, and a new list does not close it', async () => {
    const bodies: unknown[] = []
    const { api } = fakeApi(n => credential(`ghs_open${n}_hhhhhhhhhhhhhhhhhhhhhhhhhh`, Date.now() + 60 * MIN, { repositories: ['acme-dev/hello-world', 'acme-dev/ninth'] }), body => bodies.push(body))
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host })
    broker.setConnected(['acme-dev/hello-world'])
    broker.setConnected(['acme-dev/hello-world', 'acme-dev/ninth'], ['id-1', 'id-9'])
    await broker.get()
    await broker.refreshRepositories()
    expect(broker.allows('acme-dev/ninth')).toBe(true)
    broker.setConnected(['acme-dev/hello-world'])
    expect(broker.allows('acme-dev/ninth')).toBe(false)
    broker.setConnected(['acme-dev/hello-world', 'acme-dev/other'])
    await broker.get()
    expect(bodies).toEqual([{ repositoryIds: ['id-1', 'id-9'] }, {}])
  })

  test('a repository connected later gets a new token at the next get; while the platform fails the old one is kept', async () => {
    let now = 10_000_000
    let up = true
    const covered: string[][] = [['acme-dev/hello-world'], ['acme-dev/hello-world', 'acme-dev/specs-demo']]
    const { api, calls } = fakeApi(n => {
      if (!up) throw new Error('down')
      return credential(`ghs_cover${n}_gggggggggggggggggggggggggg`, now + 60 * MIN, { repositories: covered[Math.min(n, 2) - 1]! })
    })
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host, now: () => now, random: () => 1 })
    broker.setConnected(['acme-dev/hello-world'])
    expect((await broker.get()).token).toBe('ghs_cover1_gggggggggggggggggggggggggg')
    // The same list again, in another case: no new request
    broker.setConnected(['ACME-DEV/hello-world'])
    await broker.get()
    expect(calls()).toBe(1)
    // A list with a repository the token does not cover: the platform is down, so the old token is kept
    up = false
    broker.setConnected(['acme-dev/hello-world', 'acme-dev/specs-demo'])
    expect((await broker.get()).token).toBe('ghs_cover1_gggggggggggggggggggggggggg')
    expect(calls()).toBe(2)
    // Back: after the backoff, a token for both
    up = true
    now += 1_000
    const next = await broker.get()
    expect(next.repositories).toEqual(['acme-dev/hello-world', 'acme-dev/specs-demo'])
    expect(calls()).toBe(3)
    // Covered now: the cache answers again
    await broker.get()
    expect(calls()).toBe(3)
    // A smaller list is covered by the token: no request
    broker.setConnected(['acme-dev/specs-demo'])
    await broker.get()
    expect(calls()).toBe(3)
  })

  test('repositories of two GitHub accounts: each gets the token of its own installation, all are refreshed together (RPO-5.1)', async () => {
    let now = 9_000_000
    const { api, calls } = fakeApi(n => ({
      credentials: [
        ...credential(`ghs_first${n}_iiiiiiiiiiiiiiiiiiiiiiiiii`, now + 60 * MIN).credentials,
        ...credential(`ghs_other${n}_jjjjjjjjjjjjjjjjjjjjjjjjjj`, now + 20 * MIN, { repositories: ['Acme-Labs/Api'] }).credentials,
        // another GitHub host's token is never used for this one
        ...credential(`ghs_else${n}_kkkkkkkkkkkkkkkkkkkkkkkkkkk`, now + 60 * MIN, { host: 'github.example', repositories: ['acme-labs/other'] }).credentials,
      ],
    }))
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host, now: () => now })
    broker.setConnected(['acme-dev/hello-world', 'acme-labs/api'])
    const access = await broker.get()
    expect(tokenForRepository(access, 'ACME-dev/hello-world')).toStartWith('ghs_first1_')
    expect(tokenForRepository(access, 'acme-labs/api')).toStartWith('ghs_other1_')
    // what no installation names, and `gh`, which names none: the first
    expect(tokenForRepository(access, 'acme-labs/other')).toStartWith('ghs_first1_')
    expect(access.token).toStartWith('ghs_first1_')
    expect(access.repositories).toEqual(['acme-dev/hello-world', 'Acme-Labs/Api'])
    // both are covered: the same list again asks for nothing
    broker.setConnected(['acme-labs/api'])
    broker.setConnected(['acme-dev/hello-world', 'acme-labs/api'])
    await broker.get()
    expect(calls()).toBe(1)
    // the first one to end decides when they are refreshed
    expect(access.expiresAt).toBe(now + 20 * MIN)
    now += 16 * MIN
    const next = await broker.get()
    expect(calls()).toBe(2)
    expect(tokenForRepository(next, 'acme-labs/api')).toStartWith('ghs_other2_')
    expect(lines.join('\n')).not.toMatch(/ghs_(first|other|else)/)
  })

  test("a real platform API that is down fails within its retries, through the broker's message", async () => {
    const api = createPlatformApi({ baseUrl: 'http://127.0.0.1:9', retries: 1, backoffMs: 1, timeoutMs: 500 })
    const broker = new GitHubTokenBroker({ api, sessionToken: () => 'nrs_x', host })
    const started = performance.now()
    const error = await broker.get().then(() => null, e => e)
    expect((error as Error).message).toBe(UNAVAILABLE_MESSAGE)
    expect(performance.now() - started).toBeLessThan(3_000)
  })
})
