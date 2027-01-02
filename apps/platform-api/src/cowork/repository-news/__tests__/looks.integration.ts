/**
 * AUT-3 (#2350) on PostgreSQL: how a repository is looked at. 300 events that a webhook tells and a look sees, two servers at once, 30 servers that die at
 * random places, a host that is away, limits calls or lacks a right, a time that nobody covered, a repository that is renamed, and tasks that stop
 * to listen. The host is a list in this file, so that what it says is known to the letter; how the five real ones are read is in `hosts.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { RepositoryEventType, RepositoryFilter, ShownTaskTrigger } from '@nexgile/platform-client'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'
import { HostRateLimitError, HostRequestError } from '../../../specs/repo-sync/host-error-types.ts'
import { triggersWorld, type TriggersWorld } from '../../task-triggers/__tests__/triggers-world.ts'
import { newsEnvOf, type NewsEnv } from '../env.ts'
import { LOOK_JOB, lookAt, sweepLooks } from '../look.ts'
import { NEWS_PARTS, NoRightToRead, type CheckNow, type IssueNow, type NewsPerson, type PullNow } from '../shape.ts'
import { MemoryHost } from './memory-host.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** What happens. */
let n = 0
const MIA: NewsPerson = { id: '1', login: 'mia', name: 'Mia Member', isProgram: false }
/** One of many: the guard against loops holds back what one person opens for the eleventh time within an hour. */
const somebody = (): NewsPerson => ({ id: `p${n}`, login: `p${n}`, name: `Person ${n}`, isProgram: false })
const EVE: NewsPerson = { id: '2', login: 'eve', name: 'Eve Reader', isProgram: false }

let W: TriggersWorld
let repo: Awaited<ReturnType<TriggersWorld['repository']>>
let host: MemoryHost
/** Each repository has its own: the looks at those of an earlier test go on. */
const hosts = new Map<string, MemoryHost>()
const hostOf: NewsEnv['newsHost'] = async (_org, repository) => hosts.get(repository.id) ?? null
let env: NewsEnv
/** A server whose database throws from the moment on in which it "died"; null: they live. */
let dies: { withOrg: () => void } | null = null
let mayWrite: (person: NewsPerson) => boolean | null = (person) => person.id !== EVE.id

beforeAll(async () => {
  W = await triggersWorld('looks', {
    newsEnv: (deps) => {
      const real = newsEnvOf(deps)
      const db = new Proxy({} as typeof real.db, {
        get(_, name) {
          const value = Reflect.get(real.db, name) as unknown
          if (name !== 'withOrg') return value
          return async (...args: unknown[]) => {
            dies?.withOrg()
            const answer = await (value as (...a: unknown[]) => Promise<unknown>)(...args)
            // committed, and nobody hears of it any more
            dies?.withOrg()
            return answer
          }
        },
      })
      return { ...real, db, newsHost: hostOf, mayWrite: async (_org: string, _repository: unknown, person: NewsPerson) => mayWrite(person), takesCommands: async () => true }
    },
  })
  env = { ...newsEnvOf(W.app.deps), newsHost: hostOf, mayWrite: async (_org, _repository, person) => mayWrite(person), takesCommands: async () => true }
}, 120_000)
afterAll(() => W?.close(), 60_000)
beforeEach(async () => {
  dies = null
  mayWrite = (person) => person.id !== EVE.id
  host = new MemoryHost()
  repo = await W.repository({ provider: 'gitlab' })
  hosts.set(repo.id, host)
  await days(0)
  W.later(HOUR)
})

