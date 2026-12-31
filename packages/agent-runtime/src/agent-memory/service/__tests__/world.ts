/** The memory of the area `finance`, in this database alone or with the strict made-up service beside it, as the program puts the parts together. */
import { sealSetting } from '../../../area-settings/index.ts'
import { pause, systemClock } from '../../../clock/index.ts'
import { createContentChecks, forgottenValues, parseContentPolicy, storedHiddenValues } from '../../../content-checks/index.ts'
import type { Clock, Json } from '../../../contracts/index.ts'
import type { Fetch } from '../../../http/index.ts'
import type { RecordWorld } from '../../../record/__tests__/db.ts'
import { QuestionVectors } from '../../../search/index.ts'
import { addSetting, getNewestSetting, holdSettings } from '../../../store/index.ts'
import { MADE_UP_CLOUD_MEMORIES, type MadeUpCloudMemory, madeUpMem0, madeUpOwnMemory, type MadeUpOwnOptions, madeUpSupermemory, type MadeUpSupermemoryOptions, madeUpToolsMemory, type MadeUpToolsOptions, madeUpVectorModel } from '../../../testing/index.ts'
import { type AgentMemoryOptions, beginService, leaveService, MemoryCarrier, MemoryDesk, MemoryReader, type MemoryRules, MemorySearch, MemoryServiceDesk, type MemoryServiceName, MemoryServices, ProgramMemories, ServiceIdentities, ServiceProblem, settingOfService, StoredAgentMemory, takeServiceSettingAway, USUAL_KINDS, USUAL_OWNERS } from '../../index.ts'

export interface ServiceWorldOptions {
  /** Which made-up service stands beside the database. */
  kind?: MemoryServiceName
  /** A second one, in another cloud, for whoever moves from one to the other. */
  second?: Exclude<MemoryServiceName, 'mem0'>
  /** What the service of the company's own can. */
  ownOptions?: Omit<MadeUpOwnOptions, 'now'>
  /** What Supermemory does otherwise there. */
  supermemoryOptions?: Omit<MadeUpSupermemoryOptions, 'now'>
  /** Which tools the MCP server has, and what it does wrong. */
  toolsOptions?: Omit<MadeUpToolsOptions, 'now'>
  /** One that runs already, in place of a made-up one of its kind. */
  stands?: MadeUpCloudMemory
  /** The Runtime signs in as its machine, and nobody has given a key. */
  isMachine?: boolean
  policy?: () => Json
  /** The runs whose case has a class that keeps its texts to itself (GRD-3). */
  closed?: () => readonly string[]
  isStopped?: () => boolean
  isOn?: () => boolean
  requestMs?: number
  fetch?: typeof fetch
  clock?: Clock
}

const RULES: MemoryRules = { owners: USUAL_OWNERS, people: {}, ...USUAL_KINDS, programs: { ask: false, longestMs: 365 * 86_400_000 } }

const CLOUD_OF_HOST: ReadonlyArray<readonly [names: RegExp, kind: MemoryServiceName]> = [[/\.amazonaws\.com$/, 'agentcore'], [/\.googleapis\.com$/, 'vertex'], [/(\.azure\.com|\.microsoftonline\.com)$/, 'azurefoundry'], [/^memory\.acme\.example$/, 'own'], [/^tools\.acme\.example$/, 'mcp'], [/\.supermemory\.ai$/, 'supermemory']]

/** A clock that runs so many times as fast as that of the machine, and shows the same in each program that knows its beginning. */
export function fastClock({ from, times }: { from: number; times: number }): Clock {
  const now = () => new Date(from + (Date.now() - from) * times)
  return { now, waitUntil: (time, signal) => pause(systemClock, Math.max(0, (time.getTime() - now().getTime()) / times), signal) }
}

