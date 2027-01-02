/**
 * DOR-2 (#2307) on PostgreSQL, over HTTP: threads are started, followed, answered and stopped with a token, for people, for tokens of the
 * organisation, and with everything that is wrong about a call. What a thread does at its runner, threads.integration.ts and
 * jobs.integration.ts test; the calls to a caller's address, callbacks.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import type { CoworkThread } from '@nexgile/platform-client'
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember } from '../../../../../test/helpers/two-orgs.ts'
import { RunnerCallError } from '../../../../modules/runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../../../../modules/runners/errors.ts'
import { WAITING_PER_CALLER } from '../follow.ts'
import { WORK_JOB } from '../../service.ts'
import { apiWorld, type ApiWorld, type Token, type Who } from './world.ts'

setDefaultTimeout(60_000)
const MINUTE = 60_000
const HOUR = 60 * MINUTE

let T: ApiWorld
let ravi: Token
let viewer: Token
beforeAll(async () => {
  T = await apiWorld('dor2')
  ravi = await T.token('personal', T.P.ravi)
  viewer = await T.token('personal', T.P.viewer, ['threads:read', 'threads:write'])
}, 120_000)
afterAll(async () => {
  await T?.close()
})
afterEach(() => {
  Object.assign(T.instead, { start: null, send: null, read: null, inside: null })
  T.env.tokenLimits = { perHour: 30, perDay: 200 }
  T.flags['cloud.start_outside'] = true
})

const TASK = 'Fix the red test in cart.test.ts.'
const start = (who: Who, body: Record<string, unknown> = {}, key?: string) => T.get('threads.start', who, { body: { workspaceId: T.WS.ravi, task: TASK, ...body }, ...(key ? { key } : {}) })
/** One that works at its runner. */
async function working(who: Who, body: Record<string, unknown> = {}): Promise<CoworkThread> {
  const { id } = await start(who, body)
  expect(await T.jobs(WORK_JOB, id)).toEqual([null])
  return T.get('threads.read', who, { threadId: id })
}
/** Follows a thread as a script does: one call after the other, each with the version that it knows, until it is where the script wants it. */
async function follow(who: Who, from: CoworkThread, until: (t: CoworkThread) => boolean): Promise<{ thread: CoworkThread; calls: number }> {
  let [thread, calls] = [from, 0]
  while (!until(thread)) {
    thread = await T.get('threads.read', who, { threadId: from.id, query: `waitFor=change&seconds=20&version=${thread.version}` })
    calls += 1
  }
  return { thread, calls }
}
const refused = async (who: Who, method: string, path: string, body?: unknown, headers?: Record<string, string>) => {
  const got = await T.api(who, method, path, body, headers)
  return [got.status, got.body.error?.code, got.body.error?.details?.reason ?? got.body.error?.details?.limitKey ?? null]
}
const one = (id: string, rest = '') => T.path(`/${id}${rest}`)

describe('from a script', () => {
  test('starts a thread, follows it to its pull request and reads the report, with four calls', async () => {
    const started = await start(ravi, { workspaceId: undefined, repository: T.repos.app.name, title: 'Cart test' }, 'build-77')
    expect(started).toMatchObject({ created: true, otherWorkspaces: [], state: 'queued', title: 'Cart test', door: 'api', from: 'build', service: false, person: { userId: T.P.ravi.userId }, workspace: { id: T.WS.ravi, choice: 'holds_repository' }, repository: T.repos.app.name, budgetUsd: 5 })

    // it is answered at each change, not at the end of its time
    const t0 = performance.now()
    const [{ thread: works, calls }] = await Promise.all([follow(ravi, started, (t) => t.state === 'working'), T.jobs(WORK_JOB, started.id)])
    expect(works.version).toBeGreaterThan(started.version)
    expect(calls).toBeLessThanOrEqual(2)

    const pr = { url: `https://github.com/${T.repos.app.name}/pull/9`, number: 9, title: 'Cart test', state: 'open', checks: 'passing', at: new Date(T.w.clock.now).toISOString() }
    const follows = follow(ravi, works, (t) => t.endedAt !== null)
    await T.say(started.id, { ...T.report('finished', 'The test waited for the wrong price. It waits for the right one now.'), pr: pr as never })
    const { thread: ended } = await follows
    expect(performance.now() - t0).toBeLessThan(10_000)
    expect(ended).toMatchObject({ state: 'finished', report: 'The test waited for the wrong price. It waits for the right one now.', pullRequest: { url: pr.url, number: 9, state: 'open' }, endedAt: expect.any(String) })
    expect((await T.get('threads.messages', ravi, { threadId: started.id })).items[0]).toMatchObject({ from: 'person', text: TASK })
    expect(await T.get('threads.changes', ravi, { threadId: started.id })).toMatchObject({ state: 'read', base: 'main' })
  })

  test('the same key again, one after the other and at the same moment, is one thread; without a key each call is a new one', async () => {
    const both = await Promise.all([1, 2].map(() => T.api(ravi, 'POST', T.path(), { workspaceId: T.WS.ravi, task: TASK }, { 'idempotency-key': 'build-78' })))
    // whoever is second while the first is still answered hears that, and asks again
    expect(both.map(({ status }) => status).sort()).toBeOneOf([[202, 202], [202, 409]])
    const a = await start(ravi, {}, 'build-78')
    expect(both.filter(({ status }) => status === 202).map(({ body }) => body.id)).toEqual(both.filter(({ status }) => status === 202).map(() => a.id))
    const later = await start(ravi, { task: 'Something else' }, 'build-78').catch((err: Error) => err.message)
    // the key of a request answers the request: another one with it is refused, as everywhere in the API
    expect(later).toContain('409')
    const [c, d] = [await start(ravi), await start(ravi)]
    expect(c.id).not.toBe(d.id)
    // the key belongs to the token
    const other = await T.token('personal', T.P.ravi, undefined, { name: 'other' })
    expect((await start(other, {}, 'build-78')).id).not.toBe(a.id)
    // and stays its thread's when the answer of the first request is forgotten, a day later
    const first = T.app
    T.app = T.w.app()
    expect(await start(ravi, {}, 'build-78')).toMatchObject({ id: a.id, created: false })
    await T.app.deps.threadFollowers.close()
    T.app = first
    const rows = (await T.w.t.admin`select count(*)::int as n from cowork_threads where door_key like ${`%:build-78`}`) as Array<{ n: number }>
    expect(rows[0]!.n).toBe(2)
  })

  test('a person who is signed in uses the same routes, with the same answers', async () => {
    const mine = await start(T.P.dana, { workspaceId: T.WS.dana })
    expect(mine).toMatchObject({ from: null, person: { userId: T.P.dana.userId }, service: false })
    expect((await T.get('threads.read', T.P.dana, { threadId: mine.id })).id).toBe(mine.id)
  })

  test('sends more to do, answers its question once, and stops it', async () => {
    const thread = await working(ravi)
    const [m1, m2] = [await T.get('threads.send', ravi, { threadId: thread.id, body: { text: 'Look at the price too.' }, key: 'm1' }), await T.get('threads.send', ravi, { threadId: thread.id, body: { text: 'Look at the price too.' }, key: 'm1' })]
    expect(m1.message).toMatchObject({ state: 'waiting' })
    expect(m2.message.id).toBe(m1.message.id)
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told).toEqual([TASK, 'Look at the price too.'])

    // nothing is asked: an answer would be taken for the next question
    expect(await refused(ravi, 'POST', one(thread.id, '/messages'), { answer: 'Yes' })).toEqual([409, 'conflict', 'no_question'])
    await T.say(thread.id, T.report('blocked', 'One question.', { text: 'Which price?', suggestions: ['With tax', 'Without tax'] }))
    const asks = await T.get('threads.read', ravi, { threadId: thread.id })
    expect(asks).toMatchObject({ state: 'needs_you', question: { needs: 'question', text: 'Which price?', choices: ['With tax', 'Without tax'] } })
    await T.get('threads.send', ravi, { threadId: thread.id, body: { answer: 'With tax' } })
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told.at(-1)).toBe('With tax')
    expect((await T.get('threads.read', ravi, { threadId: thread.id })).state).toBe('working')

    expect(await T.get('threads.stop', ravi, { threadId: thread.id })).toMatchObject({ state: 'stopped', stopped: true, stoppedBy: { userId: T.P.ravi.userId }, error: { code: 'stopped_by_person' } })
    expect(await T.get('threads.stop', ravi, { threadId: thread.id })).toMatchObject({ state: 'stopped', stopped: false })
  })
})

