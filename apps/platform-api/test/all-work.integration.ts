/**
 * The list of all work (CLI-8) on PostgreSQL: what runners tell of their chats and threads, and what a person reads of them. The runner's own
 * half, `WorkTeller`, runs here as it is; what a chat is comes from a stand-in of the workspace that says what the truth is.
 *
 * - Thirty minutes of made-up work in three workspaces, over a line that loses calls and answers: at the end no entry differs from its workspace,
 *   for a reader that asked for everything and for one that asked for the changes only.
 * - A list that begins anew, a call that comes twice, late or out of its order, a runner that was replaced, a database from before.
 * - Who sees and who answers: owner, editors, viewers, people who are not on the workspace, own roles, another organisation, guests, tokens.
 * - A workspace that sleeps: nothing of its list wakes it, and what was asked in the middle of a turn waits for nobody.
 * - Words, old words, deleted workspaces, 1,000 and more entries. The switch.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AllWorkAnswerResult, type AllWorkEntry, AllWorkList, AllWorkWaiting } from '@nexgile/platform-client'
import type { RunnerAllWork } from '@nexgile/platform-client/internal'
import { WorkTeller } from '../../cloud-runner/src/all-work.ts'
import { createPlatformApi } from '../../cloud-runner/src/platform-api.ts'
import { OWN_ROLES_FLAG } from '../src/authz/own-roles.ts'
import { ALL_WORK_FLAG } from '../src/cowork/all-work/service.ts'
import { sweepAllWork } from '../src/cowork/all-work/store.ts'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { insertCredential, newRunnerToken } from '../src/modules/runners/credentials.ts'
import { callWith, mintToken } from './helpers/api-tokens.ts'
import { createFakeRunnerCalls, type FakeRunnerCalls } from './helpers/fake-runner-calls.ts'
import { guestRows } from './helpers/guests.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const MINUTE = 60_000
/** In titles and reports of this test: no log line may hold it. */
const CONTENT = `the-thread-says-${Math.random().toString(36).slice(2)}`

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let runner: FakeRunnerCalls
let A = ''
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'outsider', Person>
const { rows, ...source } = staticFlagSource()
let flags: FlagService

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cli8')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, admin: c.members.A.admin, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  flags = new FlagService({ env: 'test', source, logger: w.deps.logger })
  rows.set(ALL_WORK_FLAG, { enabled: true, percent: 100 })
  await flags.start()
  runner = createFakeRunnerCalls()
  app = w.app({ deps: { flags, runnerCalls: { ...w.deps.runnerCalls, ...runner.deps } } })
}, 120_000)

afterAll(async () => {
  expect([...w.lines, ...app.lines].join('\n')).not.toContain(CONTENT)
  await w.close()
}, 60_000)

beforeEach(async () => {
  rows.set(ALL_WORK_FLAG, { enabled: true, percent: 100 })
  await flags.refresh()
  await w.t.admin`delete from workspace_access where org_id = ${A}`
  runner.calls.length = 0
  runner.onCall('allWork:answer', () => ({ result: 'taken' }))
})

let n = 0
async function workspace(people: Partial<Record<keyof typeof P, 'owner' | 'editor' | 'viewer'>> = { owner: 'owner', editor: 'editor', viewer: 'viewer' }, state = 'running') {
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${A}, ${`cli8-${String(++n).padStart(3, '0')}`}, ${P.owner.userId}, 'interactive', ${state === 'running' ? 'running' : 'stopped'}, ${state}, ${at}, 'fake', ${at})`
  for (const [who, role] of Object.entries(people)) {
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${A}, ${P[who as keyof typeof P].userId}, ${role!}, ${P.owner.userId}, ${at})`
  }
  return id
}

/** A runner of the workspace: its number and its token. */
async function runnerOf(workspaceId: string, orgId = A) {
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now += 1_000)
  const token = newRunnerToken('session')
  // There is one at a time
  await w.t.admin`update runner_instances set stopped_at = now() where workspace_id = ${workspaceId} and stopped_at is null`
  await w.t.admin`insert into runner_instances (id, org_id, workspace_id, resource_class, image, created_at, started_at) values (${id}, ${orgId}, ${workspaceId}, 'small', 'test', ${at}, ${at})`
  await w.t.db.withOrg(orgId, (tx) => insertCredential(tx, { workspaceId, runnerInstanceId: id, kind: 'session', token, at }))
  return { id, token }
}

