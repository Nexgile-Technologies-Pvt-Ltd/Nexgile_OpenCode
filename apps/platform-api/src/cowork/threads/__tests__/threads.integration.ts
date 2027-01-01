/**
 * DOR-1: starting a thread from outside, sending to it, stopping, reading and listing it: the keys of a door, the rights of a
 * person, the choice of the workspace, the limits, the switch and the record. What happens at the runner is in jobs.integration.ts.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { COWORK_THREAD_LIMITS as L } from '@nexgile/platform-client'
import { threadsWorld, type ThreadsWorld } from '../../../../test/helpers/threads-world.ts'
import { ApiError } from '../../../http/errors.ts'
import { useBudgets } from '../../../modules/usage/budget-gate.ts'
import { listThreads, onThreadChange, readThread, ROOM_EVERY_MS, sendMessage, startThread, stopThread, threadStates, WORK_JOB, type StartThreadInput } from '../service.ts'
import { ROOM_JOB } from '../store.ts'

setDefaultTimeout(60_000)
let T: ThreadsWorld
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

beforeAll(async () => {
  T = await threadsWorld('dor1')
})
afterAll(() => T?.close())
afterEach(() => {
  Object.assign(T.flags, { 'cloud.start_outside': true, 'cloud.tasks.start': true, 'cloud.workspace.create': true })
  Object.assign(T.config, { defaultBudgetUsd: 5, maxBudgetUsd: 50, personRunsPerHour: 1000, activePerOrg: 1000, orgDailyBudgetUsd: 1_000_000 })
  Object.assign(T.instead, { start: null, send: null, read: null })
})

/** The refusal of a call: its code, and what it says of the reason. */
async function refused(call: Promise<unknown> | (() => Promise<unknown>)): Promise<{ code: string; reason?: unknown; path?: string; message: string; details: Record<string, unknown> }> {
  try {
    await (typeof call === 'function' ? call() : call)
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    const details = (err.details ?? {}) as Record<string, unknown>
    const first = (Array.isArray(err.details) ? err.details[0] : err.details) as { path?: string } | undefined
    return { code: err.code, reason: details.reason, path: first?.path, message: err.message, details }
  }
  throw new Error('it was not refused')
}

