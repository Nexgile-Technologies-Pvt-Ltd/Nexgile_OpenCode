/**
 * RDY-1 on PostgreSQL through platform-api, with the switches as they ship (every new part closed): Nexgile opens a part with its own command, an
 * Owner turns it on, a second running copy answers with it, and off again hides its routes at once and loses nothing. Who may do it, what is refused,
 * what is written down, and which rules hold although their part is off. Run by `bun run test:platform studio/parts` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ROUTES, STUDIO_GAPS_GROUPS, StudioPart, StudioPartRefusal, StudioParts, StudioPartStops, type AnyRouteDef, type FlagKey, type StudioGapsGroup, type StudioPartTurn } from '@nexgile/platform-client'
import { requestFor } from '../../../../test/helpers/isolation.ts'
import type { Answer, Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type IsolationFixture } from '../../../../test/isolation-fixtures.ts'
import { runAdmin } from '../../../admin/cli.ts'
import { FlagService } from '../../../flags/flags.ts'
import { flagDefinition } from '../../../flags/registry.ts'
import { dbFlagSource } from '../../../flags/store.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { accessWorld, type AccessWorld } from '../../access/__tests__/access-world.ts'
import { hostedConfig } from '../../hosted/real/__tests__/hosted-world.ts'
import { askEveryRoute } from '../../access/__tests__/ask-every-route.ts'

setDefaultTimeout(300_000)

const OPERATOR = 'ops@nexgile.test'
let s: AccessWorld
/** Two copies of the service, each with its own switches, as they run beside each other. */
let one: WorldApp
let two: WorldApp
const running: FlagService[] = []
const { logger } = createCapturingLogger({ env: 'test', version: 'test' })

async function copy(more: Parameters<AccessWorld['w']['app']>[0] = {}): Promise<WorldApp> {
  const flags = new FlagService({ env: 'test', source: dbFlagSource(s.w.t.db), logger })
  await flags.start()
  running.push(flags)
  return s.w.app({ ...more, deps: { flags, ...more?.deps } })
}

/** `bun run admin <args>`: its exit code and lines. */
async function command(...args: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const [out, err]: [string[], string[]] = [[], []]
  const code = await runAdmin(args, {}, { io: { out: (line) => void out.push(line), err: (line) => void err.push(line) }, db: s.w.t.db, config: s.w.config })
  return { code, out, err }
}
const WHY = ['--reason', 'They asked for it', '--operator', OPERATOR]
const slug = () => s.c.orgA.slug
async function changed(...args: string[]): Promise<string[]> {
  const { code, out, err } = await command(...args, ...WHY)
  if (code !== 0) throw new Error(err.join('\n'))
  for (const flags of running) await flags.reread()
  return out
}
const open = (part: string, ...reach: string[]) => changed('studio', 'open', part, ...(reach.length > 0 ? reach : ['--org', slug()]))
const close = (part: string, ...reach: string[]) => changed('studio', 'close', part, ...(reach.length > 0 ? reach : ['--org', slug()]))

const ask = (app: WorldApp, who: Person | null, method: string, rest: string, body?: unknown, orgId = s.A, headers?: Record<string, string>): Promise<Answer> =>
  app.call(who, method, `/api/v1/orgs/${orgId}/studio${rest}`, body, headers)
async function parts(app = one, who: Person = s.c.members.A.owner): Promise<StudioParts> {
  const answer = await ask(app, who, 'GET', '/parts')
  expect(answer.status).toBe(200)
  return StudioParts.parse(answer.body)
}
const partOf = async (part: StudioGapsGroup, app = one) => (await parts(app)).parts.find((found) => found.part === part)!
const turn = (part: string, body: Partial<StudioPartTurn> & { isOn: boolean }, who: Person = s.c.members.A.owner, app = one, orgId = s.A) => ask(app, who, 'PUT', `/parts/${part}`, { reason: 'We need it', number: 0, ...body }, orgId)
const refusal = (answer: Answer) => {
  expect(answer.status).toBe(409)
  return StudioPartRefusal.parse(answer.body.error.details)
}
/** The rows of the audit log from before the test: they cannot be deleted. */
let before: string[] = []
const audited = async (action: string, orgId = s.A) =>
  (await s.w.t.admin`select actor_type as "actorType", actor_id as "actorId", details from audit_events where org_id = ${orgId} and action = ${action} and not (id = any(${s.w.t.admin.array(before, 'UUID')})) order by occurred_at, id`) as Array<{ actorType: string; actorId: string; details: Record<string, unknown> }>
