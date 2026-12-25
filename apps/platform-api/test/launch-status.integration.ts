/**
 * OPS-10 step 2 against PostgreSQL: the launch status counts external organisations and people as the issue defines
 * them (not deleted; not `nexgile-synthetic` or `nexgile-load-*`; not an organisation whose owners are all staff; each
 * person once, never a staff address or a deleted person), reads the last finished run of the abuse detector and
 * the retention job, and reads the stored flags. Then the real process: `GET /internal/v1/ops/launch-status` answers
 * only on the internal port, only with the operator token (401) and the operator header (400), and the public port
 * has no such path (404); and `scripts/launch-status.ts` prints the same status as JSON.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { LEGAL_VERSIONS } from '@nexgile/platform-client'
import { LAUNCH_STATUS_PATH, LaunchStatus } from '@nexgile/platform-client/internal'
import { buildLaunchStatus, readLaunchCounts } from '../src/admin/launch-status.ts'
import { testConfig } from '../src/config.ts'
import { FlagService } from '../src/flags/flags.ts'
import { dbFlagSource } from '../src/flags/store.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { APP_DIR, baseEnv, type PlatformProcess } from './helpers/process.ts'
import { platformTestDb, spawnOnDb, type PlatformTestDb } from './helpers/platform-db.ts'

const STAFF = 'nexgile.test'
const OPERATOR_TOKEN = `launch-status-operator-${randomUUID()}`

let t: PlatformTestDb
/** Every email address and id written below: none may appear in an answer. */
const written: string[] = []

async function person(email: string, o: { deleted?: boolean } = {}): Promise<string> {
  const id = randomUUID()
  written.push(id, email)
  await t.admin`insert into users (id, primary_email, deleted_at) values (${id}, ${email}, ${o.deleted ? new Date() : null})`
  return id
}

async function org(slug: string, members: Array<[string, 'owner' | 'admin' | 'editor' | 'viewer']>, o: { deleted?: boolean } = {}): Promise<string> {
  const id = randomUUID()
  written.push(id)
  await t.admin`insert into organizations (id, slug, name, deleted_at) values (${id}, ${slug}, ${`Org ${slug}`}, ${o.deleted ? new Date() : null})`
  for (const [userId, role] of members) await t.admin`insert into memberships (org_id, user_id, role) values (${id}, ${userId}, ${role})`
  return id
}

async function job(kind: string, status: 'done' | 'failed' | 'dead' | 'running', finishedAt: string | null): Promise<void> {
  await t.admin`insert into jobs (id, kind, payload, status, finished_at) values (${randomUUID()}, ${kind}, ${'{}'}::jsonb, ${status}, ${finishedAt})`
}

const flags = () => new FlagService({ env: 'test', source: dbFlagSource(t.db), logger: createCapturingLogger({ env: 'test', version: 'test' }).logger })
const statusDeps = (staffEmailDomains: string[]) => {
  const base = testConfig()
  return { config: { ...base, identity: { ...base.identity, staffEmailDomains } }, db: t.db, flags: flags(), legal: { versions: LEGAL_VERSIONS } }
}

beforeAll(async () => {
  t = await platformTestDb()
  const alice = await person('alice@customer.test')
  const bob = await person('bob@customer.test')
  const carol = await person('carol@customer.test')
  const dave = await person('dave@other.test')
  const erin = await person('erin@customer.test')
  const frank = await person('frank@customer.test')
  const gone = await person('gone@customer.test', { deleted: true })
  const noEmail = randomUUID()
  written.push(noEmail)
  await t.admin`insert into users (id, primary_email) values (${noEmail}, ${null})`
  const staffA = await person(`Ops.Lead@${STAFF.toUpperCase()}`)
  const staffB = await person(`support@${STAFF}`)

  // external: a customer's organisation with a staff member in it (the staff member is not counted)
  await org('acme', [[alice, 'owner'], [bob, 'editor'], [staffB, 'admin'], [gone, 'viewer']])
  // external: owned by staff together with a customer
  await org('shared-pilot', [[staffA, 'owner'], [dave, 'owner']])
  // external: alice again (counted once) and someone without an email address
  await org('acme-labs', [[alice, 'owner'], [noEmail, 'viewer']])
  // internal: every owner is staff, so carol, only a member here, is not an external person
  await org('nexgile-team', [[staffA, 'owner'], [staffB, 'owner'], [carol, 'editor']])
  // internal: OPS-04's synthetic organisation and OPS-08's load-test organisations
  await org('nexgile-synthetic', [[erin, 'owner']])
  await org('nexgile-load-01', [[frank, 'owner']])
  await org('nexgile-load-02', [[frank, 'owner']])
  // deleted
  await org('closed-shop', [[frank, 'owner']], { deleted: true })

  await job('abuse.detect', 'done', '2026-12-02T09:50:00Z')
  await job('abuse.detect', 'done', '2026-12-02T09:55:00Z')
  await job('abuse.detect', 'failed', '2026-12-02T09:58:00Z')
  await job('abuse.detect', 'running', null)
  await job('privacy.retention', 'dead', '2026-12-02T03:00:00Z')
  await job('other.kind', 'done', '2026-12-02T10:00:00Z')

  await t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.terminal', ${{ enabled: false }}::jsonb, now(), 'ops@nexgile.test'), ('cloud.beta_allowlist', ${{ enabled: true, percent: 100 }}::jsonb, now(), 'ops@nexgile.test')`
})

