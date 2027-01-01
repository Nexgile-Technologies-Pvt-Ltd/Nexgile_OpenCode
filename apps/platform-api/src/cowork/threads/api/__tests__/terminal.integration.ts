/**
 * CLI-2 (#2371) on PostgreSQL, over HTTP: what the terminal needs of the API for threads. Changes that come along with a start, the patch of a thread, its
 * steps, what it asks and a person's answer, where the caller may start, and a thread by the beginning of its id; by a token and by the sign-in of a
 * person's computer. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { COWORK_THREAD_API_LIMITS, type CoworkThread, type CoworkThreadPlace } from '@nexgile/platform-client'
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, type Person } from '../../../../../test/helpers/two-orgs.ts'
import { RunnerCallError } from '../../../../modules/runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../../../../modules/runners/errors.ts'
import { WORK_JOB } from '../../service.ts'
import { apiWorld, type ApiWorld, type Token, type Who } from './world.ts'

setDefaultTimeout(60_000)

let T: ApiWorld
let ravi: Token
/** Ravi's computer, signed in. */
let computer: Token
const switchTerminal = async (isOn: boolean, orgs = [T.A, T.c.orgB.id]) => {
  await T.w.t.admin`
    insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.terminal_program', ${{ enabled: true, allowOrgs: isOn ? orgs : [] }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules`
  await Promise.all([T.w.deps.flags.reread(), T.app.deps.flags.reread()])
}
beforeAll(async () => {
  T = await apiWorld('cli2')
  await switchTerminal(true)
  ravi = await T.token('personal', T.P.ravi)
  computer = await T.terminal(T.P.ravi)
}, 120_000)
afterAll(async () => {
  await T?.close()
})
afterEach(() => {
  Object.assign(T.instead, { start: null, send: null, read: null, inside: null })
  T.flags['cloud.start_outside'] = true
  T.runner.onCall('threads:answerOutsideAsk', () => ({ result: 'taken' }))
})

const TASK = 'Export in the time zone of the shop.'
const COMMIT = 'a'.repeat(40)
const PATCH = `diff --git a/src/export.ts b/src/export.ts\nindex ${'1'.repeat(40)}..${'2'.repeat(40)} 100644\n--- a/src/export.ts\n+++ b/src/export.ts\n@@ -1 +1 @@\n-const zone = 'UTC'\n+const zone = shop.zone // größer\n`
const start = (who: Who, body: Record<string, unknown> = {}, key?: string) => T.get('threads.start', who, { body: { workspaceId: T.WS.ravi, task: TASK, ...body }, ...(key ? { key } : {}) })
async function working(who: Who, body: Record<string, unknown> = {}): Promise<CoworkThread> {
  const { id } = await start(who, body)
  expect(await T.jobs(WORK_JOB, id)).toEqual([null])
  return T.get('threads.read', who, { threadId: id })
}
const refused = async (who: Who, method: string, path: string, body?: unknown, headers?: Record<string, string>) => {
  const got = await T.api(who, method, path, body, headers)
  return [got.status, got.body.error?.code, got.body.error?.details?.reason ?? got.body.error?.details?.flag ?? null]
}
const one = (id: string, rest = '') => T.path(`/${id}${rest}`)
const kept = async (id: string) => (await T.w.t.admin`select task, changes_base, octet_length(changes_patch) as bytes from cowork_threads where id = ${id}`)[0]

