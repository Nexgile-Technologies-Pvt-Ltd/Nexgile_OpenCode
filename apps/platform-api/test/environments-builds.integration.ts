/**
 * MCH-3 against PostgreSQL with the fake provider: how a build of an environment goes on (`environments/advance.ts`, `copy.ts`, `due.ts`, `pushes.ts`)
 * when all is well, and when a machine, a copy, a worker or the package server is lost. The machines answer what each test writes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { advanceBuilds, ATTEMPTS_MAX, CLAIM_MS, COPY_TRIES_MAX, SILENT_MS } from '../src/environments/advance.ts'
import { cleanEnvironments } from '../src/environments/clean.ts'
import { beginDueBuilds } from '../src/environments/due.ts'
import type { EnvironmentsEnv } from '../src/environments/env.ts'
import { ApiError } from '../src/http/errors.ts'
import { changed, CHANGED_JOB, noteChange, pushed } from '../src/environments/pushes.ts'
import { VolumeCopyError } from '../src/modules/runners/volume-copies.ts'
import { COMMIT, environmentsWorld, goesWell, GOOD, lineOf, refuses, silent, stepsOf, type EnvironmentsWorld } from './helpers/environments-world.ts'

/** How long a machine may take to its start in this world (helpers/environments-world.ts). */
const START_LIMIT_MS = 60_000

let e: EnvironmentsWorld
const A = () => e.ctx.orgA.id

beforeAll(async () => {
  e = await environmentsWorld('envb')
})
afterAll(() => e?.close())
beforeEach(async () => {
  if (!e) return
  e.machines.says = goesWell
  e.machines.asked.length = 0
  // Environments of other tests do not take part
  await e.w.t.admin`update environment_builds set stop_asked_at = now() where is_active`
  await e.w.t.admin`update environments set next_night_at = null, wanted_at = null, wanted_cause = null`
  for (let i = 0; i < 3; i++) await e.pass()
  e.w.clock.now += 61_000
})

const builds = async (id: string) => (await e.w.t.admin`select * from environment_builds where environment_id = ${id} order by number`) as Array<Record<string, any>>
const environment = async (id: string) => ((await e.w.t.admin`select * from environments where id = ${id}`) as Array<Record<string, any>>)[0]!
const machinesOf = async (orgId = A()) => (await e.w.t.admin`select id, desired_state, state, volume_ref from workspaces where org_id = ${orgId} and kind = 'environment_build' order by created_at, id`) as Array<Record<string, any>>
const living = async (orgId = A()) => (await machinesOf(orgId)).filter((m) => m.state !== 'deleted')
const audits = async (id: string) => ((await e.w.t.admin`select action, actor_type, outcome, details from audit_events where target_type = 'environment' and target_id = ${id} order by occurred_at, id`) as Array<Record<string, any>>)
const logOf = async (buildId: string) => ((await e.w.t.admin`select lines from environment_build_log where build_id = ${buildId} order by from_seq`) as Array<{ lines: Array<{ text: string }> }>).flatMap((r) => r.lines.map((l) => l.text))
const passes = async (n: number) => { for (let i = 0; i < n; i++) await e.pass() }
/** Until a machine of the environment's newest build was asked something. */
async function until(what: () => Promise<boolean> | boolean, max = 30): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await what()) return
    await e.pass()
  }
  throw new Error('it did not come to that')
}
const stateIs = (id: string, state: string) => async () => (await builds(id)).at(-1)?.state === state

