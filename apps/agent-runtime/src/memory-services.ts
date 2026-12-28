/**
 * Where the memory of an area is kept (MEM-3, #2083): in this database, or in a memory service of another company, which an administrator connects with
 * a reason and a key. Here is what the program gives it: the rules for what may leave, the key, and the part that carries entries there and back.
 * docs/agents/memory.md, "A memory service of another company", is the page.
 */
import {
  dropServiceKey, hasOurEntries, MEMORY_SERVICES, MemoryCarrier, MemoryServiceDesk, type MemoryServiceKind, memoryServiceKind, memoryServiceSchema, MemoryServices, type MemoryServiceSettings, putServiceKey, readServiceKey, ServiceProblem,
  settingOfService, type ShownService, type Trial, tryService,
} from '@nexgile/agent-runtime/agent-memory'
import type { SettingAnswer, SettingsDesk, StoredSetting } from '@nexgile/agent-runtime/area-settings'
import { asksPerson, CheckAway, type ContentChecksOptions, createContentChecks, forgottenValues, heldHarms, type MeaningFinder, MeaningsAway, type OutsideCheck } from '@nexgile/agent-runtime/content-checks'
import type { Clock, Stops } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import { type AreaSecrets, usableAsSecret } from '@nexgile/agent-runtime/secrets'
import { getMemoryService, getSettingProposal, knownMemoryOutside, type Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Settings
  areaSettings: Pick<AreaSettingsNow, 'onChange'>
  secrets: Pick<AreaSecrets, 'given' | 'readPlace'>
  network: Pick<Network, 'fetch'>
  store: Store
  stops: Stops
  policyOf: ContentChecksOptions['policyOf']
  meanings: MeaningFinder
  outside: readonly OutsideCheck[]
  clock: Clock
  log: Log
}
export interface MemoryServicesInProgram {
  services: MemoryServices
  desk: MemoryServiceDesk
  /** Something was written or deleted, or the area has another key: look now. */
  ring(areaId?: string, isNew?: boolean): void
  part: Part
}

export function createMemoryServices({ settings, areaSettings, secrets, network, store, stops, policyOf, meanings, outside, clock, log }: Base): MemoryServicesInProgram {
  // it is set on a page alone, so it holds only as long as pages may set something: without that part, nothing new leaves
  const isOn = (areaId: string): boolean => hasFeature(settings, areaId, 'memory') && hasFeature(settings, areaId, 'settings')
  const checks = createContentChecks({ values: forgottenValues, policyOf, meanings, outside })

  /** What agents remember belongs to no case, and the service is a system outside: what the rules of the area hide from those is hidden from this one too. */
  const forOutside = async (areaId: string, text: string, release?: string): Promise<string | null> => {
    try {
      const { verdict, value, ...note } = await checks.check({ areaId, caseId: 'memory', ...(release !== undefined && { release }), place: 'to_system', value: text })
      const away = note.checks?.find((one) => one.isAway)
      if (away) throw new ServiceProblem('away', `The check "${away.check}" does not answer, so no text leaves.`)
      // nobody is asked about an entry: a value that a person would have to allow stays here
      return verdict === 'refuse' || heldHarms(note).length > 0 || asksPerson(note) ? null : (value as string)
    } catch (error) {
      throw error instanceof MeaningsAway || error instanceof CheckAway ? new ServiceProblem('away', error.message) : error
    }
  }

  const services = new MemoryServices({
    store, clock, isOn, forOutside, keys: settings.encryptionKeys, fetch: network.fetch,
    key: (areaId, kind, of) => readServiceKey(secrets, areaId, kind, of),
    onAway: (area, why) => log.warn('memory_service_not_asked', { area, why }),
    onDoubt: (area) => carrier.ring(area),
  })
  const carrier: MemoryCarrier = new MemoryCarrier({
    store, clock, services, forOutside,
    areas: () => settings.areas.map(({ id }) => id),
    isStopped: async (areaId) => !isOn(areaId) || (await stops.covering({ areaId })) !== null,
    onOver: (tx, kind) => dropServiceKey(tx, clock, kind, { kind: 'system' }),
    onError: (area, error) => log.warn('memory_service_waits', { area, ...errorWords(error) }),
    onState: (area, what, details) => log[what === 'away' ? 'warn' : 'info']('memory_service', { area, what, details }),
  })
  const over = new AbortController()
  let working: Promise<unknown> = Promise.resolve()
  let forgetChanges = (): void => {}
  return {
    services,
    desk: new MemoryServiceDesk({ store, clock, ring: (area) => carrier.ring(area) }),
    ring: (area, isNew) => carrier.ring(area, isNew),
    part: {
      name: 'memory-services',
      async start() {
        forgetChanges = areaSettings.onChange(({ areaId, names }) => void (names.some((name) => name.startsWith(settingOfService(''))) && carrier.ring(areaId, true)))
        working = carrier.run(over.signal)
      },
      async stop() {
        forgetChanges()
        over.abort()
        await working
      },
    },
  }
}