export async function serviceWorld(w: RecordWorld, { kind = 'mem0', second, ownOptions = {}, supermemoryOptions = {}, toolsOptions = {}, stands, isMachine = false, policy = () => ({}), isStopped = () => false, isOn = () => true, closed = () => [], requestMs, fetch: own, clock: given }: ServiceWorldOptions = {}) {
  const { store } = w.t
  /** The time of the test, which goes on as that of the machine does. */
  const began = performance.now()
  const now = given ? () => given.now() : () => new Date(w.clock.at + Math.round(performance.now() - began))
  const clock: Clock = given ?? { now, waitUntil: (time: Date, signal?: AbortSignal) => pause(systemClock, Math.max(0, time.getTime() - now().getTime()), signal) }
  const made = madeUpMem0({ now: () => now().getTime() })
  const cloudOf = (of: Exclude<MemoryServiceName, 'mem0'>): MadeUpCloudMemory => {
    const time = { now: () => now().getTime() }
    return of === 'mcp' ? madeUpToolsMemory(Object.assign(toolsOptions, time)) : of === 'own' ? madeUpOwnMemory({ ...ownOptions, ...time }) : of === 'supermemory' ? madeUpSupermemory({ ...supermemoryOptions, ...time }) : MADE_UP_CLOUD_MEMORIES[of](time)
  }
  const cloud = kind === 'mem0' ? null : (stands ?? cloudOf(kind))
  const served = cloud ?? made
  const other = second ? cloudOf(second) : null
  await served.service.open()
  await other?.service.open()
  const key = { now: (cloud?.key ?? 'm0-first') as string | null }
  /** Each cloud is reached under its own names, and what has another one is on this machine. */
  const throughCloud: Fetch = (input, init) => {
    const host = new URL(input instanceof Request ? input.url : input).hostname
    const at = CLOUD_OF_HOST.find(([names]) => names.test(host))?.[1]
    return (second && at === second ? other!.fetch : cloud?.fetch ?? fetch)(input, init)
  }
  const [errors, states, away]: [unknown[], string[], string[]] = [[], [], []]
  const outside = createContentChecks({ values: forgottenValues, policyOf: () => parseContentPolicy(policy()) })
  const forOutside = async (areaId: string, text: string): Promise<string | null> => {
    const { verdict, value } = await outside.check({ areaId, caseId: 'memory-service', place: 'to_system', value: text })
    return verdict === 'refuse' ? null : (value as string)
  }
  const services: MemoryServices = new MemoryServices({
    store, clock, keys: w.keys, fetch: own ?? throughCloud, isOn, forOutside, identities: new ServiceIdentities({ fetch: own ?? throughCloud, clock: kind === 'mcp' ? clock : systemClock, ...(cloud && { env: cloud.env }) }),
    key: async (_area, of) => {
      if (of === second) return other!.key
      if (key.now === null) throw new ServiceProblem('key', 'Nobody has given its key yet.')
      return key.now
    },
    onAway: (_area, why) => away.push(why),
  })
  /** Another program with the same database. */
  const newCarrier = () => new MemoryCarrier({
    store, clock, services, classes: { closedRuns: async () => new Set(closed()) }, areas: () => ['finance'], isStopped: async () => isStopped(), forOutside, onOver: async () => {}, onReplaced: (tx, kinds) => takeServiceSettingAway(tx, { keys: w.keys, clock }, kinds), onError: (_area, error) => void errors.push(error),
    onState: (_area, what, details) => states.push(`${what} ${details}`), ...(requestMs !== undefined && { requestMs }),
  })
  const carrier = newCarrier()
  const model = madeUpVectorModel()
  const search = new MemorySearch({ store, clock, modelOf: () => model, isOn: () => true, questions: new QuestionVectors({ clock, forVendor: async (_area, what) => what }), hasPgvector: async () => false, services })
  const options = { store, clock, content: createContentChecks({ values: storedHiddenValues({ store, keys: w.keys }), policyOf: () => parseContentPolicy(policy()) }), keys: w.keys, search, services, rulesOf: () => RULES } satisfies AgentMemoryOptions
  const reader = new MemoryReader({ store, clock, areas: () => ['finance'], modelOf: () => model, isStopped: async () => false, isPaused: () => false, forVendor: async (_area, what) => what, onAway() {}, onError: (_area, error) => void errors.push(error) })
  const never = new AbortController().signal

  return {
    made, cloud, other, does: served.does, key, services, carrier, newCarrier, options, errors, states, away, clock, forOutside,
    memory: new StoredAgentMemory(options), programs: new ProgramMemories(options), desk: new MemoryDesk(options), serviceDesk: new MemoryServiceDesk({ store, clock, ring: () => carrier.ring() }),
    /** This database makes the vectors of its own model. */
    read: () => reader.round('finance', never),
    round: (one = carrier) => one.round('finance', never),
    /** An administrator connects it: the setting with its seal, and the beginning of the move. */
    connect: (value: Json = cloud ? (cloud.setting({ isMachine }) as Json) : { address: made.service.url, textsLeaveTheNetwork: true }, of: MemoryServiceName = kind) => store.inArea('finance', async (tx) => {
      const place = (await holdSettings(tx))!
      const row = { number: place.next, name: settingOfService(of), value, replaces: (await getNewestSetting(tx, settingOfService(of)))?.number ?? null, backTo: null, by: 'adam', approvedBy: null, at: now(), reason: 'The group has decided so.' }
      await addSetting(tx, { ...row, ...sealSetting(w.keys, 'finance', row) })
      await beginService(tx, { kind: of, setting: place.next, at: now() })
    }),
    leave: (of: MemoryServiceName = kind) => store.inArea('finance', (tx) => leaveService(tx, of, now())),
    state: async () => (await new MemoryServiceDesk({ store, clock, ring: () => {} }).state('finance')),
    /** What the service shows, whatever area it is of. */
    there: () => (cloud ? cloud.shown().map(({ text }) => text) : made.shown().map(({ memory }) => memory)).toSorted(),
    async close() {
      await served.service.close()
      await other?.service.close()
    },
  }
}
export type ServiceWorld = Awaited<ReturnType<typeof serviceWorld>>