const tellWith = (token: string, body: unknown) => app.request('/internal/v1/runner/work', { listener: 'internal', method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
async function tell(token: string, body: Partial<RunnerAllWork> & Pick<RunnerAllWork, 'list' | 'n'>): Promise<{ again: boolean }> {
  const res = await tellWith(token, { after: body.n - 1, isFirst: body.n === 1, isLast: body.n === 1, entries: [], gone: [], ...body })
  expect(res.status).toBe(200)
  return res.json() as Promise<{ again: boolean }>
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * MINUTE).toISOString()
function entry(id: string, more: Partial<AllWorkEntry> = {}): AllWorkEntry {
  return {
    kind: 'thread', id, project: { id: 'p1', name: 'Shop' }, title: `Fix the export ${id}`, state: 'finished', isWaiting: false, isInTurn: false, ask: null, doing: null, result: 'Done.',
    repository: 'acme/shop-demo', folder: null, branch: 'fix/export', costUsd: 0.25, pullRequest: null, isClosed: false, startedAt: minutesAgo(60), changedAt: minutesAgo(5), ...more,
  }
}
const asks = (id: string, more: Partial<AllWorkEntry> = {}) => entry(id, { state: 'waits', isWaiting: true, isInTurn: true, ask: { id: `ask-${id}`, kind: 'approve', does: 'run', text: 'bun test', reason: null }, result: null, ...more })
const wants = (id: string, more: Partial<AllWorkEntry> = {}) => entry(id, { state: 'waits', isWaiting: true, ask: { id: `words:${id}`, kind: 'question', text: 'Which one?', choices: ['CSV', 'JSON'] }, ...more })

const path = (rest = '', org = A) => `/api/v1/orgs/${org}/work${rest}`
async function list(who: Person, query: { after?: string; words?: string } = {}): Promise<AllWorkList> {
  const params = new URLSearchParams(Object.entries(query) as [string, string][]).toString()
  const answer = await app.call(who, 'GET', path(params && `?${params}`))
  expect(answer.status).toBe(200)
  return AllWorkList.parse(answer.body)
}
const waiting = async (who: Person) => AllWorkWaiting.parse((await app.call(who, 'GET', path('/waiting'))).body).waiting
const answer = (who: Person | null, ws: string, body: unknown, org = A) => app.call(who, 'POST', `/api/v1/orgs/${org}/workspaces/${ws}/work/answer`, body)
const idsOf = (l: AllWorkList) => l.entries.map((e) => e.id)
const yes = (id: string) => ({ kind: 'thread', id, askId: `ask-${id}`, answer: { isAllowed: true } })
const words = (id: string, text = 'JSON') => ({ kind: 'thread', id, askId: `words:${id}`, answer: { text } })

/** A reader that asks for the changes only, as the page does. */
function reader(who: Person) {
  const has = new Map<string, AllWorkEntry>()
  let cursor: string | undefined
  return {
    has,
    wholes: 0,
    async read() {
      const l = await list(who, cursor ? { after: cursor } : {})
      cursor = l.cursor
      if (l.isWhole) {
        this.wholes++
        has.clear()
      }
      const open = new Set(l.workspaces.map((x) => x.id))
      for (const { workspaceId, ...e } of l.entries) has.set(`${workspaceId}/${e.kind}/${e.id}`, e)
      for (const g of l.gone) has.delete(`${g.workspaceId}/${g.kind}/${g.id}`)
      for (const key of has.keys()) if (!open.has(key.split('/')[0]!)) has.delete(key)
      return l
    },
  }
}

describe('what the runners tell', () => {
  test('after thirty minutes of made-up work over a bad line no entry differs from its workspace', async () => {
    let seed = 20_377
    const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
    const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)]!
    const lost = { asked: 0, answered: 0 }
    const worlds = await Promise.all([1, 2, 3].map(async (number) => {
      const ws = await workspace()
      const { token } = await runnerOf(ws)
      const truth = new Map<string, AllWorkEntry>()
      for (let i = 0; i < 120; i++) truth.set(`w${number}-${i}`, entry(`w${number}-${i}`))
      const make = () => new WorkTeller({
        api: createPlatformApi({
          baseUrl: 'http://platform', retries: 0, logs: 'failures',
          fetch: async (url, init) => {
            const isLost = random()
            if (isLost < 0.1) throw new Error(`lost before ${++lost.asked}`)
            const res = await app.request(new URL(url).pathname, { listener: 'internal', ...(init as RequestInit) })
            if (isLost < 0.2) throw new Error(`lost after ${++lost.answered}`)
            return res
          },
        }),
        token: () => token, workspace: () => ({ id: 'w', name: 'w', root: '/w' }),
        work: () => ({ entries: async () => [...truth.values()], answer: async () => 'over', tell: async () => 'gone' }),
      })
      return { ws, truth, make, teller: make() }
    }))
    const everything = reader(P.editor)
    let next = 1_000
    // a round is three seconds of work
    for (let round = 0; round < 600; round++) {
      w.clock.now += 3_000
      const at = pick(worlds)
      for (let i = 0; i < 3; i++) {
        const id = pick([...at.truth.keys()])
        const what = random()
        if (what < 0.1) at.truth.delete(id)
        else if (what < 0.25) at.truth.set(`new-${next}`, entry(`new-${next++}`, { state: 'works', isInTurn: true, doing: 'Reads the code' }))
        else at.truth.set(id, pick([asks, wants, entry])(id, { title: `${CONTENT} ${round}`, changedAt: minutesAgo(30 - round / 20) }))
      }
      // now and then the program of a runner is another one
      if (random() < 0.01) at.teller = at.make()
      await at.teller.tell()
      if (round % 20 === 0) await everything.read()
    }
    expect(lost.asked).toBeGreaterThan(20)
    expect(lost.answered).toBeGreaterThan(20)
    // the line is good again for three calls
    for (const at of worlds) while (true) {
      const before = JSON.stringify(lost)
      await at.teller.tell()
      if (JSON.stringify(lost) === before) break
    }
    await everything.read()
    const truth = Object.fromEntries(worlds.flatMap(({ ws, truth: all }) => [...all].map(([id, e]) => [`${ws}/thread/${id}`, e])))
    expect(Object.fromEntries(everything.has)).toEqual(truth)
    expect(everything.wholes).toBe(1)
    const fresh = reader(P.owner)
    await fresh.read()
    expect(Object.fromEntries(fresh.has)).toEqual(truth)
    expect(await waiting(P.editor)).toBe(Object.values(truth).filter((e) => e.isWaiting).length)
  }, 180_000)

  test('a call that comes twice, late or without the one before it; a list of another runner; one that begins anew', async () => {
    const ws = await workspace({ editor: 'editor' })
    const old = await runnerOf(ws)
    const [one, two] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const titles = async () => (await list(P.editor)).entries.map((e) => `${e.id}:${e.title}`).sort()
    expect(await tell(old.token, { list: one, n: 1, entries: [entry('a', { title: 'A' }), entry('b', { title: 'B' })] })).toEqual({ again: false })
    // the answer to the second one is lost, and the third says what it said and more; then the second arrives once more
    const second = { list: one, n: 2, after: 1, entries: [entry('a', { title: 'A2' })] }
    expect(await tell(old.token, second)).toEqual({ again: false })
    expect(await tell(old.token, { list: one, n: 3, after: 1, entries: [entry('a', { title: 'A3' })], gone: [{ kind: 'thread', id: 'b' }] })).toEqual({ again: false })
    expect(await tell(old.token, second)).toEqual({ again: false })
    expect(await titles()).toEqual(['a:A3'])
    // one that names an earlier call that never came
    expect(await tell(old.token, { list: one, n: 6, after: 5, entries: [entry('a', { title: 'A6' })] })).toEqual({ again: true })
    expect(await tell(old.token, { list: two, n: 2, after: 1, entries: [entry('a', { title: 'other' })] })).toEqual({ again: true })
    expect(await titles()).toEqual(['a:A3'])

    // The next runner: what its list does not hold goes with its last call, not before
    const now = await runnerOf(ws)
    expect(await tell(now.token, { list: two, n: 1, isLast: false, entries: [entry('c', { title: 'C' })] })).toEqual({ again: false })
    expect(await titles()).toEqual(['a:A3', 'c:C'])
    // whatever the one before still says is not heard
    expect((await tellWith(old.token, { list: one, n: 4, after: 3, isFirst: false, isLast: false, entries: [entry('a', { title: 'A4' })], gone: [] })).status).toBe(401)
    expect(await titles()).toEqual(['a:A3', 'c:C'])
    expect(await tell(now.token, { list: two, n: 2, isLast: true, entries: [entry('d', { title: 'D' })] })).toEqual({ again: false })
    expect(await titles()).toEqual(['c:C', 'd:D'])

    // Two first calls at the same moment, and one that names an entry twice
    const other = await workspace({ editor: 'editor' })
    const { token } = await runnerOf(other)
    await Promise.all([one, two, Bun.randomUUIDv7()].map((l) => tell(token, { list: l, n: 1, entries: [entry('x', { title: 'first' }), entry('x', { title: 'last' })] })))
    expect((await list(P.editor)).entries.filter((e) => e.workspaceId === other).map((e) => e.title)).toEqual(['last'])
  })

  test('only a runner tells, only of its own workspace, and only in the form that was agreed', async () => {
    const ws = await workspace({ editor: 'editor' })
    const { id, token } = await runnerOf(ws)
    const body = { list: Bun.randomUUIDv7(), n: 1, after: 0, isFirst: true, isLast: true, entries: [entry('a')], gone: [] }
    expect((await tellWith('nrs_wrong', body)).status).toBe(401)
    expect((await app.call(P.owner, 'POST', '/internal/v1/runner/work', body)).status).toBe(404)
    for (const bad of [{ ...body, workspaceId: ws }, { ...body, n: 0 }, { ...body, list: 'x' }, { ...body, entries: [{ ...entry('a'), title: 'x'.repeat(201) }] }, { ...body, entries: [{ ...entry('a'), pullRequest: { number: 1, url: 'javascript:alert(1)', state: null } }] }, { ...body, entries: Array.from({ length: 51 }, (_, i) => entry(`e${i}`)) }]) {
      expect((await tellWith(token, bad)).status).toBe(400)
    }
    expect((await list(P.editor)).entries).toEqual([])
    await w.t.admin`update runner_instances set stopped_at = now() where id = ${id}`
    expect((await tellWith(token, body)).status).toBe(401)
    expect((await list(P.editor)).entries).toEqual([])
  })
})