const gatedBy = (part: StudioGapsGroup) => flagDefinition(`studio.gaps.${part}`)!.gates!.routes ?? []

beforeAll(async () => {
  s = await accessWorld('parts')
  one = await copy()
  two = await copy()
  await changed('flags', 'set', 'studio.enabled', '--enabled', 'true', '--allow-org', slug(), '--allow-org', s.c.orgB.slug)
})
afterAll(async () => {
  for (const flags of running) await flags.stop()
  await s?.close()
})
beforeEach(async () => {
  await s.w.t.admin`delete from org_studio_parts`
  before = ((await s.w.t.admin`select id::text as id from audit_events where action like 'studio.part.%'`) as Array<{ id: string }>).map(({ id }) => id)
  await s.w.t.admin`delete from feature_flags where key like 'studio.gaps.%'`
  s.w.clock.now += 61_000
  for (const flags of running) await flags.reread()
})

describe('an Owner turns a part on and off', () => {
  test('from closed to open to on: the routes answer in both copies without a restart, the page of each member knows it, and it is written down', async () => {
    const { owner, viewer } = s.c.members.A
    expect(await partOf('org')).toEqual({ part: 'org', standing: 'closed', isOn: false, lacks: null, turned: null, number: 0, fromStart: false, asked: null })
    expect((await ask(one, owner, 'GET', '/units')).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'studio.gaps.org' } })
    expect(await open('org')).toContain('org\topened')
    // open is not on: they decide
    expect(await partOf('org')).toMatchObject({ standing: 'open', isOn: false })
    expect((await ask(one, owner, 'GET', '/units')).status).toBe(403)

    const at = performance.now()
    const answer = await turn('org', { isOn: true, reason: 'For the northern branches' })
    expect(answer.status).toBe(200)
    expect(StudioPart.parse(answer.body)).toMatchObject({ standing: 'open', isOn: true, number: 1, turned: { isOn: true, by: { id: owner.userId }, reason: 'For the northern branches' } })
    // the copy that turned it answers the next request with it, and the other one before anybody could look
    expect((await ask(one, owner, 'GET', '/units')).status).toBe(200)
    while ((await ask(two, viewer, 'GET', '/units')).status !== 200) {
      if (performance.now() - at > 5_000) throw new Error('the second copy has not heard of it after 5 s')
      await Bun.sleep(10)
    }
    console.info(`[rdy-1] the second copy answers ${(performance.now() - at).toFixed(0)} ms after "Turn on"`)
    expect((await two.call(viewer, 'GET', `/api/v1/orgs/${s.A}/flags`)).body.flags['studio.gaps.org']).toBe(true)

    expect((await turn('org', { isOn: false, reason: 'Not yet', number: 1 })).status).toBe(200)
    expect((await ask(one, owner, 'GET', '/units')).status).toBe(403)
    await Bun.sleep(300)
    expect((await ask(two, owner, 'GET', '/units')).status).toBe(403)
    expect(await audited('studio.part.turned')).toEqual([
      { actorType: 'user', actorId: owner.userId, details: { part: 'org', isOn: true, reason: 'For the northern branches' } },
      { actorType: 'user', actorId: owner.userId, details: { part: 'org', isOn: false, reason: 'Not yet' } },
    ])
    expect(await audited('studio.part.opened')).toEqual([{ actorType: 'operator', actorId: OPERATOR, details: { part: 'org', isOpen: true, reason: 'They asked for it' } }])
  })

  test('one that Nexgile had turned on for them goes off and on in the same way', async () => {
    await changed('flags', 'set', 'studio.gaps.lib', '--enabled', 'true', '--allow-org', slug())
    expect(await partOf('lib')).toMatchObject({ standing: 'on', isOn: true, number: 0 })
    expect((await turn('lib', { isOn: false })).body).toMatchObject({ isOn: false, number: 1 })
    expect((await ask(one, s.c.members.A.owner, 'GET', '/texts')).status).toBe(200)
    expect((await ask(one, s.c.members.A.owner, 'GET', '/skills')).status).toBe(403)
    expect((await turn('lib', { isOn: true, number: 1 })).body).toMatchObject({ isOn: true, number: 2 })
    expect((await ask(one, s.c.members.A.owner, 'GET', '/skills')).status).toBe(200)
  })

  test('every part is turned on, then off, then on, and no row of what was made is lost or changed', async () => {
    const { studioOfA } = askEveryRoute(s)
    // what the isolation suite makes for its requests, all of it in one organisation
    for (const id of Object.keys(ISOLATION_FIXTURES).filter((id) => id.startsWith('studio.') && !id.startsWith('studio.parts.'))) await (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]!.setup!(s.c)
    const before = await studioOfA()
    const filled = before.split(' ').filter((sum) => !sum.includes('0:0'))
    expect(filled.length).toBeGreaterThan(45)
    await open('all')
    const { parts: all } = await parts()
    expect(all.map(({ part }) => part)).toEqual([...STUDIO_GAPS_GROUPS])
    for (const { part, standing, lacks } of all) {
      expect({ part, standing, lacks }).toEqual({ part, standing: 'open', lacks: null })
      const key = `studio.gaps.${part}` as FlagKey
      const states: boolean[] = []
      for (const [number, isOn] of [true, false, true].entries()) {
        const answer = await turn(part, { isOn, number })
        expect({ part, status: answer.status, isOn: answer.body.isOn, number: answer.body.number }).toEqual({ part, status: 200, isOn, number: number + 1 })
        states.push((await one.call(s.c.members.A.viewer, 'GET', `/api/v1/orgs/${s.A}/flags`)).body.flags[key])
        s.w.clock.now += 5_000
      }
      expect({ part, states }).toEqual({ part, states: [true, false, true] })
    }
    expect(await studioOfA()).toBe(before)
    console.info(`[rdy-1] ${all.length} parts off and on again: 0 rows lost in ${filled.length} tables that hold something`)
  })

  test('while a part is off, each of its routes says so, whoever asks, and does nothing', async () => {
    const { setUp, studioOfA } = askEveryRoute(s)
    await open('all')
    const wrong: unknown[] = []
    let asked = 0
    for (const part of STUDIO_GAPS_GROUPS) {
      for (const id of gatedBy(part).filter((id) => id.startsWith('studio.'))) {
        const { input } = await setUp(id)
        const { method, path, body } = requestFor((ROUTES as Record<string, AnyRouteDef>)[id]!, input)
        const before = await studioOfA()
        // a project that is shut stays so while the part is off: only its maker hears more than that it is not there
        const answer = await one.call(path.includes('/access') && path.includes('/projects/') ? s.c.members.A.editor : s.c.members.A.owner, method, path, body)
        asked++
        // the routes that give a project to another organisation stand behind a second switch, which is off here too
        if (answer.status !== 403 || answer.body.error.code !== 'feature_disabled' || ![`studio.gaps.${part}`, 'studio.given_projects'].includes(answer.body.error.details.flag)) wrong.push({ id, status: answer.status, error: answer.body.error })
        if ((await studioOfA()) !== before) wrong.push({ id, changed: true })
        s.w.clock.now += 1_000
      }
    }
    expect(wrong).toEqual([])
    expect(asked).toBeGreaterThan(80)
  })
})

