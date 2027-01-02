/**
 * WIS-4 (#2366): where a database is and how its account signs in: from what a page asks for (`DATA_FORMS`) to what the library of the drivers takes. The
 * secret is a part of neither.
 */
import { isIP } from 'node:net'
import { SqlFailure, type SqlSettings, SqlSettingsSchema, secretOf } from '@nexgile/agent-runtime/connectors/sql/alone'
import { DATA_FORMS, type DataFormField, type DataLimits, type DataSettings, type DataSystem, type DataWay, fitsRelaySystem, saidByRelay } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import type { SystemFor } from '../relay/systems/store.ts'
import { RELAY_ACCOUNT } from './relayed.ts'

export interface Place {
  system: DataSystem
  way: DataWay
  settings: DataSettings
}
export interface Wrong {
  path: string
  message: string
}
const invalid = (details: Wrong[]): ApiError => new ApiError('validation_failed', undefined, { details })

/** Where the secret goes, and to whom. When one of these changes, whoever changes it types the secret again: else an address of their own would get it. */
const GOES_TO = ['host', 'port', 'tls', 'ca', 'token_url', 'sign_in_url'] as const

/** What was typed, by the form of its system: known fields alone, without empty ones. */
function filled<T extends string | number>(given: Readonly<Record<string, T>>, fields: readonly DataFormField[], at: string, isKept: (name: string) => boolean = () => false): Record<string, T> {
  const wrong: Wrong[] = []
  const found: Record<string, T> = {}
  for (const [name, value] of Object.entries(given)) {
    const word = (typeof value === 'string' ? value.trim() : value) as T
    if (word === '') continue
    if (fields.some((field) => field.name === name) || isKept(name)) found[name] = word
    else wrong.push({ path: `${at}.${name}`, message: 'is no field of this system and way to sign in' })
  }
  for (const { name, isRequired } of fields) if (isRequired && found[name] === undefined) wrong.push({ path: `${at}.${name}`, message: 'is needed' })
  if (wrong.length > 0) throw invalid(wrong)
  return found
}

const formOf = (system: DataSystem, way: DataWay, at: string) => {
  const form = DATA_FORMS[system]
  const found = form.ways.find((one) => one.way === way)
  if (!found) throw invalid([{ path: `${at}.way`, message: `is no way to sign in here: ${form.ways.map((one) => one.way).join(', ')}` }])
  return { fields: [...form.fields, ...found.fields], secret: found.secret }
}

export const settingsOf = ({ system, way, settings }: Place): SqlSettings => SqlSettingsSchema.parse({ system, ...settings, sign_in: way })

/** By which clock the source writes a time without a zone. Null: nobody said it. */
export const clockOf = ({ settings }: Pick<Place, 'settings'>): string | null => (typeof settings.time_zone === 'string' ? settings.time_zone : null)

/** Throws 400 with the field. `mayBePlain`: this installation lets some private addresses go without encryption (line.ts), and at another port than the usual one. */
export function placeFrom({ system, way, settings: given }: Place, { mayBePlain, at = 'body', isRelayed = false }: { mayBePlain: boolean; at?: string; isRelayed?: boolean }): Place {
  const settings = filled(given, formOf(system, way, at).fields, `${at}.settings`, (name) => (name === 'port' && isRelayed) || (mayBePlain && (name === 'tls' || name === 'port')))
  const { success, error } = SqlSettingsSchema.safeParse({ system, ...settings, sign_in: way })
  if (!success) throw invalid(error.issues.slice(0, 20).map(({ path, message }) => ({ path: [at, 'settings', ...path].join('.'), message: message.slice(0, 500) })))
  return { system, way, settings }
}

/**
 * The same for a database behind a relay, which says where it is, and who signs in when it does that by itself. `host` can be given when the system has
 * several names: the one that stands in the certificate of the database. Else it is the first one that such a system can have.
 */