describe('changes that were not pushed', () => {
  test('come to the workspace as they are, by a token and by a computer, and are forgotten here then', async () => {
    const odd = Buffer.concat([Buffer.from(PATCH), Buffer.from([0xff, 0xfe, 0x00, 0x0a])])
    for (const [who, changes, bytes] of [
      [ravi, { baseCommit: COMMIT, patch: PATCH }, Buffer.from(PATCH)],
      [computer, { baseCommit: 'b'.repeat(64), patch: odd.toString('base64'), encoding: 'base64' }, odd],
    ] as const) {
      const thread = await start(who, { changes })
      expect(await kept(thread.id)).toEqual({ task: TASK, changes_base: changes.baseCommit, bytes: bytes.length } as never)
      expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
      const sent = T.starts.find((s) => s.id === thread.id)!
      expect(sent.changes!.baseCommit).toBe(changes.baseCommit)
      expect(Buffer.from(sent.changes!.patch, 'base64').equals(bytes)).toBe(true)
      expect(await kept(thread.id)).toEqual({ task: null, changes_base: null, bytes: null } as never)
      expect((await T.audit(thread.id))[0]).toMatchObject({ action: 'cowork_thread.requested', details: { changesBytes: bytes.length } })
    }
  })

  test('are forgotten too when the thread ends before it began', async () => {
    const thread = await start(ravi, { changes: { baseCommit: COMMIT, patch: PATCH } })
    await T.get('threads.stop', ravi, { threadId: thread.id })
    expect(await kept(thread.id)).toEqual({ task: null, changes_base: null, bytes: null } as never)
  })

  test('a workspace that does not know them does not work without them', async () => {
    const thread = await start(ravi, { changes: { baseCommit: COMMIT, patch: PATCH } })
    // as a runner of before answers: it took the thread, and says nothing of changes
    const before = T.starts.length
    const answer = T.runner.deps.callRunner
    T.env.runnerCalls = { callRunner: (async (...args: Parameters<typeof answer>) => {
      const said = (await answer(...args)) as Record<string, unknown>
      if (args[1] === 'threads:startOutsideThread') delete said.hasChanges
      return said
    }) as typeof answer }
    try {
      expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    } finally {
      T.env.runnerCalls = T.runner.deps
    }
    expect(T.starts.length).toBe(before + 1)
    expect(await T.get('threads.read', ravi, { threadId: thread.id })).toMatchObject({ state: 'failed', error: { code: 'workspace_too_old' } })
    expect(await T.waitingJobs(thread.id)).toContain('cowork_threads.stop')
  })

  test('that are none, too large or on no commit are refused with the name of the field, and nothing starts', async () => {
    const before = (await T.w.t.admin`select count(*)::int as n from cowork_threads where org_id = ${T.A}`)[0]!.n
    const wrong = async (changes: unknown, more: Record<string, unknown> = {}) => {
      const { status, body } = await T.api(ravi, 'POST', T.path(), { workspaceId: T.WS.ravi, task: TASK, changes, ...more })
      const { details } = body.error
      return [status, Array.isArray(details) ? details[0].path : details?.path]
    }
    expect(await wrong({ baseCommit: 'HEAD', patch: PATCH })).toEqual([400, 'body.changes.baseCommit'])
    expect(await wrong({ baseCommit: 'a'.repeat(39), patch: PATCH })).toEqual([400, 'body.changes.baseCommit'])
    expect(await wrong({ baseCommit: COMMIT.toUpperCase(), patch: PATCH })).toEqual([400, 'body.changes.baseCommit'])
    expect(await wrong({ patch: PATCH })).toEqual([400, 'body.changes.baseCommit'])
    expect(await wrong({ baseCommit: COMMIT })).toEqual([400, 'body.changes.patch'])
    expect(await wrong({ baseCommit: COMMIT, patch: '' })).toEqual([400, 'body.changes.patch'])
    expect(await wrong({ baseCommit: COMMIT, patch: 'rm -rf /' })).toEqual([400, 'changes.patch'])
    expect(await wrong({ baseCommit: COMMIT, patch: 'not base64!', encoding: 'base64' })).toEqual([400, 'body.changes.patch'])
    expect(await wrong({ baseCommit: COMMIT, patch: PATCH, encoding: 'latin1' })).toEqual([400, 'body.changes.encoding'])
    expect(await wrong({ baseCommit: COMMIT, patch: PATCH, more: 1 })).toEqual([400, 'body.changes.more'])
    expect(await wrong([PATCH])).toEqual([400, 'body.changes'])
    const most = COWORK_THREAD_API_LIMITS.changesBytes
    expect(await wrong({ baseCommit: COMMIT, patch: PATCH.padEnd(most + 1, 'x') })).toEqual([413, 'changes.patch'])
    expect((await T.api(ravi, 'POST', T.path(), { workspaceId: T.WS.ravi, task: TASK, changes: { baseCommit: COMMIT, patch: PATCH.padEnd(COWORK_THREAD_API_LIMITS.startBodyBytes, 'x') } })).status).toBe(413)
    expect((await T.w.t.admin`select count(*)::int as n from cowork_threads where org_id = ${T.A}`)[0]!.n).toBe(before)
    // the largest that is taken goes through whole
    const thread = await start(ravi, { changes: { baseCommit: COMMIT, patch: Buffer.from(PATCH.padEnd(most - 2, 'x')).toString('base64'), encoding: 'base64' } })
    expect((await kept(thread.id))!.bytes).toBe(most)
    await T.get('threads.stop', ravi, { threadId: thread.id })
  })

  test('the same key twice is one thread with its changes, also when both come at once', async () => {
    const body = { changes: { baseCommit: COMMIT, patch: PATCH } }
    const [a, b] = await Promise.all([T.api(computer, 'POST', T.path(), { workspaceId: T.WS.ravi, task: TASK, ...body }, { 'idempotency-key': 'cli2-one' }), T.api(computer, 'POST', T.path(), { workspaceId: T.WS.ravi, task: TASK, ...body }, { 'idempotency-key': 'cli2-one' })])
    const ids = new Set([a, b].filter((r) => r!.status === 202).map((r) => r!.body.id))
    expect(ids.size).toBe(1)
    expect([a!.status, b!.status].every((s) => s === 202 || s === 409)).toBe(true)
  })
})

