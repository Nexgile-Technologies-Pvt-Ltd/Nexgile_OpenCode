/**
 * A whole trial with nothing made up but its place and the maker of its models: the platform's listener, the program of a trial with the Runtime and the made-up business systems in it, a
 * database on the PostgreSQL of the tests, and a browser that keeps cookies as one does.
 */
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { StudioTrialLook } from '@nexgile/platform-client'
import { answerMessages, type MadeUpAnswer } from '../../../../../../infra/dev/made-up-messages.ts'
import { orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { startServers, WebSocketRouteRegistry } from '../../../server.ts'
import { trialEnv } from '../index.ts'
import { stepTrial } from '../jobs.ts'
import { MadeUpMachines } from '../made-up.ts'
import type { TrialEnv } from '../steps.ts'
import { MODEL_KEY, trialsConfig } from './trials-world.ts'

export interface RealWorld {
  w: OrgsWorld
  c: TwoOrgContext
  app: WorldApp
  env: TrialEnv
  /** Where the made-up place keeps what is on the volumes. */
  folder: string
  /** `/api/v1/orgs/…/studio`, of the first organisation. */
  studio: string
  look(who?: Person): Promise<StudioTrialLook>
  /** As the jobs of the service do it, with a look at whatever is due every tenth of a second. The milliseconds that it took. */
  until(id: string, isThere: (look: StudioTrialLook) => boolean, most?: number): Promise<number>
  browser(who: Person): Browser
  close(): Promise<void>
}

function freePort(): number {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const { port } = probe
  probe.stop(true)
  return port
}

/** The pages of a Runtime. */
const CONSOLE = resolve(import.meta.dir, '../../../../../agent-console/dist/index.html')

/** `answer`: what the maker of the models says to a call with its key. */
export async function realWorld(answer: (headers: Headers, body: unknown) => MadeUpAnswer = answerMessages): Promise<RealWorld> {
  // without it each page of the trial is a 404, and nothing says why
  if (!existsSync(CONSOLE)) throw new Error('The Console is not built. Run this once: bun run --cwd apps/agent-console build')
  const maker = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      if (request.headers.get('x-api-key') !== MODEL_KEY) return new Response(null, { status: 401 })
      const { status, type, text } = answer(request.headers, await request.json())
      return new Response(text, { status, headers: { 'content-type': type } })
    },
  })
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-real-trial-'))
  const w = await orgsWorld()
  const c = await twoOrgs(w, 'real')
  Object.defineProperty(w.clock, 'now', { get: Date.now })
  const port = freePort()
  const trials = trialsConfig({ address: { protocol: 'http:', host: `trials.localhost:${port}` }, models: { ...trialsConfig().models, address: `http://127.0.0.1:${maker.port}` }, database: process.env.TEST_DATABASE_URL! })
  const app = w.app({ config: { trials, port, internalPort: 0 } })
  const servers = startServers({ ...app, webSockets: new WebSocketRouteRegistry() })
  const env: TrialEnv = { ...trialEnv(app.deps, trials, new MadeUpMachines({ database: trials.database!, logger: app.deps.logger, folder })), studioAddress: `http://127.0.0.1:${port}` }
  const studio = `/api/v1/orgs/${c.orgA.id}/studio`
  const look = async (who = c.members.A.owner) => (await app.call(who, 'GET', `${studio}/trial`)).body as StudioTrialLook
  return {
    w, c, app, env, folder, studio, look,
    async until(id, isThere, most = 40_000) {
      const began = performance.now()
      while (performance.now() - began < most) {
        await stepTrial(env, id)
        const now = await look()
        if (isThere(now)) return Math.round(performance.now() - began)
        if (now.trial?.problem) console.log(now.trial.problem)
        await Bun.sleep(100)
      }
      throw new Error(`it is ${JSON.stringify(await look())}`)
    },
    browser: (who) => new Browser(app, studio, who),
    async close() {
      await env.machines.close?.()
      // what a test that failed in the middle left there
      for (const id of await readdir(folder)) await env.machines.removeSpace(id)
      servers.forceClose()
      await maker.stop(true)
      await w.close()
      await rm(folder, { recursive: true, force: true })
    },
  }
}

/** Follows each way with the cookies of its own, as a browser does. */
export class Browser {
  private readonly jars = new Map<string, Map<string, string>>()

  /** `at`: where the program of an address listens, when it is not at the address's own port of this computer. */
  constructor(private readonly app: WorldApp, private readonly studio: string, private readonly who: Person, private readonly at = (url: URL): string => `http://127.0.0.1:${url.port}`) {}

  /** Opens the trial from Studio. */
  async open(to: string) {
    const out = await this.app.fetch(`http://localhost:8080${this.studio}/trial/enter?${new URLSearchParams({ to })}`, { headers: { cookie: this.who.cookie }, redirect: 'manual' })
    if (out.status !== 303) throw new Error(`the way in answered ${out.status} ${await out.text()}`)
    return this.go(out.headers.get('location')!)
  }

  async go(address: string, init: RequestInit = {}): Promise<{ address: string; status: number; text: string }> {
    for (let hop = 0; hop < 12; hop++) {
      const url = new URL(address)
      const jar = this.jars.get(url.host) ?? new Map<string, string>()
      this.jars.set(url.host, jar)
      const headers = new Headers({ accept: 'text/html', 'sec-fetch-dest': 'document', ...(init.headers as Record<string, string>), host: url.host })
      if (jar.size > 0) headers.set('cookie', [...jar].map((pair) => pair.join('=')).join('; '))
      const res = await fetch(`${this.at(url)}${url.pathname}${url.search}`, { ...init, headers, redirect: 'manual' })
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
