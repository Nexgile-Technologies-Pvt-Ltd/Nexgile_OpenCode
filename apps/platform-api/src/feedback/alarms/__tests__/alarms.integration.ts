/**
 * BTN-4 (#1929) on PostgreSQL through platform-api's routes and the in-memory store: the address a project's monitoring posts to,
 * the stored messages of the five tools without a setting, one item for the same alarm however often it comes, over and back
 * again, what a person's work with it stops, many alarms at once, the limits, what is refused and stores nothing, two at the
 * same moment, who may set it up, another organisation, and what is never kept. Run by `bun run test:platform` with
 * TEST_DATABASE_URL.
 *
 * The world's clock does not move by itself: tests move it where time must pass.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AlarmsReceived, FEEDBACK_ALARM_LIMITS, FEEDBACK_ALARM_SECRET, FeedbackAlarmAddressMade, FeedbackAlarmAddressState, FeedbackAnswer, FeedbackPage, type FeedbackItem, type FeedbackSummary } from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../../specs/store.ts'
import { feedbackOrgPart } from '../../privacy.ts'
import { triageItem } from '../../service.ts'
import { readItem } from '../../store.ts'
import { newAlarmSecret, orgOfAlarmSecret } from '../address.ts'
import { example } from './examples.ts'
import { whileShut } from '../../../../test/helpers/shut-organisation.ts'

setDefaultTimeout(60_000)

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'editor' | 'viewer' | 'outsider', Person>
let count = 0

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'alm')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, editor: c.members.A.editor, viewer: c.members.A.viewer, outsider: c.members.B.owner })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
})
afterAll(async () => {
  await w?.close()
})

// ---- helpers ----

/** Days pass; sessions end meanwhile, so everybody signs in again. */
async function days(n: number): Promise<void> {
  w.clock.now += n * DAY
  for (const who of ['owner', 'editor', 'viewer', 'outsider'] as const) P[who] = await w.signIn(P[who].email)
}

const org = (id = A) => `/api/v1/orgs/${id}`
const call = (who: Person | null, method: string, path: string, body?: unknown) => w.call(who, method, path, body)
const codeOf = (a: Answer) => [a.status, a.body?.error?.code]

/** A private project of A: the editor sets it up, the viewer reads. */
async function project(): Promise<string> {
  const key = `AL${String.fromCharCode(65 + (count % 26))}${String.fromCharCode(65 + (Math.floor(count / 26) % 26))}`
  count++
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, sctx, actor, { name: `Alarms ${key}`, key, description: 'BTN-4', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, p.id, P.viewer.userId, 'viewer')
      return p.id
    },
    { userId: P.owner.userId },
  )
}
const pathOf = (projectId: string, orgId = A) => `${org(orgId)}/spec-projects/${projectId}/feedback-alarms`
const stateOf = async (projectId: string, who = P.editor) => FeedbackAlarmAddressState.parse((await call(who, 'GET', pathOf(projectId))).body).address
async function make(projectId: string): Promise<string> {
  const r = await call(P.editor, 'POST', pathOf(projectId), { madeAt: (await stateOf(projectId))?.madeAt ?? null })
  expect([r.status, r.text.slice(0, 200)]).toEqual([201, expect.any(String)])
  return new URL(FeedbackAlarmAddressMade.parse(r.body).url).pathname.split('/').at(-1)!
}
const fresh = async () => {
  const projectId = await project()
  return { projectId, secret: await make(projectId) }
}