const now = (): Date => new Date(W.w.clock.now)
const link = (path: string) => `https://git.example/${repo.fullName}/${path}`
const waits = async (type: RepositoryEventType, o: { filters?: RepositoryFilter[]; anybody?: boolean; ws?: string; taskId?: string } = {}): Promise<{ ws: string; trigger: ShownTaskTrigger }> => {
  const ws = o.ws ?? (await W.tasks())
  const trigger = await W.add(ws, o.taskId ?? 't1', { type, repositoryId: repo.id, filters: o.filters ?? [], requireWriteAccess: !o.anybody })
  await W.settle()
  W.later(4_000)
  return { ws, trigger }
}
/** The time goes on, and with it the looks that nobody asked for. */
const tick = async (ms = 16 * MINUTE) => {
  W.later(ms)
  await sweepLooks(env)
  await W.settle()
}
const HOOKS: Readonly<Record<string, string>> = { pulls: 'Merge Request Hook', comments: 'Note Hook', checks: 'Pipeline Hook', releases: 'Release Hook', deployments: 'Deployment Hook', issues: 'Issue Hook' }
const tells = (part: string) => W.app.deps.git.bus.publish({ provider: 'gitlab', orgId: W.A, repositoryId: repo.id, event: HOOKS[part]!, action: null, deliveryId: crypto.randomUUID(), payload: {}, push: null } as never)
/** Days go by here, and everybody stays signed in. */
const days = async (n: number) => {
  W.later(n * DAY)
  await W.w.t.admin`update user_sessions set created_at = ${now()}, last_seen_at = ${now()}, idle_expires_at = ${new Date(W.w.clock.now + 2 * HOUR)}, absolute_expires_at = ${new Date(W.w.clock.now + 8 * HOUR)}`
}
/** What came in for a task, whether it ran or a limit skipped it. */
const cameIn = async (ws: string, taskId = 't1'): Promise<Array<{ title: string; reason: string | null; times: number; number: number | null }>> =>
  (await W.w.t.admin`select title, reason, times, number from cowork_task_messages where workspace_id = ${ws} and task_id = ${taskId} order by received_at, id`) as never
const look = async (part: string) =>
  ((await W.w.t.admin`select * from cowork_repository_looks where repository_id = ${repo.id} and part = ${part}`) as unknown as Array<{ problem: string | null; failures: number; next_look_at: Date; looked_at: Date; missed_from: Date | null; leased_until: Date | null; hints: unknown }>)[0]

const happens = {
  pr_opened(who?: NewsPerson): number {
    const number = ++n
    const by = who ?? somebody()
    host.open.set(number, {
      number, title: `Change ${number}`, text: 'Why', author: by, base: 'main', head: `change-${number}`, sha: `${number}`.padStart(40, 'a'), labels: [], isDraft: false, state: 'open', isFromFork: false, link: link(`-/merge_requests/${number}`),
      openedAt: now(), mergedAt: null, changedAt: now(), reviews: null,
    })
    return number
  },
  change(number: number, to: Partial<PullNow>) {
    host.open.set(number, { ...host.open.get(number)!, changedAt: now(), ...to })
  },
  comment_written: (text = 'Agent, please add a test', by = MIA) => void host.notes.push({ id: String(++n), on: 'pull_request', number: n, title: `Note ${n}`, text, by, at: now(), link: null }),
  ci_finished: (result: CheckNow['result'] = 'failed', branch = `b${n + 1}`) => void host.runs.push({ id: String(++n), name: `Tests ${n}`, result, branch, sha: null, number: n, by: MIA, at: now(), link: null, isOfFork: false }),
  release_published: () => void host.tags.push({ tag: `v${++n}`, name: null, text: '', by: MIA, at: now(), link: null }),
  deployment_finished: () => void host.rollouts.push({ id: String(++n), environment: `stage ${n}`, result: 'passed', branch: 'main', sha: null, by: MIA, at: now(), link: null }),
  issue_opened(): IssueNow {
    const issue: IssueNow = { number: ++n, title: `Issue ${n}`, text: '', labels: [], author: somebody(), openedAt: now(), link: null }
    host.tickets.push(issue)
    return issue
  },
  issue_labeled: () => void host.labels.push({ id: String(++n), label: 'bug', by: MIA, at: now(), issue: { number: n, title: `Labelled ${n}`, text: '', labels: ['bug'], author: MIA, openedAt: new Date(now().getTime() - DAY * 9), link: null } }),
}