describe('the patch', () => {
  test('is text where it is text, and base64 where a byte would change', async () => {
    const thread = await working(computer)
    const at = T.at.get(thread.id)!
    at.inside = { patch: { ok: true, what: 'patch', base: 'main', baseCommit: COMMIT, sent: Buffer.from(PATCH).toString('base64'), patch: Buffer.from([0x64, 0xff, 0x00]).toString('base64') } as never }
    const got = await T.get('threads.patch', computer, { threadId: thread.id })
    expect(got).toMatchObject({ state: 'read', notice: null, base: 'main', baseCommit: COMMIT, sent: { encoding: 'utf-8', text: PATCH }, patch: { encoding: 'base64' }, tooLarge: false, thread: { id: thread.id, door: 'cli' } })
    expect([...Buffer.from(got.patch.text, 'base64')]).toEqual([0x64, 0xff, 0x00])
    expect(T.runner.calls.findLast((c) => c.channel === 'threads:readOutsideThread')).toMatchObject({ service: 'cowork-doors', wake: false, actingFor: { userId: T.P.ravi.userId }, args: [expect.any(String), { id: thread.id, what: 'patch' }] })
    at.inside = { patch: { ok: true, what: 'patch' } }
    expect(await T.get('threads.patch', ravi, { threadId: thread.id })).toMatchObject({ state: 'read', notice: null, base: null, sent: null, patch: null })
    at.inside = { patch: { ok: true, what: 'patch', base: 'main', tooLarge: true } }
    expect(await T.get('threads.patch', ravi, { threadId: thread.id })).toMatchObject({ state: 'read', notice: expect.stringContaining('too large'), patch: null, tooLarge: true })
    at.inside = { patch: { ok: true, what: 'patch', gone: true } }
    expect(await T.get('threads.patch', ravi, { threadId: thread.id })).toMatchObject({ state: 'read', notice: expect.stringContaining('no longer'), patch: null })
  })

  test('a workspace that sleeps, does not answer or is too old says which, and is not woken', async () => {
    expect(await T.get('threads.patch', ravi, { threadId: (await start(ravi)).id })).toMatchObject({ state: 'not_started', patch: null })
    const thread = await working(ravi)
    const cases: Array<[() => unknown, string]> = [
      [() => { throw new RunnerCallError('workspace_unavailable', 'stopped', 'not_running') }, 'asleep'],
      [() => { throw new WorkspaceUnavailableError('machine_away') }, 'unreachable'],
      [() => ({ ok: false, code: 'thread_gone', message: 'deleted' }), 'gone'],
      // a runner that knows the channel, and not this question
      [() => ({ ok: false, code: 'invalid_input', message: 'what: Invalid input' }), 'too_old'],
    ]
    for (const [inside, state] of cases) {
      T.instead.inside = inside
      expect(await T.get('threads.patch', ravi, { threadId: thread.id })).toMatchObject({ state, notice: expect.any(String), patch: null })
      expect(await T.get('threads.asks', ravi, { threadId: thread.id })).toMatchObject({ state, notice: expect.any(String), items: [] })
    }
    expect(T.runner.calls.filter((c) => c.channel === 'threads:readOutsideThread' && c.wake)).toEqual([])
  })
})