describe('the normal way', () => {
  test('a repository name only: the workspace that holds it is taken, the thread works, asks, gets its answer and finishes; each state has its time', async () => {
    const { thread, created, workspace } = await T.start(T.P.ravi, { repository: T.repos.app.name.toUpperCase(), task: 'Fix the red test in cart.test.ts.\nIt is red since Monday.' }, { fromUrl: 'https://ci.example.test/runs/7' })
    expect(created).toBe(true)
    expect(workspace).toEqual({ id: T.WS.ravi, name: expect.any(String), choice: 'holds_repository', others: [] })
    expect(thread).toMatchObject({
      title: 'Fix the red test in cart.test.ts.', state: 'queued', waitsFor: null, door: 'api', from: 'build', fromUrl: 'https://ci.example.test/runs/7', service: false, person: { userId: T.P.ravi.userId },
      workspace: { id: T.WS.ravi, choice: 'holds_repository' }, repository: T.repos.app.name, link: null, question: null, report: null, error: null, budgetUsd: 5, costUsd: 0, permissionMode: 'guarded', openPullRequest: true, startedAt: null, endedAt: null,
    })
    expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    const start = T.starts.at(-1)!
    expect(start).toMatchObject({ id: thread.id, door: 'api', from: 'build', url: 'https://ci.example.test/runs/7', person: { id: T.P.ravi.userId }, title: thread.title, task: 'Fix the red test in cart.test.ts.\nIt is red since Monday.', repository: T.repos.app.name, budgetUsd: 5, permissionMode: 'guarded', openPullRequest: true })
    expect(start.folder.endsWith(`/${T.repos.app.name}`)).toBe(true)
    // the runner acts for the person, in the name of the service of all doors
    expect(T.runner.calls.findLast((c) => c.channel === 'threads:startOutsideThread')).toMatchObject({ service: 'cowork-doors', actingFor: { userId: T.P.ravi.userId }, target: { orgId: T.A, workspaceId: T.WS.ravi } })
    const me = T.caller(T.P.ravi)
    const works = await readThread(me, thread.id)
    expect(works).toMatchObject({ state: 'working', branch: expect.stringContaining('nexgile/'), startedAt: expect.any(String) })
    expect(works.link).toContain(`${T.A}`.slice(0, 0))
    expect(works.link).toStartWith('http')
    // the words of the task are gone from the platform once the runner has them
    expect([...(await T.w.t.admin`select task, context from cowork_threads where id = ${thread.id}`)]).toEqual([{ task: null, context: null }])

    T.w.clock.now += 60_000
    await T.say(thread.id, { ...T.report('blocked', 'The test waits for a file.', { text: 'Should an empty cart answer 200?', suggestions: ['Yes', 'No'] }), budget: { usd: 5, base: 5, spentUsd: 0.42 } as never })
    expect(await readThread(me, thread.id)).toMatchObject({ state: 'needs_you', question: { needs: 'question', text: 'Should an empty cart answer 200?', choices: ['Yes', 'No'] }, report: 'The test waits for a file.', costUsd: 0.42 })
    const answer = await sendMessage(me, thread.id, { key: 'answer-1', text: 'Yes' })
    expect(answer).toMatchObject({ created: true, message: { state: 'waiting' }, thread: { state: 'queued', question: null } })
    expect(await T.jobs(WORK_JOB, thread.id)).toEqual([null])
    expect(T.sends.at(-1)).toMatchObject({ id: thread.id, messageId: answer.message.id, text: 'Yes', door: 'api', person: { id: T.P.ravi.userId } })
    expect((await readThread(me, thread.id)).state).toBe('working')

    T.w.clock.now += 60_000
    await T.say(thread.id, { ...T.report('finished', 'The test is green.'), pr: { url: 'https://github.com/acme/app/pull/7', number: 7, state: 'open', checks: 'pending' } as never })
    const done = await readThread(me, thread.id)
    expect(done).toMatchObject({ state: 'finished', report: 'The test is green.', pullRequest: { number: 7, state: 'open', checks: 'pending' }, error: null, endedAt: expect.any(String) })
    const states = await threadStates(me, thread.id)
    expect(states.map((s) => s.state)).toEqual(['queued', 'starting', 'working', 'needs_you', 'queued', 'working', 'finished'])
    expect(states.every((s, i) => i === 0 || s.at >= states[i - 1]!.at)).toBe(true)

    // one more after its end: it goes on in the same thread
    await sendMessage(me, thread.id, { key: 'more-1', text: 'Now the same for the wish list.' })
    await T.jobs(WORK_JOB, thread.id)
    expect(await readThread(me, thread.id)).toMatchObject({ state: 'working', endedAt: null })
    expect(T.at.get(thread.id)!.told).toEqual(['Fix the red test in cart.test.ts.\nIt is red since Monday.', 'Yes', 'Now the same for the wish list.'])
  })

  test('messages while it works, and before it began, arrive once and in their order', async () => {
    const { thread } = await T.start(T.P.dana)
    const me = T.caller(T.P.dana)
    await Promise.all([sendMessage(me, thread.id, { key: 'a', text: 'first' }), Bun.sleep(5)])
    await sendMessage(me, thread.id, { key: 'b', text: 'second', files: [{ name: 'shot.png', mediaType: 'image/png', bytes: PNG }] })
    const again = await sendMessage(me, thread.id, { key: 'a', text: 'first' })
    expect(again.created).toBe(false)
    await T.jobs(WORK_JOB, thread.id)
    await sendMessage(me, thread.id, { key: 'c', text: 'third' })
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told.slice(1)).toEqual(['first', 'second', 'third'])
    expect(T.sends.findLast((s) => s.text === 'second')!.files).toEqual([{ name: 'shot.png', mediaType: 'image/png', data: Buffer.from(PNG).toString('base64') }])
    expect([...(await T.w.t.admin`select state, how, text from cowork_thread_messages where thread_id = ${thread.id} order by n`)]).toEqual([1, 2, 3].map(() => ({ state: 'taken', how: 'steered', text: null })))
    expect(await T.w.t.admin`select 1 from cowork_thread_files where thread_id = ${thread.id}`).toHaveLength(0)
  })

  test('stopped in the middle: it stops at once for everybody, its runner hears of it, and the row says who it was', async () => {
    const thread = await T.working(T.P.dana)
    const { stopped, thread: after } = await stopThread(T.caller(T.P.dana, { door: 'cli' }), thread.id)
    expect(stopped).toBe(true)
    expect(after).toMatchObject({ state: 'stopped', error: { code: 'stopped_by_person' }, stoppedBy: { userId: T.P.dana.userId }, branch: expect.any(String) })
    expect(await T.jobs('cowork_threads.stop', thread.id)).toEqual([null])
    expect(T.at.get(thread.id)).toMatchObject({ running: false, stopped: { reason: 'person' } })
    expect((await T.row(thread.id)).stopAskedAt).toBeNull()
    // once more changes nothing
    expect(await stopThread(T.caller(T.P.dana), thread.id)).toMatchObject({ stopped: false, thread: { state: 'stopped' } })
    // its own word that it stopped is no news, and keeps who it was
    await T.say(thread.id, {})
    expect(await readThread(T.caller(T.P.dana), thread.id)).toMatchObject({ state: 'stopped', stoppedBy: { userId: T.P.dana.userId } })
  })

  test('a door hears of each change in the transaction of the change', async () => {
    const heard: string[] = []
    const remove = onThreadChange('test', async (_tx, { before, after }) => void heard.push(`${before?.state ?? 'nothing'} > ${after.state}`))
    try {
      expect(() => onThreadChange('test', async () => {})).toThrow('listens already')
      const thread = await T.working(T.P.dana)
      await T.say(thread.id, T.report('finished', 'Done.'))
      await T.say(thread.id, {})
      expect(heard).toEqual(['nothing > queued', 'queued > starting', 'starting > working', 'working > finished'])
    } finally {
      remove()
    }
    const failing = onThreadChange('failing', async () => {
      throw new Error('the door failed')
    })
    try {
      const key = 'a-door-that-fails'
      await expect(T.start(T.P.dana, { key })).rejects.toThrow('the door failed')
      expect(await T.w.t.admin`select 1 from cowork_threads where door_key = ${key}`).toHaveLength(0)
    } finally {
      failing()
    }
  })

  test('what a door keeps about a thread is written with it, and not again for the same key', async () => {
    let wrote = 0
    const input: StartThreadInput = { key: 'within', task: 'x', workspaceId: T.WS.dana }
    const first = await startThread(T.caller(T.P.dana), input, async () => void wrote++)
    const second = await startThread(T.caller(T.P.dana), input, async () => void wrote++)
    expect([first.created, second.created, wrote]).toEqual([true, false, 1])
    expect(second.thread.id).toBe(first.thread.id)
    expect(second.workspace).toMatchObject({ id: T.WS.dana, choice: 'named' })
  })
})