describe('a build that goes well', () => {
  test('adding an environment builds it: a machine, its steps, a copy of its disk, and nothing left of the machine', async () => {
    const { id, repositoryId } = await e.environment(A(), { folder: 'apps/shop', timeZone: 'Europe/Berlin' })
    const build = await e.finish(id)
    expect(build).toMatchObject({ number: 1, state: 'good', cause: 'added', usable: true, failure: null, bytes: 5_000_000_000, commits: [{ repositoryId, branch: 'main', commit: COMMIT }], progress: { step: 2, of: 2 } })
    expect(build.askedBy?.userId).toBe(e.ctx.members.A.admin.userId)
    expect(build.seconds).toBeGreaterThan(0)
    const [start] = e.machines.of('start')
    expect(start!.request).toMatchObject({ number: 1, folder: 'apps/shop', repositories: [{ id: repositoryId }] })
    expect(start!.request.description).toBeUndefined()
    const [row] = await builds(id)
    expect(row).toMatchObject({ copy_state: 'kept', attempt: 1, copy_tries: 1, is_active: false, claim: null })
    expect(e.fake.copied.has(row!.copy_ref)).toBe(true)
    expect(await logOf(row!.id)).toEqual(['added 1200 packages', 'built'])
    await passes(4)
    expect(await living()).toEqual([])
    // The disk of the machine goes at once: it is not kept for days as that of a workspace is
    const volumes = (await e.w.t.admin`select run_at from jobs where kind = 'runner.volume_delete' and payload ->> 'workspace_id' = ${start!.workspaceId}`) as Array<{ run_at: Date }>
    expect(volumes.length).toBe(1)
    expect(volumes[0]!.run_at.getTime()).toBeLessThanOrEqual(e.w.clock.now)
    expect((await audits(id)).map((a) => [a.action, a.actor_type, a.outcome])).toEqual([
      ['environment.created', 'user', 'success'],
      ['environment.build_started', 'user', 'success'],
      ['environment.build_ended', 'system', 'success'],
    ])
    expect((await audits(id))[2]!.details).toMatchObject({ number: 1, cause: 'added', state: 'good', attempts: 1, bytes: 5_000_000_000 })
  })

  test('a description of the organisation goes to the machine with every repository that it names', async () => {
    const [shop, api] = [await e.repository(A()), await e.repository(A())]
    const description = `repositories:\n  - ${shop.fullName}\n  - ${api.fullName}\nsteps:\n  - npm ci\n`
    const { id } = await e.environment(A(), { description, name: 'Shop and API' })
    expect((await e.finish(id)).state).toBe('good')
    expect(e.machines.of('start')[0]!.request).toMatchObject({ description, folder: '', repositories: [{ id: shop.id, fullName: shop.fullName }, { id: api.id, fullName: api.fullName }] })
  })

  test('a long log comes in parts, and none of its lines twice', async () => {
    const all = Array.from({ length: 5_000 }, (_, i) => lineOf(i + 1, `line ${i + 1}`))
    e.machines.says = (asked, { request }) => {
      if (asked === 0) return { phase: 'steps' }
      const after = request.after as number
      // One line before is told again, as after an answer that got lost
      const lines = all.slice(Math.max(0, after - 1), after + 1_000)
      return { ...(after + 1_000 >= all.length ? GOOD : { phase: 'steps' }), lines, more: after + 1_000 < all.length }
    }
    const { id } = await e.environment(A())
    expect((await e.finish(id)).state).toBe('good')
    expect(await logOf((await builds(id))[0]!.id)).toEqual(all.map((l) => l.text))
    // The parts came in a row, not one every two seconds
    expect(e.machines.of('status').length).toBeLessThan(8)
  })
})