afterAll(async () => {
  await t?.drop()
})

describe('the counts and last runs', () => {
  test('external organisations and people: not deleted, not synthetic or load-test, not owned only by staff; each person once', async () => {
    expect(await readLaunchCounts(t.db, [STAFF])).toEqual({
      // acme, shared-pilot, acme-labs
      externalOrgs: 3,
      // alice, bob, dave and the person without an email: not the staff, not the deleted person, not carol
      externalUsers: 4,
      abuseDetectorLastRunAt: '2026-12-02T09:55:00.000Z',
      // a dead run is not a finished run
      retentionJobLastRunAt: null,
    })
  })

  test('without staff domains every organisation that is not synthetic, load-test or deleted counts, with all its people', async () => {
    expect(await readLaunchCounts(t.db, [])).toMatchObject({ externalOrgs: 4, externalUsers: 7 })
  })

  test('the newest done run of the retention job, once it finished', async () => {
    await job('privacy.retention', 'done', '2026-12-02T03:10:00Z')
    expect((await readLaunchCounts(t.db, [STAFF])).retentionJobLastRunAt).toBe('2026-12-02T03:10:00.000Z')
  })

  test('buildLaunchStatus reads the stored flags: a kill switch off, the beta allow-list on', async () => {
    const status = LaunchStatus.parse(await buildLaunchStatus(statusDeps([STAFF])))
    expect(status.flags.find((f) => f.key === 'cloud.terminal')).toEqual({ key: 'cloud.terminal', enabled: false, killSwitch: true })
    expect(status.betaAllowlist).toBe(true)
    expect(status).toMatchObject({ env: 'test', externalOrgs: 3, externalUsers: 4 })
    const text = JSON.stringify(status)
    for (const value of written) expect(text).not.toContain(value)
  })
})

describe('the route and the script on the real process', () => {
  let p: PlatformProcess
  let internal = ''
  let publicBase = ''
  beforeAll(async () => {
    p = spawnOnDb(t.url, { PLATFORM_ROLE: 'api', PLATFORM_OPERATOR_TOKEN: OPERATOR_TOKEN, PLATFORM_STAFF_EMAIL_DOMAINS: STAFF })
    const ports = await p.waitForListening()
    internal = `http://127.0.0.1:${ports.internalPort}`
    publicBase = `http://127.0.0.1:${ports.publicPort}`
  }, 120_000)
  afterAll(() => {
    p?.kill('SIGKILL')
  })

  const get = async (base: string, headers: Record<string, string>) => {
    const res = await fetch(`${base}${LAUNCH_STATUS_PATH}`, { headers })
    const text = await res.text()
    return { status: res.status, text, code: (JSON.parse(text || '{}') as { error?: { code?: string } }).error?.code }
  }
  const auth = { authorization: `Bearer ${OPERATOR_TOKEN}`, 'x-nexgile-operator': 'launch-check' }

  test('200 with the operator token and header on the internal port: the counts, never a name, an email or an id', async () => {
    const res = await get(internal, auth)
    expect(res.status).toBe(200)
    const status = LaunchStatus.parse(JSON.parse(res.text))
    expect(status).toMatchObject({ env: 'test', externalOrgs: 3, externalUsers: 4, betaAllowlist: true, abuseDetectorLastRunAt: '2026-12-02T09:55:00.000Z', retentionJobLastRunAt: '2026-12-02T03:10:00.000Z' })
    for (const value of written) expect(res.text).not.toContain(value)
  })

  test('401 without the token or with a wrong one, 400 without the operator header', async () => {
    expect(await get(internal, {})).toMatchObject({ status: 401, code: 'unauthenticated' })
    expect(await get(internal, { 'x-nexgile-operator': 'launch-check' })).toMatchObject({ status: 401, code: 'unauthenticated' })
    expect(await get(internal, { ...auth, authorization: 'Bearer wrong-token' })).toMatchObject({ status: 401, code: 'unauthenticated' })
    expect(await get(internal, { authorization: auth.authorization })).toMatchObject({ status: 400, code: 'bad_request' })
  })

  test('the public port has no such path, even with the token (404)', async () => {
    expect(await get(publicBase, auth)).toMatchObject({ status: 404 })
  })

  test('scripts/launch-status.ts prints the same status as JSON', async () => {
    const proc = Bun.spawn(['bun', 'scripts/launch-status.ts'], {
      cwd: APP_DIR,
      env: baseEnv({ NEXGILE_ENV: 'test', DATABASE_URL: t.url, NEXGILE_TEST_FAKE_DB: '0', PLATFORM_STAFF_EMAIL_DOMAINS: STAFF }),
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    expect({ code, err }).toEqual({ code: 0, err: '' })
    const printed = LaunchStatus.parse(JSON.parse(out))
    const served = LaunchStatus.parse(JSON.parse((await get(internal, auth)).text))
    expect(printed).toEqual(served)
    for (const value of written) expect(out).not.toContain(value)
  })

  test('the script exits 1 naming the database it cannot reach', async () => {
    const proc = Bun.spawn(['bun', 'scripts/launch-status.ts'], {
      cwd: APP_DIR,
      env: baseEnv({ NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none', NEXGILE_TEST_FAKE_DB: '0' }),
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    expect(code).toBe(1)
    expect(out).toBe('')
    expect(err).toContain('launch-status: cannot reach the database of DATABASE_URL')
  })
})
