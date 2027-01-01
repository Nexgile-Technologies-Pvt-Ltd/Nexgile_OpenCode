/**
 * "Repair in groups" (SCN-3): what is offered, at most so many pull requests open at once, the next one when one ends, what each of them closes, and everything
 * that comes in between. The threads are DOR-1's at a made-up runner, the scanners those of sources-world.ts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CodeFinding, RepairBatch, RepairGroup, RepairGroups } from '@nexgile/platform-client'
import { threadsWorld, type ThreadsWorld } from '../../../../test/helpers/threads-world.ts'
import type { Answer } from '../../../../test/helpers/two-orgs.ts'
import { WORK_JOB } from '../../../cowork/threads/service.ts'
import { watchRepairs } from '../../findings/index.ts'
import { SNYK_ORG, sourcesWorld, type SourcesWorld } from '../../sources/__tests__/sources-world.ts'

setDefaultTimeout(90_000)

let s: SourcesWorld
let threads: ThreadsWorld
let stop: () => void
const P = () => s.f.ctx.members.A
const db = () => s.f.w.t.admin
/** The texts of the pull requests at the Git host. */
const bodies = new Map<number, string>()
let writes = 0
const flag = async (key: string, on: boolean) => {
  await s.flag(key, on)
  if (key === 'cloud.start_outside') threads.flags['cloud.start_outside'] = on
}

beforeAll(async () => {
  s = await sourcesWorld('batches')
  threads = await threadsWorld('batches-t', { w: s.f.w, c: s.f.ctx })
  stop = watchRepairs(s.env.now)
  s.pullRequests.of = {
    ...s.pullRequests.of,
    repository: async (_tx, id) => ({ id, fullName: 'x/y', maxBodyChars: 60_000 }) as never,
    read: async (_org, _repository, n) => ({ body: bodies.get(n) ?? '' }) as never,
    write: async (_org, _repository, n, body) => {
      writes++
      bodies.set(n, body)
    },
  }
  await flag('cloud.start_outside', true)
}, 120_000)
afterAll(async () => {
  stop?.()
  await threads?.close()
  await s?.close()
})
beforeEach(async () => {
  await db()`delete from security_batches where org_id = ${s.f.org}`
  await db()`delete from security_sources where org_id = ${s.f.org}`
  await db()`delete from security_findings where org_id = ${s.f.org}`
  await db()`delete from security_repairs where org_id = ${s.f.org}`
  await db()`delete from cowork_threads where org_id = ${s.f.org}`
  await db()`delete from security_settings where org_id = ${s.f.org}`
  await db()`delete from jobs`
  s.server.clearFaults()
  for (const fake of [s.sonar, s.cloud, s.snyk]) (fake.projects as Map<string, unknown>).clear()
  threads.starts.length = 0
  bodies.clear()
  writes = 0
  threads.instead.start = null
  s.f.after(601_000)
})
afterEach(async () => {
  await flag('cloud.start_outside', true)
})