test('the steps between the messages come when they are asked for, and only then', async () => {
  const thread = await working(ravi)
  const at = '2026-12-31T08:00:00.000Z'
  T.at.get(thread.id)!.inside = { messages: { ok: true, what: 'messages', more: false, messages: [{ id: 'm1', from: 'step', tool: 'Bash', step: 'failed', text: 'bun test', at }, { id: 'm2', from: 'agent', text: 'It is red.', at }] as never } }
  expect((await T.get('threads.messages', ravi, { threadId: thread.id, query: 'steps=true' })).items).toEqual([
    { id: 'm1', from: 'step', name: null, door: null, text: 'bun test', cut: false, interim: false, tool: 'Bash', step: 'failed', at },
    { id: 'm2', from: 'agent', name: null, door: null, text: 'It is red.', cut: false, interim: false, at },
  ])
  const asked = () => (T.runner.calls.findLast((c) => c.channel === 'threads:readOutsideThread')!.args[1] as { steps?: boolean }).steps
  expect(asked()).toBe(true)
  await T.get('threads.messages', ravi, { threadId: thread.id })
  expect(asked()).toBeUndefined()
  expect((await T.api(ravi, 'GET', one(thread.id, '/messages?steps=1'))).status).toBe(400)
})

describe('what a thread asks', () => {
  const ASKS = [
    { id: 'ask 1/bash', action: 'run', what: 'bun install', reason: 'It writes outside the folder.' },
    { id: 'ask-2', action: 'edit', what: 'package.json', edit: { lines: [{ kind: 'removed', text: '"a": 1' }, { kind: 'added', text: '"a": 2' }], replaces: 3 } },
    { id: 'ask-3', action: 'run', what: 'gh pr merge 4', inApp: true },
  ]
  const asking = async (who: Who = computer) => {
    const thread = await working(who)
    T.at.get(thread.id)!.inside = { now: { ok: true, what: 'now', report: null, asks: ASKS as never } }
    return thread
  }

  test('a person at their computer reads it whole and answers it once; the workspace hears who it was', async () => {
    const thread = await asking()
    const got = await T.get('threads.asks', computer, { threadId: thread.id })
    expect(got).toMatchObject({ state: 'read', mayAnswer: true, items: [
      { id: 'ask 1/bash', action: 'run', what: 'bun install', reason: 'It writes outside the folder.', edit: null, inApp: false },
      { id: 'ask-2', action: 'edit', what: 'package.json', reason: null, edit: { lines: [{ kind: 'removed', text: '"a": 1' }, { kind: 'added', text: '"a": 2' }], replaces: 3 }, inApp: false },
      { id: 'ask-3', inApp: true },
    ] })
    expect(T.runner.calls.findLast((c) => c.channel === 'threads:readOutsideThread')!.args[1]).toEqual({ id: thread.id, what: 'now', edits: true })
    for (const answer of ['approve', 'allow_thread', 'deny'] as const) {
      expect(await T.get('threads.answer', computer, { threadId: thread.id, askId: 'ask 1/bash', body: { answer }, key: `press-${answer}` })).toMatchObject({ id: thread.id, answered: answer })
      expect(T.runner.calls.findLast((c) => c.channel === 'threads:answerOutsideAsk')).toMatchObject({
        service: 'cowork-chat', wake: true, actingFor: { userId: T.P.ravi.userId }, args: [expect.any(String), { id: thread.id, askId: 'ask 1/bash', answer, key: `press-${answer}`, edits: true }],
      })
    }
    // the same call again, whose answer was lost: nobody is asked twice, and the record has it once
    const calls = T.runner.calls.filter((c) => c.channel === 'threads:answerOutsideAsk').length
    expect(await T.get('threads.answer', computer, { threadId: thread.id, askId: 'ask 1/bash', body: { answer: 'deny' }, key: 'press-deny' })).toMatchObject({ answered: 'deny' })
    expect(T.runner.calls.filter((c) => c.channel === 'threads:answerOutsideAsk').length).toBe(calls)
    expect((await T.audit(thread.id)).filter((a) => a.action === 'cowork_thread.approval_answered').map((a) => [a.actorType, a.actorId, a.details.door, a.details.answer])).toEqual(
      ['approve', 'allow_thread', 'deny'].map((answer) => ['user', T.P.ravi.userId, 'cli', answer]))
  })

  test('no token answers, whatever it may do; it reads what is asked, and that it may not answer', async () => {
    const thread = await asking(ravi)
    const service = await T.token('service', T.P.ravi, undefined, { role: 'admin' })
    const admin = await T.workspace(T.P.admin, [T.repos.app.id])
    await T.name(service, T.P.admin, [admin])
    const theirs = await working(service, { workspaceId: admin })
    for (const [who, id] of [[ravi, thread.id], [service, theirs.id]] as const) {
      expect((await T.get('threads.asks', who, { threadId: id })).mayAnswer).toBe(false)
      const { status, text } = await T.api(who, 'POST', one(id, '/asks/ask-2'), { answer: 'approve' })
      expect([status, text.includes('cowork:approve')]).toEqual([403, true])
    }
    expect(T.runner.calls.filter((c) => c.channel === 'threads:answerOutsideAsk' && (c.args[1] as { id: string }).id === thread.id)).toEqual([])
  })

  test('who only reads in the workspace, who is not in it, and a sign-in without the right: refused, and in the record', async () => {
    const ws = await T.workspace(T.P.ravi, [T.repos.app.id], { viewers: [T.P.viewer] })
    const thread = await working(computer, { workspaceId: ws })
    const viewer = await T.terminal(T.P.viewer)
    const outsider = await T.terminal(T.P.outsider)
    const dana = await T.terminal(T.P.dana)
    expect((await T.get('threads.asks', viewer, { threadId: thread.id })).mayAnswer).toBe(false)
    expect((await refused(viewer, 'POST', one(thread.id, '/asks/ask-2'), { answer: 'approve' })).slice(0, 2)).toEqual([403, 'forbidden'])
    for (const who of [dana, outsider]) for (const [method, rest, body] of [['GET', '/asks'], ['GET', '/patch'], ['POST', '/asks/ask-2', { answer: 'approve' }]] as const) expect((await refused(who, method, one(thread.id, rest), body)).slice(0, 2)).toEqual([404, 'not_found'])
    const reads = await T.terminal(T.P.dana, ['cowork:read'])
    const writes = await T.api(reads, 'POST', T.path(), { workspaceId: T.WS.dana, task: TASK })
    // by the name that this caller knows the scope by
    expect([writes.status, writes.body.error.details.requiredScopes]).toEqual([403, ['cowork:write']])
    const answers = await T.api(await T.terminal(T.P.ravi, ['cowork:read', 'cowork:write']), 'POST', one(thread.id, '/asks/ask-2'), { answer: 'approve' })
    expect([answers.status, answers.body.error.details.requiredScopes]).toEqual([403, ['cowork:approve']])
    expect((await T.refusals()).filter((r) => r.threadId === thread.id && r.said === 'cli answer workspace').map((r) => r.by)).toContain(T.P.dana.userId)
  })

  test('an ask that is over, one for the app and a workspace that does not hear it say so, and nothing stands in the record', async () => {
    const thread = await asking()
    const answer = () => refused(computer, 'POST', one(thread.id, '/asks/ask-3'), { answer: 'approve' })
    T.runner.onCall('threads:answerOutsideAsk', () => ({ result: 'over' }))
    expect(await answer()).toEqual([409, 'conflict', 'over'])
    T.runner.onCall('threads:answerOutsideAsk', () => ({ result: 'in_app' }))
    expect(await answer()).toEqual([409, 'conflict', 'in_app'])
    for (const error of [new RunnerCallError('timeout', 'slow'), new WorkspaceUnavailableError('machine_away')]) {
      T.runner.onCall('threads:answerOutsideAsk', () => { throw error })
      expect(await answer()).toEqual([503, 'unavailable', 'not_heard'])
    }
    expect(await refused(computer, 'POST', one((await start(computer)).id, '/asks/ask-3'), { answer: 'approve' })).toEqual([409, 'conflict', 'over'])
    for (const body of [{}, { answer: 'yes' }, { answer: 'approve', all: true }, undefined]) expect((await refused(computer, 'POST', one(thread.id, '/asks/ask-3'), body))[0]).toBe(400)
    expect((await T.audit(thread.id)).map((a) => a.action)).not.toContain('cowork_thread.approval_answered')
  })
})