/** So long a service has for its trial, with all its requests. */
const TRIAL_MS = 60_000

/** Where the key is: what somebody has typed, or its place in the key service of the company. */
export type KeyGiven = { value: string } | Exclude<MemoryServiceSettings['key'], 'stored'>
export interface ServiceToConnect {
  service: string
  address: string
  key: KeyGiven
  replaces: number | null
  reason: string
  by: string
}
type NotGood = { kind: 'not_good'; field: 'key' | 'address'; problem: Exclude<Trial, { ok: true }>['problem'] | 'unusable'; message: string }
export type ServiceConnected = { kind: 'connected' } | { kind: 'waits'; proposal: string } | NotGood | (SettingAnswer & { kind: 'refused' })

export interface ServicePlace extends ShownService {
  title: string | null
  address: string | null
  key: 'kept' | 'missing' | 'elsewhere' | null
  /** The newest change of the setting: who has said yes, or has brought the entries back. */
  change: StoredSetting['row'] | null
  /** The setting does not hold: nobody has saved it here, or pages may set nothing any more. Then no text leaves, and agents read from the database. */
  isBroken: boolean
  /** A change that a second administrator has to agree to. */
  waits: { id: string; by: string } | null
  offers: Array<Pick<MemoryServiceKind, 'title' | 'address' | 'keyAt'> & { service: string; change: number | null }>
}

export interface MemoryServicePagesOptions extends Pick<MemoryServicesInProgram, 'desk' | 'ring' | 'services'> {
  settings: Pick<Settings, 'encryptionKeys'>
  areaSettings: Pick<AreaSettingsNow, 'look'>
  settingsDesk: Pick<SettingsDesk, 'change' | 'one' | 'wouldBe'>
  secrets: Pick<AreaSecrets, 'given' | 'readPlace'>
  network: Pick<Network, 'fetch'>
  store: Store
  clock: Clock
  /** What a service needs a moment for takes real time. */
  machineClock: Clock
}

/** How an administrator connects a memory service on a page. */
export class MemoryServicePages {
  constructor(private readonly options: MemoryServicePagesOptions) {}

  async get(areaId: string): Promise<ServicePlace> {
    const { areaSettings, desk, services, settingsDesk, store } = this.options
    // another copy of the Runtime may have saved it a moment ago
    await areaSettings.look()
    const offers = Object.entries(MEMORY_SERVICES).map(([service, { title, address, keyAt }]) => ({ service, title, address, keyAt, change: settingsDesk.one(areaId, settingOfService(service)).change?.row.number ?? null }))
    const state = await desk.state(areaId)
    const [open, waits] = await store.inArea(areaId, async (tx) => {
      const found = await Promise.all(offers.map(({ service }) => getSettingProposal(tx, { waitsFor: settingOfService(service) })))
      return [await services.open(tx, areaId), found.find((one) => one !== null) ?? null] as const
    }, 'memory_service.get')
    const kind = state.row && memoryServiceKind(state.row.kind)
    const isOver = state.row === null || state.row.state === 'over'
    return {
      ...state, offers,
      title: kind?.title ?? null,
      address: open?.settings.address ?? null,
      key: isOver ? null : open && open.settings.key !== 'stored' ? 'elsewhere' : state.keyGivenAt ? 'kept' : 'missing',
      change: isOver ? null : settingsDesk.one(areaId, settingOfService(state.row!.kind)).change?.row ?? null,
      isBroken: !isOver && (open === null || !services.isOn(areaId)),
      waits: waits && { id: waits.id, by: waits.by },
    }
  }