interface Repository { id: string; url: string }
/** New repositories that the editor has in a workspace, so that an agent works there. */
async function repositories(count: number): Promise<Repository[]> {
  const made: Repository[] = []
  for (let n = 0; n < count; n++) {
    await s.f.anew()
    made.push({ id: s.f.repository, url: `https://github.com/${((await db()`select full_name from repositories where id = ${s.f.repository}`)[0] as { full_name: string }).full_name}` })
  }
  await threads.workspace(P().editor, made.map(({ id }) => id))
  return made
}
const offered = async (query = '', who = P().editor): Promise<RepairGroups> => (await s.ask(who, 'GET', `/repair-groups${query}`)).body
const packages = async (query = ''): Promise<RepairGroup> => (await offered(query)).items.find(({ key }) => key === 'packages')!
const press = (body: object = { key: 'packages' }, who = P().editor): Promise<Answer> => s.ask(who, 'POST', '/batches', body)
async function start(body?: object): Promise<RepairBatch> {
  const answer = await press(body)
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([202, answer.text.slice(0, 300)])
  expect(await s.jobs()).toEqual([])
  return batch(answer.body.id)
}
const batch = async (id: string, who = P().editor): Promise<RepairBatch> => (await s.ask(who, 'GET', '/batches')).body.items.find((one: RepairBatch) => one.id === id)
const states = (one: RepairBatch) => one.pieces.map(({ state }) => state)
const atOnce = async (n: number) => {
  const { changedAt: _, ...now } = (await s.ask(P().admin, 'GET', '/settings')).body
  const set = await s.ask(P().admin, 'PUT', '/settings', { ...now, repairsAtOnce: n })
  expect([set.status, set.text.slice(0, 200)]).toEqual([200, set.text.slice(0, 200)])
}
const finding = async (repository: string, more = ''): Promise<CodeFinding[]> => (await s.ask(P().editor, 'GET', `/findings?repositoryId=${repository}&state=all&limit=100${more}`)).body.items
/** The threads of pieces that began, in the order in which they did. */
const threadIds = async (): Promise<string[]> => (await db()`select id from cowork_threads where org_id = ${s.f.org} order by created_at, id`).map(({ id }: { id: string }) => id)
let number = 100
const pr = (state: 'open' | 'draft' | 'merged' | 'closed' = 'open', checks = 'passing', n = ++number) => ({ number: n, url: `https://git.example.test/pull/${n}`, state, checks }) as never
async function work(threadId: string): Promise<void> {
  expect((await threads.jobs(WORK_JOB, threadId)).filter(Boolean)).toEqual([])
}
/** The thread is done, and its pull request is merged. */
async function merged(threadId: string): Promise<void> {
  await work(threadId)
  await threads.say(threadId, { ...threads.report('finished', 'Raised.'), pr: pr('merged') })
  expect(await s.jobs()).toEqual([])
}
/** So many packages with a weakness, each with so many entries, in each repository. */
function weak(of: readonly Repository[], { count = 4, entries = 1, step = '4.17.21' } = {}): void {
  for (const { url } of of) {
    const p = s.snyk.project(SNYK_ORG, url, 'package.json')
    for (let n = 0; n < count; n++) {
      for (let e = 0; e < entries; e++) s.snyk.issue(p.id, { key: `SNYK-JS-PACKAGE${n}-${e}`, title: `Prototype pollution ${e}`, dependency: { name: `package-${n}`, version: '4.17.15', fixedIn: step } })
    }
  }
}

