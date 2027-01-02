/**
 * FDB-3 on PostgreSQL (#1925): a theme that is live, the one message to each of the people who wrote, and a theme that comes
 * back. The routes run in real apps of the test world; the jobs (`feedback.theme_verdict` that looks at a theme,
 * `feedback.tell_by_itself`, `feedback.forget_emails`) are claimed from the `jobs` table and run as the worker runs them; the
 * emails go through the real outbox and sender to a mail server in memory.
 *
 * - Live: by a release that has all of the work, and by a person's word; not by a merge, not by a release that is still to come.
 * - Who: outsiders who agreed, members in Nexgile, tickets for a person to answer; each once, however often they wrote, also
 *   when the theme is live twice, is joined with another, or two people press at once.
 * - Came back: on the version that has the fix or a newer one, never on an older one; told once, with both versions.
 * - The mail server refuses; the person says no more; an address is gone after 90 days, and stands in no log.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue, type OrgTx } from '@nexgile/db'
import { FeedbackAnswer, FeedbackFormSettings, ForgottenSender, ThemeAnswer, ThemeList, ThemeReports, type ThemeDetail } from '@nexgile/platform-client'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { authHeaders } from '../../../test/helpers/sign-in.ts'
import { JobRegistry, type JobContext } from '../../jobs/registry.ts'
import { setClosed } from '../../modules/installation/gate.ts'
import { EmailPermanentError, EmailTransientError } from '../../notifications/email/provider.ts'
import { MemoryEmailProvider } from '../../notifications/email/providers/memory.ts'
import { createEmailSender, type EmailSenderOptions } from '../../notifications/email/sender.ts'
import { recordEmailEvent } from '../../notifications/email/suppressions.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../specs/activity.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { mergeThemes } from '../agent-changes.ts'
import { registerTellByItselfJob, TELL_JOB, TOLD_FLAG } from '../live.ts'
import { eraseFeedbackSubmitter, feedbackOrgPart, feedbackPersonalPart } from '../privacy.ts'
import { createFeedbackItem, formIntake, memberIntake, type FeedbackEnv } from '../service.ts'
import { FORGET_EMAILS_JOB, forgetToldAddresses, registerForgetEmailsJob } from '../told.ts'
import { THEME_VERDICT_JOB } from '../verdict-queue.ts'
import { registerThemeVerdictJob, startThemeVerdicts, VERDICTS_SUBSCRIBER, verdictEnvOf, type VerdictEnv } from '../verdict-work.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
const MINUTE = 60_000

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
let queue: JobQueue
let sctx: SpecsContext
let fenv: FeedbackEnv
let verdictEnv: VerdictEnv
let stop: () => void
let A = ''
const registry = new JobRegistry()
const provider = new MemoryEmailProvider()
const apps: WorldApp[] = []
const P = {} as Record<'owner' | 'admin' | 'editor' | 'second' | 'viewer' | 'mia' | 'outsider' | 'gus', Person>
const flags: Record<string, boolean> = {}
/** Addresses and names of people outside: in no log line, no audit row, no activity, no job and no notification. */
const secretTexts: string[] = []
const kept = (text: string) => (secretTexts.push(text), text)

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'fdb3')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.gus = c.members.B.editor
  P.second = await w.signIn(uniqueEmail('second', 'a.test'))
  await addMember(w, A, P.second, 'editor')
  P.mia = await w.signIn(uniqueEmail('mia', 'a.test'))
  await addMember(w, A, P.mia, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000 }, now: () => w.clock.now }
  fenv = { audit: w.deps.auditSink, now: () => w.clock.now }
  verdictEnv = { ...verdictEnvOf(w.deps), flagEnabled: (key) => isOn(key) }
  stop = startThemeVerdicts(verdictEnv)
  registerSpecsActivityJobs(registry)
  registerThemeVerdictJob(registry, () => verdictEnv)
  registerTellByItselfJob(registry, () => verdictEnv)
  registerForgetEmailsJob(registry)
  queue = createJobQueue(w.t.db)
}, 120_000)

/** The agent stays out of it. */
const isOn = (key: string): boolean => flags[key] ?? key !== 'specs.feedback_agent'

beforeEach(async () => {
  await sameSessions()
  const isEnabled = (key: string, ctx?: unknown): boolean => (key in flags ? isOn(key) : w.deps.flags.isEnabled(key as never, ctx as never))
  // the same key as the sender's: each app of the tests makes its own
  api = w.app({ config: { notifications: w.config.notifications }, deps: { flags: Object.assign(Object.create(w.deps.flags), { isEnabled }) } })
  apps.push(api)
  provider.clear()
})

afterEach(async () => {
  for (const key of Object.keys(flags)) delete flags[key]
  await w.t.admin`update jobs set status = 'done', finished_at = now() where status in ('queued', 'failed')`
  await w.t.admin`delete from email_outbox`
  await w.t.admin`delete from email_suppressions`
})

