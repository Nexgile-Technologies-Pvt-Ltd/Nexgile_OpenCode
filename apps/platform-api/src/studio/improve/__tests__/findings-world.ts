/** Findings and the rhythm of the looks for their tests (EVA-7): a project with two agents, a made-up Runtime that tells what the tests say, and short ways to the routes. */
import { expect } from 'bun:test'
import { type GroupsReport, type ImproveReport, type ImproveState, type MoreOfGroup, SIGNS_OF_WORK, type TriedRun, type Way, type WrongGroup } from '@nexgile/agent-spec/improve'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { StudioAgentFinding, StudioFindingList, StudioFindingLook, StudioImproveChange, StudioWatch, StudioWatchList, StudioWrongLook, type StudioFileInput, type StudioFindingSay, type StudioWatchSet } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { judgesWorld, type JudgesWorld } from '../../judges/__tests__/judges-world.ts'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { lookAround, type Round } from '../looking.ts'
import { improveEnv } from '../routes.ts'

export const DAY_MS = 86_400_000
export const HOUR_MS = 3_600_000
export const PACKAGE = 'refund'
const agent = (id: string, title: string) => `id: ${id}\ntitle: ${title}\ndescription: Answers people about their refunds.\ninstructions: |\n  Say what stands in the form.\nmodel: main\nmode: read_only\n`
/** A package with two agents, and an entry that somebody answers for. */
export const twoAgents = (): StudioFileInput[] => [
  { path: 'agent-package.yaml', content: `format: nexgile.agents/v1\nname: ${PACKAGE}\nversion: 0.1.0\ntitle: Refunds\ndescription: Answers people about their refunds.\nowner: role:refund-lead\n` },
  { path: 'agents/refunds.yaml', content: agent('refunds', 'Refunds') },
  { path: 'agents/letters.yaml', content: agent('letters', 'Letters') },
  { path: 'ontology/reads/shop-orders.yaml', content: 'id: shop-orders\ntitle: Orders\nowner: role:shop-lead\n' },
]

export type Groups = Extract<StudioLinkOrder, { do: 'groups' }>
export type Improve = Extract<StudioLinkOrder, { do: 'improve' }>
export type Order = Groups | Improve

const NONE = { low_score: 0, mark: 0, repair: 0, said_no: 0, test: 0, error: 0, asked_again: 0, handed_over: 0 }
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)
export const run = (isGood: boolean, usd = '0.01'): TriedRun => ({ result: isGood ? 'good' : 'not_good', usd, ms: 900 })
const way = (over: Partial<Way> = {}): Way => ({ edits: [{ do: 'say', agent: 'refunds', text: 'The amount stands under "Total" since the form of January.' }], missing: null, why: 'All cases are of the new form.', left: null, runs: [run(true), run(true)], ...over })

/** The next Tuesday, ten in the morning, in the first half of a month: no test ends a day, a week or a month that it does not mean to end, whenever it runs. */
function aTuesday(after: number): number {
  const at = new Date(Math.floor(after / DAY_MS) * DAY_MS + 10 * HOUR_MS)
  while (at.getTime() < after || at.getUTCDay() !== 2 || at.getUTCDate() > 14) at.setUTCDate(at.getUTCDate() + 1)
  return at.getTime()
}

export interface FindingsWorld {
  j: JudgesWorld
  A: JudgesWorld['A']
  org: string
  runtime: MadeUpRuntime
  project: string
  /** Another project of `A`, with the Runtime and a day of its own. */
  anew(files?: StudioFileInput[]): Promise<string>
  /** Everything that is due now. */
  round(): Promise<Round & { failed: number }>
  /** The clock goes on, and what is due then is done. */
  after(ms: number): Promise<Round & { failed: number }>
  /** The orders that the Runtime gets now. */
  orders(): Promise<Order[]>
  /** The only one. */
  order<O extends Order>(kind: O['do']): Promise<O>
  /** One mistake, as the Runtime tells it: how many cases on each day, today last. */
  group(name: string, days: number[], over?: Partial<WrongGroup>, more?: Partial<MoreOfGroup>): WrongGroup
  /** The end of a look: these groups, and 10 runs of each agent on each day. */
  found(order: Groups, groups: WrongGroup[], over?: Partial<GroupsReport>): Promise<void>
  /** Somebody presses the button, and the look finds these. */
  look(groups: WrongGroup[], over?: Partial<GroupsReport>): Promise<void>
  /** The end of a change that was tried. */
  tried(order: Improve, over?: Partial<ImproveState>, end?: ImproveReport['end']): Promise<void>
  list(query?: string, who?: Person): Promise<StudioFindingList>
  /** The only finding of the project with this sentence. */
  finding(name: string): Promise<StudioFindingLook>
  get(id: string, who?: Person): Promise<StudioFindingLook>
  say(id: string, body: Omit<StudioFindingSay, 'version'> & { version?: number }, who?: Person): Promise<StudioAgentFinding>
  watches(who?: Person): Promise<StudioWatchList['watches']>
  watch(agent?: string): Promise<StudioWatch>
  set(over?: Partial<StudioWatchSet>, who?: Person): Promise<StudioWatch>
  /** The release that is active in the area with real work was made of this version of the project. Without one, no agent of it is known to work there. */
  /** `takenBack`: somebody has taken it back at once. */
  released(version?: string, over?: { projectVersion?: number; digest?: string; takenBack?: boolean }): Promise<void>
  /** What the Runtime tells of the low marks of an agent that no look has read. */
  low(n: number, agent?: string): Promise<void>
  close(): Promise<void>
}

