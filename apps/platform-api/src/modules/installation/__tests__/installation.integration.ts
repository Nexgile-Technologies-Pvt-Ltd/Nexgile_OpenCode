/**
 * CTL-10 (#2390): what an installation for one organisation lets out, who switches it, and its versions. Run by `bun run test:platform`.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Installation as InstallationAnswer, type InstallationUpdate, OUTGOING_KINDS, type OutgoingKind } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { type Answer, orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext, uniqueEmail, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import type { PlatformConfig } from '../../../config.ts'
import { safeFetch } from '../../../http/safe-fetch.ts'
import { createLogger } from '../../../observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../../../specs/store.ts'
import { allowedInside, fetchOut, isClosed, leave, onHeldBack, setAllowedInside, setClosed } from '../gate.ts'
import { Installation } from '../installation.ts'
import { NO_INSTALLATION } from '../settings.ts'
import type { NamedVersion } from '../versions.ts'

const sha = (n: number) => String(n).padStart(40, '0')
const KNOWN: NamedVersion[] = [1, 2, 3, 4].map((n) => ({ name: `2026.${n + 6}.0`, commit: sha(n), from: `2026-${String(n + 6).padStart(2, '0')}-15`, postgres: 16 }))
const LATER: NamedVersion = { name: '2026.11.0', commit: sha(5), from: '2026-11-15', postgres: 16 }

let w: OrgsWorld
let ctx: TwoOrgContext
/** When everybody signed in: a switch wants that to be fresh, and some tests let time pass. */
let signedInAt = 0
let service: ReturnType<typeof Bun.serve>
/** What the update service answers, and what it was asked. */
let answers: () => Response
let asked: Array<{ path: string; headers: Record<string, string> }> = []
const apps: WorldApp[] = []

/** A copy of the platform in an installation for one organisation, on the same database. */
async function own(installation: Partial<PlatformConfig['installation']> = {}, config: Partial<PlatformConfig> = {}): Promise<WorldApp> {
  const whole = { ...w.app().deps.config, ...config, singleOrg: true, installation: { ...NO_INSTALLATION, updatesUrl: `http://127.0.0.1:${service.port}/versions.json`, version: '2026.8.0', ...installation } }
  const logger = createLogger({ service: 'test', env: 'test', version: 'test', level: 'error', format: 'json', write: () => {} } as never)
  const app = w.app({ config: whole, deps: { installation: new Installation({ config: whole, db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }), logger, now: () => w.clock.now, known: KNOWN }) } })
  await app.deps.installation.start()
  apps.push(app)
  return app
}

beforeAll(async () => {
  service = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(request) {
      asked.push({ path: new URL(request.url).pathname + new URL(request.url).search, headers: Object.fromEntries(request.headers) })
      return answers()
    },
  })
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'own')
  signedInAt = w.clock.now
})
beforeEach(async () => {
  asked = []
  w.clock.now = signedInAt
  answers = () => Response.json({ versions: [...KNOWN, LATER] })
  await w.t.admin`delete from org_outgoing`
  await w.t.admin`delete from org_update_looks`
})
afterEach(async () => {
  for (const app of apps.splice(0)) await app.deps.installation.stop()
  setClosed([])
})
afterAll(async () => {
  service?.stop(true)
  await w?.close()
})

const pathOf = (rest = '') => `/api/v1/orgs/${ctx.orgA.id}/installation${rest}`
const said = (answer: Answer) => [answer.status, answer.body.error?.code, answer.body.error?.details?.reason]
const stateOf = (answer: Answer, kind: OutgoingKind) => InstallationAnswer.parse(answer.body).outgoing.find((one) => one.kind === kind)?.state
const audits = async () => (await w.t.admin`select actor_id, details from audit_events where org_id = ${ctx.orgA.id} and action = 'installation.outgoing_switched' order by occurred_at, id`) as Array<{ actor_id: string; details: object }>
async function until(holds: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + 5_000
  while (!(await holds())) {
    if (Date.now() > end) throw new Error('It did not come to that within 5 seconds')
    await Bun.sleep(20)
  }
}
const ROUTES: ReadonlyArray<readonly [string, string, unknown]> = [['GET', '', undefined], ['PUT', '/outgoing', { kind: 'updates', isOn: true }], ['POST', '/look', undefined], ['GET', '/update?version=2026.9.0', undefined]]

