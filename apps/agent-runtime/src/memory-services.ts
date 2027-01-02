/**
 * Where the memory of an area is kept (MEM-3, #2083): in this database, or in a memory service of another company, which an administrator connects with
 * a reason and a key. Here is what the program gives it: the rules for what may leave, the key, and the part that carries entries there and back.
 * docs/agents/memory.md, "A memory service of another company", is the page.
 */
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import {
  awsKeyParts, dropServiceKey, hasOurEntries, isJoinWhole, isMachineSignIn, isSamePlace, type Join, leftOutOf, MEMORY_SERVICES, MemoryCarrier, MemoryServiceDesk, type MemoryServiceKind, memoryServiceKind, memoryServiceSchema, MemoryServices, type MemoryServiceSettings, type OpenService, putServiceKey,
  offeredTools, type OfferedTools, readFrom, readServiceKey, ServiceIdentities, ServiceProblem, type ServiceStands, settingOfService, type SignInWay, takeServiceSettingAway, type Trial, titleOf, tryService, tryTalks,
} from '@nexgile/agent-runtime/agent-memory'
import type { SettingAnswer, SettingsDesk, StoredSetting } from '@nexgile/agent-runtime/area-settings'
import { CheckAway, type ContentChecksOptions, createContentChecks, forgottenValues, mayLeave, type MeaningFinder, MeaningsAway, type OutsideCheck } from '@nexgile/agent-runtime/content-checks'
import { type Clock, isHeaderValue, type Json, type JsonObject, type Stops, type WhyNotTo } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import { OutsideTalks, TalkTexts, type TalksElsewhere, talksElsewhere } from '@nexgile/agent-runtime/conversations'
import type { OrganizationRules } from '@nexgile/agent-runtime/organization-rules'
import { type AreaSecrets, nameIn, usableAsSecret } from '@nexgile/agent-runtime/secrets'
import { type AreaTx, getMemoryServices, getSetting, getSettingProposal, holdSettings, knownMemoryOutside, type MemoryServiceTried, noteMemoryServiceTried, type Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { type Forbidden, type OrganizationAbove, whyNotHere, whyNotMachine } from './area-settings/memory-services.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import { memoryRules } from './memory-part.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Settings
  areaSettings: Pick<AreaSettingsNow, 'onChange'>
  organizationRules: Pick<OrganizationRules, 'onChange'>
  /** Which services the rules of the organisation allow. */
  above: OrganizationAbove
  secrets: Pick<AreaSecrets, 'given' | 'readPlace'>
  network: Pick<Network, 'fetch'>
  store: Store
  stops: Stops
  policyOf: ContentChecksOptions['policyOf']
  meanings: MeaningFinder
  whyNotTo: WhyNotTo
  classes: Pick<ClassDesk, 'closedRuns'>
  outside: readonly OutsideCheck[]
  clock: Clock
  /** Tokens of a cloud end by the time of the machine. */
  machineClock: Clock
  env: Record<string, string | undefined>
  log: Log
}
export interface MemoryServicesInProgram {
  services: MemoryServices
  /** Who the Runtime is in the clouds. One for the whole program, so that a token is asked for once. */
  identities: ServiceIdentities
  desk: MemoryServiceDesk
  /** The copies of conversations that stand there. */
  talks: TalksElsewhere
  /** Something was written or deleted, or the area has another key: look now. */
  ring(areaId?: string, isNew?: boolean): void
  part: Part
}

