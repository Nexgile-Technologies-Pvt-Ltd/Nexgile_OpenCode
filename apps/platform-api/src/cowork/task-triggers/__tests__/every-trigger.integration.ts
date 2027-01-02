/**
 * All triggers of a task at once (#2299), on PostgreSQL: a thousand things happen at Git hosts, in channels, trackers, monitoring tools, projects of
 * Specs and at the address of a task. Whoever tells of them tells each three times, and servers and workspaces die at random places in between. Each of
 * them starts its task once: none is lost and none comes twice. How each trigger reads what happened is in the tests beside this one.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { isRepositoryEventType, TASK_TRIGGER_TYPES, type RepositoryEventType, type TaskTrigger, type TaskTriggerType } from '@nexgile/platform-client'
import { type ChatFake, chatWorld, type ChatWorld } from '../../../../test/helpers/chat-world.ts'
import { slackChat } from '../../../../test/helpers/slack-chat.ts'
import { orgsWorld, twoOrgs, type OrgsWorld } from '../../../../test/helpers/two-orgs.ts'
import { RetryJobAt } from '../../../jobs/registry.ts'
import { chatEnvOf } from '../../chat/jobs.ts'
import { MemoryHost } from '../../repository-news/__tests__/memory-host.ts'
import { newsEnvOf, type NewsEnv } from '../../repository-news/env.ts'
import { sweepLooks } from '../../repository-news/look.ts'
import { NEWS_PARTS, type NewsPerson } from '../../repository-news/shape.ts'
import { HOUR, MINUTE } from '../../task-starts/__tests__/world.ts'
import { sweepTaskStarts } from '../../task-starts/jobs.ts'
import { START_JOB } from '../../task-starts/start.ts'
import { specsCases, type SpecsCase } from './specs-cases.ts'
import { KINDS, type Project, triggersWorld, type TriggersWorld } from './triggers-world.ts'

setDefaultTimeout(60_000)

/**
 * What only the workspace itself can know: its clock, and GitHub's events of the tasks from before the triggers. A watched number needs databases and a map: the same is asked of it in
 * `company-map/watched-numbers/__tests__/start.integration.ts`.
 */
const NOT_HERE: readonly string[] = ['schedule', 'once', 'github_event', 'number_watched']
const ROUNDS = 29
const MIA: NewsPerson = { id: '1', login: 'mia', name: 'Mia Member', isProgram: false }

/** A server that lives no longer than so many uses of the database; then nothing that it does is heard of any more. */
let life: { left: number; isOver: boolean } | null = null
let deaths = 0
const uses = (): void => {
  if (!life) return
  if (life.isOver || life.left-- <= 0) {
    life.isOver = true
    throw new Error('the server is dead')
  }
}
const chance = (of: number): boolean => Math.random() < of

let w: OrgsWorld
let T: TriggersWorld
let slack: ChatWorld
const host = new MemoryHost()
let newsEnv: NewsEnv
beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'every')
  const db = new Proxy(w.t.db, {
    get(real, name) {
      const value = Reflect.get(real, name) as unknown
      if (!['withOrg', 'withUser', 'system'].includes(String(name))) return typeof value === 'function' ? value.bind(real) : value
      return async (...args: unknown[]) => {
        uses()
        const answer = await (value as (...a: unknown[]) => Promise<unknown>).apply(real, args)
        // it is written, and nobody hears of it
        uses()
        return answer
      }
    },
  })
  const withHost = (env: NewsEnv): NewsEnv => ({ ...env, newsHost: async () => host, mayWrite: async () => true, takesCommands: async () => false })
  T = await triggersWorld('every', { on: { w, c, deps: { db } }, newsEnv: (deps) => withHost(newsEnvOf(deps)) })
  newsEnv = withHost(newsEnvOf(T.app.deps))
  slack = await chatWorld('everychat', slackChat as (now: () => number) => Promise<ChatFake>, { w, c })
  const env = chatEnvOf(T.app.deps)
  ;(env.kinds as Map<string, typeof slack.fake.kind>).set(slack.fake.kind.kind, slack.fake.kind)
  Object.assign(env.kindDeps, slack.env.kindDeps)
  await slack.link(slack.who.owner, T.P.owner)
  await T.app.deps.flags.refresh()
  await T.app.deps.flags.refresh()
}, 120_000)
afterAll(async () => {
  await slack?.close()
  await T?.close()
  await w?.close()
}, 60_000)

