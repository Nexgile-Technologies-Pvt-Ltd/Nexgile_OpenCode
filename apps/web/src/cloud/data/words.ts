/** What the page and the panel about the databases of an organisation say about states, names and sizes, and why something was refused (WIS-4). */
import { DATA_SYSTEM_TITLES, isDataApp, type DataConnection, type DataHidden, type DataLoad, type DataQuestion, type DataReason, type DataShown, type DataTableName } from '@nexgile/platform-client'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import type { TFunction } from 'i18next'
import { activeLanguage, dateTimeFormat, formatDateTime, formatList, formatNumber, numberFormat } from '../../format'
import { serverNow } from '../../server-clock'
import type { SettingsProblem } from '../../settings/settings-errors'
import { busyWords, codeOf, detailNumber, invalidPaths, isHandledBySession, lastWords, reasonOf, retryAfterOf, statusOf } from '../../shell/errors'

/** The part of the address that says which database is open. */
export const DATABASE_PART = 'connection'
export type Tone = 'good' | 'bad' | 'warn' | 'busy' | 'quiet'
export interface Said {
  key: string
  tone: Tone
}

/** How a connection is, in a few words. */
export function stateOf({ state, isChecking, confirmed }: Pick<DataConnection, 'state' | 'isChecking' | 'confirmed'>): Said {
  if (state === 'paused') return { key: 'web.data.state.paused', tone: 'quiet' }
  if (state === 'confirm') return { key: 'web.data.state.confirm', tone: 'warn' }
  if (state === 'checking' || (isChecking && state === 'failing')) return { key: 'web.data.state.checking', tone: 'busy' }
  if (state === 'failing') return { key: 'web.data.state.failing', tone: 'bad' }
  if (state === 'choose') return { key: 'web.data.state.choose', tone: 'warn' }
  // a person said it here, where the system does not tell it
  return { key: confirmed ? 'web.data.state.confirmed' : 'web.data.state.ready', tone: 'good' }
}

const ANSWERS_IN = /^The server answers in (\d+) ms\.$/
const CAN_READ = /^It can read ([\d,]+) tables and views\.$/
const HIDES = [
  ['web.data.check.says.hides.rows', /^The database shows this account only some rows of (.+), by a rule of its own\. A number counts only those\.$/],
  ['web.data.check.says.hides.values', /^The database does not show this account what stands in (.+), and gives something else in its place, such as 0 or "xxxx"\. No number is made of it\.$/],
  ['web.data.check.says.hides.maybe', /^The database can give this account something else than what stands in (.+), such as 0 or "xxxx", and does not say whether it does\.$/],
] as const
/** What the database itself hides from the account (platform-api, src/data-connections/hides.ts): names, and after five of them how many more there are. */
function hiddenWords(line: string, t: TFunction): string | null {
  for (const [key, is] of HIDES) {
    const said = is.exec(line)?.[1]
    if (said === undefined) continue
    const more = Number(/ and ([\d,]+) more (?:tables|columns)$/.exec(said)?.[1]?.replaceAll(',', '') ?? 0)
    const names = said.replace(/ and [\d,]+ more (?:tables|columns)$/, '').split(/, | and /)
    return t(key, { names: formatList(more > 0 ? [...names, t('web.data.check.says.hides.more', { number: formatNumber(more) })] : names) })
  }
  return null
}
/** A line of the check. It is kept in English, as the platform cannot know who reads it; what a server said itself stays as it is. */
export function checkWords(line: string, t: TFunction): string {
  const ms = ANSWERS_IN.exec(line)?.[1]
  if (ms !== undefined) return t('web.data.check.says.answers', { time: formatNumber(Number(ms)) })
  const count = Number(CAN_READ.exec(line)?.[1]?.replaceAll(',', '') ?? NaN)
  return Number.isNaN(count) ? hiddenWords(line, t) ?? builtIn(line) : t('web.data.check.says.tables', { count, number: formatNumber(count) })
}