describe('what is offered', () => {
  test('200 entries of a scanner in three repositories: three pull requests, and nothing is left over', async () => {
    const three = await repositories(3)
    for (const { url } of three) {
      const p = s.snyk.project(SNYK_ORG, url, 'package.json')
      // 60 entries in 20 packages for each of the three, some with two entries of different versions
      for (let n = 0; n < 60; n++) s.snyk.issue(p.id, { key: `SNYK-JS-P${n}`, title: `Weakness ${n}`, dependency: { name: `package-${n % 20}`, version: '1.2.0', fixedIn: `1.2.${1 + (n % 3)}` } })
    }
    for (let n = 0; n < 20; n++) s.snyk.issue([...s.snyk.projects.values()][0]!.id, { key: `SNYK-JS-L${n}`, title: `Weakness of the large one ${n}`, dependency: { name: 'large-one', version: '1.0.0', fixedIn: '2.0.0' } })
    await s.snykSource()
    const group = await packages()
    expect(group).toMatchObject({ what: 'packages', pullRequests: 4, size: 21, closes: [{ kind: 'scanner', name: 'Snyk', entries: 200 }] })
    expect(group.repositories).toHaveLength(3)
    // a package is raised once, to the smallest version that repairs all of its entries
    expect(group.packages.find(({ name }) => name === 'package-0')).toMatchObject({ from: ['1.2.0'], to: '1.2.3', step: 'small' })
    expect(group.packages.find(({ name }) => name === 'large-one')).toMatchObject({ to: '2.0.0', step: 'large' })
    const first = await start()
    expect(states(first)).toEqual(['working', 'working', 'working', 'working'])
    // each began as a thread of the person who pressed, with every entry in what came along
    for (const id of await threadIds()) await work(id)
    const texts = threads.starts.map(({ context }) => context!.map(({ text }) => text).join('\n'))
    for (let n = 0; n < 60; n++) expect(texts.filter((text) => text.includes(`SNYK-JS-P${n}`)).length).toBe(3)
    expect(threads.starts.every(({ openPullRequest, door, person }) => openPullRequest && door === 'security' && person.id === P().editor.userId)).toBe(true)
  })

  test('one rule in 31 files is one group; what has a file, a branch or a person of its own is not mixed in', async () => {
    const [one] = await repositories(1)
    const p = s.sonar.project('shop', { url: one!.url })
    for (let n = 0; n < 31; n++) s.sonar.issue(p.key, { file: `src/search-${n}.ts`, line: 3 })
    await s.sonarSource()
    const { items, atOnce: limit, openNow, mayStart } = await offered()
    expect([limit, openNow, mayStart]).toEqual([5, 0, true])
    expect(items).toEqual([expect.objectContaining({ key: 'security:sql_injection', what: 'rule', size: 31, findings: 31, pullRequests: 2, closes: [{ kind: 'scanner', name: 'SonarQube', entries: 31 }] })] as never)
    // somebody accepted one, and an agent repairs another one already
    const [a, b] = await finding(one!.id)
    await s.ask(P().editor, 'POST', '/findings/state', { findings: [{ id: a!.id, version: a!.version }], state: 'accepted', reason: 'Until May.', until: new Date(s.f.w.clock.now + 30 * 86_400_000).toISOString().slice(0, 10) })
    expect((await s.ask(P().editor, 'POST', '/repairs', { findings: [{ id: b!.id, version: b!.version }] })).status).toBe(202)
    expect((await offered()).items[0]).toMatchObject({ findings: 29, pullRequests: 1 })
  })

  test('from a severity on, and no more pull requests than somebody wants: the worst first', async () => {
    const [one, two] = await repositories(2)
    for (const [{ url }, severity] of [[one!, 'critical'], [two!, 'low']] as const) {
      const p = s.snyk.project(SNYK_ORG, url, 'package.json')
      for (const n of [1, 2]) s.snyk.issue(p.id, { key: `SNYK-JS-S${severity}${n}`, title: 'Weak', severity, dependency: { name: `package-${n}`, version: '1.0.0', fixedIn: '1.0.1' } } as never)
    }
    await s.snykSource()
    expect(await packages()).toMatchObject({ pullRequests: 2, findings: 4, worst: 'critical', severities: { critical: 2, high: 0, medium: 0, low: 2 } })
    expect(await packages('?from=high')).toMatchObject({ pullRequests: 1, findings: 2, repositories: [{ id: one!.id }] })
    expect(await packages('?most=1')).toMatchObject({ pullRequests: 1, repositories: [{ id: one!.id }] })
    const begun = await start({ key: 'packages', most: 1 })
    expect(begun.pieces.map(({ repository }) => repository.id)).toEqual([one!.id])
    // the other one is still offered
    expect(await packages()).toMatchObject({ findings: 2, repositories: [{ id: two!.id }] })
  })

  test('a package without a repaired version is named, and nobody is sent to raise it', async () => {
    const [one] = await repositories(1)
    const p = s.snyk.project(SNYK_ORG, one!.url, 'package.json')
    s.snyk.issue(p.id, { key: 'SNYK-JS-NOFIX-1', title: 'Nothing repairs it', dependency: { name: 'left-alone', version: '1.0.0' } } as never)
    await s.snykSource()
    const { items, noFix } = await offered()
    expect(items).toEqual([])
    expect(noFix).toEqual([expect.objectContaining({ name: 'left-alone', from: ['1.0.0'], to: null, step: 'unknown' })] as never)
    expect((await press()).status).toBe(409)
  })

  test('nothing there', async () => {
    expect(await offered()).toEqual({ items: [], noFix: [], atOnce: 5, openNow: 0, mayStart: true })
    expect((await s.ask(P().editor, 'GET', '/batches')).body).toEqual({ items: [] })
  })
})