describe('one event, one run', () => {
  test('a pull request and checks of a thread start nothing, also where its project names its branches otherwise (#2305)', async () => {
    const ws = await W.tasks(['pr_opened', 'ci_finished'])
    await waits('pr_opened', { ws, taskId: 'pr_opened' })
    await waits('ci_finished', { ws, taskId: 'ci_finished' })
    await W.w.t.admin`insert into runner_watches (org_id, workspace_id, kind, repo, event) values (${W.A}, ${ws}, 'own_branch', ${repo.fullName.toLowerCase()}, 'feature/ABC-1-voucher')`
    happens.change(happens.pr_opened(), { head: 'feature/ABC-1-voucher' })
    const byPerson = happens.pr_opened()
    happens.ci_finished('failed', 'feature/ABC-1-voucher')
    happens.ci_finished('failed', 'feature/ABC-2-voucher')
    await tells('pulls')
    await tells('checks')
    await W.settle()
    await tick()
    expect((await cameIn(ws, 'pr_opened')).map((one) => one.title)).toEqual([expect.stringContaining(`Change ${byPerson}`)])
    expect(await cameIn(ws, 'ci_finished')).toHaveLength(1)
  })
  test('300 events that webhooks tell, twice, late or not at all, and that looks of two servers see: each comes in once', async () => {
    mayWrite = () => true
    const types: RepositoryEventType[] = ['pr_opened', 'pr_updated', 'comment_written', 'ci_finished', 'release_published', 'deployment_finished', 'issue_opened', 'issue_labeled', 'pr_merged', 'pr_draft']
    const ws = await W.tasks(types)
    for (const type of types) await waits(type, { ws, taskId: type })
    const count = Object.fromEntries(types.map((type) => [type, 0])) as Record<string, number>
    const pulls: number[] = []
    let made = 0
    for (let round = 0; made < 300; round++) {
      for (let i = 0; i < 10; i++, made++) {
        const type = types[made % types.length]!
        count[type]!++
        if (type === 'pr_opened') pulls.push(happens.pr_opened())
        // each of the others is about a pull request of the round before, which the last look saw
        else if (type === 'pr_updated' && round > 0) happens.change(pulls[round - 1]!, { sha: `${made}`.padStart(40, 'c') })
        else if (type === 'pr_draft' && round > 1) happens.change(pulls[round - 2]!, { isDraft: true })
        else if (type === 'pr_merged' && round > 2) happens.change(pulls[round - 3]!, { state: 'merged', mergedAt: now() })
        else if (type.startsWith('pr_')) count[type]!--
        else (happens[type as keyof typeof happens] as () => void)()
      }
      // a webhook is lost now and then, and comes twice now and then
      const told = NEWS_PARTS.filter(() => Math.random() > 0.2)
      await Promise.all([...told, ...told.filter(() => Math.random() < 0.3)].map(tells))
      W.later(4_000)
      await W.w.t.admin`update jobs set run_at = ${now()} where kind = ${LOOK_JOB} and status = 'queued'`
      // two servers and the clock at the same moment
      await Promise.all([W.jobs(LOOK_JOB), W.jobs(LOOK_JOB), ...NEWS_PARTS.map((part) => lookAt(env, W.A, { repositoryId: repo.id, part }))])
      await W.settle()
      if (round % 2 === 0) await tick(20 * MINUTE)
    }
    await tick(2 * HOUR)
    for (const type of types) {
      const rows = await cameIn(ws, type)
      expect([type, rows.length, new Set(rows.map((r) => (type === 'pr_updated' ? r.number : r.title))).size]).toEqual([type, count[type]!, type === 'pr_updated' ? rows.filter((r) => r.number !== null).length : count[type]!])
      // those that a limit skipped say so, and the others ran once
      expect(rows.filter((r) => r.reason !== null && !r.reason.startsWith('limit_'))).toEqual([])
      const ran = W.runs(ws, type).map((run) => run.id)
      expect([type, new Set(ran).size]).toEqual([type, ran.length])
    }
    expect(Object.values(count).reduce((a, b) => a + b, 0)).toBeGreaterThan(290)
  }, 90_000)

  test('two triggers of a task that wait for the same start it once; two tasks start both; the host is asked once for all', async () => {
    const ws = await W.tasks(['t1', 't2'])
    await waits('ci_finished', { ws })
    await waits('ci_finished', { ws, filters: [{ field: 'result', op: 'one_of', value: 'failed' }] })
    await waits('ci_finished', { ws, taskId: 't2' })
    host.asked = 0
    happens.ci_finished()
    await tick()
    expect([W.runs(ws).length, W.runs(ws, 't2').length, host.asked]).toEqual([1, 1, 1])
  })
})