/** What a monitoring tool does: a JSON post from a server, without a cookie or an origin. */
async function post(secret: string, body: unknown, how: { raw?: string | Uint8Array<ArrayBuffer>; type?: string | null; ip?: string; headers?: Record<string, string> } = {}): Promise<Answer> {
  const res = await w.fetch(`${BASE}/api/v1/feedback/alarms/${secret}`, {
    method: 'POST',
    headers: { ...(how.type === null ? {} : { 'content-type': how.type ?? 'application/json' }), ...(how.ip ? { 'x-test-ip': how.ip } : {}), ...how.headers },
    body: how.raw ?? JSON.stringify(body),
  } as RequestInit)
  const text = await res.text()
  return { status: res.status, text, body: text ? JSON.parse(text) : {}, headers: res.headers }
}
async function sent(secret: string, body: unknown): Promise<void> {
  const r = await post(secret, body)
  expect([r.status, r.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  AlarmsReceived.parse(r.body)
}
const listOf = async (projectId: string, who = P.editor): Promise<FeedbackSummary[]> => FeedbackPage.parse((await call(who, 'GET', `${org()}/spec-projects/${projectId}/feedback?limit=100`)).body).items
const read = async (id: string, who = P.editor): Promise<FeedbackItem> => {
  const r = await call(who, 'GET', `${org()}/feedback/${id}`)
  expect([r.status, r.text.slice(0, 200)]).toEqual([200, expect.any(String)])
  return FeedbackAnswer.parse(r.body).item
}
const only = async (projectId: string): Promise<FeedbackItem> => {
  const all = await listOf(projectId)
  expect(all).toHaveLength(1)
  return read(all[0]!.id)
}

const triage = async (item: Pick<FeedbackItem, 'id'>, change: Record<string, unknown>) => {
  const r = await call(P.editor, 'PATCH', `${org()}/feedback/${item.id}`, { ...change, updatedAt: (await read(item.id)).updatedAt })
  expect([r.status, r.text.slice(0, 200)]).toEqual([200, expect.any(String)])
}
const stored = async (projectId: string) =>
  JSON.stringify([
    [...(await w.t.admin`select to_jsonb(i) as x from feedback_items i where i.project_id = ${projectId} order by i.number`)],
    [...(await w.t.admin`select to_jsonb(a) as x from feedback_alarms a where a.project_id = ${projectId} order by a.item_id`)],
    [...(await w.t.admin`select to_jsonb(a) - 'updated_at' as x from feedback_alarm_addresses a where a.project_id = ${projectId}`)],
  ])
const audits = async (projectId: string) =>
  (await Promise.all(['feedback.item_created', 'feedback.item_updated', 'feedback.alarm_address_made', 'feedback.alarm_address_changed', 'feedback.alarm_address_removed'].map((action) => auditRows(w.t.admin, A, action))))
    .flat()
    .filter((r) => r.details.project_id === projectId)
async function flagFor(key: string, on: boolean): Promise<void> {
  await changeFlag(
    w.t.db,
    key,
    (before) => {
      const { denyOrgs: _, ...rest } = before ?? { enabled: true }
      return { ...rest, enabled: true, ...(on ? {} : { denyOrgs: [A] }) }
    },
    { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `BTN-4 test: ${key} ${on ? 'on' : 'off'}` },
  )
  await w.deps.flags.refresh()
}
const total = (counts: readonly number[]): number => counts.reduce((a, b) => a + b, 0)
const SHOP = { name: 'PaymentTimeouts', title: '38 timeouts in 10 minutes', service: 'Payment service', environment: 'production', severity: 'critical', text: 'The bank does not answer.' }

// ---- the five tools ----

describe('the stored messages of the tools, without a setting', () => {
  // over before anybody heard of it: nothing is stored, but it was heard
  const EXPECTED: Array<[file: string, tool: string, titles: string[]]> = [
    ['alertmanager-1-firing', 'alertmanager', ['Payment service: 38 timeouts in 10 minutes']],
    ['alertmanager-2-resolved', 'alertmanager', []],
    ['alertmanager-3-three-in-one-call', 'alertmanager', ['warehouse: Disk 93 % full on web-02', 'warehouse: Disk 91 % full on web-01']],
    ['grafana-1-firing', 'grafana', ['4.2 % of orders end with HTTP 502']],
    ['grafana-2-no-words-of-its-own', 'grafana', ['invoices: Queue too long']],
    ['grafana-3-older-version', 'grafana', ['Slow sign-in']],
    ['sentry-1-issue-alert', 'sentry', ["storefront: TypeError: Cannot read properties of undefined (reading 'amount')"]],
    ['sentry-2-metric-alert-resolved', 'sentry', []],
    ['sentry-3-new-issue', 'sentry', ['Invoices: MemoryError: out of memory']],
    ['datadog-1-usual-form', 'datadog', ['Queue of the invoices is long']],
    ['datadog-2-more-variables', 'datadog', ['Search answers slowly']],
    ['datadog-3-recovered', 'datadog', []],
    ['pagerduty-1-triggered', 'pagerduty', ['Payment service: Card payments fail for 12 % of customers']],
    ['pagerduty-2-resolved', 'pagerduty', []],
    ['pagerduty-3-key-of-its-own', 'pagerduty', ['Backups: Nightly backup did not finish']],
    ['own-1', 'own', ['Payment service: 38 timeouts in 10 minutes']],
  ]
  test.each(EXPECTED)('%s', async (file, tool, titles) => {
    const { projectId, secret } = await fresh()
    await sent(secret, example(file))
    const all = await listOf(projectId)
    expect(all.map((i) => i.title)).toEqual(titles)
    for (const i of all) {
      const item = await read(i.id)
      expect(item).toMatchObject({ source: 'alarm', status: 'new', times: 1, submitter: { kind: 'monitoring', tool }, alarm: { tool, state: 'firing', many: null, follows: null, merges: null, resolvedAt: null } })
      expect(item.alarm!.lastHour).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
    }
    expect(await stateOf(projectId)).toMatchObject({ lastHeardFrom: tool, lastHeardAt: new Date(w.clock.now).toISOString() })
  })

  test('a list of our own form: on and over in one call', async () => {
    const { projectId, secret } = await fresh()
    await sent(secret, example('own-2-list'))
    expect(await only(projectId)).toMatchObject({ title: 'Reports: NightlyExport', status: 'done', times: 1, alarm: { tool: 'own', state: 'resolved' } })
  })

  test('two of each, first on, then over, are one item that is closed', async () => {
    for (const [on, over] of [['alertmanager-1-firing', 'alertmanager-2-resolved'], ['datadog-2-more-variables', 'datadog-3-recovered'], ['pagerduty-1-triggered', 'pagerduty-2-resolved']] as const) {
      const { projectId, secret } = await fresh()
      await sent(secret, example(on))
      await sent(secret, example(over))
      expect([on, (await only(projectId)).status, (await only(projectId)).alarm!.state]).toEqual([on, 'done', 'resolved'])
    }
  })
})

// ---- one item for the same alarm ----

describe('the same alarm', () => {
  test('100 times: one item with the number 100, and the line of the last hour', async () => {
    const { projectId, secret } = await fresh()
    const start = w.clock.now
    await sent(secret, SHOP)
    const before = await only(projectId)
    for (let i = 1; i < 100; i++) {
      if (i % 10 === 0) w.clock.now += 5 * MINUTE
      // other numbers each time, as monitoring writes them
      await sent(secret, { ...SHOP, title: `${38 + i} timeouts in 10 minutes`, text: `The bank did not answer ${38 + i} payments.` })
    }
    const item = await only(projectId)
    expect(item).toMatchObject({ times: 100, status: 'new', title: 'Payment service: 137 timeouts in 10 minutes', lastAt: new Date(w.clock.now).toISOString(), createdAt: before.createdAt })
    // its first words stay, because somebody may have quoted them; the newest stand beside them
    expect(item.body).toBe(before.body)
    expect(item.alarm).toMatchObject({ state: 'firing', text: 'The bank did not answer 137 payments.', beganAt: new Date(start).toISOString(), service: 'Payment service', environment: 'production', severity: 'critical' })
    expect(item.alarm!.lastHour).toEqual([0, 0, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10])
    // counting is no change that a person would have to look at again
    expect(item.updatedAt).toBe(before.updatedAt)
    expect((await listOf(projectId))[0]).toMatchObject({ times: 100, lastAt: item.lastAt, alarm: { state: 'firing', lastHour: item.alarm!.lastHour } })
    w.clock.now += 2 * HOUR
    expect((await listOf(projectId))[0]!.alarm!.lastHour).toEqual(Array(12).fill(0))
  })

  test('20 at the same moment: one item with the number 20, and every call is answered', async () => {
    const { projectId, secret } = await fresh()
    const all = await Promise.all(Array.from({ length: 20 }, () => post(secret, SHOP)))
    expect(all.map((a) => a.status)).toEqual(Array(20).fill(200))
    expect((await only(projectId)).times).toBe(20)
  })

  test('the same message sent twice after a lost answer is counted once; the same words with another id count', async () => {
    const { projectId, secret } = await fresh()
    await sent(secret, { ...SHOP, id: 'm-1' })
    await sent(secret, { ...SHOP, id: 'm-1' })
    await Promise.all([sent(secret, { ...SHOP, id: 'm-2' }), sent(secret, { ...SHOP, id: 'm-2' })])
    expect((await only(projectId)).times).toBe(2)
    await sent(secret, { ...SHOP, id: 'm-3' })
    expect((await only(projectId)).times).toBe(3)
  })

  test('over, and back on the same day: the same item, which was closed and opens again', async () => {
    const { projectId, secret } = await fresh()
    await sent(secret, SHOP)
    w.clock.now += 20 * MINUTE
    await sent(secret, { ...SHOP, state: 'resolved' })
    const over = await only(projectId)
    expect(over).toMatchObject({ status: 'done', times: 1, alarm: { state: 'resolved', resolvedAt: new Date(w.clock.now).toISOString() } })
    // over twice changes nothing
    await sent(secret, { ...SHOP, state: 'resolved' })
    expect((await only(projectId)).updatedAt).toBe(over.updatedAt)

    w.clock.now += 5 * HOUR
    await sent(secret, SHOP)
    expect(await only(projectId)).toMatchObject({ status: 'new', times: 2, alarm: { state: 'firing', resolvedAt: null, beganAt: new Date(w.clock.now).toISOString() } })
    const changes = (await auditRows(w.t.admin, A, 'feedback.item_updated')).filter((r) => r.target_id === over.id)
    expect(changes.map((r) => [r.actor_type, r.actor_id, r.details])).toEqual([
      ['webhook', null, { project_id: projectId, number: 1, fields: ['status'], status: 'done' }],
      ['webhook', null, { project_id: projectId, number: 1, fields: ['status'], status: 'new' }],
    ])
  })

  test('six days later it is the same item; more than a week later a new one that names the old', async () => {
    const { projectId, secret } = await fresh()
    await sent(secret, SHOP)
    await sent(secret, { ...SHOP, state: 'resolved' })
    await days(6)
    await sent(secret, SHOP)
    const old = await only(projectId)
    expect(old).toMatchObject({ times: 2, status: 'new' })
    await days(7)
    w.clock.now += MINUTE
    // over, so late: the old one stays as it is
    await sent(secret, { ...SHOP, state: 'resolved' })
    expect((await only(projectId)).alarm!.state).toBe('firing')
    await sent(secret, SHOP)
    const [next, before] = await listOf(projectId)
    expect(before).toMatchObject({ key: 'FB-1', times: 2 })
    expect(next).toMatchObject({ key: 'FB-2', times: 1, status: 'new' })
    expect((await read(next!.id)).alarm!.follows).toEqual({ id: old.id, key: 'FB-1' })
    await sent(secret, SHOP)
    expect((await listOf(projectId)).map((i) => i.times)).toEqual([2, 2])
  })

  // A tool sends again what nobody answered, for instance while this service was started anew, and its next message may be here first.
  describe('a beginning that comes after its own end', () => {
    type Say = (state: 'firing' | 'resolved', at: number, run?: string) => Record<string, unknown>
    /** What the three tools send that say when it happened; `run` names the incident where a tool has one. */
    const TOOLS: Array<[string, Say]> = [
      ['pagerduty', (state, at, run = 'P1') => ({ event: { id: `${run}-${state}-${at}`, event_type: state === 'firing' ? 'incident.triggered' : 'incident.resolved', occurred_at: new Date(at).toISOString(), data: { id: run, title: 'Card payments fail', incident_key: 'cards', service: { summary: 'Payment service' } } } })],
      ['datadog', (state, at) => ({ id: `e-${at}`, date: String(at), last_updated: String(at), event_type: 'query_alert_monitor', title: 'Search answers slowly', alert_title: 'Search answers slowly', alert_id: '9182', alert_scope: 'service:search', alert_transition: state === 'firing' ? 'Triggered' : 'Recovered' })],
      ['sentry', (state, at, run = '24') => ({ action: state === 'firing' ? 'critical' : 'resolved', data: { description_title: 'Too many failed sign-ins', metric_alert: { id: run, alert_rule: { id: '7', name: 'Too many failed sign-ins' }, date_started: new Date(state === 'firing' ? at : at - MINUTE).toISOString(), date_closed: state === 'firing' ? null : new Date(at).toISOString(), projects: ['sign-in'] } } })],
    ]

    test.each(TOOLS)('%s: nobody had heard of it: it is stored, and is over as the tool said', async (_, say) => {
      const { projectId, secret } = await fresh()
      const began = w.clock.now
      w.clock.now += 3 * MINUTE
      const ended = w.clock.now
      await sent(secret, say('resolved', ended))
      expect(await listOf(projectId)).toEqual([])
      w.clock.now += 10 * MINUTE
      await sent(secret, say('firing', began))
      const item = await only(projectId)
      expect(item).toMatchObject({ status: 'done', times: 1, alarm: { state: 'resolved', beganAt: new Date(began).toISOString(), resolvedAt: new Date(ended).toISOString() } })

      // the next one is a new alarm, as long as the tool says that it is from after the end
      w.clock.now += MINUTE
      await sent(secret, say('firing', ended + 1, 'another'))
      expect(await only(projectId)).toMatchObject({ id: item.id, status: 'new', times: 2, alarm: { state: 'firing', resolvedAt: null } })
    })

    test.each(TOOLS)('%s: the item is over already: counted, and not open again', async (_, say) => {
      const { projectId, secret } = await fresh()
      await sent(secret, say('firing', w.clock.now))
      const between = w.clock.now + MINUTE
      w.clock.now += 5 * MINUTE
      await sent(secret, say('resolved', w.clock.now))
      const over = await only(projectId)
      w.clock.now += MINUTE
      await sent(secret, say('firing', between))
      expect(await only(projectId)).toMatchObject({ times: 2, status: 'done', updatedAt: over.updatedAt, alarm: { state: 'resolved', resolvedAt: over.alarm!.resolvedAt } })
    })

    test('the second time it came and went, the other way round: it was back, and is over', async () => {
      const { projectId, secret } = await fresh()
      const say = TOOLS[1]![1]
      await sent(secret, say('firing', w.clock.now))
      w.clock.now += MINUTE
      await sent(secret, say('resolved', w.clock.now))
      w.clock.now += HOUR
      const began = w.clock.now
      w.clock.now += 5 * MINUTE
      const ended = w.clock.now
      await sent(secret, say('resolved', ended))
      w.clock.now += MINUTE
      await sent(secret, say('firing', began))
      expect(await only(projectId)).toMatchObject({ times: 2, status: 'done', alarm: { state: 'resolved', resolvedAt: new Date(ended).toISOString() } })
    })

    test('a late one ends nothing that began after that end', async () => {
      const { projectId, secret } = await fresh()
      const say = TOOLS[1]![1]
      const began = w.clock.now
      w.clock.now += MINUTE
      await sent(secret, say('resolved', w.clock.now))
      w.clock.now += MINUTE
      await sent(secret, say('firing', w.clock.now))
      w.clock.now += MINUTE
      await sent(secret, say('firing', began))
      expect(await only(projectId)).toMatchObject({ times: 2, status: 'new', alarm: { state: 'firing', resolvedAt: null } })
    })

    test('the end of one incident says nothing about another one of the same name', async () => {
      const { projectId, secret } = await fresh()
      const say = TOOLS[0]![1]
      const began = w.clock.now
      w.clock.now += 3 * MINUTE
      await sent(secret, say('resolved', w.clock.now, 'P1'))
      await sent(secret, say('firing', began, 'P2'))
      expect(await only(projectId)).toMatchObject({ times: 1, status: 'new', alarm: { state: 'firing' } })
    })

    test('both in one call, and at the same moment: the same', async () => {
      const say = TOOLS[1]![1]
      const { projectId, secret } = await fresh()
      const began = w.clock.now
      w.clock.now += MINUTE
      await Promise.all([sent(secret, say('resolved', w.clock.now)), sent(secret, say('firing', began))])
      expect(await only(projectId)).toMatchObject({ times: 1, status: 'done', alarm: { state: 'resolved' } })
    })

    test('a tool that does not say when: what fires, fires', async () => {
      const { projectId, secret } = await fresh()
      const alert = (status: string) => ({ version: '4', status, alerts: [{ status, labels: { alertname: 'Queue is full' }, startsAt: new Date(began).toISOString(), endsAt: status === 'resolved' ? new Date(began + MINUTE).toISOString() : '0001-01-01T00:00:00Z', fingerprint: 'f1' }] })
      const began = w.clock.now
      w.clock.now += 2 * MINUTE
      await sent(secret, alert('resolved'))
      await sent(secret, alert('firing'))
      expect(await only(projectId)).toMatchObject({ status: 'new', alarm: { state: 'firing' } })
    })

    test('100 ends of two days are kept, as digests', async () => {
      const { projectId, secret } = await fresh()
      const say = TOOLS[0]![1]
      const kept = async () => (await w.t.admin<{ ends: Array<{ r: string; at: number }> }[]>`select ends_heard as ends from feedback_alarm_addresses where project_id = ${projectId}`)[0]!.ends
      const first = w.clock.now
      for (let i = 0; i < 103; i++) await sent(secret, say('resolved', first + i, `run-${i}`))
      expect((await kept()).map((e) => e.at)).toEqual(Array.from({ length: 100 }, (_, i) => first + 3 + i))
      expect(Object.keys((await kept())[0]!).sort()).toEqual(['at', 'r'])
      expect((await kept())[0]!.r).toMatch(/^[0-9a-f]{24}$/)
      w.clock.now += 2 * DAY + MINUTE
      await sent(secret, say('resolved', w.clock.now, 'later'))
      expect((await kept()).map((e) => e.at)).toEqual([w.clock.now])
      expect(await listOf(projectId)).toEqual([])
    })
  })

  test('two alarms come again while somebody says that the one is the other: both are counted, nobody gets a deadlock', async () => {
    const { projectId, secret } = await fresh()
    const both = { version: '4', status: 'firing', alerts: ['Queue is full', 'Payments are slow'].map((alertname) => ({ status: 'firing', labels: { alertname }, annotations: { summary: alertname }, startsAt: new Date(w.clock.now).toISOString() })) }
    await sent(secret, both)
    const [first, second] = (await listOf(projectId)).sort((a, b) => (a.id < b.id ? -1 : 1)) as [FeedbackSummary, FeedbackSummary]
    let again: Promise<Answer> | undefined
    await w.t.db.withOrg(
      A,
      async (tx) => {
        // whoever sorts the second has it, and comes to the first a moment later; the alarms take the first and wait for the second
        await readItem(tx, second.id, { forUpdate: true })
        again = post(secret, both)
        expect(await answeredOrWaiting(w, again)).toBe('waiting')
        await triageItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, { userId: P.editor.userId }, second.id, { duplicateOf: first.id, updatedAt: second.updatedAt })
      },
      { userId: P.editor.userId },
    )
    expect((await again!).status).toBe(200)
    expect(await read(first.id)).toMatchObject({ times: 2, status: 'new' })
    expect(await read(second.id)).toMatchObject({ times: 2, status: 'duplicate' })
  })

  test('two projects with the same alarm: each has its own', async () => {
    const [a, b] = [await fresh(), await fresh()]
    await Promise.all([sent(a.secret, SHOP), sent(b.secret, SHOP), sent(b.secret, SHOP)])
    expect([(await only(a.projectId)).times, (await only(b.projectId)).times]).toEqual([1, 2])
  })
})

describe('what somebody worked on is not closed by "resolved"', () => {
  const themeFor = async (projectId: string) => (await call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/themes`, { title: 'Payments fail' })).body.theme as { id: string }

  test('in a theme, accepted, or linked to a work item: it says that it is over, and stays open', async () => {
    const { projectId, secret } = await fresh()
    const theme = await themeFor(projectId)
    const work = (await call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/work-items`, { title: 'Longer timeout' })).body as { id: string }
    const changes: Array<[string, (item: FeedbackItem) => Promise<unknown>, string]> = [
      ['In a theme', (i) => triage(i, { themeId: theme.id }), 'triaged'],
      ['Planned', (i) => triage(i, { status: 'planned' }), 'planned'],
      ['Linked', (i) => call(P.editor, 'POST', `${org()}/feedback-links`, { fromKind: 'item', fromId: i.id, toKind: 'work_item', toId: work.id }), 'new'],
      ['Quoted', async (i) => call(P.editor, 'POST', `${org()}/themes/${theme.id}/quotes`, { itemId: i.id, text: i.body.slice(0, 5), start: 0, end: 5 }), 'new'],
    ]
    for (const [service, work, status] of changes) {
      await sent(secret, { ...SHOP, service })
      const { id } = (await listOf(projectId)).find((i) => i.title.startsWith(service))!
      await work(await read(id))
      await sent(secret, { ...SHOP, service, state: 'resolved' })
      expect([service, (await read(id)).status, (await read(id)).alarm!.state]).toEqual([service, status, 'resolved'])
      await sent(secret, { ...SHOP, service })
      expect([service, (await read(id)).status, (await read(id)).alarm!.state, (await read(id)).times]).toEqual([service, status, 'firing', 2])
    }
  })

  test('closed by a person: open again when it comes again, in its theme; declined and a duplicate stay so, and count', async () => {
    const { projectId, secret } = await fresh()
    const theme = await themeFor(projectId)
    for (const service of ['Done', 'Themed', 'Declined', 'First', 'Second']) await sent(secret, { ...SHOP, service })
    const of = async (service: string) => read((await listOf(projectId)).find((i) => i.title.startsWith(service))!.id)
    await triage(await of('Done'), { status: 'done' })
    await triage(await of('Themed'), { status: 'done', themeId: theme.id })
    await triage(await of('Declined'), { status: 'declined' })
    await triage(await of('Second'), { status: 'duplicate', duplicateOf: (await of('First')).id })
    for (const service of ['Done', 'Themed', 'Declined', 'First', 'Second']) await sent(secret, { ...SHOP, service })
    const after = await Promise.all(['Done', 'Themed', 'Declined', 'First', 'Second'].map(of))
    expect(after.map((i) => [i.status, i.times])).toEqual([['new', 2], ['triaged', 2], ['declined', 2], ['new', 2], ['duplicate', 2]])
    expect(after[1]!.theme!.id).toBe(theme.id)
  })

  test('somebody triages while it counts: their change is taken', async () => {
    const { projectId, secret } = await fresh()
    await sent(secret, SHOP)
    const seen = await only(projectId)
    await sent(secret, SHOP)
    const r = await call(P.editor, 'PATCH', `${org()}/feedback/${seen.id}`, { status: 'triaged', updatedAt: seen.updatedAt })
    expect(r.status).toBe(200)
    const [answers] = await Promise.all([Promise.all(Array.from({ length: 10 }, () => post(secret, SHOP))), triage(seen, { status: 'planned' })])
    expect(answers.map((a) => a.status)).toEqual(Array(10).fill(200))
    expect(await only(projectId)).toMatchObject({ status: 'planned', times: 12 })
  })
})