const isSameDay = (one: Date, other: Date): boolean => one.toDateString() === other.toDateString()
/** "10:12" today, and with the day before. */
export function whenOf(at: string, now: number = serverNow()): string {
  const date = new Date(at)
  return isSameDay(date, new Date(now)) ? dateTimeFormat(activeLanguage(), { hour: '2-digit', minute: '2-digit' }).format(date) : formatDateTime(date)
}
/** ACR-9: how it answers now, in a sentence. Null: as usual. */
export function loadWords({ away, slow }: Pick<DataLoad, 'away' | 'slow'>, t: TFunction): string | null {
  if (away) return t('web.data.budget.away', { time: whenOf(away.since) })
  return slow && t('web.data.budget.slow', { times: formatNumber(slow.times), count: slow.atOnce, number: formatNumber(slow.atOnce) })
}

const OVER: ReadonlySet<DataReason> = new Set(['bytes', 'day', 'no_estimate', 'calls'])
/** What became of a question. */
export function endOf({ state, reason }: Pick<DataQuestion, 'state' | 'reason'>): Said {
  if (state === 'ok') return { key: 'web.data.end.ok', tone: 'good' }
  if (state === 'running') return { key: 'web.data.end.running', tone: 'busy' }
  if (state === 'stopped') return { key: 'web.data.reason.stopped', tone: 'quiet' }
  const tone = state === 'over_limit' || (reason !== null && OVER.has(reason)) ? 'warn' : 'bad'
  return { key: reason === null ? 'web.data.end.failed' : `web.data.reason.${reason}`, tone }
}

const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte', 'petabyte'] as const
/** As a warehouse counts and asks its price: a gigabyte has a thousand megabytes. */
export function sizeOf(bytes: number): string {
  const at = bytes < 1_000 ? 0 : Math.min(BYTE_UNITS.length - 1, Math.floor(Math.log10(bytes) / 3))
  return numberFormat(activeLanguage(), { style: 'unit', unit: BYTE_UNITS[at], unitDisplay: at === 0 ? 'long' : 'short', maximumFractionDigits: 1 }).format(bytes / 1_000 ** at)
}

/** Nobody has connected a real account of these yet (#2294). The others were tried with real servers. */
export const TRIED_WITH_MADE_UP: ReadonlySet<DataConnection['system']> = new Set(['snowflake', 'bigquery', 'databricks', 'redshift', 'salesforce', 'sap', 'servicenow', 'dynamics'])
const OF_DATABASE = { seen: 'web.data.facts.seen', hidden: 'web.data.facts.hidden', nothingHidden: 'web.data.facts.nothingHidden' } as const
const OF_APP = { seen: 'web.data.facts.seenApp', hidden: 'web.data.facts.hiddenApp', nothingHidden: 'web.data.facts.nothingHiddenApp' } as const
/** In a system that is no database a table is called an object, and a column a field (ACR-8). */
export const wordsOf = ({ system }: Pick<DataConnection, 'system'>) => (isDataApp(system) ? OF_APP : OF_DATABASE)
export const systemTitle = ({ system }: Pick<DataConnection, 'system'>): string => DATA_SYSTEM_TITLES[system]
export const tableTitle = ({ schema, name }: DataTableName): string => `${schema}.${name}`

/** The first names of a list, and how many more there are. */
const SHOWN_NAMES = 8
export function namesOf(names: readonly string[], t: TFunction): string {
  if (names.length <= SHOWN_NAMES) return names.join(', ')
  const count = names.length - SHOWN_NAMES
  return t('web.data.andMore', { names: names.slice(0, SHOWN_NAMES).join(', '), count, number: formatNumber(count) })
}
export const seenNames = ({ seen }: Pick<DataConnection, 'seen'>, t: TFunction): string => namesOf([...seen.schemas, ...seen.tables.filter(({ schema }) => !seen.schemas.includes(schema)).map(tableTitle)], t)