describe('what may go out', () => {
  test('at first our own services are off and the rest is on; the page names the hosts of the settings, and every kind once', async () => {
    const app = await own({ errorReportsUrl: 'https://errors.test' })
    const answer = await app.call(ctx.members.A.owner, 'GET', pathOf())
    expect([answer.status, answer.text]).toEqual([200, answer.text])
    const view = InstallationAnswer.parse(answer.body)
    expect(view.outgoing.map((one) => one.kind)).toEqual([...OUTGOING_KINDS])
    expect(view.outgoing.filter((one) => one.state === 'off').map((one) => one.kind)).toEqual(['updates', 'error_reports'])
    expect(view.outgoing.filter((one) => one.state === 'always').map((one) => one.kind)).toEqual(['sign_in', 'own_cloud'])
    expect(view.outgoing.find((one) => one.kind === 'error_reports')?.hosts).toEqual(['errors.test'])
    expect(view.outgoing.find((one) => one.kind === 'mail')?.state).toBe('not_set_up')
    expect(view.asked).toBeNull()
    expect([isClosed('updates'), isClosed('error_reports'), isClosed('model'), isClosed('git_host'), isClosed('sign_in')]).toEqual([true, true, false, false, false])
  })

  test('a switch counts for the calls at once, in each copy of the platform, and stays after a new start', async () => {
    const [one, other] = [await own(), await own()]
    const calls = { n: 0 }
    const call = () => safeFetch('https://git.acme.test/x', { out: 'git_host', resolve: async () => ['198.51.100.7'], allowAddresses: ['198.51.100.0/24'], fetch: async () => { calls.n++; return new Response('ok') } })
    expect((await call()).text()).toBe('ok')
    const off = await one.call(ctx.members.A.admin, 'PUT', pathOf('/outgoing'), { kind: 'git_host', isOn: false })
    expect([off.status, stateOf(off, 'git_host')]).toEqual([200, 'off'])
    await until(() => isClosed('git_host'))
    await expect(call()).rejects.toMatchObject({ reason: 'closed', detail: 'git_host' })
    await expect(fetchOut('git_host', async () => new Response('no'))('https://x.test')).rejects.toMatchObject({ kind: 'git_host' })
    expect(() => leave('git_host')).toThrow('lets no calls out to git host')
    expect(calls.n).toBe(1)
    // the gate belongs to the process, so what the other copy does is seen after it reads alone
    await one.deps.installation.stop()
    setClosed([])
    await other.deps.installation.reread()
    expect(isClosed('git_host')).toBe(true)
    const view = await other.call(ctx.members.A.owner, 'GET', pathOf())
    expect(InstallationAnswer.parse(view.body).outgoing.find((line) => line.kind === 'git_host')).toMatchObject({ state: 'off', changed: { by: { id: ctx.members.A.admin.userId } } })
    expect((await other.call(ctx.members.A.owner, 'PUT', pathOf('/outgoing'), { kind: 'git_host', isOn: true })).status).toBe(200)
    await until(() => !isClosed('git_host'))
    expect((await call()).text()).toBe('ok')
  })

  test('the part of the company\'s network that the setting names is open from the start for the programs that people connect, and for nothing else', async () => {
    expect(allowedInside('sources')).toEqual([])
    const { config, db, auditSink, logger } = w.app().deps
    const inside = new Installation({ config: { ...config, singleOrg: true, dataHosts: { allowPrivateAddresses: ['10.20.0.0/24'] } }, db, auditSink, logger, now: Date.now })
    await inside.start()
    try {
      expect(OUTGOING_KINDS.filter((kind) => allowedInside(kind).length > 0)).toEqual(['sources'])
      expect(allowedInside('sources')).toEqual(['10.20.0.0/24'])
    } finally {
      await inside.stop()
      setAllowedInside({})
    }
  })

  test('what the proxy or the certificates of the company hold back stands in the log, each host once in ten minutes', async () => {
    const { config, db, auditSink } = w.app().deps
    const said: string[] = []
    const logger = { warn: (_words: string, about: { event?: string; host?: string; why?: string }) => void (about.event === 'installation_call_held_back' && said.push(`${about.host} ${about.why}`)), info: () => {}, error: () => {} } as never
    let at = 1_000_000
    const watched = new Installation({ config: { ...config, singleOrg: true }, db, auditSink, logger, now: () => at })
    const refused = () => safeFetch('https://git.nowhere.test/api', { out: 'git_host', resolve: async () => ['93.184.216.34'], fetch: async () => { throw Object.assign(new Error('Proxy refused to open a tunnel: 403 Forbidden'), { code: 'ERR_PROXY_TUNNEL' }) } }).catch(() => null)
    await watched.start()
    try {
      for (let times = 0; times < 3; times++) await refused()
      expect(said).toEqual(['git.nowhere.test proxy_refused'])
      at += 10 * 60_000
      await refused()
      expect(said).toHaveLength(2)
    } finally {
      await watched.stop()
      setAllowedInside({})
      onHeldBack(() => {})
    }
  })

  test('before the database said anything, and while it cannot be asked, nothing opens', async () => {
    const config = { ...w.app().deps.config, singleOrg: true, installation: NO_INSTALLATION }
    const broken = { ...w.t.db, system: async () => { throw new Error('away') }, listen: async () => { throw new Error('away') } } as unknown as typeof w.t.db
    const logger = { warn: () => {}, info: () => {}, error: () => {} } as never
    const alone = new Installation({ config, db: broken, auditSink: w.app().deps.auditSink, logger, now: Date.now })
    await alone.start()
    expect([isClosed('model'), isClosed('mail'), isClosed('updates'), isClosed('sign_in'), isClosed('own_cloud')]).toEqual([true, true, true, false, false])
    await alone.stop()
  })

  test('the same twice, and ten at once, is one change with one line in the audit log', async () => {
    const app = await own()
    const before = (await audits()).length
    const all = await Promise.all(Array.from({ length: 10 }, () => app.call(ctx.members.A.owner, 'PUT', pathOf('/outgoing'), { kind: 'chat', isOn: false })))
    expect(all.map((one) => one.status)).toEqual(Array(10).fill(200))
    await app.call(ctx.members.A.owner, 'PUT', pathOf('/outgoing'), { kind: 'chat', isOn: false })
    // as it is anyway
    await app.call(ctx.members.A.owner, 'PUT', pathOf('/outgoing'), { kind: 'push', isOn: true })
    expect((await audits()).slice(before)).toEqual([{ actor_id: ctx.members.A.owner.userId, details: { kind: 'chat', is_on: false } }])
  })

  test('what the setting closed stays closed, what has no address cannot be opened, and nobody locks themselves out', async () => {
    const app = await own({ closed: ['weaknesses', 'updates'], updatesUrl: null })
    const view = await app.call(ctx.members.A.owner, 'GET', pathOf())
    expect([stateOf(view, 'weaknesses'), stateOf(view, 'updates')]).toEqual(['locked', 'locked'])
    const put = (kind: OutgoingKind, isOn: boolean) => app.call(ctx.members.A.owner, 'PUT', pathOf('/outgoing'), { kind, isOn })
    expect(said(await put('weaknesses', true))).toEqual([409, 'conflict', 'locked'])
    expect(said(await put('error_reports', true))).toEqual([409, 'conflict', 'not_set_up'])
    expect(said(await put('sign_in', false))).toEqual([409, 'conflict', 'always'])
    expect(said(await put('own_cloud', false))).toEqual([409, 'conflict', 'always'])
    expect([isClosed('weaknesses'), isClosed('sign_in')]).toEqual([true, false])
  })
})