// ---- strange alarms ----

describe('alarms that are not as one expects', () => {
  test('without a name, with 200 labels, in another time zone, and 40 in one call', async () => {
    const { projectId, secret } = await fresh()
    const nameless = example('alertmanager-1-firing') as { alerts: Array<{ labels: Record<string, string>; annotations: Record<string, string> }> }
    nameless.alerts[0]!.labels = { service: 'Search' }
    nameless.alerts[0]!.annotations = {}
    await sent(secret, nameless)
    expect(await only(projectId)).toMatchObject({ title: 'Search: alarm without a name', times: 1 })

    const labels = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`label_${i}`, `value ${i}`]))
    await sent(secret, { name: 'Labels', labels })
    const [many] = await listOf(projectId)
    const { body } = await read(many!.id)
    expect(body).toContain('label_0: value 0')
    expect(body).toContain('and 170 more labels')

    const began = new Date(w.clock.now - 90 * MINUTE)
    const local = new Date(began.getTime() + (5 * 60 + 30) * MINUTE).toISOString().replace('Z', '+05:30')
    await sent(secret, { name: 'Zone', began: local })
    expect((await read((await listOf(projectId))[0]!.id)).alarm!.beganAt).toBe(began.toISOString())
    // from a clock that goes before ours: it began now
    await sent(secret, { name: 'Tomorrow', began: new Date(w.clock.now + DAY).toISOString() })
    expect((await read((await listOf(projectId))[0]!.id)).alarm!.beganAt).toBe(new Date(w.clock.now).toISOString())

    const { projectId: other, secret: to } = await fresh()
    const r = await post(to, { alarms: Array.from({ length: 40 }, (_, i) => ({ name: 'Disk full', service: `store-${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}` })) })
    expect([r.status, r.body]).toEqual([200, { received: true, alarms: 40 }])
    expect((await listOf(other)).map((i) => i.times)).toEqual(Array(40).fill(1))
    // three times the same in one call count three times
    await sent(to, [SHOP, SHOP, SHOP])
    expect((await listOf(other))[0]).toMatchObject({ title: 'Payment service: 38 timeouts in 10 minutes', times: 3 })
  })

  test('servers, people and tokens are kept nowhere: not in an item, a log or an audit row', async () => {
    const { projectId, secret } = await fresh()
    const key = ['AKIA', 'Q4WE7RTY', 'ZXCV2BNM'].join('')
    const lines = w.logs().length
    await sent(secret, {
      name: 'DbDown',
      title: 'No connection to 10.20.30.40:5432 for ann@acme-corp.com',
      text: `postgres://shop:hunter22hunter22@db.prod.internal:5432/shop\n${key}\nip-10-1-2-3.ec2.internal does not answer`,
      link: 'https://grafana.shop.example/d/1?token=s3cr3ts3cr3t',
      labels: { instance: '10.20.30.40:9187', pod: 'pay-7f', user: 'ann@acme-corp.com', token: 'abcdefabcdef12345678', host: 'fe80::1ff:fe23:4567:890a' }, // gitleaks:allow: a test value, not a secret (OPS-05)
    })
    const all = (await stored(projectId)) + JSON.stringify(w.logs().slice(lines)) + JSON.stringify(await audits(projectId)) + JSON.stringify([...(await w.t.admin`select payload from jobs`)])
    for (const bad of ['10.20.30.40', 'ann@acme-corp.com', 'hunter22', 'db.prod.internal', key, 'ec2.internal', 's3cr3t', 'abcdefabcdef12345678', 'fe80::', secret, secret.slice(10)]) expect([bad, all.includes(bad)]).toEqual([bad, false])
    expect((await only(projectId)).body).toContain('pod: pay-7f')
    expect((await only(projectId)).alarm!.link).toBe('https://grafana.shop.example/d/1')
  })
})