describe('what is refused', () => {
  test('one that Nexgile has not opened, one without a place, one that somebody turned meanwhile; nothing is written then', async () => {
    expect(refusal(await turn('cnx', { isOn: true }))).toMatchObject({ reason: 'closed', part: { part: 'cnx', standing: 'closed' } })
    await open('hst')
    const bare = await copy({ config: { trials: null as never, hosted: null as never } })
    expect((await parts(bare)).parts.find(({ part }) => part === 'hst')).toMatchObject({ standing: 'open', lacks: 'place', isOn: false })
    expect(refusal(await turn('hst', { isOn: true }, s.c.members.A.owner, bare)).reason).toBe('no_place')
    // a place for real work alone is one too, for the organisations that may order there (RDY-6)
    const others = await copy({ config: { trials: null as never, hosted: hostedConfig({ for: ['somebody-else'] }) } })
    expect(refusal(await turn('hst', { isOn: true }, s.c.members.A.owner, others)).reason).toBe('no_place')
    const forWork = await copy({ config: { trials: null as never, hosted: hostedConfig({ for: [slug()] }) } })
    expect((await parts(forWork)).parts.find(({ part }) => part === 'hst')).toMatchObject({ standing: 'open', lacks: null, isOn: false })
    await open('cnx')
    // two tabs: the second one still shows it as it was
    expect((await turn('cnx', { isOn: true })).status).toBe(200)
    expect((await turn('cnx', { isOn: false, number: 1 }, s.c.members.A.admin)).status).toBe(200)
    expect(refusal(await turn('cnx', { isOn: true, number: 0 }))).toMatchObject({ reason: 'turned', part: { isOn: false, number: 2, turned: { by: { id: s.c.members.A.admin.userId } } } })
    expect(await audited('studio.part.turned')).toHaveLength(2)
  })

  test('asked twice, such as after an answer that got lost: it is so already, and written once', async () => {
    await open('cnx')
    const answers = await Promise.all([turn('cnx', { isOn: true }), turn('cnx', { isOn: true }), turn('cnx', { isOn: true }, s.c.members.A.admin), turn('cnx', { isOn: true }, s.c.members.A.owner, two)])
    expect(answers.map(({ status, body }) => [status, body.isOn, body.number])).toEqual(Array(4).fill([200, true, 1]))
    expect(await audited('studio.part.turned')).toHaveLength(1)
  })

  test('closed by Nexgile again: off at once whatever they chose, and as they had it once it is open', async () => {
    await open('cnx')
    await turn('cnx', { isOn: true })
    await close('cnx')
    expect(await partOf('cnx')).toMatchObject({ standing: 'closed', isOn: false, number: 1, turned: { isOn: true } })
    expect(refusal(await turn('cnx', { isOn: true, number: 1 })).reason).toBe('closed')
    await open('cnx')
    expect(await partOf('cnx')).toMatchObject({ standing: 'open', isOn: true, number: 1 })
    // for everybody, and shut for them alone
    await open('cnx', '--everybody')
    await close('cnx')
    expect((await partOf('cnx')).standing).toBe('closed')
    expect(StudioParts.parse((await ask(one, s.c.members.B.owner, 'GET', '/parts', undefined, s.B)).body).parts.find(({ part }) => part === 'cnx')).toMatchObject({ standing: 'open', isOn: false })
  })

  test('each role, a stranger, nobody, a wrong body, and a token', async () => {
    const { owner, admin, editor, viewer } = s.c.members.A
    await open('cnx')
    for (const who of [owner, admin, editor, viewer]) expect((await parts(one, who)).parts).toHaveLength(STUDIO_GAPS_GROUPS.length)
    for (const who of [editor, viewer]) {
      expect((await turn('cnx', { isOn: true }, who)).status).toBe(403)
      expect((await ask(one, who, 'GET', '/parts/cnx/stops')).status).toBe(403)
      expect((await ask(one, who, 'POST', '/parts/hst/ask', { for: 'x' })).status).toBe(403)
    }
    const { owner: stranger } = s.c.members.B
    expect([(await ask(one, stranger, 'GET', '/parts')).status, (await turn('cnx', { isOn: true }, stranger)).status, (await ask(one, stranger, 'POST', '/parts/hst/ask', { for: 'x' })).status]).toEqual([404, 404, 404])
    expect([(await ask(one, null, 'GET', '/parts')).status, (await ask(one, null, 'PUT', '/parts/cnx', { isOn: true, reason: 'x', number: 0 })).status]).toEqual([401, 401])
    for (const body of [{ isOn: true, reason: ' ', number: 0 }, { isOn: true, reason: 'x'.repeat(201), number: 0 }, { isOn: true, reason: 'x\u202ey', number: 0 }, { isOn: 'yes', reason: 'x', number: 0 }, { isOn: true, reason: 'x' }, { isOn: true, reason: 'x', number: 0, part: 'org' }]) {
      expect((await ask(one, owner, 'PUT', '/parts/cnx', body)).status).toBe(400)
    }
    expect((await turn('xyz', { isOn: true })).status).toBe(400)
    expect(await audited('studio.part.turned')).toEqual([])
    // a reason of 200 characters, and one in another script
    expect((await turn('cnx', { isOn: true, reason: 'ä'.repeat(200) })).status).toBe(200)
    expect((await turn('cnx', { isOn: false, reason: '請求書は不要です', number: 1 }, admin)).body.turned.reason).toBe('請求書は不要です')
    // the other organisation has nothing of it
    expect(await audited('studio.part.turned', s.B)).toEqual([])
    expect((await s.w.t.admin`select count(*)::int as n from org_studio_parts where org_id = ${s.B}`)[0]).toEqual({ n: 0 })
  })

  test('without Studio there is no page, and nothing that turns a part', async () => {
    await changed('flags', 'set', 'studio.enabled', '--remove-allow-org', slug())
    try {
      expect((await ask(one, s.c.members.A.owner, 'GET', '/parts')).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'studio.enabled' } })
      expect((await turn('cnx', { isOn: true })).status).toBe(403)
    } finally {
      await changed('flags', 'set', 'studio.enabled', '--allow-org', slug())
    }
  })
})

