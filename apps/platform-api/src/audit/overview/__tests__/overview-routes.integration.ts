/**
 * The routes above the list of the audit log (SEE-6), through platform-api on PostgreSQL: who may read them, what two people do at the same moment, the seal with the
 * job that proves it, the PDF, a program that follows the log, and the switch.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AUDIT_OVERVIEW_ROUTES, AuditLookSchema, AuditLooksSchema, AuditOverviewSchema, AuditSealSchema, type AuditLook } from '@nexgile/platform-client'
import { addMember, BASE, orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import type { JobContext } from '../../../jobs/registry.ts'
import { JobRegistry } from '../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { registerAuditJobs } from '../../jobs.ts'
import { sealAll } from '../../sealer.ts'
import { DAY, type Event, write } from './log.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let [olivia, adam, eddie, victor, grace] = [] as Person[]
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'look')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: victor } = c.members.A)
  grace = c.members.B.owner
  await w.t.admin`update organizations set created_at = now() - interval '2 years' where id = ${c.orgA.id}`
})
afterAll(() => w?.close())

const base = () => `/api/v1/orgs/${c.orgA.id}/audit-events`
const span = () => ({ from: new Date(w.clock.now - 7 * DAY).toISOString(), to: new Date(w.clock.now + 60_000).toISOString() })
const query = (more: Record<string, string> = {}) => new URLSearchParams({ ...span(), ...more }).toString()
const reasonOf = (answer: { status: number; body: any }) => [answer.status, answer.body?.error?.details?.reason ?? answer.body?.error?.code]
const rowsOf = async (action: string) => (await w.t.admin`select actor_id, details from audit_events where org_id = ${c.orgA.id} and action = ${action} order by occurred_at, id`) as Array<{ actor_id: string; details: Record<string, unknown> }>
const refused = (actor: string, n: number, daysAgo: number): Event[] =>
  Array.from({ length: n }, (_, i) => ({ at: new Date(Math.floor((w.clock.now - daysAgo * DAY) / DAY) * DAY + 9 * 3_600_000 + i * 1000), actor, action: 'authz.denied', outcome: 'denied' }))
const looks = async (who = olivia) => AuditLooksSchema.parse((await w.call(who, 'GET', `${base()}/look?${query()}`)).body).items
async function planted(daysAgo: number): Promise<AuditLook> {
  const person = await w.signIn(uniqueEmail('refused'))
  await addMember(w, c.orgA.id, person, 'viewer')
  await write(w.t.db, w.t.admin, c.orgA.id, refused(person.userId, 14, daysAgo))
  return (await looks()).find((one) => one.kind === 'refusals' && one.who.id === person.userId)!
}

function jobs() {
  const registry = new JobRegistry()
  const { logger, lines } = createCapturingLogger({ env: 'test', version: 'test' })
  registerAuditJobs(registry, { auditRetentionDays: 400 })
  const context = (payload: Partial<JobContext> = {}): JobContext =>
    ({ jobId: 'j', kind: 'x', orgId: null, attempt: 1, maxAttempts: 3, log: logger, signal: new AbortController().signal, db: w.t.db, queue: undefined as never, now: () => new Date(w.clock.now), ...payload })
  return { run: (kind: string, payload: Record<string, unknown> = {}, more: Partial<JobContext> = {}) => registry.get(kind)!.handler(payload, context(more)), lines }
}

describe('who may read it', () => {
  const calls = () => [
    ['GET', `/overview?${query()}`], ['GET', `/overview/file?${query()}`], ['GET', `/look?${query()}`], ['GET', '/seal'],
    ['POST', '/look/seen', { id: `refusals:${olivia.userId}:1`, note: 'x' }], ['DELETE', '/look/seen', { id: `refusals:${olivia.userId}:1` }], ['POST', '/seal/proof'],
  ] as Array<[string, string, object?]>

  test('Owners, Admins and auditors do; Editors and Viewers get 403 for each, and nothing of the numbers; another organisation and nobody get 404 and 401', async () => {
    expect(calls()).toHaveLength(Object.keys(AUDIT_OVERVIEW_ROUTES).length)
    for (const [method, path, body] of calls()) {
      for (const who of [eddie, victor]) {
        const answer = await w.call(who, method, base() + path, body)
        expect([path, answer.status, answer.body.error.code]).toEqual([path, 403, 'forbidden'])
        expect(answer.text).not.toContain('events')
      }
      const other = await w.call(grace, method, base() + path, body)
      expect([path, other.status]).toEqual([path, 404])
      expect(other.text).not.toContain(c.orgA.slug)
      expect((await w.call(null, method, base() + path, body)).status).toBe(401)
      for (const who of [olivia, adam]) expect([200, 404]).toContain((await w.call(who, method, base() + path, body)).status)
    }
    const auditor = await w.signIn(uniqueEmail('auditor'))
    await addMember(w, c.orgA.id, auditor, 'viewer')
    expect((await w.call(auditor, 'GET', `${base()}/overview?${query()}`)).status).toBe(403)
    await w.t.admin`update memberships set auditor = true where org_id = ${c.orgA.id} and user_id = ${auditor.userId}`
    for (const path of ['/overview', '/look', '/overview/file']) expect((await w.call(auditor, 'GET', `${base()}${path}?${query()}`)).status).toBe(200)
  })

  test('a token with the right for the log reads, and never says that something was seen or asks for a check', async () => {
    const as = (scopes: string[]) => w.app({ deps: { authenticator: { authenticate: async () => ({ kind: 'api_token', tokenId: Bun.randomUUIDv7(), orgId: c.orgA.id, tokenKind: 'personal', userId: olivia.userId, scopes, serviceRole: null }) as never } } })
    const status = async (app: ReturnType<typeof as>, method: string, path: string, body?: object) =>
      (await app.fetch(`${BASE}${base()}${path}`, { method, ...(body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) })).status
    for (const [method, path, body] of calls()) {
      expect([path, await status(as(['audit:read']), method, path, body)]).toEqual([path, method === 'GET' ? 200 : 401])
      expect(await status(as(['org:read']), method, path, body)).toBe(method === 'GET' ? 403 : 401)
    }
  })

  test('a wrong time, zone, filter or body is refused with the name of the field', async () => {
    const answer = async (method: string, path: string, body?: unknown) => {
      const { status, text } = await w.call(olivia, method, base() + path, body as object)
      return { status, text }
    }
    for (const [path, field] of [
      ['/overview', 'from'], [`/overview?${query({ from: 'yesterday' })}`, 'from'], [`/overview?${query({ timeZone: 'Middle/Earth' })}`, 'timeZone'], [`/overview?${query({ kind: 'wrong' })}`, 'kind'],
      [`/overview?${query({ extra: '1' })}`, 'extra'], [`/overview?${query({ from: '2020-01-01T00:00:00Z' })}`, 'to'], [`/overview?${query({ to: '2020-01-01T00:00:00Z' })}`, 'from'], [`/look?from=${span().from}`, 'to'],
    ] as const) {
      const got = await answer('GET', path)
      expect([path, got.status, got.text.includes(field)]).toEqual([path, 400, true])
    }
    for (const [body, field] of [[{}, 'id'], [{ id: 'a:b:1' }, 'note'], [{ id: 'a:b:1', note: '  ' }, 'note'], [{ id: 'a:b:1', note: 'x'.repeat(501) }, 'note'], [{ id: 1, note: 'x' }, 'id'], [{ id: 'a:b:1', note: 'x', who: 'me' }, 'who']] as const) {
      const got = await answer('POST', '/look/seen', body)
      expect([body, got.status, got.text.includes(field)]).toEqual([body, 400, true])
    }
    expect((await answer('POST', '/look/seen', { id: `refusals:${olivia.userId}:1`, note: 'x' })).status).toBe(404)
  })
})

describe('seen', () => {
  test('with a note, by the first of two; the second one hears who was faster, and the record says who and never the note', async () => {
    const one = await planted(2)
    const see = (who: Person, note: string) => w.call(who, 'POST', `${base()}/look/seen`, { id: one.id, note })
    const before = (await rowsOf('audit.look_seen')).length
    const answers = await Promise.all([see(olivia, 'A new page, all is well'), see(adam, 'I look at it')])
    const [won, lost] = answers[0].status === 200 ? [olivia, adam] : [adam, olivia]
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(reasonOf(answers.find(({ status }) => status === 409)!)).toEqual([409, 'seen_already'])
    const kept = AuditLookSchema.parse(answers.find(({ status }) => status === 200)!.body).seen!
    expect(kept.by!.id).toBe(won.userId)
    expect((await looks(lost)).find(({ id }) => id === one.id)!.seen).toEqual(kept)
    // the same person with the same words once more: the same answer, and no second entry
    expect((await see(won, kept.note)).body.seen).toEqual(kept)
    expect(reasonOf(await see(won, 'Other words'))).toEqual([409, 'seen_already'])
    const entries = (await rowsOf('audit.look_seen')).slice(before)
    expect(entries).toEqual([{ actor_id: won.userId, details: { kind: 'refusals', subject: (one as { who: { id: string } }).who.id } }])
    expect(JSON.stringify(await w.t.admin`select * from audit_events where org_id = ${c.orgA.id}`)).not.toContain(kept.note)
  })

  test('is taken back by whoever wrote it, an Owner or an Admin, and not by another auditor', async () => {
    const one = await planted(3)
    const auditor = await w.signIn(uniqueEmail('auditor'))
    await addMember(w, c.orgA.id, auditor, 'viewer')
    await w.t.admin`update memberships set auditor = true where org_id = ${c.orgA.id} and user_id = ${auditor.userId}`
    const see = (who: Person) => w.call(who, 'POST', `${base()}/look/seen`, { id: one.id, note: 'Seen' })
    const unsee = (who: Person) => w.call(who, 'DELETE', `${base()}/look/seen`, { id: one.id })
    expect((await see(adam)).status).toBe(200)
    expect((await unsee(auditor)).status).toBe(403)
    expect((await unsee(adam)).body.seen).toBeNull()
    expect((await see(auditor)).status).toBe(200)
    expect((await unsee(auditor)).body.seen).toBeNull()
    expect((await see(auditor)).status).toBe(200)
    const before = (await rowsOf('audit.look_unseen')).length
    expect((await unsee(olivia)).body.seen).toBeNull()
    expect((await unsee(olivia)).status).toBe(200) // twice: nothing more happens
    expect(await rowsOf('audit.look_unseen')).toHaveLength(before + 1)
  })

  test('a person who is gone stays in the line without a name, also as the one who has seen it', async () => {
    const one = await planted(1)
    const [refusedOne, seer] = [(one as { who: { id: string } }).who.id, await w.signIn(uniqueEmail('seer'))]
    await addMember(w, c.orgA.id, seer, 'admin')
    await w.call(seer, 'POST', `${base()}/look/seen`, { id: one.id, note: 'Seen' })
    await w.t.admin`delete from memberships where user_id in (${refusedOne}, ${seer.userId})`
    const after = (await looks()).find(({ id }) => id === one.id)!
    expect(after).toMatchObject({ who: { id: refusedOne }, seen: { note: 'Seen' } })
    await w.t.admin`update audit_looks_seen set seen_by = null where look = ${one.id}`
    expect((await looks()).find(({ id }) => id === one.id)!.seen!.by).toBeNull()
  })
})

describe('the seal', () => {
  const seal = async (who = olivia) => AuditSealSchema.parse((await w.call(who, 'GET', `${base()}/seal`)).body)
  const ask = (who = olivia) => w.call(who, 'POST', `${base()}/seal/proof`)

  test('is asked for twice at once and proven once; it says until when the log is whole and what came since', async () => {
    const { run } = jobs()
    await sealAll(w.t.db)
    await run('audit.prove', { org_id: c.orgA.id }) // what an earlier test asked for
    const answers = await Promise.all([ask(), ask(adam)])
    expect(answers.map(({ status }) => status)).toEqual([200, 200])
    expect(await w.t.admin`select 1 from audit_proofs where org_id = ${c.orgA.id} and state = 'waits'`).toHaveLength(1)
    const queued = await w.t.admin`select payload from jobs where kind = 'audit.prove' and org_id = ${c.orgA.id} and status <> 'succeeded' order by created_at desc limit 1`
    expect(queued[0].payload).toEqual({ org_id: c.orgA.id })
    expect((await seal()).waits).not.toBeNull()
    await sealAll(w.t.db)
    await run('audit.prove', { org_id: c.orgA.id })
    const after = await seal()
    expect(after).toMatchObject({ waits: null, isStopped: false, proof: { isWhole: true, isWeekly: false, broken: null }, since: { sealed: 0 } })
    expect([olivia.userId, adam.userId]).toContain(after.proof!.by!.id)
    const [last] = await w.t.admin`select occurred_at from audit_events where chain_id = ${c.orgA.id} and seq is not null order by seq desc limit 1`
    expect(after.proof!.until).toBe(new Date(last.occurred_at).toISOString())
    await write(w.t.db, w.t.admin, c.orgA.id, refused(victor.userId, 2, 0))
    expect((await seal()).since.sealed).toBe(2)
  })

  test('says at which event it breaks, and since when, for a line that was changed; the weekly check says it too, with an alarm', async () => {
    const { run, lines } = jobs()
    await write(w.t.db, w.t.admin, c.orgA.id, refused(victor.userId, 3, 0))
    const [changed] = await w.t.admin`select id, seq::int as seq, occurred_at from audit_events where chain_id = ${c.orgA.id} and seq is not null order by seq desc limit 1 offset 1`
    const set = (to: string) => w.t.admin.begin(async (tx) => {
      await tx`alter table audit_events disable trigger all`
      await tx`update audit_events set outcome = ${to} where id = ${changed.id}`
      await tx`alter table audit_events enable trigger all`
    })
    await set('success')
    try {
      await ask()
      await run('audit.prove', { org_id: c.orgA.id })
      expect(await seal()).toMatchObject({ proof: { isWhole: false, isWeekly: false, broken: { number: changed.seq, at: new Date(changed.occurred_at).toISOString(), why: 'changed' } } })
      expect(lines.join()).toContain('audit.chain_broken')
      w.clock.now += 1000
      await run('audit.verify')
      expect(await seal()).toMatchObject({ proof: { isWhole: false, isWeekly: true, by: null, broken: { number: changed.seq } } })
      const file = await w.fetch(`${BASE}${base()}/overview/file?${query()}`, { headers: { cookie: olivia.cookie } as never })
      expect(file.status).toBe(200)
      await file.arrayBuffer()
    } finally {
      await set('denied')
    }
    w.clock.now += 1000
    await run('audit.verify')
    expect((await seal()).proof).toMatchObject({ isWhole: true, isWeekly: true })
  })

  test('a check that nobody could finish says nothing about the log, and can be asked for again', async () => {
    const { run } = jobs()
    await ask()
    await w.t.admin`update audit_proofs set asked_at = ${new Date(w.clock.now - 2 * 3_600_000)} where org_id = ${c.orgA.id} and state = 'waits'`
    const before = await seal()
    expect(before.waits).toBeNull()
    await run('audit.count')
    expect(await w.t.admin`select 1 from audit_proofs where org_id = ${c.orgA.id} and state = 'waits'`).toHaveLength(0)
    expect((await seal()).proof).toEqual(before.proof)
    expect((await ask()).body.waits.by.id).toBe(olivia.userId)
    await run('audit.prove', { org_id: c.orgA.id })
  })

  test('the request role can neither write that a log is whole nor change a count', async () => {
    const refusedBy = async (work: (tx: any) => Promise<unknown>) => (await w.t.db.withOrg(c.orgA.id, (tx) => work(tx)).then(() => 'done', (error: Error) => error.message)).includes('permission denied')
    expect(await refusedBy((tx) => tx.sql`update audit_proofs set state = 'whole' where org_id = ${c.orgA.id}`)).toBe(true)
    expect(await refusedBy((tx) => tx.sql`insert into audit_proofs (id, org_id, asked_at, state, ended_at) values (${Bun.randomUUIDv7()}, ${c.orgA.id}, now(), 'whole', now())`)).toBe(true)
    expect(await refusedBy((tx) => tx.sql`delete from audit_counted`)).toBe(true)
    expect(await refusedBy((tx) => tx.sql`delete from audit_day_counts`)).toBe(true)
    expect(await refusedBy((tx) => tx.sql`delete from audit_day_actors`)).toBe(true)
    expect(await refusedBy((tx) => tx.sql`delete from audit_month_actors`)).toBe(true)
    expect(await refusedBy((tx) => tx.sql`delete from audit_person_quarters`)).toBe(true)
    expect(await refusedBy((tx) => tx.sql`delete from audit_person_countries`)).toBe(true)
  })
})

describe('the PDF', () => {
  test('holds the numbers of the overview with the same filters, who saved it, the seal and the notes, and stands in the log', async () => {
    const one = await planted(4)
    await w.call(adam, 'POST', `${base()}/look/seen`, { id: one.id, note: 'Checked with <b>Zoë</b> 🙂' })
    const filters = { outcome: 'denied', timeZone: 'Europe/Berlin' }
    const overview = AuditOverviewSchema.parse((await w.call(olivia, 'GET', `${base()}/overview?${query(filters)}`)).body)
    const file = await w.fetch(`${BASE}${base()}/overview/file?${query(filters)}`, { headers: { cookie: olivia.cookie } as never })
    expect([file.status, file.headers.get('content-type'), file.headers.get('cache-control')]).toEqual([200, 'application/pdf', 'no-store'])
    expect(file.headers.get('content-disposition')).toMatch(/^attachment; filename="audit-overview-[a-z0-9-]+\.pdf"$/)
    const path = `/tmp/overview-${crypto.randomUUID()}.pdf`
    await Bun.write(path, await file.arrayBuffer())
    const text = (await new Response(Bun.spawn(['pdftotext', '-layout', path, '-']).stdout).text()).replace(/[‪-‮⁦-⁩]/g, '')
    await Bun.file(path).delete()
    for (const words of [c.orgA.name, 'Europe/Berlin', 'Outcome: Refused', `${overview.sums.events}`, '<b>Zoë</b>', 'Worth a look', 'The seal']) expect(text).toContain(words)
    const saved = (await rowsOf('audit.overview_saved')).at(-1)!
    expect(saved).toEqual({ actor_id: olivia.userId, details: { from: overview.from, to: overview.to, filters: { outcome: 'denied' }, events: overview.sums.events } })
  })
})

describe('the numbers over HTTP', () => {
  test('are those of the list, for each kind that the list can be filtered by', async () => {
    const overview = AuditOverviewSchema.parse((await w.call(olivia, 'GET', `${base()}/overview?${query()}`)).body)
    expect(overview.kinds.length).toBeGreaterThan(1)
    for (const { kind } of overview.kinds) {
      const rows = (await w.call(olivia, 'GET', `${base()}?${query({ kind, limit: '100' })}`)).body.items
      const now = AuditOverviewSchema.parse((await w.call(olivia, 'GET', `${base()}/overview?${query({ kind })}`)).body)
      if (rows.length < 100) expect([kind, now.sums.events]).toEqual([kind, rows.length])
      expect(now.kinds.map((one) => one.kind)).toEqual([kind])
    }
  })

  test('a program that follows the log is noted with its token, a person who looks is not', async () => {
    const tokenId = Bun.randomUUIDv7()
    const app = w.app({ deps: { authenticator: { authenticate: async () => ({ kind: 'api_token', tokenId, orgId: c.orgA.id, tokenKind: 'personal', userId: olivia.userId, scopes: ['audit:read'], serviceRole: null }) as never } } })
    expect((await app.fetch(`${BASE}${base()}/follow?after=0`)).status).toBe(200)
    w.clock.now += 60_000
    expect((await app.fetch(`${BASE}${base()}/follow?after=0`)).status).toBe(200)
    expect((await w.call(olivia, 'GET', `${base()}/follow?after=0`)).status).toBe(200)
    const kept: object[] = await w.t.admin`select token_id::text as token, calls::int as calls, usual_seconds from audit_readers where org_id = ${c.orgA.id}`
    expect(kept).toEqual([{ token: tokenId, calls: 2, usual_seconds: 60 }])
  })
})

test('with the switch off each of them is refused, and the list, the export and the address for programs work as before', async () => {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.org', ${{ enabled: false }}::jsonb, now(), 'test')`
  await w.deps.flags.refresh()
  try {
    for (const [method, path, body] of [
      ['GET', `/overview?${query()}`], ['GET', `/overview/file?${query()}`], ['GET', `/look?${query()}`], ['GET', '/seal'], ['POST', '/seal/proof'], ['POST', '/look/seen', { id: 'a:b:1', note: 'x' }], ['DELETE', '/look/seen', { id: 'a:b:1' }],
    ] as Array<[string, string, object?]>) expect([path, ...reasonOf(await w.call(olivia, method, base() + path, body))]).toEqual([path, 403, 'feature_disabled'])
    expect((await w.call(olivia, 'GET', `${base()}?limit=5`)).body.items).toHaveLength(5)
    expect((await w.call(olivia, 'GET', `${base()}/follow?after=0`)).status).toBe(200)
  } finally {
    await w.t.admin`delete from feature_flags where key = 'studio.gaps.org'`
    await w.deps.flags.refresh()
  }
})
