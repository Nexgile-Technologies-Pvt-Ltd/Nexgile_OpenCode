/** "Where is the code?" (docs/cloud/home.md): the repositories to choose from, and the workspace a chat about one goes on in. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type Repository, type Workspace } from '@nexgile/platform-client'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { ChatProblem, type ChatRequest } from '../chat-start'
import { openChatWorkspace } from '../chat-workspace'
import { defaultSettings, keepLimit, townOf } from '../chat-settings'
import { choicesOf, RepositorySearch, workspaceWith } from '../repository-search'
import { WorkspacesStore, type AgentsClient } from '../workspaces-store'
import { testId, workspace } from './fixtures'

function repository(fullName: string, over: Partial<Repository> = {}): Repository {
  return {
    id: testId(), installationId: testId(), provider: 'github', host: 'github.com', fullName, defaultBranch: 'main', private: true, archived: false,
    htmlUrl: `https://github.com/${fullName}`, pushedAt: null, canPush: true, credentialState: 'valid', ...over,
  } as Repository
}
const holding = (repo: Pick<Repository, 'id' | 'fullName'>, over: Partial<Workspace> = {}) =>
  workspace({ repositories: [{ id: repo.id, fullName: repo.fullName, removed: false }], ...over } as Partial<Workspace>)

describe('workspaceWith', () => {
  const shop = repository('acme/shop')
  test('the one that was used last, with this repository alone', () => {
    const old = holding(shop, { lastActiveAt: '2026-11-01T10:00:00.000Z' })
    const last = holding(shop, { lastActiveAt: '2026-12-01T10:00:00.000Z' })
    const two = workspace({ repositories: [shop, repository('acme/api')].map(one => ({ id: one.id, fullName: one.fullName, removed: false })), lastActiveAt: '2026-12-20T10:00:00.000Z' })
    expect(workspaceWith([old, two, last], IDS.user, shop.id)).toBe(last)
  })
  test.each<[string, Partial<Workspace>]>([
    ['shared with the person', { myAccess: 'view' as never }],
    ['of somebody else', { owner: { userId: testId(), displayName: 'Other', left: false } }],
    ['of an agent', { kind: 'task' as never }],
    ['failed', { state: 'failed' }],
    ['on its way out', { state: 'deleting' }],
    ['the personal one', { cowork: { canRun: true } } as Partial<Workspace>],
    ['without the repository any more', { repositories: [{ id: shop.id, fullName: shop.fullName, removed: true }] }],
  ])('not one that is %s', (_, over) => {
    expect(workspaceWith([holding(shop, over)], IDS.user, shop.id)).toBeNull()
  })
})

test('choicesOf: the ones worked in first, then the newest commits; an archived one is not offered', () => {
  const quiet = repository('acme/quiet', { pushedAt: '2026-01-01T00:00:00.000Z' })
  const busy = repository('acme/busy', { pushedAt: '2026-12-01T00:00:00.000Z' })
  const used = repository('acme/used')
  const over = repository('acme/over', { credentialState: 'expired', pushedAt: '2025-01-01T00:00:00.000Z' })
  const choices = choicesOf([quiet, repository('acme/old', { archived: true }), busy, over, used], [holding(used)], IDS.user)
  expect(choices.map(one => one.name)).toEqual(['acme/used', 'acme/busy', 'acme/quiet', 'acme/over'])
  expect(choices.map(one => one.usedAt)).toEqual(['2026-11-30T10:00:00.000Z', null, null, null])
  expect(choices.map(one => one.isSignInOver)).toEqual([false, false, false, true])
})

describe('RepositorySearch', () => {
  function client(answer: (query: { query?: string }) => Promise<{ items: Repository[]; nextCursor: string | null }>) {
    const asked: (string | undefined)[] = []
    const call = ((_: string, input: { query: { query?: string } }) => {
      asked.push(input.query.query)
      return answer(input.query)
    }) as unknown as AgentsClient['call']
    return { client: { call }, asked }
  }
  const settled = () => new Promise(resolve => setTimeout(resolve, 5))
  test('reads the list for its first reader, counts it, and searches after the last key', async () => {
    const shop = repository('acme/shop')
    const { client: one, asked } = client(async ({ query }) => ({ items: query ? [shop] : [shop, repository('acme/api')], nextCursor: null }))
    const search = new RepositorySearch(one, IDS.acme, 1)
    const stop = search.subscribe(() => undefined)
    await settled()
    expect(search.getSnapshot()).toMatchObject({ status: 'ready', total: 2 })
    search.search('s')
    search.search('shop')
    await settled()
    expect(asked).toEqual([undefined, 'shop'])
    expect(search.getSnapshot()).toMatchObject({ items: [shop], answered: 'shop', total: 2 })
    stop()
  })
  test('more than a page has no count', async () => {
    const { client: one } = client(async () => ({ items: [repository('acme/shop')], nextCursor: 'more' }))
    const search = new RepositorySearch(one, IDS.acme)
    await search.read()
    expect(search.getSnapshot().total).toBeNull()
  })
  test('a late answer of an older search is dropped, and a failure can be tried again', async () => {
    const first = Promise.withResolvers<{ items: Repository[]; nextCursor: null }>()
    let fails = true
    const { client: one } = client(({ query }) => {
      if (!query) return first.promise
      if (fails) return Promise.reject(new PlatformApiError({ status: 503, code: 'internal' as never, message: 'no', routeId: 'repositories.list' }))
      return Promise.resolve({ items: [], nextCursor: null })
    })
    const search = new RepositorySearch(one, IDS.acme, 1)
    void search.read()
    search.search('api')
    await settled()
    first.resolve({ items: [repository('acme/shop')], nextCursor: null })
    await settled()
    expect(search.getSnapshot()).toMatchObject({ status: 'error', items: [] })
    fails = false
    await search.read()
    expect(search.getSnapshot()).toMatchObject({ status: 'ready', problem: null, answered: 'api' })
  })
})

describe('openChatWorkspace', () => {
  const shop = repository('acme/shop')
  const request: ChatRequest = { owner: 'x', text: 'hi', files: [], repository: shop, settings: { size: 'medium', timeZone: 'Europe/Berlin', limitUsd: null }, key: 'key-1' }
  function platform(items: Workspace[], create?: () => Promise<{ workspace: Workspace }>) {
    const created: unknown[] = []
    const call = (async (route: string, input: unknown, options: unknown) => {
      if (route === 'workspaces.list') return { items, nextCursor: null }
      created.push([route, input, options])
      return create!()
    }) as unknown as AgentsClient['call']
    const client = { call }
    return { client, created, store: new WorkspacesStore({ client, orgId: IDS.acme } as never) }
  }
  const open = (at: ReturnType<typeof platform>, mayCreate = true) =>
    openChatWorkspace({ client: at.client, store: at.store, userId: IDS.user, mayCreate, request, signal: new AbortController().signal })
  test('goes on in the one there is', async () => {
    const mine = holding(shop)
    const at = platform([mine])
    expect((await open(at, false))!.id).toBe(mine.id)
    expect(at.created).toEqual([])
  })
  test('else makes one, named after the repository, with the chosen size and zone and the key of the request', async () => {
    const made = holding(shop)
    const at = platform([], async () => ({ workspace: made }))
    expect(await open(at)).toBe(made)
    expect(at.created).toEqual([['workspaces.create', {
      params: { orgId: IDS.acme }, body: { name: 'shop', repositoryIds: [shop.id], timeZone: 'Europe/Berlin', resourceClass: 'medium' },
    }, { idempotencyKey: 'key-1' }]])
    expect(at.store.getSnapshot().items).toContainEqual(made)
  })
  test('nobody makes one who may not, and a refusal has its words', async () => {
    expect(await open(platform([]), false)).toBeNull()
    const refused = platform([], async () => { throw new PlatformApiError({ status: 404, code: 'not_found' as never, message: 'no', routeId: 'workspaces.create', details: { reason: 'repository_not_found' } } as never) })
    expect(await open(refused).catch(error => error)).toBeInstanceOf(ChatProblem)
  })
})

test('the limit that was chosen last is the next one; anything else in the browser is not', () => {
  const kept = new Map<string, string>()
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
  expect(defaultSettings(storage).limitUsd).toBe(5)
  for (const limit of [25, null]) {
    keepLimit(limit, storage)
    expect(defaultSettings(storage).limitUsd).toBe(limit)
  }
  kept.set('nexgile.web.chatLimit', '1000000')
  expect(defaultSettings(storage).limitUsd).toBe(5)
  expect([townOf('Europe/Berlin'), townOf('America/Argentina/Buenos_Aires'), townOf('UTC')]).toEqual(['Berlin', 'Buenos Aires', 'UTC'])
})