describe('one after the other', () => {
  test('never more open at once than the organisation wants; the next one begins when one is merged', async () => {
    const five = await repositories(5)
    weak(five)
    await s.snykSource()
    await atOnce(2)
    const { id } = await start()
    expect([states(await batch(id)), (await batch(id)).heldBy, (await offered()).openNow]).toEqual([['working', 'working', 'waiting', 'waiting', 'waiting'], 'open', 2])
    // looking again and again begins nothing
    for (let n = 0; n < 3; n++) {
      s.f.after(61_000)
      await db()`insert into jobs (id, org_id, kind, payload, max_attempts, run_at) values (${Bun.randomUUIDv7()}, ${s.f.org}, 'security.batch_next', '{}'::jsonb, 5, now())`
      expect(await s.jobs()).toEqual([])
    }
    expect(await threadIds()).toHaveLength(2)
    const seen: number[] = []
    for (let n = 0; n < 5; n++) {
      seen.push((await offered()).openNow)
      await merged((await threadIds())[n]!)
    }
    expect(Math.max(...seen)).toBe(2)
    const over = await batch(id)
    expect([states(over), over.endedAt !== null, over.heldBy, over.mayStop, (await offered()).openNow]).toEqual([Array(5).fill('merged'), true, null, false, 0])
    expect((await finding(five[0]!.id)).map(({ state }) => state)).toEqual(Array(4).fill('repaired'))
  })

  test('its tests fail: the pull request stays a draft and says so, and takes its place', async () => {
    weak(await repositories(2))
    await s.snykSource()
    await atOnce(1)
    const { id } = await start()
    const [thread] = await threadIds()
    await work(thread!)
    await threads.say(thread!, { ...threads.report('finished', 'Two tests fail with the new version.'), pr: pr('draft', 'failing') })
    expect(await s.jobs()).toEqual([])
    expect(states(await batch(id))).toEqual(['tests_fail', 'waiting'])
    // the finding says the same, and not that a person can merge it
    const [weakOne] = (await finding((await batch(id)).pieces[0]!.repository!.id))
    expect((await s.ask(P().editor, 'GET', `/findings/${weakOne!.id}`)).body.repair).toMatchObject({ isUnfinished: true, ended: null })
    // somebody repairs it, and it is ready
    await threads.say(thread!, { pr: pr('open', 'passing', number) })
    expect(states(await batch(id))).toEqual(['ready', 'waiting'])
    expect((await batch(id)).pieces[0]).toMatchObject({ pullRequest: { number, url: expect.stringContaining('/pull/') }, link: expect.stringContaining('/agents/w/') })
    // a person closes it: its findings are open again, and the next one begins
    await threads.say(thread!, { pr: pr('closed', 'passing', number) })
    expect(await s.jobs()).toEqual([])
    expect(states(await batch(id))).toEqual(['closed', 'working'])
    expect(await packages()).toMatchObject({ findings: 4, pullRequests: 1 })
  })

  test('an agent that waits for a person says so in the group, and goes on when it was answered', async () => {
    weak(await repositories(1))
    await s.snykSource()
    const { id } = await start()
    const [thread] = await threadIds()
    await work(thread!)
    await threads.say(thread!, threads.report('blocked', 'It needs an answer.', { text: 'May I raise the other one too?', suggestions: [] }))
    expect(await s.jobs()).toEqual([])
    expect([states(await batch(id)), (await batch(id)).endedAt]).toEqual([['asks'], null])
    expect((await batch(id)).pieces[0]!.said).toContain('May I raise the other one too?')
  })

  test('a workspace that did not start again is said, and the group goes on when somebody starts it', async () => {
    weak(await repositories(1))
    await s.snykSource()
    const { id } = await start()
    const [thread] = await threadIds()
    await work(thread!)
    expect(states(await batch(id))).toEqual(['working'])
    const state = async (to: string) => await db()`update workspaces set state = ${to} where id = (select workspace_id from cowork_threads where id = ${thread!})`
    await state('failed')
    expect([states(await batch(id)), (await batch(id)).endedAt]).toEqual([['no_workspace'], null])
    await state('running')
    expect(states(await batch(id))).toEqual(['working'])
  })

  /** The jobs that look at a repair whose thread is over. */
  const repairsOver = async () => {
    const { registerSecurityFindingJobs } = await import('../../findings/tell.ts')
    const { JobRegistry } = await import('../../../jobs/registry.ts')
    const registry = new JobRegistry()
    registerSecurityFindingJobs(registry, s.f.w.deps, s.f.env)
    for (const { kind, payload } of (await db()`delete from jobs where kind = 'security.repair_over' returning kind, payload`) as Array<{ kind: string; payload: unknown }>) {
      await registry.get(kind)!.handler(payload as never, { orgId: s.f.org, jobId: 'x', attempt: 1, log: s.f.w.deps.logger } as never)
    }
  }

  test('the thread ends without a pull request: it says why, and the next one begins', async () => {
    weak(await repositories(2))
    await s.snykSource()
    await atOnce(1)
    const { id } = await start()
    const [thread] = await threadIds()
    await work(thread!)
    await threads.say(thread!, threads.report('finished', 'The registry does not have the version.'))
    s.f.after(20 * 60_000)
    await repairsOver()
    expect(await s.jobs()).toEqual([])
    expect(states(await batch(id))).toEqual(['no_change', 'working'])
    expect((await batch(id)).pieces[0]!.said).toContain('The registry does not have the version.')
  })

  test('three that fail after one another end the start: the others do not begin, and say why; one that went well in between does not count', async () => {
    weak(await repositories(6))
    await s.snykSource()
    await atOnce(1)
    const { id } = await start()
    for (const how of ['failed', 'finished', 'failed', 'failed', 'failed'] as const) {
      const thread = (await threadIds()).at(-1)!
      await work(thread)
      await threads.say(thread, how === 'failed' ? threads.report('failed', 'The AI provider has no credit left.') : { ...threads.report('finished', 'Raised.'), pr: pr('merged') })
      s.f.after(20 * 60_000)
      await repairsOver()
      expect(await s.jobs()).toEqual([])
    }
    const over = await batch(id)
    expect([states(over), over.pieces.at(-1)!.why, over.endedAt !== null]).toEqual([['no_change', 'merged', 'no_change', 'no_change', 'no_change', 'left_out'], 'failing', true])
    // nothing of it is lost: the same can be started again
    const again = await start()
    expect((await batch(again.id)).pieces).toHaveLength(5)
  })

  test('its pull request names the entries that it closes, once, whatever the agent wrote', async () => {
    const [one] = await repositories(1)
    weak([one!], { count: 2, entries: 2 })
    await s.snykSource()
    await start()
    const [thread] = await threadIds()
    await work(thread!)
    const at = ++number
    bodies.set(at, 'Raises two packages.\n')
    await threads.say(thread!, { pr: pr('open', 'pending', at) })
    expect(await s.jobs()).toEqual([])
    const body = bodies.get(at)!
    expect(body.startsWith('Raises two packages.\n\n')).toBe(true)
    for (const key of ['SNYK-JS-PACKAGE0-0', 'SNYK-JS-PACKAGE0-1', 'SNYK-JS-PACKAGE1-0', 'SNYK-JS-PACKAGE1-1']) expect(body.split(key.replaceAll('_', '\\_')).length - 1 > 0 || body).toBe(true)
    await db()`insert into jobs (id, org_id, kind, payload, max_attempts, run_at) select gen_random_uuid(), org_id, 'security.repair_names', jsonb_build_object('repairId', id), 5, now() from security_repairs where org_id = ${s.f.org} and ended_at is null`
    expect(await s.jobs()).toEqual([])
    expect([writes, bodies.get(at) === body]).toEqual([1, true])
  })
})