describe('a machine that is lost', () => {
  test('one that ends in the middle: the same build begins again on a new machine, with a log of its own', async () => {
    let dead: string | null = null
    e.machines.says = (asked, call) => {
      if (asked === 0) return { phase: 'cloning' }
      if (call.workspaceId === dead) return silent()
      return dead ? goesWell(asked, call) : { phase: 'steps', lines: [lineOf(1, 'from the first machine')] }
    }
    const { id } = await e.environment(A())
    await until(async () => (await logOf((await builds(id))[0]!.id)).length > 0)
    const first = (await living())[0]!
    e.fake.kill(e.fake.activeRunnerOf(first.id)!.providerRef)
    dead = first.id
    expect(await e.finish(id)).toMatchObject({ number: 1, state: 'good' })
    const [row] = await builds(id)
    expect(row!.attempt).toBe(2)
    expect(await logOf(row!.id)).toEqual(['added 1200 packages', 'built'])
    expect(e.machines.of('start').map((a) => a.workspaceId)).not.toContain(undefined)
    expect(new Set(e.machines.of('start').map((a) => a.workspaceId)).size).toBe(2)
    await passes(4)
    expect(await living()).toEqual([])
  })

  test('one that ends before it is ready: a fresh one at once, without the wait for the start limit', async () => {
    e.fake.unhealthyNext(1)
    const { id } = await e.environment(A())
    const runner = async () => { const ws = (await living())[0]; return ws ? e.fake.activeRunnerOf(ws.id) : undefined }
    await until(async () => (await runner())?.phase === 'running')
    expect((await builds(id))[0]).toMatchObject({ state: 'starting' })
    const from = e.w.clock.now
    e.fake.kill((await runner())!.providerRef)
    expect(await e.finish(id)).toMatchObject({ number: 1, state: 'good' })
    expect((await builds(id))[0]!.attempt).toBe(2)
    expect(e.w.clock.now - from).toBeLessThan(START_LIMIT_MS / 2)
  })

  test('each one lost: the build fails after three, says so, and nothing is left', async () => {
    e.machines.says = (asked) => (asked === 0 ? { phase: 'cloning' } : { phase: 'unknown' })
    const { id } = await e.environment(A())
    const build = await e.finish(id, 120)
    expect(build).toMatchObject({ state: 'failed', failure: 'machine', usable: false })
    expect((await builds(id))[0]).toMatchObject({ attempt: ATTEMPTS_MAX, copy_ref: null })
    expect((await builds(id))[0]!.error_message).toContain(`tried on ${ATTEMPTS_MAX} machines`)
    await passes(4)
    expect(await living()).toEqual([])
  })

  test('one that does not answer has three minutes, and goes on when it is back before', async () => {
    let isAway = false
    e.machines.says = (asked, call) => (isAway ? silent() : asked < 3 ? { phase: 'steps' } : goesWell(1 + Number(asked > 6), call))
    const { id } = await e.environment(A())
    await until(stateIs(id, 'building'))
    isAway = true
    e.w.clock.now += SILENT_MS - 30_000
    await passes(3)
    expect((await builds(id))[0]).toMatchObject({ state: 'building', attempt: 1 })
    isAway = false
    expect(await e.finish(id)).toMatchObject({ state: 'good' })
    expect((await builds(id))[0]!.attempt).toBe(1)
  })

  test('silent for longer: the build goes on without it', async () => {
    e.machines.says = (asked, call) => (e.machines.of('start').length > 1 ? goesWell(asked, call) : asked === 0 ? { phase: 'steps' } : silent())
    const { id } = await e.environment(A())
    await until(async () => (await builds(id))[0]!.silent_since !== null)
    e.w.clock.now += SILENT_MS
    expect(await e.finish(id)).toMatchObject({ state: 'good' })
    expect((await builds(id))[0]!.attempt).toBe(2)
  })

  test('a machine of an older image is told as what it is, at once', async () => {
    e.machines.says = () => refuses('not_a_build')
    const { id } = await e.environment(A())
    expect(await e.finish(id)).toMatchObject({ state: 'failed', failure: 'old_image' })
    expect(e.machines.of('start').length).toBe(1)
  })

  test('a host that starts no machine: tried three times, then told', async () => {
    e.fake.failAlways('create')
    try {
      const { id } = await e.environment(A())
      expect(await e.finish(id, 400)).toMatchObject({ state: 'failed', failure: 'machine' })
    } finally {
      e.fake.heal('create')
    }
    await passes(4)
    expect(await living()).toEqual([])
  })
})

