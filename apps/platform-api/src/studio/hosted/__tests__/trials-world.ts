/**
 * The trials in tests (HST-1): two organisations, the platform's fake of a place for machines (`MockRunnerHost`), and in each of its machines a program that answers as the one of a trial does
 * and pairs its Runtime with Studio (`MadeUpRuntime`). The maker of the models is made up, too. real-trial.integration.ts has the real program.
 *
 * Time stands still, and `run` moves it from one look at a trial to the next. So a trial of fourteen days takes a second.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { z } from 'zod'
import { StudioTrialLook } from '@nexgile/platform-client'
import { orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { FlagService } from '../../../flags/flags.ts'
import { dbFlagSource } from '../../../flags/store.ts'
import type { RunnerStatus } from '../../../modules/runners/provider.ts'
import { podSecurityFromProfile, type RunnerProfileShape } from '../../../modules/runners/providers/hosted-security.ts'
import { CREDENTIAL_FILE_NAME, HostedRunnerProvider } from '../../../modules/runners/providers/hosted.ts'
import { type MockProgram, MockRunnerHost, type MockRunnerHostOptions } from '../../../modules/runners/providers/mock-host.ts'
import type { HostSandboxRequest } from '../../../modules/runners/providers/runner-host.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import type { SendAnswer } from '../call.ts'
import type { DoorMeta } from '../door.ts'
import { trialEnv, trialFront } from '../index.ts'
import type { TrialKeys } from '../keys.ts'
import { machinesOf } from '../machines.ts'
import type { TrialsConfig } from '../settings.ts'
import { type TrialEnv, workOnTrial } from '../steps.ts'

export const MODEL_KEY = 'made-up-key-of-the-maker'
export const OPERATOR = 'operator@nexgile.test'
const REPOSITORY = 'registry.stub.invalid/nexgile-test/trial'
export const IMAGE = `${REPOSITORY}@sha256:${'cd'.repeat(32)}`
const profile = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../../infra/runner/security/profile.json'), 'utf-8')) as RunnerProfileShape

export const trialsConfig = (more: Partial<TrialsConfig> = {}): TrialsConfig => ({
  provider: 'made-up', runners: null, address: { protocol: 'http:', host: 'trials.localhost' }, place: 'Europe (Frankfurt)', days: 14, limitUsd: 20, idleMinutes: 30, most: 20, hourUsd: 0.03, operators: [OPERATOR],
  models: { address: 'http://127.0.0.1:1', key: MODEL_KEY, list: [{ role: 'main', model: 'claude-sonnet-5-6', inputUsd: 2, outputUsd: 10 }, { role: 'small', model: 'claude-haiku-5-5', inputUsd: 0.5, outputUsd: 2.5 }] }, database: null, ...more,
})

/** The provider's own code on the fake, and a machine is reached where it really listens. */
class Reached extends HostedRunnerProvider {
  override async status(ref: string): Promise<RunnerStatus> {
    const status = await super.status(ref)
    return status.endpoint ? { ...status, endpoint: { ...status.endpoint, rpcUrl: status.endpoint.healthUrl.replace(/^http(.*)\/health$/, 'ws$1') } } : status
  }
}

/** What is wrong with the next machines: it ends at once, it never says how far it is, its Runtime does not reach Studio. */
export type Wrong = 'ends' | 'silent' | 'not_connected'

export interface Came {
  machine: string
  method: string
  path: string
  headers: Record<string, string>
  body: string
  person: { id: string; name: string; leads: boolean } | null
}

export interface TrialsWorld {
  w: OrgsWorld
  c: TwoOrgContext
  config: TrialsConfig
  host: MockRunnerHost
  env: TrialEnv
  /** What is wrong with the machines that start next, one after the other. */
  wrong: Wrong[]
  /** What came through the door to a machine. */
  came: Came[]
  /** The keys of each machine that started, the newest last. */
  keys: TrialKeys[]
  /** The releases that machines were sent (HST-2). */
  sent: Array<{ machine: string; digest: string; keys: Array<{ name: string; publicKey: string }>; by: string }>
  /** What they say about the next ones, one after the other; `silent`: nothing that anybody could read. Without a word here they say yes. */
  says: Array<z.input<typeof SendAnswer> | 'silent'>
  /** Another program that makes trials, on the same database and the same place. */
  another(more?: Partial<TrialEnv>): TrialEnv
  look(who?: Person, org?: string): Promise<StudioTrialLook>
  ask(who?: Person, org?: string): Promise<StudioTrialLook>
  /** Works on a trial, and moves the clock to each next look, until it is in this state (or `isDone` says so). */
  run(id: string, state: string, env?: TrialEnv, isDone?: () => boolean | Promise<boolean>): Promise<void>
  /** So much time goes by, in which nobody works on a trial. */
  later(ms: number): Promise<void>
  /** A trial of this organisation that is ready. */
  ready(who?: Person, org?: string): Promise<string>
  /** Ends whatever trial there is, up to the last look after it. */
  clear(): Promise<void>
  /** Everything at the place: machines, volumes, secrets and copies. */
  left(): string[]
  /** What the public listener answers before its own routes; null when the request is for somebody else. `isOff`: for no organisation the switch is on. */
  front(address: string, init?: RequestInit & { ip?: string; isOff?: boolean }): Promise<Response> | null
  /** Opens the trial as this person, as the page does it: the cookie of their browser, and the page where the machine's sign-in leads. */
  enter(who?: Person, to?: string, org?: string): Promise<{ address: string; cookie: string; to: string }>
  close(): Promise<void>
}

