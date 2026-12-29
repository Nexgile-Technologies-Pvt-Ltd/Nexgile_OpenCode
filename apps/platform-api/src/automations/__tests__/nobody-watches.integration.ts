/**
 * QAL-1 on PostgreSQL: an automation works alone, and nobody looks at its page.
 *
 * - It fails: whoever made it and whoever it runs as hear of the first failure of a row that no person started, once a day at most; the fifth
 *   pauses it. Not of a run that a person started by hand, nor twice of a thread that failed.
 * - Its month or its day is used up: they hear of it once a month, with the day it goes on.
 * - Its agent asks first: the person it runs as hears of it once for each answer, and on the last day the project's Owners and Admins too. The
 *   email goes out ten minutes later, and not when nothing waits any more.
 * - It pauses itself: told, unless it was off, and in the project's history. Also when the account of the person it runs as is deleted.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { shareAiConnection } from '../../../test/helpers/ai-connection.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { createEmailSender } from '../../notifications/email/sender.ts'
import { MemoryEmailProvider } from '../../notifications/email/providers/memory.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { runWatchdogJob } from '../actions/run.ts'
import { automationsPersonLeft } from '../privacy.ts'
import { automationsEnvOf } from '../routes.ts'
import { endRun, setEnabled, startRun, type RunTrigger } from '../service.ts'
import { readAutomation, type RunEnd } from '../store.ts'

setDefaultTimeout(90_000)

const DAY = 86_400_000
let w: OrgsWorld
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer', Person>
let keys = 0

const org = () => `/api/v1/orgs/${A}`
const env = () => ({ ...automationsEnvOf(w.deps), log: w.deps.logger })

/** A private project of A with a person of each role; `outside` is a member of the organisation without a role on it. */
async function project(): Promise<string> {
  const key = `NW${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Alone ${key}`, key, description: 'QAL-1', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.admin.userId, 'admin')
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.commenter.userId, 'commenter')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
}


/** An automation that `admin` made and that runs as `editor`. */
async function automation(projectId: string, body: Record<string, unknown> = {}): Promise<string> {
  const a = await w.call(P.admin, 'POST', `${org()}/spec-projects/${projectId}/automations`, {
    name: `Alone ${++keys}`, trigger: { type: 'schedule', cron: '0 6 * * 1', timezone: 'UTC' }, action: { type: 'agent_prompt', instructions: 'Look at what changed.', tools: {} }, ...body,
  })
  if (a.status !== 201) throw new Error(`create answered ${a.status} ${a.text}`)
  await w.t.admin`update automations set run_as_user_id = ${P.editor.userId} where id = ${a.body.automation.id}`
  return a.body.automation.id
}

/** What fires an automation, as its trigger's job does (or a person, with `requestedBy`). */
const fire = (automationId: string, more: Partial<RunTrigger> = {}) =>
  w.t.db.withOrg(A, async (tx) => (await startRun(tx, env(), (await readAutomation(tx, automationId, { forUpdate: true }))!, { summary: { type: 'schedule' }, chainDepth: 0, ...more })).run)
const end = (run: { id: string; automationId: string }, how: RunEnd) => w.t.db.withOrg(A, (tx) => endRun(tx, env(), run, how))
const fails = async (automationId: string, more: Partial<RunTrigger> = {}, errorCode = 'turn_failed') => {
  const run = await fire(automationId, more)
  expect(run.status).toBe('queued')
  await end(run, { status: 'failed', errorCode })
  return run
}
const works = async (automationId: string) => end(await fire(automationId), { status: 'succeeded' })

/** Who was told what about an automation, in the order it came: `[type, reason or kind, names]`. */
async function told(automationId: string): Promise<Array<[string, string, string[]]>> {
  const rows = [...(await w.t.admin`select type, user_id, payload, created_at from notifications where payload ->> 'automationId' = ${automationId} order by created_at, id`)] as Array<{ type: string; user_id: string; payload: Record<string, any> }>
  const out: Array<[string, string, string[]]> = []
  const seen = new Map<string, string[]>()
  for (const r of rows) {
    const what = r.payload.reason ?? r.payload.kind
    const key = `${r.type} ${what} ${r.payload.runId ?? ''} ${r.payload.count ?? ''}`
    const name = Object.entries(P).find(([, p]) => p.userId === r.user_id)?.[0] ?? 'somebody else'
    if (!seen.has(key)) {
      seen.set(key, [])
      out.push([r.type.replace('automations.', ''), what, seen.get(key)!])
    }
    seen.get(key)!.push(name)
  }
  for (const [, , names] of out) names.sort()
  return out
}
const payloads = async (automationId: string) => [...(await w.t.admin`select distinct payload from notifications where payload ->> 'automationId' = ${automationId}`)].map((r) => (r as { payload: Record<string, any> }).payload)