describe('what a person reads', () => {
  test('what changed since, also from a workspace that they may open since a moment ago; what they lost is gone at once', async () => {
    const [mine, later] = [await workspace({ editor: 'editor' }), await workspace({ owner: 'owner' })]
    const [a, b] = [await runnerOf(mine), await runnerOf(later)]
    const [la, lb] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await tell(a.token, { list: la, n: 1, entries: [entry('a1'), entry('a2')] })
    await tell(b.token, { list: lb, n: 1, entries: [entry('b1')] })
    // as if both were told long ago
    await w.t.admin`update work_entries set told_at = told_at - interval '10 minutes'`
    const r = reader(P.editor)
    expect((await r.read()).isWhole).toBe(true)
    const quiet = await r.read()
    expect([quiet.isWhole, quiet.entries, quiet.gone]).toEqual([false, [], []])
    await tell(a.token, { list: la, n: 2, entries: [entry('a1', { title: 'New' })], gone: [{ kind: 'thread', id: 'a2' }] })
    const changed = await r.read()
    expect([changed.isWhole, idsOf(changed), changed.gone]).toEqual([false, ['a1'], [{ workspaceId: mine, kind: 'thread', id: 'a2' }]])
    // An entry that is told as it was before is no change
    await w.t.admin`update work_entries set told_at = told_at - interval '10 minutes'`
    await tell(a.token, { list: la, n: 3, entries: [entry('a1', { title: 'New', startedAt: changed.entries[0]!.startedAt, changedAt: changed.entries[0]!.changedAt })] })
    expect((await r.read()).entries).toEqual([])

    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${later}, ${A}, ${P.editor.userId}, 'viewer', ${P.owner.userId}, now())`
    const more = await r.read()
    expect([more.isWhole, [...r.has.values()].map((e) => e.id).sort()]).toEqual([true, ['a1', 'b1']])
    expect(more.workspaces.map(({ id, isAwake, mayApprove, mayStart }) => ({ id, isAwake, mayApprove, mayStart }))).toEqual([
      { id: mine, isAwake: true, mayApprove: true, mayStart: true }, { id: later, isAwake: true, mayApprove: false, mayStart: false },
    ])
    await w.t.admin`delete from workspace_access where workspace_id = ${mine}`
    const less = await r.read()
    expect([less.workspaces.map((x) => x.id), [...r.has.values()].map((e) => e.id)]).toEqual([[later], ['b1']])
  })

  test('a mark that is old, of something else or made up gets the whole list', async () => {
    const ws = await workspace({ editor: 'editor' })
    const { token } = await runnerOf(ws)
    await tell(token, { list: Bun.randomUUIDv7(), n: 1, entries: [entry('a')] })
    const { cursor } = await list(P.editor)
    const [time, which] = cursor.split('.') as [string, string]
    expect((await list(P.editor, { after: cursor })).isWhole).toBe(false)
    const hourAgo = (parseInt(time, 36) - 60 * MINUTE).toString(36)
    for (const after of [`${hourAgo}.${which}`, `${time}.${'x'.repeat(16)}`, 'nonsense', "'; drop table work_entries; --"]) expect([after, (await list(P.editor, { after })).isWhole]).toEqual([after, true])
    expect((await app.call(P.editor, 'GET', path(`?after=${'x'.repeat(101)}`))).status).toBe(400)
  })

  test('nothing of the list wakes a workspace, and one that sleeps asks for nothing that began in a turn', async () => {
    const ws = await workspace({ editor: 'editor' })
    const { id, token } = await runnerOf(ws)
    await tell(token, { list: Bun.randomUUIDv7(), n: 1, entries: [asks('turn'), wants('between'), entry('done')] })
    expect(await waiting(P.editor)).toBe(2)
    await w.t.admin`update workspaces set state = 'stopped', desired_state = 'stopped' where id = ${ws}`
    const { workspaces, entries } = await list(P.editor)
    expect([workspaces[0]!.isAwake, entries.length, await waiting(P.editor)]).toEqual([false, 3, 1])
    expect((await answer(P.editor, ws, yes('turn'))).body).toEqual({ result: 'over' })
    expect(runner.calls).toEqual([])
    // An answer that counts does wake it
    expect((await answer(P.editor, ws, words('between'))).body).toEqual({ result: 'taken' })
    expect(runner.calls.map(({ channel, wake }) => [channel, wake])).toEqual([['allWork:answer', true]])
    // It runs again: until the new runner told its list, the turn of before is still no turn
    await w.t.admin`update runner_instances set stopped_at = now() where id = ${id}`
    await w.t.admin`update workspaces set state = 'running', desired_state = 'running' where id = ${ws}`
    expect([(await list(P.editor)).workspaces[0]!.isAwake, await waiting(P.editor)]).toEqual([false, 1])
    const next = await runnerOf(ws)
    await tell(next.token, { list: Bun.randomUUIDv7(), n: 1, entries: [asks('turn')] })
    expect([(await list(P.editor)).workspaces[0]!.isAwake, await waiting(P.editor)]).toEqual([true, 1])
  })

  test('words find an entry, also an old one, in whatever case and with whatever accents; signs of the database are signs', async () => {
    const ws = await workspace({ editor: 'editor' })
    const { token } = await runnerOf(ws)
    await tell(token, { list: Bun.randomUUIDv7(), n: 1, entries: [
      entry('one', { title: 'Prüfe die Rechnungen', pullRequest: { number: 214, url: 'https://github.com/acme/shop-demo/pull/214', state: 'merged' } }),
      entry('two', { title: '100% of_it', result: 'Wrote the export' }), wants('three', { title: 'Something else', branch: 'x' }),
    ] })
    const found = async (text: string) => idsOf(await list(P.editor, { words: text })).sort()
    expect(await found('PRUFE rechnung')).toEqual(['one'])
    expect(await found('#214')).toEqual(['one'])
    expect(await found('export')).toEqual(['one', 'two'])
    expect(await found('which one')).toEqual(['three'])
    expect(await found('100%')).toEqual(['two'])
    expect(await found('f_i')).toEqual(['two'])
    expect(await found("'")).toEqual([])
    expect(await found('acme shop-demo Shop')).toEqual(['one', 'three', 'two'])
    for (const bad of ['', '%20', 'x'.repeat(201)]) expect((await app.call(P.editor, 'GET', path(`?words=${bad}`))).status).toBe(400)
  })

  test('a workspace with more than anybody reads: what waits and works comes first, then what changed last', async () => {
    const ws = await workspace({ editor: 'editor' })
    const { token } = await runnerOf(ws)
    const l = Bun.randomUUIDv7()
    const all = Array.from({ length: 2_450 }, (_, i) => entry(`e${i}`, { title: `Number ${i}`, changedAt: minutesAgo(i + 10) }))
    all[2_300] = asks('e2300', { changedAt: minutesAgo(2_310) })
    all[2_301] = entry('e2301', { state: 'works', isInTurn: true, changedAt: minutesAgo(2_311) })
    for (let i = 0; i * 50 < all.length; i++) await tell(token, { list: l, n: i + 1, isLast: (i + 1) * 50 >= all.length, entries: all.slice(i * 50, (i + 1) * 50) })
    const first = await list(P.editor)
    expect([first.entries.length, first.hasMore, idsOf(first).slice(0, 4)]).toEqual([1_000, true, ['e2300', 'e2301', 'e0', 'e1']])
    const [{ count }] = (await w.t.admin`select count(*)::int as count from work_entries where workspace_id = ${ws} and entry is not null`) as [{ count: number }]
    expect(count).toBe(2_200)
    const old = await list(P.editor, { words: 'number 1888' })
    expect([idsOf(old), old.hasMore]).toEqual([['e1888'], false])
    const many = await list(P.editor, { words: 'number' })
    expect([many.entries.length, many.hasMore]).toEqual([200, true])
    const times: number[] = []
    for (let i = 0; i < 20; i++) {
      const began = performance.now()
      await list(P.editor)
      times.push(performance.now() - began)
    }
    const p95 = times.sort((a, b) => a - b)[18]!
    console.log(`1,000 of 2,200 entries read: p95 ${Math.round(p95)} ms`)
    expect(p95).toBeLessThan(1_000)
  })
})

describe('who sees it and who answers', () => {
  test('owner, editor, viewer, a colleague who is not on the workspace, another organisation, nobody', async () => {
    const ws = await workspace()
    const { token } = await runnerOf(ws)
    await tell(token, { list: Bun.randomUUIDv7(), n: 1, entries: [asks('a'), wants('b')] })
    const seen = async (who: Person) => [(await list(who)).entries.length, await waiting(who)]
    expect(await Promise.all([P.owner, P.editor, P.viewer, P.admin].map(seen))).toEqual([[2, 2], [2, 2], [2, 0], [0, 0]])
    for (const who of [P.outsider, null]) {
      const status = who ? 404 : 401
      expect((await app.call(who, 'GET', path())).status).toBe(status)
      expect((await app.call(who, 'GET', path('/waiting'))).status).toBe(status)
      expect((await answer(who, ws, yes('a'))).status).toBe(status)
    }
    expect([(await answer(P.viewer, ws, yes('a'))).status, (await answer(P.viewer, ws, words('b'))).status, (await answer(P.admin, ws, yes('a'))).status]).toEqual([403, 403, 404])
    // another organisation's name in the address does not help its owner
    expect((await answer(P.outsider, ws, yes('a'), c.orgB.id)).status).toBe(404)
    expect(runner.calls).toEqual([])
    expect((await answer(P.editor, ws, yes('a'))).body).toEqual({ result: 'taken' })
    expect(runner.calls[0]).toMatchObject({ service: 'all-work', channel: 'allWork:answer', actingFor: { userId: P.editor.userId }, target: { orgId: A, workspaceId: ws } })
    expect(runner.calls[0]!.args).toEqual([{ ...yes('a'), name: expect.any(String) }])
  })

  test('an own role: who may approve answers what is asked in a turn, who may start work answers the others', async () => {
    const ws = await workspace({ viewer: 'editor' })
    const { token } = await runnerOf(ws)
    await tell(token, { list: Bun.randomUUIDv7(), n: 1, entries: [asks('a'), wants('b')] })
    const may = async (rights: string[]) => {
      await w.t.admin`delete from org_roles where org_id = ${A}`
      const roleId = Bun.randomUUIDv7()
      await w.t.admin`insert into org_roles (org_id, id, name, rights, known) values (${A}, ${roleId}, 'Answers', ${rights}, ${rights})`
      await w.t.admin`insert into org_role_grants (org_id, id, role_id, user_id) values (${A}, gen_random_uuid(), ${roleId}, ${P.viewer.userId})`
      return [await waiting(P.viewer), (await answer(P.viewer, ws, yes('a'))).status, (await answer(P.viewer, ws, words('b'))).status]
    }
    try {
      rows.set(OWN_ROLES_FLAG, { enabled: true, percent: 100 })
      await flags.refresh()
      expect(await may(['cowork.approve'])).toEqual([1, 200, 403])
      expect(await may(['cowork.threads.start'])).toEqual([1, 403, 200])
      expect(await may(['cowork.files.change'])).toEqual([0, 403, 403])
      expect(await may(['cowork.approve', 'cowork.threads.start'])).toEqual([2, 200, 200])
    } finally {
      rows.delete(OWN_ROLES_FLAG)
      await flags.refresh()
      await w.t.admin`delete from org_roles where org_id = ${A}`
    }
  })

  test('tokens: a person with a scope for workspaces reads and answers, a service token does not; a guest finds nothing', async () => {
    const ws = await workspace()
    const { token } = await runnerOf(ws)
    await tell(token, { list: Bun.randomUUIDv7(), n: 1, entries: [asks('a')] })
    const as = async (scopes: string[], service?: 'editor') => {
      const { token: secret } = await mintToken(w, A, P.editor, scopes, service ? { service } : {}).then((t) => ({ token: t }))
      return [(await callWith(app, secret, 'GET', path())).status, (await callWith(app, secret, 'POST', `/api/v1/orgs/${A}/workspaces/${ws}/work/answer`, yes('a'))).status]
    }
    expect(await as(['workspaces:read'])).toEqual([200, 403])
    expect(await as(['workspaces:write'])).toEqual([403, 200])
    expect(await as(['workspaces:connect'])).toEqual([200, 200])
    expect(await as(['skills:read'])).toEqual([403, 403])
    expect(await as(['workspaces:write'], 'editor')).toEqual([403, 403])
    const [event] = (await w.t.admin`select actor_type, details, target_id from audit_events where org_id = ${A} and action = 'workspace.work_answered' order by occurred_at desc limit 1`) as [Record<string, unknown>]
    expect(event).toMatchObject({ actor_type: 'api_token', target_id: ws, details: { kind: 'thread', id: 'a', answer: 'allowed' } })

    const email = `cli8-guest-${Date.now().toString(36)}@guests.test`
    const guest = await w.signIn(email)
    const projectId = Bun.randomUUIDv7()
    await w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${projectId}, ${A}, 'CLIW', 'Guests', 'private', ${P.owner.userId})`
      await tx`insert into spec_project_members (project_id, org_id, user_id, role) values (${projectId}, ${A}, ${P.owner.userId}, 'owner')`
    })
    await guestRows(w.t.admin, { orgId: A, projectId, by: P.owner.userId, userId: guest.userId, email, role: 'editor', now: w.clock.now })
    expect([(await app.call(guest, 'GET', path())).status, (await answer(guest, ws, yes('a'))).status]).toEqual([404, 404])
  })
})