describe('who may', () => {
  test('Owners and Admins of the organisation, never a token, a guest, somebody of another organisation or a stranger', async () => {
    const app = await own()
    const { A, B } = ctx.members
    const guest = await w.signIn(uniqueEmail('gus'))
    const project = await w.t.db.withOrg(
      ctx.orgA.id,
      (tx) => createProject(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: A.owner.userId, source: 'person' }, { name: 'Shop', key: 'SHOP', description: null as never, visibility: 'private' }),
      { userId: A.owner.userId, name: 'test' },
    )
    await guestRows(w.t.admin, { orgId: ctx.orgA.id, projectId: project.id, by: A.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    const token = await mintToken(w, ctx.orgA.id, A.owner, ['org:read'])
    for (const [method, rest, body] of ROUTES) {
      for (const who of [A.editor, A.viewer]) expect([rest, ...said(await app.call(who, method, pathOf(rest), body))]).toEqual([rest, 403, 'forbidden', undefined])
      for (const who of [B.owner, guest]) expect([rest, ...said(await app.call(who, method, pathOf(rest), body))]).toEqual([rest, 404, 'not_found', undefined])
      expect([rest, (await app.call(null, method, pathOf(rest), body)).status]).toEqual([rest, 401])
      expect([rest, [401, 403].includes((await callWith(app, token, method, pathOf(rest), body)).status)]).toEqual([rest, true])
      expect([rest, (await app.call(A.admin, method, pathOf(rest), body)).status]).toEqual([rest, 200])
    }
  })

  test('a switch wants a sign-in of the last five minutes', async () => {
    const app = await own()
    w.clock.now += 6 * 60_000
    try {
      expect(said(await app.call(ctx.members.A.owner, 'PUT', pathOf('/outgoing'), { kind: 'updates', isOn: true })).slice(0, 2)).toEqual([401, 'reauth_required'])
      expect((await app.call(ctx.members.A.owner, 'GET', pathOf())).status).toBe(200)
    } finally {
      w.clock.now -= 6 * 60_000
    }
  })

  test('where several organisations share the product there is nothing of this, for nobody', async () => {
    const hosted = w.app()
    for (const [method, rest, body] of ROUTES) expect([rest, ...said(await hosted.call(ctx.members.A.owner, method, pathOf(rest), body))]).toEqual([rest, 404, 'not_found', undefined])
    const me = async (app: WorldApp, who: Person) => (await app.call(who, 'GET', '/api/v1/me')).body.isSingleOrg
    expect([await me(hosted, ctx.members.A.owner), await me(await own(), ctx.members.A.owner)]).toEqual([undefined, true])
  })

  test('a wrong body names its field', async () => {
    const app = await own()
    for (const [body, field] of [[undefined, 'body'], [{}, 'body.kind'], [{ kind: 'x', isOn: true }, 'body.kind'], [{ kind: 'updates', isOn: 'yes' }, 'body.isOn'], [{ kind: 'updates', isOn: true, more: 1 }, 'body.more']] as const) {
      const answer = await app.call(ctx.members.A.owner, 'PUT', pathOf('/outgoing'), body)
      expect([field, answer.status, answer.text.includes(`"${field}"`)]).toEqual([field, 400, true])
    }
    for (const version of ['', 'x', '2026.13.0', "2026.9.0'--"]) expect((await app.call(ctx.members.A.owner, 'GET', pathOf(`/update?version=${encodeURIComponent(version)}`))).status).toBe(400)
  })
})

describe('versions', () => {
  const look = (app: WorldApp) => app.call(ctx.members.A.owner, 'POST', pathOf('/look'))
  const allow = async (app: WorldApp) => {
    expect((await app.call(ctx.members.A.owner, 'PUT', pathOf('/outgoing'), { kind: 'updates', isOn: true })).status).toBe(200)
    await until(() => !isClosed('updates'))
  }

  test('the update service is asked only when its switch is on, and hears nothing of this installation', async () => {
    // a day on which 2026.8.0 still has support, whenever this runs
    w.clock.now = Math.min(w.clock.now, Date.parse('2027-02-15T12:00:00Z'))
    const app = await own({}, { version: sha(2) })
    expect(said(await look(app))).toEqual([409, 'conflict', 'off'])
    expect(asked).toEqual([])
    await allow(app)
    const view = InstallationAnswer.parse((await look(app)).body)
    expect(view.version).toEqual({
      running: { name: '2026.8.0', from: '2026-08-15', supportedUntil: '2027-02-15' }, build: '000000000000', isSupported: true,
      newer: [{ name: '2026.11.0', from: '2026-11-15', supportedUntil: '2027-05-15' }, { name: '2026.10.0', from: '2026-10-15', supportedUntil: '2027-04-15' }, { name: '2026.9.0', from: '2026-09-15', supportedUntil: '2027-03-15' }],
    })
    expect(view.asked).toMatchObject({ isAnswered: true })
    expect(asked).toHaveLength(1)
    expect(asked[0]!.path).toBe('/versions.json')
    expect(Object.keys(asked[0]!.headers).sort()).toEqual(['accept', 'accept-encoding', 'connection', 'host', 'user-agent'])
    expect(JSON.stringify(asked)).not.toContain('2026.8')
    expect(asked[0]!.headers['user-agent']).toBe('nexgile-platform')
  })

  test('one that does not answer, or answers nonsense, leaves what was known, and the page says when it was asked', async () => {
    const app = await own()
    await allow(app)
    await look(app)
    for (const bad of [() => new Response('no', { status: 503 }), () => new Response('<html>'), () => Response.json({ versions: [{ name: 'x' }] }), () => Response.json({ versions: [], pad: 'x'.repeat(300_000) }), () => Response.redirect('https://elsewhere.test/')]) {
      answers = bad
      w.clock.now += 60_000
      const view = InstallationAnswer.parse((await look(app)).body)
      expect([view.asked?.isAnswered, view.version.newer.map((one) => one.name)]).toEqual([false, ['2026.11.0', '2026.10.0', '2026.9.0']])
      expect(view.asked?.at).toBe(new Date(w.clock.now).toISOString())
    }
  })

  test('what runs here is known by the name that it was given, else by its commit, and says when its support is over', async () => {
    const view = async (app: WorldApp) => InstallationAnswer.parse((await app.call(ctx.members.A.owner, 'GET', pathOf())).body).version
    expect((await view(await own({ version: null }, { version: sha(3) }))).running?.name).toBe('2026.9.0')
    expect(await view(await own({ version: null }, { version: 'dev' }))).toEqual({ running: null, build: 'dev', isSupported: null, newer: [] })
    expect(await view(await own({ version: '2020.1.0' }))).toMatchObject({ running: null })
    const before = w.clock.now
    w.clock.now = Date.parse('2027-02-16T00:00:00Z')
    try {
      const app = await own()
      const answer = await app.deps.db.withOrg(ctx.orgA.id, (tx) => app.deps.installation.view(tx))
      expect(answer.version.isSupported).toBe(false)
    } finally {
      w.clock.now = before
    }
  })

  test('a version can follow the three before it; a database that is too old, or stands half way, is said', async () => {
    const app = await own({ version: '2026.7.0' })
    await allow(app)
    await look(app)
    const update = async (name: string) => (await app.call(ctx.members.A.owner, 'GET', pathOf(`/update?version=${name}`)))
    const ready = (await update('2026.10.0')).body as InstallationUpdate
    expect(ready).toEqual({ version: { name: '2026.10.0', from: '2026-10-15', supportedUntil: '2027-04-15' }, isReady: true, checks: [{ check: 'path', isGood: true, detail: null }, { check: 'database', isGood: true, detail: null }, { check: 'changes', isGood: true, detail: null }] })
    const far = (await update('2026.11.0')).body as InstallationUpdate
    expect([far.isReady, far.checks[0]]).toEqual([false, { check: 'path', isGood: false, detail: '2026.10.0' }])
    for (const none of ['2026.7.0', '2026.6.0', '2030.1.0']) expect((await update(none)).status).toBe(404)

    answers = () => Response.json({ versions: [...KNOWN, { ...LATER, name: '2026.10.1', postgres: 99 }] })
    w.clock.now += 60_000
    await look(app)
    const old = (await update('2026.10.1')).body as InstallationUpdate
    expect(old.checks.find((one) => one.check === 'database')).toMatchObject({ isGood: false, detail: expect.stringMatching(/^\d\d 99$/) })
  })
})