describe('a build that fails', () => {
  const failsWith = (code: string, step?: number) => (asked: number) =>
    asked === 0 ? { phase: 'cloning' } : { phase: 'failed', steps: stepsOf('done', 'failed'), lines: [lineOf(1, 'npm error')], error: { code, message: `The step ended with 1 (${code}).`, ...(step === undefined ? {} : { step }) } }

  test('changes nothing for new workspaces, and says which step it was', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    e.machines.says = failsWith('step_failed', 1)
    const app = e.freshApp()
    expect((await app.call(e.who(A()), 'POST', e.path(A(), `/${id}/builds`))).status).toBe(201)
    expect(await e.finish(id)).toMatchObject({ number: 2, state: 'failed', failure: 'step_failed', cause: 'person' })
    const shown = (await e.freshApp().call(e.who(A()), 'GET', e.path(A(), `/${id}`))).body.environment
    expect(shown).toMatchObject({ latest: { number: 2, state: 'failed' }, used: { number: 1, usable: true }, next: null })
    const details = (await e.freshApp().call(e.who(A()), 'GET', e.path(A(), `/${id}/builds/2`))).body.details
    expect(details).toMatchObject({ failedStep: 1, message: 'The step ended with 1 (step_failed).', steps: [{ state: 'done' }, { state: 'failed' }] })
    await passes(4)
    expect(await living()).toEqual([])
    expect((await builds(id))[1]).toMatchObject({ copy_ref: null })
  })

  test('an address that did not answer: again after 15 minutes, one hour and four hours, then not until the night', async () => {
    e.machines.says = failsWith('network')
    const { id } = await e.environment(A())
    await e.finish(id)
    const waits: number[] = []
    for (let i = 0; i < 3; i++) {
      const [last] = (await builds(id)).slice(-1)
      const { wanted_at: at, wanted_cause: cause } = await environment(id)
      expect(cause).toBe('retry')
      waits.push(Math.round((at.getTime() - last!.ended_at.getTime()) / 60_000))
      // The night may fall into the four hours
      await e.w.t.admin`update environments set next_night_at = null where id = ${id}`
      e.w.clock.now = at.getTime() - 5_000
      await e.pass()
      expect((await builds(id)).length).toBe(i + 1)
      await passes(2)
      expect((await builds(id)).at(-1)).toMatchObject({ number: i + 2, cause: 'retry' })
      await e.finish(id)
    }
    expect(waits).toEqual([15, 60, 240])
    expect((await environment(id)).wanted_at).toBeNull()
  })

  test('a try that goes well begins to count from nothing', async () => {
    e.machines.says = failsWith('network')
    const { id } = await e.environment(A())
    await e.finish(id)
    e.machines.says = goesWell
    e.w.clock.now = (await environment(id)).wanted_at.getTime()
    await e.pass()
    expect(await e.finish(id)).toMatchObject({ number: 2, state: 'good', cause: 'retry' })
    expect(await environment(id)).toMatchObject({ retries: 0, wanted_at: null })
  })
})