describe('an answer', () => {
  test('one that is over is not taken to the workspace; what the workspace says of the others', async () => {
    const ws = await workspace()
    const { token } = await runnerOf(ws)
    await tell(token, { list: Bun.randomUUIDv7(), n: 1, entries: [asks('a'), entry('done')] })
    for (const late of [{ ...yes('a'), askId: 'ask-before' }, yes('done'), yes('unknown'), { ...yes('a'), kind: 'chat' }]) expect((await answer(P.owner, ws, late)).body).toEqual({ result: 'over' })
    expect(runner.calls).toEqual([])
    for (const bad of [{ ...yes('a'), answer: { text: '  ' } }, { ...yes('a'), answer: {} }, { ...yes('a'), answer: { isAllowed: true, text: 'x' } }, { ...yes('a'), always: true }, {}, null]) expect((await answer(P.owner, ws, bad)).status).toBe(400)

    const audited = async () => ((await w.t.admin`select 1 from audit_events where target_id = ${ws} and action = 'workspace.work_answered'`) as unknown[]).length
    const gives = async (said: () => unknown) => {
      runner.onCall('allWork:answer', said)
      const { status, body } = await answer(P.owner, ws, yes('a'))
      return [status, body.result ?? body.error?.details?.reason]
    }
    const fails = (...args: ConstructorParameters<typeof RunnerCallError>) => () => { throw new RunnerCallError(...args) }
    expect(await gives(() => ({ result: 'over' }))).toEqual([200, 'over'])
    expect(await gives(() => ({ yes: 1 }))).toEqual([503, 'runner_answer_invalid'])
    for (const code of ['CHANNEL_NOT_FOUND', 'handshake_refused', 'NOT_OFFERED_IN_CLOUD']) expect(await gives(fails('refused', 'x', code))).toEqual([409, 'workspace_outdated'])
    expect(await gives(fails('workspace_unavailable', 'x', 'starting'))).toEqual([503, 'workspace_starting'])
    expect(await gives(fails('workspace_unavailable', 'x', 'failed'))).toEqual([409, 'workspace_unavailable'])
    expect(await audited()).toBe(0)
    expect(await gives(() => ({ result: 'taken' }))).toEqual([200, 'taken'])
    expect(await audited()).toBe(1)
  })
})