describe('who may', () => {
  test('a viewer reads the threads of workspaces that they may open, and gets 403 for every other route', async () => {
    const ws = await T.workspace(T.P.ravi, [T.repos.app.id], { viewers: [T.P.viewer] })
    const seen = await working(ravi, { workspaceId: ws })
    const hidden = await working(ravi)
    for (const who of [viewer, T.P.viewer]) {
      expect((await T.get('threads.read', who, { threadId: seen.id })).id).toBe(seen.id)
      expect((await T.get('threads.messages', who, { threadId: seen.id })).state).toBe('read')
      expect((await T.get('threads.changes', who, { threadId: seen.id })).state).toBe('read')
      expect((await T.get('threads.calls', who, { threadId: seen.id })).items).toEqual([])
      const ids = (await T.get('threads.list', who, { query: 'limit=100' })).items.map((t: CoworkThread) => t.id)
      expect([ids.includes(seen.id), ids.includes(hidden.id)]).toEqual([true, false])
      expect((await refused(who, 'POST', T.path(), { workspaceId: ws, task: TASK })).slice(0, 2)).toEqual([403, 'forbidden'])
      expect((await refused(who, 'POST', one(seen.id, '/messages'), { text: 'Go on' })).slice(0, 2)).toEqual([403, 'forbidden'])
      expect((await refused(who, 'POST', one(seen.id, '/stop'))).slice(0, 2)).toEqual([403, 'forbidden'])
      for (const path of [one(hidden.id), one(hidden.id, '/messages'), one(hidden.id, '/changes'), one(hidden.id, '/calls')]) expect(await refused(who, 'GET', path)).toEqual([404, 'not_found', null])
    }
    // an editor of the organisation who only reads in the workspace: reads, and starts nothing there
    const reader = await T.token('personal', T.P.ravi)
    expect((await refused(reader, 'POST', T.path(), { workspaceId: T.WS.shared, task: TASK })).slice(0, 2)).toEqual([403, 'forbidden'])
  })

  test('without the scope: 403 with its name', async () => {
    const thread = await working(ravi)
    const [reads, writes, none] = await Promise.all([T.token('personal', T.P.ravi, ['threads:read']), T.token('personal', T.P.ravi, ['threads:write']), T.token('personal', T.P.ravi, ['workspaces:write', 'org:read'])])
    const lacks = async (who: Token, method: string, path: string, body?: unknown) => {
      const { status, text } = await T.api(who, method, path, body)
      return [status, /threads:(?:read|write)/.exec(text)?.[0] ?? null]
    }
    for (const who of [writes, none]) for (const path of [T.path(), one(thread.id), one(thread.id, '/messages'), one(thread.id, '/changes'), one(thread.id, '/calls')]) expect([path, ...(await lacks(who, 'GET', path))]).toEqual([path, 403, 'threads:read'])
    for (const who of [reads, none]) {
      expect(await lacks(who, 'POST', T.path(), { workspaceId: T.WS.ravi, task: TASK })).toEqual([403, 'threads:write'])
      expect(await lacks(who, 'POST', one(thread.id, '/messages'), { text: 'x' })).toEqual([403, 'threads:write'])
      expect(await lacks(who, 'POST', one(thread.id, '/stop'))).toEqual([403, 'threads:write'])
    }
    expect((await T.get('threads.read', reads, { threadId: thread.id })).state).toBe('working')
  })

  test('nobody, a revoked and an expired token: 401; one of another organisation, or a thread of another one: 404', async () => {
    const thread = await working(ravi)
    const [gone, over, theirs] = await Promise.all([T.token('personal', T.P.ravi), T.token('personal', T.P.ravi, undefined, { expiresAt: new Date(T.w.clock.now + 1000) }), T.token('personal', T.P.outsider, undefined, { orgId: T.c.orgB.id })])
    await T.w.t.admin`update api_tokens set revoked_at = now(), revoked_reason = 'revoked' where id = ${gone.id}`
    await T.w.t.admin`update api_tokens set expires_at = ${new Date(T.w.clock.now - 1000)}, created_at = ${new Date(T.w.clock.now - 5000)} where id = ${over.id}`
    for (const who of [null, gone, over, { id: '', token: 'ngp_not-a-token' }]) expect((await refused(who, 'GET', one(thread.id))).slice(0, 2)).toEqual([401, 'unauthenticated'])
    for (const [method, rest, body] of [['GET', ''], ['GET', '/messages'], ['GET', '/changes'], ['GET', '/calls'], ['POST', '/messages', { text: 'x' }], ['POST', '/stop']] as const) {
      expect((await refused(theirs, method, one(thread.id, rest), body)).slice(0, 2)).toEqual([404, 'not_found'])
      // its own organisation in the address, and a thread of ours
      expect(await refused(theirs, method, T.path(`/${thread.id}${rest}`, 'threads', T.c.orgB.id), body)).toEqual([404, 'not_found', null])
    }
    expect((await refused(theirs, 'GET', T.path())).slice(0, 2)).toEqual([404, 'not_found'])
    // what is no id of a thread is a thread that never was
    for (const id of ['nothing', '00000000-0000-0000-0000-000000000000', '%27%20or%201=1']) expect(await refused(ravi, 'GET', one(id))).toEqual([404, 'not_found', null])
  })

  test('who loses the workspace in the middle hears nothing more, also in a call that waits', async () => {
    const eve = await T.w.signIn(`dor2-eve-${Date.now().toString(36)}@a.test`)
    await addMember(T.w, T.A, eve, 'editor')
    const ws = await T.workspace(T.P.ravi, [T.repos.app.id], { editors: [eve] })
    const token = await T.token('personal', eve)
    const thread = await working(token, { workspaceId: ws })
    const waits = refused(token, 'GET', one(thread.id, `?waitFor=change&seconds=20&version=${thread.version}`))
    await Bun.sleep(150)
    const taken = await T.api(T.P.ravi, 'DELETE', T.path(`/${ws}/access/${eve.userId}`, 'workspaces'))
    expect(taken.status).toBeLessThan(300)
    expect(await waits).toEqual([404, 'not_found', null])
    expect((await T.row(thread.id)).state).toBe('stopped')
    expect(await refused(token, 'POST', one(thread.id, '/messages'), { text: 'x' })).toEqual([404, 'not_found', null])
    expect((await refused(token, 'POST', T.path(), { workspaceId: ws, task: TASK }))[0]).toBe(404)
  })
})