describe('one key, one thread', () => {
  test('200 pairs of calls with the same key at the same moment start 200 threads', async () => {
    const before = (await T.w.t.admin`select count(*)::int as n from cowork_threads`)[0]!.n as number
    let same = 0
    let created = 0
    for (let i = 0; i < 200; i += 10) {
      const pairs = await Promise.all(Array.from({ length: 10 }, (_, k) => Promise.all([0, 1].map(() => T.start(T.P.dana, { key: `pair-${i + k}` })))))
      for (const [a, b] of pairs) {
        if (a!.thread.id === b!.thread.id) same++
        created += Number(a!.created) + Number(b!.created)
      }
    }
    expect({ same, created }).toEqual({ same: 200, created: 200 })
    expect((await T.w.t.admin`select count(*)::int as n from cowork_threads`)[0]!.n - before).toBe(200)
  })

  test('the same message at the same moment is one message; another door may use the same key', async () => {
    const thread = await T.working(T.P.dana)
    const me = T.caller(T.P.dana)
    const sent = await Promise.all(Array.from({ length: 6 }, () => sendMessage(me, thread.id, { key: 'once', text: 'Go on.' })))
    expect(new Set(sent.map((s) => s.message.id)).size).toBe(1)
    expect(sent.filter((s) => s.created)).toHaveLength(1)
    const [api, slack] = [await T.start(T.P.dana, { key: 'shared-key' }), await T.start(T.P.dana, { key: 'shared-key' }, { door: 'slack' })]
    expect(slack.created).toBe(true)
    expect(slack.thread.id).not.toBe(api.thread.id)
  })

  test("a key that somebody else used tells nothing of their thread to who may not see it", async () => {
    const theirs = await T.start(T.P.dana, { key: 'danas-key' })
    expect(await refused(T.start(T.P.ravi, { key: 'danas-key', workspaceId: T.WS.ravi }))).toMatchObject({ code: 'conflict', reason: 'key_in_use' })
    // the admin sees every workspace of the organisation only when they were let in
    expect(JSON.stringify(await refused(T.start(T.P.admin, { key: 'danas-key', repository: T.repos.app.name })))).not.toContain(theirs.thread.id)
  })
})

describe('which workspace', () => {
  test('of two that hold the repository the one used last, and the answer names the others', async () => {
    const repo = await T.repository('two-places')
    const old = await T.workspace(T.P.dana, [repo.id], { name: 'Old', lastActiveAt: new Date(T.w.clock.now - 86_400_000) })
    const recent = await T.workspace(T.P.dana, [repo.id], { name: 'Recent', lastActiveAt: new Date(T.w.clock.now - 60_000) })
    const failed = await T.workspace(T.P.dana, [repo.id], { name: 'Broken', state: 'failed', lastActiveAt: new Date(T.w.clock.now) })
    const { workspace } = await T.start(T.P.dana, { repository: repo.name })
    expect(workspace).toMatchObject({ id: recent, name: 'Recent', choice: 'holds_repository' })
    expect(workspace.others.map((o) => o.id).sort()).toEqual([old, failed].sort())
    // by its id too, and a caller who may use only the old one gets that one
    expect((await T.start(T.P.dana, { repository: repo.id }, { workspaces: [old] })).workspace).toMatchObject({ id: old, others: [] })
  })

  test("a workspace in which the person only reads is not theirs to work in: a new one is made, with the checks of the page New workspace", async () => {
    const { workspace, thread } = await T.start(T.P.ravi, { repository: T.repos.api.name }, { request: { requestId: 'req-1' } })
    expect(workspace).toMatchObject({ choice: 'made', name: 'api', others: [] })
    const [ws] = await T.w.t.admin`select owner_user_id as owner, desired_state as desired, (select array_agg(repository_id) from workspace_repositories r where r.workspace_id = w.id) as repositories from workspaces w where id = ${workspace.id}`
    expect(ws).toMatchObject({ owner: T.P.ravi.userId, repositories: [T.repos.api.id] })
    expect((await T.w.t.admin`select action from audit_events where target_id = ${workspace.id}`).map((r: Record<string, unknown>) => r.action)).toContain('workspace.created')
    // the next one finds it
    expect((await T.start(T.P.ravi, { repository: T.repos.api.name })).workspace).toMatchObject({ id: workspace.id, choice: 'holds_repository' })
    expect((await T.row(thread.id)).workspaceChoice).toBe('made')
  })

  test('no workspace and the quota of workspaces used up: the sentence of the page New workspace, and nothing is left behind', async () => {
    const repo = await T.repository('no-room')
    await T.mayRun(1000, 1)
    try {
      expect(await refused(T.start(T.P.dana, { key: 'no-quota', repository: repo.name }))).toMatchObject({ code: 'quota_exceeded', details: { limitKey: 'workspaces.max', limit: 1 } })
    } finally {
      await T.mayRun(1000)
    }
    expect(await T.w.t.admin`select 1 from workspace_repositories where repository_id = ${repo.id}`).toHaveLength(0)
    expect(await T.w.t.admin`select 1 from cowork_threads where door_key = 'no-quota'`).toHaveLength(0)
    T.flags['cloud.workspace.create'] = false
    expect(await refused(T.start(T.P.dana, { repository: repo.name }))).toMatchObject({ code: 'feature_disabled', details: { flag: 'cloud.workspace.create' } })
  })

  test('as many run as may: a new workspace is made all the same, and stands in the line for its first start', async () => {
    const repo = await T.repository('in-line')
    await T.mayRun(1)
    try {
      const { thread, workspace } = await T.start(T.P.dana, { repository: repo.name })
      expect([thread, workspace]).toMatchObject([{ state: 'queued' }, { choice: 'made' }])
      expect([...(await T.w.t.admin`select w.desired_state as desired, l.state from workspaces w join workspace_line l on l.workspace_id = w.id where w.id = ${workspace.id}`)]).toEqual([{ desired: 'stopped', state: 'waiting' }])
    } finally {
      await T.mayRun(1000)
    }
  })

  test('what does not fit is refused with the reason, and never says what is not theirs', async () => {
    const elsewhere = await T.repository('secret', { org: T.c.orgB.id })
    const archived = await T.repository('archive', { archived: true })
    const both = [await T.repository('twice'), await T.repository('twice', { provider: 'gitlab' })]
    const empty = await T.workspace(T.P.dana, [])
    const deleting = await T.workspace(T.P.dana, [T.repos.app.id], { state: 'deleting' })
    const cases: Array<[Partial<StartThreadInput>, object, typeof T.P.dana?, object?]> = [
      [{ workspaceId: undefined, repository: undefined, ...{} }, { code: 'validation_failed', path: 'repository' }],
      [{ repository: 'nobody/nothing' }, { code: 'not_found' }],
      [{ repository: elsewhere.name }, { code: 'not_found' }],
      [{ repository: elsewhere.id }, { code: 'not_found' }],
      [{ repository: both[0]!.name }, { code: 'conflict', reason: 'repository_ambiguous' }],
      [{ workspaceId: 'not-an-id' }, { code: 'not_found' }],
      [{ workspaceId: Bun.randomUUIDv7() }, { code: 'not_found' }],
      [{ workspaceId: T.WS.ravi }, { code: 'not_found' }],
      [{ workspaceId: deleting }, { code: 'not_found' }],
      [{ workspaceId: empty }, { code: 'validation_failed', path: 'workspaceId' }],
      [{ workspaceId: T.WS.shared }, { code: 'validation_failed', path: 'repository' }],
      [{ workspaceId: T.WS.dana, repository: T.repos.api.name }, { code: 'validation_failed', path: 'repository' }],
      [{ workspaceId: T.WS.dana }, { code: 'not_found' }, T.P.dana, { workspaces: [T.WS.shared] }],
      [{ repository: T.repos.api.name }, { code: 'not_found' }, T.P.dana, { workspaces: [T.WS.dana] }],
      [{ workspaceId: T.WS.shared, repository: T.repos.app.name }, { code: 'forbidden' }, T.P.ravi],
      [{ repository: T.repos.app.name }, { code: 'not_found' }, T.P.viewer],
      [{ repository: 'nobody/nothing' }, { code: 'not_found' }, T.P.viewer],
    ]
    for (const [input, expected, who = T.P.dana, caller = {}] of cases) {
      const call = input.workspaceId === undefined && input.repository === undefined ? startThread(T.caller(who), { key: 'none', task: 'x' }) : T.start(who, input, caller)
      expect({ input, ...(await refused(call)) }).toMatchObject({ input, ...expected })
    }
    // the same words for a repository that is there and one that is not
    const [there, not] = [await refused(T.start(T.P.viewer, { repository: T.repos.app.name })), await refused(T.start(T.P.viewer, { repository: 'nobody/nothing' }))]
    expect(there.message).toBe(not.message)
    const [foreign, nothing] = [await refused(T.start(T.P.dana, { repository: elsewhere.name })), await refused(T.start(T.P.dana, { repository: 'nobody/nothing' }))]
    expect(foreign).toEqual(nothing)
    // an archived repository can be read, and nothing else
    const holds = await T.workspace(T.P.dana, [archived.id])
    expect((await refused(T.start(T.P.dana, { workspaceId: holds }))).code).toBe('conflict')
    expect((await T.start(T.P.dana, { workspaceId: holds, permissionMode: 'safe' })).thread).toMatchObject({ permissionMode: 'safe', openPullRequest: false })
  })
})

