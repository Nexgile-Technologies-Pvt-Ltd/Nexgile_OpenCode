/**
 * A whole trial with nothing made up but its place (HST-1): the platform's listener, the program of a trial with the Runtime and the made-up business system in it, a database on
 * the PostgreSQL of the tests, and a browser that keeps cookies as one does. From the press to the first page, a night, and the end, with the time that each takes.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StudioTrialLook } from '@nexgile/platform-client'
import { orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startServers, type RunningServers } from '../../../server.ts'
import { trialEnv } from '../index.ts'
import { stepTrial, watchTrials } from '../jobs.ts'
import { openKeys } from '../keys.ts'
import { MadeUpMachines } from '../made-up.ts'
import { TRIAL_MODELS_PATH } from '../models.ts'
import type { TrialEnv } from '../steps.ts'
import { MODEL_KEY, trialsConfig } from './trials-world.ts'

let [w, c] = [] as unknown as [OrgsWorld, TwoOrgContext]
let app: WorldApp
let servers: RunningServers
let env: TrialEnv
let folder: string
const maker = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  fetch: (request) =>
    request.headers.get('x-api-key') === MODEL_KEY
      ? new Response('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":10,"output_tokens":1}}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n', { headers: { 'content-type': 'text/event-stream' } })
      : new Response(null, { status: 401 }),
})

function freePort(): number {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const { port } = probe
  probe.stop(true)
  return port
}

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'nexgile-real-trial-'))
  w = await orgsWorld()
  c = await twoOrgs(w, 'real')
  Object.defineProperty(w.clock, 'now', { get: Date.now })
  const port = freePort()
  const usual = trialsConfig()
  const trials = trialsConfig({ address: { protocol: 'http:', host: `trials.localhost:${port}` }, models: { ...usual.models, address: `http://127.0.0.1:${maker.port}` }, database: process.env.TEST_DATABASE_URL! })
  app = w.app({ config: { trials, port, internalPort: 0 } })
  servers = startServers({ ...app, webSockets: new WebSocketRouteRegistry() })
  env = { ...trialEnv(app.deps, trials, new MadeUpMachines({ database: trials.database!, logger: app.deps.logger, folder })), studioAddress: `http://127.0.0.1:${port}` }
}, 60_000)
afterAll(async () => {
  await env?.machines.close?.()
  // what a test that failed in the middle left there
  for (const id of await readdir(folder)) await env?.machines.removeSpace(id)
  servers?.forceClose()
  await maker.stop(true)
  await w?.close()
  await rm(folder, { recursive: true, force: true })
})

const path = () => `/api/v1/orgs/${c.orgA.id}/studio/trial`
const look = async () => (await app.call(c.members.A.owner, 'GET', path())).body as StudioTrialLook
/** As the jobs of the service do it, with a look at whatever is due every half second. */
async function until(id: string, state: string): Promise<number> {
  const began = performance.now()
  while (performance.now() - began < 40_000) {
    await stepTrial(env, id)
    const now = (await look()).trial
    if (now?.state === state) return Math.round(performance.now() - began)
    if (now?.problem) console.log(now.problem)
    await Bun.sleep(100)
  }
  throw new Error(`it is ${JSON.stringify((await look()).trial)}, and not ${state}`)
}

/** Follows each way with the cookies of its own, as a browser does. */
class Browser {
  private readonly jars = new Map<string, Map<string, string>>()

  constructor(private readonly who: Person) {}

  /** Opens the trial from Studio. */
  async open(to: string) {
    const out = await app.fetch(`http://localhost:8080${path()}/enter?${new URLSearchParams({ to })}`, { headers: { cookie: this.who.cookie }, redirect: 'manual' })
    expect(out.status).toBe(303)
    return this.go(out.headers.get('location')!)
  }

  async go(address: string, init: RequestInit = {}): Promise<{ address: string; status: number; text: string }> {
    for (let hop = 0; hop < 12; hop++) {
      const url = new URL(address)
      const jar = this.jars.get(url.host) ?? new Map<string, string>()
      this.jars.set(url.host, jar)
      const headers = new Headers({ accept: 'text/html', 'sec-fetch-dest': 'document', ...(init.headers as Record<string, string>), host: url.host })
      if (jar.size > 0) headers.set('cookie', [...jar].map((pair) => pair.join('=')).join('; '))
      const res = await fetch(`http://127.0.0.1:${url.port}${url.pathname}${url.search}`, { ...init, headers, redirect: 'manual' })
      for (const one of res.headers.getSetCookie()) {
        const [, name, value] = /^([^=]+)=([^;]*)/.exec(one)!
        if (value === '' || /max-age=0/i.test(one)) jar.delete(name!)
        else jar.set(name!, value!)
      }
      const next = res.headers.get('location')
      if (!next || res.status < 300 || res.status > 399) return { address, status: res.status, text: await res.text() }
      await res.body?.cancel()
      address = new URL(next, address).href
    }
    throw new Error(`no end of ways at ${address}`)
  }
}