describe('somebody presses', () => {
  test('twice, and two people at the same moment: one start', async () => {
    weak(await repositories(2))
    await s.snykSource()
    const both = await Promise.all([press(), press(undefined, P().admin), press()])
    expect(both.map(({ status }) => status)).toEqual([202, 202, 202])
    expect(new Set(both.map(({ body }) => body.id)).size).toBe(1)
    expect(await s.jobs()).toEqual([])
    expect([(await press()).body.id, (await threadIds()).length]).toEqual([both[0]!.body.id, 2])
  })

  test('Stop: what is open stays, nothing more begins, and its findings can be repaired by somebody else', async () => {
    weak(await repositories(3))
    await s.snykSource()
    await atOnce(1)
    const { id } = await start()
    expect((await s.ask(P().viewer, 'POST', `/batches/${id}/stop`)).status).toBe(403)
    const stopped = await Promise.all([s.ask(P().admin, 'POST', `/batches/${id}/stop`), s.ask(P().editor, 'POST', `/batches/${id}/stop`)])
    expect(stopped.map(({ status }) => status)).toEqual([200, 200])
    expect([states(await batch(id)), (await batch(id)).pieces[1]!.why, (await batch(id)).isStopped, (await batch(id)).mayStop]).toEqual([['working', 'left_out', 'left_out'], 'stopped', true, false])
    await merged((await threadIds())[0]!)
    expect([states(await batch(id)), (await threadIds()).length]).toEqual([['merged', 'left_out', 'left_out'], 1])
    expect(await packages()).toMatchObject({ findings: 8, pullRequests: 2 })
    expect((await db()`select details ->> 'leftOut' as n from audit_events where org_id = ${s.f.org} and action = 'security.batch_stopped' and details ->> 'batchId' = ${id}`).map(({ n }: { n: string }) => n)).toEqual(['2'])
  })

  test('whoever started it leaves, loses the right, or may not let agents start any more: nothing more begins in their name', async () => {
    weak(await repositories(2))
    await s.snykSource()
    await atOnce(1)
    const { id } = await start()
    await db()`update memberships set role = 'viewer' where org_id = ${s.f.org} and user_id = ${P().editor.userId}`
    try {
      await merged((await threadIds())[0]!)
      expect([states(await batch(id, P().admin)), (await batch(id, P().admin)).pieces[1]!.why, (await threadIds()).length]).toEqual([['merged', 'left_out'], 'no_right', 1])
    } finally {
      await db()`update memberships set role = 'editor' where org_id = ${s.f.org} and user_id = ${P().editor.userId}`
    }
  })

  test('agents do not start from outside: nothing is offered to be started, and pressing says why', async () => {
    weak(await repositories(1))
    await s.snykSource()
    await flag('cloud.start_outside', false)
    expect((await offered()).mayStart).toBe(false)
    const answer = await press()
    expect([answer.status, answer.body.error.code]).toEqual([403, 'feature_disabled'])
    expect((await offered('', P().viewer)).mayStart).toBe(false)
  })
})