/** `customers.email`, or `email` with the words that it is so everywhere. */
export function ruleTitle({ schema, table, column }: Pick<DataHidden, 'schema' | 'table' | 'column'>, t: TFunction): string {
  if (table !== null) return `${table}.${column}`
  return schema === null ? t('web.data.hidden.everywhere', { column }) : t('web.data.hidden.inSchema', { column, schema })
}
export const shownWord = (shown: DataShown | 'all', t: TFunction): string => t(`web.data.shown.${shown}`)
/** What is hidden, for one line: what shows a part says which. */
export function hiddenNames({ hidden }: Pick<DataConnection, 'hidden'>, t: TFunction): string {
  return namesOf(hidden.filter(({ shown }) => shown !== 'all').map((rule) => (rule.shown === 'nothing' ? ruleTitle(rule, t) : t('web.data.hidden.part', { column: ruleTitle(rule, t), part: t(`web.data.hidden.only.${rule.shown}`) }))), t)
}
export const listOf = (names: readonly string[]): string => formatList(names)

/** Fields whose words about a mistake are their own (`web.data.wrong.<name>`). */
const WRONG: ReadonlySet<string> = new Set([
  'relaySystemId', 'host', 'port', 'ca', 'project', 'location', 'warehouse_id', 'account', 'token_url', 'sign_in_url', 'tenant', 'region', 'cluster', 'workgroup', 'role', 'key', 'private_key', 'certificate', 'access_key_id', 'secret_access_key',
  'services', 'client', 'language', 'time_zone',
])
export const wrongKey = (field: string): string => (WRONG.has(field) ? `web.data.wrong.${field}` : 'web.data.wrong.other')

export interface DataProblem extends SettingsProblem {
  /** What stands on the page is old: somebody else changed it, or it is gone. */
  isOld?: boolean
  /** The switch was turned off meanwhile. */
  isOff?: boolean
  /** The fields of the form with what is wrong with each. */
  wrong?: Record<string, string>
}
const CONFLICTS: Readonly<Record<string, DataProblem>> = {
  // the text of a note that stands in the company map is changed there (CMP-6)
  in_company_map: { key: 'web.data.refused.inMap', isOld: true },
  name_taken: { key: 'web.data.refused.nameTaken', wrong: { name: 'web.data.refused.nameTaken' } },
  version_conflict: { key: 'web.data.refused.changed', isOld: true },
  paused: { key: 'web.data.refused.paused', isOld: true },
}

/** What somebody else saved is not on the page yet: another press on Save would be refused in the same words. */
export const isBehind = (refused: unknown, version: number): boolean => (detailNumber(refused, 'currentVersion') ?? 0) > version

/** Why it was refused, and what to do. */
export function dataProblem(error: unknown): DataProblem {
  if (isHandledBySession(error)) return { key: 'web.common.unexpected', silent: true }
  const [code, status, reason] = [codeOf(error), statusOf(error), reasonOf(error)]
  if (reason && Object.hasOwn(CONFLICTS, reason)) return CONFLICTS[reason]!
  if (code === 'feature_disabled') return { key: 'web.flags.disabled', isOff: true }
  if (code === 'limit_reached') return { key: 'web.data.refused.tooMany', values: { max: formatNumber(detailNumber(error, 'max') ?? 0) } }
  if (code === 'validation_failed') {
    const paths = invalidPaths(error)
    if (paths.some((path) => path.startsWith('audience'))) return { key: 'web.data.refused.people', isOld: true }
    const wrong = Object.fromEntries(paths.map((path) => path.split('.').at(-1)!).map((field) => [field, field === 'secret' ? 'web.data.wrong.secretAgain' : wrongKey(field)]))
    return { key: paths.some((path) => /(?:settings|secret)\./.test(path)) ? 'web.data.refused.fields' : paths.some((path) => path.endsWith('secret')) ? 'web.data.wrong.secretAgain' : 'web.data.refused.invalid', wrong }
  }
  if (code === 'forbidden' || status === 403) return { key: 'web.data.refused.notAllowed', notAllowed: true }
  if (code === 'not_found' || status === 404) return { key: 'web.data.refused.gone', gone: true, isOld: true }
  if (code === 'rate_limited' || status === 429) return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) }, retryAfterSeconds: retryAfterOf(error) }
  if (code === 'network' || code === 'timeout') return { key: 'cloud.common.offline' }
  const busy = busyWords(error)
  if (busy) return busy
  return lastWords(error)
}