describe('asking for a part', () => {
  test('the wish stands there until Nexgile opens it; then whoever asked hears it once, and somebody who is gone is not asked for', async () => {
    const { owner, admin } = s.c.members.A
    const wish = 'Read the tickets of our service desk'
    const asked = await ask(one, admin, 'POST', '/parts/cnx/ask', { for: wish })
    expect(StudioPart.parse(asked.body)).toMatchObject({ standing: 'closed', asked: { by: { id: admin.userId }, for: wish } })
    // the same words again are the same wish; other ones take their place
    await ask(one, admin, 'POST', '/parts/cnx/ask', { for: wish })
    expect(await audited('studio.part.asked')).toEqual([{ actorType: 'user', actorId: admin.userId, details: { part: 'cnx' } }])
    expect((await command('studio', 'parts', '--org', slug())).out.find((line) => line.includes('\tcnx\t'))).toEndWith(`asked for ${(await partOf('cnx')).asked!.at} by ${admin.email}: ${wish}`)
    expect((await command('studio', 'parts')).out.find((line) => line.startsWith('cnx\t'))).toContain('asked for by 1')

    const notices = async () => (await s.w.t.admin`select user_id::text as "userId", payload from notifications where org_id = ${s.A} and type = 'studio.part.opened'`) as Array<{ userId: string; payload: Record<string, unknown> }>
    expect(await open('cnx')).toEqual(['cnx\topened', '1 request was answered: whoever asked gets a notice and an email', expect.stringContaining('The Owners and Admins turn it on now')])
    expect(await notices()).toEqual([{ userId: admin.userId, payload: { part: 'cnx', name: 'Connect systems' } }])
    expect((await partOf('cnx')).asked).toBeNull()
    expect(refusal(await ask(one, owner, 'POST', '/parts/cnx/ask', { for: wish })).reason).toBe('open_already')
    expect(await open('cnx')).toEqual(['cnx\twas open already; nothing was changed', expect.any(String)])
    expect(await notices()).toHaveLength(1)
  })

  test('somebody asked and left: the Owners and Admins hear it', async () => {
    const gone = await s.member('gone', 'admin')
    await ask(one, gone, 'POST', '/parts/sbx/ask', { for: 'Run our own programs' })
    await s.w.t.admin`delete from memberships where org_id = ${s.A} and user_id = ${gone.userId}`
    expect((await partOf('sbx')).asked).toMatchObject({ for: 'Run our own programs' })
    await open('sbx', '--environment', 'test')
    const told = (await s.w.t.admin`select user_id::text as id from notifications where org_id = ${s.A} and type = 'studio.part.opened' and payload->>'part' = 'sbx'`) as Array<{ id: string }>
    expect(told.map(({ id }) => id).sort()).toEqual([s.c.members.A.owner.userId, s.c.members.A.admin.userId].sort())
  })
})