export async function trialsWorld(options: { config?: Partial<TrialsConfig>; host?: MockRunnerHostOptions } = {}): Promise<TrialsWorld> {
  const config = trialsConfig(options.config)
  const w = await orgsWorld({ config: { trials: config } })
  const c = await twoOrgs(w, 'trial')
  const [wrong, came, keys, runtimes] = [[] as Wrong[], [] as Came[], [] as TrialKeys[], new Map<string, MadeUpRuntime>()]
  const [sent, says]: [TrialsWorld['sent'], TrialsWorld['says']] = [[], []]

  const program = ({ volume, name }: HostSandboxRequest, files: Record<string, string>): MockProgram => {
    const given = JSON.parse(files[CREDENTIAL_FILE_NAME]!) as TrialKeys
    keys.push(given)
    const is = wrong.shift()
    if (is === 'ends') setTimeout(() => host.crash(name, 1, 'ended by itself'), 5)
    // the volume keeps the key of its Runtime
    const runtime = runtimes.get(volume.name) ?? new MadeUpRuntime({ fetch: (url, init) => w.fetch(url, init) }, w.clock)
    runtimes.set(volume.name, runtime)
    let connecting: Promise<unknown> | null = null
    const connect = async () => {
      if (!runtime.id && given.code && is !== 'not_connected') await runtime.pair(given.code)
      if (runtime.id) await runtime.ask()
    }
    return Bun.serve({
      hostname: '127.0.0.1', port: 0, idleTimeout: 0,
      async fetch(request) {
        const { pathname, search } = new URL(request.url)
        if (request.headers.get('x-nexgile-door') !== given.door) return new Response(null, { status: 403 })
        if (pathname === '/.nexgile/state') {
          if (is === 'silent' || is === 'ends') return new Response(null, { status: 500 })
          connecting ??= connect()
          await connecting
          return Response.json({ database: true, answers: true, version: '1.14.0' })
        }
        if (pathname === '/.nexgile/releases') {
          sent.push({ machine: name, ...((await request.json()) as Omit<TrialsWorld['sent'][number], 'machine'>) })
          const said = says.shift() ?? { ok: true, systems: [] }
          return said === 'silent' ? new Response(null, { status: 502 }) : Response.json(said)
        }
        const person = request.headers.get('x-nexgile-person')
        came.push({ machine: name, method: request.method, path: pathname + search, headers: Object.fromEntries(request.headers), body: await request.text(), person: person && JSON.parse(Buffer.from(person, 'base64url').toString()) })
        if (pathname === '/events') return new Response(new ReadableStream({ start: (out) => out.enqueue(new TextEncoder().encode('data: first\n\n')) }), { headers: { 'content-type': 'text/event-stream' } })
        if (pathname === '/away') return new Response(null, { status: 302, headers: { location: '/areas' } })
        return new Response('a page of the trial', { headers: [['content-type', 'text/html'], ['set-cookie', 'session=s1; Path=/; HttpOnly; Domain=trials.localhost'], ['set-cookie', 'nexgile_trial=stolen; Path=/']] })
      },
    })
  }
  const host = new MockRunnerHost({ startDelayMs: 1, program, ...options.host })
  const provider = new Reached({
    host, env: 'test', runnerPlatformUrl: 'http://127.0.0.1:8081', imageRepository: REPOSITORY, encryptionKeyId: 'made-up-data-key', runtimeClass: 'nexgile-runner', security: podSecurityFromProfile(profile), runnerDomain: 'trials.test.internal',
    tls: { issue: async ({ dnsName }) => ({ certPem: `certificate for ${dnsName}`, keyPem: `key ${crypto.randomUUID()}`, caPem: 'authority' }) }, callTimeoutMs: 200, deleteConfirmMs: 1_000, pollMs: 5, logger: w.deps.logger,
  })
  const calls = { tlsCa: () => null, proxy: null }
  const env = trialEnv(w.deps, config, machinesOf(provider, IMAGE), calls)
  const front = trialFront(w.deps, w.deps.config, { streamMs: 50 })!
  const shut = trialFront({ ...w.deps, flags: new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: w.deps.logger }) })!

  const stateOf = async (id: string) => (await w.t.admin`select state, next_at as next, held_until as held from studio_trials where id = ${id}`)[0] as { state: string; next: Date | null; held: Date | null }
  /** People came by in the meantime. */
  const stillSignedIn = async (ms: number) => {
    await w.t.admin`update user_sessions set last_seen_at = last_seen_at + t.passed, idle_expires_at = idle_expires_at + t.passed, absolute_expires_at = absolute_expires_at + t.passed from (select make_interval(secs => ${ms / 1000}) as passed) t`
  }
  const world: TrialsWorld = {
    w, c, config, host, env, wrong, came, keys, sent, says,
    another: (more = {}) => ({ ...env, ...more }),
    async look(who = c.members.A.owner, org = c.orgA.id) {
      const { status, body, text } = await w.call(who, 'GET', `/api/v1/orgs/${org}/studio/trial`)
      if (status !== 200) throw new Error(`the look answered ${status} ${text}`)
      return StudioTrialLook.parse(body)
    },
    async ask(who = c.members.A.owner, org = c.orgA.id) {
      const { status, body, text } = await w.call(who, 'POST', `/api/v1/orgs/${org}/studio/trial`, {})
      if (status !== 201) throw new Error(`the wish answered ${status} ${text}`)
      return StudioTrialLook.parse(body)
    },
    async run(id, state, by = env, isDone = () => false) {
      const began = w.clock.now
      for (let turn = 0; turn < 2_000; turn++) {
        const now = await stateOf(id)
        if (now.state === state || (await isDone())) return stillSignedIn(w.clock.now - began)
        // the time until the next look, or until the program that was stopped is given up
        const next = Math.max(now.next?.getTime() ?? 0, now.held && now.held.getTime() > w.clock.now ? now.held.getTime() + 1 : 0)
        if (next > w.clock.now) w.clock.now = next
        await workOnTrial(by, id, 0)
        await Bun.sleep(2)
      }
      throw new Error(`the trial is ${JSON.stringify(await stateOf(id))}, and not ${state}`)
    },
    async later(ms) {
      w.clock.now += ms
      await stillSignedIn(ms)
    },
    async ready(who, org) {
      const { trial } = await world.ask(who, org)
      await world.run(trial!.id, 'ready')
      return trial!.id
    },
    async clear() {
      host.close()
      await w.t.admin`delete from studio_runtimes where id in (select runtime_id from studio_trials)`
      await w.t.admin`delete from studio_trials`
      for (const all of [host.sandboxes, host.volumes, host.secrets, host.snapshots]) all.clear()
      for (const all of [wrong, came, keys, sent, says, host.requests]) all.length = 0
    },
    left: () => [host.sandboxes, host.volumes, host.secrets, host.snapshots].flatMap((all) => [...all.keys()]),
    front(address, { ip = '10.8.0.1', isOff = false, ...init } = {}) {
      const headers = new Headers(init.headers)
      headers.set('host', new URL(address).host)
      return (isOff ? shut : front)(new Request(address, { redirect: 'manual', ...init, headers }), { requestId: 'test', clientIp: ip, allowSilence: () => {} } satisfies DoorMeta)
    },
    async enter(who = c.members.A.owner, to = '/areas', org = c.orgA.id) {
      const out = await w.fetch(`http://localhost:8080/api/v1/orgs/${org}/studio/trial/enter?${new URLSearchParams({ to })}`, { headers: { cookie: who.cookie }, redirect: 'manual' })
      if (out.status !== 303) throw new Error(`the way in answered ${out.status} ${await out.text()}`)
      const address = out.headers.get('location')!
      const res = await world.front(address, { headers: { accept: 'text/html' } })!
      const cookie = res.headers.getSetCookie().find((one) => one.startsWith('nexgile_trial='))?.split(';')[0]
      if (!cookie) throw new Error(`the door answered ${res.status} ${await res.text()} for ${address}`)
      return { address: new URL(address).origin, cookie, to: new URL(res.headers.get('location')!, address).searchParams.get('to')! }
    },
    async close() {
      host.close()
      await w.close()
    },
  }
  return world
}