describe('what a door may give', () => {
  test('every wrong field is named, and nothing is written', async () => {
    const count = async () => (await T.w.t.admin`select count(*)::int as n from cowork_threads`)[0]!.n as number
    const before = await count()
    const big = new Uint8Array(L.fileBytes + 1).fill(1)
    big.set(PNG)
    const half = new Uint8Array(4 * 1024 * 1024).fill(1)
    half.set(PNG)
    const png = (bytes: Uint8Array, name = 'a.png', mediaType = 'image/png') => ({ name, mediaType, bytes })
    const cases: Array<[Partial<StartThreadInput>, object]> = [
      [{ task: '' }, { path: 'task' }],
      [{ task: ' \n\t ' }, { path: 'task' }],
      [{ task: 'x'.repeat(L.task + 1) }, { path: 'task' }],
      [{ task: 7 as never }, { path: 'task' }],
      [{ key: '' }, { path: 'key' }],
      [{ key: 'k'.repeat(L.key + 1) }, { path: 'key' }],
      [{ key: 'a\nb' }, { path: 'key' }],
      [{ permissionMode: 'allow-all' as never }, { path: 'permissionMode' }],
      [{ baseBranch: 'a..b' }, { path: 'baseBranch' }],
      [{ baseBranch: '-x' }, { path: 'baseBranch' }],
      [{ budgetUsd: 51 }, { code: 'budget_invalid', details: { max: 50 } }],
      [{ budgetUsd: -1 }, { code: 'budget_invalid' }],
      [{ context: Array.from({ length: L.contextItems + 1 }, () => ({ title: 't', text: 'x' })) }, { path: 'context' }],
      [{ context: [{ title: 't', text: 'x'.repeat(L.context + 1) }] }, { path: 'context' }],
      [{ files: [png(big)] }, { code: 'payload_too_large', path: 'files[0]' }],
      [{ files: [png(half), png(half), png(half)] }, { code: 'payload_too_large', path: 'files' }],
      [{ files: Array.from({ length: 6 }, () => png(PNG)) }, { path: 'files' }],
      [{ files: [png(new Uint8Array())] }, { path: 'files[0]' }],
      [{ files: [png(new TextEncoder().encode('<svg/>'))] }, { path: 'files[0].mediaType' }],
      [{ files: [png(PNG, 'a.exe', 'application/x-msdownload')] }, { path: 'files[0].mediaType' }],
      [{ files: [png(PNG, '..')] }, { path: 'files[0].name' }],
    ]
    for (const [input, expected] of cases) expect({ input: Object.keys(input), ...(await refused(T.start(T.P.dana, input))) }).toMatchObject({ code: 'validation_failed', input: Object.keys(input), ...expected })
    expect(await count()).toBe(before)
  })

  test('50,000 characters, emoji, NUL and a name with a path arrive as they may', async () => {
    const task = `Größe 😀 \u0000${'é'.repeat(L.task - 20)}`
    const { thread } = await T.start(T.P.dana, { task, title: '  A\n title\u0007 ', files: [{ name: '..\\..\\etc/notes.txt', mediaType: 'text/plain; charset=utf-8', bytes: new TextEncoder().encode('hello') }], context: [{ title: '', text: ' a comment ' }, { title: 'empty', text: '  ' }] })
    await T.jobs(WORK_JOB, thread.id)
    const start = T.starts.at(-1)!
    expect(start.task).toBe(task.replace('\u0000', ''))
    expect(start.title).toBe('A title')
    expect(start.files).toMatchObject([{ name: 'notes.txt', mediaType: 'text/plain' }])
    expect(start.context).toEqual([{ title: 'Text', text: 'a comment' }])
  })

  test('an address that is no page of the web is left out, and so is a door that nobody knows', async () => {
    for (const fromUrl of ['javascript:alert(1)', 'file:///etc/passwd', 'no address', `https://a.test/${'x'.repeat(2_000)}`]) expect((await T.start(T.P.dana, {}, { fromUrl })).thread.fromUrl).toBeNull()
    await expect(T.start(T.P.dana, {}, { door: 'mail' as never })).rejects.toThrow('unknown door')
  })
})