describe('a token that was revoked, since somebody else may have it', () => {
  const revoke = (token: Token) => T.w.t.admin`update api_tokens set revoked_at = now(), revoked_reason = 'revoked' where id = ${token.id}`

  test('a thread that it asked for and that has not begun never begins; one that works goes on', async () => {
    const token = await T.token('personal', T.P.ravi)
    const works = await working(token)
    const { id } = await start(token)
    await revoke(token)
    await T.jobs(WORK_JOB, id)
    expect(T.at.has(id)).toBe(false)
    expect(await T.get('threads.read', ravi, { threadId: id })).toMatchObject({ state: 'stopped', error: { code: 'access_lost', message: 'The API token that asked for it was revoked before it began.' } })
    await T.say(works.id, T.report('finished', 'Done.'))
    expect((await T.get('threads.read', ravi, { threadId: works.id })).state).toBe('finished')
  })

  test('a message of it that has not arrived is refused, and the next one is given; one that only ended is no reason', async () => {
    const [stolen, ended] = [await T.token('personal', T.P.ravi), await T.token('personal', T.P.ravi)]
    const thread = await working(ravi)
    for (const [who, text] of [[stolen, 'From somebody else.'], [ended, 'From a script.'], [ravi, 'From Ravi.']] as const) await T.get('threads.send', who, { threadId: thread.id, body: { text } })
    await revoke(stolen)
    await T.w.t.admin`update api_tokens set expires_at = now() - interval '1 minute', created_at = now() - interval '1 day' where id = ${ended.id}`
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told.slice(1)).toEqual(['From a script.', 'From Ravi.'])
  })
})