export async function findingsWorld(tag: string): Promise<FindingsWorld> {
  const j = await judgesWorld(tag)
  const { A } = j
  const { clock, deps, t } = j.m.w
  const org = j.m.c.orgA.id
  const env = improveEnv(deps)
  const areas = [{ ...REAL_AREA, active: [{ package: PACKAGE, version: '1.0.0', digest: 'a'.repeat(64) }] }, { ...TEST_AREA, improves: [REAL_AREA.id] }]
  const runtime = await j.runtime('Finance machine', { link: 14, areas })
  /** Nobody has to sign in again because the test plays a month. */
  const staySignedIn = async (): Promise<void> => {
    const until = new Date(clock.now + 7 * DAY_MS)
    await t.admin`update user_sessions set idle_expires_at = ${until}, absolute_expires_at = ${until} where revoked_at is null`
  }
  const w: FindingsWorld = {
    j, A, org, runtime, project: '',
    async anew(files = twoAgents()) {
      // what the test before left is nobody's any more
      await t.admin`update studio_runtime_orders set state = 'stopped', taken_until = null, ended_at = now() where org_id = ${org} and state in ('waiting', 'taken')`
      await t.admin`delete from studio_agent_watches where org_id = ${org}`
      await t.admin`delete from studio_runtime_agents where org_id = ${org}`
      await t.admin`delete from studio_releases where org_id = ${org}`
      clock.now = aTuesday(clock.now + 61_000)
      await staySignedIn()
      await runtime.news()
      return (w.project = await j.project(files))
    },
    round: async () => {
      await runtime.news({ free: 0 })
      return lookAround(t.db, { env, enabled: () => true, logger: { warn: (message, fields) => void console.error(message, fields) } })
    },
    after: async (ms) => {
      clock.now += ms
      await staySignedIn()
      return w.round()
    },
    orders: async () => (await runtime.news()).orders as Order[],
    async order(kind) {
      const orders = await w.orders()
      expect(orders.map((one) => one.do)).toEqual([kind])
      return orders[0] as never
    },
    group(name, days, over = {}, more = {}) {
      const told = days.map((cases, at) => ({ day: dayOf(clock.now - (days.length - 1 - at) * DAY_MS), cases })).filter(({ cases }) => cases > 0)
      const cases = told.reduce((sum, one) => sum + one.cases, 0)
      const last = new Date(clock.now - 60_000).toISOString()
      return {
        id: crypto.randomUUID(), name, cause: 'instructions', cases, from: { ...NONE, low_score: cases }, agent: 'refunds', since: { version: '1.0.0', isNew: true }, last: told.at(-1)!.day,
        more: { kind: 'value', first: `${told[0]!.day}T08:00:00.000Z`, last, days: told, versions: [{ version: '1.0.0', cases, last }], examples: [{ run: '4711', at: last, from: 'low_score', version: '1.0.0' }], worst: null, isMoney: false, ...more },
        ...over,
      }
    },
    async found(order, groups, over = {}) {
      const agents = [...new Set(groups.map((one) => one.agent ?? 'refunds'))]
      const runs = agents.flatMap((agent) => Array.from({ length: 14 }, (_, at) => ({ agent, day: dayOf(clock.now - at * DAY_MS), runs: 10 })))
      const sent = await runtime.answer(order.id, { result: { end: 'all', looked: NONE, groups, alone: 0, waiting: 0, unreadable: 0, costUsd: '0.08', model: 'careful-1', runs, ...over } satisfies GroupsReport })
      expect([sent.status, sent.body]).toEqual([200, expect.anything()])
    },
    async look(groups, over) {
      StudioWrongLook.parse(await j.ok(A.editor, 'POST', at('/looks'), { runtimeId: runtime.id, area: REAL_AREA.id, days: 14, usd: '1.50' }, 201))
      await w.found(await w.order<Groups>('groups'), groups, over)
    },
    async tried(order, over = {}, end = 'all') {
      const state: ImproveState = {
        cases: [crypto.randomUUID(), crypto.randomUUID()], before: [run(false), run(false)], ways: [way()], best: 0,
        tests: [{ id: 'reads-the-sum', title: 'Reads the sum', of: 'package', before: [run(true)], after: [run(true)], why: null }], testsOf: 1, spentUsd: '0.4', ...over,
      }
      const sent = await runtime.answer(order.id, { result: { end, state, models: { writer: 'careful-1', main: 'careful-1' } } satisfies ImproveReport })
      expect(sent.status).toBe(200)
    },
    list: async (query = `projectId=${w.project}`, who = A.viewer) => StudioFindingList.parse(await j.ok(who, 'GET', `/findings${query && `?${query}`}`)),
    async finding(name) {
      const { findings } = await w.list(`projectId=${w.project}&limit=100&q=${encodeURIComponent(name)}&state=new,back,seen,working,repaired,dismissed`)
      const those = findings.filter((one) => one.name === name)
      expect([name, those.length, findings.map((one) => one.name)]).toEqual([name, 1, expect.any(Array)])
      return w.get(those[0]!.id)
    },
    get: async (id, who = A.viewer) => StudioFindingLook.parse(await j.ok(who, 'GET', at(`/findings/${id}`))),
    say: async (id, body, who = A.editor) => StudioAgentFinding.parse(await j.ok(who, 'POST', at(`/findings/${id}/state`), { version: (await w.get(id)).finding.version, ...body })),
    watches: async (who = A.viewer) => StudioWatchList.parse(await j.ok(who, 'GET', at('/watches'))).watches,
    watch: async (agent = 'refunds') => (await w.watches()).find((one) => one.agent === agent && one.area === REAL_AREA.id)!,
    async set(over = {}, who = A.editor) {
      const { every, afterLow, monthUsd, proposeFrom, timeZone, version } = await w.watch(over.agent)
      return StudioWatch.parse(await j.ok(who, 'PUT', at('/watches'), { runtimeId: runtime.id, area: REAL_AREA.id, agent: 'refunds', isOn: true, every, afterLow, monthUsd, proposeFrom, timeZone, version, ...over }))
    },
    // that its key and its tests are made up does not matter here
    released: (version = '1.0.0', { projectVersion = 1, digest = 'a'.repeat(64), takenBack = false } = {}) => t.admin.begin(async (tx: typeof t.admin) => {
      const at = new Date(clock.now)
      await tx`set local session_replication_role = replica`
      await tx`
        insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, state, asked_at, asked_words, reviewed_at, reviewed_words, statement, report_id, taken_back_at, taken_back_words, published_at, signed_with, file_digest, file_bytes)
        values (${Bun.randomUUIDv7()}, ${org}, ${w.project}, ${projectVersion}, ${`refund-${w.project}`}, ${version}, ${digest}, ${takenBack ? 'taken_back' : 'published'}, ${at}, 'x', ${at}, 'x', 'x', gen_random_uuid(), ${takenBack ? at : null}, ${takenBack ? 'x' : null}, ${at}, gen_random_uuid(), ${'b'.repeat(64)}, 1)`
    }),
    async low(n, agent = 'refunds') {
      clock.now += 1_000
      const sent = await runtime.agents({ areas: { [REAL_AREA.id]: [{ package: PACKAGE, agent, lowWaiting: n }] } })
      expect(sent.status).toBe(200)
    },
    async close() {
      await deps.studioLink.close()
      await j.m.w.close()
    },
  }
  const at = (rest: string) => `/projects/${w.project}/improve${rest}`
  return w
}
/** A change of a group in the list of the improvement page. */
export const changesOf = async (w: FindingsWorld): Promise<StudioImproveChange[]> => ((await w.j.ok(w.A.viewer, 'GET', `/projects/${w.project}/improve`)) as { changes: StudioImproveChange[] }).changes
export const EVERY_SIGN = [...SIGNS_OF_WORK]