// ---- many at once ----

describe('many alarms at once', () => {
  const alarm = (i: number, more: Record<string, unknown> = {}) => ({ name: `Alarm ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26) % 26)}${String.fromCharCode(97 + Math.floor(i / 676))}`, ...more })

  test('the 51st different one within an hour, and all after it, stand in one item with their list', async () => {
    const { projectId, secret } = await fresh()
    await sent(secret, Array.from({ length: 48 }, (_, i) => alarm(i)))
    await sent(secret, Array.from({ length: 10 }, (_, i) => alarm(48 + i)))
    const all = await listOf(projectId)
    expect(all).toHaveLength(51)
    const storm = all.find((i) => i.title === 'Many alarms at once')!
    expect(storm).toMatchObject({ times: 8, status: 'new', alarm: { state: 'firing' } })
    const { alarm: a, body } = await read(storm.id)
    expect(body).toContain('More than 50 different alarms')
    expect(a!.many!.more).toBe(0)
    expect(a!.many!.alarms.map((m) => [m.title, m.times, m.state])).toEqual(Array.from({ length: 8 }, (_, i) => [alarm(50 + i).name, 1, 'firing']))

    // one that has an item of its own counts there, one of the list there
    await sent(secret, [alarm(3), alarm(52), alarm(52, { state: 'resolved' })])
    expect((await listOf(projectId)).find((i) => i.title === alarm(3).name)!.times).toBe(2)
    const again = (await read(storm.id)).alarm!.many!.alarms.find((m) => m.title === alarm(52).name)!
    expect(again).toMatchObject({ times: 2, state: 'resolved' })
    // all of the list over: the item too
    await sent(secret, Array.from({ length: 8 }, (_, i) => alarm(50 + i, { state: 'resolved' })))
    expect(await read(storm.id)).toMatchObject({ status: 'done', alarm: { state: 'resolved' } })
    // and once more
    await sent(secret, alarm(57))
    expect(await read(storm.id)).toMatchObject({ status: 'new', times: 10, alarm: { state: 'firing' } })

    // an hour of quiet ends the storm: a new alarm has an item of its own again
    w.clock.now += HOUR + MINUTE
    await sent(secret, alarm(58))
    expect((await listOf(projectId))[0]).toMatchObject({ title: alarm(58).name, times: 1 })
    // and one of the list, too
    await sent(secret, alarm(55))
    expect((await listOf(projectId))[0]).toMatchObject({ title: alarm(55).name, times: 1 })
  })

  test('700 different ones in an hour: 200 are listed, the others are counted', async () => {
    const { projectId, secret } = await fresh()
    for (let i = 0; i < 700; i += 100) await sent(secret, Array.from({ length: 100 }, (_, n) => alarm(i + n)))
    const storm = (await listOf(projectId)).find((i) => i.title === 'Many alarms at once')!
    expect(storm.times).toBe(650)
    const { many } = (await read(storm.id)).alarm!
    expect([many!.alarms.length, many!.more]).toEqual([FEEDBACK_ALARM_LIMITS.listed, 450])
    expect(await listOf(projectId)).toHaveLength(51)
    // one beyond the list comes again: still one of them
    await sent(secret, alarm(699))
    expect((await read(storm.id)).alarm!.many!.more).toBe(450)
  })
})

