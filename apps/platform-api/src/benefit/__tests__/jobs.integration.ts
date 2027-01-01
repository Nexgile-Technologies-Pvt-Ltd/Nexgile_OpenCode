/** CTL-11: the nightly run where something goes wrong or comes from elsewhere: a Git host that is away, two copies of the platform, the switch, finished threads, programs, and people without an account at the host. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { whileShut } from '../../../test/helpers/shut-organisation.ts'
import { HostAccessError, HostRequestError } from '../../specs/repo-sync/host-error-types.ts'
import { forgetOld, registerBenefitJobs, runCount } from '../jobs.ts'
import { benefitWorld, BOT, DAY, NOW, type BenefitWorld } from './benefit-world.ts'

setDefaultTimeout(60_000)

let x: BenefitWorld
beforeAll(async () => {
  x = await benefitWorld('jobs')
}, 120_000)
afterAll(async () => {
  await x?.close()
})
/** Every test has its own repositories and begins without numbers. */
beforeEach(async () => {
  x.w.clock.now = NOW
  await x.w.t.admin`update repositories set removed_at = now() where org_id = ${x.A}`
  for (const table of ['benefit_requests', 'benefit_days', 'benefit_threads', 'benefit_sums', 'benefit_people', 'benefit_repositories', 'benefit_orgs', 'cowork_threads', 'work_entries']) await x.w.t.admin.unsafe(`delete from ${table} where org_id = '${x.A}'`)
  await x.w.t.admin`delete from usage_events where org_id = ${x.A}`
  await x.w.t.admin`delete from jobs where kind = 'benefit.run'`
})