describe('a token of the organisation', () => {
  test('does nothing until an administrator named workspaces; then only there, for that administrator, and the thread says so', async () => {
    const ci = await T.token('service', T.P.owner, undefined, { name: 'ci' })
    const theirs = await T.workspace(T.P.admin, [T.repos.app.id])
    const before = await working(ravi)
    expect(await refused(ci, 'POST', T.path(), { workspaceId: theirs, task: TASK })).toEqual([403, 'forbidden', 'no_workspaces_named'])
    expect(await T.get('threads.list', ci)).toEqual({ items: [], nextCursor: null })
    expect(await refused(ci, 'GET', one(before.id))).toEqual([404, 'not_found', null])

    await T.name(ci, T.P.admin, [theirs])
    const thread = await working(ci, { workspaceId: undefined, repository: T.repos.app.name })
    expect(thread).toMatchObject({ service: true, from: 'ci', person: { userId: T.P.admin.userId }, workspace: { id: theirs, choice: 'holds_repository' } })
    expect(T.starts.at(-1)).toMatchObject({ person: { id: T.P.admin.userId } })
    expect((await T.audit(thread.id))[0]).toMatchObject({ action: 'cowork_thread.requested', actorType: 'api_token', actorId: ci.id, details: { service: true } })
    expect((await T.get('threads.list', ci)).items.map((t: CoworkThread) => t.id)).toEqual([thread.id])
    // no other workspace, also not one that the administrator works in, and none is made
    const second = await T.workspace(T.P.admin, [T.repos.api.id])
    expect((await refused(ci, 'POST', T.path(), { workspaceId: second, task: TASK }))[0]).toBe(404)
    const made = (await T.w.t.admin`select count(*)::int as n from workspaces where org_id = ${T.A}`) as Array<{ n: number }>
    expect((await refused(ci, 'POST', T.path(), { repository: T.repos.api.name, task: TASK }))[0]).toBeGreaterThanOrEqual(400)
    expect((await T.w.t.admin`select count(*)::int as n from workspaces where org_id = ${T.A}`) as unknown).toEqual(made)
    expect(await refused(ci, 'GET', one(before.id))).toEqual([404, 'not_found', null])
    // the thread of a token of the same name of a person is not its own business either
    expect(await refused(ci, 'POST', one(before.id, '/stop'))).toEqual([404, 'not_found', null])
  })

  test('one with the role of a viewer reads, and starts nothing', async () => {
    const ws = await T.workspace(T.P.admin, [T.repos.app.id])
    const eyes = await T.token('service', T.P.owner, undefined, { name: 'eyes', role: 'viewer' })
    await T.name(eyes, T.P.admin, [ws])
    const thread = await working(await T.token('personal', T.P.admin), { workspaceId: ws })
    expect((await T.get('threads.read', eyes, { threadId: thread.id })).id).toBe(thread.id)
    expect((await refused(eyes, 'POST', T.path(), { workspaceId: ws, task: TASK })).slice(0, 2)).toEqual([403, 'forbidden'])
    expect((await refused(eyes, 'POST', one(thread.id, '/stop'))).slice(0, 2)).toEqual([403, 'forbidden'])
  })

  test('once its administrator may not work there any more it has nothing left', async () => {
    const boss = await T.w.signIn(`dor2-boss-${Date.now().toString(36)}@a.test`)
    await addMember(T.w, T.A, boss, 'admin')
    const ws = await T.workspace(T.P.ravi, [T.repos.app.id], { editors: [boss] })
    const ci = await T.token('service', T.P.owner, undefined, { name: 'ci-2' })
    await T.name(ci, boss, [ws])
    const thread = await working(ci, { workspaceId: ws })
    expect((await T.api(T.P.ravi, 'DELETE', T.path(`/${ws}/access/${boss.userId}`, 'workspaces'))).status).toBeLessThan(300)
    expect((await T.row(thread.id)).state).toBe('stopped')
    expect(await refused(ci, 'GET', one(thread.id))).toEqual([404, 'not_found', null])
    expect(await refused(ci, 'POST', T.path(), { workspaceId: ws, task: TASK })).toEqual([403, 'forbidden', 'no_workspaces_named'])
    expect((await T.get('orgs.apiTokens.workspaces.read', T.P.owner, { tokenId: ci.id })).workspaces).toMatchObject([{ id: ws, works: false }])
    // disabled by the operators: the same
    const ws2 = await T.workspace(boss, [T.repos.app.id])
    await T.name(ci, boss, [ws2])
    expect((await T.get('orgs.apiTokens.workspaces.read', T.P.owner, { tokenId: ci.id })).workspaces).toMatchObject([{ id: ws2, works: true }])
    await T.w.t.admin`update users set disabled_at = now() where id = ${boss.userId}`
    expect(await refused(ci, 'POST', T.path(), { workspaceId: ws2, task: TASK })).toEqual([403, 'forbidden', 'no_workspaces_named'])
  })

  test('its workspaces are named by an administrator who works there, right after a sign-in, all of them at once', async () => {
    const ci = await T.token('service', T.P.owner, undefined, { name: 'ci-3' })
    const [a, b] = [await T.workspace(T.P.admin, [T.repos.app.id], { name: 'Shop' }), await T.workspace(T.P.admin, [T.repos.app.id], { name: 'Api' })]
    const seen = await T.get('orgs.apiTokens.workspaces.read', T.P.admin, { tokenId: ci.id })
    expect(seen).toMatchObject({ workspaces: [], namedBy: null, namedAt: null })
    expect(seen.mine.map((m: { id: string }) => m.id)).toEqual(expect.arrayContaining([a, b]))
    expect(seen.mine.map((m: { id: string }) => m.id)).not.toContain(T.WS.ravi)
    const at = T.path(`/${ci.id}/workspaces`, 'api-tokens')
    // one that is not theirs changes nothing, and the answer names it
    const wrong = await T.api(T.P.admin, 'PUT', at, { workspaceIds: [a, T.WS.ravi] })
    expect([wrong.status, wrong.body.error.details]).toEqual([400, [{ path: 'body.workspaceIds[1]', message: expect.stringContaining('no workspace that you work in') }]])
    expect((await T.api(T.P.admin, 'PUT', at, { workspaceIds: [a, a] })).status).toBe(400)
    expect((await T.api(T.P.admin, 'PUT', at, {})).status).toBe(400)
    await T.name(ci, T.P.admin, [a, b])
    await T.name(ci, T.P.admin, [b])
    const now = await T.get('orgs.apiTokens.workspaces.read', T.P.owner, { tokenId: ci.id })
    expect(now).toMatchObject({ workspaces: [{ id: b, name: 'Api', works: true }], namedBy: { userId: T.P.admin.userId } })
    const rows = (await T.w.t.admin`select actor_id as "actorId", details from audit_events where action = 'api_token.workspaces_named' and target_id = ${ci.id} order by occurred_at, id`) as unknown
    expect(rows).toEqual([{ actorId: T.P.admin.userId, details: { added: expect.arrayContaining([a, b]), removed: [], total: 2 } }, { actorId: T.P.admin.userId, details: { added: [], removed: [a], total: 1 } }])
    // for administrators, signed in as themselves
    for (const who of [T.P.ravi, T.P.viewer]) expect((await refused(who, 'PUT', at, { workspaceIds: [] })).slice(0, 2)).toEqual([403, 'forbidden'])
    expect((await refused(T.P.outsider, 'GET', at)).slice(0, 2)).toEqual([404, 'not_found'])
    expect((await refused(ci, 'PUT', at, { workspaceIds: [] }))[0]).toBeGreaterThanOrEqual(401)
    // a token of a person has no list, one that is over takes none
    expect((await refused(T.P.admin, 'GET', T.path(`/${ravi.id}/workspaces`, 'api-tokens')))[0]).toBe(404)
    await T.w.t.admin`update api_tokens set revoked_at = now(), revoked_reason = 'revoked' where id = ${ci.id}`
    expect(await refused(T.P.admin, 'PUT', at, { workspaceIds: [] })).toEqual([409, 'conflict', 'token_over'])
  })
})