// ---- limits ----

describe('limits', () => {
  test('1,000 calls in a minute: 600 are taken and none of them is lost, the others are told when to come again, and nobody else waits', async () => {
    const { projectId, secret } = await fresh()
    const { projectId: quiet, secret: other } = await fresh()
    const slow: number[] = []
    let done = false
    // meanwhile another project sends an alarm, and somebody reads
    const others = (async () => {
      while (!done) {
        for (const what of [() => post(other, SHOP), () => call(P.viewer, 'GET', `${org()}/spec-projects/${quiet}/feedback`)]) {
          const at = performance.now()
          expect((await what()).status).toBe(200)
          slow.push(performance.now() - at)
        }
      }
    })()
    const started = performance.now()
    const all: Answer[] = []
    for (let i = 0; i < 1000; i += 100) all.push(...(await Promise.all(Array.from({ length: 100 }, () => post(secret, SHOP)))))
    const took = performance.now() - started
    done = true
    await others
    const taken = all.filter((a) => a.status === 200)
    const refused = all.filter((a) => a.status === 429)
    expect([taken.length, refused.length]).toEqual([600, 400])
    expect((await only(projectId)).times).toBe(600)
    for (const r of refused) expect([r.body.error.code, Number(r.headers.get('retry-after')) > 0]).toEqual(['rate_limited', true])
    slow.sort((x, y) => x - y)
    const p95 = slow[Math.floor(slow.length * 0.95)]!
    console.log(`1,000 calls in ${Math.round(took)} ms; ${slow.length} calls of others meanwhile, 95 of 100 within ${Math.round(p95)} ms`)
    expect(took).toBeLessThan(MINUTE)
    expect(p95).toBeLessThan(1000)
    // a minute later it takes alarms again
    w.clock.now += MINUTE
    await sent(secret, SHOP)
    expect((await only(projectId)).times).toBe(601)
  })
})

