/** The memory of the area `finance`, in this database alone or with the strict made-up service beside it, as the program puts the parts together. */
import { sealSetting } from '../../../area-settings/index.ts'
import { pause, systemClock } from '../../../clock/index.ts'
import { createContentChecks, forgottenValues, parseContentPolicy, storedHiddenValues } from '../../../content-checks/index.ts'
import type { Clock, Json } from '../../../contracts/index.ts'
import type { RecordWorld } from '../../../record/__tests__/db.ts'
import { QuestionVectors } from '../../../search/index.ts'
import { addSetting, getNewestSetting, holdSettings } from '../../../store/index.ts'
import { madeUpMem0, madeUpVectorModel } from '../../../testing/index.ts'
import { type AgentMemoryOptions, beginService, leaveService, MemoryCarrier, MemoryDesk, MemoryReader, MemorySearch, MemoryServiceDesk, MemoryServices, ServiceProblem, settingOfService, StoredAgentMemory } from '../../index.ts'

export interface ServiceWorldOptions {
  policy?: () => Json
  isStopped?: () => boolean
  isOn?: () => boolean
  requestMs?: number
  fetch?: typeof fetch
  clock?: Clock
}

/** A clock that runs so many times as fast as that of the machine, and shows the same in each program that knows its beginning. */
export function fastClock({ from, times }: { from: number; times: number }): Clock {
  const now = () => new Date(from + (Date.now() - from) * times)
  return { now, waitUntil: (time, signal) => pause(systemClock, Math.max(0, (time.getTime() - now().getTime()) / times), signal) }
}

export async function serviceWorld(w: RecordWorld, { policy = () => ({}), isStopped = () => false, isOn = () => true, requestMs, fetch: own, clock: given }: ServiceWorldOptions = {}) {
  const { store } = w.t
  /** The time of the test, which goes on as that of the machine does. */
  const began = performance.now()
  const now = given ? () => given.now() : () => new Date(w.clock.at + Math.round(performance.now() - began))
  const clock: Clock = given ?? { now, waitUntil: (time: Date, signal?: AbortSignal) => pause(systemClock, Math.max(0, time.getTime() - now().getTime()), signal) }
  const made = madeUpMem0({ now: () => now().getTime() })
  await made.service.open()
  const key = { now: 'm0-first' as string | null }
  const [errors, states, away]: [unknown[], string[], string[]] = [[], [], []]
  const outside = createContentChecks({ values: forgottenValues, policyOf: () => parseContentPolicy(policy()) })
  const forOutside = async (areaId: string, text: string): Promise<string | null> => {
    const { verdict, value } = await outside.check({ areaId, caseId: 'memory-service', place: 'to_system', value: text })
    return verdict === 'refuse' ? null : (value as string)
  }
  const services: MemoryServices = new MemoryServices({
    store, clock, keys: w.keys, fetch: own ?? fetch, isOn, forOutside,
    key: async () => {
      if (key.now === null) throw new ServiceProblem('key', 'Nobody has given its key yet.')
      return key.now
    },
    onAway: (_area, why) => away.push(why),
  })
  /** Another program with the same database. */
  const newCarrier = () => new MemoryCarrier({
    store, clock, services, areas: () => ['finance'], isStopped: async () => isStopped(), forOutside, onOver: async () => {}, onError: (_area, error) => void errors.push(error),
    onState: (_area, what, details) => states.push(`${what} ${details}`), ...(requestMs !== undefined && { requestMs }),
  })
  const carrier = newCarrier()
  const model = madeUpVectorModel()
  const search = new MemorySearch({ store, clock, modelOf: () => model, isOn: () => true, questions: new QuestionVectors({ clock, forVendor: async (_area, what) => what }), hasPgvector: async () => false, services })
  const options: AgentMemoryOptions = { store, clock, content: createContentChecks({ values: storedHiddenValues({ store, keys: w.keys }), policyOf: () => parseContentPolicy(policy()) }), keys: w.keys, search, services }
  const reader = new MemoryReader({ store, clock, areas: () => ['finance'], modelOf: () => model, isStopped: async () => false, isPaused: () => false, forVendor: async (_area, what) => what, onAway() {}, onError: (_area, error) => void errors.push(error) })
  const never = new AbortController().signal

  return {
    made, key, services, carrier, newCarrier, options, errors, states, away, clock, forOutside,
    memory: new StoredAgentMemory(options), desk: new MemoryDesk(options), serviceDesk: new MemoryServiceDesk({ store, clock, ring: () => carrier.ring() }),
    /** This database makes the vectors of its own model. */
    read: () => reader.round('finance', never),
    round: (one = carrier) => one.round('finance', never),
    /** An administrator connects it: the setting with its seal, and the beginning of the move. */
    connect: (value: Json = { address: made.service.url, textsLeaveTheNetwork: true }) => store.inArea('finance', async (tx) => {
      const place = (await holdSettings(tx))!
      const row = { number: place.next, name: settingOfService('mem0'), value, replaces: (await getNewestSetting(tx, settingOfService('mem0')))?.number ?? null, backTo: null, by: 'adam', approvedBy: null, at: now(), reason: 'The group has decided so.' }
      await addSetting(tx, { ...row, ...sealSetting(w.keys, 'finance', row) })
      await beginService(tx, { kind: 'mem0', setting: place.next, at: now() })
    }),
    leave: () => store.inArea('finance', (tx) => leaveService(tx, 'mem0', now())),
    state: async () => (await new MemoryServiceDesk({ store, clock, ring: () => {} }).state('finance')),
    /** What the service shows, whatever area it is of. */
    there: () => made.shown().map(({ memory }) => memory).toSorted(),
    async close() {
      await made.service.close()
    },
  }
}
export type ServiceWorld = Awaited<ReturnType<typeof serviceWorld>>