describe('what is wrong with a call', () => {
  test('names the field, and starts nothing', async () => {
    const count = async () => ((await T.w.t.admin`select count(*)::int as n from cowork_threads where org_id = ${T.A}`) as Array<{ n: number }>)[0]!.n
    const before = await count()
    const paths = async (body: unknown) => {
      const got = await T.api(ravi, 'POST', T.path(), body)
      const { details } = got.body.error
      return [got.status, Array.isArray(details) ? details.map((d: { path: string }) => d.path) : details]
    }
    const base = { workspaceId: T.WS.ravi, task: TASK }
    expect(await paths({})).toEqual([400, ['body.task']])
    expect(await paths({ workspaceId: T.WS.ravi })).toEqual([400, ['body.task']])
    expect(await paths({ task: TASK })).toEqual([400, expect.arrayContaining([expect.stringMatching(/repository|workspaceId/)])])
    expect(await paths({ ...base, task: '' })).toEqual([400, ['body.task']])
    expect(await paths({ ...base, task: ' \n\t ' })).toEqual([400, [expect.stringContaining('task')]])
    expect(await paths({ ...base, task: 7 })).toEqual([400, ['body.task']])
    expect(await paths({ ...base, task: 'x'.repeat(50_001) })).toEqual([400, ['body.task']])
    expect(await paths({ ...base, unknown: 1 })).toEqual([400, [expect.stringMatching(/^body/)]])
    expect(await paths({ ...base, permissionMode: 'everything' })).toEqual([400, ['body.permissionMode']])
    expect(await paths({ ...base, budgetUsd: -1 })).toEqual([400, ['body.budgetUsd']])
    expect(await paths({ ...base, workspaceId: 'mine' })).toEqual([400, ['body.workspaceId']])
    expect(await paths({ ...base, context: [{ title: 'Log', text: 'x', more: 1 }] })).toEqual([400, [expect.stringMatching(/^body\.context/)]])
    for (const callbackUrl of ['http://ci.example.com/x', 'https://user:pw@ci.example.com/x', 'ci.example.com', 'ftp://ci.example.com', 'https://']) expect([callbackUrl, ...(await paths({ ...base, callbackUrl }))]).toEqual([callbackUrl, 400, ['body.callbackUrl']])
    // not JSON, not UTF-8, too large
    expect((await T.api(ravi, 'POST', T.path(), '{"task":')).status).toBe(400)
    expect((await T.api(ravi, 'POST', T.path(), new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d]))).status).toBe(400)
    expect((await T.api(ravi, 'POST', T.path(), JSON.stringify({ ...base, context: [{ title: 'Log', text: 'x'.repeat(3 * 1024 * 1024) }] }))).status).toBeOneOf([400, 413])
    expect((await T.api(ravi, 'POST', T.path(), JSON.stringify(base), { 'content-type': 'text/plain' })).status).toBeOneOf([400, 415])
    expect(await count()).toBe(before)

    const thread = await working(ravi)
    for (const body of [{}, { text: 'a', answer: 'b' }, { text: '' }, { text: 'x'.repeat(100_001) }, { words: 'x' }]) expect((await T.api(ravi, 'POST', one(thread.id, '/messages'), body)).status).toBe(400)
    for (const query of ['?waitFor=ever', '?waitFor=change&seconds=0', '?waitFor=change&seconds=51', '?waitFor=change&seconds=x', '?seconds=5', '?version=1', '?waitFor=change&version=0', '?more=1']) expect([query, (await T.api(ravi, 'GET', one(thread.id, query))).status]).toEqual([query, 400])
    for (const query of ['?state=sleeping', '?door=window', '?limit=0', '?limit=101', '?since=yesterday', '?person=ravi', '?cursor=abc', '?workspaceId=1']) expect([query, (await T.api(ravi, 'GET', T.path(query))).status]).toEqual([query, 400])
  })

  test('a build that asks too often stands in the way of nobody: not of another token, and not of whoever made it', async () => {
    const [loud, calm] = [await T.token('service', T.P.owner, undefined, { name: 'loud' }), await T.token('service', T.P.owner, undefined, { name: 'calm' })]
    const limit = 300 * (T.app.deps.rateLimitStore.factor ?? 1)
    const all: number[] = []
    for (let n = 0; n < limit + 10; n += 10) all.push(...(await Promise.all(Array.from({ length: 10 }, async () => (await T.api(loud, 'GET', T.path('?limit=1'))).status))))
    expect([all.filter(status => status === 200).length, all.filter(status => status === 429).length]).toEqual([limit, 10])
    const refusal = await T.api(loud, 'GET', T.path('?limit=1'))
    expect([refusal.body.error.code, Number(refusal.headers.get('retry-after')) > 0]).toEqual(['rate_limited', true])
    expect([(await T.api(calm, 'GET', T.path('?limit=1'))).status, (await T.api(T.P.owner, 'GET', T.path('?limit=1'))).status]).toEqual([200, 200])
  })

  test('the limits of a token and of a thread say which, and until when', async () => {
    const busy = await T.token('personal', T.P.dana, undefined, { name: 'busy' })
    T.env.tokenLimits = { perHour: 2, perDay: 3 }
    const go = () => T.api(busy, 'POST', T.path(), { workspaceId: T.WS.dana, task: TASK })
    const t0 = T.w.clock.now
    expect([(await go()).status, (await go()).status]).toEqual([202, 202])
    const hour = await go()
    expect([hour.status, hour.body.error]).toMatchObject([429, { code: 'rate_limited', message: expect.stringContaining('2 threads in an hour'), details: { limitKey: 'cowork_threads.token_hour', limit: 2, resetsAt: new Date(t0 + HOUR).toISOString() } }])
    expect(Number(hour.headers.get('retry-after'))).toBeWithin(3590, 3601)
    // another token of the same person has its own
    expect((await T.api(await T.token('personal', T.P.dana, undefined, { name: 'calm' }), 'POST', T.path(), { workspaceId: T.WS.dana, task: TASK })).status).toBe(202)
    T.w.clock.now += HOUR + 1000
    expect((await go()).status).toBe(202)
    const day = await go()
    expect([day.status, day.body.error.details]).toMatchObject([429, { limitKey: 'cowork_threads.token_day', limit: 3, resetsAt: new Date(t0 + 24 * HOUR).toISOString() }])
    T.env.tokenLimits = { perHour: 1000, perDay: 1000 }
    // one thread may cost so much, and all of a day together so much
    const dear = await T.api(ravi, 'POST', T.path(), { workspaceId: T.WS.ravi, task: TASK, budgetUsd: 51 })
    expect([dear.status, dear.body.error]).toMatchObject([422, { code: 'budget_invalid', message: expect.stringContaining('50') }])
    expect((await start(ravi, { budgetUsd: 12.5 })).budgetUsd).toBe(12.5)
    const all = T.config.orgDailyBudgetUsd
    T.config.orgDailyBudgetUsd = 3
    const spent = await T.api(ravi, 'POST', T.path(), { workspaceId: T.WS.ravi, task: TASK })
    T.config.orgDailyBudgetUsd = all
    expect([spent.status, spent.body.error]).toMatchObject([402, { code: 'quota_exceeded', details: { limitKey: 'cowork_threads.daily_budget', limit: 3, resetsAt: expect.stringMatching(/T00:00:00.000Z$/) } }])
  })

  test('with the switch off nothing starts and nothing is sent; what works can be read, followed and stopped', async () => {
    const thread = await working(ravi)
    T.flags['cloud.start_outside'] = false
    expect((await refused(ravi, 'POST', T.path(), { workspaceId: T.WS.ravi, task: TASK })).slice(0, 2)).toEqual([403, 'feature_disabled'])
    expect((await refused(ravi, 'POST', one(thread.id, '/messages'), { text: 'x' })).slice(0, 2)).toEqual([403, 'feature_disabled'])
    expect((await T.get('threads.read', ravi, { threadId: thread.id, query: 'waitFor=change&seconds=1' })).state).toBe('working')
    expect((await T.get('threads.stop', ravi, { threadId: thread.id })).state).toBe('stopped')
  })
})