describe('what stops, and which rules hold all the same', () => {
  test('the page says before how much is affected: locks, rules of units, projects that are shut, waiting skills', async () => {
    const { editor, owner } = s.c.members.A
    await changed('studio', 'open', 'all', '--everybody')
    for (const part of ['org', 'lib']) await turn(part, { isOn: true })
    await s.w.t.admin`delete from studio_project_locks where org_id = ${s.A}`
    await s.w.t.admin`delete from org_unit_rules where org_id = ${s.A}`
    await s.w.t.admin`update studio_projects set access = 'everyone' where org_id = ${s.A}`
    const { id } = (await ask(one, editor, 'POST', '/projects', { title: 'Bills', files: [{ path: 'workflows/pay.yaml', content: '# How a bill is paid\nid: pay\ntitle: Pay\n' }] })).body
    expect((await ask(one, editor, 'PUT', `/projects/${id}/access`, { access: 'people', was: 'everyone' })).status).toBe(200)
    const stops = StudioPartStops.parse((await ask(one, owner, 'GET', '/parts/org/stops')).body)
    expect(stops.holds).toContainEqual({ what: 'shut_projects', count: 1 })

    // off: the project stays shut to everybody else, or a part could be turned off to look at what is not theirs
    await turn('org', { isOn: false, number: 1 })
    const other = await s.member('other', 'editor')
    expect((await ask(one, other, 'GET', `/projects/${id}`)).status).toBe(404)
    expect((await ask(one, editor, 'GET', `/projects/${id}`)).status).toBe(200)
  })

  test('a lock holds while the part is off, and somebody who turned the library off cannot write what a second person would have to approve', async () => {
    const { editor, owner, admin } = s.c.members.A
    await open('org')
    await open('lib')
    await turn('org', { isOn: true })
    const { id } = (await ask(one, editor, 'POST', '/projects', { title: 'Locked', files: [{ path: 'workflows/pay.yaml', content: '# How a bill is paid\nid: pay\ntitle: Pay\n' }] })).body
    expect((await ask(one, admin, 'POST', `/projects/${id}/locks`, { reason: 'The auditors look at it' })).status).toBe(201)
    const save = () => ask(one, editor, 'POST', `/projects/${id}/versions`, { base: 1, note: 'x', changes: [{ path: 'workflows/pay.yaml', content: '# How a bill is paid\nid: pay\ntitle: Pay at once\n' }] })
    const locked = await save()
    expect(locked.status).toBeGreaterThanOrEqual(400)
    expect(StudioPartStops.parse((await ask(one, owner, 'GET', '/parts/org/stops')).body).holds).toContainEqual({ what: 'locks', count: 1 })
    await turn('org', { isOn: false, number: 1 })
    const still = await save()
    expect([still.status, still.body.error.code]).toEqual([locked.status, locked.body.error.code])
    const text = { title: 'How we write', description: 'Our tone', body: 'Short sentences.\n' }
    expect((await ask(one, editor, 'POST', '/texts', text)).status).toBe(201)
    await turn('lib', { isOn: true })
    await turn('lib', { isOn: false, number: 1 })
    const refused = await ask(one, editor, 'POST', '/texts', { ...text, title: 'How we speak' })
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([403, 'feature_disabled', { flag: 'studio.gaps.lib' }])
  })

  test('what is counted is what is there: not what ended, was refused, or belongs to somebody else', async () => {
    const { admin } = s.w.t
    const { id } = (await ask(one, s.c.members.A.editor, 'POST', '/projects', { title: 'Counted', files: [{ path: 'workflows/pay.yaml', content: '# x\nid: pay\ntitle: Pay\n' }] })).body
    for (const table of ['studio_project_locks', 'org_unit_rules', 'studio_text_versions', 'studio_texts', 'studio_release_settings', 'studio_decision_table_versions', 'studio_mail_designs', 'studio_map_entries', 'api_tokens']) await admin`delete from ${admin(table)} where org_id = ${s.A}`
    const lock = (ended: Date | null, until: Date | null) => admin`insert into studio_project_locks (id, org_id, project_id, path, reason, version, locked_at, until, ended_at) values (${Bun.randomUUIDv7()}, ${s.A}, ${id}, ${`f${Math.random()}`}, 'x', 1, now() - interval '2 days', ${until}, ${ended})`
    await lock(null, null)
    await lock(null, new Date(Date.now() + 86_400_000))
    await lock(null, new Date(Date.now() - 86_400_000))
    await lock(new Date(), null)
    for (const number of [1, 2]) await admin`insert into org_unit_rules (org_id, unit_id, layer, number, written_at) values (${s.A}, null, 'own', ${number}, now())`
    const text = Bun.randomUUIDv7()
    await admin`insert into studio_texts (id, org_id, name, version) values (${text}, ${s.A}, 'tone', 1)`
    for (const [version, state] of [[1, 'open'], [2, 'waits']] as const) {
      await admin`insert into studio_text_versions (org_id, text_id, version, title, description, file, sha256, characters, written_at, state) values (${s.A}, ${text}, ${version}, 'Tone', 'x', 'x', ${'0'.repeat(64)}, 1, now(), ${state})`
    }
    await admin`insert into studio_release_settings (org_id, owners_needed) values (${s.A}, true)`
    const table = Bun.randomUUIDv7()
    await admin`insert into studio_decision_tables (id, org_id, name, version) values (${table}, ${s.A}, ${`t-${table}`}, 1)`
    for (const [version, state] of [[1, 'open'], [2, 'waits']] as const) {
      await admin`insert into studio_decision_table_versions (org_id, table_id, version, title, about, fits, rows, inputs, outputs, rule, state, written_at, decided_at) values (${s.A}, ${table}, ${version}, 'T', 'x', 'one', 1, 1, 1, '{}', ${state}, now(), ${state === 'waits' ? null : new Date()})`
    }
    for (const name of ['suppliers', 'buyers']) await admin`insert into studio_mail_designs (id, org_id, name, title, header_colour, button_colour, changed_at, created_at) values (${Bun.randomUUIDv7()}, ${s.A}, ${name}, 'x', '#000000', '#000000', now(), now())`
    await admin`insert into studio_maps (org_id, project_id) values (${s.A}, ${id}) on conflict do nothing`
    for (const [entry, content, state] of [['one', { known: [{ is: 1 }] }, 'approved'], ['two', {}, 'approved'], ['three', { known: [{ is: 1 }] }, 'removed']] as const) {
      await admin`insert into studio_map_entries (org_id, project_id, kind, entry_id, in_package, state, revision, content, about, title, risk, rank) values (${s.A}, ${id}, 'number', ${entry}, true, ${state}, 1, ${content}, '{}', 'x', 'low', 1)`
    }
    for (const [scopes, revoked] of [[['studio:read'], null], [['specs:read'], null], [['studio:write'], new Date()]] as const) {
      const token = Bun.randomUUIDv7()
      await admin`insert into api_tokens (id, org_id, kind, user_id, created_by, name, token_hash, display_prefix, scopes, expires_at, revoked_at, revoked_reason) values (${token}, ${s.A}, 'personal', ${s.c.members.A.owner.userId}, ${s.c.members.A.owner.userId}, 'x', ${new Bun.CryptoHasher('sha256').update(token).digest()}, 'ngp_abcd', ${admin.array([...scopes], 'TEXT')}, now() + interval '1 day', ${revoked}, ${revoked && 'revoked'})`
    }
    await admin`insert into studio_judge_severities (org_id, ready, severity, changed_at) values (${s.A}, 'tone', '{"high":1}', now())`
    const judge = Bun.randomUUIDv7()
    await admin`insert into studio_judges (id, org_id, name, version, created_at) values (${judge}, ${s.A}, 'polite', 2, now())`
    for (const [version, more] of [[1, 'severity: { high: 0 }\n'], [2, 'severity: { critical: 0 }\n']] as const) {
      await admin`insert into studio_judge_versions (org_id, judge_id, version, title, about, file, looks_at, counts_as, least, most, good_from, note, written_at) values (${s.A}, ${judge}, ${version}, 'P', '', ${`id: polite\n${more}`}, '{answer}', 'yes_no', 0, 1, 1, '', now())`
    }
    const stopsOf = async (part: StudioGapsGroup) => {
      const { stops, holds } = StudioPartStops.parse((await ask(one, s.c.members.A.owner, 'GET', `/parts/${part}/stops`)).body)
      return Object.fromEntries([...stops, ...holds].map(({ what, count }) => [what, count]))
    }
    expect(await stopsOf('org')).toMatchObject({ locks: 2, unit_rules: 1 })
    expect(await stopsOf('lib')).toEqual({ waiting_skills: 1, skill_approval: 1, owners_needed: 1 })
    expect(await stopsOf('flw')).toEqual({ waiting_tables: 1, mail_designs: 2 })
    expect(await stopsOf('dat')).toEqual({ known_answers: 1 })
    expect(await stopsOf('qua')).toMatchObject({ severities: 2 })
    expect(await stopsOf('opn')).toEqual({ tokens: 1 })
    expect(await stopsOf('mem')).toEqual({})
  })

  test('each part can be asked what stops, with everything that the isolation suite makes', async () => {
    await open('all')
    const seen = new Set<string>()
    for (const part of STUDIO_GAPS_GROUPS) {
      const answer = await ask(one, s.c.members.A.owner, 'GET', `/parts/${part}/stops`)
      expect({ part, status: answer.status }).toEqual({ part, status: 200 })
      const { stops, holds } = StudioPartStops.parse(answer.body)
      for (const { what } of [...stops, ...holds]) seen.add(`${part}.${what}`)
    }
    console.info(`[rdy-1] counted: ${[...seen].join(', ')}`)
    expect(seen.size).toBeGreaterThanOrEqual(5)
  })
})

