/**
 * A trial from the press to the proof that nothing is left (HST-1), on a real PostgreSQL and the platform's fake of a place for machines: made, put to sleep, woken, ended, and all of
 * it once more with something failing at every step.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { StudioTrialLook } from '@nexgile/platform-client'
import { FlagService } from '../../../flags/flags.ts'
import { dbFlagSource } from '../../../flags/store.ts'
import type { MockHostOp } from '../../../modules/runners/providers/mock-host.ts'
import type { RunnerHostErrorCode } from '../../../modules/runners/providers/runner-host.ts'
import { through } from '../../../../test/helpers/through.ts'
import { stepTrial, watchTrials } from '../jobs.ts'
import { TRIAL_RUNTIME_NAME } from '../service.ts'
import { AFTER_END_MS, DAY, GIVE_UP_MS, workOnTrial } from '../steps.ts'
import { claimTrial, Moved, readTrial, setUrl } from '../store.ts'
import { trialsWorld, type TrialsWorld } from './trials-world.ts'

const MINUTE = 60_000
let all: TrialsWorld
beforeAll(async () => {
  all = await trialsWorld()
}, 120_000)
afterAll(() => all?.close())
afterEach(() => all.clear())

const rowOf = async (id: string) => (await all.w.t.admin`select * from studio_trials where id = ${id}`)[0]!
const runtimesOf = async (org = all.c.orgA.id) => (await all.w.t.admin`select id from studio_runtimes where org_id = ${org}`).length
const actionsOf = async (id: string): Promise<string[]> => (await all.w.t.admin`select action from audit_events where target_id = ${id} order by occurred_at, id`).map(({ action }: { action: string }) => action)

test('made, used, asleep, awake, ended, and the page says each of it', async () => {
  const { c, w, host } = all
  const { owner, viewer } = c.members.A
  const nothing = await all.look()
  expect(nothing).toMatchObject({ trial: null, offer: { place: 'Europe (Frankfurt)', days: 14, limitUsd: '20', idleMinutes: 30, left: 3 }, may: { use: true, end: false, operate: false } })
  const asked = await all.ask()
  const { id } = asked.trial!
  const { runtime_id: runtimeId } = await rowOf(id)
  expect(asked.trial).toMatchObject({ state: 'making', askedBy: { id: owner.userId }, steps: ['space', 'database', 'answers', 'connected'].map((step) => ({ step, doneAt: null })), endsAt: new Date(w.clock.now + 14 * DAY).toISOString(), limitUsd: '20', spentUsd: '0' })
  await all.run(id, 'ready')
  const ready = await all.look(viewer)
  expect(StudioTrialLook.parse(ready)).toEqual(ready)
  expect(ready.trial).toMatchObject({ state: 'ready', version: '1.14.0', problem: null, ended: null })
  expect(ready.trial!.steps.every(({ doneAt }) => doneAt !== null)).toBe(true)
  expect(ready.may).toEqual({ use: false, end: false, operate: false })
  // one machine with one volume; what it was told at its start is not at the place any more
  expect([host.sandboxes.size, host.volumes.size]).toEqual([1, 1])
  expect(all.left().filter((name) => host.secrets.has(name) && Object.keys(host.secrets.get(name)!.files).includes('runner-credential'))).toEqual([])
  const list = await w.call(owner, 'GET', `/api/v1/orgs/${c.orgA.id}/studio/runtimes`)
  expect(list.body.runtimes).toMatchObject([{ id: runtimeId, name: 'Trial Runtime (hosted by Nexgile)' }])

  // nobody used it for half an hour: the machine goes, the volume stays
  await all.run(id, 'sleeping')
  await all.run(id, '', all.env, () => host.sandboxes.size === 0)
  expect([host.sandboxes.size, host.volumes.size]).toEqual([0, 1])
  expect((await rowOf(id)).keys_encrypted).toBeNull()
  expect(Number((await rowOf(id)).awake_seconds)).toBeGreaterThanOrEqual(30 * 60)

  const began = w.clock.now
  const woken = await w.call(owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/trial/wake`, {})
  expect(woken.body.trial.state).toBe('waking')
  await all.run(id, 'ready')
  expect(w.clock.now - began).toBeLessThan(20_000)
  // the same Runtime, with other keys
  expect((await all.look()).trial).toMatchObject({ id, readyAt: ready.trial!.readyAt })
  expect((await rowOf(id)).runtime_id).toBe(runtimeId)
  expect(new Set(all.keys.map(({ door }) => door)).size).toBe(2)
  expect(all.keys[1]!.code).toBeNull()

  const ended = await w.call(owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/trial/end`, { trialId: id })
  expect(ended.body.trial.state).toBe('ending')
  await all.run(id, 'ended')
  const over = await all.look()
  expect(over.trial).toMatchObject({ state: 'ended', ended: { why: 'asked', by: { id: owner.userId } }, deleted: { parts: ['machine', 'space', 'copies', 'keys', 'connection'].map((part) => ({ part })) } })
  expect(over.offer.left).toBe(2)
  expect(all.left()).toEqual([])
  expect(await runtimesOf()).toBe(0)
  expect(await actionsOf(id)).toEqual(['studio.trial.asked', 'studio.trial.woken', 'studio.trial.end_asked', 'studio.trial.ended'])
}, 60_000)

test('from the press to "Ready" in less than a minute, with what the place takes', async () => {
  const slow = await trialsWorld({ host: { startDelayMs: 8_000 } })
  try {
    const began = performance.now()
    const { trial } = await slow.ask()
    await stepTrial(slow.env, trial!.id)
    const took = performance.now() - began
    expect((await slow.look()).trial!.state).toBe('ready')
    console.log(`from the press to "Ready": ${Math.round(took)} ms, of which the place took 8000 ms`)
    expect(took).toBeLessThan(60_000)
  } finally {
    await slow.close()
  }
}, 90_000)

describe('who may what', () => {
  test('every member looks, whoever makes projects asks, and whoever asked or looks after Runtimes ends it', async () => {
    const { w, c } = all
    const { owner, admin, editor, viewer } = c.members.A
    const path = `/api/v1/orgs/${c.orgA.id}/studio/trial`
    expect((await w.call(viewer, 'GET', path)).body.may).toEqual({ use: false, end: false, operate: false })
    for (const [method, more, body] of [['POST', '', {}], ['POST', '/wake', {}], ['POST', '/end', { trialId: crypto.randomUUID() }], ['GET', '/enter', undefined]] as const) expect((await w.call(viewer, method, path + more, body)).status).toBe(403)
    // the one of the editor is ended by the editor or an admin, that of the owner not by the editor
    const own = await all.ask(editor)
    expect(own.may.end).toBe(true)
    expect((await all.look(admin)).may.end).toBe(true)
    expect((await w.call(admin, 'POST', `${path}/end`, { trialId: own.trial!.id })).status).toBe(200)
    await all.run(own.trial!.id, 'ended')
    const { trial } = await all.ask(owner)
    expect((await all.look(editor)).may).toEqual({ use: true, end: false, operate: false })
    expect((await w.call(editor, 'POST', `${path}/end`, { trialId: trial!.id })).status).toBe(403)
    expect((await all.look()).trial!.state).toBe('making')
  }, 60_000)

  test('somebody of another organisation finds nothing, by no address and no number', async () => {
    const { w, c } = all
    const { trial } = await all.ask()
    const path = (org: string) => `/api/v1/orgs/${org}/studio/trial`
    for (const who of [c.members.B.owner, null]) {
      for (const [method, more, body] of [['GET', '', undefined], ['POST', '', {}], ['POST', '/wake', {}], ['POST', '/end', { trialId: trial!.id }], ['GET', '/enter', undefined]] as const) {
        const { status, text } = await w.call(who, method, path(c.orgA.id) + more, body)
        expect([method, more, status]).toEqual([method, more, who ? 404 : 401])
        expect(text).not.toContain(trial!.id)
      }
    }
    // with their own organisation in the address, and the number of ours
    expect((await w.call(c.members.B.owner, 'POST', `${path(c.orgB.id)}/end`, { trialId: trial!.id })).status).toBe(404)
    expect((await all.look(c.members.B.owner, c.orgB.id)).trial).toBeNull()
  })

  test('bodies that are wrong are refused with the field', async () => {
    const { w, c } = all
    const path = `/api/v1/orgs/${c.orgA.id}/studio/trial`
    const { owner } = c.members.A
    expect((await w.call(owner, 'POST', path, { days: 90 })).status).toBe(400)
    for (const body of [{}, { trialId: 'x' }, { trialId: 7 }, { trialId: crypto.randomUUID(), why: 'x' }]) expect((await w.call(owner, 'POST', `${path}/end`, body)).status).toBe(400)
    for (const to of ['//elsewhere.example.com', 'https://elsewhere.example.com', '/\\elsewhere', 'areas', `/${'a'.repeat(1_000)}`]) expect((await w.call(owner, 'GET', `${path}/enter?${new URLSearchParams({ to })}`)).status).toBe(400)
    expect((await all.look()).trial).toBeNull()
  })
})

test('its Runtime is one of the organisation\'s, says that it is the trial\'s, and changes only with it', async () => {
  const { w, c } = all
  const { owner } = c.members.A
  const id = await all.ready()
  const path = `/api/v1/orgs/${c.orgA.id}/studio/runtimes`
  const { runtime_id: runtimeId } = await rowOf(id)
  const its = async () => (await w.call(owner, 'GET', path)).body.runtimes as { id: string; name: string; state: string; isTrial?: true }[]
  expect(await its()).toMatchObject([{ id: runtimeId, name: TRIAL_RUNTIME_NAME, state: 'connected', isTrial: true }])
  for (const [method, more, body] of [['PATCH', '', { name: 'Mine' }], ['POST', '/code', undefined], ['POST', '/take-back', undefined], ['DELETE', '', undefined]] as const) {
    const res = await w.call(owner, method, `${path}/${runtimeId}${more}`, body)
    expect([method, more, res.status, res.body.error?.details]).toEqual([method, more, 409, { reason: 'trial' }])
  }
  expect((await all.look()).trial).toMatchObject({ id, state: 'ready' })
  expect((await rowOf(id)).runtime_id).toBe(runtimeId)
  // another one is as it always was
  const made = await w.call(owner, 'POST', path, { name: 'In our network' })
  expect([made.status, made.body.runtime.isTrial]).toEqual([201, undefined])
  expect((await w.call(owner, 'DELETE', `${path}/${made.body.runtime.id}`)).status).toBeLessThan(300)
  await w.call(owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/trial/end`, { trialId: id })
  await all.run(id, 'ended')
  expect(await its()).toEqual([])
}, 60_000)

describe('the switches', () => {
  test('without a place for trials, and with the switch of the organisation off, there is nothing', async () => {
    const { w, c, env } = all
    const { owner } = c.members.A
    const path = `/api/v1/orgs/${c.orgA.id}/studio/trial`
    const none = w.app({ config: { trials: null } })
    const { trial } = await all.ask()
    await all.run(trial!.id, 'ready')
    for (const [method, more, body] of [['GET', '', undefined], ['POST', '', {}], ['POST', '/wake', {}], ['POST', '/end', { trialId: trial!.id }], ['GET', '/enter', undefined]] as const) {
      const answer = await none.call(owner, method, path + more, body)
      expect([answer.status, answer.body.error.code]).toEqual([403, 'feature_disabled'])
    }
    // so nothing in the browser leads to it, although the switch is on
    const switchIn = async (app: typeof none) => [(await app.call(owner, 'GET', `/api/v1/orgs/${c.orgA.id}/flags`)).body.flags['studio.gaps.hst'], (await app.call(owner, 'GET', '/api/v1/me/flags')).body.flags['studio.gaps.hst']]
    expect([await switchIn(none), await switchIn(w.app({ config: { trials: all.config } }))]).toEqual([[false, false], [true, true]])
    // with a place, and without the switch of the organisation
    const shut = w.app({ config: { trials: all.config }, deps: { flags: new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: w.deps.logger }) } })
    for (const [method, more, body] of [['GET', '', undefined], ['POST', '', {}], ['GET', '/enter', undefined]] as const) expect((await shut.call(owner, method, path + more, body)).body.error.code).toBe('feature_disabled')
    // the switch goes off while one is there: it sleeps at once, and costs nothing any more
    const off = all.another({ isOn: () => false })
    w.clock.now += MINUTE
    const before = w.clock.now
    await all.run(trial!.id, 'sleeping', off)
    expect(w.clock.now - before).toBeLessThan(MINUTE)
    await all.run(trial!.id, '', off, () => all.host.sandboxes.size === 0)
    // and is deleted on its last day all the same
    await all.run(trial!.id, 'ended', off)
    expect((await rowOf(trial!.id)).ended_why).toBe('over')
    expect(all.left()).toEqual([])
    expect(env.isOn(c.orgA.id)).toBe(true)
  }, 60_000)
})

describe('at the same moment, and over the limit', () => {
  test('two people press at once: there is one, and both see it', async () => {
    const { c } = all
    const [a, b, again] = await Promise.all([all.ask(c.members.A.owner), all.ask(c.members.A.editor), all.ask(c.members.A.owner)])
    expect(new Set([a, b, again].map(({ trial }) => trial!.id)).size).toBe(1)
    expect((await all.w.t.admin`select 1 from studio_trials`).length).toBe(1)
    expect(await runtimesOf()).toBe(1)
  })

  test('two programs work on the same trial: one machine is made', async () => {
    const { trial } = await all.ask()
    const id = trial!.id
    await Promise.all([all.env, all.another(), all.another()].map((env) => stepTrial(env, id)))
    expect((await all.look()).trial!.state).toBe('ready')
    expect(all.host.requests.filter(({ op }) => op === 'createSandbox')).toHaveLength(1)
  }, 60_000)

  test('one program at a time has it, for as long as it is heard of, and only that one changes it', async () => {
    const { w, c, env } = all
    const id = (await all.ask()).trial!.id
    const [first, second] = [crypto.randomUUID(), crypto.randomUUID()]
    const at = (seconds: number) => new Date(w.clock.now + seconds * 1000)
    const change = (me: string, more: { state?: 'waking' } = {}) => w.t.db.withOrg(c.orgA.id, async (tx) => setUrl(tx, me, { ...(await readTrial(tx, id))!, ...more }, 'http://127.0.0.1:1'))
    expect(await claimTrial(env.db, first, at(0))).toEqual({ id, orgId: c.orgA.id })
    expect([await claimTrial(env.db, second, at(59)), await claimTrial(env.db, second, at(59), id), await workOnTrial(env, id, 0)]).toEqual([null, null, null])
    await change(first)
    // nothing was heard of the first one for a minute
    expect(await claimTrial(env.db, second, at(61))).toEqual({ id, orgId: c.orgA.id })
    await expect(change(first)).rejects.toBeInstanceOf(Moved)
    await expect(change(second, { state: 'waking' })).rejects.toBeInstanceOf(Moved)
    await change(second)
  })

  test('three for each organisation, and no more at once than there are places', async () => {
    const { w, c } = all
    const { owner } = c.members.A
    for (let n = 3; n > 0; n--) {
      expect((await all.look()).offer.left).toBe(n)
      const id = await all.ready()
      expect((await w.call(owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/trial/end`, { trialId: id })).status).toBe(200)
      await all.run(id, 'ended')
    }
    const fourth = await w.call(owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/trial`, {})
    expect([fourth.status, fourth.body.error.code, fourth.body.error.details]).toEqual([422, 'limit_reached', { limit: 'studio_trials_per_org', max: 3 }])
    const one = w.app({ config: { trials: { ...all.config, most: 1 } } })
    await all.ask(c.members.B.owner, c.orgB.id)
    await w.t.admin`delete from studio_trials where org_id = ${c.orgA.id}`
    const full = await one.call(owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/trial`, {})
    expect([full.status, full.body.error.message]).toEqual([422, 'All places for trials are taken now. Try again tomorrow.'])
  }, 60_000)

  test('an end that was asked for twice, or for the trial of yesterday, does nothing more', async () => {
    const { w, c } = all
    const { owner } = c.members.A
    const end = (trialId: string) => w.call(owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/trial/end`, { trialId })
    const first = await all.ready()
    expect((await Promise.all([end(first), end(first)])).map(({ status }) => status)).toEqual([200, 200])
    await all.run(first, 'ended')
    const second = await all.ready()
    expect((await end(first)).body.trial).toMatchObject({ id: second, state: 'ready' })
    expect((await end(crypto.randomUUID())).status).toBe(404)
    expect((await actionsOf(first)).filter((action) => action === 'studio.trial.end_asked')).toHaveLength(1)
  }, 60_000)
})

describe('the end', () => {
  test('a mail three days before to whoever asked and the Owners and Admins, and then everything is deleted', async () => {
    const { w, c } = all
    const { trial } = await all.ask(c.members.A.editor)
    const id = trial!.id
    const told = () => w.t.admin`select user_id, payload from notifications where type = 'studio.trial.ends' and payload->>'trialId' = ${id}`
    await all.run(id, 'ready')
    const ends = new Date(trial!.endsAt).getTime()
    await all.run(id, '', all.env, () => w.clock.now >= ends - 3 * DAY - 2 * 3_600_000)
    expect(await told()).toHaveLength(0)
    await all.run(id, '', all.env, () => w.clock.now >= ends - 3 * DAY + 2 * 3_600_000)
    const people = (await told()).map((row: { user_id: string }) => row.user_id).sort()
    expect(people).toEqual([c.members.A.owner, c.members.A.admin, c.members.A.editor].map(({ userId }) => userId).sort())
    const { told_at: once } = await rowOf(id)
    await all.run(id, 'ended')
    expect(w.clock.now - ends).toBeLessThan(MINUTE)
    expect(await told()).toHaveLength(3)
    expect((await rowOf(id)).told_at).toEqual(once)
    expect((await all.look()).trial).toMatchObject({ ended: { why: 'over', by: null } })
    expect(all.left()).toEqual([])
  }, 60_000)

  test('three more looks in the day after take away what the place made too late', async () => {
    const { w, host, env } = all
    const id = await all.ready()
    const { org_id: orgId } = await rowOf(id)
    await w.t.admin`update studio_trials set state = 'ending', ended_why = 'asked', next_at = ${new Date(w.clock.now)} where id = ${id}`
    await all.run(id, 'ended')
    const late = { orgId, spaceId: id, machineId: Bun.randomUUIDv7(), secret: '{"door":"d","models":"m","code":null}', env: {} }
    await env.machines.makeSpace(late)
    await env.machines.make(late)
    expect(all.left().length).toBeGreaterThan(0)
    w.clock.now += AFTER_END_MS[0]! + 1
    await workOnTrial(env, id)
    expect(all.left()).toEqual([])
    for (const wait of AFTER_END_MS.slice(1)) {
      w.clock.now += wait + 1
      expect(await workOnTrial(env, id)).toBe(id)
    }
    expect((await rowOf(id)).next_at).toBeNull()
    expect(host.sandboxes.size).toBe(0)
  }, 60_000)

  test('one that cannot be made is given up after ten minutes, and says why', async () => {
    const { w, host } = all
    const { trial } = await all.ask()
    host.failNext('createSandbox', 'quota', 500)
    await all.run(trial!.id, '', all.env, async () => (await all.look()).trial!.problem !== null)
    expect((await all.look()).trial).toMatchObject({ state: 'making', problem: 'no_room' })
    await all.run(trial!.id, 'ended')
    expect(w.clock.now - new Date(trial!.createdAt).getTime()).toBeGreaterThan(GIVE_UP_MS)
    expect((await all.look()).trial).toMatchObject({ ended: { why: 'failed' } })
    // it does not count as one that the organisation had
    expect((await all.look()).offer.left).toBe(3)
    expect(all.left()).toEqual([])
    host.failNext('createSandbox', 'quota', 0)
    ;(host as unknown as { failures: Map<string, unknown> }).failures.clear()
  }, 60_000)

  test('a deleted or suspended organisation: the trial goes with it, or sleeps', async () => {
    const { w, c } = all
    const id = await all.ready(c.members.B.owner, c.orgB.id)
    await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'test' where id = ${c.orgB.id}`
    w.clock.now += MINUTE
    const before = w.clock.now
    try {
      await all.run(id, 'sleeping')
      expect(w.clock.now - before).toBeLessThan(MINUTE)
    } finally {
      await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${c.orgB.id}`
    }
    await w.t.admin`update organizations set deleted_at = now() where id = ${c.orgB.id}`
    try {
      await all.run(id, 'ended')
    } finally {
      await w.t.admin`update organizations set deleted_at = null where id = ${c.orgB.id}`
    }
    expect((await rowOf(id)).ended_why).toBe('organization')
    expect(all.left()).toEqual([])
  }, 60_000)
})

describe('what goes wrong', () => {
  test.each(['ends', 'silent', 'not_connected'] as const)('a machine that is wrong (%s) is replaced by a new one', async (wrong) => {
    const { trial } = await all.ask()
    all.wrong.push(wrong)
    await all.run(trial!.id, 'ready')
    expect(all.keys).toHaveLength(2)
    expect(all.host.sandboxes.size).toBe(1)
    expect((await all.look()).trial!.problem).toBeNull()
  }, 60_000)

  test('a machine that falls over while somebody works is replaced, and the volume stays', async () => {
    const { w, host } = all
    const id = await all.ready()
    const [volume] = host.volumes.keys()
    host.crash([...host.sandboxes.keys()][0]!)
    w.clock.now += MINUTE
    await all.run(id, 'waking')
    await all.run(id, 'ready')
    expect([...host.volumes.keys()]).toEqual([volume!])
    expect(host.requests.filter(({ op }) => op === 'deleteVolume')).toEqual([])
    expect(host.sandboxes.size).toBe(1)
  }, 60_000)

  test('one that slept and cannot wake with its first machine gets another one, and keeps what is in it', async () => {
    const { w, c, host } = all
    const id = await all.ready()
    const [volume] = host.volumes.keys()
    await all.run(id, 'sleeping')
    await all.run(id, '', all.env, () => host.sandboxes.size === 0)
    all.wrong.push('ends')
    expect((await w.call(c.members.A.owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/trial/wake`, {})).status).toBe(200)
    await all.run(id, 'ready')
    expect(all.keys).toHaveLength(3)
    expect([...host.volumes.keys()]).toEqual([volume!])
    expect(host.requests.filter(({ op }) => op === 'deleteVolume')).toEqual([])
  }, 60_000)

  test('a machine that belongs to no trial is deleted, and those of the trials are not', async () => {
    const { env, host } = all
    const id = await all.ready()
    const strange = { orgId: all.c.orgA.id, spaceId: Bun.randomUUIDv7(), machineId: Bun.randomUUIDv7(), secret: '{"door":"d","models":"m","code":null}', env: {} }
    await env.machines.makeSpace(strange)
    await env.machines.make(strange)
    expect(host.sandboxes.size).toBe(2)
    expect((await watchTrials(env)).strangers).toBe(1)
    expect(host.sandboxes.size).toBe(1)
    expect((await rowOf(id)).state).toBe('ready')
  }, 60_000)

  /** Each step of making and ending, and every way in which it can go wrong. */
  const OPS: MockHostOp[] = ['getVolume', 'createVolume', 'putSecretFiles', 'createSandbox', 'getSandbox', 'startSandbox', 'stopSandbox', 'deleteSandbox', 'deleteSecretFiles', 'listSandboxes', 'listSnapshots', 'deleteVolume']
  const CODES: RunnerHostErrorCode[] = ['unavailable', 'quota', 'timeout', 'conflict', 'invalid']
  const WAYS = ['fails', 'fails often', 'hangs', 'stops before', 'stops after', 'crashes', 'is ended'] as const

  test('fifty failures at random places leave nothing behind', async () => {
    const { w, c, host, env } = all
    const seed = Number(process.env.TRIALS_SEED ?? Math.floor(Math.random() * 1e9))
    let at = seed
    const random = (below: number): number => {
      at = (Math.imul(at, 1_103_515_245) + 12_345) & 0x7fffffff
      return Math.floor((at / 0x80000000) * below)
    }
    const pick = <T>(from: readonly T[]): T => from[random(from.length)]!
    const told: string[] = []
    let left = 0
    let worked = 0
    for (let n = 0; n < 50; n++) {
      // the next minute, in which the people may press again
      w.clock.now += MINUTE
      const [way, op] = [pick(WAYS), pick(OPS)]
      const id = (await all.ask()).trial!.id
      const moment = random(12)
      told.push(`${n}: ${way} ${op} after ${moment}`)
      // a program that is stopped in the middle: from then on it reaches neither the place nor the database
      let calls = 0
      let isStopped = false
      const alive = <T extends object>(what: T, except: readonly (keyof T)[] = []): T =>
        through(
          what,
          async (call) => {
            if (isStopped) throw new Error('this program was stopped')
            const isMoment = what === env.machines && calls++ === moment
            if (isMoment && way === 'stops before') isStopped = true
            if (isStopped) throw new Error('this program was stopped')
            const answer = await call()
            if (isMoment && way === 'stops after') isStopped = true
            if (isMoment && way === 'crashes') for (const name of host.sandboxes.keys()) host.crash(name)
            if (isMoment && way === 'is ended') await w.call(c.members.A.owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/trial/end`, { trialId: id })
            if (isStopped) throw new Error('this program was stopped')
            return answer
          },
          except,
        )
      if (way === 'fails') host.failNext(op, pick(CODES), 1)
      if (way === 'fails often') for (let more = 0; more < 4; more++) host.failNext(pick(OPS), pick(CODES), 1 + random(3))
      if (way === 'hangs') host.hang(op)
      const first = all.another({ machines: alive(env.machines, ['refOf']), db: alive(env.db) })
      // the first program, until it is stopped or the trial is ready or over
      for (let turn = 0; turn < 40 && !isStopped && !['ready', 'ended'].includes((await rowOf(id)).state); turn++) {
        if ((await workOnTrial(first, id, 0).catch(() => null)) !== null) worked++
        if (way === 'hangs') host.hang(op, false)
        w.clock.now = Math.max(w.clock.now, (await rowOf(id)).next_at?.getTime() ?? 0)
        await Bun.sleep(1)
      }
      if ((await rowOf(id)).state !== 'ended') {
        expect((await w.call(c.members.A.owner, 'POST', `/api/v1/orgs/${c.orgA.id}/studio/trial/end`, { trialId: id })).status).toBe(200)
        await all.run(id, 'ended')
      }
      const rest = [...all.left(), ...(await runtimesOf()) > 0 ? ['a Runtime'] : [], ...(await w.t.admin`select 1 from studio_trial_passes where trial_id = ${id}`).length > 0 ? ['a pass'] : []]
      if (rest.length > 0) told.push(`   left: ${rest.join(', ')}`)
      left += rest.length
      ;(host as unknown as { failures: Map<string, unknown> }).failures.clear()
      await all.clear()
    }
    if (left > 0) console.log(`seed ${seed}\n${told.join('\n')}`)
    expect(left).toBe(0)
    // the program that is broken did its part, and was not stopped by the test itself
    expect(worked).toBeGreaterThan(100)
  }, 180_000)
})

test('what a machine reads of itself says nothing about whose it is, and nothing of it is a secret', async () => {
  const { host, c, config } = all
  await all.ready()
  const { request } = [...host.sandboxes.values()][0]!
  const text = JSON.stringify(request.env)
  expect(request.env).toMatchObject({ NEXGILE_TRIAL_MODELS: 'main=claude-sonnet-5-6:2:10,small=claude-haiku-5-5:0.5:2.5', NEXGILE_EGRESS_BROWSE_MODE: 'allowlist', NEXGILE_EGRESS_ALLOWED_DOMAINS: 'localhost', NEXGILE_EGRESS_ONLY_LISTED: '1', NEXGILE_ENV: 'test' })
  // the one address that needs no gateway is the platform's internal one, never the public address of Studio
  expect(request.env.NEXGILE_PLATFORM_URL).not.toBe(request.env.NEXGILE_TRIAL_STUDIO)
  for (const secret of [config.models.key, all.keys[0]!.door, all.keys[0]!.models, all.keys[0]!.code!, c.orgA.name, c.orgA.slug, c.members.A.owner.email]) expect(text).not.toContain(secret)
  // nor is it in anything else that is written down
  const rows = JSON.stringify(await all.w.t.admin`select row_to_json(t)::text as t from studio_trials t`) + JSON.stringify(await all.w.t.admin`select details from audit_events`) + all.w.lines.join('\n')
  for (const secret of [config.models.key, all.keys[0]!.door, all.keys[0]!.models, all.keys[0]!.code!]) expect(rows).not.toContain(secret)
}, 60_000)
