/** Messages on phones and computers in a test: an `orgsWorld` with the made-up push service, a runner that a script speaks for, and the jobs turned by hand. */
import { createJobQueue } from '@nexgile/db'
import { PUSH_ROUTES, type PushDevice, type PushPayload, type PushSettings } from '@nexgile/platform-client'
import { createFakeRunnerCalls, type FakeRunnerCalls } from '../../../../test/helpers/fake-runner-calls.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { startFakePush, type FakeBrowser, type FakePush } from '../../../../test/fakes/fake-push.ts'
import { testConfig } from '../../../config.ts'
import { dbAuthorizer, ResourceGrantRegistry } from '../../../authz/authorize.ts'
import { JobRegistry, RetryJobAt } from '../../../jobs/registry.ts'
import { workspaceGrantResolver } from '../../../modules/runners/access.ts'
import { insertWorkspace } from '../../../modules/runners/store.ts'
import type { NotificationType } from '../../catalogue.ts'
import { notificationRunnerSink } from '../../producers.ts'
import type { NotifyInput } from '../../notify.ts'
import { registerPushJobs } from '../jobs.ts'
import { pushRunnerSink } from '../queue.ts'

export type Shown = Extract<PushPayload, { do: 'show' }>

/** What the runner says that a thread waits for: `threads:getWait`. */
export interface Wait {
  id: string
  question: { text: string; suggestions: string[] } | null
}

export interface PushWorld {
  w: OrgsWorld
  app: WorldApp
  ctx: TwoOrgContext
  fake: FakePush
  runner: FakeRunnerCalls
  /** What each thread waits for; absent: the workspace cannot be asked. */
  waits: Map<string, Wait | null>
  /** Answers that reached a thread. */
  told: Array<{ threadId: string; waitId: string; answer: number; name: string | null; by: unknown }>
  flag(on: boolean): Promise<void>
  /** The person allows messages in a browser. */
  allow(who: Person, browser?: Partial<{ kind: PushDevice['kind']; system: PushDevice['system']; browser: PushDevice['browser']; timeZone: string; before: string }>): Promise<{ browser: FakeBrowser; device: PushDevice }>
  settings(who: Person, more: Partial<PushSettings>): Promise<void>
  workspace(owner: Person, editors?: Person[]): Promise<string>
  threadSays(workspaceId: string, type: 'thread.needs_you' | 'thread.finished' | 'thread.failed' | 'thread.reminder' | 'thread.wait_over', threadId: string, title?: string): Promise<void>
  notify(input: Omit<NotifyInput<NotificationType>, 'orgId'>, orgId?: string): Promise<void>
  /** Moves the clock and runs what is due, until nothing is. */
  after(ms: number): Promise<void>
  messages(who: Person): Promise<Array<{ type: string; status: string; why: string | null; group: string }>>
  close(): Promise<void>
}