// ---- what is refused ----

describe('what is refused stores nothing', () => {
  const refusals = async (projectId: string, tries: Array<[string, () => Promise<Answer>, unknown[]]>) => {
    const before = await stored(projectId)
    for (const [what, tried, expected] of tries) {
      const r = await tried()
      expect([what, ...codeOf(r)]).toEqual([what, ...expected])
      // one sentence that a person understands
      expect([what, r.body.error.message.length > 10, r.text.includes('nfa_')]).toEqual([what, true, false])
    }
    expect(await stored(projectId)).toBe(before)
  }

  test('a wrong secret, also in every other form of being wrong: 404, all alike', async () => {
    const { projectId, secret } = await fresh()
    const B = c.orgB.id
    const wrong = [newAlarmSecret(A), newAlarmSecret(B), `nfa_${'A'.repeat(54)}`, secret.slice(0, -1), `${secret}A`, secret.toLowerCase(), 'nfa_', 'x', '%00', `nfb_${secret.slice(4)}`]
    await refusals(projectId, wrong.map((s) => [s.slice(0, 8), () => post(s, SHOP), [404, 'not_found']]))
    const bodies = new Set(await Promise.all(wrong.slice(0, 6).map(async (s) => JSON.stringify({ ...(await post(s, SHOP)).body.error, requestId: null }))))
    expect(bodies.size).toBe(1)
    // the right one with another organisation's id in front
    const foreign = `nfa_${Buffer.concat([Buffer.from(B.replaceAll('-', ''), 'hex'), Buffer.from(secret.slice(4), 'base64url').subarray(16)]).toString('base64url')}`
    expect(orgOfAlarmSecret(foreign)).toBe(B)
    await refusals(projectId, [['foreign', () => post(foreign, SHOP), [404, 'not_found']]])
  })

  test('a body that is empty, no JSON, no alarm, of another type or too large', async () => {
    const { projectId, secret } = await fresh()
    await refusals(projectId, [
      ['empty', () => post(secret, null, { raw: '' }), [400, 'bad_request']],
      ['no JSON', () => post(secret, null, { raw: '{"name": "x"' }), [400, 'bad_request']],
      ['a form', () => post(secret, null, { raw: 'name=x', type: 'application/x-www-form-urlencoded' }), [415, 'unsupported_media_type']],
      ['no UTF-8', () => post(secret, null, { raw: new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d]) }), [400, 'bad_request']],
      ['a word', () => post(secret, 'hello'), [422, 'invalid_feedback']],
      ['a number', () => post(secret, 7), [422, 'invalid_feedback']],
      ['null', () => post(secret, null), [422, 'invalid_feedback']],
      ['an empty object', () => post(secret, {}), [422, 'invalid_feedback']],
      ['something else', () => post(secret, { order: 7, basket: [] }), [422, 'invalid_feedback']],
      ['another state', () => post(secret, { ...SHOP, state: 'melting' }), [422, 'invalid_feedback']],
      ['1 MB and one byte', () => post(secret, null, { raw: ' '.repeat(FEEDBACK_ALARM_LIMITS.bodyBytes + 1) }), [413, 'payload_too_large']],
    ])
    expect((await post(secret, null, { raw: '' })).text).toContain('The request has no body. Send an alarm as JSON.')
    // nearly 1 MB is taken
    await sent(secret, { ...SHOP, text: 'x'.repeat(FEEDBACK_ALARM_LIMITS.bodyBytes - 1000) })
    expect((await only(projectId)).body.length).toBeLessThanOrEqual(10_000)
  })

  test('an address that was changed, switched off or removed, a project that is closed, and the kill switch', async () => {
    const { projectId, secret } = await fresh()
    await sent(secret, SHOP)
    const next = await make(projectId)
    await refusals(projectId, [['the old address', () => post(secret, SHOP), [404, 'not_found']]])
    await sent(next, SHOP)

    expect((await call(P.editor, 'PATCH', pathOf(projectId), { enabled: false })).body.address.enabled).toBe(false)
    await refusals(projectId, [['switched off', () => post(next, SHOP), [404, 'not_found']]])
    await call(P.editor, 'PATCH', pathOf(projectId), { enabled: true })
    await sent(next, SHOP)
    expect((await only(projectId)).times).toBe(3)

    await flagFor('specs.feedback_alarms', false)
    await refusals(projectId, [['the kill switch', () => post(next, SHOP), [403, 'feature_disabled']]])
    await flagFor('specs.feedback_alarms', true)

    await w.t.admin`update spec_projects set archived_at = now() where id = ${projectId}`
    await refusals(projectId, [['an archived project', () => post(next, SHOP), [404, 'not_found']]])
    await w.t.admin`update spec_projects set archived_at = null where id = ${projectId}`
    await whileShut(w.t.admin, A, (state) => refusals(projectId, [[state, () => post(next, SHOP), [404, 'not_found']]]))
    await sent(next, SHOP)

    expect((await call(P.editor, 'DELETE', pathOf(projectId))).body).toEqual({ deleted: true })
    expect((await audits(projectId)).filter((r) => r.target_type === 'spec_project').map((r) => [r.action, r.details])).toEqual([
      ['feedback.alarm_address_made', { project_id: projectId, replaced: false }],
      ['feedback.alarm_address_made', { project_id: projectId, replaced: true }],
      ['feedback.alarm_address_changed', { project_id: projectId, enabled: false }],
      ['feedback.alarm_address_changed', { project_id: projectId, enabled: true }],
      ['feedback.alarm_address_removed', { project_id: projectId }],
    ])
    expect(await stateOf(projectId)).toBeNull()
    await refusals(projectId, [['removed', () => post(next, SHOP), [404, 'not_found']]])
    // what came stays
    expect((await only(projectId)).times).toBe(4)
  })

  test('a cookie, a token and an origin sent along change nothing: the secret is all it knows', async () => {
    const { projectId, secret } = await fresh()
    const r = await post(secret, SHOP, { headers: { cookie: P.owner.cookie, authorization: 'Bearer ngp_x', origin: 'https://evil.example' } })
    expect([r.status, r.headers.get('access-control-allow-origin'), r.headers.get('set-cookie')]).toEqual([200, null, null])
    expect((await only(projectId)).submitter).toEqual({ kind: 'monitoring', tool: 'own' })
  })
})