test('a limit of the organisation holds it, a person sees that, and it goes on by itself', async () => {
  weak(await repositories(2))
  await s.snykSource()
  await db()`update memberships set role = role where org_id = ${s.f.org}`
  const { ApiError } = await import('../../../http/errors.ts')
  const repairs = await import('../run.ts')
  const answer = await press()
  // the plan has no room for another thread
  const full = { ...s.batches, app: { ...s.batches.app, db: s.batches.app.db }, mayRepair: async () => { throw new ApiError('quota_exceeded') } }
  expect(await repairs.beginNext(full, s.f.org)).toBe(0)
  expect([states(await batch(answer.body.id)), (await batch(answer.body.id)).heldBy]).toEqual([['waiting', 'waiting'], 'limit'])
  await db()`delete from jobs where kind = 'security.batch_next' and run_at <= ${new Date(s.f.w.clock.now)}`
  s.f.after(11 * 60_000)
  expect(await s.jobs()).toEqual([])
  expect([states(await batch(answer.body.id)), (await batch(answer.body.id)).heldBy]).toEqual([['working', 'working'], null])
})

test('two copies of the platform at the same moment, and copies that are killed at any place: no pull request twice, none too many, none lost', async () => {
  weak(await repositories(8), { count: 1 })
  await s.snykSource()
  await atOnce(3)
  const answer = await press()
  const { beginNext } = await import('../run.ts')
  for (let round = 0; round < 30; round++) {
    // the word of the copy that is killed is lost at a random place: before, between or after what it writes
    let left = Math.floor(Math.random() * 14)
    const killed = {
      ...s.batches,
      app: { ...s.batches.app, db: { ...s.batches.app.db, withOrg: ((...args: Parameters<typeof s.batches.app.db.withOrg>) => (left-- > 0 ? s.batches.app.db.withOrg(...args) : Promise.reject(new Error('killed')))) as typeof s.batches.app.db.withOrg } },
    }
    await Promise.allSettled([beginNext(killed, s.f.org), beginNext(killed, s.f.org), ...(round % 3 === 0 ? [beginNext(s.batches, s.f.org), beginNext(s.batches, s.f.org)] : [])])
    const open = (await db()`select count(*)::int as n from security_repairs where org_id = ${s.f.org} and ended_at is null`)[0].n as number
    expect(open).toBeLessThanOrEqual(3)
    if (round % 4 === 3) {
      const [next] = (await db()`select t.id from cowork_threads t join security_repairs r on r.thread_id = t.id where t.org_id = ${s.f.org} and r.ended_at is null order by t.created_at limit 1`) as Array<{ id: string }>
      if (next) await merged(next.id)
    }
  }
  for (let n = 0; n < 12; n++) {
    expect(await s.jobs()).toEqual([])
    const [next] = (await db()`select t.id from cowork_threads t join security_repairs r on r.thread_id = t.id where t.org_id = ${s.f.org} and r.ended_at is null order by t.created_at limit 1`) as Array<{ id: string }>
    if (!next) break
    await merged(next.id)
  }
  const over = await batch(answer.body.id)
  expect([states(over), over.endedAt !== null, (await threadIds()).length]).toEqual([Array(8).fill('merged'), true, 8])
  expect((await db()`select count(*)::int as n, count(distinct finding_id)::int as d from security_repair_findings where org_id = ${s.f.org}`)[0]).toEqual({ n: 8, d: 8 })
})