export async function pushWorld(tag: string): Promise<PushWorld> {
  let clock = { now: Date.now() }
  const fake = startFakePush({ now: () => clock.now })
  const w = await orgsWorld({ config: { notifications: { ...testConfig().notifications, pushTestOrigin: fake.origin } } })
  clock = w.clock
  const ctx = await twoOrgs(w, tag)
  const grants = new ResourceGrantRegistry()
  grants.register(workspaceGrantResolver)
  const runner = createFakeRunnerCalls()
  const waits: PushWorld['waits'] = new Map()
  const told: PushWorld['told'] = []
  runner.onCall('workspaces:get', () => [{ id: 'runner-workspace', name: 'Box' }])
  runner.onCall('threads:getWait', ([, , threadId]) => {
    const wait = waits.get(threadId as string)
    if (wait === undefined) throw new Error('No such channel')
    return wait
  })
  runner.onCall('threads:answerWait', ([, , threadId, input], call) => {
    const { waitId, answer, name } = input as { waitId: string; answer: number; name: string | null }
    const now = waits.get(threadId as string)
    if (now === undefined) throw new Error('The workspace is away')
    if (now?.id !== waitId) return { result: 'over' }
    told.push({ threadId: threadId as string, waitId, answer, name, by: call.actingFor })
    waits.set(threadId as string, null)
    return { result: 'taken' }
  })
  const plain = w.app({ deps: { authorizer: dbAuthorizer(w.t.db, { grants }), runnerCalls: { ...w.deps.runnerCalls, ...runner.deps } } })
  // every answer of these routes is one that their schemas allow
  const app: WorldApp = {
    ...plain,
    async call(who, method, path, body, headers) {
      const res = await plain.call(who, method, path, body, headers)
      const route = Object.values(PUSH_ROUTES).find((r) => r.method === method && new RegExp(`^${r.path.replace(/:\w+/g, '[^/]+')}$`).test(path))
      if (route && res.status < 300) route.response.parse(res.body)
      return res
    },
  }
  const registry = new JobRegistry()
  registerPushJobs(registry, () => app.deps.push.sender(app.deps.runnerCalls))
  const queue = createJobQueue(w.t.db)
  const A = ctx.orgA.id
  let n = 0

  async function run(): Promise<void> {
    for (let i = 0; i < 500; i++) {
      const [job] = (await w.t.admin`
        select id, kind, payload, org_id as "orgId", attempts, max_attempts as "maxAttempts" from jobs
        where kind like 'push.%' and status in ('queued', 'failed') and run_at <= ${new Date(clock.now)} order by run_at, id limit 1`) as Array<{ id: string; kind: string; payload: Record<string, unknown>; orgId: string | null; attempts: number; maxAttempts: number }>
      if (!job) return
      try {
        await registry.get(job.kind)!.handler(job.payload, { jobId: job.id, kind: job.kind, orgId: job.orgId, attempt: job.attempts + 1, maxAttempts: job.maxAttempts, log: app.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(clock.now) })
        await w.t.admin`update jobs set status = 'done', finished_at = now() where id = ${job.id}`
      } catch (err) {
        const isDead = job.attempts + 1 >= job.maxAttempts
        const at = err instanceof RetryJobAt ? err.retryAt : new Date(clock.now + 20_000)
        await w.t.admin`update jobs set status = ${isDead ? 'dead' : 'failed'}, attempts = attempts + 1, run_at = ${at}, last_error = ${String(err)} where id = ${job.id}`
      }
    }
    throw new Error('The jobs never end')
  }

  const world: PushWorld = {
    w,
    app,
    ctx,
    fake,
    runner,
    waits,
    told,
    async flag(on) {
      await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.push', ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test') on conflict (key) do update set rules = excluded.rules`
      await app.deps.flags.refresh()
    },
    async allow(who, more = {}) {
      const state = (await app.call(who, 'GET', '/api/v1/me/push')).body
      const browser = fake.browser(state.publicKey)
      const { timeZone = 'Europe/Berlin', kind = 'phone', system = 'android', browser: name = 'chrome', before } = more
      const res = await app.call(who, 'POST', '/api/v1/me/push/devices', { publicKey: state.publicKey, subscription: browser.subscription, kind, system, browser: name, timeZone, ...(before && { before }) })
      if (res.status !== 200) throw new Error(`answered ${res.status} ${res.text}`)
      return { browser, device: res.body.device }
    },
    async settings(who, more) {
      const res = await app.call(who, 'PUT', '/api/v1/me/push/settings', { quiet: false, quietFrom: 1140, quietTo: 450, quietWeekend: false, timeZone: 'Africa/Lagos', shows: 'line', ...more })
      if (res.status !== 200) throw new Error(`answered ${res.status} ${res.text}`)
    },
    async workspace(owner, editors = []) {
      const id = Bun.randomUUIDv7()
      await w.t.db.withOrg(A, async (tx) => {
        await insertWorkspace(tx, { id, name: `box-${++n}`, ownerUserId: owner.userId, kind: 'interactive', specProjectId: null, resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC', provider: 'fake', repositoryIds: [], ownerAccess: true, desiredReason: 'created', at: new Date(clock.now) })
        for (const e of editors) await tx.sql`insert into workspace_access (workspace_id, org_id, user_id, role, added_by) values (${id}, ${A}, ${e.userId}, 'editor', ${owner.userId})`
      })
      return id
    },
    async threadSays(workspaceId, type, threadId, title = 'Fix the voucher') {
      const event = { id: Bun.randomUUIDv7(), type, at: new Date(clock.now).toISOString(), threadId, projectSlug: 'shop', userId: null, ...(type === 'thread.wait_over' ? {} : { title }), data: {} }
      await w.t.db.withOrg(A, (tx) => (type === 'thread.wait_over' ? pushRunnerSink(app.deps.push.queue) : notificationRunnerSink(app.deps.notifier))(event as never, { orgId: A, workspaceId, runnerInstanceId: 'r-1', tx }))
    },
    async notify(input, orgId = A) {
      await w.t.db.withOrg(orgId, (tx) => app.deps.notifier.notify(tx, { ...input, orgId } as NotifyInput<NotificationType>))
    },
    async after(ms) {
      clock.now += ms
      await run()
    },
    messages: async (who) => (await w.t.admin`select type, status, why, group_key as "group" from push_messages where user_id = ${who.userId} order by id`) as never,
    async close() {
      if (process.env.PUSH_TEST_LOG) console.info(app.logs().filter((l) => l.level === 'error' || l.level === 'warn').map((l) => JSON.stringify(l)).join('\n'))
      await w.close()
      await fake.close()
      if (fake.problems.length > 0) throw new Error(`the push service refused: ${fake.problems.join('; ')}`)
    },
  }
  await world.flag(true)
  return world
}
