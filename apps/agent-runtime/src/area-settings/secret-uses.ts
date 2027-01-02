/**
 * Who uses the named secrets of an area (TOL-1, docs/agents/named-secrets.md): every place that can name one, by its setting. The page of a secret lists them, a
 * new value is tested with each of them, and a secret that one of them uses is not deleted. A setting that learns to name a secret has a line in
 * `PLACES`, or `ofFile` when only the settings file says it; a test looks for each of them there.
 *
 * A value was given for the systems to which it goes now. Whoever does not know it could lead it to a system of their own and read it there. So a place
 * that leads it elsewhere needs a second administrator, unless whoever makes the place has given the value.
 */
import type { SettingKind, SettingUsers } from '@nexgile/agent-runtime/area-settings'
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { addressOf, connectionsIn, type WritingConnection, writtenOf } from '@nexgile/agent-runtime/models'
import { addressOfPlace, type AnyPlaceSettings, type PlaceName } from '@nexgile/agent-runtime/outside-places'
import { pageServiceKind, type PageServiceSettings } from '@nexgile/agent-runtime/recognition'
import { EVENT_SECRET, isAKey, isAllOf, nameIn, rowOfNamed } from '@nexgile/agent-runtime/secrets'
import { type AreaTx, getSecret, listNamedSecrets, listNewestSettings } from '@nexgile/agent-runtime/store'
import { needsEventSecret } from '@nexgile/agent-connectors/all'
import { howToTurnOn } from '@nexgile/agent-spec/parts'
import { programOf } from '../channel-programs.ts'
import type { ConnectionSettings } from '../connectors-part.ts'
import type { AreaSettings, Settings } from '../settings.ts'
import { kindOfPages } from './connection-kinds.ts'
import { isInsteadOfFile } from './connections.ts'

/** What kind of place it is, for people. */
export const USES_OF = ['connection', 'worker', 'mcp', 'site', 'other_agent', 'model', 'channel', 'event_address', 'memory', 'start', 'check', 'report', 'page_service', 'outside_place'] as const
export type UseOf = (typeof USES_OF)[number]
export interface SecretUse {
  /** As its setting is called, and behind a `#` which of its secrets it is: `connections.shop`, `modelConnections.eu#key`. */
  id: string
  /** The name of the secret. */
  secret: string
  of: UseOf
  /** Of the connection, the channel, the start. */
  name: string
  part: string | null
  /** Whether the settings file says it, or a page. */
  from: 'file' | 'page'
  /** The systems to which the value goes from there. Empty: it stays in the Runtime, which checks a signature with it or signs. */
  goesTo: readonly string[]
}

interface Found {
  part: string | null
  place: Json | undefined
}
const group = (value: Json | undefined): JsonObject => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})
const each = (value: Json | undefined): Found[] => Object.entries(group(value)).map(([part, place]) => ({ part, place }))
/** `events` of a connection, or of a start. */
const ofEvents = ({ secret, oldSecret }: JsonObject, name = ''): Found[] => [{ part: name || null, place: secret }, { part: name ? `${name}.old` : 'old', place: oldSecret }]

/** The settings of a page that can name a secret, and where in the value they do. `key`: what stands behind the dot. */
const PLACES = {
  channels: (value, key) => Object.keys(programOf(key)?.secrets ?? {}).map((name) => ({ part: name, place: value[name] })),
  connections: ({ secret, secrets, events }) => [{ part: null, place: secret }, ...each(secrets), ...ofEvents(group(events), 'events')],
  eventAddresses: ({ secret }) => [{ part: null, place: secret }],
  memoryServices: ({ key }) => [{ part: null, place: key }],
  modelConnections: ({ key, access }) => [{ part: 'key', place: key }, ...each(access)],
  outsidePlaces: ({ key }) => [{ part: null, place: key }],
  pageServices: ({ key }) => [{ part: null, place: key }],
  reports: ({ to }) => [{ part: null, place: group(to).secret }],
} as const satisfies Record<string, (value: JsonObject, key: string) => Found[]>
export type SettingWithSecrets = keyof typeof PLACES
export const SETTINGS_WITH_SECRETS = Object.keys(PLACES) as SettingWithSecrets[]

