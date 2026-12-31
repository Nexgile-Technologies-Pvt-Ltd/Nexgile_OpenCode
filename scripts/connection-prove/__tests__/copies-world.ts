/** A check of a made-up copy, with a clock that only goes on when somebody waits. */
import { NO_PAUSES } from '../../../packages/agent-runtime/src/connectors/http/__tests__/paces-world.ts'
import { APPS } from '@nexgile/agent-connectors/all'
import { Check, type CheckOptions, type CheckReport, type CopyRecord, type Made, Recorder } from '@nexgile/agent-connectors/proof'
import { ROUNDS } from '@nexgile/agent-connectors/proof/rounds'
import { type FakeApps, startFakeApps } from '../../../infra/dev/fake-apps.ts'
import { appByTestClock } from '../../../packages/agent-runtime/src/testing/by-test-clock.ts'
import { connectorDoors } from '../doors.ts'
import { COPIES } from '../../../infra/dev/connection-copies/accounts.ts'

/** What a test does with an answer of the copy before the check hears it. `asked`: `DELETE /api/v1/tasks/7`. */
export type Alters = (asked: string, answer: Response, sent: RequestInit | undefined) => Response | Promise<Response>

/** What a test does around a request: `go` lets the copy have it. */
export type Around = (go: () => Promise<Response>) => Promise<Response>

/** `without`: actions that the settings of the connection do not allow. `takesMs`: so long each request takes. */
type MoreOfCheck = Partial<CheckOptions> & { recorder?: Recorder; alters?: Alters; around?: Around; without?: readonly string[]; takesMs?: number }

/** How often somebody has asked. */
const COUNTS = new Set(['questions', 'elements_of_tables', 'sign_ins', 'calls_today', 'report_runs'])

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
        await world.again(name, { recorder })
        await world.look(name, { recorder })
        await world.asItIs(name, { recorder })
      }
      return recorder.record
    },
    /** The second check of an account. What the first one took away lies among the deleted things now, such as a folder of mails, and there is more to turn pages for. */
    async again(one: string, more: MoreOfCheck = {}): Promise<CheckReport> {
      world.reset()
      await (await world.check(one)).run()
      // what the first one has asked counts no more for how much one may ask in a minute
      world.later(120_000)
      await apps.settle()
      return (await (await world.check(one, { number: 4712, ...more })).run()).report
    },
    /** A check that changes nothing, of an account in which everything lies that a round makes. */
    async look(one: string, more: MoreOfCheck = {}): Promise<{ report: CheckReport; hasChanged: boolean }> {
      world.reset()
      const { system = one, service = system } = COPIES[one]!
      const round = await ROUNDS[system]!()
      await (await world.check(one, { round: { ...round, back: Object.fromEntries(Object.keys(round.back).map((name) => [name, () => null])) } })).run()
      const state = () => JSON.stringify(apps.state(service as never), (name, value) => (COUNTS.has(name) ? undefined : value))
      const { run } = await world.check(one, { may: { changes: false, lasts: false }, ...more })
      // what the round has asked counts no more for how much one may ask in a minute
      world.later(60_000)
      // such as a mail that is on its way for a second
      await apps.settle()
      const before = state()
      return { report: (await run()).report, hasChanged: state() !== before }
    },
    /** A check that changes nothing, of an account in which nobody has checked anything yet: people have worked there, so an issue has somebody who does it. */
    async asItIs(one: string, more: MoreOfCheck = {}): Promise<CheckReport> {
      world.reset()
      return (await (await world.check(one, { may: { changes: false, lasts: false }, ...more })).run()).report
    },
    async check(one: string, { recorder = new Recorder(), alters = (_, answer) => answer, around = (go) => go(), without = [], takesMs = 250, ...more }: MoreOfCheck = {}) {
      const { system = one, fields = {}, sign_in = 'key', given = {}, only, person, before, finds, token, others, at } = COPIES[one]!
      if (at !== undefined && time < new Date(at)) time = new Date(at)
      await before?.(apps)
      const secret = (await token?.(apps)) ?? COPIES[one]!.secret
      const isProgram = typeof sign_in === 'object' && ['program', 'certificate', 'service_account'].some((way) => Object.hasOwn(sign_in, way))
      const kept: { made: Made[] } = { made: [] }
      const check = new Check({
        app: APPS[system]!, round: await ROUNDS[system]!(), copy: null, number: 4711, may: { changes: true, lasts: true }, given: { ...given, ...(await finds?.(apps)) }, now: () => time, sleep: async (ms) => world.later(ms),
        doors: connectorDoors({
          connectionOf: async () => ({ settings: { app: system, sign_in, made_up: apps.url, per_second: 1_000, ...(only && { only }), ...(without.length > 0 && { actions: Object.keys(APPS[system]!.actions).filter((action) => !without.includes(action)) }), ...(Object.keys(fields).length > 0 && { fields }) }, secret, ...(others && { tokenFor: (scope: string) => others(apps, scope) }) }), now: () => time, code: { ...appByTestClock(system, world), paces: NO_PAUSES },
          // time goes by with each request, as it does everywhere, and a pause that a function makes moves the clock as well
          fetch: async (url, init) => {
            world.later(takesMs)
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