// ---- the address ----

describe('the address', () => {
  test('is shown once; afterwards its last four characters, when it was made, and when it last heard something', async () => {
    const projectId = await project()
    expect(await stateOf(projectId)).toBeNull()
    const made = FeedbackAlarmAddressMade.parse((await call(P.editor, 'POST', pathOf(projectId), { madeAt: null })).body)
    const secret = new URL(made.url).pathname.split('/').at(-1)!
    expect(secret).toMatch(FEEDBACK_ALARM_SECRET)
    expect(made.address).toEqual({ enabled: true, ends: secret.slice(-4), madeAt: new Date(w.clock.now).toISOString(), madeBy: P.editor.userId, lastHeardAt: null, lastHeardFrom: null })
    for (const who of [P.editor, P.viewer, P.owner]) {
      const r = await call(who, 'GET', pathOf(projectId))
      expect(FeedbackAlarmAddressState.parse(r.body).address).toEqual(made.address)
      expect(r.text).not.toContain(secret.slice(0, 30))
    }
    expect(await stored(projectId)).not.toContain(secret)
    expect(JSON.stringify(w.logs())).not.toContain(secret)
    expect(JSON.stringify(await audits(projectId))).not.toContain(secret)
    expect((await audits(projectId)).map((r) => [r.action, r.actor_id, r.details])).toEqual([['feedback.alarm_address_made', P.editor.userId, { project_id: projectId, replaced: false }]])
  })

  test('two people make one at the same moment: one of them gets it, the other is told', async () => {
    const projectId = await project()
    const both = await Promise.all([call(P.editor, 'POST', pathOf(projectId), { madeAt: null }), call(P.owner, 'POST', pathOf(projectId), { madeAt: null })])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    expect(both.find((r) => r.status === 409)!.body.error.code).toBe('stale')
    // pressed twice with the same page open: the second changes nothing
    const { madeAt } = (await stateOf(projectId))!
    const twice = [await call(P.editor, 'POST', pathOf(projectId), { madeAt }), await call(P.editor, 'POST', pathOf(projectId), { madeAt })]
    expect(twice.map((r) => r.status)).toEqual([201, 409])
  })

  test('Viewers see that there is one and change nothing; people of another organisation and nobody get 404 or 401', async () => {
    const { projectId, secret } = await fresh()
    await sent(secret, SHOP)
    const item = await only(projectId)
    const before = await stored(projectId)
    const changes: Array<[string, unknown]> = [['POST', { madeAt: null }], ['PATCH', { enabled: false }], ['DELETE', undefined]]
    for (const [method, body] of changes) {
      expect([method, ...codeOf(await call(P.viewer, method, pathOf(projectId), body))]).toEqual([method, 403, 'forbidden'])
      expect([method, ...codeOf(await call(P.outsider, method, pathOf(projectId), body))]).toEqual([method, 404, 'not_found'])
      expect([method, ...codeOf(await call(P.outsider, method, pathOf(projectId, c.orgB.id), body))]).toEqual([method, 404, 'not_found'])
      expect([method, ...codeOf(await call(null, method, pathOf(projectId), body))]).toEqual([method, 401, 'unauthenticated'])
    }
    for (const path of [pathOf(projectId), pathOf(projectId, c.orgB.id), `${org()}/feedback/${item.id}`, `${org(c.orgB.id)}/feedback/${item.id}`]) {
      const r = await call(P.outsider, 'GET', path)
      expect([path, r.status, /payment|alarm/i.test(r.text)]).toEqual([path, 404, false])
    }
    // the reader sees the alarm and who sent it: a tool is nobody's name
    expect((await read(item.id, P.viewer)).submitter).toEqual({ kind: 'monitoring', tool: 'own' })
    expect(await stored(projectId)).toBe(before)
    // no other organisation's address is found with ours, whatever it holds
    expect(JSON.stringify([...(await w.t.admin`select org_id from feedback_alarms where org_id = ${c.orgB.id}`)])).toBe('[]')
  })
})