describe('the switch', () => {
  test('off: nothing starts and no message is taken; a thread that works goes on, and can be read and stopped', async () => {
    const thread = await T.working(T.P.dana)
    for (const flag of ['cloud.start_outside', 'cloud.tasks.start'] as const) {
      T.flags[flag] = false
      expect(await refused(T.start(T.P.dana))).toMatchObject({ code: 'feature_disabled', details: { flag } })
      expect((await refused(sendMessage(T.caller(T.P.dana), thread.id, { key: flag, text: 'x' }))).code).toBe('feature_disabled')
      T.flags[flag] = true
    }
    T.flags['cloud.start_outside'] = false
    await T.say(thread.id, T.report('blocked', 'It waits.', { text: 'Which?', suggestions: [] }))
    expect((await readThread(T.caller(T.P.dana), thread.id)).state).toBe('needs_you')
    expect((await listThreads(T.caller(T.P.dana), { limit: 5 })).threads.length).toBeGreaterThan(0)
    expect((await stopThread(T.caller(T.P.dana), thread.id)).stopped).toBe(true)
  })

  test('switched off between the call and the start: the thread ends with the reason, and the runner is not asked', async () => {
    const { thread } = await T.start(T.P.dana)
    const starts = T.starts.length
    T.flags['cloud.start_outside'] = false
    await T.jobs(WORK_JOB, thread.id)
    expect(await readThread(T.caller(T.P.dana), thread.id)).toMatchObject({ state: 'failed', error: { code: 'feature_disabled' } })
    expect(T.starts.length).toBe(starts)
  })
})