describe('a sign-in of a computer', () => {
  test('starts, follows, sends and stops as the person, at the door of the terminal', async () => {
    const thread = await working(computer)
    expect(thread).toMatchObject({ door: 'cli', from: null, service: false, person: { userId: T.P.ravi.userId } })
    expect(T.starts.find((s) => s.id === thread.id)).toMatchObject({ door: 'cli', person: { id: T.P.ravi.userId } })
    expect((await T.get('threads.send', computer, { threadId: thread.id, body: { text: 'Also the CSV.' } })).message.state).toBe('waiting')
    expect((await T.get('threads.stop', computer, { threadId: thread.id })).stopped).toBe(true)
    expect((await T.audit(thread.id)).filter((a) => a.actorType === 'user').map((a) => [a.action, a.actorId, a.details.door])).toEqual(
      ['cowork_thread.requested', 'cowork_thread.message_sent', 'cowork_thread.stop_requested'].map((action) => [action, T.P.ravi.userId, 'cli']))
  })

  test('with the switch of the terminal off it does nothing here; a token does as before', async () => {
    const thread = await working(ravi)
    await switchTerminal(false)
    try {
      for (const [method, path, body] of [['GET', T.path()], ['GET', one(thread.id)], ['GET', one(thread.id, '/patch')], ['GET', one(thread.id, '/asks')], ['POST', T.path(), { workspaceId: T.WS.ravi, task: TASK }], ['POST', one(thread.id, '/asks/a'), { answer: 'deny' }]] as const) {
        expect(await refused(computer, method, path, body)).toEqual([403, 'feature_disabled', 'cloud.terminal_program'])
      }
      expect((await T.get('threads.places', computer)).items.map((p: CoworkThreadPlace) => p.refused)).toEqual(['off'])
      expect((await T.get('threads.read', ravi, { threadId: thread.id })).id).toBe(thread.id)
    } finally {
      await switchTerminal(true)
    }
  })

  test('with threads from outside off nothing starts and nothing is answered; what works is read and stopped', async () => {
    const thread = await working(computer)
    T.flags['cloud.start_outside'] = false
    expect(await refused(computer, 'POST', T.path(), { workspaceId: T.WS.ravi, task: TASK })).toEqual([403, 'feature_disabled', 'cloud.start_outside'])
    expect(await refused(computer, 'POST', one(thread.id, '/asks/a'), { answer: 'approve' })).toEqual([403, 'feature_disabled', 'cloud.start_outside'])
    expect((await T.get('threads.patch', computer, { threadId: thread.id })).state).toBe('read')
    expect((await T.get('threads.stop', computer, { threadId: thread.id })).stopped).toBe(true)
  })
})

