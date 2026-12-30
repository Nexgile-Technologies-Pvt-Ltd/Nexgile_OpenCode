/** An organisation is deleted for good, and its hosted Runtime with it (RDY-6): the rows go only when nothing is left at the place, and the Runtime of the neighbour does not notice. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { STUDIO_HOSTED_PARTS } from '@nexgile/platform-client'
import { MetricsRegistry } from '../../../../observability/metrics.ts'
import { type DeletionDeps, runDueDeletions, stepsFor } from '../../../../privacy/deletion-job.ts'
import { privacyMetricsFor } from '../../../../privacy/metrics.ts'
import { registerHostedDeletionStep, stepHosted } from '../jobs.ts'
import { ORDER } from './hosted-world.ts'
import { type RealHostedWorld, realHostedWorld } from './real-hosted-world.ts'

const DAY_MS = 86_400_000
let world: RealHostedWorld
beforeAll(async () => {
  world = await realHostedWorld()
  registerHostedDeletionStep()
}, 60_000)
afterAll(() => world?.close())

test('with an organisation its Runtime goes, everywhere and before its rows, and that of another one works on', async () => {
  const { app, c, env, folder, machines, ok, people, s3, until, w } = world
  const [a, b] = [c.members.A.owner, c.members.B.owner]
  const { id } = await ok('POST', '', ORDER)
  await ok('PUT', '/sign-in', { was: 0, issuer: people.issuer, clientId: 'agents', clientSecret: null })
  await until(id, ({ state }) => state === 'ready')
  const other = await app.call(b, 'POST', `/api/v1/orgs/${c.orgB.id}/studio/hosted`, ORDER)
  expect(other.status).toBe(201)
  const neighbour = String(other.body.hosted.id)
  const stateOf = async (one: string) => (await w.t.admin`select state from studio_hosted where id = ${one}`)[0]?.state
  const stepUntil = async (one: string, state: string) => {
    const began = performance.now()
    while ((await stateOf(one)) !== state) {
      if (performance.now() - began > 60_000) throw new Error(`it is ${await stateOf(one)}`)
      await stepHosted(env, one)
      await w.t.admin`update studio_hosted set next_at = least(next_at, now() + interval '100 milliseconds') where id = ${one} and state <> 'ended'`
      await Bun.sleep(100)
    }
  }
  const signIn = await app.call(b, 'PUT', `/api/v1/orgs/${c.orgB.id}/studio/hosted/sign-in`, { was: 0, issuer: people.issuer, clientId: 'agents', clientSecret: null })
  expect(signIn.status).toBe(200)
  await stepUntil(neighbour, 'ready')

  /** Everything of one Runtime at the place: databases and roles, machines, its volume, buckets and their logins. */
  const nameOf = (one: string) => `hosted_${one.replaceAll('-', '')}`
  const left = async (one: string) => {
    const name = nameOf(one)
    const inside = [...(await w.t.admin`select datname as name from pg_database where datname = ${name} union all select rolname from pg_roles where rolname like ${`${name}%`}`)].map((row) => row.name)
    const kept = one.replaceAll('-', '')
    const holds = (text: string) => text.replaceAll('-', '').includes(kept)
    return {
      database: inside.length, machines: (await machines.list()).filter((machine) => holds(JSON.stringify(machine))).length, volume: existsSync(join(folder, one)),
      buckets: [...s3.buckets.keys()].filter(holds).length, logins: [...s3.users.keys()].filter(holds).length,
    }
  }
  const whole = await left(neighbour)
  expect(await left(id)).toEqual(whole)
  expect(whole).toMatchObject({ machines: 1, volume: true })
  for (const many of [whole.database, whole.buckets, whole.logins]) expect(many).toBeGreaterThan(0)

  const deletion: DeletionDeps = {
    db: app.deps.db, config: app.deps.config, logger: app.deps.logger, auditSink: app.deps.auditSink, now: Date.now, runners: app.deps.runners, snapshots: null, storageDeletion: app.deps.storageDeletion,
    keys: app.deps.keys, git: app.deps.git, metrics: privacyMetricsFor(new MetricsRegistry()),
  }
  expect(stepsFor('org').map(({ name }) => name)).toContain('studio.hosted')
  const sweep = (days: number) => runDueDeletions(deletion, new Date(Date.now() + days * DAY_MS), app.deps.logger)
  const asked = await app.call(a, 'DELETE', `/api/v1/orgs/${c.orgA.id}`, { confirmSlug: c.orgA.slug })
  expect(asked.status).toBe(202)
  // for seven days it may come back: the machine stands still, and nothing is gone
  expect(await sweep(6)).toMatchObject({ done: 0, waiting: 0, failed: 0 })
  await stepUntil(id, 'stopped')
  expect(await left(id)).toMatchObject({ database: whole.database, volume: true, buckets: whole.buckets })

  // then it goes, and the rows wait for it
  expect(await sweep(8)).toEqual({ done: 0, failed: 0, waiting: 1, cancelled: 0 })
  expect(await stateOf(id)).toBe('ending')
  const request = async () => (await w.t.admin`select status, steps from deletion_requests where id = ${asked.body.requestId}`)[0]
  expect((await request()).steps['studio.hosted']).toMatchObject({ status: 'running', result: { waiting_for: 'the end of its hosted Runtime' } })
  expect((await w.t.admin`select count(*)::int as many from organizations where id = ${c.orgA.id}`)[0].many).toBe(1)
  await stepUntil(id, 'ended')
  expect(await left(id)).toEqual({ database: 0, machines: 0, volume: false, buckets: 0, logins: 0 })
  const [{ proof, ended_why: why }] = await w.t.admin`select proof, ended_why from studio_hosted where id = ${id}`
  expect([why, Object.keys(proof).sort()]).toEqual(['organization', [...STUDIO_HOSTED_PARTS].sort()])

  expect(await sweep(8)).toEqual({ done: 1, failed: 0, waiting: 0, cancelled: 0 })
  const { status, steps } = await request()
  expect([status, steps['studio.hosted']]).toMatchObject(['done', { status: 'done', result: { hosted: 1 } }])
  const tables = [...(await w.t.admin`select table_name as name from information_schema.columns where table_schema = 'public' and table_name like 'studio_hosted%' and column_name = 'org_id'`)].map((row) => String(row.name))
  expect(tables.length).toBeGreaterThan(1)
  for (const table of tables) expect([table, (await w.t.admin.unsafe(`select count(*)::int as many from ${table} where org_id = '${c.orgA.id}'`))[0].many]).toEqual([table, 0])

  // the neighbour is as it was
  expect(await stateOf(neighbour)).toBe('ready')
  expect(await left(neighbour)).toEqual(whole)
  const address = new URL(String((await app.call(b, 'GET', `/api/v1/orgs/${c.orgB.id}/studio/hosted`)).body.hosted.address))
  const page = await fetch(`http://127.0.0.1:${address.port}/sign-in`, { headers: { host: address.host, accept: 'text/html' }, redirect: 'manual' })
  expect([page.status, new URL(page.headers.get('location')!).origin]).toEqual([302, new URL(people.issuer).origin])
}, 300_000)
