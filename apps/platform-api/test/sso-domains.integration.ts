/**
 * Verified domains of single sign-on against PostgreSQL (PLT-18 M1): adding a domain and its TXT record, Verify with
 * the `dev-test-tld` resolver and with a stub resolver (found, missing, DNS unavailable), one organisation per
 * verified domain (also when two verify at the same moment), public email domains, the name rules, the domain limit,
 * owner only, a recent sign-in for writes, the plan's `features.sso`, the rate limits, the token stored only hashed and
 * encrypted, the audit rows, and the daily re-check that lapses a domain after 7 days without its record and tells the
 * owners once. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { SsoDomain, SsoDomainList, SsoDomainVerifyAnswer } from '@nexgile/platform-client'
import { createAuditSink } from '../src/audit/sink.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { DnsUnavailableError, devTestTldResolver, type DomainTxtResolver } from '../src/modules/sso/dns.ts'
import { DOMAINS_RECHECK_JOB, DOMAINS_RECHECK_ONE_JOB, LAPSE_AFTER_MISSING_DAYS, recheckDomain, registerSsoJobs } from '../src/modules/sso/jobs.ts'
import { registerSsoHooks } from '../src/modules/sso/hooks.ts'
import { createSsoMetrics } from '../src/modules/sso/metrics.ts'
import { orgDeletedHooks } from '../src/modules/orgs/hooks.ts'
import { PlansFile } from '../src/modules/usage/limits.ts'
import { assignPlan, upsertPlans } from '../src/modules/usage/plans.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import devPlans from './fixtures/plans/dev-plans.json'
import { addMember, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

const DAY = 86_400_000

let w: OrgsWorld
/** The stub DNS: records by name, or a code to fail with; anything else has no record. */
const zone = new Map<string, string[][] | { fail: string }>()
const lookups: string[] = []
const stub: DomainTxtResolver = {
  async resolveTxt(name) {
    lookups.push(name)
    const entry = zone.get(name)
    if (entry && 'fail' in entry) throw new DnsUnavailableError(entry.fail)
    return entry ?? []
  },
}
const metrics = new MetricsRegistry()
const ssoMetrics = createSsoMetrics(metrics)
/** The app with the stub resolver, and one with `dev-test-tld` (PLATFORM_SSO_DNS_RESOLVER in the local stack). */
let app: WorldApp
let devApp: WorldApp
const jobLog = createCapturingLogger({ level: 'debug' })

let removeHooks: () => void = () => {}

beforeAll(async () => {
  w = await orgsWorld()
  removeHooks = registerSsoHooks({ auditSink: createAuditSink({ db: w.t.db, env: 'test' }) })
  await upsertPlans(w.t.db, PlansFile.parse(devPlans))
  app = w.app({ deps: { sso: { dns: stub, metrics: ssoMetrics } } })
  devApp = w.app({ config: { sso: { dnsResolver: 'dev-test-tld', dnsServers: [], enforcementOff: false } }, deps: { sso: { dns: devTestTldResolver(), metrics: ssoMetrics } } })
})
afterAll(async () => {
  removeHooks()
  await w?.close()
})

interface Org {
  org: OrgRef
  owner: Person
  admin: Person
  editor: Person
  viewer: Person
}
let k = 0
async function org(plan: string | null = 'sso-test'): Promise<Org> {
  const tag = `sso${++k}-${Date.now().toString(36)}`
  const [owner, admin, editor, viewer] = await Promise.all(['owner', 'admin', 'editor', 'viewer'].map((r) => w.signIn(uniqueEmail(`${r}-${tag}`))))
  const o = await createOrg(w, owner!, `SSO ${tag}`, tag)
  await addMember(w, o.id, admin!, 'admin')
  await addMember(w, o.id, editor!, 'editor')
  await addMember(w, o.id, viewer!, 'viewer')
  if (plan) await assignPlan({ db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }, { org: o.id, planId: plan, overrides: {}, operator: 'sso-test' })
  return { org: o, owner: owner!, admin: admin!, editor: editor!, viewer: viewer! }
}

const domains = (o: Org) => `/api/v1/orgs/${o.org.id}/domains`
const add = (o: Org, domain: string, who: Person = o.owner, a: WorldApp = app) => a.call(who, 'POST', domains(o), { domain })
const verify = (o: Org, id: string, who: Person = o.owner, a: WorldApp = app) => a.call(who, 'POST', `${domains(o)}/${id}/verify`, undefined)
const remove = (o: Org, id: string, who: Person = o.owner) => app.call(who, 'DELETE', `${domains(o)}/${id}`)
const list = (o: Org, who: Person = o.owner) => app.call(who, 'GET', domains(o))
const error = (a: Answer) => [a.status, a.body.error?.code]