describe('a server that dies', () => {
  test('after it started the tasks, before it wrote down what it saw: the next one sees the same again, and nothing counts twice', async () => {
    const { ws } = await waits('comment_written')
    happens.comment_written()
    W.later(MINUTE)
    const before = await look('comments')
    await tick()
    await W.w.t.admin`update cowork_repository_looks set looked_at = ${before!.looked_at}, told = null, next_look_at = ${now()} where repository_id = ${repo.id}`
    await tick()
    expect((await cameIn(ws)).map((one) => [one.times, one.reason])).toEqual([[1, null]])
    expect(W.runs(ws)).toHaveLength(1)
  })
  test('at 30 random places, while events go on: none is lost and none comes twice', async () => {
    const ws = await W.tasks(['checks', 'pulls', 'notes'])
    await waits('ci_finished', { ws, taskId: 'checks' })
    await waits('pr_opened', { ws, taskId: 'pulls' })
    await waits('comment_written', { ws, taskId: 'notes' })
    const made = { checks: 0, pulls: 0, notes: 0 }
    const places = new Map<number, number>()
    let deaths = 0
    for (let round = 0; deaths < 30 && round < 200; round++) {
      happens.ci_finished()
      happens.pr_opened()
      happens.comment_written()
      made.checks++, made.pulls++, made.notes++
      await Promise.all(['checks', 'pulls', 'comments'].filter(() => Math.random() < 0.7).map(tells))
      W.later(4_000)
      for (const part of ['checks', 'pulls', 'comments'] as const) {
        // it dies before or after one of the first places where it speaks with the database or the host, and says nothing any more from then on
        let left = Math.floor(Math.random() * 14)
        const at = left
        let isDead = false
        const die = () => {
          if (isDead || left-- <= 0) {
            isDead = true
            throw new Error('the server is dead')
          }
        }
        dies = { withOrg: die }
        host.before = die
        const done = await W.w.t.admin`update jobs set run_at = ${now()} where kind = ${LOOK_JOB} and status = 'queued' and payload ->> 'part' = ${part} returning id`
        if (done.length > 0) await W.jobs(LOOK_JOB).catch(() => {})
        if (isDead) {
          deaths++
          places.set(at, (places.get(at) ?? 0) + 1)
        }
        dies = null
        host.before = () => {}
      }
      // the lease of the dead one ends, and another server goes on
      if (round % 2 === 1) await tick(6 * MINUTE)
    }
    // the longest wait after a failure
    for (let i = 0; i < 3; i++) await tick(HOUR)
    expect(deaths).toBeGreaterThanOrEqual(30)
    // not always at the same place
    expect(places.size).toBeGreaterThan(4)
    for (const task of ['checks', 'pulls', 'notes'] as const) {
      const rows = await cameIn(ws, task)
      expect([task, rows.length, new Set(rows.map((r) => r.title)).size]).toEqual([task, made[task], made[task]])
      // that a server saw it once more is nothing that came again
      expect(rows.filter((r) => r.times !== 1 || r.reason === 'loop_guard')).toEqual([])
      const ran = W.runs(ws, task).map((run) => run.id)
      expect(new Set(ran).size).toBe(ran.length)
    }
    // nobody holds a look for ever
    for (const part of ['checks', 'pulls', 'comments']) expect((await look(part))!.leased_until).toBeNull()
  }, 90_000)
  /** One look at pull requests by a server that dies at this place: before the first thing that it says to the database, after it, before the second … */
  const diesAt = async (place: number): Promise<boolean> => {
    W.later(20 * MINUTE)
    await whileShut(W.w.t.admin, W.A, async () => expect(await sweepLooks(env)).toBe(0))
    await sweepLooks(env)
    await W.w.t.admin`update jobs set run_at = ${now()} where kind = ${LOOK_JOB} and status = 'queued'`
    let [left, isDead] = [place, false]
    dies = {
      withOrg() {
        if (!isDead && left-- > 0) return
        isDead = true
        throw new Error('the server is dead')
      },
    }
    await W.jobs(LOOK_JOB).catch(() => {})
    dies = null
    return isDead
  }
  /** What the runs of this task got that are about this pull request. */
  const about = (ws: string, taskId: string, number: number): string[] => W.runs(ws, taskId).map((run) => JSON.stringify(run)).filter((run) => run.includes(`change-${number}`))

  test('at each place of a look at a pull request that is new, and new commits come before the next look: a task hears of them', async () => {
    const ws = await W.tasks(['opened', 'updated'])
    await waits('pr_opened', { ws, taskId: 'opened' })
    await waits('pr_updated', { ws, taskId: 'updated' })
    // the next place is after the end of the look
    let [place, isDead, together] = [0, true, 0]
    for (; isDead; place++) {
      await tick(HOUR)
      const number = happens.pr_opened()
      const [first, second] = [`${number}`.padStart(40, 'a'), `${number}`.padStart(40, 'c')]
      isDead = await diesAt(place)
      happens.change(number, { sha: second })
      await tick(20 * MINUTE)
      await tick(20 * MINUTE)
      const [opened, updated] = [about(ws, 'opened', number), about(ws, 'updated', number)]
      expect([place, opened.length]).toEqual([place, 1])
      // a look that had kept and started nothing leaves one event: a pull request that was opened with the newest commit
      if (updated.length === 0) expect([place, opened[0]!.includes(second)]).toEqual([place, true]), together++
      else expect([place, updated.length, updated[0]!.includes(second), updated[0]!.includes(first)]).toEqual([place, 1, true, false])
    }
    expect(place).toBeGreaterThan(8)
    expect(together).toBeLessThan(place - 2)
  }, 90_000)

  test('at each place of a look at a draft and at the word of a reviewer, and new commits come before the next look: both start a task once', async () => {
    const ws = await W.tasks(['draft', 'review'])
    await waits('pr_draft', { ws, taskId: 'draft' })
    await waits('review_given', { ws, taskId: 'review' })
    const word = [{ id: null, by: MIA, said: 'changes_requested' as const, text: '', at: null }]
    let [place, isDead] = [0, true]
    for (; isDead; place++) {
      await tick(HOUR)
      const number = happens.pr_opened()
      happens.change(number, { reviews: [] })
      await tick(20 * MINUTE)
      happens.change(number, { isDraft: true, reviews: word })
      isDead = await diesAt(place)
      happens.change(number, { sha: `${number}`.padStart(40, 'c') })
      await tick(20 * MINUTE)
      await tick(20 * MINUTE)
      expect([place, about(ws, 'draft', number).length, about(ws, 'review', number).length]).toEqual([place, 1, 1])
    }
    expect(place).toBeGreaterThan(8)
  }, 90_000)
})