const now = (): Date => new Date(w.clock.now)
/** Does what is due as a queue does it: whatever ended badly is done again, and now and then also what ended well. */
async function work(mayDie: boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    await w.t.admin`update jobs set run_at = ${now()} where kind = any(${`{${[...KINDS, START_JOB].join(',')}}`}::text[]) and status = 'queued' and run_at > ${now()} and run_at < ${new Date(w.clock.now + 30_000)}`
    const due = (await w.t.admin`
      update jobs set status = 'done', finished_at = now() where id in (
        select id from jobs where kind = any(${`{${[...KINDS, START_JOB].join(',')}}`}::text[]) and status = 'queued' and run_at <= ${now()} order by run_at, id limit 20)
      returning id, org_id, kind, payload, attempts`) as unknown as Array<{ id: string; org_id: string; kind: string; payload: Record<string, unknown>; attempts: number }>
    if (due.length === 0) return
    for (const job of due) {
      let again: Date | null = null
      life = mayDie && chance(0.12) ? { left: Math.floor(Math.random() * 14), isOver: false } : null
      try {
        await T.registry.get(job.kind)!.handler(job.payload, {
          jobId: job.id, kind: job.kind, orgId: job.org_id, attempt: 1, maxAttempts: 5, log: T.app.deps.logger, signal: new AbortController().signal, db: T.app.deps.db, queue: createJobQueue(w.t.db),
        } as never)
        // it was done, and the server died before it could write that down
        if (mayDie && chance(0.3)) again = now()
      } catch (error) {
        if (!(error instanceof RetryJobAt) && !life?.isOver) throw error
        again = error instanceof RetryJobAt ? error.retryAt : now()
      }
      if (life?.isOver) deaths++
      life = null
      if (again) await w.t.admin`update jobs set status = 'queued', finished_at = null, run_at = ${again} where id = ${job.id}`
    }
  }
  throw new Error('the jobs never end')
}
/** Tells of it until somebody hears it, and then twice more. */
async function tells(tell: () => Promise<unknown>): Promise<void> {
  for (let heard = 0, i = 0; heard < 3; i++) {
    if (i > 200) throw new Error('nobody ever hears it')
    life = chance(0.25) ? { left: Math.floor(Math.random() * 8), isOver: false } : null
    const isHeard = await tell().then(() => true, (error: unknown) => {
      if (!life?.isOver) throw error
      return false
    })
    if (life?.isOver) deaths++
    else if (isHeard) heard++
    life = null
  }
}