const requests = async (): Promise<Record<string, any>> => Object.fromEntries((await x.rows('benefit_requests')).map((r) => [r.number, r]))
const merged = (day: number) => ({ opened: `2026-12-${String(day).padStart(2, '0')}T08:00:00Z`, merged: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z` })

describe('a Git host that does not answer', () => {
  test('holds nothing up: the others count, the page names it, and the next look has everything', async () => {
    const [good, bad] = [await x.repository({ name: 'northwind/good' }), await x.repository({ name: 'northwind/bad', provider: 'gitlab' })]
    for (const r of [good, bad]) {
      x.pull(r, { thread: 'aa111111', ...merged(1) })
      x.pull(r, { by: 'ada', ...merged(2) })
    }
    bad.host.trouble = () => new HostRequestError('gitlab', 'merge_requests.list', null, 'GitLab could not be reached.', true)
    expect(await x.count()).toBe(true)
    const r = await x.report()
    expect([r.agents!.merged, r.notReadCount, r.notRead]).toEqual([1, 1, [{ name: 'northwind/bad', problem: 'away', since: null }]])

    // it is not asked again before the wait is over, and what is known stays
    bad.host.asked.length = 0
    await x.count()
    expect(bad.host.asked).toEqual([])
    x.w.clock.now = NOW + DAY
    bad.host.trouble = () => new HostAccessError('gitlab', 'token_refused', 'The token was refused')
    await x.count()
    expect((await x.report()).notRead).toMatchObject([{ name: 'northwind/bad', problem: 'refused' }])
    x.w.clock.now = NOW + 2 * DAY
    bad.host.trouble = null as never
    await x.count()
    const now = await x.report()
    expect([now.agents!.merged, now.people!.merged, now.notReadCount]).toEqual([2, 2, 0])
  })

  test('an error of ours is an error of the job, not of the host', async () => {
    const r = await x.repository()
    r.host.trouble = () => new TypeError('a mistake')
    await expect(x.count()).rejects.toThrow('a mistake')
    expect(await x.rows('benefit_sums')).toEqual([])
  })
})

describe('one run', () => {
  test('two copies at once give the numbers of one, and read each pull request without a second line', async () => {
    const r = await x.repository()
    for (let i = 1; i <= 12; i++) x.pull(r, { thread: `bb00000${i.toString(16)}`, ...merged(i) })
    for (let i = 1; i <= 12; i++) await x.use(x.P.editor, `2026-12-${String(i).padStart(2, '0')}`, 1, { thread: `bb00000${i.toString(16)}` })
    const second = x.makeApp().env
    expect(await Promise.all([x.count(), runCount(second, x.A)])).toEqual([true, true])
    expect(await x.report()).toMatchObject({ agents: { opened: 12, merged: 12, usd: 12, usdForEach: 1 } })
    expect((await x.rows('benefit_days')).length).toBe(12)
  })

  test('one that is stopped in the middle goes on where it was', async () => {
    const r = await x.repository()
    for (let i = 1; i <= 20; i++) x.pull(r, { thread: `cc0000${String(i).padStart(2, '0')}`, ...merged(i) })
    const stop = new AbortController()
    let n = 0
    r.host.before = async () => {
      if (++n === 10) stop.abort()
    }
    expect(await runCount(x.env, x.A, stop.signal)).toBe(false)
    const read = Object.keys(await requests()).length
    expect(read).toBeGreaterThan(0)
    expect(read).toBeLessThan(20)
    expect(await x.rows('benefit_sums')).toEqual([])
    r.host.before = undefined as never
    r.host.asked.length = 0
    expect(await x.count()).toBe(true)
    // only those that were left, with their commits
    expect(r.host.asked.filter((a) => /^\d+$/.test(a) || a.startsWith('one')).length).toBeLessThanOrEqual(20 - read)
    expect((await x.report()).agents!.merged).toBe(20)
  })

  test('the timer orders it once a day, for whom the switch is on, and again after some hours when it did not come to its end', async () => {
    await x.repository()
    await x.flag(true, { allowOrgs: [x.A], percent: 0 })
    try {
      const mine = async () => (await x.jobs()).filter((j) => j.orgId === x.A).length
      await whileShut(x.w.t.admin, x.A, async () => {
        await x.due()
        expect(await mine()).toBe(0)
      })
      await Promise.all([x.due(), x.due()])
      expect(await mine()).toBe(1)
      await x.due()
      expect(await mine()).toBe(1)
      x.w.clock.now += 7 * 3_600_000
      await x.due()
      expect(await mine()).toBe(2)
      await x.count()
      x.w.clock.now += 7 * 3_600_000
      await x.due()
      expect(await mine()).toBe(2)
      // half an hour after midnight in Berlin the day is over
      x.w.clock.now = Date.parse('2026-12-30T23:20:00Z')
      await x.due()
      expect(await mine()).toBe(2)
      x.w.clock.now = Date.parse('2026-12-30T23:31:00Z')
      await x.due()
      expect(await mine()).toBe(3)
      expect((await x.jobs()).filter((j) => j.orgId === x.B)).toEqual([])
    } finally {
      await x.flag(true)
    }
  })

  test('with the switch off for it a job does nothing at all', async () => {
    const r = await x.repository()
    x.pull(r, { thread: 'dd111111', ...merged(1) })
    const jobs = new Map<string, { handler(payload: unknown, ctx: object): Promise<void> }>()
    registerBenefitJobs({ has: () => false, register: (kind: string, job: never) => void jobs.set(kind, job) } as never, () => x.env)
    await x.flag(false)
    try {
      await jobs.get('benefit.run')!.handler({}, { orgId: x.A, db: x.w.t.db })
      expect([r.host.asked, await x.rows('benefit_orgs')]).toEqual([[], []])
    } finally {
      await x.flag(true)
    }
    await jobs.get('benefit.run')!.handler({}, { orgId: x.A, db: x.w.t.db })
    expect((await x.report()).agents!.merged).toBe(1)
  })

  test('an organisation of one day, and one of today', async () => {
    const r = await x.repository()
    x.pull(r, { thread: 'ee111111', opened: '2026-12-29T08:00:00Z', merged: '2026-12-29T10:00:00Z' })
    x.pull(r, { thread: 'ee222222', opened: '2026-12-01T08:00:00Z', merged: '2026-12-01T10:00:00Z' })
    const [{ at }] = (await x.w.t.admin`select created_at as at from organizations where id = ${x.A}`) as [{ at: Date }]
    try {
      await x.w.t.admin`update organizations set created_at = '2026-12-30T08:00:00Z' where id = ${x.A}`
      expect(await x.count()).toBe(true)
      expect(await x.report()).toMatchObject({ countedUntil: null, firstMonth: null, agents: { merged: 0 }, isCounting: false })
      await x.w.t.admin`update organizations set created_at = '2026-12-29T07:00:00Z' where id = ${x.A}`
      await x.w.t.admin`delete from benefit_orgs where org_id = ${x.A}`
      await x.w.t.admin`delete from benefit_repositories where org_id = ${x.A}`
      expect(await x.count()).toBe(true)
      const day = await x.report()
      expect([day.countedUntil, day.firstMonth, day.agents!.merged, day.used.days.length]).toEqual(['2026-12-29', '2026-12', 1, 1])
    } finally {
      await x.w.t.admin`update organizations set created_at = ${at} where id = ${x.A}`
    }
  })
})

describe('what counts', () => {
  test('squashed by the host, merged by a queue, of an agent without a thread, of a program, and what the platform writes by itself', async () => {
    const r = await x.repository({ name: 'northwind/mixed' })
    // squashed: one commit of the host on main, with the commits of the branch still in the pull request
    x.pull(r, { number: 1, thread: 'ab000001', ...merged(1), mergeCommit: '1'.repeat(40) })
    // the merge queue is a program, the work is a person's
    x.pull(r, { number: 2, by: 'ada', ...merged(2), commits: [{ title: "Merge branch 'main' into feature-2", author: 'ada', at: '2026-12-02T09:00:00Z' }] })
    // of an agent whose thread nobody knows any more: our account at the host opened it
    x.pull(r, { number: 3, by: BOT, headRef: 'improve-the-docs', ...merged(3) })
    // renewed packages
    x.pull(r, { number: 4, by: 'renovate[bot]', isByProgram: true, ...merged(4) })
    // what the platform writes by itself is no agent's work
    x.pull(r, { number: 5, by: BOT, headRef: 'nexgile/specs/orders', ...merged(5) })
    await x.count()
    const all = await requests()
    expect(Object.values(all).map((q) => [q.number, q.made_by, q.is_changed])).toEqual([[1, 'agent', false], [2, 'person', false], [3, 'agent', false], [4, 'program', false], [5, 'program', false]])
    expect(await x.report()).toMatchObject({ agents: { merged: 2, usd: 0, usdForEach: null }, people: { merged: 1 }, programsMerged: 2 })
    expect((await x.lines('work')).items.map((l) => [l.key, l.agents!.merged]).sort()).toEqual([['other', 1], ['thread', 1]])
  })

  test('who opened it is known once they linked their account: at GitHub, at GitLab, and by the address at Azure DevOps', async () => {
    const [hub, lab, azure] = [await x.repository(), await x.repository({ provider: 'gitlab' }), await x.repository({ provider: 'azure_devops' })]
    const P = x.P
    await x.w.t.admin`insert into user_git_identities (user_id, provider, host_user_id, login, linked_at) values (${P.viewer.userId}, 'github', 9001, 'vic', now())`
    await x.w.t.admin`
      insert into person_git_accounts (org_id, id, user_id, provider, base_url, host_user_id, login, display_name, commit_email, state, linked_at, updated_at)
      values (${x.A}, ${Bun.randomUUIDv7()}, ${P.editor.userId}, 'gitlab', 'https://gitlab.test', '77', 'ed', 'Ed', 'ed@a.test', 'identity', now(), now())`
    for (const r of [hub, lab, azure]) x.pull(r, { number: 1, thread: 'ae000001', ...merged(1) })
    const by = (r: typeof hub, author: object) => (x.pull(r, { number: 2, by: 'x', ...merged(2) }), Object.assign(r.host.requests.get(2)!, { author: { id: null, login: null, name: null, ...author } }))
    by(hub, { id: '9001', login: 'renamed' })
    by(lab, { id: '77', login: 'ed' })
    const [{ email }] = (await x.w.t.admin`select primary_email as email from users where id = ${P.owner.userId}`) as [{ email: string }]
    by(azure, { id: 'a-b-c', login: email.toUpperCase() })
    // the number of the account decides, not its name: this one is somebody else
    x.pull(hub, { number: 3, by: 'vic', ...merged(3) })
    await x.count()
    expect((await x.rows('benefit_requests')).filter((q) => q.made_by === 'person').map((q) => [q.repository_id, q.number, q.user_id]).sort()).toEqual([[hub.id, 2, P.viewer.userId], [hub.id, 3, null], [lab.id, 2, P.editor.userId], [azure.id, 2, P.owner.userId]].sort())
  })

  test('a repository that was removed keeps its past, and is asked no more', async () => {
    const r = await x.repository({ name: 'northwind/gone' })
    x.pull(r, { thread: 'ac000001', ...merged(1) })
    await x.count()
    await x.w.t.admin`update repositories set removed_at = now() where id = ${r.id}`
    x.w.clock.now = NOW + DAY
    r.host.asked.length = 0
    await x.count()
    expect(r.host.asked).toEqual([])
    expect((await x.lines('repository')).items).toMatchObject([{ key: r.id, name: 'northwind/gone', isGone: true, agents: { merged: 1 } }])
  })

  test('a pull request that somebody deleted at the host, and one that was opened again', async () => {
    const r = await x.repository()
    x.pull(r, { number: 1, by: 'ada', opened: '2026-12-01T08:00:00Z' })
    x.pull(r, { number: 2, thread: 'ad000002', opened: '2026-12-01T08:00:00Z', closed: '2026-12-02T08:00:00Z' })
    await x.count()
    expect((await x.report()).agents).toMatchObject({ opened: 1, merged: 0 })
    r.host.requests.delete(1)
    x.pull(r, { number: 2, thread: 'ad000002', opened: '2026-12-01T08:00:00Z', merged: '2026-12-30T12:00:00Z' })
    x.w.clock.now = NOW + DAY
    await x.count()
    expect(Object.values(await requests()).map((q) => [q.number, q.state])).toEqual([[2, 'merged']])
    expect((await x.report()).agents).toMatchObject({ opened: 1, merged: 1 })
  })

  test('whose work it was, where the platform began the thread: also when its use says nothing', async () => {
    const r = await x.repository({ name: 'northwind/outside' })
    const ws = await x.workspace(x.P.editor)
    const number = x.pull(r, { thread: 'b0000001', opened: '2026-12-03T09:00:00Z', merged: '2026-12-03T10:00:00Z' })
    await x.w.t.admin`
      insert into cowork_threads (id, org_id, workspace_id, repository_id, acts_for, door, door_key, title, workspace_choice, budget_usd, state, ended_at, runner_thread_id, pr_number, pr_url, created_at)
      values (${Bun.randomUUIDv7()}, ${x.A}, ${ws}, ${r.id}, ${x.P.editor.userId}, 'api', ${crypto.randomUUID()}, 'Do it', 'named', 5, 'finished', '2026-12-03T10:00:00Z', 'thr_b0000001aaaa', ${number}, 'https://github.test/northwind/outside/pull/1', '2026-12-03T08:00:00Z')`
    await x.count()
    expect((await x.rows('benefit_requests')).map((q) => [q.number, q.made_by, q.work, q.user_id])).toEqual([[number, 'agent', 'api', x.P.editor.userId]])
  })

  test('threads that finished: from outside, and in the app, each once, also when it had no pull request', async () => {
    const r = await x.repository({ name: 'northwind/threads' })
    const ws = await x.workspace(x.P.editor)
    const outside = async (door: string, thread: string | null, state: string, at: string) => x.w.t.admin`
      insert into cowork_threads (id, org_id, workspace_id, repository_id, acts_for, door, door_key, title, workspace_choice, budget_usd, state, ended_at, runner_thread_id, created_at)
      values (${Bun.randomUUIDv7()}, ${x.A}, ${ws}, ${r.id}, ${x.P.editor.userId}, ${door}, ${crypto.randomUUID()}, 'Do it', 'named', 5, ${state}, ${at}, ${thread}, ${at})`
    const listed = async (id: string, state: string, at: string, repository: string | null) => x.w.t.admin`
      insert into work_entries (org_id, workspace_id, kind, id, list, entry, words, is_waiting, is_running, is_in_turn, changed_at, told_at)
      values (${x.A}, ${ws}, 'thread', ${id}, ${Bun.randomUUIDv7()}, ${{ state, repository }}::jsonb, '', false, false, false, ${at}, ${at})`
    await outside('api', 'thr_a0000001aaaa', 'finished', '2026-12-03T10:00:00Z')
    // the runner tells of the same thread in its list
    await listed('thr_a0000001aaaa', 'finished', '2026-12-03T10:00:01Z', r.name)
    await listed('thr_a0000002aaaa', 'finished', '2026-12-04T10:00:00Z', r.name)
    await listed('thr_a0000003aaaa', 'finished', '2026-12-05T10:00:00Z', null)
    await listed('thr_a0000004aaaa', 'working', '2026-12-05T10:00:00Z', r.name)
    // it is not over yet: the day of today
    await listed('thr_a0000005aaaa', 'finished', '2026-12-30T08:00:00Z', r.name)
    await x.use(null, '2026-12-05', 1, { thread: 'a0000003', work: 'automation' })
    await x.count()
    expect((await x.rows('benefit_threads')).map((t) => [t.thread, t.work, t.repository_id]).sort()).toEqual([['thr_a0000001aaaa', 'api', r.id], ['thr_a0000002aaaa', '', r.id], ['thr_a0000003aaaa', 'automation', null]])
    expect((await x.report()).agents!.finished).toBe(3)
    expect((await x.lines('work')).items.map((l) => [l.key, l.agents!.finished]).sort()).toEqual([['api', 1], ['automation', 1], ['thread', 1]])
    // the workspace is deleted: what finished there finished
    await x.w.t.admin`delete from work_entries where workspace_id = ${ws}`
    x.w.clock.now = NOW + DAY
    await x.count()
    expect((await x.report()).agents!.finished).toBe(3)
  })

  test('a budget line, a stopped chat and a call of search are no use of an agent', async () => {
    await x.w.t.admin`insert into usage_events (id, org_id, meter, quantity, occurred_at, user_id, dimensions, source, idempotency_key) values (${Bun.randomUUIDv7()}, ${x.A}, 'runner.seconds', 60, '2026-12-03T10:00:00Z', ${x.P.editor.userId}, '{}', 'test', ${crypto.randomUUID()})`
    await x.count()
    expect((await x.report()).used.months.map((m) => m.n)).toEqual([0, 0, 0])
  })

  test('what is older than the page can show is deleted, and nothing else', async () => {
    const r = await x.repository()
    for (const [number, day] of [[1, '2024-10-31'], [2, '2024-11-01'], [3, '2026-12-01']] as const) await x.w.t.admin`
      insert into benefit_requests (org_id, repository_id, number, state, made_by, opened_at, ended_at, read_at) values (${x.A}, ${r.id}, ${number}, 'merged', 'person', ${`${day}T10:00:00Z`}, ${`${day}T12:00:00Z`}, now())`
    for (const day of ['2024-10-30', '2024-10-31', '2024-11-01', '2026-12-01']) await x.w.t.admin`insert into benefit_days (org_id, day) values (${x.A}, ${day})`
    await forgetOld(x.env)
    expect(Object.keys(await requests())).toEqual(['2', '3'])
    expect((await x.rows('benefit_days')).length).toBe(2)
  })
})
