/** The routes of the page Searches (SCN-2): what each role, a token and another organisation may do, wrong bodies, two at once, the estimate, the settings, and what a person sees who may not open a repository. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CODE_SEARCH_ROUTES } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { changeFlag } from '../../../flags/store.ts'
import { GitHubError } from '../../../modules/git/github/client.ts'
import { archiveOf } from '../../../specs/private-areas/__tests__/archive.ts'
import type { PrivateWorld } from '../../../specs/private-areas/__tests__/world.ts'
import { estimateSearch, limitFor } from '../estimate.ts'
import { registerSearchExportParts } from '../privacy.ts'
import { page, SearchWorld } from './search-world.ts'

setDefaultTimeout(60_000)
const s = new SearchWorld()
beforeAll(async () => void (await s.start('search-routes')))
afterAll(() => s.close())
beforeEach(async () => {
  await s.anew({ 'src/a/routes.ts': page('a', 'WEAK sql_injection A hole'), 'src/b/routes.ts': page('b', 'LOOKS sql_injection None') })
  await s.w.t.admin`delete from code_search_settings`
  s.w.clock.now += 61_000
})

const P = () => s.c.members.A
const SETTINGS = { atNight: true, eachMonth: true, beforeVersion: false, versionBranches: 'release/*', timeZone: 'Europe/Berlin', limitUsd: 20, nightLimitUsd: 5, notes: '', version: 0 }
const starts = () => ({ repositoryId: s.repositoryId, search: 'weaknesses', scope: 'all', limitUsd: 5 })
const audits = async (action: string) => [...(await s.w.t.admin`select actor_type as "actorType", actor_id as "actorId", target_id as "targetId", details from audit_events where org_id = ${s.A} and action = ${action} order by id`)]

describe('who may do what', () => {
  test('every route: all read, a Viewer changes nothing, only Owner and Admin the settings; another organisation gets 404', async () => {
    const id = await s.begin()
    await s.settle()
    const requests = {
      'codeSearches.list': ['GET', ''],
      'codeSearches.of': ['GET', `/repositories/${s.repositoryId}`],
      'codeSearches.settings': ['PUT', `/repositories/${s.repositoryId}/weaknesses`, SETTINGS],
      'codeSearches.estimate': ['POST', '/estimate', { repositoryId: s.repositoryId, search: 'weaknesses', scope: 'all' }],
      'codeSearches.start': ['POST', '', starts()],
      'codeSearches.get': ['GET', `/${id}`],
      'codeSearches.stop': ['POST', `/${id}/stop`],
      'codeSearches.continue': ['POST', `/${id}/continue`, {}],
    } satisfies Record<keyof typeof CODE_SEARCH_ROUTES, [string, string, unknown?]>
    const reads = ['codeSearches.list', 'codeSearches.of', 'codeSearches.get']
    const right: Record<string, number> = { 'codeSearches.start': 202, 'codeSearches.continue': 202 }
    for (const [route, [method, path, body]] of Object.entries(requests)) {
      const may = reads.includes(route) ? ['viewer', 'editor', 'admin', 'owner'] : route === 'codeSearches.settings' ? ['admin', 'owner'] : ['editor', 'admin', 'owner']
      for (const role of ['viewer', 'editor', 'admin', 'owner'] as const) {
        const { status, text } = await s.call(method, path, body, P()[role])
        // the second one of the settings is late, and a search that is over does not go on
        const wanted = !may.includes(role) ? [403] : route === 'codeSearches.settings' ? [200, 409] : route === 'codeSearches.continue' ? [202, 409] : [right[route] ?? 200]
        expect([route, role, wanted.includes(status) || `${status} ${text}`]).toEqual([route, role, true])
      }
      expect([route, (await s.w.call(null, method, s.path(path), body)).status]).toEqual([route, 401])
      const other = await s.call(method, path, body, s.c.members.B.owner)
      expect([route, other.status, other.text.includes(s.repositoryId)]).toEqual([route, 404, false])
      // in their own organisation the numbers of this one open nothing
      const inTheirs = await s.w.call(s.c.members.B.owner, method, s.path(path).replace(s.A, s.c.orgB.id), body)
      expect([route, route === 'codeSearches.list' ? inTheirs.body.items : inTheirs.status]).toEqual([route, route === 'codeSearches.list' ? [] : 404])
    }
  })

  test('what a role may do stands in the answer', async () => {
    const id = await s.begin()
    const viewer = (await s.call('GET', `/repositories/${s.repositoryId}`, undefined, P().viewer)).body
    expect(viewer).toMatchObject({ mayStart: false, mayManage: false, notReady: null })
    const [weaknesses, ...others] = viewer.searches
    expect(weaknesses).toMatchObject({ search: 'weaknesses', lastAt: null, latest: { id, mayStop: false }, settings: { atNight: false, version: 0, limitUsd: 20 }, open: null, notReady: null })
    // the others stand beside it, and nobody started or planned one of them
    expect(others.map((one: { search: string }) => one.search)).toEqual(['slow_places', 'unused_code', 'missing_tests', 'barriers'])
    for (const one of others) expect(one).toMatchObject({ latest: null, lastAt: null, open: null, settings: { atNight: false, eachMonth: false, beforeVersion: false, version: 0 } })
    const editor = (await s.call('GET', `/repositories/${s.repositoryId}`, undefined, P().editor)).body
    expect(editor).toMatchObject({ mayStart: true, mayManage: false })
    expect(editor.searches[0]).toMatchObject({ latest: { mayStop: true } })
  })

  test('tokens: by their right; one without it is told its name; a service token searches for the organisation', async () => {
    const [reads, writes, service, others] = await Promise.all([
      mintToken(s.w, s.A, P().editor, ['security:read']), mintToken(s.w, s.A, P().editor, ['security:write']), mintToken(s.w, s.A, P().owner, ['security:read', 'security:write'], { service: 'editor' }), mintToken(s.w, s.A, P().editor, ['repos:read']),
    ])
    expect((await callWith(s.w, reads, 'GET', s.path())).status).toBe(200)
    const refused = await callWith(s.w, reads, 'POST', s.path(), starts())
    expect([refused.status, refused.text.includes('security:write')]).toEqual([403, true])
    const none = await callWith(s.w, others, 'GET', s.path())
    expect([none.status, none.text.includes('security:read')]).toEqual([403, true])
    const mine = await callWith(s.w, writes, 'POST', s.path(), starts())
    expect([mine.status, mine.body.trigger, mine.body.requestedBy.userId]).toEqual([202, 'person', P().editor.userId])
    await callWith(s.w, writes, 'POST', s.path(`/${mine.body.id}/stop`))
    const theirs = await callWith(s.w, service, 'POST', s.path(), starts())
    expect([theirs.status, theirs.body.trigger, theirs.body.requestedBy]).toEqual([202, 'token', null])
    await s.settle()
    expect((await s.call('GET', `/${theirs.body.id}`)).body).toMatchObject({ status: 'completed', counts: { holds: 1 } })
    expect((await callWith(s.w, service, 'PUT', s.path(`/repositories/${s.repositoryId}/weaknesses`), SETTINGS)).status).toBeGreaterThanOrEqual(401)
    expect((await audits('code_search.started')).slice(-2).map((a) => a.actorId)).toEqual([writes.id, service.id])
  })

  test('a person who may not open the repository at the Git host sees nothing of its searches', async () => {
    const id = await s.begin()
    await s.w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${s.A}, true) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      for (const [method, path, body] of [['GET', `/${id}`], ['GET', `/repositories/${s.repositoryId}`], ['POST', `/${id}/stop`], ['POST', '', starts()], ['PUT', `/repositories/${s.repositoryId}/weaknesses`, SETTINGS], ['POST', '/estimate', { repositoryId: s.repositoryId, search: 'weaknesses', scope: 'all' }]] as const) {
        expect([method, path, (await s.call(method, path, body)).status]).toEqual([method, path, 404])
      }
      expect((await s.call('GET', '')).body.items).toEqual([])
      expect((await s.call('GET', `?repositoryId=${s.repositoryId}`)).body.items).toEqual([])
    } finally {
      await s.w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${s.A}`
    }
    expect((await s.row(id)).status).toBe('queued')
  })

  test('wrong bodies: 400 with the field, and nothing began', async () => {
    const wrong: Array<[string, string, unknown, string]> = [
      ['POST', '', undefined, 'body'], ['POST', '', {}, 'repositoryId'], ['POST', '', { ...starts(), search: 'everything' }, 'search'], ['POST', '', { ...starts(), scope: 'some' }, 'scope'], ['POST', '', { ...starts(), limitUsd: 0 }, 'limitUsd'],
      ['POST', '', { ...starts(), limitUsd: 1_001 }, 'limitUsd'], ['POST', '', { ...starts(), limitUsd: 5.001 }, 'limitUsd'], ['POST', '', { ...starts(), limitUsd: '5' }, 'limitUsd'], ['POST', '', { ...starts(), force: true }, 'force'],
      ['POST', '', { ...starts(), branch: '../x y' }, 'branch'], ['POST', '', { ...starts(), repositoryId: 'x' }, 'repositoryId'], ['POST', '/estimate', { repositoryId: s.repositoryId }, 'search'], ['GET', '?cursor=nonsense', undefined, 'cursor'], ['GET', '?limit=0', undefined, 'limit'],
      ['PUT', `/repositories/${s.repositoryId}/weaknesses`, { ...SETTINGS, timeZone: 'Mars/Base' }, 'timeZone'], ['PUT', `/repositories/${s.repositoryId}/weaknesses`, { ...SETTINGS, notes: 'x'.repeat(20_001) }, 'notes'],
      ['PUT', `/repositories/${s.repositoryId}/weaknesses`, { ...SETTINGS, versionBranches: '' }, 'versionBranches'], ['PUT', `/repositories/${s.repositoryId}/weaknesses`, { ...SETTINGS, version: undefined }, 'version'],
    ]
    for (const [method, path, body, field] of wrong) {
      const answer = await s.call(method, path, body)
      expect([method, path, field, answer.status, answer.text.includes(field)]).toEqual([method, path, field, 400, true])
    }
    expect((await s.call('POST', '', { ...starts(), repositoryId: crypto.randomUUID() })).status).toBe(404)
    expect((await s.call('GET', `/${crypto.randomUUID()}`)).status).toBe(404)
    expect((await s.call('GET', '')).body.items).toEqual([])
  })

  test('the switch off: no route is there', async () => {
    const id = await s.begin()
    const set = async (enabled: boolean) => {
      await changeFlag(s.w.t.db, 'cloud.weakness_search', () => ({ enabled, percent: enabled ? 100 : 0 }), { audit: s.w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'A test of the searches' })
      await s.w.deps.flags.refresh()
    }
    await set(false)
    try {
      for (const [method, path, body] of [['GET', ''], ['GET', `/${id}`], ['POST', '', starts()], ['POST', `/${id}/stop`]] as const) {
        const answer = await s.call(method, path, body)
        expect([path, answer.status, answer.body.error?.code]).toEqual([path, 403, 'feature_disabled'])
      }
    } finally {
      await set(true)
    }
  })
})

describe('start', () => {
  test('pressed twice, and by two people at the same moment: one search', async () => {
    const answers = await Promise.all([s.call('POST', '', starts()), s.call('POST', '', starts()), s.call('POST', '', starts(), P().editor)])
    expect(answers.map((a) => a.status)).toEqual([202, 202, 202])
    expect(new Set(answers.map((a) => a.body.id)).size).toBe(1)
    expect(await audits('code_search.started').then((rows) => rows.filter((a) => a.targetId === answers[0]!.body.id))).toHaveLength(1)
    // something else at the same time is refused with the reason
    const other = await s.call('POST', '', { ...starts(), branch: 'other' })
    expect([other.status, other.body.error.details]).toEqual([409, { reason: 'search_open', searchId: answers[0]!.body.id }])
  })
  test('the same request with the same Idempotency-Key is one', async () => {
    const headers = { 'Idempotency-Key': crypto.randomUUID() }
    const [a, b] = [await s.w.call(s.owner, 'POST', s.path(), starts(), headers), await s.w.call(s.owner, 'POST', s.path(), starts(), headers)]
    expect([a.status, b.status, a.body.id === b.body.id]).toEqual([202, 202, true])
  })
  test('the list, newest first, page by page', async () => {
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      ids.unshift(await s.begin())
      await s.call('POST', `/${ids[0]}/stop`)
    }
    const first = (await s.call('GET', '?limit=2')).body
    const second = (await s.call('GET', `?limit=2&cursor=${first.nextCursor}`)).body
    const third = (await s.call('GET', `?limit=2&cursor=${second.nextCursor}&repositoryId=${s.repositoryId}`)).body
    expect([...first.items, ...second.items, ...third.items].map((row: any) => row.id)).toEqual(ids)
    expect(third.nextCursor).toBeNull()
    // only the newest one can go on
    expect([...first.items, ...second.items].map((row: any) => row.mayContinue)).toEqual([true, false, false, false])
    expect((await s.call('POST', `/${ids[2]}/continue`, {})).status).toBe(409)
  })
})

describe('what it will cost', () => {
  const estimate = (scope: 'all' | 'changed' = 'all', branch = 'main') =>
    estimateSearch(s.env, s.A, { repository: { id: s.repositoryId, installationId: '', provider: 'github', fullName: 'acme/shop-demo', defaultBranch: 'main', htmlUrl: '' } as never, search: 'weaknesses', scope, branch })
  test('more code costs more; tests, libraries and pictures count for nothing', async () => {
    const small = await estimate()
    expect(small).toMatchObject({ why: null, scope: 'all', files: 2, head: s.git.branches.get('main') })
    s.git.push('main', { ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/m${i}/routes.ts`, page(`m${i}`, ...Array.from({ length: 6 }, (_, k) => `LOOKS x y${k}`))])) })
    const large = await estimate()
    expect(large.files).toBe(42)
    expect(large.usd!).toBeGreaterThan(small.usd! * 5)
    s.git.push('main', { 'node_modules/x/index.js': 'x'.repeat(90_000), 'src/a/routes.test.ts': page('t'), 'logo.png': 'x', 'docs/a.md': '# A' })
    expect((await estimate()).usd).toBe(large.usd)
    expect(large.suggestedLimitUsd).toBe(limitFor(large.usd!))
    expect(limitFor(0)).toBe(0.5)
    expect(limitFor(14)).toBe(19)
  })
  test('it reads a sample of the files, once: code without a way in or a dangerous place costs less, and one that cannot be read is guessed', async () => {
    const folder = (text: (i: number) => string) => Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`src/m${i % 20}/f${i}.ts`, text(i)]))
    const reads = () => s.git.count('readBlob')
    s.git.push('main', folder((i) => page(`m${i}`, ...Array.from({ length: 6 }, (_, k) => `LOOKS x y${k}`))))
    const before = reads()
    const busy = await estimate()
    expect(busy).toMatchObject({ why: null, files: 202 })
    expect(reads() - before).toBeGreaterThan(30)
    expect(reads() - before).toBeLessThanOrEqual(48)
    const again = reads()
    expect(await estimate()).toEqual(busy)
    expect(reads()).toBe(again)
    s.git.push('main', folder((i) => `export const words${i} = [${"'a quiet word', ".repeat(20)}]\n`))
    const quiet = await estimate()
    expect(quiet.files).toBe(202)
    expect(quiet.usd!).toBeLessThan(busy.usd! / 3)
    // the host shows the names, and no file any more: what is usual counts, and nobody is told that there is no number
    s.git.push('main', { 'src/m0/new.ts': 'export {}\n' })
    s.git.failNext('readBlob', new GitHubError('git.blob.get', 502, 'bad gateway'))
    const guessed = await estimate()
    expect(guessed).toMatchObject({ why: null, files: 203 })
    expect(guessed.usd!).toBeGreaterThan(0)
  })
  test('what changed since the last one, and nothing when nothing changed', async () => {
    expect((await estimate('changed')).scope).toBe('all')
    await s.begin()
    await s.settle()
    expect(await estimate('changed')).toMatchObject({ scope: 'changed', files: 0, usd: 0 })
    s.git.push('main', { 'src/c/routes.ts': page('c', 'LOOKS x y') })
    expect(await estimate('changed')).toMatchObject({ scope: 'changed', files: 1 })
  })
  test('a branch that is not there is refused, a plain Git server and a host that is away say so', async () => {
    await expect(estimate('all', 'nowhere')).rejects.toMatchObject({ code: 'validation_failed' })
    s.git.failNext('getBranchHead', new GitHubError('repos.branch', 502, 'bad gateway'))
    expect((await estimate()).why).toBe('host_unavailable')
    // the route without a Git host behind it
    const { status, body } = await s.call('POST', '/estimate', { repositoryId: s.repositoryId, search: 'weaknesses', scope: 'all' })
    expect([status, body]).toEqual([200, { usd: null, why: 'host_unavailable', scope: 'all', files: 0, parts: 0, suggestedLimitUsd: 20, model: expect.any(String), isPriceKnown: expect.any(Boolean) }])
  })
})

describe('the settings', () => {
  const put = (body: object, who = P().admin) => s.call('PUT', `/repositories/${s.repositoryId}/weaknesses`, body, who)
  test('are kept, plan the next night in the time zone of the person, and are written into the audit log once', async () => {
    const { status, body } = await put({ ...SETTINGS, notes: '  Only the shop calls /internal.  ' })
    expect(status).toBe(200)
    expect(body).toMatchObject({ atNight: true, version: 1, notes: 'Only the shop calls /internal.' })
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: 'numeric', hourCycle: 'h23' }).format(new Date(body.nextAt)))
    expect(hour).toBeGreaterThanOrEqual(1)
    expect(hour).toBeLessThan(4)
    // the same once more changes nothing
    expect((await put({ ...SETTINGS, version: 1, notes: 'Only the shop calls /internal.' })).body.version).toBe(1)
    expect((await audits('code_search.settings_changed')).filter((a) => a.targetId === s.repositoryId).map((a) => a.details)).toEqual([{ search: 'weaknesses', at_night: true, each_month: true, before_version: false, limit_usd: 20, night_limit_usd: 5, notes_changed: true }])
    // what the team wrote goes to the agents
    await s.begin()
    await s.settle()
    expect(s.questions.every((q) => q.request.prompt.includes('Only the shop calls /internal.'))).toBe(true)
    expect((await put({ ...SETTINGS, atNight: false, eachMonth: false, version: 1 })).body.nextAt).toBeNull()
  })
  test('two people change them at the same moment: the second one is told', async () => {
    const [a, b] = await Promise.all([put(SETTINGS), put({ ...SETTINGS, limitUsd: 30 }, P().owner)])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    expect([a, b].find((one) => one.status === 409)!.body.error.details).toEqual({ reason: 'changed_meanwhile', version: 1 })
  })
})

describe('in exports', () => {
  let tmp = ''
  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), 'export-searches-'))
    registerSearchExportParts(s.w.deps.git)
  })
  afterAll(() => rmSync(tmp, { recursive: true, force: true }))
  const archive = (who: 'owner' | 'editor', path: string) => archiveOf({ w: s.w, app: { deps: s.w.deps, call: s.w.call }, P: P() } as unknown as PrivateWorld, who as never, path, tmp)
  const rowsOf = (files: Record<string, string>, table: string) => (files[`tables/${table}.jsonl`] ?? '').split('\n').filter(Boolean).map((line) => JSON.parse(line))

  test('an organisation gets its searches and settings; a person those that they started; whoever may not open the repository gets none', async () => {
    await s.call('PUT', `/repositories/${s.repositoryId}/weaknesses`, { ...SETTINGS, notes: 'Only the shop calls it 🧨' })
    const mine = await s.begin({}, P().editor)
    await s.settle()
    const theirs = await s.begin()
    const files = await archive('owner', `/api/v1/orgs/${s.A}/exports`)
    expect(rowsOf(files, 'code_searches').map((r) => [r.id, r.status, r.requested_by, r.notes, r.limit_usd])).toEqual([[mine, 'completed', P().editor.userId, 'Only the shop calls it 🧨', 20], [theirs, 'queued', P().owner.userId, 'Only the shop calls it 🧨', 20]])
    expect(rowsOf(files, 'code_search_settings')).toEqual([expect.objectContaining({ repository_id: s.repositoryId, at_night: true, notes: 'Only the shop calls it 🧨', night_limit_usd: 5, changed_by: P().owner.userId })])
    expect(JSON.parse((await archive('editor', '/api/v1/me/export'))['code-searches.json']!)).toEqual([expect.objectContaining({ org_id: s.A, id: mine, repository_id: s.repositoryId, status: 'completed' })])
    await s.w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${s.A}, true) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const closed = await archive('owner', `/api/v1/orgs/${s.A}/exports`)
      expect([rowsOf(closed, 'code_searches'), rowsOf(closed, 'code_search_settings')]).toEqual([[], []])
      expect(closed['manifest.json']).toContain('only the searches of repositories')
    } finally {
      await s.w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${s.A}`
    }
  })
})