describe('the list', () => {
  test('by state, workspace, person, door and time, in pages; a cursor of somebody else gives them nothing', async () => {
    const kim = await T.w.signIn(`dor2-kim-${Date.now().toString(36)}@a.test`)
    await addMember(T.w, T.A, kim, 'editor')
    const [w1, w2] = [await T.workspace(kim, [T.repos.app.id], { editors: [T.P.ravi] }), await T.workspace(kim, [T.repos.app.id])]
    const token = await T.token('personal', kim)
    const ids: string[] = []
    for (const workspaceId of [w1, w1, w2]) {
      ids.push((await working(token, { workspaceId })).id)
      T.w.clock.now += 1000
    }
    const [a, b, c] = ids as [string, string, string]
    const byRavi = (await working(ravi, { workspaceId: w1 })).id
    await T.say(a, T.report('finished', 'Done.'))
    const list = async (query: string, who: Who = token) => (await T.get('threads.list', who, { query })).items.map((t: CoworkThread) => t.id)
    expect(await list('')).toEqual([byRavi, c, b, a])
    expect(await list('person=me')).toEqual([c, b, a])
    expect(await list(`person=${T.P.ravi.userId}`)).toEqual([byRavi])
    expect(await list('state=finished')).toEqual([a])
    expect(await list('state=finished,working&person=me')).toEqual([c, b, a])
    expect(await list(`workspaceId=${w2}`)).toEqual([c])
    expect(await list('door=api,cli')).toEqual([byRavi, c, b, a])
    expect(await list('door=slack')).toEqual([])
    const since = (await T.get('threads.read', token, { threadId: a })).updatedAt
    expect(await list(`since=${encodeURIComponent(since)}`)).toContain(a)
    expect(await list(`since=${encodeURIComponent(since)}`)).not.toContain(b)
    const page = await T.get('threads.list', token, { query: 'limit=2' })
    expect(page.items.map((t: CoworkThread) => t.id)).toEqual([byRavi, c])
    expect(await list(`limit=2&cursor=${page.nextCursor}`)).toEqual([b, a])
    // a cursor is a place, not a key: whoever may not see these threads sees none with it
    expect(await list(`cursor=${page.nextCursor}`, viewer)).not.toContain(b)
    const theirs = await T.token('personal', T.P.outsider, undefined, { orgId: T.c.orgB.id })
    expect((await T.api(theirs, 'GET', T.path(`?cursor=${page.nextCursor}`, 'threads', T.c.orgB.id))).body.items).toEqual([])
    // a workspace that was deleted is no longer in it
    await T.w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted' where id = ${w2}`
    expect(await list('person=me')).toEqual([b, a])
    expect(await list(`workspaceId=${w2}`)).toEqual([])
  })
})