let names = 0
const fresh = (suffix = 'example') => `d${++names}-${Date.now().toString(36)}.${suffix}`

async function added(o: Org, domain = fresh()): Promise<SsoDomain> {
  const res = await add(o, domain)
  expect([res.status, res.text]).toEqual([201, res.text])
  return SsoDomain.parse(res.body)
}

/** Puts the domain's record into the stub zone (or another value). */
function publish(d: SsoDomain, value = d.record.value) {
  zone.set(d.record.name, [['v=spf1 -all'], [value]])
}

async function verified(o: Org, domain = fresh()): Promise<SsoDomain> {
  const d = await added(o, domain)
  publish(d)
  const res = await verify(o, d.id)
  expect([res.status, res.body.domain?.state]).toEqual([200, 'verified'])
  return SsoDomainVerifyAnswer.parse(res.body).domain
}

const auditRows = async (orgId: string, action: string) =>
  (await w.t.admin`select action, actor_type, actor_id, target_type, target_id, details from audit_events where org_id = ${orgId} and action = ${action} order by occurred_at, id`) as Array<{
    action: string
    actor_type: string
    actor_id: string | null
    target_type: string
    target_id: string
    details: Record<string, unknown>
  }>
const row = async (id: string) => ((await w.t.admin`select domain::text as domain, state, token_hash, token_enc, missing_checks, missing_since, lapsed_since, verified_at, last_checked_at from org_domains where id = ${id}`) as Array<Record<string, any>>)[0]

describe('adding and verifying a domain (acceptance criterion 1)', () => {
  test('acme.test gives a TXT record; dev-test-tld verifies it; a second organisation gets 409 domain_taken; gmail.com is domain_not_allowed', async () => {
    const acme = await org()
    const res = await add(acme, 'Acme.TEST', acme.owner, devApp)
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const d = SsoDomain.parse(res.body)
    expect(d).toMatchObject({ domain: 'acme.test', state: 'pending', verifiedAt: null, record: { type: 'TXT', name: '_nexgile-verification.acme.test' } })
    expect(d.record.value).toMatch(/^nexgile-domain-verification=[A-Za-z0-9_-]{43}$/)
    // the token is stored as its SHA-256 and encrypted, never as itself
    const token = d.record.value.slice('nexgile-domain-verification='.length)
    const stored = await row(d.id)
    expect(Buffer.from(stored!.token_hash).toString('hex')).toBe(createHash('sha256').update(token).digest('hex'))
    expect(Buffer.from(stored!.token_enc).toString('latin1')).not.toContain(token)
    // shown again on request, the same record
    expect(SsoDomainList.parse((await list(acme)).body).items.map((i) => i.record)).toEqual([d.record])

    const ok = await verify(acme, d.id, acme.owner, devApp)
    expect([ok.status, ok.body.domain.state, ok.body.check.result]).toEqual([200, 'verified', 'found'])
    expect(SsoDomainVerifyAnswer.parse(ok.body).domain.verifiedAt).toBe(new Date(w.clock.now).toISOString())

    const other = await org()
    const second = await add(other, 'acme.test', other.owner, devApp)
    expect([second.status, second.body.state]).toEqual([201, 'pending'])
    const taken = await verify(other, second.body.id, other.owner, devApp)
    expect(error(taken)).toEqual([409, 'domain_taken'])
    // the answer never names the organisation that has it
    for (const secret of [acme.org.id, acme.org.slug, acme.org.name, d.id]) expect(taken.text).not.toContain(secret)
    expect((await row(second.body.id))!.state).toBe('pending')

    const gmail = await add(acme, 'gmail.com', acme.owner, devApp)
    expect(error(gmail)).toEqual([400, 'domain_not_allowed'])
    expect(error(await add(acme, 'mail.GMAIL.com'))).toEqual([400, 'domain_not_allowed'])

    expect((await auditRows(acme.org.id, 'sso.domain.added')).map((r) => [r.actor_type, r.actor_id, r.target_type, r.target_id, r.details])).toEqual([
      ['user', acme.owner.userId, 'org_domain', d.id, { domain: 'acme.test' }],
    ])
    expect((await auditRows(acme.org.id, 'sso.domain.verified')).map((r) => r.details)).toEqual([{ domain: 'acme.test', previous_state: 'pending' }])
    expect(await auditRows(other.org.id, 'sso.domain.verified')).toEqual([])
  })

  test('dev-test-tld finds nothing outside .test: a .example domain stays pending', async () => {
    const o = await org()
    const d = await added(o, fresh('example'))
    const res = await verify(o, d.id, o.owner, devApp)
    expect([res.status, res.body.domain.state, res.body.check.result]).toEqual([200, 'pending', 'missing'])
  })

  test('two organisations verifying one domain at the same moment: one verified, the other 409 domain_taken', async () => {
    const [a, b] = await Promise.all([org(), org()])
    const name = fresh('example')
    const [da, db] = [await added(a, name), await added(b, name)]
    zone.set(da.record.name, [[da.record.value], [db.record.value]])
    const [ra, rb] = await Promise.all([verify(a, da.id), verify(b, db.id)])
    expect([ra.status, rb.status].sort()).toEqual([200, 409])
    const states = [(await row(da.id))!.state, (await row(db.id))!.state].sort()
    expect(states).toEqual(['pending', 'verified'])
    expect((await w.t.admin`select count(*)::int as n from org_domains where domain = ${name} and state = 'verified'`)[0].n).toBe(1)
  })
})