describe('the command of operators', () => {
  test('who has what: for one organisation, for one part, for all', async () => {
    await open('cnx', '--org', slug(), '--org', s.c.orgB.slug)
    await turn('cnx', { isOn: true, reason: 'For the service desk' })
    const lines = (await command('studio', 'parts')).out
    expect(lines).toHaveLength(STUDIO_GAPS_GROUPS.length)
    expect(lines.find((line) => line.startsWith('cnx\t'))).toBe('cnx\tConnect systems\topen for all 2 organisations\tused by 1\tasked for by 0')
    expect((await command('studio', 'parts', '--part', 'cnx')).out).toEqual([
      expect.stringMatching(new RegExp(`^${slug()}\tcnx\tConnect systems\ton\tturned on .* by ${s.c.members.A.owner.email}: For the service desk$`)),
      `${s.c.orgB.slug}\tcnx\tConnect systems\topen, off`,
      'cnx\tConnect systems\topen for all 2 organisations\tused by 1\tasked for by 0',
    ])
    expect((await command('studio', 'parts', '--org', slug())).out).toHaveLength(STUDIO_GAPS_GROUPS.length)
    expect((await command('studio', 'parts', '--org', 'nobody-here')).code).toBe(1)
  })

  test('nothing is written for an organisation that does not exist, and a part that is shut for everybody is not opened', async () => {
    expect((await command('studio', 'open', 'cnx', '--org', 'nobody-here', ...WHY)).code).toBe(1)
    await changed('flags', 'set', 'studio.gaps.cnx', '--enabled', 'false')
    const { code, err } = await command('studio', 'open', 'cnx', '--org', slug(), ...WHY)
    expect([code, err.join()]).toEqual([1, expect.stringContaining('is off everywhere')])
    expect(await audited('studio.part.opened')).toEqual([])
    expect((await command('flags', 'list')).out.find((line) => line.startsWith('studio.gaps.cnx'))).toContain('OFF everywhere')
  })
})