  /** Tries the service, and then the entries go there. Null: this version of the program knows no such service. */
  async connect(areaId: string, { service, address, key, replaces: seen, reason, by }: ServiceToConnect): Promise<ServiceConnected | null> {
    const { areaSettings, clock, ring, secrets, settings, settingsDesk } = this.options
    const kind = memoryServiceKind(service)
    if (!kind) return null
    await areaSettings.look()
    const name = settingOfService(service)
    const { value: before, change: last } = settingsDesk.one(areaId, name)
    const value = { address, key: 'value' in key ? ('stored' as const) : key, textsLeaveTheNetwork: true }
    // somebody has brought the entries back from the one that was here. A new one writes over nobody
    const change = { name, value, replaces: seen ?? (before === null ? last?.row.number ?? null : null), reason, by }
    const would = await settingsDesk.wouldBe(areaId, change)
    if (would.kind === 'refused') return would
    const wanted = memoryServiceSchema(kind).parse(value)
    const usable = 'value' in key ? usableKey(key.value) : null
    if (usable && 'kind' in usable) return usable

    const problem = await this.tried(areaId, kind, wanted, () => (usable ? Promise.resolve(usable.key) : readServiceKey(secrets, areaId, service, wanted)))
    if (problem) return problem
    const answer = await settingsDesk.change(areaId, change, async (tx) => {
      if (usable) await putServiceKey(tx, { keys: settings.encryptionKeys, clock }, { kind: service, value: usable.key, actor: { kind: 'person', id: by } })
    })
    if (answer.kind === 'refused') return answer
    if (answer.kind === 'waits') return { kind: 'waits', proposal: answer.proposal }
    ring(areaId, true)
    return { kind: 'connected' }
  }

  /** Another key for the service that the area has. */
  async giveKey(areaId: string, value: string, by: string): Promise<{ kind: 'given' } | { kind: 'no_service' | 'elsewhere' } | NotGood> {
    const { clock, ring, services, settings, store } = this.options
    const usable = usableKey(value)
    if ('kind' in usable) return usable
    const open = await store.inArea(areaId, (tx) => services.open(tx, areaId), 'memory_service.open')
    if (!open) return { kind: 'no_service' }
    if (open.settings.key !== 'stored') return { kind: 'elsewhere' }
    const problem = await this.tried(areaId, memoryServiceKind(open.row.kind)!, open.settings, () => Promise.resolve(usable.key))
    if (problem) return problem
    const isKept = await store.inArea(areaId, async (tx) => {
      const now = await getMemoryService(tx)
      if (now?.id !== open.row.id || now.state === 'over') return false
      await putServiceKey(tx, { keys: settings.encryptionKeys, clock }, { kind: open.row.kind, value: usable.key, actor: { kind: 'person', id: by } })
      return true
    }, 'memory_service.give_key')
    if (!isKept) return { kind: 'no_service' }
    ring(areaId, true)
    return { kind: 'given' }
  }

  /** Null: it does what it should. Where entries of the area stand already, the key has to open the same account. */
  private async tried(areaId: string, kind: MemoryServiceKind, { address }: MemoryServiceSettings, key: () => Promise<string>): Promise<NotGood | null> {
    const { machineClock, network, store } = this.options
    const service = kind.open({ address, key, fetch: network.fetch })
    const [row, known] = await store.inArea(areaId, async (tx) => {
      const now = await getMemoryService(tx)
      return [now, now && now.state !== 'over' ? await knownMemoryOutside(tx, now.id) : null] as const
    }, 'memory_service.known')
    const signal = AbortSignal.timeout(TRIAL_MS)
    const trial = row && row.state !== 'over' ? await hasOurEntries(service, row.space, known, signal) : await tryService(service, machineClock, signal)
    if (trial.ok) return null
    const { problem, message } = trial
    return { kind: 'not_good', field: problem === 'key' || problem === 'other_account' ? 'key' : 'address', problem, message }
  }
}

function usableKey(text: string): { key: string } | NotGood {
  const read = usableAsSecret(text.trim())
  return 'problem' in read ? { kind: 'not_good', field: 'key', problem: 'unusable', message: `It ${read.problem}.` } : { key: read.value }
}