describe('the copy of the disk', () => {
  test('one that fails is begun again, and only one stays', async () => {
    e.fake.failNext('settleCopy', 1)
    const { id } = await e.environment(A())
    expect(await e.finish(id)).toMatchObject({ state: 'good' })
    const [row] = await builds(id)
    expect(row).toMatchObject({ copy_tries: 2, attempt: 1 })
    expect(e.machines.of('start').length).toBe(1)
  })

  test('three that fail end the build, and the disk goes', async () => {
    e.fake.failNext('beginCopy', COPY_TRIES_MAX)
    const { id } = await e.environment(A())
    expect(await e.finish(id)).toMatchObject({ state: 'failed', failure: 'copy', usable: false })
    const [row] = await builds(id)
    expect(row).toMatchObject({ copy_state: 'going', copy_tries: COPY_TRIES_MAX })
    await passes(4)
    expect(await living()).toEqual([])
    await cleanEnvironments(e.env)
    expect((await builds(id))[0]!.copy_state).toBe('gone')
  })

  test('no room at the host: not tried again, and the page says why', async () => {
    const copies = e.env.machines!.copies
    const asked: unknown[] = []
    const full = e.worker({ machines: { ...e.env.machines!, copies: { ...copies, begin: async (_ref, source) => { asked.push(source); throw new VolumeCopyError('no_space', 'disk quota exceeded') } } } })
    const { id } = await e.environment(A())
    for (let i = 0; i < 30 && (await builds(id))[0]!.is_active; i++) await e.pass(full)
    expect((await builds(id))[0]).toMatchObject({ state: 'failed', error_code: 'copy', copy_tries: COPY_TRIES_MAX })
    expect((await builds(id))[0]!.error_message).toContain('no room')
    // The host leaves nothing out that new workspaces want, as it does in the copy for a thread
    expect(asked).toEqual([{ orgId: A(), workspaceId: expect.any(String), isEnvironment: true }])
  })

  test('a job that died in the middle of the copy: the next one makes it, once', async () => {
    const { id } = await e.environment(A())
    for (let i = 0; i < 40 && (await e.copyJobs()) === 0; i++) await e.pass(e.env, { copies: false })
    // The job is gone with its worker, which had begun: the host has a copy that is not finished
    const [row] = await builds(id)
    expect(row).toMatchObject({ state: 'copying', copy_state: 'making', copy_tries: 1 })
    await e.w.t.admin`delete from jobs where kind = 'environments.copy'`
    await e.env.machines!.copies.begin(row!.copy_ref, { orgId: A(), workspaceId: row!.disk_of })
    e.w.clock.now += 2 * CLAIM_MS
    expect(await e.finish(id)).toMatchObject({ state: 'good' })
    expect((await builds(id))[0]).toMatchObject({ copy_ref: row!.copy_ref, copy_tries: 2, copy_state: 'kept', attempt: 1 })
  })

  test('the newest five good builds keep theirs; the one before them goes, but not while a workspace that began with it has not started', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    const first = (await builds(id))[0]!
    // A workspace that begins with it, and whose machine has not started yet
    const workspaceId = Bun.randomUUIDv7()
    await e.w.t.admin`
      insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at, environment_build_id)
      values (${workspaceId}, ${A()}, 'began with it', ${e.ctx.members.A.owner.userId}, 'interactive', 'stopped', 'pending', now(), 'none', now(), ${first.id})`
    for (let i = 2; i <= 6; i++) {
      expect((await e.freshApp().call(e.who(A()), 'POST', e.path(A(), `/${id}/builds`))).status).toBe(201)
      expect((await e.finish(id)).state).toBe('good')
    }
    expect((await builds(id)).map((b) => b.copy_state)).toEqual(['going', 'kept', 'kept', 'kept', 'kept', 'kept'])
    await cleanEnvironments(e.env)
    expect((await builds(id))[0]!.copy_state).toBe('going')
    expect(e.fake.copied.has(first.copy_ref)).toBe(true)
    await e.w.t.admin`
      insert into workspace_events (id, org_id, workspace_id, at, from_state, to_state, reason, actor_type, actor_id)
      values (${Bun.randomUUIDv7()}, ${A()}, ${workspaceId}, now(), 'starting', 'running', 'started', 'system', 'test')`
    e.fake.failNext('deleteCopy')
    await cleanEnvironments(e.env)
    expect((await builds(id))[0]!.copy_state).toBe('going')
    await cleanEnvironments(e.env)
    expect((await builds(id))[0]!.copy_state).toBe('gone')
    expect(e.fake.copied.has(first.copy_ref)).toBe(false)
    expect((await builds(id)).slice(1).every((b) => e.fake.copied.has(b.copy_ref))).toBe(true)
  })
})