test('somebody presses Stop while a copy is about to begin a pull request: it does not begin any more', async () => {
  weak(await repositories(1), { count: 1 })
  await s.snykSource()
  const answer = await press()
  const { beginNext } = await import('../run.ts')
  let stops = 0
  const slow = {
    ...s.batches,
    app: {
      ...s.batches.app,
      db: {
        ...s.batches.app.db,
        withOrg: (async (...args: Parameters<typeof s.batches.app.db.withOrg>) => {
          const found = await s.batches.app.db.withOrg(...args)
          if (args[2]?.name === 'security.batch_findings' && stops++ === 0) expect((await s.ask(P().editor, 'POST', `/batches/${answer.body.id}/stop`)).status).toBe(200)
          return found
        }) as typeof s.batches.app.db.withOrg,
      },
    },
  }
  await beginNext(slow, s.f.org).catch(() => {})
  expect(stops).toBeGreaterThan(0)
  expect([states(await batch(answer.body.id)), (await threadIds()).length]).toEqual([['left_out'], 0])
  expect((await db()`select count(*)::int as n from security_findings where org_id = ${s.f.org} and state = 'in_repair'`)[0]).toEqual({ n: 0 })
})

test('whoever started it may not open a repository at the Git host any more: nothing more begins there, and it says why', async () => {
  weak(await repositories(2))
  await s.snykSource()
  await atOnce(1)
  const answer = await press()
  expect(await s.jobs()).toEqual([])
  await db()`insert into org_git_settings (org_id, agent_reads_person_access) values (${s.f.org}, true) on conflict (org_id) do update set agent_reads_person_access = true`
  try {
    await merged((await threadIds())[0]!)
    expect(await s.jobs()).toEqual([])
  } finally {
    await db()`update org_git_settings set agent_reads_person_access = false where org_id = ${s.f.org}`
  }
  const over = await batch(answer.body.id)
  expect([states(over), over.pieces[1]!.why, over.endedAt !== null, (await threadIds()).length]).toEqual([['merged', 'left_out'], 'no_repository', true, 1])
})