describe('when it goes wrong', () => {
  test('the host is away for hours: it is asked less and less, the page says so, and what happened comes when it is back', async () => {
    const { ws, trigger } = await waits('ci_finished')
    host.before = () => {
      throw new HostRequestError('gitlab', 'pipelines.list', 503, 'made up', true)
    }
    happens.ci_finished()
    host.asked = 0
    for (let i = 0; i < 5 * 60; i += 5) await tick(5 * MINUTE)
    expect(host.asked).toBeLessThan(15)
    const shown = async () => (await W.overview(ws, 't1')).triggers.find((one) => one.id === trigger.id)!
    expect((await shown()).look).toMatchObject({ problem: 'away', missed: null })
    host.before = () => {}
    await tick(HOUR)
    expect(W.runs(ws)).toHaveLength(1)
    expect((await shown()).look).toMatchObject({ problem: null, about: null, missed: null })
  })

  test('the host asks for patience: nobody asks it before the time that it named', async () => {
    const { ws } = await waits('ci_finished')
    const until = W.w.clock.now + 50 * MINUTE
    host.before = () => {
      if (W.w.clock.now < until) throw new HostRateLimitError('gitlab', 'pipelines.list', 429, until)
    }
    happens.ci_finished()
    await tells('checks')
    W.later(4_000)
    await W.settle()
    host.asked = 0
    for (let i = 0; i < 8; i++) await tick(5 * MINUTE)
    expect([host.asked, (await look('checks'))!.problem]).toEqual([0, 'limited'])
    await tick(16 * MINUTE)
    expect(W.runs(ws)).toHaveLength(1)
  })

  test('the connection lacks a right: the page names it, and it goes on by itself once it has the right', async () => {
    const { ws } = await waits('deployment_finished')
    host.before = () => {
      throw new NoRightToRead('Deployments')
    }
    happens.deployment_finished()
    await tick()
    expect((await W.overview(ws, 't1')).triggers[0]!.look).toMatchObject({ problem: 'refused', about: 'Deployments' })
    host.before = () => {}
    await tick(2 * HOUR)
    expect(W.runs(ws)).toHaveLength(1)
    expect((await W.overview(ws, 't1')).triggers[0]!.look).toMatchObject({ problem: null })
  })

  test('nobody looked for three days: what is younger than a day starts, what is older does not, and the page says from when to when', async () => {
    const { ws } = await waits('ci_finished')
    const last = (await look('checks'))!.looked_at
    W.later(HOUR)
    happens.ci_finished('failed', 'long-ago')
    await days(2.5)
    happens.ci_finished('failed', 'today')
    await tick(HOUR)
    expect((await cameIn(ws)).map((r) => r.title)).toEqual([expect.stringContaining('(today)')])
    const { missed } = (await W.overview(ws, 't1')).triggers[0]!.look!
    expect(missed!.from).toBe(new Date(last).toISOString())
    expect(Date.parse(missed!.to)).toBe(W.w.clock.now - DAY)
    // a week later it is no news any more
    await days(8)
    expect((await W.overview(ws, 't1')).triggers[0]!.look!.missed).toBeNull()
  })

  test('more at once than a list holds: what is left out is said', async () => {
    const { ws } = await waits('comment_written')
    for (let i = 0; i < 100; i++) {
      W.later(1_000)
      happens.comment_written()
    }
    await tick()
    const came = await cameIn(ws)
    // what came first runs first: with a limit an hour the later ones wait or are skipped
    expect(came.toSorted((a, b) => a.number! - b.number!).map((m) => m.title.split(': ')[1])).toEqual(host.notes.map((note) => note.title!))
    expect((await W.overview(ws, 't1')).triggers[0]!.look!.missed).toMatchObject({ to: host.notes[0]!.at.toISOString() })
  })
})