describe('builds that begin by themselves', () => {
  test('each night between one and four, once, in the time zone of the environment', async () => {
    const { id } = await e.environment(A(), { timeZone: 'Asia/Kolkata' })
    await e.finish(id)
    const night = (await environment(id)).next_night_at ?? new Date(0)
    // beforeEach of another test took it away: set it as the build's end does
    const at = night.getTime() > 0 ? night : new Date(e.w.clock.now + 3_600_000)
    await e.w.t.admin`update environments set next_night_at = ${at} where id = ${id}`
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: 'numeric', hourCycle: 'h23' }).format(at))
    if (night.getTime() > 0) expect(hour >= 1 && hour < 4).toBe(true)
    e.w.clock.now = at.getTime() - 10_000
    await e.pass()
    expect((await builds(id)).length).toBe(1)
    e.w.clock.now = at.getTime()
    // Two workers at the same moment
    await Promise.all([beginDueBuilds(e.env), beginDueBuilds(e.worker()), beginDueBuilds(e.worker())])
    expect((await builds(id)).map((b) => b.cause)).toEqual(['added', 'nightly'])
    expect(await e.finish(id)).toMatchObject({ number: 2, state: 'good', cause: 'nightly' })
    const next = (await environment(id)).next_night_at
    expect(next.getTime() - at.getTime()).toBeGreaterThan(20 * 3_600_000)
    expect(next.getTime() - at.getTime()).toBeLessThan(28 * 3_600_000)
    expect((await audits(id)).at(-2)).toMatchObject({ action: 'environment.build_started', actor_type: 'system', details: { number: 2, cause: 'nightly' } })
  })

  const change = (repositoryId: string, paths: readonly string[] | null, commit = 'd'.repeat(40)) => e.w.t.db.withOrg(A(), (tx) => noteChange(e.env, tx, { repositoryId, commit, paths }))

  test('a change of the lock file, the description or a watched file, and no other', async () => {
    const { id, repositoryId } = await e.environment(A())
    await e.finish(id)
    await e.w.t.admin`update environments set watch = '{tools/**}' where id = ${id}`
    expect(await change(repositoryId, ['src/cart.ts', 'README.md'])).toBe(0)
    for (const [path, cause] of [['package-lock.json', 'lock_file'], ['.nexgile/environment.yaml', 'description'], ['tools/versions.txt', 'watched']] as const) {
      expect(await change(repositoryId, ['src/cart.ts', path])).toBe(1)
      const shown = (await e.freshApp().call(e.who(A()), 'GET', e.path(A(), `/${id}`))).body.environment
      expect(shown.next).toMatchObject({ cause, path })
      await e.pass()
      expect(await e.finish(id)).toMatchObject({ state: 'good', cause, causePath: path })
      expect((await environment(id)).wanted_at).toBeNull()
    }
  })

  test('several changes while one is built become one build after it; the commit that is built already asks for none', async () => {
    const { id, repositoryId } = await e.environment(A())
    await until(async () => (await builds(id))[0]!.commits.length > 0)
    expect(await change(repositoryId, ['package-lock.json'], COMMIT)).toBe(0)
    for (const digit of ['1', '2', '3']) expect(await change(repositoryId, ['package-lock.json'], digit.repeat(40))).toBe(1)
    expect(await e.finish(id)).toMatchObject({ number: 1, state: 'good' })
    await e.pass()
    expect((await builds(id)).map((b) => [b.number, b.cause, b.cause_commit])).toEqual([[1, 'added', null], [2, 'lock_file', '3'.repeat(40)]])
    await e.finish(id)
    await passes(3)
    expect((await builds(id)).length).toBe(2)
  })

  const pushOf = (repositoryId: string, over: Record<string, unknown> = {}) => ({
    provider: 'github' as const, orgId: A(), repositoryId, event: 'push', action: null, deliveryId: `d-${Math.random()}`, payload: {},
    push: { branch: 'main', tag: null, change: 'updated' as const, forced: false, before: 'a'.repeat(40), after: 'e'.repeat(40), files: ['package-lock.json'], complete: true, defaultBranch: 'main', ...over },
  })

  test('a push: the default branch only, told twice is one build, and nothing while the switch is off', async () => {
    const { id, repositoryId } = await e.environment(A())
    await e.finish(id)
    const env = { ...e.env, bus: undefined as never }
    expect(await pushed(env, pushOf(repositoryId, { branch: 'feature/new-lock' }))).toBe('nothing')
    expect(await pushed({ ...env, flagOn: () => false }, pushOf(repositoryId))).toBe('nothing')
    expect(await pushed(env, pushOf(Bun.randomUUIDv7()))).toBe('nothing')
    const push = pushOf(repositoryId)
    expect(await pushed(env, push)).toBe('noted')
    await e.pass()
    await until(stateIs(id, 'building'))
    // Another message of the commit that is being cloned at this moment: nobody knows yet that it is, but the end of the build does
    expect(await pushed(env, pushOf(repositoryId, { after: COMMIT }))).toBe('noted')
    await e.finish(id)
    await passes(2)
    expect((await builds(id)).map((b) => b.cause)).toEqual(['added', 'lock_file'])
  })

  test('a push that does not name all its files: the host is asked, and what it cannot say is built', async () => {
    const { id, repositoryId } = await e.environment(A())
    await e.finish(id)
    expect(await pushed({ ...e.env, bus: undefined as never }, pushOf(repositoryId, { complete: false, files: [] }))).toBe('asked')
    const [job] = (await e.w.t.admin`delete from jobs where kind = ${CHANGED_JOB} returning payload, dedupe_key`) as Array<{ payload: Record<string, any> }>
    expect(job!.payload).toEqual({ repository_id: repositoryId, before: 'a'.repeat(40), commit: 'e'.repeat(40) })
    const input = { orgId: A(), repositoryId, before: 'a'.repeat(40), commit: 'e'.repeat(40) }
    const host = () => () => { throw new Error('the host is away') }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a host that gives no answer
    const deps = { env: () => e.env, host: host as any }
    await changed(e.w.t.db, deps, input, true)
    expect(await environment(id)).toMatchObject({ wanted_cause: 'pushed', wanted_path: null })
    await e.pass()
    expect(await e.finish(id)).toMatchObject({ cause: 'pushed', causePath: null, state: 'good' })
  })
})