test('a thousand events over every trigger, each told three times, with servers and workspaces that die in between: every one starts its task once', async () => {
  // what a person does there happens once; the time goes on by itself here
  const quiet = Object.create(T, { settle: { value: async () => {} }, later: { value: () => {} } }) as TriggersWorld
  const { CASES } = specsCases(() => quiet, (name) => `${name} ${n}`)
  let n = 0
  const types = TASK_TRIGGER_TYPES.filter((type) => !NOT_HERE.includes(type))
  const ids = ['address', ...types]
  const ws = await T.tasks(ids)
  const count = new Map<string, number>(ids.map((id) => [id, 0]))
  const add = (taskId: string, trigger: object) => T.add(ws, taskId, trigger as TaskTrigger)

  const url = await T.address(ws, 'address')
  // a project for each: what one of them does, such as making a spec, would start the task of another
  const specs: Array<{ type: TaskTriggerType; one: SpecsCase; p: Project }> = []
  for (const [type, one] of Object.entries(CASES) as Array<[TaskTriggerType, SpecsCase]>) {
    const p = await T.project()
    specs.push({ type, one, p })
    await add(type, { type, projectId: p.id, ...one.trigger(p) })
  }
  const p = await T.project()
  const repo = await T.repository({ provider: 'gitlab' })
  for (const type of types) if (isRepositoryEventType(type)) await add(type, { type, repositoryId: repo.id, filters: [], requireWriteAccess: false })
  const pushed = await T.repository()
  await add('code_push', { type: 'code_push', repositoryId: pushed.id })
  const alarms = new URL(T.must(await T.specs(T.P.editor, 'POST', `/spec-projects/${p.id}/feedback-alarms`, { madeAt: null }), 201).url).pathname
  await add('alarm', { type: 'alarm', projectId: p.id })
  const trackers = { ticket_labeled: await T.tracker(p), ticket_assigned: await T.tracker(p, { kind: 'linear' }), ticket_status: await T.tracker(p, { kind: 'azure_devops' }) }
  await add('ticket_labeled', { type: 'ticket_labeled', trackerId: trackers.ticket_labeled, labels: ['error'] })
  await add('ticket_assigned', { type: 'ticket_assigned', trackerId: trackers.ticket_assigned })
  await add('ticket_status', { type: 'ticket_status', trackerId: trackers.ticket_status, to: ['Done'] })
  // the database gives a job that is due at once its own time, and building the world took some of it
  w.clock.now = Math.max(w.clock.now, Date.now())
  const room = await slack.newRoom('support', false)
  await slack.fake.moves!(slack.who.owner, room, true)
  await slack.hear(slack.fake.added(room))
  T.must(await T.s.call(T.P.owner, 'GET', `${T.s.path(ws, 'address', '/triggers/choices')}?of=chat_rooms`))
  const roomId = (await slack.room(room)).id
  await add('chat_message', { type: 'chat_message', roomId, words: ['error'] })
  await add('chat_marked', { type: 'chat_marked', roomId, marks: ['bug'] })
  await work(false)
  T.later(4_000)

  T.spaces.before = () => {
    if (!chance(0.1)) return
    deaths++
    throw new Error('the workspace died before it did anything')
  }
  T.spaces.after = () => {
    if (!chance(0.1)) return
    deaths++
    throw new Error('the workspace died after it started them')
  }
  const answered = (status: number, more = ''): void => {
    if (status >= 300) throw new Error(`answered ${status} ${more}`)
  }
  const delivery = (sent: Awaited<ReturnType<ChatFake['write']>>) => async () => {
    const { status, body } = await slack.post(sent)
    answered(status, body)
  }
  const pulls: number[] = []
  const isSeen = async (number: number) => (await w.t.admin`select 1 from cowork_repository_looks where repository_id = ${repo.id} and part = 'pulls' and seen ? ${String(number)}`).length > 0
  for (let round = 0; round < ROUNDS; round++) {
    const happened = (id: string): number => {
      count.set(id, count.get(id)! + 1)
      return ++n
    }
    const a = happened('address')
    await tells(async () => answered((await T.send(url, { title: `Something ${a}` }, { 'idempotency-key': `key-${a}` })).status))
    const alarm = happened('alarm')
    await tells(async () => answered((await T.send(alarms, { name: `Alarm ${alarm}`, title: `Alarm ${alarm} is over its limit`, service: 'checkout', severity: 'critical' })).status))
    const push = { deliveryId: crypto.randomUUID(), after: String(happened('code_push')).padStart(40, 'b'), files: ['src/checkout.ts'] }
    await tells(() => T.push(pushed, 'main', push))

    for (const [id, tracker, before, then] of [
      ['ticket_labeled', trackers.ticket_labeled, null, { labels: ['error'] }],
      ['ticket_assigned', trackers.ticket_assigned, null, { assignee: 'Mia Member', assigneeId: 'm' }],
      ['ticket_status', trackers.ticket_status, {}, { status: 'Done' }],
    ] as const) {
      const number = happened(id)
      if (before) await T.ticket(tracker, number, before)
      T.later(1_000)
      await tells(() => T.ticket(tracker, number, then as never))
    }

    T.later(1_000)
    const said = happened('chat_message')
    await tells(delivery(await slack.fake.write({ by: slack.who.mia, in: slack.fake.thread(room, `m${said}`), text: `An error ${said}`, aside: true })))
    const marked = happened('chat_marked')
    const at = slack.fake.thread(room, `k${marked}`)
    await slack.hear(await slack.fake.write({ by: slack.who.mia, in: at, text: `Slow since ${marked}`, key: 'm', aside: true }))
    T.later(1_000)
    await tells(delivery(await slack.fake.mark!(slack.who.dana, { in: at, key: 'm', mark: 'bug' })))

    for (const { type, one, p } of specs) {
      await one.happens(p)
      happened(type)
    }

    // at the Git host
    const change = (number: number, to: Partial<Parameters<typeof host.open.set>[1]>) => host.open.set(number, { ...host.open.get(number)!, changedAt: now(), ...to })
    const git: Record<RepositoryEventType, (number: number) => void> = {
      pr_opened: (number) => {
        pulls.push(number)
        host.open.set(number, {
          number, title: `Change ${number}`, text: 'Why', author: { ...MIA, id: `p${number}`, login: `p${number}` }, base: 'main', head: `change-${number}`, sha: `${number}`.padStart(40, 'a'), labels: [], isDraft: false,
          state: 'open', isFromFork: false, link: `https://git.example/${number}`, openedAt: now(), mergedAt: null, changedAt: now(), reviews: null,
        })
      },
      // each of these is about a pull request that an earlier look saw
      pr_updated: (number) => change(pulls[round - 1]!, { sha: `${number}`.padStart(40, 'c') }),
      pr_draft: () => change(pulls[round - 2]!, { isDraft: true }),
      review_given: (number) => change(pulls[round - 3]!, { reviews: [{ id: String(number), state: 'changes_requested', by: MIA, at: now(), text: 'Please look again', link: null }] as never }),
      pr_merged: () => change(pulls[round - 4]!, { state: 'merged', mergedAt: now() }),
      comment_written: (number) => void host.notes.push({ id: String(number), on: 'pull_request', number, title: `Note ${number}`, text: 'Agent, please add a test', by: { ...MIA, id: `p${number}` }, at: now(), link: null }),
      ci_finished: (number) => void host.runs.push({ id: String(number), name: `Tests ${number}`, result: 'failed', branch: `b${number}`, sha: null, number, by: MIA, at: now(), link: null, isOfFork: false }),
      release_published: (number) => void host.tags.push({ tag: `v${number}`, name: null, text: '', by: MIA, at: now(), link: null }),
      deployment_finished: (number) => void host.rollouts.push({ id: String(number), environment: `stage ${number}`, result: 'passed', branch: 'main', sha: null, by: MIA, at: now(), link: null }),
      issue_opened: (number) => void host.tickets.push({ number, title: `Issue ${number}`, text: '', labels: [], author: { ...MIA, id: `p${number}` }, openedAt: now(), link: null }),
      issue_labeled: (number) =>
        void host.labels.push({ id: String(number), label: 'bug', by: MIA, at: now(), issue: { number, title: `Labelled ${number}`, text: '', labels: ['bug'], author: MIA, openedAt: new Date(w.clock.now - 200 * HOUR), link: null } }),
    }
    const waitsFor: Partial<Record<RepositoryEventType, number>> = { pr_updated: 1, pr_draft: 2, review_given: 3, pr_merged: 4 }
    for (const [type, happens] of Object.entries(git) as Array<[RepositoryEventType, (number: number) => void]>) if (round >= (waitsFor[type] ?? 0)) happens(happened(type))
    for (const part of NEWS_PARTS)
      await tells(() => T.app.deps.git.bus.publish({ provider: 'gitlab', orgId: T.A, repositoryId: repo.id, event: HOOKS[part]!, action: null, deliveryId: crypto.randomUUID(), payload: {}, push: null } as never))

    T.later(4_000)
    await work(true)
    // the clock of a server that lives finds what the dead ones left
    T.later(20 * MINUTE)
    await w.t.admin`update user_sessions set last_seen_at = ${now()}, created_at = ${now()}, idle_expires_at = ${new Date(w.clock.now + 2 * HOUR)}, absolute_expires_at = ${new Date(w.clock.now + 8 * HOUR)}`
    await sweepLooks(newsEnv)
    await sweepTaskStarts(T.env)
    await work(true)
    // what comes next is about a pull request that somebody saw: until then its new commits are a part of its opening
    for (let i = 0; !(await isSeen(pulls[round]!)); i++) {
      if (i > 50) throw new Error('nobody ever sees it')
      T.later(6 * MINUTE)
      await sweepLooks(newsEnv)
      await work(true)
    }
  }
  for (let i = 0; i < 4; i++) {
    T.later(HOUR)
    await sweepLooks(newsEnv)
    await sweepTaskStarts(T.env)
    await work(false)
    T.spaces.before = T.spaces.after = () => {}
  }

  const rows = (await w.t.admin`select task_id, state, reason, count(*)::int as n from cowork_task_messages where workspace_id = ${ws} group by 1, 2, 3 order by 1`) as unknown as Array<{ task_id: string; state: string; reason: string | null; n: number }>
  const came = Object.fromEntries(ids.map((id) => [id, rows.filter((row) => row.task_id === id).map((row) => [row.state, row.reason, row.n])]))
  expect(came).toEqual(Object.fromEntries(ids.map((id) => [id, [['working', null, count.get(id)!]]])))
  const ran = Object.fromEntries(ids.map((id) => [id, new Set(T.runs(ws, id).map((run) => run.id)).size]))
  expect(ran).toEqual(Object.fromEntries(count))
  expect(T.runs(ws, undefined as never)).toEqual([])
  for (const id of ids) expect([id, T.runs(ws, id).length]).toEqual([id, count.get(id)!])
  console.log(`[every trigger] ${n} events of ${ids.length} tasks, ${deaths} deaths`)
  expect(n).toBeGreaterThanOrEqual(1_000)
  expect(deaths).toBeGreaterThan(100)
}, 400_000)

const HOOKS: Readonly<Record<string, string>> = { pulls: 'Merge Request Hook', comments: 'Note Hook', checks: 'Pipeline Hook', releases: 'Release Hook', deployments: 'Deployment Hook', issues: 'Issue Hook' }