/** The value of a setting with another secret at one of its places, as `inValue` names them. Null: it has no such place. */
export function withSecretAt(setting: string, part: string | null, value: JsonObject, place: Json): JsonObject | null {
  const at = setting.indexOf('.')
  const [id, key] = [setting.slice(0, at), setting.slice(at + 1)]
  switch (id) {
    case 'channels': return part !== null && Object.hasOwn(programOf(key)?.secrets ?? {}, part) ? { ...value, [part]: place } : null
    case 'eventAddresses': return part === null ? { ...value, secret: place } : null
    case 'memoryServices': return part === null && value.key !== undefined ? { ...value, key: place } : null
    case 'outsidePlaces': return part === null && value.key !== undefined ? { ...value, key: place } : null
    case 'pageServices': return part === null && value.key !== undefined ? { ...value, key: place } : null
    case 'reports': return part === null && group(value.to).secret !== undefined ? { ...value, to: { ...group(value.to), secret: place } } : null
    case 'modelConnections':
      if (part === 'key' && value.key !== undefined) return { ...value, key: place }
      return part !== null && Object.hasOwn(group(value.access), part) ? { ...value, access: { ...group(value.access), [part]: place } } : null
    case 'connections':
      if (part === null) return value.secret === undefined ? null : { ...value, secret: place }
      if (part === EVENT_SECRET && value.kind === 'app') return needsEventSecret(group(value.settings)) ? { ...value, events: { secret: place } } : null
      return Object.hasOwn(group(value.secrets), part) ? { ...value, secrets: { ...group(value.secrets), [part]: place } } : null
    default: return null
  }
}

/** The host of an address, with what is said of the line to it when that is not safe. */
const hostOf = (address: string, tls?: Json): string => `${URL.parse(address)?.host ?? address}${tls === undefined || tls === 'verify' ? '' : ` (${String(tls)})`}`
const unique = (all: readonly string[]): string[] => [...new Set(all)].sort()

const OF_KIND: Readonly<Partial<Record<string, UseOf>>> = { worker: 'worker', mcp: 'mcp', a2a: 'other_agent' }
const OF_SETTING: Readonly<Record<Exclude<SettingWithSecrets, 'connections'>, UseOf>> = { channels: 'channel', eventAddresses: 'event_address', memoryServices: 'memory', modelConnections: 'model', outsidePlaces: 'outside_place', pageServices: 'page_service', reports: 'report' }

/** To which systems a connection takes what it signs in with. */
export function whereItGoes({ name, kind, settings }: Pick<ConnectionSettings, 'name' | 'kind' | 'settings'>, part: string | null): string[] {
  // the worker of the company comes and gets it, by the name of the connection
  if (kind === 'worker') return [`worker ${name}`]
  if (kind === 'web' && part !== null) return [part]
  const addresses = kindOfPages(kind).addresses(settings).flatMap(({ address }) => (address === null ? [] : [hostOf(address, settings.tls)]))
  // a system of the catalogue has its address there
  return addresses.length > 0 ? unique(addresses) : [`${kind} ${JSON.stringify(kindOfPages(kind).way(settings))}`]
}

/** What stands in the database, or in the file as it is written there. */
export interface SettingToLookAt {
  name: string
  value: Json | null
}

export class SecretUses {
  private readonly areas: ReadonlyMap<string, AreaSettings>
  private readonly known = new WeakMap<AreaSettings, SecretUse[]>()

  /** `kinds`: those of the settings, which know what the file says and how a value is read. */
  constructor(private readonly settings: Pick<Settings, 'areas' | 'checks' | 'models'>, private readonly kinds: () => Readonly<Record<SettingWithSecrets, SettingKind>>) {
    this.areas = new Map(settings.areas.map((area) => [area.id, area]))
  }

  /** All of them, by what the area says now. `newest`: the newest change of each setting, also of those that do not hold. */
  of(areaId: string, newest: Iterable<SettingToLookAt>): SecretUse[] {
    const own = new Map([...newest].map(({ name, value }) => [name, value]))
    const kinds = this.kinds()
    const uses = this.ofFile(areaId).filter(({ id }) => {
      const name = id.split('#')[0]!
      const change = own.get(name) ?? null
      // what a page has said in its place holds, and beside the others of the file it does not
      return change === null || !(isInsteadOfFile(change) || kinds[name.split('.')[0] as SettingWithSecrets]?.console.how === 'free')
    })
    for (const [name, value] of own) {
      if (value === null) continue
      for (const use of this.inValue(areaId, name, value, 'page')) if (!uses.some(({ id, secret }) => id === use.id && secret === use.secret)) uses.push(use)
    }
    return uses.sort((a, b) => (a.id < b.id ? -1 : 1))
  }

  /** One setting as it would be read. Null: it cannot be. */
  read(areaId: string, name: string, value: Json): { kind: SettingWithSecrets; key: string; value: unknown } | null {
    const [id, key] = [name.slice(0, name.indexOf('.')), name.slice(name.indexOf('.') + 1)]
    if (!Object.hasOwn(PLACES, id)) return null
    const reading = this.kinds()[id as SettingWithSecrets].read(areaId, value, key)
    return reading.ok ? { kind: id as SettingWithSecrets, key, value: reading.value } : null
  }