describe('an end that somebody asks for', () => {
  const stop = (id: string, number = 1) => e.freshApp().call(e.who(A()), 'POST', e.path(A(), `/${id}/builds/${number}/stop`))

  test('while it waits, while it builds, and while its disk is copied', async () => {
    e.machines.says = (asked) => (asked === 0 ? { phase: 'cloning' } : { phase: 'steps' })
    const waiting = await e.environment(A())
    const first = await stop(waiting.id)
    expect(first.status).toBe(200)
    expect(first.body.build).toMatchObject({ state: 'waiting', stopping: true })
    expect((await e.finish(waiting.id)).state).toBe('stopped')
    expect(e.machines.of('start')).toEqual([])

    const building = await e.environment(A())
    await until(stateIs(building.id, 'building'))
    expect((await stop(building.id)).body.build).toMatchObject({ state: 'building', stopping: true })
    // Asked twice is asked once
    expect((await stop(building.id)).status).toBe(200)
    expect(await e.finish(building.id)).toMatchObject({ state: 'stopped', failure: null, usable: false, stopping: false })
    expect(e.machines.of('stop').length).toBe(1)
    expect((await audits(building.id)).map((a) => a.action)).toEqual(['environment.created', 'environment.build_started', 'environment.build_stopped', 'environment.build_ended'])
    const again = await stop(building.id)
    expect([again.status, again.body.error.details]).toEqual([409, { reason: 'not_building' }])

    e.machines.says = goesWell
    const copying = await e.environment(A())
    await until(stateIs(copying.id, 'copying'))
    await stop(copying.id)
    expect((await e.finish(copying.id)).state).toBe('stopped')
    await passes(4)
    await cleanEnvironments(e.env)
    expect(await living()).toEqual([])
    expect((await builds(copying.id))[0]!.copy_state === 'going').toBe(false)
  })

  test('the switch goes off, and the organisation is suspended', async () => {
    e.machines.says = (asked) => (asked === 0 ? { phase: 'cloning' } : { phase: 'steps' })
    const one = await e.environment(A())
    await until(stateIs(one.id, 'building'))
    const off = e.worker({ flagOn: () => false })
    await e.pass(off)
    expect((await builds(one.id))[0]!.state).toBe('stopped')
    await e.w.t.admin`update environments set next_night_at = ${new Date(e.w.clock.now)} where id = ${one.id}`
    await e.pass(off)
    // Nothing fails night after night, and the next night is set
    expect((await builds(one.id)).length).toBe(1)
    expect((await environment(one.id)).next_night_at.getTime()).toBeGreaterThan(e.w.clock.now)
  })

  test('its repository is taken away: told in words, not built, and nights pass without a failure', async () => {
    const { id, repositoryId } = await e.environment(A())
    await e.w.t.admin`update repositories set removed_at = now() where id = ${repositoryId}`
    expect(await e.finish(id)).toMatchObject({ state: 'failed', failure: 'repository' })
    expect((await builds(id))[0]!.error_message).toContain('not connected any more')
    await e.w.t.admin`update environments set next_night_at = ${new Date(e.w.clock.now)} where id = ${id}`
    await passes(2)
    expect((await builds(id)).length).toBe(1)
    const shown = (await e.freshApp().call(e.who(A()), 'GET', e.path(A(), `/${id}`))).body.environment
    expect(shown.repositories).toMatchObject([{ id: repositoryId, removed: true }])
  })

  test('a rule keeps its code on machines of the organisation (MCH-10): told once, not each night, and built again once the rule is gone', async () => {
    const { id } = await e.environment(A())
    expect(await e.finish(id)).toMatchObject({ state: 'good' })
    let hasRule = true
    const { machines } = e.env
    const ruled = e.worker({
      machines: {
        ...machines!,
        create: (tx, machine) => {
          if (hasRule) throw new ApiError('conflict', 'This runs only on machines of the organisation: Data centre.', { details: { reason: 'only_on_machines' } })
          return machines!.create(tx, machine)
        },
        mayLieInCloud: async () => !hasRule,
      },
    })
    const night = async () => {
      await e.w.t.admin`update environments set next_night_at = ${new Date(e.w.clock.now)} where id = ${id}`
      for (let i = 0; i < 4; i++) await e.pass(ruled)
    }
    await night()
    await night()
    const told = await builds(id)
    expect(told.map((b) => [b.state, b.error_code])).toEqual([['good', null], ['failed', 'own_machines_only']])
    expect(told[1]!.error_message).toContain('Data centre')
    // Somebody who presses the button is told again
    expect((await e.freshApp().call(e.who(A()), 'POST', e.path(A(), `/${id}/builds`))).status).toBe(201)
    for (let i = 0; i < 3; i++) await e.pass(ruled)
    expect((await builds(id)).at(-1)).toMatchObject({ number: 3, state: 'failed', error_code: 'own_machines_only' })
    hasRule = false
    await night()
    expect((await builds(id)).length).toBe(4)
    expect(await e.finish(id)).toMatchObject({ number: 4, state: 'good' })
  })
})

