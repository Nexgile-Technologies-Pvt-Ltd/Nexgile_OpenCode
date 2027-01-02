/** What the Git hosts tell, who hears of new findings, and accepted ones whose day is over without anybody looking (SCN-1). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { GitEvent } from '../../../modules/git/event-bus.ts'
import { InMemoryGitEventBus } from '../../../modules/git/event-bus.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { followFindings, followGit, followInFindings, mergedOf } from '../follow.ts'
import { findingsEnv } from '../index.ts'
import { addFindings } from '../take.ts'
import { OVER_JOB, registerSecurityFindingJobs, TELL_JOB, tellManagers, type TellPayload } from '../tell.ts'
import { DAY, findingsWorld, type FindingsWorld, PLATFORM, SONAR } from './world.ts'

setDefaultTimeout(60_000)

let f: FindingsWorld
const SQL = { cwe: [89], title: 'A query out of texts', path: 'src/search.ts', startLine: 31, severity: 'high' as const }
const XSS = { cwe: [79], title: 'The note is shown as HTML', path: 'src/note.tsx', startLine: 8, severity: 'medium' as const }

beforeAll(async () => {
  f = await findingsWorld('findings-follow')
})
afterAll(() => f?.close())
beforeEach(() => f.anew())

let delivery = 0
const event = (event: string, action: string | null, payload: object, provider: GitEvent['provider'] = 'github'): GitEvent => ({ provider, orgId: f.org, repositoryId: f.repository, event, action, deliveryId: `d-${++delivery}`, payload })
const merged = (branch: string, base = 'main', more: { fork?: boolean; merged?: boolean } = {}) =>
  event('pull_request', 'closed', { number: 7, pull_request: { number: 7, merged: more.merged ?? true, merge_commit_sha: 'e'.repeat(40), head: { ref: branch, repo: { id: more.fork ? 2 : 1 } }, base: { ref: base, repo: { id: 1 } } } })
const deleted = (branch: string) => event('push', null, { ref: `refs/heads/${branch}`, before: 'a'.repeat(40), after: '0'.repeat(40), deleted: true, created: false, forced: false, commits: [] })
const follow = (e: GitEvent) => followGit({ db: f.w.t.db, now: f.env.now, isOn: () => true }, e)
const states = async () => (await f.rows()).map((r) => [r.path, r.state])
const placesOf = async () => [...(await f.w.t.admin`
  select s.path, p.branch, p.gone_why as why from security_finding_places p join security_findings s on s.id = p.finding_id where s.repository_id = ${f.repository} order by s.path, p.branch`)].map((p) => [p.path, p.branch, p.why])

describe('a merged pull request and its branch', () => {
  test('what is still found on the branch is on the branch that took it, and stays open when the branch is deleted', async () => {
    await f.take([SQL], { branch: 'feature/a' })
    f.after(60_000)
    expect(await follow(merged('feature/a'))).toBe(0)
    expect(await placesOf()).toEqual([['src/search.ts', 'feature/a', null], ['src/search.ts', 'main', null]])
    expect(await follow(deleted('feature/a'))).toBe(0)
    expect([await states(), await placesOf()]).toEqual([[['src/search.ts', 'new']], [['src/search.ts', 'feature/a', 'branch'], ['src/search.ts', 'main', null]]])
    // a delivery that comes again changes nothing
    expect([await follow(merged('feature/a')), await follow(deleted('feature/a'))]).toEqual([0, 0])
  })

  test('the host tells first that the branch is deleted, and then of the merge', async () => {
    await f.take([SQL], { branch: 'feature/a' })
    f.after(60_000)
    await follow(deleted('feature/a'))
    expect(await states()).toEqual([['src/search.ts', 'repaired']])
    f.after(5_000)
    expect(await follow(merged('feature/a'))).toBe(1)
    expect(await states()).toEqual([['src/search.ts', 'new']])
    // an old branch of the same name says nothing about today
    f.after(DAY)
    await f.take([])
    f.after(DAY)
    await follow(merged('feature/a', 'develop'))
    expect(await states()).toEqual([['src/search.ts', 'repaired']])
  })

  test('what the pull request repaired is repaired from the merge on', async () => {
    await f.take([SQL, XSS])
    await f.take([SQL, XSS], { branch: 'repair' })
    f.after(DAY)
    await f.take([XSS], { branch: 'repair' })
    expect(await states()).toEqual([['src/search.ts', 'new'], ['src/note.tsx', 'new']])
    f.after(60_000)
    expect(await follow(merged('repair'))).toBe(1)
    const [sql] = await f.rows()
    expect([sql!.path, sql!.state]).toEqual(['src/search.ts', 'repaired'])
    expect((await f.events(sql!.id)).at(-1)).toMatchObject({ what: 'state', from: 'new', to: 'repaired', details: { because: 'merged', branch: 'main', commit: 'e'.repeat(40) } })
    // it comes back with a later search: open again
    f.after(DAY)
    expect(await f.take([SQL, XSS])).toMatchObject({ back: 1, added: 0 })
  })

  test('a fork, one that is closed without a merge, a branch nobody looked at, and the switch off: nothing changes', async () => {
    await f.take([SQL], { branch: 'feature/a' })
    for (const e of [merged('feature/a', 'main', { fork: true }), merged('feature/a', 'main', { merged: false }), merged('other'), deleted('other')]) expect(await follow(e)).toBe(0)
    expect(await followGit({ db: f.w.t.db, now: f.env.now, isOn: () => false }, deleted('feature/a'))).toBe(0)
    expect(await placesOf()).toEqual([['src/search.ts', 'feature/a', null]])
  })

  describe('the main branch got another name', () => {
    const renamed = (at = new Date(f.env.now())) => f.w.t.admin`update repositories set default_branch = 'trunk', earlier_branch = 'main', earlier_branch_until = ${at} where id = ${f.repository}`
    afterEach(async () => void (await f.w.t.admin`update repositories set default_branch = 'main', earlier_branch = null, earlier_branch_until = null where id = ${f.repository}`))

    test('the host tells that the earlier one was deleted: everything is still there, under the new name, and the next search knows it', async () => {
      await f.take([SQL, XSS])
      f.after(DAY)
      await f.take([SQL])
      expect(await states()).toEqual([['src/search.ts', 'new'], ['src/note.tsx', 'repaired']])
      await renamed()
      f.after(60_000)
      expect([await follow(deleted('main')), await follow(deleted('main'))]).toEqual([0, 0])
      expect(await placesOf()).toEqual([['src/note.tsx', 'trunk', 'scan'], ['src/search.ts', 'trunk', null]])
      expect(await states()).toEqual([['src/search.ts', 'new'], ['src/note.tsx', 'repaired']])
      f.after(DAY)
      // nothing is new, and what was repaired comes back as the same one
      expect(await f.take([SQL, XSS], { branch: 'trunk' })).toMatchObject({ added: 0, back: 1 })
    })

    test('the deletion is told before the new name: nothing counts as repaired, and it follows with the name', async () => {
      await f.take([SQL])
      f.after(60_000)
      expect(await follow(deleted('main'))).toBe(0)
      expect(await placesOf()).toEqual([['src/search.ts', 'main', null]])
      await renamed()
      const follows = () => f.w.t.db.withOrg(f.org, (tx) => followInFindings(tx, { repositoryId: f.repository, from: 'main', to: 'trunk', now: new Date(f.env.now()) }))
      expect([await follows(), await follows()]).toEqual([1, 0])
      expect([await placesOf(), await states()]).toEqual([[['src/search.ts', 'trunk', null]], [['src/search.ts', 'new']]])
    })

    test('a source looked at the branch of the new name already: what it said there holds', async () => {
      await f.take([SQL, XSS])
      await renamed()
      f.after(60_000)
      await f.take([SQL, XSS], { branch: 'trunk' })
      f.after(60_000)
      await f.take([XSS], { branch: 'trunk' })
      expect(await states()).toEqual([['src/search.ts', 'new'], ['src/note.tsx', 'new']])
      expect(await follow(deleted('main'))).toBe(1)
      expect(await states()).toEqual([['src/search.ts', 'repaired'], ['src/note.tsx', 'new']])
    })

    test('it was the main branch long ago, and was a branch of its own since: what is only there is gone with it', async () => {
      await f.take([SQL])
      await renamed(new Date(f.env.now() - 31 * DAY))
      expect(await follow(deleted('main'))).toBe(1)
      expect(await states()).toEqual([['src/search.ts', 'repaired']])
    })
  })

  test('a deleted branch: gone where nobody else sees it, and what somebody said stays', async () => {
    await f.take([SQL, XSS], { branch: 'try' })
    await f.take([XSS])
    await f.w.t.admin`update security_findings set state = 'not_a_problem', state_reason = 'x' where repository_id = ${f.repository} and path = 'src/note.tsx'`
    expect(await follow(deleted('try'))).toBe(1)
    expect(await states()).toEqual([['src/search.ts', 'repaired'], ['src/note.tsx', 'not_a_problem']])
    const [sql] = await f.rows()
    expect((await f.events(sql!.id)).at(-1)!.details).toEqual({ because: 'branch', branch: 'try' })
    // nobody repaired it: it is in no number of repairs
    const repaired = async () => (await f.w.call(f.ctx.members.A.viewer, 'GET', `/api/v1/orgs/${f.org}/security/numbers`)).body.repaired30
    const before = await repaired()
    await f.w.t.admin`update security_finding_events set details = '{"because": "not_seen"}'::jsonb where finding_id = ${sql!.id} and to_state = 'repaired'`
    expect(await repaired()).toBe(before + 1)
  })

  test('two sources on the branch: each keeps its own place', async () => {
    await f.take([SQL], { branch: 'feature/a' })
    await f.take([SQL], { branch: 'feature/a', source: SONAR, whole: null })
    await follow(merged('feature/a'))
    expect([...(await f.w.t.admin`select p.source_name as name from security_finding_places p join security_findings s on s.id = p.finding_id where s.repository_id = ${f.repository} and p.branch = 'main' `)].map((r) => r.name).sort()).toEqual(['SonarQube', 'own_scan'])
  })

  test('the events of every host', () => {
    const of = (e: Partial<GitEvent>) => mergedOf({ provider: 'github', event: '', action: null, payload: null, ...e })
    expect(of(merged('a', 'develop'))).toEqual({ number: 7, branch: 'a', target: 'develop', commit: 'e'.repeat(40) })
    const mr = { iid: 8, source_branch: 'a', target_branch: 'develop', source_project_id: 1, target_project_id: 1, merge_commit_sha: 'f'.repeat(40) }
    expect(of({ provider: 'gitlab', event: 'Merge Request Hook', action: 'merge', payload: { object_attributes: mr } })).toEqual({ number: 8, branch: 'a', target: 'develop', commit: 'f'.repeat(40) })
    expect(of({ provider: 'gitlab', event: 'Merge Request Hook', action: 'merge', payload: { object_attributes: { ...mr, source_project_id: 2 } } })).toBeNull()
    expect(of({ provider: 'gitlab', event: 'Merge Request Hook', action: 'close', payload: { object_attributes: mr } })).toBeNull()
    const pullRequest = { number: 9, state: 'merged', branch: 'a', headSha: null, mergeCommitSha: null, target: 'develop' }
    expect(of({ provider: 'bitbucket', event: 'pullrequest:fulfilled', payload: { pullRequest } })).toEqual({ number: 9, branch: 'a', target: 'develop', commit: null })
    expect(of({ provider: 'bitbucket', event: 'pullrequest:fulfilled', payload: { pullRequest: { ...pullRequest, isFromFork: true } } })).toBeNull()
    expect(of({ event: 'push', payload: {} })).toBeNull()
  })

  test('is on the bus of the service, once', async () => {
    const bus = new InMemoryGitEventBus()
    const o = { bus, db: f.w.t.db, now: f.env.now, isOn: () => true }
    followFindings(o)
    const off = followFindings(o)
    await f.take([SQL], { branch: 'try' })
    await bus.publish(deleted('try'))
    expect(await states()).toEqual([['src/search.ts', 'repaired']])
    off()
  })
})

describe('who hears of new findings', () => {
  const people = () => f.ctx.members.A
  const env = () => findingsEnv(f.w.deps)
  const take = (findings: Parameters<FindingsWorld['take']>[0], by: string | null = null) =>
    f.w.t.db.withOrg(f.org, (tx) => addFindings(tx, env(), { ...PLATFORM, userId: by }, { repositoryId: f.repository, branch: 'main', seenAt: new Date(f.w.clock.now), source: SONAR, findings, whole: { areas: ['security'] } }), { name: 'test.take' })
  const jobs = async () => [...(await f.w.t.admin`select id, payload from jobs where org_id = ${f.org} and kind = ${TELL_JOB} and payload ->> 'repositoryId' = ${f.repository} order by id`)] as Array<{ id: string; payload: TellPayload }>
  const messages = async () => [...(await f.w.t.admin`select user_id as "userId", payload from notifications where org_id = ${f.org} and type = 'security.findings.new' and payload ->> 'repositoryId' = ${f.repository} order by user_id`)]
  const ids = (...who: Array<{ userId: string }>) => who.map((p) => p.userId).sort()

  test('owners and admins, one message for all that came, from the severity on that they chose', async () => {
    await take([XSS])
    expect(await jobs()).toEqual([])
    await take([XSS, SQL, { ...SQL, path: 'src/b.ts', severity: 'critical' }])
    const [job] = await jobs()
    expect(job!.payload).toEqual({ repositoryId: f.repository, why: 'taken', by: null, count: 2, worst: 'critical', findingId: null })
    // the job may run twice
    for (let i = 0; i < 2; i++) await tellManagers(f.w.deps, f.org, job!.payload, job!.id, false)
    expect((await messages()).map((m) => m.userId)).toEqual(ids(people().owner, people().admin))
    expect((await messages())[0]!.payload).toMatchObject({ count: 2, worst: 'critical', repository: expect.stringContaining('acme/shop') })
    // no word of what it is
    expect(JSON.stringify([await messages(), await jobs()])).not.toMatch(/query|search\.ts|b\.ts|cwe/i)
    // the same again is nothing new
    await take([XSS, SQL, { ...SQL, path: 'src/b.ts', severity: 'critical' }])
    expect(await jobs()).toHaveLength(1)
  })

  test('not whoever brought them, and nobody when the organisation wants to hear nothing', async () => {
    await take([SQL], people().admin.userId)
    const [job] = await jobs()
    expect(job!.payload).toMatchObject({ count: 1, by: people().admin.userId, findingId: (await f.rows())[0]!.id })
    expect(await tellManagers(f.w.deps, f.org, job!.payload, job!.id, false)).toBe(1)
    expect((await messages()).map((m) => m.userId)).toEqual([people().owner.userId])
    await f.anew()
    await f.w.t.admin`insert into security_settings (org_id, accept_needs_admin, tell_from, version, changed_at) values (${f.org}, false, 'nothing', 1, now())`
    try {
      await take([{ ...SQL, severity: 'critical' }])
      expect(await jobs()).toEqual([])
    } finally {
      await f.w.t.admin`delete from security_settings where org_id = ${f.org}`
    }
  })

  test('only who may open the repository; while the host gives no answer the job asks again', async () => {
    await take([SQL])
    const [job] = await jobs()
    await f.w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${f.org}, true, ${people().owner.userId}, now()) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      // both linked no account: they could not open the finding, so they hear nothing
      expect(await tellManagers(f.w.deps, f.org, job!.payload, job!.id, false)).toBe(0)
      await f.w.t.admin`insert into user_git_identities (user_id, provider, host_user_id, login, linked_at) values (${people().owner.userId}, 'github', 4711, 'made-up-owner', now())`
      await expect(tellManagers(f.w.deps, f.org, job!.payload, job!.id, false)).rejects.toThrow('does not say who may open')
      expect(await tellManagers(f.w.deps, f.org, job!.payload, job!.id, true)).toBe(0)
      expect(await messages()).toEqual([])
    } finally {
      await f.w.t.admin`delete from user_git_identities where user_id = ${people().owner.userId}`
      await f.w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${f.org}`
    }
  })

  test('accepted ones whose day is over are open again without anybody looking, and that is told', async () => {
    const registry = new JobRegistry()
    registerSecurityFindingJobs(registry, f.w.deps, env())
    registerSecurityFindingJobs(registry, f.w.deps, env())
    await take([SQL])
    const [row] = await f.rows()
    await f.w.t.admin`update security_findings set state = 'accepted', state_reason = 'x', accepted_until = current_date, accepted_ends_at = ${new Date(f.w.clock.now + DAY)} where id = ${row!.id}`
    const run = () => registry.get(OVER_JOB)!.handler({}, { orgId: null, jobId: 'x', attempt: 1, log: f.w.deps.logger } as never)
    await run()
    expect((await f.rows())[0]!.state).toBe('accepted')
    f.after(DAY)
    await Promise.all([run(), run()])
    expect((await f.rows())[0]).toMatchObject({ state: 'new', accepted_until: null })
    expect((await f.events(row!.id)).filter((e) => e.what === 'state')).toHaveLength(1)
    expect((await jobs()).at(-1)!.payload).toMatchObject({ why: 'accepted_over', count: 1, findingId: row!.id })
  })
})