test('one of its findings is closed before a pull request begins: the others are repaired all the same', async () => {
  const [repository] = await repositories(1)
  weak([repository!])
  await s.snykSource()
  const answer = await press()
  const all = await finding(repository!.id)
  expect(all.length).toBeGreaterThan(1)
  const { version } = (await s.ask(P().editor, 'GET', `/findings/${all[0]!.id}`)).body
  expect((await s.ask(P().editor, 'POST', '/findings/state', { findings: [{ id: all[0]!.id, version }], state: 'not_a_problem', reason: 'It is a test.' })).status).toBe(200)
  expect(await s.jobs()).toEqual([])
  expect([states(await batch(answer.body.id)), (await threadIds()).length]).toEqual([['working'], 1])
  expect((await finding(repository!.id)).map(({ state }) => state).sort()).toEqual(['not_a_problem', ...Array(all.length - 1).fill('in_repair')].sort())
})

test('no more groups at the same time than anybody can look after', async () => {
  const [repository] = await repositories(1)
  weak([repository!])
  await s.snykSource()
  for (let n = 0; n < 20; n++) {
    const id = Bun.randomUUIDv7()
    await db()`insert into security_batches (org_id, id, kind, group_key, asked_by, asked_at) values (${s.f.org}, ${id}, 'packages', ${`made-up-${n}`}, ${P().editor.userId}, now())`
    await db()`insert into security_batch_pieces (org_id, batch_id, n, repository_id, findings, changed_at) values (${s.f.org}, ${id}, 1, ${repository!.id}, ${`{${Bun.randomUUIDv7()}}`}::uuid[], now())`
  }
  const refused = await press()
  expect([refused.status, refused.body.error?.code, refused.body.error?.details]).toEqual([422, 'limit_reached', { limit: 'repair_batches', max: 20 }])
  await db()`delete from security_batches where org_id = ${s.f.org} and group_key = 'made-up-0'`
  expect((await press()).status).toBe(202)
})

test('the money of the day is enough for one: the next one waits, and begins by itself on another day', async () => {
  weak(await repositories(2))
  await s.snykSource()
  const answer = await press()
  const all = threads.config.orgDailyBudgetUsd
  threads.config.orgDailyBudgetUsd = 0.5
  try {
    expect(await s.jobs()).toEqual([])
    const held = await batch(answer.body.id)
    expect([states(held), held.heldBy, held.endedAt, (await threadIds()).length]).toEqual([['working', 'waiting'], 'limit', null, 1])
  } finally {
    threads.config.orgDailyBudgetUsd = all
  }
  s.f.after(24 * 3_600_000)
  expect(await s.jobs()).toEqual([])
  expect(states(await batch(answer.body.id))).toEqual(['working', 'working'])
})