describe('what is heard', () => {
  test('what happens while a look reads is seen by the one that follows at once, not by the clock', async () => {
    const { ws } = await waits('comment_written')
    happens.comment_written('Before')
    W.later(4_000)
    host.asked = 0
    const hints = { commits: ['4f1c0a9d'], numbers: [12] }
    await W.w.t.admin`update cowork_repository_looks set hints = ${hints}::jsonb where repository_id = ${repo.id} and part = 'comments'`
    host.meanwhile = async () => {
      host.meanwhile = null
      // the list that is being answered does not hold it, and the look that the host's message asks for finds this one at work
      W.later(1_000)
      happens.comment_written('Meanwhile')
      await tells('comments')
      W.later(4_000)
      await W.jobs(LOOK_JOB)
    }
    expect(await lookAt(env, W.A, { repositoryId: repo.id, part: 'comments' })).toMatchObject({ outcome: 'looked', started: 1 })
    expect(host.asked).toBe(1)
    // what a message named is asked for until a look that began after it
    const between = (await look('comments'))!
    expect(between.hints).toEqual(hints)
    // and were the job lost, the clock takes it
    expect(between.next_look_at.getTime()).toBeLessThanOrEqual(W.w.clock.now)
    // no sweep
    W.later(4_000)
    await W.settle()
    expect((await look('comments'))!.hints).toBeNull()
    expect(W.runs(ws).map((run) => W.fields(run).text)).toEqual(['Before', 'Meanwhile'])
  })

  test('a repository that is renamed is the same one: nothing comes twice, and what is new has the new name', async () => {
    const { ws } = await waits('pr_opened')
    happens.pr_opened()
    await tick()
    await W.w.t.admin`update repositories set full_name = 'acme/renamed' where id = ${repo.id}`
    happens.pr_opened()
    await tick(HOUR)
    expect((await cameIn(ws)).map((r) => r.title.split(' ')[0])).toEqual([repo.fullName, 'acme/renamed'])
  })

  test('while a task is off, and before somebody listened, nothing that happens is news', async () => {
    happens.ci_finished('failed', 'before')
    W.later(MINUTE)
    const { ws, trigger } = await waits('ci_finished')
    const change = async (enabled: boolean) => {
      const { version } = (await W.overview(ws, 't1')).triggers[0]!
      W.must(await W.call(W.P.owner, 'PATCH', W.path(ws, 't1', `/triggers/${trigger.id}`), { version, enabled }))
    }
    await change(false)
    W.later(MINUTE)
    happens.ci_finished('failed', 'while-off')
    await tick()
    await change(true)
    W.later(MINUTE)
    happens.ci_finished('failed', 'after')
    await tick()
    expect((await cameIn(ws)).map((r) => r.title)).toEqual([expect.stringContaining('(after)')])
  })

  test('when nobody listens any more the looks end, and begin anew with the next one', async () => {
    const { ws, trigger } = await waits('ci_finished')
    W.must(await W.call(W.P.owner, 'DELETE', W.path(ws, 't1', `/triggers/${trigger.id}`)))
    await tick(HOUR)
    expect(await look('checks')).toBeUndefined()
    happens.ci_finished('failed', 'between')
    host.asked = 0
    await tick(HOUR)
    expect(host.asked).toBe(0)
    await waits('ci_finished', { ws })
    await tick(HOUR)
    expect(await cameIn(ws)).toEqual([])
  })

  test('a stranger starts nothing, however often they write: one line for an hour says it; when nobody can say who may, nothing starts either', async () => {
    const { ws } = await waits('comment_written')
    for (let i = 0; i < 5; i++) {
      happens.comment_written(`I want this ${i}`, EVE)
      // the second look, a minute after the first, sees the same comment once more, and does not count it again
      for (const _ of [1, 2]) {
        await tells('comments')
        await tick(MINUTE)
      }
      await tick(4 * MINUTE)
    }
    await tick()
    expect(W.runs(ws)).toEqual([])
    expect((await cameIn(ws)).map(({ reason, times }) => [reason, times])).toEqual([['no_write_access', 5]])
    // the list names the host and the person
    const [line] = (await W.w.t.admin`select why from cowork_task_messages where workspace_id = ${ws}`) as unknown as Array<{ why: unknown }>
    expect(line!.why).toEqual([{ filter: 'host', found: ['gitlab'] }, { filter: 'requireWriteAccess', found: [EVE.login] }])
    mayWrite = () => null
    happens.comment_written('Does nobody know me?')
    // the host told us, so the clock looks once an hour
    await tick(HOUR)
    expect(W.runs(ws)).toEqual([])
    // the host cannot say it now: that is no "no"
    mayWrite = () => {
      throw new HostRequestError('gitlab', 'members.get', 503, 'made up', true)
    }
    happens.comment_written('And now?')
    await tick(HOUR)
    mayWrite = () => true
    await tick(HOUR)
    expect((await cameIn(ws)).filter((r) => r.number !== null)).toHaveLength(1)
  })

  test('who may only read, and asks for two branches of the repository to be merged, starts nothing with their words; when the host says nothing of them, the branch counts', async () => {
    const { ws } = await waits('pr_opened')
    mayWrite = (person) => (person.id === EVE.id ? false : null)
    const number = happens.pr_opened(EVE)
    await tick()
    happens.change(number, { sha: 'b'.repeat(40) })
    await tick()
    expect([W.runs(ws).length, (await cameIn(ws)).map(({ reason }) => reason)]).toEqual([0, ['no_write_access']])
    happens.pr_opened(MIA)
    await tick()
    expect(W.runs(ws)).toHaveLength(1)
  })

  test('a program never counts as somebody who may write', async () => {
    mayWrite = () => true
    const { ws } = await waits('comment_written')
    happens.comment_written('Coverage fell by 2 %', { ...MIA, id: '9', login: 'coverage[bot]', isProgram: true })
    await tick()
    expect(W.runs(ws)).toEqual([])
  })

  test('with the switch off the host is asked for nothing, and what happens until it is on again is no news', async () => {
    const { ws } = await waits('ci_finished')
    host.asked = 0
    await W.flag(false)
    happens.ci_finished('failed', 'while it was off')
    await tells('checks')
    await tick()
    expect([host.asked, W.runs(ws)]).toEqual([0, []])
    await W.flag(true)
    await tick(HOUR)
    expect(await cameIn(ws)).toEqual([])
    happens.ci_finished('failed', 'on again')
    await tick(HOUR)
    expect((await cameIn(ws)).map((one) => one.title)).toEqual([expect.stringContaining('on again')])
  })

  test('whoever saved the trigger left the organisation: nothing starts, and the page says why', async () => {
    const ws = await W.tasks()
    await W.own(ws, W.P.none)
    await W.add(ws, 't1', { type: 'ci_finished', repositoryId: repo.id, filters: [], requireWriteAccess: true }, W.P.none)
    await W.own(ws, W.P.owner)
    await tick()
    // while the host answers
    host.meanwhile = async () => {
      host.meanwhile = null
      await W.w.t.admin`delete from memberships where org_id = ${W.A} and user_id = ${W.P.none.userId}`
    }
    happens.ci_finished()
    await tick()
    expect([(await cameIn(ws)).length, host.meanwhile === null]).toEqual([0, true])
    host.asked = 0
    happens.ci_finished()
    await tick()
    // and nobody asks the host for them
    expect([W.runs(ws).length, host.asked, (await W.overview(ws, 't1')).triggers[0]!.problem]).toEqual([0, 0, 'maker_left'])
  })
})