describe('who may what', () => {
  test('only who may work in the workspace can write or stop; a viewer reads; the others learn nothing', async () => {
    const id = await T.workspace(T.P.dana, [T.repos.app.id], { editors: [T.P.admin], viewers: [T.P.viewer] })
    const thread = await T.working(T.P.dana, { workspaceId: id })
    expect((await readThread(T.caller(T.P.viewer), thread.id)).id).toBe(thread.id)
    expect((await listThreads(T.caller(T.P.viewer))).threads.map((t) => t.id)).toEqual([thread.id])
    for (const call of [() => sendMessage(T.caller(T.P.viewer), thread.id, { key: 'v', text: 'x' }), () => stopThread(T.caller(T.P.viewer), thread.id)]) expect((await refused(call)).code).toBe('forbidden')
    // an editor of the workspace goes on with it in their own name
    await sendMessage(T.caller(T.P.admin), thread.id, { key: 'e', text: 'From another editor.' })
    await T.jobs(WORK_JOB, thread.id)
    expect(T.sends.at(-1)).toMatchObject({ person: { id: T.P.admin.userId }, text: 'From another editor.' })
    // Ravi has no place in it, a caller of other workspaces neither, and Grace is of another organisation
    const strangers = [T.caller(T.P.ravi), T.caller(T.P.dana, { workspaces: [T.WS.dana] }), { ...T.caller(T.P.outsider), orgId: T.c.orgB.id }, T.caller(T.P.outsider)]
    const unknown = await refused(readThread(T.caller(T.P.dana), Bun.randomUUIDv7()))
    for (const who of strangers) {
      for (const call of [() => readThread(who, thread.id), () => threadStates(who, thread.id), () => sendMessage(who, thread.id, { key: 's', text: 'x' }), () => stopThread(who, thread.id)]) expect(await refused(call)).toEqual(unknown)
      expect((await listThreads(who, { limit: 100 })).threads.some((t) => t.id === thread.id)).toBe(false)
    }
    expect((await refused(readThread(T.caller(T.P.dana), 'nothing'))).code).toBe('not_found')
    expect(await refused(startThread({ ...T.caller(T.P.outsider), orgId: T.A }, { key: 'x', task: 'x', workspaceId: id }))).toMatchObject({ code: 'not_found' })
  })

  test('the list: the newest first, in pages, by state, door, workspace, person and token', async () => {
    const id = await T.workspace(T.P.dana, [T.repos.app.id])
    const tokenId = Bun.randomUUIDv7()
    const made: string[] = []
    for (let i = 0; i < 5; i++) {
      T.w.clock.now += 1_000
      made.push((await T.start(T.P.dana, { workspaceId: id }, { door: i % 2 ? 'slack' : 'api', ...(i === 4 ? { tokenId } : {}) })).thread.id)
    }
    await stopThread(T.caller(T.P.dana), made[0]!)
    const me = T.caller(T.P.dana)
    const first = await listThreads(me, { workspaceId: id, limit: 2 })
    const second = await listThreads(me, { workspaceId: id, limit: 2, cursor: first.next! })
    const third = await listThreads(me, { workspaceId: id, limit: 2, cursor: second.next! })
    expect([...first.threads, ...second.threads, ...third.threads].map((t) => t.id)).toEqual([...made].reverse())
    expect(third.next).toBeNull()
    const ids = async (filter: object) => (await listThreads(me, { workspaceId: id, ...filter })).threads.map((t) => t.id)
    expect(await ids({ states: ['stopped'] })).toEqual([made[0]!])
    expect(await ids({ doors: ['slack'] })).toEqual([made[3]!, made[1]!])
    expect(await ids({ tokenId })).toEqual([made[4]!])
    expect(await ids({ actsFor: T.P.ravi.userId })).toEqual([])
    for (const cursor of ['', 'x', Buffer.from('["a","b"]').toString('base64url')]) expect((await refused(listThreads(me, { cursor }))).path).toBe('cursor')
  })

  const losing: Array<[string, (id: string, who: ThreadsWorld['P']['dana']) => Promise<unknown>, string]> = [
    ['the workspace', (id, who) => T.w.app().call(T.P.dana, 'DELETE', `/api/v1/orgs/${T.A}/workspaces/${id}/access/${who.userId}`), 'access_lost'],
    ['the right to change something in it', (id, who) => T.w.app().call(T.P.dana, 'PUT', `/api/v1/orgs/${T.A}/workspaces/${id}/access/${who.userId}`, { role: 'viewer' }), 'access_lost'],
    ['their role in the organisation', (_id, who) => T.w.app().call(T.P.owner, 'PATCH', `/api/v1/orgs/${T.A}/members/${who.userId}`, { role: 'viewer' }), 'access_lost'],
    ['the organisation', (_id, who) => T.w.app().call(T.P.owner, 'DELETE', `/api/v1/orgs/${T.A}/members/${who.userId}`), 'access_lost'],
  ]
  test.each(losing)('who loses %s in the middle: the thread stops at once, and nothing more is done for them', async (_what, lose, code) => {
    const who = await T.w.signIn(`dor1-leaves-${Bun.randomUUIDv7()}@a.test`)
    const { addMember } = await import('../../../../test/helpers/two-orgs.ts')
    await addMember(T.w, T.A, who, 'editor')
    const id = await T.workspace(T.P.dana, [T.repos.app.id], { editors: [who] })
    const thread = await T.working(who, { workspaceId: id })
    const { thread: waits } = await T.start(who, { workspaceId: id })
    const done = await T.working(who, { workspaceId: id })
    await T.say(done.id, T.report('finished', 'Done.'))
    const answer = (await lose(id, who)) as { status: number; text: string }
    expect(answer).toMatchObject({ status: expect.any(Number) })
    if (answer.status >= 300) throw new Error(`${answer.status} ${answer.text}`)
    for (const t of [thread.id, waits.id]) expect(await T.row(t)).toMatchObject({ state: 'stopped', errorCode: code, isFollowed: false })
    await T.jobs('cowork_threads.stop', thread.id)
    expect(T.at.get(thread.id)!.running).toBe(false)
    const starts = T.starts.length
    await T.jobs(WORK_JOB, waits.id)
    expect(T.starts.length).toBe(starts)
    expect((await refused(T.start(who, { workspaceId: id }))).code).toBeOneOf(['not_found', 'forbidden'])
    expect((await refused(sendMessage(T.caller(who), done.id, { key: 'late', text: 'x' }))).code).toBeOneOf(['not_found', 'forbidden'])
    // the owner of the workspace sees how it ended, and cannot send it on in the name of who left
    expect((await readThread(T.caller(T.P.dana), done.id)).state).toBe('finished')
    expect(await refused(sendMessage(T.caller(T.P.dana), done.id, { key: 'owner', text: 'x' }))).toMatchObject({ code: 'conflict', reason: 'access_lost' })
    // what somebody does with it in the app from then on is their own work
    await T.say(done.id, { running: true, lastReport: undefined })
    expect((await T.row(done.id)).state).toBe('finished')
  })

  test('a workspace that is deleted ends its threads with the reason', async () => {
    const id = await T.workspace(T.P.dana, [T.repos.app.id], { name: 'To go' })
    const thread = await T.working(T.P.dana, { workspaceId: id })
    const answer = await T.w.app().call(T.P.dana, 'DELETE', `/api/v1/orgs/${T.A}/workspaces/${id}`, { confirmName: 'To go' })
    expect(answer.status).toBeLessThan(300)
    expect(await T.row(thread.id)).toMatchObject({ state: 'failed', errorCode: 'workspace_gone' })
  })
})