describe('where', () => {
  const places = async (who: Who, ...remotes: string[]): Promise<CoworkThreadPlace[]> => (await T.get('threads.places', who, { query: remotes.map((r) => `remote=${encodeURIComponent(r)}`).join('&') })).items

  test('the repository of a folder is found by any of its addresses, by its name, and only by whoever could start there', async () => {
    const { name, id } = T.repos.app
    const here = { organisation: { id: T.A, slug: T.c.orgA.slug, name: expect.any(String) }, refused: null }
    for (const remote of [`https://github.com/${name}.git`, `https://github.com/${name}`, `git@github.com:${name}.git`, `ssh://git@github.com/${name}`, name, name.toUpperCase()]) {
      for (const who of [ravi, computer, T.P.ravi]) expect(await places(who, remote)).toEqual([{ ...here, repository: { id, fullName: name, defaultBranch: 'main' } }])
    }
    expect(await places(computer)).toEqual([{ ...here, repository: null }])
    expect(await places(computer, 'https://github.com/someone/else.git', '/srv/git/app', 'C:\\repos\\app', '../app', `https://github.com/${name}.git`)).toEqual([{ ...here, repository: expect.objectContaining({ id }) }])
    expect(await places(computer, `https://github.com/another/${name.split('/')[1]}.git`)).toEqual([{ ...here, repository: null }])
    // somebody without a workspace who may make none does not hear that it is there
    expect(await places(T.P.viewer, name)).toEqual([{ ...here, refused: 'rights', repository: null }])
    expect((await T.api(computer, 'GET', `/api/v1/threads/places?${Array.from({ length: 21 }, (_, i) => `remote=r${i}`).join('&')}`)).status).toBe(400)
    expect((await T.api(computer, 'GET', '/api/v1/threads/places?remote=')).status).toBe(400)
  })

  test('a token knows its organisation alone; a person all of theirs, and why one refuses', async () => {
    const eve: Person = await T.w.signIn(`cli2-eve-${Date.now().toString(36)}@a.test`)
    await addMember(T.w, T.A, eve, 'editor')
    await addMember(T.w, T.c.orgB.id, eve, 'viewer')
    const both = await places(await T.terminal(eve), T.repos.app.name)
    expect(both.map((p) => [p.organisation.id, p.refused, p.repository?.id ?? null]).sort()).toEqual([[T.A, null, T.repos.app.id], [T.c.orgB.id, 'rights', null]].sort())
    expect((await places(await T.token('personal', eve), T.repos.app.name)).map((p) => p.organisation.id)).toEqual([T.A])
    await T.w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'test' where id = ${T.c.orgB.id}`
    try {
      expect((await places(await T.terminal(eve))).find((p) => p.organisation.id === T.c.orgB.id)!.refused).toBe('suspended')
    } finally {
      await T.w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${T.c.orgB.id}`
    }
    await T.turn(false)
    try {
      expect((await places(await T.terminal(eve))).find((p) => p.organisation.id === T.A)!.refused).toBe('off')
    } finally {
      await T.turn(true)
    }
    const nobody = await T.w.signIn(`cli2-nobody-${Date.now().toString(36)}@a.test`)
    expect(await places(await T.terminal(nobody))).toEqual([])
    expect((await T.api(null, 'GET', '/api/v1/threads/places')).status).toBe(401)
  })

  test('a service token hears of the repositories in its workspaces, and nothing before one was named', async () => {
    const token = await T.token('service', T.P.ravi)
    expect(await places(token, T.repos.app.name)).toMatchObject([{ refused: 'rights', repository: null }])
    const ws = await T.workspace(T.P.admin, [T.repos.app.id])
    await T.name(token, T.P.admin, [ws])
    expect(await places(token, T.repos.app.name)).toMatchObject([{ refused: null, repository: { id: T.repos.app.id } }])
    expect(await places(token, T.repos.api.name)).toMatchObject([{ refused: null, repository: null }])
  })
})

test('a thread is found by the beginning of its id, among those that the caller may open', async () => {
  const [mine, theirs] = [await start(ravi), await T.get('threads.start', T.P.dana, { body: { workspaceId: T.WS.dana, task: TASK } })]
  const found = async (id: string) => (await T.get('threads.list', ravi, { query: `id=${id}&limit=100` })).items.map((t: CoworkThread) => t.id)
  expect(await found(mine.id)).toEqual([mine.id])
  expect(await found(mine.id.slice(0, 13))).toContain(mine.id)
  expect(await found(mine.id.slice(0, 5).toUpperCase())).toContain(mine.id)
  expect(await found(mine.id.replaceAll('-', '').slice(0, 20))).toEqual([mine.id])
  expect(await found(theirs.id)).toEqual([])
  expect(await found('ffffffff')).toEqual([])
  for (const id of ['', 'abc', 'xyz12345', `${mine.id}00`, '%25%25%25%25']) expect((await T.api(ravi, 'GET', T.path(`?id=${id}`))).status).toBe(400)
})
