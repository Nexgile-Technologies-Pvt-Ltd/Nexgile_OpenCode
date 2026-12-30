/** A check of a made-up copy, with a clock that only goes on when somebody waits. */
import { APPS } from '@nexgile/agent-connectors/all'
import { Check, type CheckOptions, type CopyRecord, type Made, Recorder } from '@nexgile/agent-connectors/proof'
import { ROUNDS } from '@nexgile/agent-connectors/proof/rounds'
import { type FakeApps, startFakeApps } from '../../../infra/dev/fake-apps.ts'
import { appByTestClock } from '../../../packages/agent-runtime/src/testing/by-test-clock.ts'
import { connectorDoors } from '../doors.ts'
import { COPIES } from './copies.ts'

/** What a test does with an answer of the copy before the check hears it. `asked`: `DELETE /api/v1/tasks/7`. */
export type Alters = (asked: string, answer: Response, sent: RequestInit | undefined) => Response | Promise<Response>

/** What a test does around a request: `go` lets the copy have it. */
export type Around = (go: () => Promise<Response>) => Promise<Response>

export const START = new Date('2027-03-31T09:00:00Z')

export async function copyWorld() {
  let time = START
  const apps: FakeApps = await startFakeApps({ port: 0, now: () => time })
  const world = {
    apps,
    now: () => time,
    later: (ms: number) => { time = new Date(time.getTime() + ms) },
    reset() {
      time = START
      apps.reset()
      apps.clearFaults()
    },
    stop: () => apps.stop(),
    /** What the copy of a system answers in all the ways to sign in to it: what stands in `proof/copies`. */
    async recordOf(system: string): Promise<CopyRecord> {
      const recorder = new Recorder()
      for (const [name, { system: of = name }] of Object.entries(COPIES)) {
        if (of !== system) continue
        world.reset()
        await (await world.check(name, { recorder })).run()
      }
      return recorder.record
    },
    async check(one: string, { recorder = new Recorder(), alters = (_, answer) => answer, around = (go) => go(), ...more }: Partial<CheckOptions> & { recorder?: Recorder; alters?: Alters; around?: Around } = {}) {
      const { system = one, fields = {}, sign_in = 'key', given = {}, person, before, finds, token } = COPIES[one]!
      await before?.(apps)
      const secret = (await token?.(apps)) ?? COPIES[one]!.secret
      const isProgram = typeof sign_in === 'object' && ['program', 'certificate', 'service_account'].some((way) => Object.hasOwn(sign_in, way))
      const kept: { made: Made[] } = { made: [] }
      const check = new Check({
        app: APPS[system]!, round: await ROUNDS[system]!(), copy: null, number: 4711, may: { changes: true, lasts: true }, given: { ...given, ...(await finds?.(apps)) }, now: () => time, sleep: async (ms) => world.later(ms),
        doors: connectorDoors({
          connectionOf: async () => ({ settings: { app: system, sign_in, made_up: apps.url, per_second: 1_000, ...(Object.keys(fields).length > 0 && { fields }) }, secret }), now: () => time, code: appByTestClock(system, world),
          // time goes by with each request, as it does everywhere, and a pause that a function makes moves the clock as well
          fetch: async (url, init) => {
            world.later(250)
            return alters(`${init?.method ?? 'GET'} ${new URL(String(url)).pathname.replace(/^\/[^/]+/, '')}`, await around(() => fetch(url, init)), init)
          },
        }),
        ...(person && { person: async (does) => (await person(apps, does), true) }),
        journal: { write: async (made) => void (kept.made = structuredClone(made) as Made[]) }, hears: (heard) => recorder.hears(heard), ended: (name, end) => recorder.ended(name, end), ...more,
      })
      const account = await check.account()
      if (!account.ok) throw new Error(`${system}: ${account.code} ${account.message}`)
      return { check, account, kept, run: async () => ({ report: await check.run(account, { isProgram, settings: fields }), record: recorder.record as CopyRecord }) }
    },
  }
  return world
}
