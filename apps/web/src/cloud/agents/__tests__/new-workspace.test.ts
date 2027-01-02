/**
 * WEB-04 step 3: the New workspace rules. Name rules and its default, 1 to 5 repositories in the order chosen, the time
 * zone preset, one `workspaces.create` per click with the page's `Idempotency-Key` (a new one only after a success),
 * the refusals' words, and the repository list's search (300 ms), pages, archived ones and stale answers.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, WORKSPACE_NAME_MAX, type GitInstallation, type Repository } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { createWebPlatformClient } from '../../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../../shell/__tests__/fake-fetch'
import {
  accountHosts,
  accountInitials,
  accountsLabelKey,
  changedOnGitHub,
  checkWorkspaceName,
  createProblem,
  defaultNameFor,
  firstAccount,
  NAME_FAULT_KEYS,
  nameAfterSelection,
  NewWorkspaceForm,
  offered,
  presetTimeZone,
  RepositoryBrowser,
  RepositorySelection,
  SEARCH_DEBOUNCE_MS,
  signInRefused,
  FIRST_SYNC_POLL_MS,
  FIRST_SYNC_WAIT_MS,
  SYNC_REREADS_MS,
  timeZoneChoices,
} from '../new-workspace'
import type { AgentsClient } from '../workspaces-store'
import { installation, testId, workspace } from './fixtures'

const words = en as Record<string, string>

function repo(fullName: string, overrides: Partial<Repository> = {}): Repository {
  return {
    id: testId(),
    installationId: IDS.created,
    provider: 'github',
    fullName,
    defaultBranch: 'main',
    private: false,
    archived: false,
    htmlUrl: `http://127.0.0.1:4110/${fullName}`,
    cloneUrl: `http://127.0.0.1:4110/${fullName}.git`,
    pushedAt: null,
    syncedAt: '2026-11-30T10:00:00.000Z',
    host: '127.0.0.1:4110',
    canPush: true,
    credentialState: 'valid',
    ...overrides,
  }
}

function apiError(status: number, code: string, details?: unknown, retryAfterSeconds?: number) {
  return new PlatformApiError({ status, code: code as never, message: `${code} (test)`, details, routeId: 'workspaces.create', requestId: 'req_1', retryAfterSeconds })
}

describe('the name', () => {
  test('1 to 80 characters after trimming, no control characters', () => {
    expect(checkWorkspaceName('')).toBe('required')
    expect(checkWorkspaceName('   ')).toBe('required')
    expect(checkWorkspaceName('a'.repeat(WORKSPACE_NAME_MAX))).toBeUndefined()
    expect(checkWorkspaceName(` ${'a'.repeat(WORKSPACE_NAME_MAX)} `)).toBeUndefined()
    expect(checkWorkspaceName('a'.repeat(WORKSPACE_NAME_MAX + 1))).toBe('tooLong')
    expect(checkWorkspaceName('hello\u0007')).toBe('invalid')
    expect(checkWorkspaceName('hello\nworld')).toBe('invalid')
    expect(checkWorkspaceName('<img src=x onerror=alert(1)>')).toBeUndefined()
    expect(checkWorkspaceName('Équipe 東京')).toBeUndefined()
    for (const fault of ['required', 'tooLong', 'invalid'] as const) expect(words[NAME_FAULT_KEYS[fault]]).toBeString()
  })

  test('counts UTF-16 code units, as the server does', () => {
    expect(checkWorkspaceName('😀'.repeat(40))).toBeUndefined()
    expect(checkWorkspaceName('😀'.repeat(41))).toBe('tooLong')
  })

  test('defaults to the first repository name, cut to 80', () => {
    expect(defaultNameFor('acme-dev/hello-world')).toBe('hello-world')
    expect(defaultNameFor('no-owner')).toBe('no-owner')
    expect(defaultNameFor('acme/')).toBe('acme/')
    expect(defaultNameFor(`acme/${'r'.repeat(100)}`)).toHaveLength(WORKSPACE_NAME_MAX)
  })

  test('follows the first chosen repository until the person types', () => {
    const a = repo('acme-dev/hello-world')
    const b = repo('acme-dev/specs-demo')
    let name = { value: '', edited: false }
    let selection = new RepositorySelection().toggle(a)
    name = nameAfterSelection(name, selection)
    expect(name).toEqual({ value: 'hello-world', edited: false })
    selection = selection.toggle(b)
    expect(nameAfterSelection(name, selection).value).toBe('hello-world')
    selection = selection.toggle(a)
    name = nameAfterSelection(name, selection)
    expect(name.value).toBe('specs-demo')
    selection = selection.toggle(b)
    expect(nameAfterSelection(name, selection).value).toBe('')
    const typed = { value: 'My workspace', edited: true }
    expect(nameAfterSelection(typed, new RepositorySelection().toggle(a))).toBe(typed)
  })
})

describe('the repositories', () => {
  test('1 to 5 in the order chosen; a sixth is refused and the others are locked', () => {
    const repos = ['a', 'b', 'c', 'd', 'e', 'f'].map(n => repo(`acme/${n}`))
    let s = new RepositorySelection()
    expect(s.main).toBeNull()
    for (const r of repos.slice(0, 5)) s = s.toggle(r)
    expect(s.size).toBe(5)
    expect(s.full).toBe(true)
    expect(s.main?.fullName).toBe('acme/a')
    expect(s.toggle(repos[5]!)).toBe(s)
    expect(s.locked(repos[5]!.id)).toBe(true)
    expect(s.locked(repos[0]!.id)).toBe(false)
    s = s.toggle(repos[0]!)
    expect(s.full).toBe(false)
    expect(s.locked(repos[5]!.id)).toBe(false)
    expect(s.main?.fullName).toBe('acme/b')
    s = s.toggle(repos[5]!)
    expect(s.items.map(r => r.fullName)).toEqual(['acme/b', 'acme/c', 'acme/d', 'acme/e', 'acme/f'])
  })

  test('a selection is never changed in place', () => {
    const s = new RepositorySelection()
    const next = s.toggle(repo('acme/a'))
    expect(s.size).toBe(0)
    expect(next.size).toBe(1)
  })

  test('archived repositories are not offered', () => {
    const live = repo('acme/live')
    expect(offered([live, repo('acme/old', { archived: true })])).toEqual([live])
  })

  test('account initials, without any image', () => {
    expect(accountInitials('acme-dev')).toBe('AD')
    expect(accountInitials('e2e-a1b2c3')).toBe('EA')
    expect(accountInitials('octocat')).toBe('OC')
    expect(accountInitials('x')).toBe('X')
    expect(accountInitials('')).toBe('?')
  })

  test('only GitHub: "GitHub account" and no host beside a name', () => {
    const accounts = [installation(), installation({ accountLogin: 'octocat' })]
    expect(accountsLabelKey(accounts)).toBe('cloud.newWorkspace.installation.label')
    expect(accountHosts(accounts).size).toBe(0)
  })

  test('several hosts: "Git account", and two accounts of one name are told apart by their host', () => {
    const [github, azure, bitbucket, server] = [
      installation(),
      installation({ provider: 'azure_devops', accountLogin: 'fabrikam' }),
      installation({ provider: 'bitbucket', accountLogin: 'fabrikam' }),
      installation({ provider: 'generic', accountLogin: 'git.harbour.test' }),
    ]
    const accounts = [github, azure, bitbucket, server]
    expect(accountsLabelKey(accounts)).toBe('cloud.newWorkspace.installation.labelGit')
    const hosts = accountHosts(accounts)
    expect([github, azure, bitbucket].map(one => hosts.get(one.id))).toEqual(['web.gitHost.github', 'web.gitHost.azureDevOps', 'web.gitHost.bitbucket'])
    // a Git server is named by its address already
    expect(hosts.get(server.id)).toBeUndefined()
  })
})

describe('an organisation whose code is not on GitHub', () => {
  test('repositories are changed on GitHub for an installation of the App only, else in Settings, Git', () => {
    expect(changedOnGitHub(installation())).toBe(true)
    for (const provider of ['gitlab', 'generic', 'azure_devops', 'bitbucket'] as const) expect(changedOnGitHub(installation({ provider })), provider).toBe(false)
    expect(changedOnGitHub(null)).toBe(false)
  })

  test('a connection whose sign-in ended or is refused is known, and is not the account that the page opens with', () => {
    const connection = (credentialState: 'valid' | 'invalid' | 'expired') => ({ credentialState }) as GitInstallation['connection']
    const [refused, ended, works] = (['invalid', 'expired', 'valid'] as const).map(state => installation({ provider: 'azure_devops', connection: connection(state) }))
    expect([refused, ended, works, installation({ connection: null }), null].map(one => signInRefused(one!))).toEqual([true, true, false, false, false])
    expect(firstAccount([refused!, installation({ suspended: true }), ended!, works!])).toBe(works!)
    // nothing better: the first one, which says what is wrong with it
    expect(firstAccount([refused!, ended!])).toBe(refused!)
    expect(firstAccount([])).toBeUndefined()
  })

  test('who may not connect is not told to ask for the GitHub App', () => {
    expect(words['cloud.newWorkspace.askAdmin']).not.toContain('GitHub')
  })
})

describe('the time zone', () => {
  test("preset to the browser's IANA zone, else UTC", () => {
    expect(presetTimeZone(() => 'Asia/Kolkata')).toBe('Asia/Kolkata')
    // Chromium and WebKit answer the old name in Kolkata; the form offers the current one
    expect(presetTimeZone(() => 'Asia/Calcutta')).toBe('Asia/Kolkata')
    expect(presetTimeZone(() => 'Europe/Berlin')).toBe('Europe/Berlin')
    expect(presetTimeZone(() => '+05:30')).toBe('UTC')
    expect(presetTimeZone(() => undefined)).toBe('UTC')
    expect(presetTimeZone(() => 'Not/AZone')).toBe('UTC')
    expect(presetTimeZone(() => { throw new Error('no Intl') })).toBe('UTC')
  })

  test('the choices: what the browser knows, with UTC and the preset, sorted, once each', () => {
    const zones = timeZoneChoices('Asia/Kolkata', () => ['Europe/Berlin', 'Asia/Kolkata', 'America/New_York'])
    expect(zones).toEqual(['America/New_York', 'Asia/Kolkata', 'Europe/Berlin', 'UTC'])
    expect(timeZoneChoices('UTC', () => { throw new Error('old browser') })).toEqual(['UTC'])
    expect(timeZoneChoices('Asia/Kolkata', () => [])).toEqual(['Asia/Kolkata', 'UTC'])
    // A browser that lists the old name offers the current one, once
    expect(timeZoneChoices('Asia/Kolkata', () => ['Asia/Calcutta', 'Europe/Kiev'])).toEqual(['Asia/Kolkata', 'Europe/Kyiv', 'UTC'])
    expect(timeZoneChoices('UTC').length).toBeGreaterThan(100)
  })
})

describe('creating', () => {
  const chosen = [repo('acme-dev/hello-world'), repo('acme-dev/specs-demo')]
  const created = workspace({ name: 'hello-world', state: 'pending', desiredState: 'running' })

  function form(answers: Array<Answer | (() => Promise<Answer>)>, now = { value: 1_000_000 }) {
    const { fetch, requests } = fakeFetch(async (_request, index) => {
      const answer = answers[index]
      if (!answer) throw new Error(`no answer for request ${index}`)
      return typeof answer === 'function' ? answer() : answer
    })
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    client.setCsrfToken('csrf-token-1')
    let keys = 0
    const f = new NewWorkspaceForm({ client, orgId: IDS.acme, now: () => now.value, newKey: () => `key-${++keys}` })
    return { f, requests, now }
  }

  test('POST with name, repository ids in order and time zone, the CSRF token and the idempotency key', async () => {
    const { f, requests } = form([{ status: 201, body: { workspace: created } }])
    const outcome = await f.submit({ name: '  hello-world ', repositories: chosen, timeZone: 'Asia/Kolkata', size: 'small' })
    expect(outcome).toEqual({ kind: 'created', workspace: created })
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      method: 'POST',
      path: `/api/v1/orgs/${IDS.acme}/workspaces`,
      body: { name: 'hello-world', repositoryIds: chosen.map(r => r.id), timeZone: 'Asia/Kolkata' },
    })
    expect(requests[0]!.headers['x-csrf-token']).toBe('csrf-token-1')
    expect(requests[0]!.headers['idempotency-key']).toBe('key-1')
  })

  test('where it runs is sent only where there was a choice (MCH-9, MCH-10)', async () => {
    const { f, requests } = form(Array.from({ length: 3 }, () => ({ status: 201, body: { workspace: created } })))
    const values = { name: 'w', repositories: chosen, timeZone: 'UTC', size: 'small' as const }
    await f.submit(values)
    await f.submit({ ...values, place: { runsOn: 'own_machines' } })
    await f.submit({ ...values, place: { poolId: IDS.acme } })
    expect(requests.map(r => r.body as object).map(body => ['runsOn' in body && body.runsOn, 'poolId' in body && body.poolId])).toEqual([[false, false], ['own_machines', false], [false, IDS.acme]])
  })

  test('its system is sent only where it is not Linux (MCH-11)', async () => {
    const { f, requests } = form(Array.from({ length: 2 }, () => ({ status: 201, body: { workspace: created } })))
    const values = { name: 'w', repositories: chosen, timeZone: 'UTC', size: 'small' as const, place: { runsOn: 'own_machines' as const } }
    await f.submit(values)
    await f.submit({ ...values, system: 'windows' })
    expect(requests.map(r => (r.body as { system?: string }).system)).toEqual([undefined, 'windows'])
  })

  test('a workspace that was given another zone than the one the page starts with is not asked about its clock', async () => {
    const asked: string[] = []
    const make = async (timeZone: string) => {
      const { fetch } = fakeFetch(async () => ({ status: 201, body: { workspace: created } }))
      const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
      const f = new NewWorkspaceForm({ client, orgId: IDS.acme, clock: { preset: 'Asia/Kolkata', onChosen: id => asked.push(id) } })
      return (await f.submit({ name: 'w', repositories: chosen, timeZone, size: 'small' })).kind
    }
    expect(await make('Asia/Kolkata')).toBe('created')
    expect(asked).toEqual([])
    expect(await make('Europe/Berlin')).toBe('created')
    expect(asked).toEqual([created.id])
  })

  test('a second click while the first is in flight sends nothing', async () => {
    let release!: (a: Answer) => void
    const { f, requests } = form([() => new Promise<Answer>(resolve => (release = resolve))])
    const first = f.submit({ name: 'w', repositories: chosen, timeZone: 'UTC', size: 'small' })
    expect(f.inFlight).toBe(true)
    expect(await f.submit({ name: 'w', repositories: chosen, timeZone: 'UTC', size: 'small' })).toEqual({ kind: 'busy' })
    // the request goes out once the client has its route (shell/api-routes.ts)
    while (requests.length === 0) await Bun.sleep(1)
    release({ status: 201, body: { workspace: created } })
    expect((await first).kind).toBe('created')
    expect(requests).toHaveLength(1)
    expect(f.inFlight).toBe(false)
  })

  test('a retry after a lost answer sends the same key; a new key only after a success', async () => {
    const { f, requests } = form([errorAnswer(503, 'unavailable'), { status: 201, body: { workspace: created } }, { status: 201, body: { workspace: created } }])
    // The client itself retries an unsafe call that has a key: the 503 and the 201 are one submit
    expect((await f.submit({ name: 'w', repositories: chosen, timeZone: 'UTC', size: 'small' })).kind).toBe('created')
    expect((await f.submit({ name: 'w2', repositories: chosen, timeZone: 'UTC', size: 'small' })).kind).toBe('created')
    expect(requests.map(r => r.headers['idempotency-key'])).toEqual(['key-1', 'key-1', 'key-2'])
  }, 10_000)

  test('a refusal keeps the key (the server released it), so a corrected retry reuses it', async () => {
    const { f, requests } = form([errorAnswer(400, 'validation_failed', [{ path: 'body.name', message: 'bad' }]), { status: 201, body: { workspace: created } }])
    expect((await f.submit({ name: 'w', repositories: chosen, timeZone: 'UTC', size: 'small' })).kind).toBe('failed')
    expect((await f.submit({ name: 'w', repositories: chosen, timeZone: 'UTC', size: 'small' })).kind).toBe('created')
    expect(requests.map(r => r.headers['idempotency-key'])).toEqual(['key-1', 'key-1'])
  })

  test('invalid input sends nothing: no repository, an 81-character name, an empty name', async () => {
    const { f, requests } = form([])
    expect(await f.submit({ name: 'w', repositories: [], timeZone: 'UTC', size: 'small' })).toEqual({ kind: 'invalid', repositories: 'none' })
    expect(await f.submit({ name: 'a'.repeat(81), repositories: chosen, timeZone: 'UTC', size: 'small' })).toEqual({ kind: 'invalid', name: 'tooLong' })
    expect(await f.submit({ name: ' ', repositories: [], timeZone: 'UTC', size: 'small' })).toEqual({ kind: 'invalid', name: 'required', repositories: 'none' })
    expect(requests).toHaveLength(0)
  })

  test('a time zone that is not an IANA name goes as UTC; more than 5 repositories go as the first 5', async () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f'].map(n => repo(`acme/${n}`))
    const { f, requests } = form([{ status: 201, body: { workspace: created } }])
    await f.submit({ name: 'w', repositories: many, timeZone: '+05:30', size: 'small' })
    expect(requests[0]!.body).toEqual({ name: 'w', repositoryIds: many.slice(0, 5).map(r => r.id), timeZone: 'UTC', resourceClass: 'small' })
  })

  test('a 429 holds the form for its Retry-After', async () => {
    const now = { value: 1_000_000 }
    const { f, requests } = form([errorAnswer(429, 'rate_limited', undefined, { 'retry-after': '20' }), { status: 201, body: { workspace: created } }], now)
    const outcome = await f.submit({ name: 'w', repositories: chosen, timeZone: 'UTC', size: 'small' })
    expect(outcome).toEqual({ kind: 'failed', problem: { key: 'web.common.rateLimited', values: { seconds: 20 }, retryAfterSeconds: 20 } })
    expect(f.heldSeconds()).toBe(20)
    expect(await f.submit({ name: 'w', repositories: chosen, timeZone: 'UTC', size: 'small' })).toEqual({ kind: 'busy' })
    now.value += 20_000
    expect(f.heldSeconds()).toBe(0)
    expect((await f.submit({ name: 'w', repositories: chosen, timeZone: 'UTC', size: 'small' })).kind).toBe('created')
    expect(requests).toHaveLength(2)
  }, 10_000)

  test('a 401 is the session’s to show', async () => {
    const { f } = form([errorAnswer(401, 'unauthenticated')])
    expect(await f.submit({ name: 'w', repositories: chosen, timeZone: 'UTC', size: 'small' })).toEqual({ kind: 'handled' })
  })
})

describe('createProblem', () => {
  test('field errors go under their field', () => {
    expect(createProblem(apiError(400, 'validation_failed', [{ path: 'body.name', message: 'x' }]))).toEqual({ field: 'name', key: 'cloud.newWorkspace.name.invalid' })
    expect(createProblem(apiError(400, 'validation_failed', [{ path: 'body.timeZone', message: 'x' }]))).toEqual({ field: 'timeZone', key: 'cloud.newWorkspace.timeZone.invalid' })
    expect(createProblem(apiError(400, 'validation_failed', [{ path: 'body.repositoryIds', message: 'x' }]))).toEqual({ field: 'repositories', key: 'cloud.newWorkspace.repositories.invalid' })
  })

  test('a removed or unknown repository is said with the repositories', () => {
    expect(createProblem(apiError(409, 'conflict', { reason: 'repository_removed', repositoryId: IDS.created }))).toEqual({ field: 'repositories', key: 'cloud.newWorkspace.repositories.removed' })
    expect(createProblem(apiError(404, 'not_found'))).toEqual({ field: 'repositories', key: 'cloud.newWorkspace.repositories.notFound' })
  })

  test('quota, kill switch and roles: as on the Agents home', () => {
    expect(createProblem(apiError(402, 'quota_exceeded', { limitKey: 'workspaces.max', limit: 3, used: 3 }))).toEqual({ key: 'cloud.agents.quota.workspaces', values: { limit: 3, used: 3, limitKey: 'workspaces.max' }, usageLink: true })
    expect(createProblem(apiError(403, 'feature_disabled', { flag: 'cloud.workspace.create' }))).toEqual({ key: 'web.flags.disabled' })
    expect(createProblem(apiError(403, 'forbidden'))).toEqual({ key: 'cloud.common.notAllowed' })
  })

  test('every key it names has words', () => {
    for (const key of ['cloud.newWorkspace.name.invalid', 'cloud.newWorkspace.timeZone.invalid', 'cloud.newWorkspace.repositories.invalid', 'cloud.newWorkspace.repositories.removed', 'cloud.newWorkspace.repositories.notFound', 'cloud.newWorkspace.maxRepositories']) {
      expect(words[key], key).toBeString()
    }
  })
})

describe('RepositoryBrowser', () => {
  function fakeTimers() {
    const timers = new Map<number, () => void>()
    let seq = 0
    const delays: number[] = []
    return {
      setTimer: (fn: () => void, ms: number) => {
        delays.push(ms)
        timers.set(++seq, fn)
        return seq
      },
      clearTimer: (h: unknown) => void timers.delete(h as number),
      fire() {
        const all = [...timers.values()]
        timers.clear()
        for (const fn of all) fn()
      },
      pending: () => timers.size,
      delays,
    }
  }

  type Call = { input: { params: { orgId: string }; query: Record<string, unknown> }; signal?: AbortSignal }

  function browser(answer: (call: Call, index: number) => Promise<unknown> | unknown, now?: () => number) {
    const calls: Call[] = []
    const client: AgentsClient = {
      call: (async (_id: string, input: Call['input'], opts: { signal?: AbortSignal } = {}) => {
        const call = { input, signal: opts.signal }
        calls.push(call)
        return answer(call, calls.length - 1)
      }) as AgentsClient['call'],
    }
    const timers = fakeTimers()
    const b = new RepositoryBrowser({ client, orgId: IDS.acme, setTimer: timers.setTimer, clearTimer: timers.clearTimer, ...(now ? { now } : {}) })
    return { b, calls, timers }
  }

  const page = (names: string[], nextCursor: string | null = null, extra: Partial<Repository> = {}) => ({ items: names.map(n => repo(`acct/${n}`, extra)), nextCursor })

  test('an installation reads its first page of 100 at once, archived ones left out', async () => {
    const { b, calls } = browser(() => ({ items: [repo('acct/a'), repo('acct/old', { archived: true })], nextCursor: null }))
    await b.selectInstallation(IDS.created)
    expect(calls[0]!.input).toEqual({ params: { orgId: IDS.acme }, query: { installationId: IDS.created, limit: 100 } })
    expect(b.getSnapshot()).toMatchObject({ status: 'ready', more: false, installationId: IDS.created })
    expect(b.getSnapshot().items.map(r => r.fullName)).toEqual(['acct/a'])
  })

  test('a repository\'s page is known while the list is read again and when a search finds none, until another installation is shown', async () => {
    const { b } = browser((_call, index) => (index === 0 ? page(['a']) : page([])))
    expect(b.repositoryUrl()).toBeUndefined()
    await b.selectInstallation(IDS.created)
    const url = b.getSnapshot().items[0]!.htmlUrl
    expect(b.repositoryUrl()).toBe(url)
    const again = b.reload()
    expect([b.getSnapshot().items, b.repositoryUrl()]).toEqual([[], url])
    await again
    expect([b.getSnapshot().items, b.repositoryUrl()]).toEqual([[], url])
    await b.selectInstallation(IDS.acme)
    expect(b.repositoryUrl()).toBeUndefined()
  })

  test('the search waits 300 ms after the last keystroke, then sends one query', async () => {
    const { b, calls, timers } = browser(() => page(['hello-world']))
    await b.selectInstallation(IDS.created)
    b.search('h')
    b.search('he')
    b.search('hel')
    expect(timers.pending()).toBe(1)
    expect(timers.delays.every(d => d === SEARCH_DEBOUNCE_MS)).toBe(true)
    expect(calls).toHaveLength(1)
    expect(b.getSnapshot().query).toBe('hel')
    timers.fire()
    await Promise.resolve()
    expect(calls).toHaveLength(2)
    expect(calls[1]!.input.query).toEqual({ installationId: IDS.created, limit: 100, query: 'hel' })
  })

  test('an empty search sends no query parameter; a long one is cut to 100', async () => {
    const { b, calls } = browser(() => page(['a']))
    await b.selectInstallation(IDS.created)
    b.search('   ')
    await b.reload()
    expect(calls[1]!.input.query).toEqual({ installationId: IDS.created, limit: 100 })
    b.search('q'.repeat(150))
    await b.reload()
    expect((calls[2]!.input.query.query as string).length).toBe(100)
  })

  test('Load more appends the next page with its cursor; 1,000 repositories in 10 pages keep the order', async () => {
    const { b, calls } = browser((_call, index) => page(Array.from({ length: 100 }, (_, i) => `r${index * 100 + i}`), index < 9 ? `c${index + 1}` : null))
    await b.selectInstallation(IDS.created)
    for (let i = 1; i < 10; i++) {
      expect(b.getSnapshot().more).toBe(true)
      await b.loadMore()
      expect(calls[i]!.input.query.cursor).toBe(`c${i}`)
    }
    expect(b.getSnapshot().items).toHaveLength(1000)
    expect(b.getSnapshot().items[999]!.fullName).toBe('acct/r999')
    expect(b.getSnapshot().more).toBe(false)
    await b.loadMore()
    expect(calls).toHaveLength(10)
  })

  test('an answer for an older search is dropped, and the older request is aborted', async () => {
    const releases: Array<() => void> = []
    const { b, calls } = browser((call) => new Promise((resolve) => releases.push(() => resolve(page([`for-${String(call.input.query.query ?? 'none')}`])))))
    const first = b.selectInstallation(IDS.created)
    b.search('new')
    const second = b.reload()
    expect(calls[0]!.signal?.aborted).toBe(true)
    releases[1]!()
    await second
    releases[0]!()
    await first
    expect(b.getSnapshot().items.map(r => r.fullName)).toEqual(['acct/for-new'])
  })

  test('another installation reads its own list and keeps the search text', async () => {
    const other = '00000000-0000-4000-8000-0000000000d4'
    const { b, calls } = browser(() => page(['x']))
    await b.selectInstallation(IDS.created)
    b.search('x')
    await b.selectInstallation(other)
    expect(calls.at(-1)!.input.query).toEqual({ installationId: other, limit: 100, query: 'x' })
    await b.selectInstallation(other)
    expect(calls.filter(c => c.input.query.installationId === other)).toHaveLength(1)
  })

  test('a failed first page is an error with Retry; a failed Load more keeps the shown items', async () => {
    let fail = true
    const { b } = browser((_call, index) => {
      if (fail) throw new PlatformApiError({ status: 503, code: 'unavailable', message: 'x', routeId: 'repositories.list' })
      return page([`p${index}`], 'more')
    })
    await b.selectInstallation(IDS.created)
    expect(b.getSnapshot()).toMatchObject({ status: 'error', problem: { key: 'web.common.unexpected' } })
    fail = false
    await b.reload()
    expect(b.getSnapshot()).toMatchObject({ status: 'ready', problem: null })
    fail = true
    await b.loadMore()
    expect(b.getSnapshot()).toMatchObject({ status: 'ready', loadingMore: false, problem: { key: 'web.common.unexpected' } })
    expect(b.getSnapshot().items).toHaveLength(1)
  })

  test('after "Refresh list" what the host answers comes by itself, quietly; further pages that were loaded stay, and a failed look says nothing', async () => {
    let names = ['one']
    let isDown = false
    const { b, calls, timers } = browser(({ input }) => {
      if (isDown) throw new PlatformApiError({ status: 503, code: 'unavailable', message: 'x', routeId: 'repositories.list' })
      return input.query.cursor ? page(['last']) : page(names, names.length === 100 ? 'more' : null)
    })
    const shown = () => b.getSnapshot().items.map(r => r.fullName.slice(5))
    await b.selectInstallation(IDS.created)
    let done = 0
    await b.synced(() => done++)
    expect(calls).toHaveLength(2)
    expect(timers.delays).toEqual([...SYNC_REREADS_MS])
    names = ['one', 'two']
    const seen: string[] = []
    b.subscribe(() => seen.push(b.getSnapshot().status))
    timers.fire()
    await Bun.sleep(0)
    expect(shown()).toEqual(['one', 'two'])
    expect([seen.includes('loading'), done, timers.pending()]).toEqual([false, 1, 0])

    await b.synced(() => done++)
    isDown = true
    timers.fire()
    await Bun.sleep(0)
    expect(b.getSnapshot()).toMatchObject({ status: 'ready', problem: null })
    expect([shown(), done]).toEqual([['one', 'two'], 2])

    isDown = false
    names = Array.from({ length: 100 }, (_, n) => `r${n}`)
    await b.synced(() => done++)
    await b.loadMore()
    const before = calls.length
    timers.fire()
    await Bun.sleep(0)
    expect([calls.length, shown().at(-1), done]).toEqual([before, 'last', 3])

    await b.synced(() => done++)
    b.dispose()
    expect(timers.pending()).toBe(0)
  })

  describe('a new installation whose first sync may still run (PLT-05 lists repositories in a job)', () => {
    const MADE = '2026-11-30T12:00:00.000Z'
    const at = (msAfter: number) => () => Date.parse(MADE) + msAfter

    test('an empty first page is read again every 2 s, quietly, until repositories arrive', async () => {
      let synced = false
      const { b, calls, timers } = browser(() => (synced ? page(['hello-world']) : page([])), at(5_000))
      const seen: string[] = []
      b.subscribe(() => seen.push(b.getSnapshot().status))
      await b.selectInstallation(IDS.created, MADE)
      expect(b.getSnapshot()).toMatchObject({ status: 'ready', waitingForSync: true, items: [] })
      expect(timers.delays.at(-1)).toBe(FIRST_SYNC_POLL_MS)
      seen.length = 0
      timers.fire()
      await Promise.resolve()
      await Promise.resolve()
      expect(calls).toHaveLength(2)
      expect(seen).not.toContain('loading')
      expect(b.getSnapshot().waitingForSync).toBe(true)
      synced = true
      timers.fire()
      await Promise.resolve()
      await Promise.resolve()
      expect(calls).toHaveLength(3)
      expect(b.getSnapshot()).toMatchObject({ status: 'ready', waitingForSync: false })
      expect(b.getSnapshot().items.map(r => r.fullName)).toEqual(['acct/hello-world'])
      expect(timers.pending()).toBe(0)
    })

    test('no wait once the installation is older than FIRST_SYNC_WAIT_MS, without its creation time, or for a search', async () => {
      const old = browser(() => page([]), at(FIRST_SYNC_WAIT_MS))
      await old.b.selectInstallation(IDS.created, MADE)
      expect(old.b.getSnapshot()).toMatchObject({ status: 'ready', waitingForSync: false })
      expect(old.timers.pending()).toBe(0)

      const unknown = browser(() => page([]), at(0))
      await unknown.b.selectInstallation(IDS.created)
      expect(unknown.b.getSnapshot().waitingForSync).toBe(false)
      await unknown.b.selectInstallation('00000000-0000-4000-8000-0000000000d4', 'not a time')
      expect(unknown.b.getSnapshot().waitingForSync).toBe(false)

      const searched = browser(() => page([]), at(0))
      searched.b.search('nothing')
      await searched.b.selectInstallation(IDS.created, MADE)
      expect(searched.b.getSnapshot()).toMatchObject({ status: 'ready', waitingForSync: false })
    })

    test('a failed read again ends the wait with the error and Retry; dispose stops the next read', async () => {
      let fail = false
      const { b, calls, timers } = browser(() => {
        if (fail) throw new PlatformApiError({ status: 503, code: 'unavailable', message: 'x', routeId: 'repositories.list' })
        return page([])
      }, at(1_000))
      await b.selectInstallation(IDS.created, MADE)
      expect(b.getSnapshot().waitingForSync).toBe(true)
      fail = true
      timers.fire()
      await Promise.resolve()
      await Promise.resolve()
      expect(b.getSnapshot()).toMatchObject({ status: 'error', waitingForSync: false })
      expect(timers.pending()).toBe(0)
      fail = false
      await b.reload()
      expect(b.getSnapshot().waitingForSync).toBe(true)
      b.dispose()
      expect(timers.pending()).toBe(0)
      expect(calls).toHaveLength(3)
    })
  })

  test('nothing is read before an installation is chosen; dispose stops the timer', async () => {
    const { b, calls, timers } = browser(() => page(['a']))
    await b.reload()
    expect(calls).toHaveLength(0)
    b.search('a')
    b.dispose()
    expect(timers.pending()).toBe(0)
  })
})