export function createMemoryServices({ settings, areaSettings, organizationRules, above, secrets, network, store, stops, policyOf, meanings, whyNotTo, classes, outside, clock, machineClock, env, log }: Base): MemoryServicesInProgram {
  // it is set on a page alone, so it holds only as long as pages may set something: without that part, nothing new leaves
  const isOn = (areaId: string): boolean => hasFeature(settings, areaId, 'memory') && hasFeature(settings, areaId, 'settings')
  const checks = createContentChecks({ values: forgottenValues, policyOf, meanings, outside })

  /** What agents remember belongs to no case, and the service is a system outside: what the rules of the area hide from those is hidden from this one too. */
  const forOutside = async (areaId: string, text: string, { to, release }: { to: string; release?: string | undefined }): Promise<string | null> => {
    if ((await whyNotTo(areaId, {}, to)) !== null) return null
    try {
      return await mayLeave(checks, { areaId, caseId: 'memory', ...(release !== undefined && { release }), place: 'to_system', value: text })
    } catch (error) {
      throw error instanceof MeaningsAway || error instanceof CheckAway ? new ServiceProblem('away', error.message) : error
    }
  }

  const areaOf = new Map(settings.areas.map((area) => [area.id, area]))
  const identities = new ServiceIdentities({ fetch: network.fetch, clock: machineClock, env })
  const services = new MemoryServices({
    store, clock, isOn, forOutside, identities, keys: settings.encryptionKeys, fetch: network.fetch,
    // the settings file and the rules of the organisation can have changed since somebody connected it. What stands there already is deleted there in any case
    mayUse(areaId, { kind, state }, of) {
      const area = areaOf.get(areaId)
      if (!area) return false
      const isAllowed = state === 'leaving' || whyNotHere(area, kind, above) === null
      return isAllowed && (!isMachineSignIn(of) || whyNotMachine(area, settings.development !== null, memoryServiceKind(kind)!.addressOf(of)) === null)
    },
    withinMs: (areaId) => (areaOf.get(areaId)?.memory.waitSeconds ?? 2) * 1000,
    key: (areaId, kind, of) => readServiceKey(secrets, areaId, kind, of),
    onAway: (area, why) => log.warn('memory_service_not_asked', { area, why }),
    onDoubt: (area) => carrier.ring(area),
  })
  const talks = new OutsideTalks({ store, clock, keys: settings.encryptionKeys, texts: new TalkTexts(store.objects), forOutside, whyNotTo })
  const carrier: MemoryCarrier = new MemoryCarrier({
    store, clock, services, forOutside, classes, talks,
    areas: () => settings.areas.map(({ id }) => id),
    isStopped: async (areaId) => !isOn(areaId) || (await stops.covering({ areaId })) !== null,
    onOver: (tx, kind) => dropServiceKey(tx, clock, kind, { kind: 'system' }),
    onReplaced: (tx, kinds) => takeServiceSettingAway(tx, { keys: settings.encryptionKeys, clock }, kinds),
    onError: (area, error) => log.warn('memory_service_waits', { area, ...errorWords(error) }),
    onState: (area, what, details) => log[what === 'away' ? 'warn' : 'info']('memory_service', { area, what, details }),
  })
  const over = new AbortController()
  let working: Promise<unknown> = Promise.resolve()
  let forgetChanges = (): void => {}
  return {
    services, identities,
    talks: talksElsewhere(services, talks, store),
    desk: new MemoryServiceDesk({ store, clock, rulesOf: memoryRules(settings), ring: (area) => carrier.ring(area) }),
    ring: (area, isNew) => carrier.ring(area, isNew),
    part: {
      name: 'memory-services',
      async start() {
        const forget = [
          areaSettings.onChange(({ areaId, names }) => void (names.some((name) => name.startsWith(settingOfService(''))) && carrier.ring(areaId, true))),
          // what they allow again goes on at once
          organizationRules.onChange(() => settings.areas.forEach(({ id }) => carrier.ring(id, true))),
        ]
        forgetChanges = () => forget.forEach((one) => one())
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
const TRIAL_MS = 90_000
/** And so long an MCP server to say which tools it has. */
const LOOK_MS = 20_000

/** Where the key is: what somebody has typed, or its place in the key service of the company. */
export type KeyGiven = { value: string } | Exclude<NonNullable<MemoryServiceSettings['key']>, 'stored'>
export interface ServiceToConnect extends Pick<MemoryServiceSettings, 'address' | 'place' | 'signIn' | 'signInAddress' | 'without' | 'join'> {
  service: string
  /** Null: the one that the service has already, or the Runtime signs in as what it is in the cloud. */
  key: KeyGiven | null
  /** The conversations of the area go there too. Left out: as it was, and nowhere else at the first time. */
  talks?: boolean
  replaces: number | null
  /** The service that agents read from, as the person has seen it: it deletes everything when this one is there. Null: this database. Left out: nobody looks whether it is another one now. */
  instead?: string | null
  reason: string
  by: string
}
type NotGood = { kind: 'not_good'; /** `join.<call>.<where>`: how the tools of an MCP server are joined. */ field: 'key' | 'address' | 'signIn' | 'talks' | `join.${string}`; problem: Exclude<Trial, { ok: true }>['problem'] | 'unusable'; message: string; /** What was looked at one by one, where the kind has that. */ lines?: MemoryServiceTried['lines'] }
export type ServiceConnected = { kind: 'connected'; /** So long it took until the trial entry was found by a question. Null: longer than the trial. */ foundAfterMs: number | null } | { kind: 'waits'; proposal: string } | NotGood | (SettingAnswer & { kind: 'refused' })

/** Of a key that somebody gives. `waits`: another administrator agrees first, and the key is given then. */
export type KeyAnswer = { kind: 'given' | 'waits' } | { kind: 'no_service' | 'elsewhere' } | { kind: 'named'; secret: string } | NotGood | (SettingAnswer & { kind: 'refused' })
/** One service, and how the area uses it. */
export interface PlaceNow extends ServiceStands {
  service: string
  title: string
  promises: MemoryServiceKind['promises'] | null
  /** The calls that it does not have, and an administrator has said that this is fine. */
  without: NonNullable<MemoryServiceSettings['without']>
  /** How its tools are joined. Null: it is no server with tools. */
  join: Join | null
  address: string | null
  place: NonNullable<MemoryServiceSettings['place']>
  signIn: SignInWay | null
  /** `none`: the Runtime signs in as what it is in the cloud. `named`: with a secret of the area (TOL-1), whose name `secret` is. */
  key: 'kept' | 'missing' | 'elsewhere' | 'none' | 'named'
  secret: string | null
  /** The newest change of the setting: who has said yes, or has brought the entries back. */
  change: StoredSetting['row'] | null
  /** The setting does not hold: nobody has saved it here, pages may set nothing any more, or the settings file forbids it. Then no text leaves, and agents read from the database. */
  isBroken: boolean
}

export interface ServiceOffer extends Pick<MemoryServiceKind, 'title' | 'vendor' | 'address' | 'addressExample' | 'needsAddress' | 'fields' | 'signIn' | 'keyAt' | 'keyForm' | 'promises' | 'mayLack' | 'joins'> {
  service: string
  /** The number of the newest change of its setting, which the next one names. */
  change: number | null
  /** Why this area may not use it, and who has said so. Null: it may. */
  forbidden: Forbidden | null
  /** What of it can keep the conversations of the area too. Null: nothing, or nobody talks with an agent in this area. */
  talks: { title: string } | null
}

export interface ServicePlace {
  /** How many entries this database has that agents may read. */
  here: number
  /** The one that agents read from, or the only one that has something of the area. Null: the memory is in this database alone. */
  now: PlaceNow | null
  others: PlaceNow[]
  /** The one that the area had last. */
  last: { title: string; overAt: Date; deleted: number; left: number | null } | null
  /** A change that a second administrator has to agree to. */
  waits: { id: string; by: string; service: string } | null
  /** Nothing new goes to a service until somebody lifts the stop. What is to be deleted there still is. */
  isStopped: boolean
  offers: ServiceOffer[]
}

export interface MemoryServicePagesOptions extends Pick<MemoryServicesInProgram, 'desk' | 'ring' | 'services' | 'identities'> {
  above: OrganizationAbove
  settings: Pick<Settings, 'encryptionKeys' | 'areas'>
  areaSettings: Pick<AreaSettingsNow, 'look'>
  settingsDesk: Pick<SettingsDesk, 'change' | 'one' | 'wouldBe'>
  secrets: Pick<AreaSecrets, 'given' | 'readPlace'>
  network: Pick<Network, 'fetch'>
  store: Store
  stops: Pick<Stops, 'covering'>
  clock: Clock
  /** What a service needs a moment for takes real time. */
  machineClock: Clock
}

/**
 * What stands in for the tools as long as nobody has chosen one: whatever else is wrong with the setting, such as an address that the area may not reach,
 * is said before anybody asks the server.
 */
const NOT_CHOSEN: Join = (() => {
  const tool = { tool: 'not-chosen', digest: `sha256:${'0'.repeat(64)}` }
  return { write: { ...tool, give: { name: '{name}', text: '{text}' } }, list: { ...tool, give: {} }, delete: { ...tool, give: { name: '{name}' } } }
})()

class OtherService extends Error {}
const OTHER_SERVICE = { kind: 'refused' as const, code: 'behind' as const, message: 'Somebody else has connected another memory service in the meantime, or has brought the memory back. Look at that first: the service that agents read from deletes everything when another one is connected.' }

/** How an administrator connects a memory service on a page. */
export class MemoryServicePages {
  constructor(private readonly options: MemoryServicePagesOptions) {}

  async get(areaId: string): Promise<ServicePlace> {
    const { above, areaSettings, desk, services, settings, settingsDesk, stops, store } = this.options
    // another copy of the Runtime may have saved it a moment ago
    await areaSettings.look()
    const area = settings.areas.find(({ id }) => id === areaId)!
    const changeOf = (service: string) => settingsDesk.one(areaId, settingOfService(service)).change?.row ?? null
    const offers = Object.entries<MemoryServiceKind>(MEMORY_SERVICES).map(([service, { open: _open, trial: _trial, isNamedByHost: _isNamedByHost, addressOf: _addressOf, talks, ...kind }]) => ({ ...kind, talks: talks && hasFeature(settings, areaId, 'chat') ? { title: talks.title } : null, service, change: changeOf(service)?.number ?? null, forbidden: whyNotHere(area, service, above) }))
    const look = async () => {
      const stands = await desk.state(areaId)
      const [open, waits, rows, before] = await store.inArea(areaId, async (tx) => {
        const found = await Promise.all(offers.map(async ({ service }) => ({ service, proposal: await getSettingProposal(tx, { waitsFor: settingOfService(service) }) })))
        const over = stands.row?.state === 'over' ? await getSetting(tx, stands.row.setting) : null
        return [new Map((await services.all(tx, areaId)).map((one) => [one.row.id, one])), found.find(({ proposal }) => proposal !== null) ?? null, await getMemoryServices(tx), over?.value ?? null] as const
      }, 'memory_service.get')
      const seen = [stands.now, ...stands.others].flatMap((one) => (one ? [`${one.row.id} ${one.row.state} ${one.row.setting}`] : []))
      return { ...stands, open, waits, before, isOneMoment: seen.join() === rows.map(({ id, state, setting }) => `${id} ${state} ${setting}`).join() }
    }
    // a service that ends between the two looks would stand there as one whose setting does not hold
    let found = await look()
    for (let more = 3; more > 0 && !found.isOneMoment; more--) found = await look()
    const { row, here, now, others, open, waits, before } = found
    const placeOf = (one: ServiceStands): PlaceNow => shownPlace(one, open.get(one.row.id), { isOn: services.isOn(areaId), change: changeOf(one.row.kind) })
    return {
      here, offers,
      now: now && placeOf(now),
      others: others.map(placeOf),
      last: row?.state === 'over' ? { title: titleBefore(row.kind, before), overAt: row.overAt!, deleted: row.deleted, left: row.givenUp } : null,
      waits: waits && { id: waits.proposal!.id, by: waits.proposal!.by, service: waits.service },
      isStopped: (await stops.covering({ areaId })) !== null,
    }
  }

  /** Tries the service, and then the entries go there. Null: this version of the program knows no such service. */
  async connect(areaId: string, asked: ServiceToConnect): Promise<ServiceConnected | null> {
    const { clock, ring, secrets, settings, settingsDesk, store } = this.options
    const { service, by } = asked
    const kind = memoryServiceKind(service)
    if (!kind) return null
    if (asked.talks && !this.hasTalks(areaId, kind)) return NO_TALKS
    const looked = await this.wouldBe(areaId, kind, asked)
    if (looked.kind !== 'usable') return looked
    const { change, wanted, usable, isLater } = looked
    // each service is a setting of its own, so "replaces" says nothing about another one that somebody has connected a moment ago
    const isAsSeen = async (tx: AreaTx): Promise<boolean> => asked.instead === undefined || (await readFrom(tx, service)) === asked.instead
    if (!(await store.inArea(areaId, async (tx) => (await getMemoryServices(tx)).some((row) => row.kind === service && row.state !== 'leaving') || isAsSeen(tx), 'memory_service.instead'))) return OTHER_SERVICE
    if (isLater && kind.joins && !isJoinWhole(wanted.join!)) return { kind: 'not_good', field: 'join.list.entries', problem: 'unusable', message: 'Where the answers have the entries is found out when it is tried, and that comes only after a second administrator has agreed to the secret. Say it by hand, or give the key itself.' }
    const trial = isLater ? { tried: null, join: undefined } : await this.tried(areaId, service, wanted, () => (usable ? Promise.resolve(usable.key) : readServiceKey(secrets, areaId, service, wanted)), true)
    if ('kind' in trial) return trial
    // what the trial has found out about the answers of the tools is a part of the setting
    const whole = trial.join ? { ...change, value: { ...change.value, join: trial.join as unknown as JsonObject } } : change
    const answer = await settingsDesk.change(areaId, whole, async (tx) => {
      if (usable) await putServiceKey(tx, { keys: settings.encryptionKeys, clock }, { kind: service, value: usable.key, actor: { kind: 'person', id: by } })
      if (trial.tried) await noteMemoryServiceTried(tx, service, { ...trial.tried, at: clock.now() })
      // the trial takes a while. What this throws takes the change back
      if (!(await isAsSeen(tx))) throw new OtherService()
    }).catch((error: unknown) => {
      if (error instanceof OtherService) return OTHER_SERVICE
      throw error
    })
    if (answer.kind === 'refused') return answer
    if (answer.kind === 'waits') return { kind: 'waits', proposal: answer.proposal }
    ring(areaId, true)
    return { kind: 'connected', foundAfterMs: trial.tried?.foundAfterMs ?? null }
  }

  /** The tools of an MCP server, for whoever joins them, before anything is saved. Nothing is written there. Null: it is no service with tools. */
  async tools(areaId: string, asked: Pick<ServiceToConnect, 'service' | 'address' | 'place' | 'key' | 'by'>): Promise<({ kind: 'offered' } & OfferedTools) | NotGood | (SettingAnswer & { kind: 'refused' }) | null> {
    const { identities, secrets, areaSettings, settingsDesk } = this.options
    const { service } = asked
    const kind = memoryServiceKind(service)
    if (!kind?.joins) return null
    await areaSettings.look()
    // nothing is changed, so nobody has to have seen the newest change
    const replaces = settingsDesk.one(areaId, settingOfService(service)).change?.row.number ?? null
    const looked = await this.wouldBe(areaId, kind, { ...asked, join: NOT_CHOSEN, replaces, reason: 'Looks at its tools.' })
    if (looked.kind !== 'usable') return looked
    const { wanted, usable, isLater } = looked
    if (isLater) return { kind: 'not_good', field: 'key', problem: 'unusable', message: 'A second administrator has to agree before a server gets a secret of the area, and nobody asks it before. Give the key itself to look at its tools.' }
    const time = AbortSignal.timeout(LOOK_MS)
    try {
      const key = usable ? usable.key : await readServiceKey(secrets, areaId, service, wanted)
      return { kind: 'offered', ...(await offeredTools(identities.servers, { address: wanted.address!, ...(wanted.place?.header !== undefined && { header: wanted.place.header }), key }, time)) }
    } catch (error) {
      if (time.aborted) return { kind: 'not_good', field: 'address', problem: 'away', message: `The server did not answer within ${LOOK_MS / 1000} seconds.` }
      if (!(error instanceof ServiceProblem)) throw error
      return { kind: 'not_good', field: error.code === 'key' ? 'key' : 'address', problem: error.code, message: error.message }
    }
  }

  /** The setting as somebody wants it, when nothing speaks against it before the service is asked. `isLater`: a secret of the area goes to it when a second administrator has agreed, and nobody asks it before. */
  private async wouldBe(areaId: string, kind: MemoryServiceKind, { service, address, place, signIn, signInAddress, without, join, key: givenKey, talks: hasSaidTalks, replaces: seen, reason, by }: ServiceToConnect): Promise<
    { kind: 'usable'; change: { name: string; value: JsonObject; replaces: number | null; reason: string; by: string }; wanted: MemoryServiceSettings; usable: { key: string } | null; isLater: boolean } | NotGood | (SettingAnswer & { kind: 'refused' })
  > {
    const { areaSettings, settingsDesk } = this.options
    await areaSettings.look()
    const name = settingOfService(service)
    const { value: before, change: last } = settingsDesk.one(areaId, name)
    const talks = hasSaidTalks ?? (before as { talks?: true } | null)?.talks
    // whoever changes something else of a service that is there does not give its key again. It goes to no other place
    const old = before === null ? null : memoryServiceSchema(kind).parse(before)
    const isSame = old !== null && isSamePlace(kind, old, { address, place, textsLeaveTheNetwork: true }) && old.signInAddress === signInAddress
    const now = givenKey === null && isSame ? old.key : undefined
    const key = now === undefined || now === 'stored' ? givenKey : now
    const given = { address, place, signIn, signInAddress, join: join as unknown as JsonObject | undefined, without: without?.length ? without : undefined, key: key === null ? now : 'value' in key ? ('stored' as const) : key, talks: talks ? (true as const) : undefined }
    const value = { ...(Object.fromEntries(Object.entries(given).filter(([, one]) => one !== undefined)) as JsonObject), textsLeaveTheNetwork: true }
    // somebody has brought the entries back from the one that was here. A new one writes over nobody
    const change = { name, value, replaces: seen ?? (before === null ? last?.row.number ?? null : null), reason, by }
    const would = await settingsDesk.wouldBe(areaId, change)
    if (would.kind === 'refused') return would
    const wanted = memoryServiceSchema(kind).parse(value)
    if (wanted.key !== undefined && key === null && now === undefined) return { kind: 'not_good', field: 'key', problem: 'unusable', message: 'It is missing.' }
    const usable = key && 'value' in key ? usableKey(kind, key.value) : null
    if (usable && 'kind' in usable) return usable
    return { kind: 'usable', change, wanted, usable, isLater: would.kind === 'waits' && nameIn(wanted.key) !== null }
  }

  /** Whether the conversations of the area are kept in this service too. Null: the area does not use it. */
  async keepTalks(areaId: string, service: string, { isOn, replaces, reason, by }: { isOn: boolean; replaces: number | null; reason: string; by: string }): Promise<{ kind: 'changed' } | { kind: 'waits'; proposal: string } | NotGood | (SettingAnswer & { kind: 'refused' }) | null> {
    const { areaSettings, ring, services, settingsDesk, store } = this.options
    await areaSettings.look()
    const open = (await store.inArea(areaId, (tx) => services.all(tx, areaId), 'memory_service.open')).find(({ row }) => row.kind === service && row.state !== 'leaving')
    const name = settingOfService(service)
    const { value, change: last } = settingsDesk.one(areaId, name)
    if (!open || value === null) return null
    if ((open.settings.talks === true) === isOn) return { kind: 'changed' }
    if (isOn && !this.hasTalks(areaId, open.kind)) return NO_TALKS
    const { talks: _before, ...rest } = value as JsonObject
    const change = { name, value: { ...rest, ...(isOn && { talks: true }) }, replaces: replaces ?? last?.row.number ?? null, reason, by }
    const would = await settingsDesk.wouldBe(areaId, change)
    if (would.kind === 'refused') return would
    const wrong = isOn ? await this.triedTalks(open.kind, open.settings, () => readServiceKey(this.options.secrets, areaId, service, open.settings)) : null
    if (wrong) return wrong
    const answer = await settingsDesk.change(areaId, change)
    if (answer.kind === 'refused') return answer
    if (answer.kind === 'waits') return { kind: 'waits', proposal: answer.proposal }
    ring(areaId, true)
    return { kind: 'changed' }
  }

  private hasTalks(areaId: string, kind: MemoryServiceKind): boolean {
    return kind.talks !== undefined && hasFeature(this.options.settings, areaId, 'chat')
  }

  /** Null: it keeps conversations as it should. */
  private async triedTalks(kind: MemoryServiceKind, settings: MemoryServiceSettings, key: () => Promise<string>): Promise<NotGood | null> {
    const { identities, machineClock, network } = this.options
    const trial = await tryTalks(kind.talks!.open({ settings, key, identities, fetch: network.fetch }), machineClock, AbortSignal.timeout(TRIAL_MS))
    return trial.ok ? null : { kind: 'not_good', field: 'talks', problem: trial.problem, message: trial.message }
  }

  /**
   * Another key for a service that the area has. `service`: null for the one that agents read from. `reason`: one that uses a secret of the area gets its own
   * again, which is a change of its setting. Without it, that one is only named.
   */
  async giveKey(areaId: string, service: string | null, value: string, by: string, reason: string | null = null): Promise<KeyAnswer> {
    const { clock, ring, services, settings, settingsDesk, store } = this.options
    const some = usableKey({}, value)
    if ('kind' in some) return some
    const [open] = (await store.inArea(areaId, (tx) => services.all(tx, areaId), 'memory_service.open')).filter(({ row }) => service === null || row.kind === service)
    if (!open) return { kind: 'no_service' }
    const usable = usableKey(open.kind, value)
    if ('kind' in usable) return usable
    const secret = nameIn(open.settings.key)
    if (secret !== null && reason === null) return { kind: 'named', secret }
    if (secret === null && open.settings.key !== 'stored') return { kind: 'elsewhere' }
    const trial = await this.tried(areaId, open.row.kind, open.settings, () => Promise.resolve(usable.key))
    if ('kind' in trial) return trial
    if (secret !== null) {
      const name = settingOfService(open.row.kind)
      const { value: before, change: last } = settingsDesk.one(areaId, name)
      if (before === null) return { kind: 'elsewhere' }
      const answer = await settingsDesk.change(areaId, { name, value: { ...(before as JsonObject), key: 'stored' }, replaces: last?.row.number ?? null, reason: reason!, by }, async (tx) => {
        await putServiceKey(tx, { keys: settings.encryptionKeys, clock }, { kind: open.row.kind, value: usable.key, actor: { kind: 'person', id: by } })
      })
      if (answer.kind === 'refused') return answer
      ring(areaId, true)
      return { kind: answer.kind === 'waits' ? 'waits' : 'given' }
    }
    const isKept = await store.inArea(areaId, async (tx) => {
      await holdSettings(tx)
      if (!(await getMemoryServices(tx)).some(({ id }) => id === open.row.id)) return false
      await putServiceKey(tx, { keys: settings.encryptionKeys, clock }, { kind: open.row.kind, value: usable.key, actor: { kind: 'person', id: by } })
      return true
    }, 'memory_service.give_key')
    if (!isKept) return { kind: 'no_service' }
    ring(areaId, true)
    return { kind: 'given' }
  }

  /** Whether a service that the area has takes this key. Nothing is kept. Null: the area has no such service, or it signs in without a key. */
  async tryKey(areaId: string, service: string, value: string): Promise<{ ok: true } | { ok: false; isKey: boolean; message: string } | null> {
    const { services, store } = this.options
    const open = (await store.inArea(areaId, (tx) => services.all(tx, areaId), 'memory_service.open')).find(({ row }) => row.kind === service)
    if (!open || open.settings.key === undefined) return null
    const usable = usableKey(open.kind, value)
    const found = 'kind' in usable ? usable : await this.tried(areaId, open.row.kind, open.settings, () => Promise.resolve(usable.key))
    return 'kind' in found ? { ok: false, isKey: found.field === 'key', message: found.message } : { ok: true }
  }

  /** Trials that run at this moment, by area and service: whoever presses twice waits for the same one. */
  private readonly trying = new Map<string, Promise<ServiceTried | null>>()

  /**
   * Tries a service that the area has once more, with made-up entries alone, and keeps what came out for the page. Null: the area has no such service, or
   * its setting does not hold.
   */
  tryAgain(areaId: string, service: string): Promise<ServiceTried | null> {
    const name = `${service} ${areaId}`
    const running = this.trying.get(name)
    if (running) return running
    const work = (async () => {
      const { clock, secrets, services, store } = this.options
      const open = (await store.inArea(areaId, (tx) => services.all(tx, areaId), 'memory_service.open')).find(({ row }) => row.kind === service && row.state !== 'leaving')
      if (!open) return null
      const trial = await this.trial(areaId, open.kind, open.settings, () => readServiceKey(secrets, areaId, service, open.settings))
      const tried = { ...triedOf(trial), at: clock.now() }
      await store.inArea(areaId, (tx) => noteMemoryServiceTried(tx, service, tried), 'memory_service.tried')
      return tried
    })()
    this.trying.set(name, work)
    return work.finally(() => this.trying.delete(name))
  }

  private trial(areaId: string, kind: MemoryServiceKind, settings: MemoryServiceSettings, key: () => Promise<string>, { signal = AbortSignal.timeout(TRIAL_MS), mayLearn = false } = {}): Promise<Trial> {
    const { identities, machineClock, network } = this.options
    const options = { settings, key, identities, fetch: network.fetch }
    const waitMs = this.options.settings.areas.find(({ id }) => id === areaId)!.memory.waitSeconds * 1000
    return kind.trial ? kind.trial(options, { waitMs, clock: machineClock, signal, mayLearn }) : tryService(kind.open(options), machineClock, signal, kind.promises)
  }

  /**
   * What is wrong, or what came out. Where entries of the area stand already, the key has to open the same account; `tried` is null then, unless it is to be
   * tried all the same (`isWhole`).
   */
  private async tried(areaId: string, service: string, settings: MemoryServiceSettings, key: () => Promise<string>, isWhole = false): Promise<NotGood | { tried: MemoryServiceTried | null; /** With what was found out about the tools of an MCP server. */ join?: Join | undefined }> {
    const { identities, network, store } = this.options
    const kind = memoryServiceKind(service)!
    const [row, known] = await store.inArea(areaId, async (tx) => {
      const now = (await getMemoryServices(tx)).find((one) => one.kind === service)
      return [now, now ? await knownMemoryOutside(tx, now.id) : null] as const
    }, 'memory_service.known')
    const signal = AbortSignal.timeout(TRIAL_MS)
    const opens = async (join: Join | undefined): Promise<Trial> => {
      // a tool that reads by the id finds an entry in every place. What counts is that the list shows it, or the Runtime would write everything once more
      const looks = join && (({ read: _, ...others }): Join => others)(join)
      const has = await hasOurEntries(kind.open({ settings: { ...settings, ...(looks && { join: looks }) }, key, identities, fetch: network.fetch }), row!.space, known, signal)
      return !has.ok && has.problem === 'other_account' && looks ? { ...has, message: 'Its list does not show the entries of this area that stand there: the key is of another account, or its tools are joined with another place.', at: ['list'] } : has
    }
    // where the tools of a server show the entries of this area is known only after the trial has found it out
    const mayLearn = isWhole && kind.joins === true
    const before = row && !mayLearn ? await opens(settings.join) : null
    if (before?.ok === false) return notGoodOf(before, settings)
    const trial = row && !(isWhole && kind.trial) ? null : await this.trial(areaId, kind, settings, key, { signal, mayLearn })
    if (trial?.ok === false) return notGoodOf(trial, settings)
    const after = row && mayLearn ? await opens(trial?.join) : null
    if (after?.ok === false) return notGoodOf(after, settings)
    return (settings.talks && (await this.triedTalks(kind, settings, key))) || { tried: trial && triedOf(trial), join: trial?.join }
  }
}

/** What came out when somebody has tried a service that the area has. */
export type ServiceTried = MemoryServiceTried & { at: Date }

const notGoodOf = ({ problem, message, checked, at }: Extract<Trial, { ok: false }>, settings: MemoryServiceSettings): NotGood =>
  ({ kind: 'not_good', field: at ? `join.${at.join('.')}` : problem !== 'key' && problem !== 'other_account' ? 'address' : isMachineSignIn(settings) ? 'signIn' : 'key', problem, message, ...(checked && { lines: checked }) })

const triedOf = (trial: Trial): MemoryServiceTried =>
  trial.ok
    ? { problem: null, message: null, lines: trial.checked ?? null, slowestMs: trial.slowestMs ?? null, foundAfterMs: trial.foundAfterMs ?? null }
    : { problem: trial.problem, message: trial.message, lines: trial.checked ?? null, slowestMs: null, foundAfterMs: null }

const NO_TALKS: NotGood = { kind: 'not_good', field: 'talks', problem: 'unusable', message: 'It keeps no conversations, or nobody talks with an agent in this area.' }

/** What a service was called that the area had. */
function titleBefore(service: string, value: Json): string {
  const kind = memoryServiceKind(service)
  const read = kind && memoryServiceSchema(kind).safeParse(value)
  return read?.success ? titleOf(kind!, read.data) : kind?.title ?? service
}

function shownPlace(stands: ServiceStands, open: OpenService | undefined, { isOn, change }: { isOn: boolean; change: StoredSetting['row'] | null }): PlaceNow {
  const { kind: service } = stands.row
  const kind = memoryServiceKind(service)
  const signIn = open ? open.settings.signIn ?? kind!.signIn[0]! : null
  const secret = nameIn(open?.settings.key)
  return {
    ...stands, service, change, signIn,
    title: open?.title ?? kind?.title ?? service,
    promises: open?.promises ?? kind?.promises ?? null,
    without: open ? leftOutOf(open.settings) : [],
    join: open?.settings.join ?? null,
    address: open ? kind!.addressOf(open.settings) : null,
    place: open?.settings.place ?? {},
    secret,
    key: open && signIn !== 'key' ? 'none' : secret !== null ? 'named' : open && open.settings.key !== 'stored' ? 'elsewhere' : stands.keyGivenAt ? 'kept' : 'missing',
    isBroken: open === undefined || !isOn,
  }
}

function usableKey({ keyForm }: Pick<MemoryServiceKind, 'keyForm'>, text: string): { key: string } | NotGood {
  const no = (message: string): NotGood => ({ kind: 'not_good', field: 'key', problem: 'unusable', message })
  const read = usableAsSecret(text.trim())
  if ('problem' in read) return no(`It ${read.problem}.`)
  if (keyForm === undefined && !isHeaderValue(read.value)) return no('It has a sign in it that cannot be sent.')
  if (keyForm === 'aws' && awsKeyParts(read.value) === null) return no('It is not the id of an access key, a colon and its secret access key.')
  if (keyForm === 'service_account' && !isServiceAccount(read.value)) return no('It is not the key of a service account: paste the whole JSON file.')
  return { key: read.value }
}

function isServiceAccount(text: string): boolean {
  try {
    const { client_email: email, private_key: key } = JSON.parse(text) as Record<string, unknown>
    return typeof email === 'string' && typeof key === 'string'
  } catch {
    return false
  }
}