export function placeBehind({ system, way, settings: given }: Place, of: Pick<SystemFor, 'kind' | 'hosts' | 'port' | 'signsIn'>, at = 'body'): Place {
  if (!fitsRelaySystem(system, of)) throw invalid([{ path: `${at}.relaySystemId`, message: 'is no database of this system' }])
  if (of.signsIn && way !== 'password') throw invalid([{ path: `${at}.way`, message: 'is not needed, because the relay signs in by itself' }])
  const said = saidByRelay(of).filter((name) => name !== 'host' && given[name] !== undefined && given[name] !== '')
  if (said.length > 0) throw invalid(said.map((name) => ({ path: `${at}.settings.${name}`, message: 'is not needed, because the relay says it' })))
  const { host: named = '', ...others } = given
  if (named !== '' && !of.hosts.includes(String(named))) throw invalid([{ path: `${at}.settings.host`, message: `is no name that the relay has for it: ${of.hosts.join(', ')}` }])
  // a certificate has a name rather than an address
  const names = [...of.hosts].sort((one, other) => Math.sign(isIP(one)) - Math.sign(isIP(other)))
  const all = (named === '' ? names : [String(named)]).map((host) => ({ ...others, host, port: Number(of.port), ...(of.signsIn && { user: RELAY_ACCOUNT.user }) }))
  const settings = all.find((one) => SqlSettingsSchema.safeParse({ system, ...one, sign_in: way }).success) ?? all[0]!
  const place = placeFrom({ system, way, settings }, { mayBePlain: false, at, isRelayed: true })
  const { user, ...rest } = place.settings
  return { ...place, settings: of.signsIn ? rest : place.settings }
}

/** The secret as the library takes it, in one text. Throws 400, which names a part and never says what is in it. */
export function secretFrom(place: Place, parts: Readonly<Record<string, string>>, at = 'body'): string {
  const { secret } = formOf(place.system, place.way, at)
  const found = filled(parts, secret, `${at}.secret`)
  // a password can begin with a space
  for (const { name, type } of secret) if (type !== 'long' && parts[name] !== undefined && found[name] !== undefined) found[name] = parts[name]
  const [first] = secret
  const text = ['password', 'oauth', 'key'].includes(place.way) ? found[first!.name]! : JSON.stringify(found)
  try {
    secretOf(settingsOf(place), text)
  } catch (error) {
    if (error instanceof SqlFailure) throw invalid([{ path: `${at}.secret.${first!.name}`, message: error.message.slice(0, 500) }])
    throw error
  }
  return text
}

/** Whether the secret of one place goes to the same machine at another. */
export const goesToTheSame = (one: Place, other: Place): boolean => one.system === other.system && one.way === other.way && GOES_TO.every((name) => one.settings[name] === other.settings[name])

/** Who signs in, for a person to read. An access key is no secret by itself, and its end says which one it is. */
export function accountOf({ way, settings }: Place, secret: string): string | null {
  const word = (name: string): string | null => (settings[name] === undefined ? null : String(settings[name]))
  const said = word('user') ?? word('client_id') ?? word('role')
  if (said !== null) return said.slice(0, 300)
  const parts = way === 'key' || way === 'access_key' ? (JSON.parse(secret) as { client_email?: unknown; access_key_id?: unknown }) : {}
  if (typeof parts.client_email === 'string') return parts.client_email.slice(0, 300)
  return typeof parts.access_key_id === 'string' ? `…${parts.access_key_id.slice(-4)}` : null
}

const MEGABYTE = 1_000_000
/** What one question may take. `calls`: to a system that is no database (ACR-8); null for a database. */
export type QuestionLimits = Pick<DataLimits, 'seconds' | 'bytes'> & { calls: number | null }
/** With the limits of the connection, where the warehouse holds them itself, or the one who reads a system that is none. */
export function withLimits(settings: SqlSettings, { seconds, bytes, calls }: QuestionLimits): SqlSettings {
  const megabytes = { most_megabytes: Math.min(100_000_000, Math.max(1, Math.ceil(bytes / MEGABYTE))) }
  switch (settings.system) {
    case 'snowflake': case 'bigquery': return { ...settings, most_seconds: seconds, ...megabytes }
    // it lets no call wait longer
    case 'databricks': return { ...settings, most_seconds: Math.min(50, seconds) }
    case 'redshift': return { ...settings, most_seconds: seconds }
    case 'salesforce': case 'sap': case 'servicenow': case 'dynamics': return { ...settings, most_seconds: seconds, ...(calls !== null && { most_calls: calls }) }
    default: return settings
  }
}