beforeAll(async () => {
  w = await orgsWorld()
  // the 20th of the next month, 10:00: the days around it are of the same month
  const today = new Date()
  w.clock.now = Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 20, 10)
  const c = await twoOrgs(w, 'nw')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  const commenter = await w.signIn(`commenter-nw-${Date.now().toString(36)}@acme.test`)
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${commenter.userId}, 'editor') on conflict do nothing`
  P.commenter = commenter
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  await shareAiConnection(w, P.owner, A)
})
afterAll(async () => {
  await w?.close()
})

describe('it fails', () => {
  test('the first failure of a row is told to whoever made it and to whoever it runs as; the next three are not; the fifth pauses it', async () => {
    const id = await automation(await project())
    const first = await fails(id)
    expect(await told(id)).toEqual([['needs_look', 'failed', ['admin', 'editor']]])
    expect((await payloads(id))[0]).toMatchObject({ runId: first.id, reason: 'failed', date: null })
    // a week lies between the runs of a weekly one: still the same row
    for (let i = 0; i < 3; i++) {
      w.clock.now += DAY
      await fails(id)
    }
    expect(await told(id)).toHaveLength(1)
    w.clock.now += DAY
    await fails(id)
    expect((await told(id)).slice(1)).toEqual([['paused', 'failing', ['admin', 'editor', 'owner']]])
    // turned on again, a new row begins
    await w.t.db.withOrg(A, (tx) => setEnabled(tx, env(), P.admin.userId, id, true))
    w.clock.now += DAY
    const again = await fails(id)
    expect((await told(id)).slice(2)).toEqual([['needs_look', 'failed', ['admin', 'editor']]])
    expect((await payloads(id)).map((p) => p.runId)).toContain(again.id)
  })

  test('one that fails now and then is told once a day at most', async () => {
    const id = await automation(await project(), { restrictions: { maxCostUsdPerRun: 1, maxRunsPerDay: 50 } })
    await fails(id)
    await works(id)
    await fails(id)
    await works(id)
    expect(await told(id)).toHaveLength(1)
    w.clock.now += DAY
    await fails(id)
    expect(await told(id)).toHaveLength(2)
  })

  test('whoever started a run by hand, or tests it, looks at it: nobody is told, and the first one after it that nobody watches is', async () => {
    const id = await automation(await project())
    await fails(id, { requestedBy: P.editor.userId, summary: { type: 'manual' } })
    await fails(id, { requestedBy: P.editor.userId, test: true })
    expect(await told(id)).toEqual([])
    await fails(id)
    expect(await told(id)).toEqual([['needs_look', 'failed', ['admin', 'editor']]])
    await fails(id)
    expect(await told(id)).toHaveLength(1)
  })

  test('a run that was refused counts as one that failed: the person it runs as may only read', async () => {
    const p = await project()
    const id = await automation(p, { action: { type: 'cloud_task', prompt: 'Tidy the backlog.' } })
    await w.t.admin`update spec_project_members set role = 'viewer' where project_id = ${p} and user_id = ${P.editor.userId}`
    const run = await fire(id)
    expect([run.status, run.skippedReason]).toEqual(['skipped', 'not_permitted'])
    expect(await told(id)).toEqual([['needs_look', 'failed', ['admin', 'editor']]])
  })

  test('a thread that failed is told to the person it runs as already: only whoever made it hears it from here', async () => {
    const id = await automation(await project())
    await fails(id, {}, 'thread_failed')
    expect(await told(id)).toEqual([['needs_look', 'failed', ['admin']]])
    const own = await automation(await project())
    await w.t.admin`update automations set run_as_user_id = created_by where id = ${own}`
    await fails(own, {}, 'thread_failed')
    expect(await told(own)).toEqual([])
  })

  test('whoever made it has left the project, and whoever it runs as too: its Owners and Admins hear of it; one that was canceled is no failure', async () => {
    const p = await project()
    const id = await automation(p)
    await w.t.admin`update automations set created_by = ${P.commenter.userId} where id = ${id}`
    await w.t.admin`delete from spec_project_members where project_id = ${p} and user_id = ${P.commenter.userId}`
    await fails(id)
    expect(await told(id)).toEqual([['needs_look', 'failed', ['editor']]])
    const run = await fire(id)
    await end(run, { status: 'canceled', errorCode: 'org_paused' })
    expect(await told(id)).toHaveLength(1)
    // nobody of the two is there when the run ends: the project is closed to the one, the other lost it while it ran
    const second = await automation(p)
    await w.t.admin`update automations set created_by = ${P.commenter.userId} where id = ${second}`
    const last = await fire(second)
    await w.t.admin`delete from spec_project_members where project_id = ${p} and user_id = ${P.editor.userId}`
    await end(last, { status: 'failed', errorCode: 'run_as_no_access' })
    expect(await told(second)).toEqual([['needs_look', 'failed', ['admin', 'owner']]])
  })
})

describe('its limit is used up', () => {
  test('of the month: told once, with the day it goes on; not when a person presses Run now; and again the next month', async () => {
    const id = await automation(await project(), { restrictions: { maxCostUsdPerRun: 1, maxCostUsdPerMonth: 1, maxRunsPerDay: 50 } })
    await end(await fire(id), { status: 'succeeded', costUsd: 0.99 })
    expect((await fire(id, { requestedBy: P.editor.userId, summary: { type: 'manual' } })).skippedReason).toBe('month_limit')
    expect(await told(id)).toEqual([])
    const run = await fire(id)
    expect(run.skippedReason).toBe('month_limit')
    expect(await told(id)).toEqual([['needs_look', 'month_limit', ['admin', 'editor']]])
    const now = new Date(w.clock.now)
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10)
    expect((await payloads(id))[0]).toMatchObject({ runId: run.id, date: next })
    for (let i = 0; i < 3; i++) await fire(id)
    expect(await told(id)).toHaveLength(1)
    const before = w.clock.now
    try {
      w.clock.now = Date.parse(`${next}T06:00:00Z`)
      await end(await fire(id), { status: 'succeeded', costUsd: 0.99 })
      expect(await told(id)).toHaveLength(1)
      await fire(id)
      expect(await told(id)).toHaveLength(2)
    } finally {
      w.clock.now = before
    }
  })

  test('of the day: told once a month, however often it happens, with the next day', async () => {
    const id = await automation(await project(), { restrictions: { maxCostUsdPerRun: 1, maxRunsPerDay: 1 } })
    await works(id)
    expect((await fire(id)).skippedReason).toBe('daily_limit')
    expect(await told(id)).toEqual([['needs_look', 'day_limit', ['admin', 'editor']]])
    expect((await payloads(id))[0]).toMatchObject({ date: new Date(w.clock.now + DAY).toISOString().slice(0, 10) })
    w.clock.now += DAY
    await works(id)
    expect((await fire(id)).skippedReason).toBe('daily_limit')
    expect(await told(id)).toHaveLength(1)
  })
})

describe('its agent asks first', () => {
  /** A run that waits with calls of one answer. */
  async function waits(automationId: string, count = 2): Promise<{ id: string; messageId: string }> {
    const run = await fire(automationId)
    const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await w.t.admin`update automation_runs set status = 'waiting', started_at = created_at, thread_ref = ${JSON.stringify({ agentChatId: chatId, agentChatMessageId: messageId })}::text::jsonb where id = ${run.id}`
    for (let i = 0; i < count; i++) {
      await w.t.admin`
        insert into automation_pending_calls (id, org_id, run_id, chat_id, message_id, tool, arguments, status, created_at, expires_at)
        values (${Bun.randomUUIDv7()}, ${A}, ${run.id}, ${chatId}, ${messageId}, 'add_comment', '{}'::jsonb, 'pending', ${new Date(w.clock.now)}, ${new Date(w.clock.now + 7 * DAY)})`
    }
    return { id: run.id, messageId }
  }
  const look = (runId: string) => runWatchdogJob({ ...env(), db: w.t.db, actions: {} as never }, A, runId)

  test('the person it runs as hears of it once; on the last day the Owners and Admins do too; then the run is canceled', async () => {
    const id = await automation(await project())
    const run = await waits(id)
    const from = w.clock.now
    for (let i = 0; i < 3; i++) expect(await look(run.id)).toBe('approval')
    expect(await told(id)).toEqual([['run_waits', 'first', ['editor']]])
    expect((await payloads(id))[0]).toMatchObject({ runId: run.id, kind: 'first', count: 2, date: new Date(from + 7 * DAY).toISOString().slice(0, 10) })
    try {
      w.clock.now = from + 5 * DAY
      await look(run.id)
      expect(await told(id)).toHaveLength(1)
      w.clock.now = from + 6 * DAY + 60_000
      await look(run.id)
      await look(run.id)
      expect((await told(id)).slice(1)).toEqual([['run_waits', 'last_day', ['admin', 'editor', 'owner']]])
      w.clock.now = from + 7 * DAY + 1000
      expect(await look(run.id)).toBe('canceled')
      expect(await told(id)).toHaveLength(2)
    } finally {
      w.clock.now = from
    }
  })

  test('the person it runs as has lost the project: its Owners and Admins, who may decide, hear of it at once', async () => {
    const p = await project()
    const id = await automation(p)
    const run = await waits(id, 1)
    await w.t.admin`delete from spec_project_members where project_id = ${p} and user_id = ${P.editor.userId}`
    await look(run.id)
    expect(await told(id)).toEqual([['run_waits', 'first', ['admin', 'owner']]])
  })

  test('the email goes out ten minutes later, and not when everything was decided by then', async () => {
    const mailbox = new MemoryEmailProvider()
    const send = () =>
      createEmailSender({
        db: w.t.db, provider: mailbox, authorizer: w.deps.authorizer, decryptForOrg: (tx, x, v) => w.deps.keys.decryptForOrg(tx, x, v), auditSink: w.deps.auditSink, log: w.deps.logger,
        from: 'Nexgile <no-reply@nexgile.test>', replyTo: null, publicUrl: w.config.publicUrl, maxPerMinute: 6000, now: () => new Date(w.clock.now),
      }).run()
    const outcome = async (runId: string) =>
      [...(await w.t.admin`select o.status, o.last_error as reason from email_outbox o join notifications n on n.id = any(o.notification_ids) where n.payload ->> 'runId' = ${runId}`)].map((r) => `${(r as any).status} ${(r as any).reason ?? ''}`.trim())
    await w.t.admin`update email_outbox set status = 'cancelled' where status = 'pending'`
    const [decided, open] = [await waits(await automation(await project()), 1), await waits(await automation(await project()), 2)]
    await look(decided.id)
    await look(open.id)
    await send()
    expect([await outcome(decided.id), await outcome(open.id)]).toEqual([['pending'], ['pending']])
    await w.t.admin`update automation_pending_calls set status = 'rejected', decided_at = now() where run_id = ${decided.id}`
    const from = w.clock.now
    try {
      w.clock.now = from + 11 * 60_000
      await w.t.admin`update email_outbox set created_at = ${new Date(from)} where status = 'pending'`
      for (let i = 0; i < 3; i++) await send()
    } finally {
      w.clock.now = from
    }
    expect([await outcome(decided.id), await outcome(open.id)]).toEqual([['cancelled nothing_waits'], ['sent']])
    const mine = mailbox.messages.filter((m) => m.text.includes(open.id))
    expect(mine).toHaveLength(1)
    expect(mine[0]!.text).toContain('wants to do 2 things that it must ask about first')
  })
})

describe('it pauses itself', () => {
  const history = async (projectId: string) => {
    // the days that went by have ended the sign-in of whoever did nothing in them
    const a = await w.call(await w.signIn(P.viewer.email), 'GET', `${org()}/spec-projects/${projectId}/activity?limit=50`)
    if (a.status !== 200) throw new Error(`the history answered ${a.status} ${a.text}`)
    return (a.body.items as Array<{ verb: string; actorUserId: string | null; about: { name: string } }>).filter((i) => i.verb === 'specs.automation.paused_itself')
  }

  test('the project\'s history says so; one that was off is paused without telling anybody', async () => {
    const p = await project()
    const id = await automation(p)
    await w.t.admin`update automations set failure_streak = 4 where id = ${id}`
    await fails(id)
    expect(await told(id)).toEqual([['paused', 'failing', ['admin', 'editor', 'owner']]])
    const [line, ...more] = await history(p)
    expect([line!.actorUserId, line!.about.name.startsWith('Alone '), more.length]).toEqual([null, true, 0])
    const off = await automation(p)
    await w.t.db.withOrg(A, (tx) => setEnabled(tx, env(), P.admin.userId, off, false))
    await w.t.admin`delete from spec_project_members where project_id = ${p} and user_id = ${P.editor.userId}`
    const run = await fire(off, { requestedBy: P.admin.userId, summary: { type: 'manual' } })
    expect(run.skippedReason).toBe('run_as_no_access')
    expect(await told(off)).toEqual([])
    expect(await history(p)).toHaveLength(2)
  })

  test('the account of the person it runs as is deleted: whoever made it and the Owners and Admins are told, and that person is not', async () => {
    const p = await project()
    const leaver = await w.signIn(`leaver-nw-${Date.now().toString(36)}@acme.test`)
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${leaver.userId}, 'editor') on conflict do nothing`
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p, leaver.userId, 'admin'), { userId: P.owner.userId })
    const id = await automation(p)
    await w.t.admin`update automations set run_as_user_id = ${leaver.userId}, created_by = ${P.commenter.userId} where id = ${id}`
    expect(await automationsPersonLeft(w.t.db, env(), leaver.userId)).toEqual({ paused: 1, requestsWithdrawn: 0 })
    expect(await told(id)).toEqual([['paused', 'run_as_left', ['admin', 'commenter', 'owner']]])
    expect(await automationsPersonLeft(w.t.db, env(), leaver.userId)).toEqual({ paused: 0, requestsWithdrawn: 0 })
    expect(await told(id)).toHaveLength(1)
  })
})