describe('waiting for a change', () => {
  test('answers at once when the caller missed one, at the change, and at the end of its time with the thread as it is', async () => {
    const thread = await working(ravi)
    const t0 = performance.now()
    expect((await T.get('threads.read', ravi, { threadId: thread.id, query: `waitFor=change&seconds=20&version=${thread.version - 1}` })).version).toBe(thread.version)
    expect(performance.now() - t0).toBeLessThan(2_000)
    const t1 = performance.now()
    expect((await T.get('threads.read', ravi, { threadId: thread.id, query: 'waitFor=change&seconds=1' })).version).toBe(thread.version)
    expect(performance.now() - t1).toBeWithin(900, 4_000)
    // what it cost is no news, and does not wake
    const waits = T.get('threads.read', ravi, { threadId: thread.id, query: 'waitFor=change&seconds=2' })
    await Bun.sleep(300)
    await T.say(thread.id, { budget: { usd: 5, base: 5, spentUsd: 0.7 } as never })
    const still = await waits
    expect([still.version, still.costUsd]).toEqual([thread.version, 0.7])
  })

  // LST-4: some calls that wait at night rang the alarms for slow answers
  test('the time that a call waits is no slowness of ours in the numbers, and stands in the log', async () => {
    const thread = await working(ravi)
    const { requestDuration } = T.app.deps.metrics
    const read = { route: 'threads.read', method: 'GET' }
    const before = requestDuration.observed(read)
    await T.get('threads.read', ravi, { threadId: thread.id, query: 'waitFor=change&seconds=2' })
    const after = requestDuration.observed(read)
    expect(after.count).toBe(before.count + 1)
    expect(after.sum - before.sum).toBeLessThan(1)
    const line = T.app.logs().findLast((l) => l.event === 'request' && l.route === read.route)!
    expect(line.waited_ms).toBeWithin(1_900, 4_000)
    expect(line.duration_ms).toBeLessThan(1_000)
    await T.get('threads.read', ravi, { threadId: thread.id })
    expect(T.app.logs().findLast((l) => l.event === 'request' && l.route === read.route)).not.toHaveProperty('waited_ms')
  })

  test('a question, a pull request or a report that the workspace tells again is no change', async () => {
    const thread = await working(ravi)
    const pr = { url: `https://github.com/${T.repos.app.name}/pull/12`, number: 12, title: 'Cart', state: 'open', checks: 'pending', at: new Date(T.w.clock.now).toISOString() }
    const versions: number[] = []
    for (const says of [T.report('blocked', 'It asks.', { text: 'Which price?', suggestions: ['Net', 'Gross'] }), { pr: pr as never }, T.report('finished', 'Done.')]) {
      await T.say(thread.id, says)
      const { version } = await T.get('threads.read', ravi, { threadId: thread.id })
      for (const spentUsd of [0.2, 0.3]) await T.say(thread.id, { budget: { usd: 5, base: 5, spentUsd } as never })
      const after = await T.get('threads.read', ravi, { threadId: thread.id })
      expect([after.version, after.costUsd]).toEqual([version, 0.3])
      versions.push(version)
    }
    expect(versions).toEqual([...new Set(versions)].sort((x, y) => x - y))
  })

  test('100 callers at once hear the same change, and none of them holds a connection to the database meanwhile', async () => {
    const thread = await working(ravi)
    const before = T.app.deps.threadFollowers.count
    const waits = Array.from({ length: 100 }, (_, i) => T.get('threads.read', i % 2 ? ravi : T.P.ravi, { threadId: thread.id, query: `waitFor=change&seconds=30&version=${thread.version}` }))
    const busy = async () => ((await T.w.t.admin`select count(*)::int as busy from pg_stat_activity where datname = current_database() and state <> 'idle' and pid <> pg_backend_pid()`) as unknown as [{ busy: number }])[0].busy
    for (let i = 0; i < 250 && (T.app.deps.threadFollowers.count < before + 100 || (await busy()) > 0); i++) await Bun.sleep(20)
    expect([T.app.deps.threadFollowers.count - before, await busy()]).toEqual([100, 0])
    // others are served while they wait
    expect((await T.get('threads.read', ravi, { threadId: thread.id })).version).toBe(thread.version)
    await T.say(thread.id, T.report('finished', 'Done.'))
    const all = await Promise.all(waits)
    expect(new Set(all.map((t) => `${t.state} ${t.version}`))).toEqual(new Set([`finished ${thread.version + 1}`]))
    expect(T.app.deps.threadFollowers.count).toBe(before)
  })

  test('many starts at the same moment wait outside the database, and each thread is there once', async () => {
    const boss = await T.w.signIn(`lst4-boss-${Date.now().toString(36)}@a.test`)
    await addMember(T.w, T.A, boss, 'admin')
    const ci = await T.token('service', boss, undefined, { name: 'matrix' })
    const ws = await T.workspace(boss, [T.repos.app.id])
    await T.name(ci, boss, [ws])
    let isOver = false
    let most = 0
    const look = (async () => {
      while (!isOver) {
        const [row] = (await T.w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and wait_event = 'advisory'`) as unknown as [{ n: number }]
        most = Math.max(most, row.n)
        await Bun.sleep(2)
      }
    })()
    const all = await Promise.all(Array.from({ length: 25 }, (_, n) => T.api(ci, 'POST', T.path(), { workspaceId: ws, task: `${TASK} ${n}` })))
    isOver = true
    await look
    expect([new Set(all.map(({ status }) => status)), new Set(all.map(({ body }) => body.id)).size]).toEqual([new Set([202]), 25])
    // one decides, and one more stands in front of the lock
    expect(most).toBeLessThanOrEqual(1)
  })

  test('a caller that hangs up leaves its place; one caller has at most so many', async () => {
    const thread = await working(ravi)
    const { threadFollowers } = T.app.deps
    const hangsUp = new AbortController()
    const call = T.api(ravi, 'GET', one(thread.id, '?waitFor=change&seconds=40'), undefined, {}, hangsUp.signal).catch(() => 'hung up')
    while (threadFollowers.count === 0) await Bun.sleep(20)
    hangsUp.abort()
    await call
    for (let i = 0; i < 100 && threadFollowers.count > 0; i++) await Bun.sleep(20)
    expect(threadFollowers.count).toBe(0)
    const places = await Promise.all(Array.from({ length: WAITING_PER_CALLER }, () => threadFollowers.join(ravi.id, thread.id)))
    const full = await T.api(ravi, 'GET', one(thread.id, '?waitFor=change'))
    expect([full.status, full.body.error.details.limitKey, full.headers.get('retry-after')]).toEqual([429, 'cowork_threads.waiting_calls', '5'])
    // nobody else waits longer for that
    expect((await T.get('threads.read', T.P.ravi, { threadId: thread.id, query: 'waitFor=change&seconds=1' })).id).toBe(thread.id)
    for (const place of places) place.leave()
  })
})

describe('inside a thread', () => {
  const at = '2026-12-31T08:00:00.000Z'
  test('its messages in pages and the files that it changed', async () => {
    const thread = await working(ravi)
    const messages = [
      { id: 'm1', from: 'person' as const, name: 'Ravi', door: 'api', text: TASK, at },
      { id: 'm2', from: 'agent' as const, text: 'I look at the test.', interim: true as const, at },
    ]
    T.at.get(thread.id)!.inside = {
      messages: { ok: true, what: 'messages', messages: messages as never, more: true },
      changes: { ok: true, what: 'changes', files: [{ path: 'src/cart.ts', status: 'modified', added: 3, removed: 1 }, { path: 'logo.png', status: 'added', added: 0, removed: 0, binary: true }], more: false, base: 'main' } as never,
    }
    const page = await T.get('threads.messages', ravi, { threadId: thread.id, query: 'after=m0&limit=2' })
    expect(page).toMatchObject({ state: 'read', notice: null, nextCursor: 'm2', thread: { id: thread.id }, items: [{ id: 'm1', from: 'person', name: 'Ravi', door: 'api', text: TASK, cut: false, interim: false }, { id: 'm2', from: 'agent', name: null, interim: true }] })
    expect(T.runner.calls.findLast((c) => c.channel === 'threads:readOutsideThread')).toMatchObject({ service: 'cowork-doors', actingFor: { userId: T.P.ravi.userId }, args: [expect.any(String), { id: thread.id, what: 'messages', after: 'm0', limit: 2 }] })
    expect(await T.get('threads.changes', ravi, { threadId: thread.id })).toMatchObject({ state: 'read', base: 'main', more: false, items: [{ path: 'src/cart.ts', status: 'modified', added: 3, removed: 1, binary: false }, { path: 'logo.png', binary: true }] })
    expect((await T.api(ravi, 'GET', one(thread.id, '/messages?after=m1&cursor=m2'))).status).toBe(400)
    T.instead.inside = () => ({ ok: false, code: 'unknown_message', message: 'no' })
    const unknown = await T.api(ravi, 'GET', one(thread.id, '/messages?after=nothing'))
    expect([unknown.status, unknown.body.error.details]).toEqual([400, [{ path: 'query.after', message: 'is not the id of a message of this thread' }]])
  })

  test('a workspace that sleeps, does not answer or is too old is not woken: the thread as it is known, and why there is no more', async () => {
    const waiting = await start(ravi)
    for (const id of ['threads.messages', 'threads.changes'] as const) expect(await T.get(id, ravi, { threadId: waiting.id })).toMatchObject({ state: 'not_started', items: [], notice: expect.stringContaining('not begun') })
    const thread = await working(ravi)
    const woken = T.runner.calls.filter((c) => c.wake === true).length
    const cases: Array<[() => unknown, string, RegExp]> = [
      [() => { throw new RunnerCallError('workspace_unavailable', 'stopped', 'not_running') }, 'asleep', /sleeps.*does not wake/],
      [() => { throw new RunnerCallError('workspace_unavailable', 'gone', 'starting') }, 'unreachable', /does not answer/],
      [() => { throw new RunnerCallError('timeout', 'slow') }, 'unreachable', /does not answer/],
      [() => { throw new WorkspaceUnavailableError('machine_away') }, 'unreachable', /does not answer/],
      [() => { throw new RunnerCallError('refused', 'unknown channel') }, 'too_old', /earlier version/],
      [() => ({ ok: false, code: 'thread_gone', message: 'deleted' }), 'gone', /no longer in its workspace/],
    ]
    for (const [inside, state, notice] of cases) {
      T.instead.inside = inside
      for (const id of ['threads.messages', 'threads.changes'] as const) expect(await T.get(id, ravi, { threadId: thread.id })).toMatchObject({ state, notice: expect.stringMatching(notice), items: [], thread: { id: thread.id, state: 'working' } })
    }
    expect(T.runner.calls.filter((c) => c.wake === true).length).toBe(woken)
    expect((await T.w.t.admin`select desired_state from workspaces where id = ${T.WS.ravi}`) as unknown).toEqual([{ desired_state: 'running' }])
  })
})

describe('what is kept', () => {
  test('no word of the task, of a message or of an answer is in a log line or an audit row', async () => {
    const secret = `sesame-${Bun.randomUUIDv7().slice(-8)}`
    const thread = await working(ravi, { task: `Fix it. ${secret}-task`, title: `${secret}-title`, context: [{ title: `${secret}-c`, text: `${secret}-log` }] })
    await T.get('threads.send', ravi, { threadId: thread.id, body: { text: `${secret}-message` } })
    await T.jobs(WORK_JOB, thread.id)
    await T.get('threads.messages', ravi, { threadId: thread.id })
    await T.get('threads.stop', ravi, { threadId: thread.id })
    expect(JSON.stringify([...T.app.logs(), ...T.w.logs()])).not.toContain(secret)
    expect(JSON.stringify(await T.w.t.admin`select * from audit_events where org_id = ${T.A}`)).not.toContain(secret)
    expect(JSON.stringify(await T.w.t.admin`select * from idempotency_keys`)).not.toContain(`${secret}-task`)
    expect((await T.audit(thread.id)).map((a) => a.action)).toEqual(['cowork_thread.requested', 'cowork_thread.started', 'cowork_thread.message_sent', 'cowork_thread.ended', 'cowork_thread.stop_requested'])
  })
})