  /** What one setting names. */
  inValue(areaId: string, name: string, value: Json, from: SecretUse['from'] = 'page'): SecretUse[] {
    const [id, key] = [name.slice(0, name.indexOf('.')), name.slice(name.indexOf('.') + 1)]
    if (!Object.hasOwn(PLACES, id)) return []
    const kind = id as SettingWithSecrets
    const found = (PLACES[kind] as (value: JsonObject, key: string) => Found[])(group(value), key).flatMap(({ part, place }) => {
      const secret = nameIn(place)
      return secret === null ? [] : [{ part, secret }]
    })
    return found.map(({ part, secret }) => ({
      id: part === null ? name : `${name}#${part}`, secret, name: key, part, from,
      of: kind !== 'connections' ? OF_SETTING[kind] : group(value).kind === 'web' && part !== null ? 'site' : (OF_KIND[String(group(value).kind)] ?? 'connection'),
      goesTo: this.goesTo(areaId, kind, key, value, part),
    }))
  }

  private goesTo(areaId: string, id: SettingWithSecrets, key: string, value: Json, part: string | null): readonly string[] {
    // it signs, and does not leave the Runtime
    if (id === 'eventAddresses' || id === 'reports') return []
    if (id === 'channels') return [`channel ${key}`]
    const reading = this.kinds()[id].read(areaId, value, key)
    // one that is not read any more goes nowhere, and as soon as it is it has to be looked at again
    if (!reading.ok) return [`${id} ${key}`]
    if (id === 'connections') return whereItGoes(reading.value as ConnectionSettings, part)
    if (id === 'outsidePlaces') return [hostOf(addressOfPlace(key as PlaceName, reading.value as AnyPlaceSettings))]
    if (id === 'pageServices') return [hostOf(pageServiceKind(key)!.addressOf(reading.value as PageServiceSettings))]
    const { address, signInAddress } = id === 'modelConnections' ? { address: addressOf(reading.value as WritingConnection), signInAddress: (reading.value as { signInAddress?: string }).signInAddress } : (reading.value as { address?: string; signInAddress?: string })
    return unique([address === undefined ? `${id} ${key}` : hostOf(address), ...(signInAddress === undefined ? [] : [hostOf(signInAddress)])])
  }

  /** Those of the settings file. It does not change while the program runs. */
  private ofFile(areaId: string): SecretUse[] {
    const area = this.areas.get(areaId)
    if (!area) return []
    const known = this.known.get(area)
    if (known) return [...known]
    const { connections, channels, events, checks } = area
    const kinds = this.kinds()
    const written = [
      ...connections.map((one) => ({ name: `connections.${one.name}`, value: kinds.connections.write(one) })),
      ...Object.entries(connectionsIn(this.settings.models, areaId)).map(([name, one]) => ({ name: `modelConnections.${name}`, value: writtenOf(one) as Json })),
      ...Object.entries(channels).map(([name, one]) => ({ name: `channels.${name}`, value: kinds.channels.write(one) })),
      ...Object.entries(area.eventAddresses).map(([name, one]) => ({ name: `eventAddresses.${name}`, value: kinds.eventAddresses.write(one) })),
      ...Object.entries(area.reports).map(([name, one]) => ({ name: `reports.${name}`, value: kinds.reports.write(one) })),
    ]
    const alone = (id: string, of: UseOf, name: string, part: string | null, place: unknown, goesTo: string[] = []): SecretUse[] => {
      const secret = nameIn(place)
      return secret === null ? [] : [{ id: part === null ? id : `${id}#${part}`, secret, of, name, part, from: 'file', goesTo }]
    }
    const found = [
      ...written.flatMap(({ name, value }) => this.inValue(areaId, name, value, 'file')),
      ...events.flatMap(({ trigger, places }) => places.flatMap((place, at) => alone(`events.${trigger}`, 'start', trigger, at === 0 ? null : 'old', place))),
      // a server that checks texts signs in with a secret of each area that asks it
      ...this.settings.checks.filter(({ id }) => Object.hasOwn(checks, id)).flatMap((server) => {
        const access = 'access' in server && typeof server.access === 'object' ? server.access : {}
        return Object.entries(access).flatMap(([part, place]) => alone(`checks.${server.id}`, 'check', server.id, part, place, [hostOf(server.target.url)]))
      }),
    ]
    this.known.set(area, found)
    return [...found]
  }

  /** Whether a secret is a key for steps that encrypt and sign, or a password of files: no other place gets it. */
  private isKey(areaId: string, newest: readonly SettingToLookAt[], secret: string): boolean | 'files' {
    const own = newest.find(({ name }) => name === `secrets.${secret}`)?.value
    const purposes = (group(own ?? undefined).purposes as readonly string[] | undefined) ?? this.areas.get(areaId)?.secrets[secret]?.purposes
    return purposes?.includes('files') ? 'files' : purposes !== undefined
  }