test('the numbers for the dashboards, and the export of the organisation', async () => {
  const { projectId, secret } = await fresh()
  await sent(secret, SHOP)
  await sent(secret, SHOP)
  await sent(secret, { ...SHOP, state: 'resolved' })
  await post('nfa_no', SHOP)
  await post(secret, {})
  const numbers = w.deps.metrics.registry.render()
  for (const line of [/feedback_alarms_total\{tool="own",outcome="again"\} [1-9]/, /feedback_alarms_total\{tool="own",outcome="resolved"\} [1-9]/, /feedback_alarm_rejected_total\{reason="secret"\} [1-9]/, /feedback_alarm_rejected_total\{reason="form"\} [1-9]/, /feedback_items_total\{source="alarm"\} [1-9]/]) expect(numbers).toMatch(line)

  const files = new Map<string, unknown>()
  await feedbackOrgPart({
    db: w.t.db, orgId: A, signal: new AbortController().signal,
    archive: { addJson: (p: string, v: unknown) => files.set(p, v), addRedactedJson: (p: string, v: unknown) => files.set(p, v) },
    count: () => undefined, log: { info: () => undefined },
  } as never)
  const mine = [...files.values()].flatMap((v) => (Array.isArray(v) ? v : [])).filter((x) => x.projectId === projectId && x.source === 'alarm')
  expect(mine).toMatchObject([{ key: 'FB-1', times: 2, status: 'done', alarm: { tool: 'own', state: 'resolved', service: 'Payment service', others: null } }])
})