afterAll(async () => {
  stop?.()
  const logs = [...(w?.lines ?? []), ...apps.flatMap((a) => a.lines)].join('\n')
  const texts = async (rows: Promise<unknown>) => ((await rows) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const audit = await texts(w.t.admin`select details::text as t from audit_events`)
  const activity = await texts(w.t.admin`select data::text as t from spec_activity where object_type in ('feedback_item', 'feedback_theme')`)
  const payloads = await texts(w.t.admin`select payload::text as t from jobs`)
  const notices = await texts(w.t.admin`select payload::text as t from notifications`)
  const told = await texts(w.t.admin`select row_to_json(t)::text as t from feedback_told t union all select row_to_json(l)::text from feedback_theme_lives l`)
  const leaks = secretTexts.filter((s) => [logs, audit, activity, payloads, notices, told].some((text) => text.toLowerCase().includes(s.toLowerCase())))
  await w?.close()
  expect(leaks).toEqual([])
}, 60_000)

// ── helpers ─────────────────────────────────────────────────────────────────

const org = (orgId = A) => `/api/v1/orgs/${orgId}`
const call = (who: Person | null, method: string, path: string, body?: unknown, headers?: Record<string, string>) => api.call(who, method, path, body, headers)
async function ok(answerOf: Promise<Answer>, status = 200): Promise<Answer> {
  const res = await answerOf
  expect(res.status, res.status >= 500 ? `${res.text} ${api.lines.filter((l) => l.includes('"error"')).slice(-2).join(' ')}` : res.text).toBe(status)
  return res
}

let signedInAt = 0
async function sameSessions(): Promise<void> {
  signedInAt ||= w.clock.now
  if (w.clock.now - signedInAt < 2 * DAY) return
  signedInAt = w.clock.now
  for (const role of Object.keys(P) as Array<keyof typeof P>) P[role] = await w.signIn(P[role].email)
}

const inOrg = <T>(fn: (tx: OrgTx) => Promise<T>, orgId = A, who = P.owner): Promise<T> => w.t.db.withOrg(orgId, fn, { userId: who.userId })

let keys = 0
interface Project {
  id: string
  key: string
}
async function project(orgId = A): Promise<Project> {
  const owner = orgId === A ? P.owner : P.outsider
  const key = `LV${String.fromCharCode(65 + (keys % 26))}${String.fromCharCode(65 + (Math.floor(keys / 26) % 26))}`
  keys++
  const id = await inOrg(async (tx) => {
    const actor = { userId: owner.userId, source: 'person' as const }
    const p = await createProject(tx, sctx, actor, { name: `Live ${key}`, key, description: 'FDB-3', visibility: 'private' })
    if (orgId === A) {
      for (const who of [P.editor, P.second, P.mia]) await putMember(tx, sctx, actor, p.id, who.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
    }
    return p.id
  }, orgId, owner)
  return { id, key }
}

const theme = async (p: Project, title: string, extra: Record<string, unknown> = {}): Promise<{ id: string; key: string }> => {
  const made = (await ok(call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/themes`, { title }), 201)).body.theme
  if (Object.keys(extra).length > 0) await ok(call(P.editor, 'PATCH', `${org()}/themes/${made.id}`, extra))
  return made
}

let people = 0
/** Somebody outside, with an address of their own. */
const somebody = (name = 'zelda') => kept(`${name}.${++people}.${Date.now().toString(36)}@shop.test`)

interface Sent {
  email?: string
  agreed?: boolean
  version?: string
  title?: string
}
/** A report in the theme from somebody outside. */
async function report(p: Project, themeId: string | null, o: Sent = {}): Promise<{ id: string; key: string }> {
  const row = await inOrg((tx) =>
    createFeedbackItem(tx, fenv, formIntake(null, { name: kept('Zelda Quartermain'), ...(o.email ? { email: o.email } : {}), ...(o.agreed === undefined ? {} : { agreed: o.agreed }) }, w.clock.now), p.id, {
      title: o.title ?? 'The basket is empty',
      body: 'I filled my basket and it was empty.',
      metadata: o.version ? { version: o.version } : {},
    }),
  )
  if (themeId) await triage(row.id, { themeId })
  return { id: row.id, key: `FB-${row.number}` }
}
async function memberReport(p: Project, themeId: string, who: Person): Promise<{ id: string }> {
  const row = await inOrg((tx) => createFeedbackItem(tx, fenv, memberIntake(who.userId), p.id, { title: 'Mine is empty too', body: 'My basket is empty.' }))
  await triage(row.id, { themeId })
  return { id: row.id }
}
async function triage(itemId: string, patch: Record<string, unknown>, who = P.editor): Promise<void> {
  const fresh = await ok(call(who, 'GET', `${org()}/feedback/${itemId}`))
  await ok(call(who, 'PATCH', `${org()}/feedback/${itemId}`, { ...patch, updatedAt: fresh.body.item.updatedAt }))
}

async function work(p: Project, title: string, extra: Record<string, unknown> = {}): Promise<{ id: string; key: string }> {
  const res = await ok(call(P.editor, 'POST', `${org()}/spec-projects/${p.id}/work-items`, { title, ...extra }), 201)
  return res.body.item ?? res.body
}
async function move(key: string, status: string): Promise<void> {
  const res = await ok(call(P.editor, 'GET', `${org()}/work-items/${key}`))
  await ok(call(P.editor, 'PATCH', `${org()}/work-items/${key}`, { status, version: (res.body.item ?? res.body).version }))
}
const link = async (themeId: string, toId: string): Promise<void> => void (await ok(call(P.editor, 'POST', `${org()}/feedback-links`, { fromKind: 'theme', fromId: themeId, toKind: 'work_item', toId }), 201))
/** A frozen release. It takes the database's time, which stands still while the test's clock moves: it gets the clock's. */
async function release(p: Project, name: string, extra: Record<string, unknown> = {}): Promise<string> {
  const id = (await ok(call(P.owner, 'POST', `${org()}/spec-projects/${p.id}/releases`, { name, kind: 'release', freeze: true, ...extra }), 201)).body.release.id as string
  await w.t.admin`update spec_releases set frozen_at = ${new Date(w.clock.now)} where id = ${id}`
  return id
}

async function runQueued(kind: string): Promise<number> {
  const def = registry.get(kind)!
  let n = 0
  for (;;) {
    const jobs = await queue.claim('test-worker', [kind], 100, 60)
    if (jobs.length === 0) return n
    for (const job of jobs) {
      const ctx: JobContext = { jobId: job.id, kind, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: w.deps.logger, signal: new AbortController().signal, db: w.t.db, queue, now: () => new Date(w.clock.now) }
      await def.handler(job.payload, ctx)
      await queue.complete(job.id, 'test-worker')
      n++
    }
  }
}
const due = (kind: string) => w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = ${kind} and status = 'queued' and run_at <= ${new Date(w.clock.now)}`

/** The worker for `ms`: what changed is heard, and the looks and messages that are due by then run. */
async function after(ms = MINUTE): Promise<void> {
  w.clock.now += Math.max(0, ms - 20_000)
  await runQueued(specsActivityJobKind(VERDICTS_SUBSCRIBER))
  w.clock.now += 20_000
  for (const kind of [THEME_VERDICT_JOB, TELL_JOB]) {
    await due(kind)
    await runQueued(kind)
  }
}

function sender(o: Partial<EmailSenderOptions> = {}) {
  return createEmailSender({
    db: w.t.db,
    provider,
    authorizer: w.deps.authorizer,
    decryptForOrg: (tx, ctx, v) => w.deps.keys.decryptForOrg(tx, ctx, v),
    auditSink: w.deps.auditSink,
    log: w.deps.logger,
    from: 'Nexgile <no-reply@nexgile.example>',
    replyTo: null,
    publicUrl: 'https://app.nexgile.example',
    maxPerMinute: 10_000,
    now: () => new Date(w.clock.now),
    unsubscribeKey: w.config.notifications.unsubscribeKey,
    tellsPeople: () => isOn(TOLD_FLAG),
    ...o,
  })
}
/** The emails that are due go out. Answers the addresses of the messages that something is live, sorted. */
async function mail(o: Partial<EmailSenderOptions> = {}): Promise<string[]> {
  const before = provider.messages.length
  await sender(o).run()
  return provider.messages.slice(before).filter((m) => m.headers['X-Nexgile-Notification'] === 'feedback.live').map((m) => m.to).sort()
}

const shown = async (themeId: string, who = P.editor): Promise<ThemeDetail> => ThemeAnswer.parse((await ok(call(who, 'GET', `${org()}/themes/${themeId}`))).body).theme
const live = (themeId: string, body: unknown = {}, who = P.editor, orgId = A) => call(who, 'POST', `${org(orgId)}/themes/${themeId}/live`, body)
const notLive = (themeId: string, who = P.editor, orgId = A) => call(who, 'DELETE', `${org(orgId)}/themes/${themeId}/live`)
const MESSAGE = { subject: 'Fixed: the basket is empty', words: 'You told us that your basket was empty.\n\nIt is fixed since today.' }
/** Send, with what the page shows now, or with what the caller saw. */
async function send(themeId: string, o: { who?: Person; seen?: ThemeDetail; subject?: string; words?: string } = {}) {
  const seen = o.seen ?? (await shown(themeId))
  return call(o.who ?? P.editor, 'POST', `${org()}/themes/${themeId}/live/message`, { live: seen.live.now!.id, toldAt: seen.live.told?.at ?? null, subject: o.subject ?? MESSAGE.subject, words: o.words ?? MESSAGE.words })
}
const noticesOf = async (type: string, who?: Person) =>
  ((await w.t.admin`select user_id::text as "userId", payload from notifications where type = ${type} order by created_at, id`) as Array<{ userId: string; payload: Record<string, unknown> }>).filter((n) => !who || n.userId === who.userId)
const verbs = async (themeId: string) => ((await w.t.admin`select verb, data from spec_activity where object_id = ${themeId} and verb like 'specs.feedback.%live' or object_id = ${themeId} and verb in ('specs.feedback.theme_back', 'specs.feedback.people_told') order by id`) as Array<{ verb: string; data: Record<string, unknown> }>)
const submitterOf = async (itemId: string) => ((await w.t.admin`select submitter from feedback_items where id = ${itemId}`) as Array<{ submitter: Record<string, unknown> }>)[0]!.submitter

/** A theme whose one work item is Done, with these reports; the release comes from the test. */
async function finished(o: { reports?: Sent[]; title?: string } = {}) {
  const p = await project()
  const t = await theme(p, o.title ?? 'The basket is empty', { type: 'bug' })
  const reports = []
  for (const r of o.reports ?? []) reports.push(await report(p, t.id, r))
  const item = await work(p, 'Keep the basket')
  await link(t.id, item.id)
  await move(item.key, 'done')
  w.clock.now += MINUTE
  return { p, t, item, reports }
}

// ── the way of one theme ────────────────────────────────────────────────────

describe('send, fix, release, message, new report, back again', () => {
  test('six senders, four agreed: four messages, each once, also when it is live twice; then it comes back on a newer version, and not on an older one', async () => {
    const p = await project()
    const form = FeedbackFormSettings.parse((await ok(call(P.editor, 'PATCH', `${org()}/spec-projects/${p.id}/feedback-form`, { enabled: true }))).body)
    // through the public form itself: the page says what the address is for, and sends that they left it
    const agreed = [somebody('ada'), somebody('ben'), somebody('cleo'), somebody('dan')]
    const silent = [somebody('eve'), undefined]
    let ip = 0
    for (const [i, email] of [...agreed, ...silent].entries()) {
      const res = await call(null, 'POST', `${org()}/feedback-forms/${form.token}`, { title: `The basket is empty ${i}`, body: 'Empty.', ...(email ? { email } : {}), ...(i < 4 ? { agreed: true } : {}) }, { 'x-test-ip': `10.1.0.${++ip}` })
      expect(res.status, res.text).toBe(201)
    }
    const items = (await w.t.admin`select id::text as id, submitter from feedback_items where project_id = ${p.id} order by number`) as Array<{ id: string; submitter: Record<string, unknown> }>
    expect(items.map((i) => 'agreedAt' in i.submitter)).toEqual([true, true, true, true, false, false])
    const t = await theme(p, 'The basket is empty', { type: 'bug', assigneeId: P.second.userId })
    for (const i of items) await triage(i.id, { themeId: t.id })
    const item = await work(p, 'Keep the basket')
    await link(t.id, item.id)
    await after()
    expect((await shown(t.id)).live).toEqual({ now: null, back: null, told: null, tell: null })

    // Done alone is not live, and nobody is told of it
    await move(item.key, 'done')
    await after()
    expect((await shown(t.id)).live.now).toBeNull()
    w.clock.now += 60 * MINUTE

    await release(p, '4.12')
    const releasedAt = w.clock.now
    await after()
    // the draft is there in less than two minutes after the release
    expect(w.clock.now - releasedAt).toBeLessThan(2 * MINUTE)
    const first = await shown(t.id)
    expect(first).toMatchObject({ status: 'shipped', liveSince: new Date(releasedAt).toISOString(), cameBack: false })
    expect(first.live).toMatchObject({ now: { since: new Date(releasedAt).toISOString(), source: 'release', version: '4.12', by: null }, back: null, told: null, tell: { emails: 4, members: 0, more: 0, silent: 2, tickets: [], goesOutAt: null } })
    const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(releasedAt)
    const [orgRow] = await w.t.admin<{ name: string }[]>`select name from organizations where id = ${A}`
    expect(first.live.tell!.draft).toEqual({ subject: 'Fixed: “The basket is empty”', words: `You told us about this: The basket is empty.\n\nIt has been fixed since ${day}, with version 4.12. Thank you for telling us.\n\n${orgRow!.name}` })
    // the person who looks after the theme hears that a message waits, once, and nobody else
    expect((await noticesOf('specs.theme_live.ready')).filter((n) => n.payload.projectId === p.id)).toEqual([{ userId: P.second.userId, payload: { projectId: p.id, projectKey: p.key, themeKey: t.key, people: 4, byItself: false } }])
    expect(await mail()).toEqual([])

    // a second press of "It is live now", and a second release: nothing begins again
    await ok(live(t.id, { version: '4.12' }))
    await release(p, '4.12.1')
    await after()
    expect((await shown(t.id)).live).toMatchObject({ now: { id: first.live.now!.id, version: '4.12' }, told: null, tell: { emails: 4 } })

    const res = await ok(send(t.id, { who: P.second }))
    expect(res.body.theme.live).toMatchObject({ told: { by: { userId: P.second.userId }, byItself: false, emails: 4, members: 0, waiting: 4, retrying: 0, failed: 0, again: 0, message: MESSAGE }, tell: { emails: 0, members: 0, silent: 2 } })
    expect(await mail()).toEqual([...agreed].sort())
    const m = provider.to(agreed[0]!)[0]!
    expect(m.subject).toBe(MESSAGE.subject)
    expect(m.text).toContain('You told us that your basket was empty.\n\nIt is fixed since today.')
    // why it came, and nothing internal: not the theme, the project, the work item or who sent it
    expect(m.text).toContain(`You get this one email because you wrote to ${c.orgA.name} on `)
    for (const inside of [t.key, p.key, item.key, P.second.email, 'Zelda', 'Live LV']) expect(`${m.subject}\n${m.text}\n${m.html}`).not.toContain(inside)
    expect((await shown(t.id)).live.told).toMatchObject({ emails: 4, waiting: 0, failed: 0 })
    // nothing goes out again, whatever is pressed or released
    expect((await send(t.id)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'nobody' } })
    await release(p, '4.13')
    await after()
    expect(await mail()).toEqual([])
    const sent = provider.messages.filter((x) => x.headers['X-Nexgile-Notification'] === 'feedback.live')
    expect(sent).toHaveLength(4)
    // they know the organisation that they wrote to, and nobody of the name of this product
    expect([...new Set(sent.map((x) => x.from))]).toEqual([`"${orgRow!.name} via Nexgile" <no-reply@nexgile.example>`])

    // a report from the version before: an update solves it, and the theme stays live
    w.clock.now += 2 * DAY
    await sameSessions()
    const old = await report(p, t.id, { version: '4.11.9', email: somebody('fay'), agreed: true })
    await after()
    const stays = await shown(t.id)
    expect(stays.live).toMatchObject({ now: { version: '4.12' }, back: null, tell: { emails: 1 } })
    const said = ThemeReports.parse((await ok(call(P.viewer, 'GET', `${org()}/themes/${t.id}/reports`))).body).items
    expect(said.find((r) => r.id === old.id)).toMatchObject({ from: { version: '4.11.9' }, fixedIn: '4.12' })
    // the ones from before the fix need no such word: it is what they were told
    expect(said.filter((r) => r.fixedIn !== null)).toHaveLength(1)
    expect((await noticesOf('specs.theme_live.back')).filter((n) => n.payload.projectId === p.id)).toEqual([])

    // one on a newer version: it came back, and the person who looks after it is told once, with both versions
    const again = await report(p, t.id, { version: '4.13', title: 'Empty again' })
    await after()
    const back = await shown(t.id)
    expect(back).toMatchObject({ status: 'open', liveSince: null, cameBack: true, verdict: 'back_again' })
    const inList = async () => ThemeList.parse((await ok(call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/themes`))).body).items.find((x) => x.id === t.id)
    expect(await inList()).toMatchObject({ liveSince: null, cameBack: true })
    expect(back.live).toEqual({
      now: null,
      back: { since: new Date(releasedAt).toISOString(), fixedIn: '4.12', at: expect.any(String), version: '4.13', item: { id: again.id, key: again.key } },
      told: null,
      tell: null,
    })
    await report(p, t.id, { version: '4.13', title: 'Mine too' })
    await after()
    expect((await noticesOf('specs.theme_live.back')).filter((n) => n.payload.projectId === p.id)).toEqual([{ userId: P.second.userId, payload: { projectId: p.id, projectKey: p.key, themeKey: t.key, version: '4.13', fixedIn: '4.12' } }])
    expect((await verbs(t.id)).map((v) => [v.verb.replace('specs.feedback.', ''), v.data.by ?? v.data.emails ?? v.data.reports])).toEqual([
      ['theme_live', 'release'],
      ['people_told', 4],
      ['theme_back', 1],
    ])
    // who was told is not told again when it is fixed a second time; who wrote since then is
    const second = await work(p, 'Keep the basket for good')
    await link(t.id, second.id)
    await move(second.key, 'done')
    w.clock.now += MINUTE
    await release(p, '4.14')
    await after()
    const twice = await shown(t.id)
    expect(twice.live).toMatchObject({ now: { version: '4.14' }, back: null, told: null, tell: { emails: 1, silent: 3 } })
    expect(twice.live.now!.id).not.toBe(first.live.now!.id)
    expect(await inList()).toMatchObject({ liveSince: twice.live.now!.since, cameBack: false })
    await ok(send(t.id))
    expect(await mail()).toHaveLength(1)
  })
})

// ── when it is live ─────────────────────────────────────────────────────────

describe('when a theme is live', () => {
  test('all of its work must be Done and out: a second item, a merge alone or a release that is to come do not say it', async () => {
    const { p, t, item } = await finished({ reports: [{ email: somebody(), agreed: true }] })
    const open = await work(p, 'And on the phone')
    await link(t.id, open.id)
    // planned or open: the status follows both ways
    await ok(call(P.editor, 'PATCH', `${org()}/themes/${t.id}`, { status: 'planned' }))
    await release(p, '1.0')
    await after()
    expect((await shown(t.id)).live.now).toBeNull()
    await move(open.key, 'canceled')
    await after()
    expect(await shown(t.id)).toMatchObject({ status: 'shipped', live: { now: { source: 'release', version: '1.0' } } })
    expect(item.key).toMatch(/^LV/)

    // a release with a day to come is out at the end of that day, and nobody has to press anything then
    const other = await finished({ reports: [{ email: somebody(), agreed: true }] })
    const on = new Date(w.clock.now + 2 * DAY).toISOString().slice(0, 10)
    await release(other.p, '2.0', { date: on })
    await after()
    expect((await shown(other.t.id)).live.now).toBeNull()
    w.clock.now = Date.parse(`${on}T00:00:00Z`) + DAY + 1_000
    await sameSessions()
    await after()
    const seen = await shown(other.t.id)
    expect(seen.live.now).toMatchObject({ source: 'release', version: '2.0' })
    // nobody looks after the theme: the project's Owner is asked
    expect((await noticesOf('specs.theme_live.ready')).filter((n) => n.payload.projectId === other.p.id).map((n) => n.userId)).toEqual([P.owner.userId])
  })

  test('it is not live after all when an item is opened again or the release is deleted: what waits does not go out, and who was told is not told twice', async () => {
    const [ada, ben] = [somebody('ada'), somebody('ben')]
    const { p, t, item } = await finished({ reports: [{ email: ada, agreed: true }] })
    const id = await release(p, '1.0')
    await after()
    await ok(send(t.id))
    expect(await mail()).toEqual([ada])
    await report(p, t.id, { email: ben, agreed: true, version: '0.9' })
    await ok(send(t.id))
    // Ben's email is on its way when somebody finds out that it is not fixed
    await move(item.key, 'in_progress')
    await after()
    expect(await shown(t.id)).toMatchObject({ status: 'open', live: { now: null, back: null, told: null } })
    expect(await mail()).toEqual([])
    expect((await verbs(t.id)).at(-1)).toMatchObject({ verb: 'specs.feedback.theme_not_live', data: { how: 'undone' } })
    // Done again, in the same release: the same theme is live again, and only Ben is still to be told
    await move(item.key, 'done')
    await after()
    await ok(call(P.owner, 'DELETE', `${org()}/spec-releases/${id}`, { reason: 'It never went out.' }))
    await after()
    expect((await shown(t.id)).live.now).toBeNull()
    w.clock.now += MINUTE
    await release(p, '1.1')
    await after()
    const seen = await shown(t.id)
    expect(seen.live).toMatchObject({ now: { version: '1.1' }, tell: { emails: 1 } })
    // in an installation that sends no email nobody outside can be told, and the page does not say that somebody will be (CTL-10)
    setClosed(['mail'])
    try {
      expect((await shown(t.id)).live.tell).toMatchObject({ emails: 0 })
    } finally {
      setClosed([])
    }
    await ok(send(t.id))
    expect(await mail()).toEqual([ben])
  })

  test('without a release a person says it, with a day and a version, and takes it back; the status says the same', async () => {
    const p = await project()
    const [ada, ben] = [somebody('ada'), somebody('ben')]
    const t = await theme(p, 'Pay with a voucher', { type: 'feature_request' })
    await report(p, t.id, { email: ada, agreed: true })
    const marked = await ok(live(t.id, { version: '7.2' }, P.second))
    expect(marked.body.theme).toMatchObject({ status: 'shipped', live: { now: { source: 'person', version: '7.2', by: { userId: P.second.userId } }, tell: { emails: 1, draft: { subject: 'It is there: “Pay with a voucher”' } } } })
    // nobody is asked to read a message that the person who pressed it has before them
    expect((await noticesOf('specs.theme_live.ready', P.second)).filter((n) => n.payload.projectId === p.id)).toEqual([])
    await ok(send(t.id))
    // taken back before the mail server had it: Ada hears nothing
    expect((await ok(notLive(t.id))).body.theme).toMatchObject({ status: 'open', live: { now: null, back: null, told: null } })
    expect(await mail()).toEqual([])
    await ok(notLive(t.id))
    await after()
    expect((await shown(t.id)).live.now).toBeNull()

    // the status Live says the same as the button, and Open takes it back
    await ok(call(P.editor, 'PATCH', `${org()}/themes/${t.id}`, { status: 'shipped' }))
    expect((await shown(t.id)).live).toMatchObject({ now: { source: 'person', version: null }, tell: { emails: 1 } })
    await ok(call(P.editor, 'PATCH', `${org()}/themes/${t.id}`, { status: 'planned' }))
    expect(await shown(t.id)).toMatchObject({ status: 'planned', live: { now: null } })

    // since a day: who wrote after that day and before somebody said it is told as well
    await report(p, t.id, { email: ben, agreed: true })
    const day = new Date(w.clock.now - 3 * DAY).toISOString().slice(0, 10)
    const since = (await ok(live(t.id, { on: day }))).body.theme.live
    expect(since).toMatchObject({ now: { since: `${day}T23:59:59.999Z`, version: null }, tell: { emails: 2 } })
    await after()
    expect((await shown(t.id)).live.now).toMatchObject({ source: 'person' })
    await ok(send(t.id))
    expect(await mail()).toEqual([ada, ben].sort())
    expect((await verbs(t.id)).map((v) => v.data.by ?? v.data.how ?? v.data.emails)).toEqual(['person', 1, 'taken_back', 'person', 'taken_back', 'person', 2])
  })

  test('a day that has begun where the person is, hours before it does in UTC: it is the day that the page says, and who writes in those hours says that it is there again', async () => {
    const { p, t } = await finished({ reports: [{ email: somebody('ada'), agreed: true }] })
    const midnight = (Math.floor(w.clock.now / DAY) + 1) * DAY
    const tomorrow = new Date(midnight).toISOString().slice(0, 10)
    // 15 hours before midnight in UTC the day has begun nowhere
    w.clock.now = midnight - 15 * 60 * MINUTE
    const early = await live(t.id, { on: tomorrow })
    expect([early.status, early.body.error.details[0]]).toMatchObject([400, { path: 'body.on', reason: 'future' }])
    // in the morning in Sydney
    w.clock.now = midnight - 3 * 60 * MINUTE
    const said = (await ok(live(t.id, { on: tomorrow, version: '4.12' }))).body.theme.live
    expect(said).toMatchObject({ now: { since: `${tomorrow}T00:00:00.000Z`, source: 'person', version: '4.12' }, tell: { emails: 1 } })
    await after()
    expect((await shown(t.id)).live.now).toMatchObject({ since: `${tomorrow}T00:00:00.000Z` })
    w.clock.now += 30 * MINUTE
    const again = await report(p, t.id, { version: '4.12', title: 'Empty again' })
    await after()
    expect(await shown(t.id)).toMatchObject({ live: { now: null, back: { since: `${tomorrow}T00:00:00.000Z`, item: { id: again.id } } } })
  })

  test('the draft says that it is fixed, that it is there, or that it is solved: by the type of the theme, by what the agent said, or by the work', async () => {
    const p = await project()
    const subjectOf = async (t: { id: string }) => {
      await report(p, t.id, { email: somebody('ada'), agreed: true })
      return (await ok(live(t.id))).body.theme.live.tell.draft.subject
    }
    const says = async (title: string, type?: string) => subjectOf(await theme(p, title, type ? { type } : {}))
    expect([await says('One', 'bug'), await says('Two', 'feature_request'), await says('Three', 'enhancement'), await says('Four', 'other'), await says('Five')]).toEqual(['Fixed: “One”', 'It is there: “Two”', 'It is there: “Three”', 'Solved: “Four”', 'Solved: “Five”'])
    const worked = async (title: string, type: string) => {
      const t = await theme(p, title)
      await link(t.id, (await work(p, `Work on ${title}`, { type })).id)
      return subjectOf(t)
    }
    expect([await worked('Six', 'bug'), await worked('Seven', 'feature')]).toEqual(['Fixed: “Six”', 'Solved: “Seven”'])
    const agentSaid = async (title: string, verdict: string) => {
      const t = await theme(p, title)
      await w.t.admin`insert into feedback_theme_verdicts (id, org_id, project_id, theme_id, verdict, against, sentence, answer, rests_on, read, facts, links, rests, source, made_at, checked_at)
        values (gen_random_uuid(), ${A}, ${p.id}, ${t.id}, ${verdict}, false, 'So it is.', 'write', '[]', '{}', ${'0'.repeat(64)}, ${'0'.repeat(64)}, ${'0'.repeat(64)}, 'agent', now(), now())`
      return subjectOf(t)
    }
    expect([await agentSaid('Eight', 'new_wish'), await agentSaid('Nine', 'bug'), await agentSaid('Ten', 'known_gap')]).toEqual(['It is there: “Eight”', 'Fixed: “Nine”', 'Solved: “Ten”'])
  })

  test('what a person took back does not come from the same release again; a newer release says it anew', async () => {
    const { p, t } = await finished({ reports: [{ email: somebody(), agreed: true }] })
    await release(p, '3.0')
    await after()
    await ok(notLive(t.id))
    await after()
    await call(P.editor, 'PATCH', `${org()}/themes/${t.id}`, { description: 'Looked at again' })
    await after()
    expect((await shown(t.id)).live.now).toBeNull()
    // the work item is opened, finished and released again
    const more = await work(p, 'The rest of it')
    await link(t.id, more.id)
    await move(more.key, 'done')
    w.clock.now += MINUTE
    await release(p, '3.1')
    await after()
    expect((await shown(t.id)).live.now).toMatchObject({ version: '3.1' })
  })

  test('an archived theme stays archived: nothing says that it is live, and nobody is told', async () => {
    const { p, t } = await finished({ reports: [{ email: somebody(), agreed: true }] })
    await ok(call(P.editor, 'PATCH', `${org()}/themes/${t.id}`, { status: 'archived' }))
    expect((await live(t.id)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'theme_archived' } })
    await release(p, '1.0')
    await after()
    expect(await shown(t.id)).toMatchObject({ status: 'archived', live: { now: null } })
  })
})

// ── who is told ─────────────────────────────────────────────────────────────

describe('who is told, and once', () => {
  test('one message for each person: capital letters, three reports, a member in Nexgile, a ticket for a person; nobody is told whom it does not concern', async () => {
    const { p, t } = await finished()
    const [ada, ben] = [somebody('ada'), somebody('ben')]
    // Ada wrote three times, with her address in capitals once, and agreed only once
    await report(p, t.id, { email: ada, agreed: false })
    await report(p, t.id, { email: ada.toUpperCase(), agreed: true })
    const adas = await report(p, t.id, { email: ada, agreed: true })
    await report(p, t.id, { email: ben })
    // Mia wrote in Nexgile twice, and once from outside with the address of her account; the person who sends it wrote as well
    await memberReport(p, t.id, P.mia)
    await memberReport(p, t.id, P.mia)
    const mias = await report(p, t.id, { email: P.mia.email.toUpperCase(), agreed: true })
    await memberReport(p, t.id, P.editor)
    // a ticket: nobody has an address for it, a person answers it there
    const ticket = await report(p, t.id, {})
    await ok(call(P.editor, 'POST', `${org()}/feedback-links`, { fromKind: 'item', fromId: ticket.id, toKind: 'external', url: 'https://tickets.shop.test/browse/SHOP-7', title: 'SHOP-7: empty basket' }), 201)
    // declined, or of an alarm: no report of the theme
    const declined = await report(p, t.id, { email: somebody('cleo'), agreed: true })
    await triage(declined.id, { status: 'declined' })
    const alarm = await report(p, t.id, { email: somebody('dan'), agreed: true })
    await w.t.admin`update feedback_items set source = 'alarm' where id = ${alarm.id}`
    // somebody who left the organisation, and somebody who may not see the project
    const gone = await w.signIn(uniqueEmail('gone', 'a.test'))
    await addMember(w, A, gone, 'editor')
    await inOrg((tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, gone.userId, 'editor'))
    await memberReport(p, t.id, gone)
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${gone.userId}`

    await release(p, '5.0')
    await after()
    const seen = await shown(t.id)
    expect(seen.live.tell).toMatchObject({ emails: 1, members: 1, more: 0, silent: 2, tickets: [{ item: { id: ticket.id, key: ticket.key }, url: 'https://tickets.shop.test/browse/SHOP-7', title: 'SHOP-7: empty basket' }] })
    // whoever sends it reads who they are, each with their newest report; the day is the one that the email names
    const [{ name: miasName }] = (await w.t.admin<{ name: string }[]>`select display_name as name from users where id = ${P.mia.userId}`) as unknown as [{ name: string }]
    expect(seen.live.tell!.people).toEqual([
      { via: 'email', name: 'Zelda Quartermain', email: ada, wroteAt: expect.any(String), item: adas },
      { via: 'app', name: miasName, email: null, wroteAt: expect.any(String), item: mias },
    ])
    // for somebody else the one who pressed is one of the people
    const seconds = (await shown(t.id, P.second)).live.tell!
    expect(seconds).toMatchObject({ emails: 1, members: 2 })
    expect(seconds.people.map((one) => one.via)).toEqual(['email', 'app', 'app'])
    const sent = await ok(send(t.id))
    expect(sent.body.theme.live.told).toMatchObject({ emails: 1, members: 1, waiting: 1 })
    expect(await mail()).toEqual([ada])
    const inApp = (await noticesOf('specs.feedback.live')).filter((n) => n.payload.projectId === p.id)
    expect(inApp).toEqual([{ userId: P.mia.userId, payload: { projectId: p.id, projectKey: p.key, themeKey: t.key, subject: MESSAGE.subject } }])
    expect(provider.messages.some((m) => m.to.toLowerCase() === P.mia.email.toLowerCase() && m.headers['X-Nexgile-Notification'] === 'feedback.live')).toBe(false)
  })

  test('a report counts for one message only: joined themes, a report that moved, and a second theme with it', async () => {
    const { p, t } = await finished()
    const [ada, ben] = [somebody('ada'), somebody('ben')]
    const a = await report(p, t.id, { email: ada, agreed: true })
    await release(p, '1.0')
    await after()
    await ok(send(t.id))
    expect(await mail()).toEqual([ada])

    // the report moves to another theme that is live as well: Ada heard it already, Ben did not
    const other = await theme(p, 'The basket forgets the voucher')
    await triage(a.id, { themeId: other.id })
    await report(p, other.id, { email: ben, agreed: true })
    await ok(live(other.id))
    expect((await shown(other.id)).live.tell).toMatchObject({ emails: 1, silent: 0 })
    await ok(send(other.id))
    expect(await mail()).toEqual([ben])

    // both themes become one, which becomes live: nobody is left
    const into = await theme(p, 'Everything about the basket')
    await inOrg((tx) => mergeThemes(tx, fenv, { userId: P.editor.userId, userAgent: null }, p.id, into.id, [t.id, other.id], { stale: false }))
    await ok(live(into.id))
    const joined = await shown(into.id)
    expect(joined.live.tell).toMatchObject({ emails: 0, members: 0, silent: 0 })
    expect((await send(into.id)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'nobody' } })
    // Ada writes again about it, from the old version: that is a new report, and she is told of it
    await report(p, into.id, { email: ada, agreed: true })
    await after()
    expect(await mail()).toEqual([])
  })

  test('two people press at once, and one presses twice: one message for each, no error of the server', async () => {
    const addresses = Array.from({ length: 5 }, () => somebody('many'))
    const { p, t } = await finished({ reports: addresses.map((email) => ({ email, agreed: true })) })
    await release(p, '1.0')
    await after()
    const seen = await shown(t.id)
    const answers = await Promise.all([send(t.id, { seen }), send(t.id, { seen }), send(t.id, { seen, who: P.second, words: 'Another text.' }), send(t.id, { seen, who: P.second })])
    expect(answers.every((a) => a.status === 200 || (a.status === 409 && a.body.error.details.reason === 'told_already'))).toBe(true)
    expect(answers.filter((a) => a.status === 200).length).toBeGreaterThanOrEqual(1)
    // whoever came second reads that somebody was faster, or, when it was their own press, what it did
    const by = (await shown(t.id)).live.told!.by!.userId
    expect(answers.map((a, i) => (a.status === 200) === ((i < 2 ? P.editor : P.second).userId === by))).toEqual([true, true, true, true])
    expect(await mail()).toEqual([...addresses].sort())
    const marks = await Promise.all([live(t.id), live(t.id, {}, P.second), notLive(t.id), notLive(t.id, P.second)])
    expect(marks.map((m) => m.status)).toEqual([200, 200, 200, 200])
    expect(await mail()).toEqual([])
    // what the page showed is over: nothing goes out on it
    await ok(notLive(t.id))
    expect((await send(t.id, { seen })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'not_live' } })
  })

  test('three emails a day for one address, whatever teams of the organisation send; the fourth waits', async () => {
    const ada = somebody('ada')
    for (let i = 0; i < 4; i++) {
      const { t } = await finished({ reports: [{ email: ada, agreed: true }] })
      await ok(live(t.id))
      await ok(send(t.id))
    }
    expect(await mail()).toEqual([ada, ada, ada])
    w.clock.now += 23 * 60 * MINUTE
    expect(await mail()).toEqual([])
    w.clock.now += 2 * 60 * MINUTE
    expect(await mail()).toEqual([ada])
  })
})

// ── the mail server ─────────────────────────────────────────────────────────

describe('what becomes of an email', () => {
  test('refused for a while: shown, tried again, sent once', async () => {
    const [ada, ben] = [somebody('ada'), somebody('ben')]
    const { t } = await finished({ reports: [{ email: ada, agreed: true }, { email: ben, agreed: true }] })
    await ok(live(t.id))
    await ok(send(t.id))
    provider.failWith(() => new EmailTransientError('421 try later'), 2)
    expect(await mail()).toEqual([])
    expect((await shown(t.id)).live.told).toMatchObject({ emails: 2, waiting: 2, retrying: 2, failed: 0 })
    // a second press while they are on their way sends nothing more
    expect((await send(t.id)).body.error.details).toEqual({ reason: 'nobody' })
    w.clock.now += 60 * MINUTE
    expect(await mail()).toEqual([ada, ben].sort())
    expect((await shown(t.id)).live.told).toMatchObject({ emails: 2, waiting: 0, retrying: 0, failed: 0 })
    w.clock.now += 60 * MINUTE
    expect(await mail()).toEqual([])
  })

  test('refused to the end: a person may send it once more; an address that does not exist, or that wants none, is not written to again', async () => {
    const [ada, bounce, blocked, late] = [somebody('ada'), somebody('bounce'), somebody('blocked'), somebody('late')]
    const { t } = await finished({ reports: [ada, bounce, blocked, late].map((email) => ({ email, agreed: true })) })
    await ok(live(t.id))
    await recordEmailEvent({ db: w.t.db, auditSink: w.deps.auditSink }, { type: 'complaint', address: blocked })
    await ok(send(t.id))
    const refuse: Record<string, () => Error> = { [ada]: () => new EmailPermanentError('rejected', '554 no'), [bounce]: () => new EmailPermanentError('bounced', '550 no such user') }
    const picky = { send: async (m: Parameters<typeof provider.send>[0], o: Parameters<typeof provider.send>[1]) => { if (refuse[m.to]) throw refuse[m.to]!(); return provider.send(m, o) } } as typeof provider
    expect(await mail({ provider: picky })).toEqual([late])
    const [first] = (await w.t.admin`select provider_message_id as id from email_outbox where to_address = ${late} and template = 'feedback.live'`) as Array<{ id: string }>
    // the mail server says a minute later that this one did not arrive
    await recordEmailEvent({ db: w.t.db, auditSink: w.deps.auditSink }, { type: 'bounce', address: late, providerMessageId: first!.id })
    const seen = await shown(t.id)
    expect(seen.live).toMatchObject({ told: { emails: 4, waiting: 0, failed: 4, again: 1 }, tell: { emails: 1, silent: 0, draft: MESSAGE } })
    await ok(send(t.id, { words: 'Once more.' }))
    expect(await mail()).toEqual([ada])
    expect((await shown(t.id)).live).toMatchObject({ told: { emails: 4, failed: 3, again: 0, message: { words: 'Once more.' } }, tell: { emails: 0 } })
  })

  test('an email that never got to the mail server does not stay "on its way" for ever: after eight days it is said, and may be sent again', async () => {
    const ada = somebody('ada')
    const { t } = await finished({ reports: [{ email: ada, agreed: true }] })
    await ok(live(t.id))
    await ok(send(t.id))
    // the outbox gave it up and swept it away
    await w.t.admin`delete from email_outbox where to_address = ${ada}`
    w.clock.now += 7 * DAY
    await forgetToldAddresses(w.t.db, w.clock.now)
    await sameSessions()
    expect((await shown(t.id)).live).toMatchObject({ told: { waiting: 1, failed: 0 }, tell: { emails: 0 } })
    w.clock.now += 2 * DAY
    await forgetToldAddresses(w.t.db, w.clock.now)
    await sameSessions()
    expect((await shown(t.id)).live).toMatchObject({ told: { waiting: 0, failed: 1, again: 1 }, tell: { emails: 1 } })
    await ok(send(t.id))
    expect(await mail()).toEqual([ada])
  })

  test('switched off for the organisation: Send is refused, what is on its way waits, and goes out when it is on again', async () => {
    const ada = somebody('ada')
    const { t } = await finished({ reports: [{ email: ada, agreed: true }] })
    await ok(live(t.id))
    await ok(send(t.id))
    flags[TOLD_FLAG] = false
    expect(await mail()).toEqual([])
    const off = await shown(t.id)
    expect(off.live).toMatchObject({ now: { source: 'person' }, told: { waiting: 1, retrying: 0 }, tell: null })
    const res = await send(t.id, { seen: { ...off, live: { ...off.live } } })
    expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    flags[TOLD_FLAG] = true
    w.clock.now += 61 * MINUTE
    expect(await mail()).toEqual([ada])
  })
})

// ── addresses ───────────────────────────────────────────────────────────────

describe('an address is kept only for this', () => {
  const stopLink = (address: string): string => {
    const m = provider.to(address).find((x) => x.headers['X-Nexgile-Notification'] === 'feedback.live')!
    return decodeURIComponent(m.headers['List-Unsubscribe']!.slice(m.headers['List-Unsubscribe']!.indexOf('?t=') + 3, -1))
  }
  const oneClick = (t: string) => api.fetch(`${BASE}/api/v1/notifications/unsubscribe?t=${encodeURIComponent(t)}`, { method: 'POST', body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }) })

  test('the link in the email: the person is not written to again, and their name and address go from everything they sent', async () => {
    const [ada, ben] = [somebody('ada'), somebody('ben')]
    const { t, reports } = await finished({ reports: [{ email: ada, agreed: true }, { email: ben, agreed: true }] })
    const elsewhere = await finished({ reports: [{ email: ada.toUpperCase(), agreed: true }] })
    await ok(live(t.id))
    await ok(send(t.id))
    await mail()
    expect(provider.to(ada)[0]!.text).toMatch(/Do not write to me again, and delete my address: https:\/\/app\.nexgile\.example\/unsubscribe#t=/)
    expect(provider.to(ada)[0]!.text).toContain('Your address is deleted 90 days after this email.')
    // the other message is on its way when Ada presses
    await ok(live(elsewhere.t.id))
    await ok(send(elsewhere.t.id))
    const token = stopLink(ada)
    const about = await call(null, 'POST', '/api/v1/notifications/unsubscribe/describe', { t: token })
    expect(about.body).toMatchObject({ scope: 'feedback', orgName: c.orgA.name })
    expect(JSON.stringify(about.body)).not.toContain(ada)
    expect((await oneClick(token)).status).toBe(200)
    expect((await oneClick(token)).status).toBe(200)
    expect(await submitterOf(reports[0]!.id)).toEqual({ kind: 'external' })
    expect(await submitterOf(elsewhere.reports[0]!.id)).toEqual({ kind: 'external' })
    expect(await submitterOf(reports[1]!.id)).toMatchObject({ email: ben })
    expect(await mail()).toEqual([])
    await due(FORGET_EMAILS_JOB)
    await runQueued(FORGET_EMAILS_JOB)
    expect(await w.t.admin`select 1 from email_outbox where lower(to_address::text) = ${ada}`).toHaveLength(0)
    const audited = (await w.t.admin`select details from audit_events where action = 'feedback.sender_forgotten' and org_id = ${A} and details ->> 'by' = 'link'`) as Array<{ details: unknown }>
    expect(audited).toEqual([{ details: { project_id: null, items: 2, by: 'link' } }])
    // a changed link does nothing
    const changed = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA')
    expect((await oneClick(changed)).status).toBe(400)
    expect(await submitterOf(reports[1]!.id)).toMatchObject({ email: ben })
  })

  test('on request: an Editor deletes who sent it from everything of that person in the project; a Viewer and another organisation cannot', async () => {
    const ada = somebody('ada')
    const { p, t, reports } = await finished({ reports: [{ email: ada, agreed: true }, { email: ada, agreed: true, title: 'Again' }, {}] })
    const elsewhere = await finished({ reports: [{ email: ada, agreed: true }] })
    await ok(live(t.id))
    await ok(send(t.id))
    const path = `${org()}/feedback/${reports[0]!.id}/sender`
    expect((await call(P.viewer, 'DELETE', path)).status).toBe(403)
    expect((await call(P.gus, 'DELETE', path)).status).toBe(404)
    expect((await call(P.gus, 'DELETE', `${org(c.orgB.id)}/feedback/${reports[0]!.id}/sender`)).status).toBe(404)
    expect(await submitterOf(reports[0]!.id)).toMatchObject({ email: ada })
    const gone = ForgottenSender.parse((await ok(call(P.editor, 'DELETE', path))).body)
    expect(gone.items).toBe(2)
    expect(FeedbackAnswer.parse({ item: gone.item }).item.submitter).toMatchObject({ kind: 'external', name: null, email: null })
    expect((await ok(call(P.editor, 'DELETE', path))).body.items).toBe(0)
    expect(await mail()).toEqual([])
    // who deleted it promised nothing for another project of the organisation
    expect(await submitterOf(elsewhere.reports[0]!.id)).toMatchObject({ email: ada })
    // only a name, on one item
    expect((await ok(call(P.editor, 'DELETE', `${org()}/feedback/${reports[2]!.id}/sender`))).body.items).toBe(1)
    expect((await shown(t.id)).live).toMatchObject({ told: { emails: 0, waiting: 0 }, tell: { emails: 0 } })
    expect((await w.t.admin`select details from audit_events where action = 'feedback.sender_forgotten' and details ->> 'project_id' = ${p.id} order by occurred_at, seq`).map((r: { details: unknown }) => r.details)).toEqual([
      { project_id: p.id, items: 2, by: 'person' },
      { project_id: p.id, items: 1, by: 'person' },
    ])
  })

  test('asked once more in the moment an email goes out: not when the theme just came back, and not without the yes of the person', async () => {
    const [ada, ben] = [somebody('ada'), somebody('ben')]
    const back = await finished({ reports: [{ email: ada, agreed: true }] })
    const took = await finished({ reports: [{ email: ben, agreed: true }] })
    for (const { t } of [back, took]) {
      await ok(live(t.id))
      await ok(send(t.id))
    }
    // as a change does that comes between the outbox and the mail server: the emails are on their way already
    await w.t.admin`update feedback_theme_lives set ended_at = ${new Date(w.clock.now)}, ended = 'taken_back' where theme_id = ${back.t.id}`
    await w.t.admin`update feedback_items set submitter = submitter - 'agreedAt' where id = ${took.reports[0]!.id}`
    expect(await mail()).toEqual([])
    w.clock.now += DAY
    expect(await mail()).toEqual([])
  })

  test('90 days after the message the address is gone; one that got no message yet stays until its own time', async () => {
    const [ada, ben] = [somebody('ada'), somebody('ben')]
    const { p, t, reports } = await finished({ reports: [{ email: ada, agreed: true }] })
    await ok(live(t.id))
    await ok(send(t.id))
    expect(await mail()).toEqual([ada])
    const waits = await report(p, null, { email: ben, agreed: true })
    w.clock.now += 89 * DAY
    await forgetToldAddresses(w.t.db, w.clock.now)
    expect(await submitterOf(reports[0]!.id)).toMatchObject({ email: ada, agreedAt: expect.any(String) })
    w.clock.now += 2 * DAY
    expect(await forgetToldAddresses(w.t.db, w.clock.now)).toBeGreaterThanOrEqual(1)
    expect(await submitterOf(reports[0]!.id)).toEqual({ kind: 'external', name: 'Zelda Quartermain' })
    expect(await submitterOf(waits.id)).toMatchObject({ email: ben })
    expect(await forgetToldAddresses(w.t.db, w.clock.now)).toBe(0)
    await sameSessions()
    // the numbers stay true
    expect((await shown(t.id)).live).toMatchObject({ told: { emails: 1, failed: 0 }, tell: { emails: 0, silent: 0 } })
  })

  test('support finds and deletes an address with `feedback-find --erase`, also of a message on its way; the exports hold the message and no address in it', async () => {
    const [ada, ben] = [somebody('ada'), somebody('ben')]
    const { p, t, reports } = await finished({ reports: [{ email: ada, agreed: true }, { email: ben, agreed: true }] })
    await memberReport(p, t.id, P.mia)
    await ok(live(t.id, { version: '8.1' }))
    await ok(send(t.id))
    expect(await eraseFeedbackSubmitter(w.t.db, w.deps.auditSink, ada.toUpperCase(), { operator: 'ops@nexgile.test', reason: 'PRIV-7' }, new Date(w.clock.now))).toBe(1)
    expect(await submitterOf(reports[0]!.id)).toEqual({ kind: 'external' })
    expect(await mail()).toEqual([ben])
    const files = new Map<string, unknown>()
    const context = {
      db: w.t.db, orgId: A, userId: P.mia.userId, signal: new AbortController().signal,
      archive: { addJson: (path: string, v: unknown) => files.set(path, v), addRedactedJson: (path: string, v: unknown) => files.set(path, v) },
      count: () => undefined, log: { info: () => undefined },
    } as never
    await feedbackOrgPart(context)
    await feedbackPersonalPart(context)
    const lives = [...files].filter(([path]) => path.endsWith('theme-lives.json')).flatMap(([, v]) => v as Array<Record<string, unknown>>).filter((l) => l.themeId === t.id)
    expect(lives).toHaveLength(1)
    expect(lives[0]).toMatchObject({ version: '8.1', subject: MESSAGE.subject })
    expect(JSON.stringify(lives)).not.toMatch(/@/)
    expect(files.get('feedback-told.json')).toEqual(expect.arrayContaining([expect.objectContaining({ themeId: t.id, subject: MESSAGE.subject })]))
  })
})

// ── by itself ───────────────────────────────────────────────────────────────

describe('the project lets the message go out by itself', () => {
  const allow = (p: Project, on: boolean, who = P.editor) => call(who, 'PATCH', `${org()}/spec-projects/${p.id}/feedback-form`, { tellByItself: on })

  test('only after a person sent one; ten minutes after the release, in words that name nothing; never for what a person marked', async () => {
    const [ada, ben, cleo, dan] = [somebody('ada'), somebody('ben'), somebody('cleo'), somebody('dan')]
    const { p, t } = await finished({ reports: [{ email: ada, agreed: true }] })
    expect((await allow(p, true)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'not_told_before' } })
    expect((await allow(p, true, P.viewer)).status).toBe(403)
    await release(p, '1.0')
    await after()
    await ok(send(t.id))
    await mail()
    expect(FeedbackFormSettings.parse((await ok(allow(p, true))).body)).toMatchObject({ tellByItself: true, toldBefore: true })

    // the next theme: a secret name for a title, a release that is named after a person
    const secret = await theme(p, 'Project Falcon for Big Customer', { type: 'bug' })
    await report(p, secret.id, { email: ben, agreed: true })
    const item = await work(p, 'Falcon')
    await link(secret.id, item.id)
    await move(item.key, 'done')
    w.clock.now += MINUTE
    await release(p, 'Falcon, with thanks to Olivia (4.12)')
    await after()
    const waiting = (await shown(secret.id)).live
    expect(waiting).toMatchObject({ told: null, tell: { emails: 1 } })
    expect(Date.parse(waiting.tell!.goesOutAt!) - w.clock.now).toBeGreaterThan(8 * MINUTE)
    expect((await noticesOf('specs.theme_live.ready')).filter((n) => n.payload.themeKey === secret.key && n.payload.projectId === p.id).every((n) => n.payload.byItself === true)).toBe(true)
    await after(5 * MINUTE)
    expect(await mail()).toEqual([])
    await after(6 * MINUTE)
    expect((await shown(secret.id)).live.told).toMatchObject({ byItself: true, by: null, emails: 1 })
    expect(await mail()).toEqual([ben])
    const m = provider.to(ben)[0]!
    expect(m.subject).toBe('What you told us about is fixed')
    expect(`${m.subject}${m.text}${m.html}`).not.toMatch(/Falcon|Customer|Olivia|4\.12/)
    await after(20 * MINUTE)
    expect(await mail()).toEqual([])

    // said by a person: it waits for a person
    const byHand = await theme(p, 'By hand')
    await report(p, byHand.id, { email: cleo, agreed: true })
    await ok(live(byHand.id))
    await after(15 * MINUTE)
    expect((await shown(byHand.id)).live).toMatchObject({ told: null, tell: { emails: 1, goesOutAt: null } })

    // stopped by a person, or switched off meanwhile: it waits for a person too
    const held = await theme(p, 'Held back')
    await report(p, held.id, { email: dan, agreed: true })
    const third = await work(p, 'Third')
    await link(held.id, third.id)
    await move(third.key, 'done')
    w.clock.now += MINUTE
    await release(p, '6.0')
    await after()
    expect((await shown(held.id)).live.tell!.goesOutAt).not.toBeNull()
    expect((await call(P.viewer, 'DELETE', `${org()}/themes/${held.id}/live/message`)).status).toBe(403)
    expect((await ok(call(P.editor, 'DELETE', `${org()}/themes/${held.id}/live/message`))).body.theme.live.tell).toMatchObject({ emails: 1, goesOutAt: null })
    await after(15 * MINUTE)
    expect((await shown(held.id)).live.told).toBeNull()
    expect(await mail()).toEqual([])
  })

  test('switched off in the ten minutes, or the theme comes back in them: nothing goes out', async () => {
    const { p, t } = await finished({ reports: [{ email: somebody(), agreed: true }] })
    await ok(live(t.id))
    await ok(send(t.id))
    await mail()
    await ok(allow(p, true))
    const make = async (title: string, version: string) => {
      const made = await theme(p, title)
      await report(p, made.id, { email: somebody(), agreed: true })
      const item = await work(p, title)
      await link(made.id, item.id)
      await move(item.key, 'done')
      w.clock.now += MINUTE
      await release(p, version)
      await after()
      expect((await shown(made.id)).live.tell!.goesOutAt).not.toBeNull()
      return made
    }
    const back = await make('Comes back', '2.0')
    await report(p, back.id, { version: '2.0' })
    await after(15 * MINUTE)
    expect((await shown(back.id)).live).toMatchObject({ now: null, back: { fixedIn: '2.0', version: '2.0' } })
    const off = await make('Switched off', '3.0')
    await ok(allow(p, false))
    await after(15 * MINUTE)
    expect((await shown(off.id)).live).toMatchObject({ told: null, tell: { emails: 1, goesOutAt: null } })
    expect(await mail()).toEqual([])
  })
})

// ── back again ──────────────────────────────────────────────────────────────

describe('a theme that comes back', () => {
  test('a report without a version after the fix is one; declining it makes the theme live again; the emails that wait stay here', async () => {
    const [ada, ben] = [somebody('ada'), somebody('ben')]
    const { p, t } = await finished({ reports: [{ email: ada, agreed: true }] })
    await release(p, '1.0')
    await after()
    await ok(send(t.id))
    // Ada's email waits in the outbox when Ben says that it is there again
    const again = await report(p, t.id, { email: ben, agreed: true })
    await after()
    expect((await shown(t.id)).live).toMatchObject({ now: null, back: { fixedIn: '1.0', version: null, item: { id: again.id } } })
    // Ada was told nothing: nothing says that she was, also before the outbox comes to her email
    expect(await w.t.admin`select x.state from feedback_told x join feedback_theme_lives l on l.id = x.live_id where l.theme_id = ${t.id}`).toHaveLength(0)
    expect(await mail()).toEqual([])
    // a mistake: Ben meant something else
    await triage(again.id, { status: 'declined' })
    await after()
    const twice = await shown(t.id)
    expect(twice).toMatchObject({ status: 'shipped', live: { now: { version: '1.0' }, back: null, tell: { emails: 1 } } })
    await ok(send(t.id))
    expect(await mail()).toEqual([ada])
  })

  test('who writes that it is there again gets no message that it is fixed, also before anything looked at the theme', async () => {
    const [ada, ben, cleo] = [somebody('ada'), somebody('ben'), somebody('cleo')]
    const { p, t, reports } = await finished({ reports: [{ email: ada, agreed: true, version: '1.0' }] })
    await release(p, '1.1')
    await after()
    w.clock.now += MINUTE
    // Cleo wrote from the version before the fix: it is news for them
    const late = await report(p, t.id, { email: cleo, agreed: true, version: '1.0' })
    await report(p, t.id, { email: ben, agreed: true, version: '1.1' })
    // "fixed by updating" stands beside a message from after the fix only: Ada wrote when there was nothing to update to
    const said = ThemeReports.parse((await ok(call(P.editor, 'GET', `${org()}/themes/${t.id}/reports`))).body).items
    expect([reports[0]!, late].map((r) => said.find((x) => x.id === r.id)!.fixedIn)).toEqual([null, '1.1'])
    expect((await shown(t.id)).live.tell).toMatchObject({ emails: 2 })
    await ok(send(t.id))
    expect(await mail()).toEqual([ada, cleo])
  })

  test('the first report of the new version comes with the release: the theme is not called live in between, and versions are compared as numbers', async () => {
    const { p, t } = await finished({ reports: [{ email: somebody(), agreed: true, version: '4.9' }] })
    await release(p, 'v4.10')
    await after()
    // 4.9 is older than 4.10, and a build number or a letter says nothing more
    await report(p, t.id, { version: '4.9.9' })
    await after()
    expect((await shown(t.id)).live.now).not.toBeNull()
    await report(p, t.id, { version: '4.10' })
    await after()
    expect((await shown(t.id)).live.back).toMatchObject({ fixedIn: 'v4.10', version: '4.10' })
    // what somebody decided before it came back is asked again
    const second = await finished({ reports: [{}] })
    await ok(call(P.editor, 'POST', `${org()}/themes/${second.t.id}/answers`, { answer: 'not_now', reason: 'Until autumn', seen: null }), 201)
    await ok(live(second.t.id, { version: '1.0' }))
    w.clock.now += MINUTE
    await report(second.p, second.t.id, { version: '1.0' })
    await after()
    const back = await shown(second.t.id)
    expect(back).toMatchObject({ status: 'open', live: { back: { version: '1.0', fixedIn: '1.0' } } })
    expect(back.next?.current ?? null).toBeNull()
  })

  test('nobody is told of history: a theme whose release is weeks old is live without a notice', async () => {
    const p = await project()
    const t = await theme(p, 'Long ago', { type: 'bug' })
    await report(p, t.id, { email: somebody(), agreed: true })
    const item = await work(p, 'Long ago')
    await move(item.key, 'done')
    w.clock.now += MINUTE
    await release(p, '0.1')
    w.clock.now += 30 * DAY
    await sameSessions()
    await link(t.id, item.id)
    await after()
    expect((await shown(t.id)).live).toMatchObject({ now: { version: '0.1' }, tell: { emails: 1 } })
    const notices = async (type: string) => (await noticesOf(type)).filter((n) => n.payload.projectId === p.id)
    expect(await notices('specs.theme_live.ready')).toEqual([])
    // and a message of three weeks ago that is sorted only now says that it came back, but it is no news either
    const older = await report(p, null, { title: 'Long ago, again' })
    await w.t.admin`update feedback_items set created_at = ${new Date(w.clock.now - 21 * DAY)} where id = ${older.id}`
    await triage(older.id, { themeId: t.id })
    await after()
    expect((await shown(t.id)).live).toMatchObject({ now: null, back: { item: { id: older.id } } })
    expect(await notices('specs.theme_live.back')).toEqual([])
  })
})

// ── who may, and what is refused ────────────────────────────────────────────

describe('who may do what', () => {
  test('a Viewer reads that it is live and how many were told, not the message, and changes nothing; another organisation finds nothing', async () => {
    const { p, t } = await finished({ reports: [{ email: somebody(), agreed: true }] })
    await release(p, '1.0')
    await after()
    const seen = await shown(t.id)
    expect((await shown(t.id, P.viewer)).live).toEqual({ now: seen.live.now, back: null, told: null, tell: null })
    const body = { live: seen.live.now!.id, toldAt: null, ...MESSAGE }
    const tries: Array<[string, string, unknown]> = [['POST', 'live', {}], ['DELETE', 'live', undefined], ['POST', 'live/message', body], ['DELETE', 'live/message', undefined]]
    for (const [method, path, what] of tries) {
      expect((await call(P.viewer, method, `${org()}/themes/${t.id}/${path}`, what)).status, `viewer ${method} ${path}`).toBe(403)
      expect((await call(P.gus, method, `${org()}/themes/${t.id}/${path}`, what)).status, `gus ${method} ${path}`).toBe(404)
      expect((await call(P.gus, method, `${org(c.orgB.id)}/themes/${t.id}/${path}`, what)).status, `gus in B ${method} ${path}`).toBe(404)
      expect((await call(null, method, `${org()}/themes/${t.id}/${path}`, what)).status, `nobody ${method} ${path}`).toBe(401)
    }
    expect(await shown(t.id)).toEqual(seen)
    await ok(send(t.id))
    const viewers = (await shown(t.id, P.viewer)).live
    expect(viewers.told).toMatchObject({ emails: 1, message: null })
    expect(viewers.tell).toBeNull()
    const listed = ThemeList.parse((await ok(call(P.viewer, 'GET', `${org()}/spec-projects/${p.id}/themes`))).body).items.find((x) => x.id === t.id)
    expect(listed).toMatchObject({ status: 'shipped', liveSince: seen.live.now!.since })
  })

  test('wrong, empty and too long input: one clear sentence, and nothing is kept or sent', async () => {
    const { t } = await finished({ reports: [{ email: somebody(), agreed: true }] })
    const day = (d: number) => new Date(w.clock.now + d * DAY).toISOString().slice(0, 10)
    // a day ahead may have begun where the person is
    for (const body of [{ on: day(2) }, { on: day(-400) }, { on: 'yesterday' }, { version: 'x'.repeat(61) }, { version: 'soon' }, { version: '4.12\n<b>' }, { since: day(0) }]) {
      const res = await live(t.id, body)
      expect([res.status, res.body.error.code], JSON.stringify(body)).toEqual([400, 'validation_failed'])
    }
    expect((await shown(t.id)).live.now).toBeNull()
    const marked = await ok(live(t.id, { version: ' 4.12 ' }))
    expect(marked.body.theme.live.now.version).toBe('4.12')
    const wrong: Array<[Record<string, unknown>, string]> = [
      [{ subject: '' }, 'must not be empty'],
      [{ subject: ' \u200b ' }, 'must not be empty'],
      [{ subject: 'Two\nlines' }, 'must be one line'],
      [{ subject: 'x'.repeat(121) }, 'must be at most 120 characters'],
      [{ words: '' }, 'must not be empty'],
      [{ words: '😀'.repeat(2_001) }, 'must be at most 2000 characters'],
      [{ words: 'Look at \u202egnp.exe' }, 'must not contain hidden characters'],
      [{ words: 'Look at https://shop.test/basket' }, 'must not contain a web address or an email address'],
      [{ subject: 'Write to help@shop.test' }, 'must not contain a web address or an email address'],
    ]
    const seen = await shown(t.id)
    for (const [patch, message] of wrong) {
      const res = await call(P.editor, 'POST', `${org()}/themes/${t.id}/live/message`, { live: seen.live.now!.id, toldAt: null, ...MESSAGE, ...patch })
      expect([res.status, res.body.error.code], JSON.stringify(patch).slice(0, 80)).toEqual([400, 'validation_failed'])
      expect(res.body.error.details.map((d: { message: string }) => d.message), JSON.stringify(patch).slice(0, 80)).toContain(message)
    }
    const bad = await api.fetch(`${BASE}${org()}/themes/${t.id}/live/message`, { method: 'POST', headers: { ...authHeaders(P.editor, new URL(BASE).origin), 'content-type': 'application/json' }, body: '{"live":' })
    expect(bad.status).toBe(400)
    const large = await call(P.editor, 'POST', `${org()}/themes/${t.id}/live/message`, { live: seen.live.now!.id, toldAt: null, subject: 'x', words: 'x'.repeat(1_100_000) })
    expect(large.status).toBe(413)
    expect(await shown(t.id)).toEqual(seen)
    expect(await mail()).toEqual([])
    // the longest that is allowed goes out whole
    const long = { subject: 's'.repeat(120), words: `${'😀'.repeat(1_990)}\r\nThe end` }
    await ok(send(t.id, long))
    expect((await shown(t.id)).live.told!.message).toEqual({ subject: long.subject, words: long.words.replace('\r\n', '\n') })
    expect(await mail()).toHaveLength(1)
  })

  test('a project that was deleted: nothing is sent and nothing changes', async () => {
    const { p, t } = await finished({ reports: [{ email: somebody(), agreed: true }] })
    await ok(live(t.id))
    const seen = await shown(t.id)
    await ok(call(P.owner, 'DELETE', `${org()}/spec-projects/${p.id}`), 202)
    expect((await send(t.id, { seen })).status).toBe(404)
    expect((await notLive(t.id)).status).toBe(404)
    expect(await mail()).toEqual([])
  })
})