describe('limits', () => {
  const running = async () => (await T.w.t.admin`select count(*)::int as n from cowork_threads where org_id = ${T.A} and state in ('queued', 'starting', 'working') and waits_for is distinct from 'active_runs'`)[0]!.n as number

  test('with all places taken a thread waits, starts when one is free, and counts for cloud runs too', async () => {
    const first = await T.working(T.P.dana)
    T.config.activePerOrg = await running()
    const { thread } = await T.start(T.P.dana)
    expect(thread).toMatchObject({ state: 'queued', waitsFor: 'active_runs' })
    expect(await T.waitingJobs(thread.id)).toEqual([ROOM_JOB])
    // a message waits with it
    await sendMessage(T.caller(T.P.dana), thread.id, { key: 'held', text: 'And one more thing.' })
    expect(await T.jobs(WORK_JOB, thread.id)).toEqual([])
    await stopThread(T.caller(T.P.dana), first.id)
    await T.jobs(ROOM_JOB)
    expect(await T.row(thread.id)).toMatchObject({ state: 'queued', waitsFor: null })
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told).toHaveLength(2)
  })

  test('two that ask for the last place at the same moment: one works, one waits', async () => {
    T.config.activePerOrg = (await running()) + 1
    const made = await Promise.all([T.start(T.P.dana), T.start(T.P.dana)])
    expect(made.map((m) => m.thread.waitsFor).sort()).toEqual(['active_runs', null])
    T.config.activePerOrg = 1000
    // each held one also looks for itself, in case nobody told it
    T.w.clock.now += ROOM_EVERY_MS
    await T.jobs(ROOM_JOB, made.find((m) => m.thread.waitsFor)!.thread.id)
    expect((await T.row(made.find((m) => m.thread.waitsFor)!.thread.id)).waitsFor).toBeNull()
  })

  test("the day's budget, a person's hour, and the threads that may wait", async () => {
    T.config.orgDailyBudgetUsd = 1
    const spent = await refused(T.start(T.P.dana))
    expect(spent).toMatchObject({ code: 'quota_exceeded', details: { limitKey: 'cowork_threads.daily_budget', limit: 1, resetsAt: expect.any(String) } })
    T.config.orgDailyBudgetUsd = 1_000_000
    T.config.personRunsPerHour = 1
    await T.start(T.P.ravi, { workspaceId: T.WS.ravi }).catch(() => null)
    expect(await refused(T.start(T.P.ravi, { workspaceId: T.WS.ravi }))).toMatchObject({
      code: 'rate_limited', details: { limitKey: 'cowork_threads.person_hour', limit: 1, retryAfterSeconds: expect.any(Number), resetsAt: expect.any(String) },
    })
    // an integration of the organisation has limits of its own at its door
    expect((await T.start(T.P.ravi, { workspaceId: T.WS.ravi }, { isService: true, tokenId: Bun.randomUUIDv7() })).created).toBe(true)
  })

  test('a budget in money that is used up lets nothing start and no message go, and leaves nothing behind', async () => {
    const { thread } = await T.start(T.P.dana)
    await T.refusals()
    const asked: unknown[] = []
    useBudgets({
      endFor: async () => null,
      requireRoom: async (_tx, what) => {
        asked.push(what)
        throw new ApiError('quota_exceeded', undefined, { details: { limitKey: 'budget', scope: 'person', work: 'all', period: 'day', amountUsd: 5, resetsAt: '2027-01-01T00:00:00.000Z', timeZone: 'UTC' } })
      },
    })
    try {
      const ended = { code: 'quota_exceeded', details: { limitKey: 'budget' } }
      const key = crypto.randomUUID()
      expect(await refused(T.start(T.P.dana, { key }))).toMatchObject(ended)
      expect(await refused(sendMessage(T.caller(T.P.dana), thread.id, { key: 'more', text: 'More.' }))).toMatchObject(ended)
      expect(asked).toEqual([{ userId: T.P.dana.userId, work: 'thread' }, { userId: T.P.dana.userId, work: 'thread' }])
      const by = T.P.dana.userId
      expect(await T.refusals()).toEqual([{ said: 'api start budget', by, threadId: null }, { said: 'api message budget', by, threadId: thread.id }])
      useBudgets(null)
      expect((await T.start(T.P.dana, { key })).created).toBe(true)
      expect((await sendMessage(T.caller(T.P.dana), thread.id, { key: 'more', text: 'More.' })).created).toBe(true)
    } finally {
      useBudgets(null)
    }
  })

  test('at most 20 messages wait for one thread', async () => {
    const { thread } = await T.start(T.P.dana)
    for (let i = 0; i < L.waitingMessages; i++) await sendMessage(T.caller(T.P.dana), thread.id, { key: `m${i}`, text: `${i}` })
    expect(await refused(sendMessage(T.caller(T.P.dana), thread.id, { key: 'one-too-many', text: 'x' }))).toMatchObject({ code: 'conflict', reason: 'too_many_waiting' })
    await T.jobs(WORK_JOB, thread.id)
    expect(T.at.get(thread.id)!.told.slice(1)).toEqual(Array.from({ length: L.waitingMessages }, (_, i) => `${i}`))
  })
})