describe('several workers', () => {
  test('five that look at the same moment make one machine, one copy and one end', async () => {
    const { id } = await e.environment(A())
    const workers = Array.from({ length: 5 }, () => e.worker())
    for (let i = 0; i < 40 && (await builds(id))[0]!.is_active; i++) {
      await Promise.all(workers.slice(1).map(async (env) => {
        await beginDueBuilds(env)
        await advanceBuilds(env, createJobQueue(e.w.t.db))
      }))
      await e.pass(workers[0])
    }
    expect((await builds(id)).map((b) => [b.state, b.attempt, b.copy_tries])).toEqual([['good', 1, 1]])
    expect(e.machines.of('start').length).toBe(1)
    expect((await audits(id)).filter((a) => a.action === 'environment.build_ended').length).toBe(1)
    expect(await logOf((await builds(id))[0]!.id)).toEqual(['added 1200 packages', 'built'])
  })

  test('30 builds whose worker dies at a random place, before or after a commit: none is lost, none is built twice', async () => {
    const seen: string[] = []
    for (let run = 0; run < 30; run++) {
      const { id } = await e.environment(A())
      let steps = 0
      let left = 1 + (run % 15)
      const dying: EnvironmentsEnv = e.worker()
      const db = dying.db
      const die = () => { throw new Error('the worker was killed') }
      dying.db = Object.create(db, {
        withOrg: {
          value: async (...args: Parameters<typeof db.withOrg>) => {
            const isLast = --left === 0
            steps++
            if (left < 0 || (isLast && run % 2 === 0)) die()
            const result = await db.withOrg(...args)
            if (isLast) die()
            return result
          },
        },
      }) as typeof db
      for (let i = 0; i < 20 && left > 0; i++) await e.pass(dying).catch(() => {})
      e.w.clock.now += 2 * CLAIM_MS
      await e.finish(id)
      const rows = await builds(id)
      expect(rows.map((b) => [b.number, b.state])).toEqual([[1, 'good']])
      expect(await logOf(rows[0]!.id)).toEqual(['added 1200 packages', 'built'])
      expect((await audits(id)).filter((a) => a.action === 'environment.build_ended').length).toBe(1)
      expect(e.fake.copied.has(rows[0]!.copy_ref)).toBe(true)
      seen.push(`${run}:${steps}`)
      await e.w.t.admin`update environments set next_night_at = null where id = ${id}`
    }
    expect(seen.length).toBe(30)
    await passes(4)
    expect(await living()).toEqual([])
    // Every copy at the host has a build that names it
    const named = new Set(((await e.w.t.admin`select copy_ref from environment_builds where copy_ref is not null and copy_state <> 'gone'`) as Array<{ copy_ref: string }>).map((r) => r.copy_ref))
    expect([...e.fake.copied.keys()].filter((ref) => !named.has(ref))).toEqual([])
  }, 120_000)
})