test('from the press to the first page, over a night, to the end', async () => {
  const { owner, editor } = c.members.A
  const asked = await app.call(owner, 'POST', path(), {})
  expect(asked.status).toBe(201)
  const { id } = (asked.body as StudioTrialLook).trial!
  const times: Record<string, number> = { ready: await until(id, 'ready') }

  const { trial } = await look()
  expect(trial).toMatchObject({ state: 'ready', problem: null })
  const [runtime] = await w.t.admin`select r.name, r.version, r.last_seen_at is not null as seen from studio_runtimes r join studio_trials t on t.runtime_id = r.id where t.id = ${id}`
  expect(runtime).toMatchObject({ seen: true })

  let began = performance.now()
  const mine = new Browser(owner)
  const page = await mine.open('/areas/trial')
  times.enter = Math.round(performance.now() - began)
  expect([page.status, new URL(page.address).pathname]).toEqual([200, '/areas/trial'])
  expect(page.text).toContain('<div id="root"')
  const at = new URL(page.address).origin
  const meOf = async (browser: Browser) => JSON.parse((await browser.go(`${at}/api/v1/me`, { headers: { accept: 'application/json' } })).text)
  const me = await meOf(mine)
  expect(me.areas).toMatchObject([{ id: 'trial', roles: ['approver', 'auditor', 'builder', 'operator'] }])
  // somebody else of the organisation is somebody else in the trial, too, and looks after nothing there
  const theirs = new Browser(editor)
  await theirs.open('/')
  const them = await meOf(theirs)
  expect(them.areas).toMatchObject([{ roles: ['approver', 'auditor', 'builder'] }])
  expect(them.id).not.toBe(me.id)
  // who is not in through Studio does not come in, also with an address that works for others
  expect((await new Browser(editor).go(`${at}/areas/trial`)).status).toBe(404)

  // the key of the machine opens a model, and the maker's own key is nowhere on the volume or in the database
  const { models } = await w.t.db.withOrg(c.orgA.id, async (tx) => {
    const [row] = await tx.named('test.trial_keys')<{ machineId: string; keys: Uint8Array }>`select machine_id as "machineId", keys_encrypted as keys from studio_trials where id = ${id}`
    return openKeys(app.deps.keys, tx, row!.machineId, row!.keys)
  }, { name: 'test' })
  const said = await fetch(`${env.studioAddress}${TRIAL_MODELS_PATH}/v1/messages`, { method: 'POST', headers: { 'x-api-key': models }, body: JSON.stringify({ model: 'claude-sonnet-5-6', max_tokens: 10, stream: true, messages: [{ role: 'user', content: 'x' }] }) })
  expect([said.status, (await said.text()).includes('message_stop')]).toEqual([200, true])
  expect(Number((await look()).trial!.spentUsd)).toBeCloseTo((10 * 2 + 10) / 1e6, 9)
  // its file with the keys is gone since it answers
  expect((await readdir(join(folder, id))).filter((name) => name.endsWith('.json') && name !== 'keys.json')).toEqual([])

  // nobody comes for a while: the machine is gone, and the next person wakes it
  await w.t.admin`update studio_trials set last_used_at = now() - interval '1 hour', next_at = now() where id = ${id}`
  await until(id, 'sleeping')
  await watchTrials(env)
  expect(await env.machines.list()).toEqual([])
  const waits = await mine.go(`${at}/areas/trial`)
  expect([waits.status, waits.text.includes('wakes up')]).toEqual([503, true])
  // the page asks again by itself every two seconds
  began = performance.now()
  while ((await mine.go(`${at}/areas/trial`)).status !== 200 && performance.now() - began < 40_000) await Promise.all([Bun.sleep(2_000), stepTrial(env, id)])
  times.woken = Math.round(performance.now() - began)
  expect((await look()).trial!.state).toBe('ready')
  expect(await meOf(mine)).toEqual(me)

  expect((await app.call(owner, 'POST', `${path()}/end`, { trialId: id })).status).toBe(200)
  times.ended = await until(id, 'ended')
  expect(await env.machines.list()).toEqual([])
  expect(existsSync(join(folder, id))).toBe(false)
  const name = `trial_${id.replaceAll('-', '')}`
  expect([...(await w.t.admin`select datname as name from pg_database where datname = ${name} union all select rolname from pg_roles where rolname like ${`${name}%`}`)]).toEqual([])
  // what the door knows of somebody, it knows for five seconds
  await Bun.sleep(5_100)
  expect((await mine.go(`${at}/areas/trial`)).status).toBe(404)
  console.log(`ready ${times.ready} ms, first page ${times.enter} ms, woken ${times.woken} ms, ended ${times.ended} ms`)
  expect(times.ready).toBeLessThan(60_000)
}, 180_000)
