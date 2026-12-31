/**
 * WIS-4 (#2366): where a database is and how its account signs in: from what a page asks for (`DATA_FORMS`) to what the library of the drivers takes. The
 * secret is a part of neither.
 */
import { SqlFailure, type SqlSettings, SqlSettingsSchema, secretOf } from '@nexgile/agent-runtime/connectors/sql/alone'
import { DATA_FORMS, type DataFormField, type DataLimits, type DataSettings, type DataSystem, type DataWay } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'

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

/** Throws 400 with the field. `mayBePlain`: this installation lets some private addresses go without encryption (line.ts), and at another port than the usual one. */
export function placeFrom({ system, way, settings: given }: Place, { mayBePlain, at = 'body' }: { mayBePlain: boolean; at?: string }): Place {
  const settings = filled(given, formOf(system, way, at).fields, `${at}.settings`, (name) => mayBePlain && (name === 'tls' || name === 'port'))
  const { success, error } = SqlSettingsSchema.safeParse({ system, ...settings, sign_in: way })
  if (!success) throw invalid(error.issues.slice(0, 20).map(({ path, message }) => ({ path: [at, 'settings', ...path].join('.'), message: message.slice(0, 500) })))
  return { system, way, settings }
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
/** With the limits of the connection, where the warehouse holds them itself. */
export function withLimits(settings: SqlSettings, { seconds, bytes }: Pick<DataLimits, 'seconds' | 'bytes'>): SqlSettings {
  const megabytes = { most_megabytes: Math.min(100_000_000, Math.max(1, Math.ceil(bytes / MEGABYTE))) }
  switch (settings.system) {
    case 'snowflake': case 'bigquery': return { ...settings, most_seconds: seconds, ...megabytes }
    // it lets no call wait longer
    case 'databricks': return { ...settings, most_seconds: Math.min(50, seconds) }
    case 'redshift': return { ...settings, most_seconds: seconds }
    default: return settings
  }
}