describe('the record in DNS', () => {
  test('missing, another value and a DNS failure leave it pending (answered, not an error); found verifies it; found again on a verified domain is a check', async () => {
    const o = await org()
    const d = await added(o)
    const before = ssoMetrics.domainChecks.get({ outcome: 'unavailable' })
    let res = await verify(o, d.id)
    expect([res.status, res.body.domain.state, res.body.check.result]).toEqual([200, 'pending', 'missing'])
    publish(d, 'nexgile-domain-verification=someone-elses-token-aaaaaaaaaaaaaaaaaaaaa')
    expect((await verify(o, d.id)).body.check.result).toBe('missing')
    zone.set(d.record.name, { fail: 'ESERVFAIL' })
    res = await verify(o, d.id)
    expect([res.status, res.body.domain.state, res.body.check.result]).toEqual([200, 'pending', 'unavailable'])
    expect(ssoMetrics.domainChecks.get({ outcome: 'unavailable' })).toBe(before + 1)
    publish(d)
    res = await verify(o, d.id)
    expect([res.body.domain.state, res.body.check.result]).toEqual(['verified', 'found'])
    expect(lookups).toContain(`_nexgile-verification.${d.domain}`)
    w.clock.now += 60_000
    res = await verify(o, d.id)
    expect([res.body.domain.state, res.body.check.result, res.body.domain.lastCheckedAt]).toEqual(['verified', 'found', new Date(w.clock.now).toISOString()])
    // one verified row in the audit log, not one per check
    expect(await auditRows(o.org.id, 'sso.domain.verified')).toHaveLength(1)
  })

  test('the name rules: an IP address, a wildcard, a single label are validation_failed on body.domain; the same domain twice is 409 domain_exists', async () => {
    const o = await org()
    for (const bad of ['10.0.0.5', '*.acme.com', 'intranet', 'acme.local']) {
      const res = await add(o, bad)
      expect([bad, ...error(res), res.body.error?.details?.[0]?.path]).toEqual([bad, 400, 'validation_failed', 'body.domain'])
    }
    const name = fresh()
    await added(o, name)
    const twice = await add(o, name.toUpperCase())
    expect([...error(twice), twice.body.error.details]).toEqual([409, 'conflict', { reason: 'domain_exists' }])
  })

  test('the 21st domain is 409 domain_limit; the 31st write of an hour is 429; DELETE removes a domain, audited, and the organisation can add it again', async () => {
    const o = await org()
    const made: SsoDomain[] = []
    for (let i = 0; i < 20; i++) made.push(await added(o))
    const over = await add(o, fresh())
    expect([...error(over), over.body.error.details]).toEqual([409, 'conflict', { reason: 'domain_limit', limit: 20 }])
    // two minute windows on, the per-person count (a sliding window) holds nothing, so only the organisation's hourly count can refuse
    w.clock.now += 120_000
    // 21 writes so far: 9 deletions make 30
    for (const d of made.slice(0, 9)) expect((await remove(o, d.id)).status).toBe(204)
    const limited = await remove(o, made[9]!.id)
    expect(error(limited)).toEqual([429, 'rate_limited'])
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await row(made[9]!.id))!.state).toBe('pending')
    expect(SsoDomainList.parse((await list(o)).body).items).toHaveLength(11)
    expect((await auditRows(o.org.id, 'sso.domain.removed')).map((r) => r.details)).toEqual(made.slice(0, 9).map((d) => ({ domain: d.domain, state: 'pending', reason: 'removed' })))
    expect(await row(made[0]!.id)).toBeUndefined()
    // The hourly count is a sliding window: in the first 1/30 of the next hour, the previous hour's 30 writes still fill it.
    // An hour and two minutes on, signed in again: the removed name can be added again
    w.clock.now += 3_721_000
    const again = { ...o, owner: await w.signIn(o.owner.email) }
    expect((await add(again, made[0]!.domain)).status).toBe(201)
  })

  test('Verify: 10 an hour per domain', async () => {
    const o = await org()
    const d = await added(o)
    for (let i = 0; i < 10; i++) expect((await verify(o, d.id)).status).toBe(200)
    expect(error(await verify(o, d.id))).toEqual([429, 'rate_limited'])
    // another domain of the organisation is counted on its own
    expect((await verify(o, (await added(o)).id)).status).toBe(200)
  })

  test('a removed verified domain can be verified by another organisation', async () => {
    const [a, b] = await Promise.all([org(), org()])
    const name = fresh()
    const da = await verified(a, name)
    const db = await added(b, name)
    publish(db)
    expect(error(await verify(b, db.id))).toEqual([409, 'domain_taken'])
    expect((await remove(a, da.id)).status).toBe(204)
    expect((await auditRows(a.org.id, 'sso.domain.removed')).map((r) => r.details)).toEqual([{ domain: name, state: 'verified', reason: 'removed' }])
    expect((await verify(b, db.id)).body.domain.state).toBe('verified')
  })

  test('a deleted organisation\u2019s domains are removed by its onOrgDeleted hook (twice is safe), so another organisation can verify them', async () => {
    const [a, b] = await Promise.all([org(), org()])
    const name = fresh()
    await verified(a, name)
    const pending = await added(a)
    const db = await added(b, name)
    publish(db)
    expect(error(await verify(b, db.id))).toEqual([409, 'domain_taken'])
    expect((await w.call(a.owner, 'DELETE', `/api/v1/orgs/${a.org.id}`, { confirmSlug: a.org.slug })).status).toBeLessThan(300)
    const hook = orgDeletedHooks().find(([n]) => n === 'sso.org_domains')![1]
    const ctx = { db: w.t.db, log: createCapturingLogger({ level: 'warn' }).logger, now: () => new Date(w.clock.now) }
    await hook(a.org.id, ctx)
    await hook(a.org.id, ctx)
    expect((await w.t.admin`select count(*)::int as n from org_domains where org_id = ${a.org.id}`)[0].n).toBe(0)
    const rows = (await auditRows(a.org.id, 'sso.domain.removed')).map((r) => [r.actor_type, r.actor_id, r.details])
    expect(rows).toHaveLength(2)
    expect(rows).toEqual(
      expect.arrayContaining([
        ['system', null, { domain: name, state: 'verified', reason: 'org_deleted' }],
        ['system', null, { domain: pending.domain, state: 'pending', reason: 'org_deleted' }],
      ]),
    )
    expect((await verify(b, db.id)).body.domain.state).toBe('verified')
  })
})