  /** The names of the secrets that the area has, in the transaction of a change. */
  private namesThere(areaId: string, newest: readonly SettingToLookAt[]): Set<string> {
    const names = new Set(Object.keys(this.areas.get(areaId)?.secrets ?? {}))
    for (const { name, value } of newest) if (name.startsWith('secrets.') && value !== null) names.add(name.slice('secrets.'.length))
    return names
  }

  /**
   * Whether a second administrator has to agree that these places get their secrets: one of them would take a value to a system where it does not go yet,
   * and whoever asks for it is not the one who has given the value, and the one before it that still goes on.
   */
  async needsTwo(tx: AreaTx, areaId: string, wanted: readonly SecretUse[], by: string, newest?: readonly SettingToLookAt[]): Promise<boolean> {
    const leading = wanted.filter(({ goesTo }) => goesTo.length > 0)
    if (leading.length === 0) return false
    const now = this.of(areaId, newest ?? (await listNewestSettings(tx)))
    for (const secret of new Set(leading.map((one) => one.secret))) {
      const known = new Set(now.filter((one) => one.secret === secret).flatMap(({ goesTo }) => goesTo))
      const home = (await listNamedSecrets(tx, secret)).get(secret)?.home ?? null
      if (home !== null) for (const one of JSON.parse(home) as string[]) known.add(one)
      if (leading.every((one) => one.secret !== secret || one.goesTo.every((place) => known.has(place)))) continue
      const row = await getSecret(tx, rowOfNamed(secret))
      // nothing is there yet that somebody could read. Whoever gives it sees where it goes
      if (row !== null && !isAllOf(row, by)) return true
    }
    return false
  }

  /** The users of a setting that can name secrets, with what is asked of these beside what `inner` asks. */
  around<Value>(id: SettingWithSecrets, inner?: (areaId: string) => Promise<SettingUsers<Value>>): (areaId: string) => Promise<SettingUsers<Value>> {
    return async (areaId) => {
      const own = await inner?.(areaId)
      let isForTwo = false
      return {
        hold: async (tx) => own?.hold(tx),
        problems: async (tx, change) => {
          isForTwo = false
          const problems = (await own?.problems(tx, change)) ?? []
          if (problems.length > 0 || change.after === undefined) return problems
          const usesOf = (value: Value | undefined): SecretUse[] => (value === undefined ? [] : this.inValue(areaId, `${id}.${change.key}`, this.kinds()[id].write(value)))
          const [before, after] = [usesOf(change.before), usesOf(change.after)]
          const added = after.filter((one) => !before.some((other) => other.id === one.id && other.secret === one.secret && one.goesTo.every((place) => other.goesTo.includes(place))))
          if (added.length === 0) return []
          if (!this.areas.get(areaId)?.features.includes('connections')) return [{ path: [], message: `It names a secret of the area, and those are off here. ${howToTurnOn(['connections'])}` }]
          const newest = await listNewestSettings(tx)
          const there = this.namesThere(areaId, newest)
          const missing = added.find(({ secret }) => !there.has(secret))
          if (missing) return [{ path: [], message: `The area has no secret "${missing.secret}".` }]
          const key = added.find(({ secret }) => this.isKey(areaId, newest, secret))
          if (key) return [{ path: [], message: isAKey(key.secret, this.isKey(areaId, newest, key.secret)) }]
          isForTwo = await this.needsTwo(tx, areaId, added, change.by, newest)
          return []
        },
        ...(own?.doubts && { doubts: (...asked) => own.doubts!(...asked) }),
        asksTwo: (change) => isForTwo || (own?.asksTwo?.(change) ?? false),
      } satisfies SettingUsers<Value>
    }
  }
}

/** For a sentence: `the connection "shop" and the worker "prices"`. */
const WORDS: Readonly<Record<UseOf, string>> = {
  connection: 'the connection', worker: 'the worker', mcp: 'the MCP server', site: 'the sign-in on a site of the connection', other_agent: 'the other agent', model: 'the connection to models', channel: 'the channel',
  event_address: 'the address for events', memory: 'the memory service', start: 'the start', check: 'the check', report: 'the report', page_service: 'the service that reads pages', outside_place: 'the place outside',
}
export function inWords(uses: ReadonlyArray<Pick<SecretUse, 'of' | 'name'>>, most = 5): string {
  return listed([...new Set(uses.map(({ of, name }) => `${WORDS[of]} "${name}"`))], most)
}
export function listed(all: readonly string[], most = 5): string {
  const shown = all.length > most ? [...all.slice(0, most), `${all.length - most} more`] : all
  return shown.length < 2 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
}