describe('what goes', () => {
  test('the rows of a deleted workspace, and the last words of what nobody went on with for thirty days', async () => {
    const [kept, deleted] = [await workspace(), await workspace()]
    const [a, b] = [await runnerOf(kept), await runnerOf(deleted)]
    const old = entry('old', { title: 'Old one', result: `${CONTENT} long ago`, changedAt: minutesAgo(31 * 24 * 60) })
    await tell(a.token, { list: Bun.randomUUIDv7(), n: 1, entries: [old, entry('young', { result: 'Wrote it' })] })
    await tell(b.token, { list: Bun.randomUUIDv7(), n: 1, entries: [entry('x')] })
    await w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted' where id = ${deleted}`
    expect(await sweepAllWork(w.t.db, new Date(), 1)).toBeGreaterThanOrEqual(3)
    expect(((await w.t.admin`select 1 from work_entries where workspace_id = ${deleted} union all select 1 from work_lists where workspace_id = ${deleted}`) as unknown[]).length).toBe(0)
    const { entries } = await list(P.owner)
    expect(entries.map(({ id, result }) => [id, result])).toEqual([['young', 'Wrote it'], ['old', null]])
    expect(idsOf(await list(P.owner, { words: 'long ago' }))).toEqual([])
    expect(idsOf(await list(P.owner, { words: 'old one' }))).toEqual(['old'])
    expect(await sweepAllWork(w.t.db, new Date())).toBe(0)
  })

  test('switched off: no route answers, and a runner tells nothing', async () => {
    const ws = await workspace()
    const { token } = await runnerOf(ws)
    await tell(token, { list: Bun.randomUUIDv7(), n: 1, entries: [asks('a')] })
    rows.set(ALL_WORK_FLAG, { enabled: false, percent: 0 })
    await flags.refresh()
    for (const { status, body } of [await app.call(P.owner, 'GET', path()), await app.call(P.owner, 'GET', path('/waiting')), await answer(P.owner, ws, yes('a'))]) expect([status, body.error.code]).toEqual([403, 'feature_disabled'])
    expect((await tellWith(token, { list: Bun.randomUUIDv7(), n: 1, after: 0, isFirst: true, isLast: true, entries: [], gone: [] })).status).toBe(403)
    expect(runner.calls).toEqual([])
  })
})