describe('who may (acceptance criterion 7, domain routes)', () => {
  test('owners only: admins, editors and viewers get 403 on every route; a member of another organisation 404', async () => {
    const o = await org()
    const d = await added(o)
    const stranger = await org()
    for (const who of [o.admin, o.editor, o.viewer]) {
      expect(error(await list(o, who))).toEqual([403, 'forbidden'])
      expect(error(await add(o, fresh(), who))).toEqual([403, 'forbidden'])
      expect(error(await verify(o, d.id, who))).toEqual([403, 'forbidden'])
      expect(error(await remove(o, d.id, who))).toEqual([403, 'forbidden'])
    }
    for (const res of [await list(o, stranger.owner), await add(o, fresh(), stranger.owner), await verify(o, d.id, stranger.owner), await remove(o, d.id, stranger.owner)]) {
      expect(error(res)).toEqual([404, 'not_found'])
    }
    // B's owner with B's organisation and A's domain id: 404, A's row unchanged
    expect(error(await verify(stranger, d.id, stranger.owner))).toEqual([404, 'not_found'])
    expect(error(await remove(stranger, d.id, stranger.owner))).toEqual([404, 'not_found'])
    expect((await row(d.id))!.state).toBe('pending')
    expect(error(await app.call(null, 'GET', domains(o)))).toEqual([401, 'unauthenticated'])
  })

  test('every write needs a sign-in within 5 minutes (401 reauth_required with a signInUrl); the list does not', async () => {
    const o = await org()
    const d = await added(o)
    w.clock.now += 301_000
    for (const res of [await add(o, fresh()), await verify(o, d.id), await remove(o, d.id)]) {
      expect(error(res)).toEqual([401, 'reauth_required'])
      expect(res.body.error.details.signInUrl).toMatch(/^\/api\/v1\/auth\/sign-in\?prompt=login&returnTo=/)
    }
    expect((await list(o)).status).toBe(200)
    expect((await row(d.id))!.state).toBe('pending')
  })

  test('a plan without features.sso: 402 quota_exceeded with limitKey features.sso on every route', async () => {
    const o = await org(null)
    const res = await add(o, fresh())
    expect([...error(res), res.body.error.details]).toEqual([402, 'quota_exceeded', { limitKey: 'features.sso', limit: 0, used: 0, resetsAt: null }])
    expect(error(await list(o))).toEqual([402, 'quota_exceeded'])
    // a domain left from when the plan had it (a downgrade)
    const was = await org()
    const d = await verified(was)
    await assignPlan({ db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }, { org: was.org.id, planId: 'team-test', overrides: {}, operator: 'sso-test' })
    expect(error(await verify(was, d.id))).toEqual([402, 'quota_exceeded'])
    expect(error(await remove(was, d.id))).toEqual([402, 'quota_exceeded'])
    expect(error(await list(was))).toEqual([402, 'quota_exceeded'])
    expect((await row(d.id))!.state).toBe('verified')
  })
})