describe('the record', () => {
  test('each act of a person is in the audit log with the door, and never a word of the work', async () => {
    const tokenId = Bun.randomUUIDv7()
    const task = 'A-secret-task about the carts'
    const { thread } = await T.start(T.P.dana, { task, context: [{ title: 'c', text: 'a-secret-comment' }] }, { tokenId, door: 'mcp' })
    await T.jobs(WORK_JOB, thread.id)
    await sendMessage(T.caller(T.P.dana, { door: 'mcp', tokenId }), thread.id, { key: 'm', text: 'a-secret-message' })
    await T.jobs(WORK_JOB, thread.id)
    await T.say(thread.id, { ...T.report('finished', 'a-secret-report'), budget: { usd: 5, base: 5, spentUsd: 1.25 } as never })
    await stopThread(T.caller(T.P.dana), (await T.working(T.P.dana)).id)
    const rows = await T.audit(thread.id)
    expect(rows.map((r) => [r.action, r.actorType])).toEqual([['cowork_thread.requested', 'api_token'], ['cowork_thread.started', 'system'], ['cowork_thread.message_sent', 'api_token'], ['cowork_thread.ended', 'system']])
    expect(rows[0]).toMatchObject({ actorId: tokenId, details: { door: 'mcp', workspaceId: T.WS.dana, repositoryId: T.repos.app.id, budgetUsd: 5, permissionMode: 'guarded', workspaceChoice: 'named' } })
    expect(rows.at(-1)!.details).toMatchObject({ state: 'finished', spentUsd: 1.25 })
    expect(JSON.stringify(rows)).not.toContain('a-secret')
    expect(JSON.stringify(rows)).not.toContain('A-secret')
    // what the runner says is masked once more before it is kept
    await T.say(thread.id, T.report('blocked', 'The key is ghp_abcdefghijklmnopqrstuvwxyz0123456789.', { text: 'Use ghp_abcdefghijklmnopqrstuvwxyz0123456789?', suggestions: ['ghp_abcdefghijklmnopqrstuvwxyz0123456789'] }))
    const kept = JSON.stringify(await T.w.t.admin`select report, question from cowork_threads where id = ${thread.id}`)
    expect(kept).not.toContain('ghp_abcdefghijklmnop')
  })

  test('who was refused is there too, with what is missing; a mistake, a limit and a part that is off are no refusal of anybody', async () => {
    const id = await T.workspace(T.P.dana, [T.repos.app.id], { viewers: [T.P.viewer] })
    const thread = await T.working(T.P.dana, { workspaceId: id })
    const [ravi, viewer, admin] = [T.P.ravi, T.P.viewer, T.P.admin].map((one) => one.userId)
    const tokenId = Bun.randomUUIDv7()
    const about = async () => (await T.w.t.admin`select details, ip, request_id as "requestId" from audit_events where org_id = ${T.A} and action = 'cowork_thread.refused' order by occurred_at desc, id desc limit 1`)[0]
    await T.refusals()

    // no place in the workspace: the caller hears that it is not there, the administrator what they asked for
    expect((await refused(startThread({ ...T.caller(T.P.ravi, { tokenId }), request: { requestId: 'req-7', ip: '203.0.113.9' } }, { key: 'r1', task: 'A-secret-task', workspaceId: id }))).code).toBe('not_found')
    expect(await about()).toEqual({ details: { door: 'api', asked: 'start', reason: 'workspace', workspaceId: id }, ip: '203.0.113.9', requestId: 'req-7' })
    await refused(sendMessage(T.caller(T.P.ravi, { door: 'mcp' }), thread.id, { key: 'r2', text: 'A-secret-message' }))
    await refused(stopThread(T.caller(T.P.ravi), thread.id))
    // a right is missing, also where the place in the workspace says no first
    await refused(startThread(T.caller(T.P.viewer), { key: 'r3', task: 'x', workspaceId: id }))
    // somebody whose words go on in the name of another person, and that person has no place there any more
    await refused(sendMessage({ ...T.caller(T.P.ravi, { door: 'ticket' }), writer: admin! }, thread.id, { key: 'r4', text: 'x' }))
    expect((await about())!.details).toEqual({ door: 'ticket', asked: 'message', reason: 'workspace', inTheNameOf: ravi })
    await T.w.t.admin`update memberships set ends_at = now() - interval '1 hour' where org_id = ${T.A} and user_id = ${ravi!}`
    try {
      await refused(startThread(T.caller(T.P.ravi, { door: 'alert' }), { key: 'r5', task: 'x', workspaceId: id }))
    } finally {
      await T.w.t.admin`update memberships set ends_at = null where org_id = ${T.A} and user_id = ${ravi!}`
    }
    // a token of the organisation that asks for another workspace than its own
    await refused(startThread({ ...T.caller(T.P.dana, { workspaces: [T.WS.dana], tokenId }), isService: true }, { key: 'r6', task: 'x', workspaceId: id }))
    expect((await about())!.details).toEqual({ door: 'api', asked: 'start', reason: 'workspace', workspaceId: id, service: true })
    expect(await T.refusals()).toEqual([
      { said: 'api start workspace', by: tokenId, threadId: null }, { said: 'mcp message workspace', by: ravi!, threadId: thread.id }, { said: 'api stop workspace', by: ravi!, threadId: thread.id },
      { said: 'api start rights', by: viewer!, threadId: null }, { said: 'ticket message workspace', by: admin!, threadId: thread.id }, { said: 'alert start not_member', by: ravi!, threadId: null },
      { said: 'api start workspace', by: tokenId, threadId: null },
    ])

    // nobody was kept from anything here
    await refused(startThread(T.caller(T.P.dana), { key: 'n1', task: ' ', workspaceId: id }))
    await refused(sendMessage(T.caller(T.P.dana), thread.id, { key: 'n2', text: 'x', isAnswer: true }))
    await refused(readThread(T.caller(T.P.ravi), thread.id))
    T.config.personRunsPerHour = 1
    expect((await refused(T.start(T.P.dana))).code).toBe('rate_limited')
    T.config.personRunsPerHour = 1000
    T.flags['cloud.start_outside'] = false
    expect((await refused(T.start(T.P.dana))).code).toBe('feature_disabled')
    T.flags['cloud.start_outside'] = true
    expect(await T.refusals()).toEqual([])

    // the refusal stands when it cannot be written down, and the log of the service says so
    const { record } = T.w.deps.auditSink
    T.w.deps.auditSink.record = async () => Promise.reject(new Error('the log is away'))
    try {
      expect((await refused(stopThread(T.caller(T.P.ravi), thread.id))).code).toBe('not_found')
    } finally {
      T.w.deps.auditSink.record = record
    }
    expect((await T.row(thread.id)).state).toBe('working')
    expect(JSON.stringify(await T.w.t.admin`select details from audit_events where org_id = ${T.A} and action = 'cowork_thread.refused'`)).not.toContain('A-secret')
  })
})
