/**
 * A hosted Runtime for real work with nothing made up but its place (RDY-6): the platform's listener, the program of the machine with the Runtime and the real gateway in front of its way out, a database
 * of its own on the PostgreSQL of the tests, a service with buckets, a sign-in service of the customer, and a browser that keeps cookies as one does.
 */
import { expect } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { StudioHostedLook } from '@nexgile/platform-client'
import { startFakeSignIn } from '../../../../../../../infra/dev/fake-sign-in.ts'
import { orgsWorld, type Person, twoOrgs } from '../../../../../test/helpers/two-orgs.ts'
import { startServers, WebSocketRouteRegistry } from '../../../../server.ts'
import type { Browser } from '../../__tests__/real-world.ts'
import { MADE_UP_HOSTED, MadeUpMachines } from '../../made-up.ts'
import { hostedEnv, reachOf } from '../index.ts'
import { stepHosted } from '../jobs.ts'
import type { HostedConfig } from '../settings.ts'
import type { HostedPlace } from '../steps.ts'
import { hostedConfig, hostedRegion } from './hosted-world.ts'
import { madeUpS3 } from './made-up-s3.ts'

const CONSOLE = resolve(import.meta.dir, '../../../../../../agent-console/dist/index.html')
export const ADA = 'ada@acme.test'
export const BO = 'bo@acme.test'
export type Hosted = NonNullable<StudioHostedLook['hosted']>
export type RealHostedWorld = Awaited<ReturnType<typeof realHostedWorld>>

const freePort = (): number => {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const { port } = probe
  probe.stop(true)
  return port
}

/** `reaches`: what of this computer the gateway lets through once a customer allows it. */
export async function realHostedWorld({ reaches = [] }: { reaches?: readonly string[] } = {}) {
  // without it each page of the Runtime is a 404, and nothing says why
  if (!existsSync(CONSOLE)) throw new Error('The Console is not built. Run this once: bun run --cwd apps/agent-console build')
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-real-hosted-'))
  const s3 = madeUpS3()
  // the gateway knows systems by their names, never by a number
  const signInPort = freePort()
  const people = await startFakeSignIn({ clientId: 'agents', users: [{ email: ADA, name: 'Ada' }, { email: BO, name: 'Bo' }], port: signInPort, issuer: `http://localhost:${signInPort}` })
  people.setGroups(ADA, ['agents-admins'])
  people.setGroups(BO, ['everybody'])
  const w = await orgsWorld()
  const c = await twoOrgs(w, 'real')
  Object.defineProperty(w.clock, 'now', { get: Date.now })
  const port = freePort()
  const at = `localhost:${port}`
  const bucketsAddress = s3.url.replace('127.0.0.1', 'localhost')
  const region = hostedRegion('eu', 'EU, Frankfurt', {
    address: { protocol: 'http:', host: `eu.hosted.localhost:${port}` }, database: process.env.TEST_DATABASE_URL!, reaches: [at, new URL(bucketsAddress).host, new URL(people.issuer).host, ...reaches],
    buckets: { address: bucketsAddress, region: 'eu', access: s3.admin, usersAddress: bucketsAddress },
  })
  const config: HostedConfig = hostedConfig({ image: '', regions: [region], doors: ['eu'] })
  const app = w.app({ config: { hosted: config, port, internalPort: 0, publicOrigin: `http://${at}` } })
  const servers = startServers({ ...app, webSockets: new WebSocketRouteRegistry() })
  const machines = new MadeUpMachines({ database: region.database!, logger: app.deps.logger, folder, kind: MADE_UP_HOSTED, reaches: region.reaches })
  const env = hostedEnv(app.deps, config, new Map([...reachOf(config, Date.now)].map(([code, reach]): [string, HostedPlace] => [code, { ...reach, machines }])))

  const call = (method: string, rest: string, body?: unknown, who: Person = c.members.A.owner) => app.call(who, method, `/api/v1/orgs/${c.orgA.id}/studio/hosted${rest}`, body)
  const ok = async (method: string, rest: string, body?: unknown, who?: Person): Promise<Hosted> => {
    const { status, body: said, text } = await call(method, rest, body, who)
    if (status >= 300) throw new Error(`${method} ${rest} answered ${status} ${text}`)
    return StudioHostedLook.parse(said).hosted!
  }
  /** As the jobs of the service do it, with a look at whatever is due every tenth of a second. The milliseconds that it took. */
  async function until(id: string, isThere: (hosted: Hosted) => boolean, most = 60_000): Promise<number> {
    const began = performance.now()
    while (performance.now() - began < most) {
      await stepHosted(env, id)
      const now = await ok('GET', '')
      if (isThere(now)) return Math.round(performance.now() - began)
      await w.t.admin`update studio_hosted set next_at = least(next_at, now() + interval '100 milliseconds') where id = ${id} and state <> 'ended'`
      await Bun.sleep(100)
    }
    console.log(s3.asked.slice(-30).join('\n'))
    throw new Error(`it is ${JSON.stringify(await ok('GET', ''))}`)
  }
  /** Until it works as it is wanted. */
  async function settled(id: string): Promise<number> {
    const began = performance.now()
    for (;;) {
      await until(id, ({ state }) => state === 'ready')
      const [row] = await w.t.admin`select told = generation and state = 'ready' and machine_size = size as done from studio_hosted where id = ${id}`
      if (row!.done) return Math.round(performance.now() - began)
    }
  }
  /** To the sign-in service of the customer and back, as a browser goes. */
  async function comesIn(browser: Browser, address: string, email: string) {
    const picker = await browser.go(`${address}/sign-in?to=%2Fareas%2Fservice`)
    expect(new URL(picker.address).origin).toBe(new URL(people.issuer).origin)
    return browser.go(`${picker.address}&login_hint=${encodeURIComponent(email)}`)
  }
  return {
    app, c, call, comesIn, env, folder, machines, ok, people, s3, settled, until, w,
    async close(): Promise<void> {
      await machines.close()
      for (const id of await readdir(folder)) await machines.removeSpace(id)
      servers.forceClose()
      s3.stop()
      await people.close()
      await w.close()
      await rm(folder, { recursive: true, force: true })
    },
  }
}