describe('the daily re-check (acceptance criterion 9, the domain part)', () => {
  const queued: Array<{ kind: string; orgId?: string | null; payload: Record<string, unknown>; dedupeKey?: string }> = []
  const registry = new JobRegistry()
  const jobCtx = (orgId: string | null): JobContext => ({
    jobId: 'j',
    kind: 'k',
    orgId,
    attempt: 1,
    maxAttempts: 3,
    log: jobLog.logger,
    signal: new AbortController().signal,
    db: w.t.db,
    queue: {
      enqueue: async (job: (typeof queued)[number]) => {
        queued.push(job)
        return 'job'
      },
    } as never,
    now: () => new Date(w.clock.now),
  })
  const deps = () => ({ sso: { dns: stub, metrics: ssoMetrics }, keys: w.deps.keys, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), notifier: w.deps.notifier, logger: jobLog.logger })
  beforeAll(() => registerSsoJobs(registry, deps))
  const runOne = async (orgId: string, domainId: string) => registry.get(DOMAINS_RECHECK_ONE_JOB)!.handler({ domain_id: domainId }, jobCtx(orgId))
  const notices = async (orgId: string) => (await w.t.admin`select user_id, dedupe_key, payload from notifications where org_id = ${orgId} and type = 'sso.domain_lapsed' order by user_id`) as Array<{ user_id: string; dedupe_key: string; payload: Record<string, unknown> }>

  test('the daily job queues one check per verified domain of every organisation (not pending, lapsed or removed ones), once a day', async () => {
    const [a, b] = await Promise.all([org(), org()])
    const va = await verified(a)
    const vb = await verified(b)
    const pending = await added(a)
    queued.length = 0
    await registry.get(DOMAINS_RECHECK_JOB)!.handler({}, jobCtx(null))
    const mine = queued.filter((j) => [va.id, vb.id, pending.id].includes(String(j.payload.domain_id)))
    const day = new Date(w.clock.now).toISOString().slice(0, 10)
    expect(mine.map((j) => [j.kind, j.orgId, j.payload, j.dedupeKey]).sort()).toEqual(
      [
        [DOMAINS_RECHECK_ONE_JOB, a.org.id, { domain_id: va.id }, `${DOMAINS_RECHECK_ONE_JOB}:${va.id}:${day}`],
        [DOMAINS_RECHECK_ONE_JOB, b.org.id, { domain_id: vb.id }, `${DOMAINS_RECHECK_ONE_JOB}:${vb.id}:${day}`],
      ].sort(),
    )
  })

  test('a record missing at 7 daily checks lapses the domain: audited once, one sso.domain_lapsed per owner; same-day reruns and DNS failures do not count; found resets', async () => {
    const o = await org()
    const second = await w.signIn(uniqueEmail('owner2'))
    await addMember(w, o.org.id, second, 'owner')
    const d = await verified(o)
    const checks = async () => (await row(d.id))!.missing_checks as number
    zone.delete(d.record.name)
    // day 1 and 2 missing, then the record is back: the streak ends
    await runOne(o.org.id, d.id)
    w.clock.now += DAY
    await runOne(o.org.id, d.id)
    expect(await checks()).toBe(2)
    publish(d)
    w.clock.now += DAY
    await runOne(o.org.id, d.id)
    expect([await checks(), (await row(d.id))!.missing_since]).toEqual([0, null])
    zone.delete(d.record.name)
    const firstMissing = new Date(w.clock.now + DAY)
    for (let day = 1; day < LAPSE_AFTER_MISSING_DAYS; day++) {
      w.clock.now += DAY
      expect(await recheckDomain({ ...deps(), db: w.t.db, now: () => new Date(w.clock.now) }, o.org.id, d.id)).toBe('missing')
      // a second run on the same day counts nothing
      await runOne(o.org.id, d.id)
      expect(await checks()).toBe(day)
    }
    // a DNS outage on the 7th day: unknown, not missing
    zone.set(d.record.name, { fail: 'ETIMEOUT' })
    w.clock.now += DAY
    expect(await recheckDomain({ ...deps(), db: w.t.db, now: () => new Date(w.clock.now) }, o.org.id, d.id)).toBe('unavailable')
    expect([(await row(d.id))!.state, await checks()]).toEqual(['verified', 6])
    zone.delete(d.record.name)
    w.clock.now += DAY
    expect(await recheckDomain({ ...deps(), db: w.t.db, now: () => new Date(w.clock.now) }, o.org.id, d.id)).toBe('lapsed')
    const lapsed = await row(d.id)
    expect([lapsed!.state, lapsed!.missing_checks, new Date(lapsed!.lapsed_since).getTime(), new Date(lapsed!.missing_since).getTime()]).toEqual([
      'lapsed',
      LAPSE_AFTER_MISSING_DAYS,
      w.clock.now,
      firstMissing.getTime(),
    ])
    expect((await auditRows(o.org.id, 'sso.domain.lapsed')).map((r) => [r.actor_type, r.target_id, r.details])).toEqual([
      ['system', d.id, { domain: d.domain, missing_days: 7, missing_since: firstMissing.toISOString() }],
    ])
    const told = await notices(o.org.id)
    expect(told.map((n) => n.user_id).sort()).toEqual([o.owner.userId, second.userId].sort())
    expect(told[0]!.payload).toEqual({ domainId: d.id, domain: d.domain, missingSince: firstMissing.toISOString() })
    // the next days: nothing more (only verified domains are checked)
    w.clock.now += DAY
    expect(await recheckDomain({ ...deps(), db: w.t.db, now: () => new Date(w.clock.now) }, o.org.id, d.id)).toBe('skipped')
    await runOne(o.org.id, d.id)
    expect(await notices(o.org.id)).toHaveLength(2)
    expect(await auditRows(o.org.id, 'sso.domain.lapsed')).toHaveLength(1)
    // the owner publishes the record again and verifies: verified from lapsed, the history starts afresh
    publish(d)
    const owner = { ...o, owner: await w.signIn(o.owner.email) }
    const again = await verify(owner, d.id)
    expect([again.status, again.body.domain.state, again.body.domain.lapsedSince, again.body.domain.missingSince]).toEqual([200, 'verified', null, null])
    expect((await auditRows(o.org.id, 'sso.domain.verified')).map((r) => r.details.previous_state)).toEqual(['pending', 'lapsed'])
  })

  test('the job logs the check without the token; no token in any audit row or job log', async () => {
    const o = await org()
    const d = await verified(o)
    await runOne(o.org.id, d.id)
    const token = d.record.value.split('=')[1]!
    const lines = jobLog.lines
    expect(lines.some((l) => l.includes('sso_domain_check') && l.includes(d.id))).toBe(true)
    expect(lines.filter((l) => l.includes(token))).toEqual([])
    const rows = (await w.t.admin`select details::text as d from audit_events where action like 'sso.%'`) as Array<{ d: string }>
    expect(rows.filter((r) => r.d.includes(token))).toEqual([])
  })
})
