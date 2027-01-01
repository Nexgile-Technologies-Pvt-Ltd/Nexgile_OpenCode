/**
 * DBR-5 (#1016): the file that says which feature flags are on, as rows of five columns: the flag, the environment, its state,
 * since when, and what else the file says. From there it is a configuration table like any other (`service.ts`).
 *
 * - **A table** (CSV or Excel): a row for each flag and environment, or a row for each flag with a column for each
 *   environment. Columns are known by their headings.
 * - **JSON**: a list of flags, or flags by their names, each with a state or with its environments.
 * - **Files of tools**, by the fields that their documentation names: the export of Unleash (`featureEnvironments`,
 *   `featureStrategies`), LaunchDarkly's list of flags (`items[].environments`) and the flag definitions of flagd (`flags`
 *   with `variants` and `defaultVariant`), which stand in the repository of the system itself.
 *
 * A word that is no state is `unknown` and stays beside it (`detail`), so that somebody is asked: nothing is guessed. The
 * same holds for a day that can be read in two ways (`04/03/2026`): it is left out, and counted. Pure: bytes in, cells out.
 */
import { CONFIG_TABLE_LIMITS, type CheckedFlags, type ConfigFlagsFormat } from '@nexgile/platform-client'
import { dayOrderOf, type DayOrder } from '@nexgile/spec-model/written-days'
import { FLAG_COLUMNS, flagCell, isCustomersEnvironment, shareOf, type FlagState } from '@nexgile/spec-model/feature-flags'
import { decodeText } from '@nexgile/file-readers/encoding'
import { oneLine } from '@nexgile/file-readers/xlsx-workbook'
import { ConfigTableRefused, foldName, readTableFile, type ReadTable } from './file.ts'

const L = CONFIG_TABLE_LIMITS
const DAY_MS = 24 * 3_600_000
const DETAIL_CHARS = 300

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }

/** What the file says of one flag in one environment; `environment` null: the file does not name it. */
interface Said {
  number: number
  flag: string
  environment: string | null
  state: FlagState
  since: string
  detail: string
}

export interface FlagFile {
  table: ReadTable
  facts: CheckedFlags
}

// ── words ────────────────────────────────────────────────────────────────────

const ON = /^(?:on|true|yes|y|1|enabled?|active|activated|live|an|ein|ja|wahr|vrai|verdadero|vero|verdadeiro|aktiv|aktiviert|x|✓|✔)$/i
const OFF = /^(?:off|false|no|n|0|disabled?|inactive|deactivated|aus|nein|falsch|faux|falso|inaktiv|deaktiviert|✗|✘)$/i
const RULE = /^(?:(?:by )?(?:a )?rules?|targeted|targeting|conditional|conditions?|regeln?|bedingt)\b\s*(?:[:=–-]\s*)?(?!\s)(.*)$/i
const PART = /^(?:share|partial|partly|partially|rollout|percentage|anteil|teilweise)$/i
const SHARE = /^(?:(?:on|enabled|active|an|aktiv)\s*(?:(?:for|at|bei|für|:)\s*)?)?(\d{1,3}(?:[.,]\d+)?)\s*(?:%|percent|pct|prozent)(?:\s+(?:of|der|von)\b.*)?$/i

/** What a word says of a flag. `unknown` for everything that is not plainly one of these. */
export function stateOfWord(word: string): { state: FlagState; detail: string } {
  const text = word.trim()
  if (ON.test(text)) return { state: { state: 'on' }, detail: '' }
  if (OFF.test(text)) return { state: { state: 'off' }, detail: '' }
  if (PART.test(text)) return { state: { state: 'share', percent: null }, detail: '' }
  const share = SHARE.exec(text)
  if (share) {
    const state = shareOf(Number(share[1]!.replace(',', '.')))
    return { state, detail: state.state === 'unknown' ? text : '' }
  }
  const rule = RULE.exec(text)
  if (rule) return { state: { state: 'rule' }, detail: rule[1]! }
  return { state: { state: 'unknown' }, detail: text }
}

/** `20`, `20 %` and `0,2 %` in a column that is a share by its heading; null for anything else. */
function percentOf(text: string): number | null {
  const found = /^(\d{1,3}(?:[.,]\d+)?)\s*%?$/.exec(text.trim())
  const percent = found ? Number(found[1]!.replace(',', '.')) : NaN
  return percent <= 100 ? percent : null
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const dayOf = (year: number, month: number, day: number): string | null => {
  const date = new Date(Date.UTC(year, month - 1, day))
  return year >= 1990 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null
}

/** Which number of `03/04/2026` is the month, as the other days of its column show it. */
export const orderOfDays = (words: Iterable<string>): DayOrder => dayOrderOf([...words].map((word) => word.trim().replaceAll('-', '/')))

/** A day as `2026-03-03`; null for a text that is none, or that can be read in two ways. `order`: of its column. */
export function dayOfWord(word: string, order: DayOrder = null): string | null {
  const text = word.trim()
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ]\d.*)?$/.exec(text)
  if (iso) return dayOf(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  if (/^\d{10}$|^\d{13}$/.test(text)) return new Date(Number(text) * (text.length === 10 ? 1000 : 1)).toISOString().slice(0, 10)
  const dots = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+\d.*)?$/.exec(text)
  if (dots) return dayOf(Number(dots[3]), Number(dots[2]), Number(dots[1]))
  const slashes = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:,?\s+\d.*)?$/.exec(text)
  if (slashes) {
    const [a, b, year] = [Number(slashes[1]), Number(slashes[2]), Number(slashes[3])]
    if (a === b || b > 12 || (a <= 12 && order === 'month_first')) return dayOf(year, a, b)
    return a > 12 || order === 'day_first' ? dayOf(year, b, a) : null
  }
  const named = /^(\d{1,2})\.?\s+(\p{L}{3})\p{L}*\.?,?\s+(\d{4})$/u.exec(text) ?? /^(\p{L}{3})\p{L}*\.?\s+(\d{1,2}),?\s+(\d{4})$/u.exec(text)
  if (!named) return null
  const [day, month] = /^\d/.test(named[1]!) ? [named[1]!, named[2]!] : [named[2]!, named[1]!]
  const at = MONTHS.indexOf(month.toLowerCase())
  return at < 0 ? null : dayOf(Number(named[3]), at + 1, Number(day))
}

// ── names of columns and fields ──────────────────────────────────────────────

const plain = (name: string) => foldName(name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')).replace(/[^\p{L}\p{N}%]+/gu, ' ').trim()
const oneOf = (...names: string[]) => {
  const all = new Set(names)
  return (name: string) => all.has(plain(name))
}
/** In this order: `key` is the flag's name where there is one, and its `name` then a title for people. */
const FLAG_HEADINGS = ['flag', 'feature flag', 'flag key', 'flag name', 'feature flag name', 'feature flag key', 'feature key', 'feature name', 'toggle', 'toggle name', 'feature toggle', 'feature', 'key', 'name', 'schalter', 'merkmal']
const isEnvironment = oneOf('environment', 'environment name', 'environment key', 'env', 'stage', 'umgebung')
const isState = oneOf('state', 'status', 'enabled', 'on', 'is enabled', 'is on', 'is active', 'active', 'value', 'zustand', 'aktiv', 'wert')
const isShare = oneOf('share', 'rollout', 'rollout percentage', 'percentage', 'percent', 'rollout %', '%', 'anteil', 'prozent')
const isSince = oneOf('since', 'date', 'state since', 'on since', 'changed', 'changed at', 'changed on', 'last changed', 'updated', 'updated at', 'last updated', 'modified', 'modified at', 'last modified', 'last modified date', 'seit', 'datum', 'geändert', 'geändert am')
const isRule = oneOf('rule', 'rules', 'targeting', 'condition', 'conditions', 'segment', 'audience', 'regel', 'bedingung')
/** What describes a flag and says nothing of an environment. */
const isAbout = oneOf('description', 'comment', 'comments', 'note', 'notes', 'owner', 'team', 'title', 'tags', 'tag', 'type', 'kind', 'project', 'id', 'created', 'created at', 'beschreibung', 'kommentar', 'bemerkung', 'archived', 'default')

function flagColumn(names: readonly string[]): number {
  const all = names.map(plain)
  for (const heading of FLAG_HEADINGS) {
    const at = all.indexOf(heading)
    if (at >= 0) return at
  }
  return -1
}

/** The state of a row or an entry, from its state, its share and its rule: a share or a rule says for whom an `on` holds. */
function together(state: string | null, share: string | null, rule: string | null): { state: FlagState; detail: string } {
  const said = state === null || state.trim() === '' ? null : stateOfWord(state)
  const detail = (rule ?? '').trim()
  if (said && said.state.state !== 'on' && said.state.state !== 'share') return { state: said.state, detail: said.detail || detail }
  const percent = share === null || share.trim() === '' ? null : percentOf(share)
  // a share that does not read, or one of nobody beside `on`: what holds is not known
  if (share !== null && share.trim() !== '' && (percent === null || (said !== null && percent === 0))) return { state: { state: 'unknown' }, detail: share.trim() }
  if (detail !== '') return said || percent !== null ? { state: { state: 'rule' }, detail } : { state: { state: 'unknown' }, detail }
  if (percent !== null) return { state: shareOf(percent), detail: '' }
  return said ?? { state: { state: 'unknown' }, detail: '' }
}

// ── a table ──────────────────────────────────────────────────────────────────

function fromTable(table: ReadTable): { said: Said[]; format: ConfigFlagsFormat; unread: number } {
  const { columns, rows } = table
  const flag = flagColumn(columns)
  if (flag < 0) throw new ConfigTableRefused('flags_no_name')
  const at = (is: (name: string) => boolean) => columns.findIndex((name, column) => column !== flag && is(name))
  const [environment, state, share, since, rule] = [at(isEnvironment), at(isState), at(isShare), at(isSince), at(isRule)]
  let unread = 0
  const order = orderOfDays(since < 0 ? [] : rows.map(({ cells }) => cells[since]!))
  const day = (cells: readonly string[]) => {
    const text = since < 0 ? '' : cells[since]!
    const read = text === '' ? '' : dayOfWord(text, order)
    if (read === null) unread++
    return read ?? ''
  }
  const cellAt = (cells: readonly string[], column: number) => (column < 0 ? null : cells[column]!)
  if (state >= 0 || share >= 0) {
    const said = rows.map(({ number, cells }): Said => ({
      number,
      flag: cells[flag]!,
      environment: cellAt(cells, environment),
      ...together(cellAt(cells, state), cellAt(cells, share), cellAt(cells, rule)),
      since: day(cells),
    }))
    return { said, format: 'rows', unread }
  }
  // a column for each environment: those whose cells are mostly states, whatever they are called
  const wide = columns.flatMap((name, column) => {
    if (column === flag || column === environment || column === since || column === rule || isAbout(name)) return []
    const filled = rows.map((row) => row.cells[column]!).filter((cell) => cell !== '')
    const states = filled.filter((cell) => stateOfWord(cell).state.state !== 'unknown').length
    return filled.length > 0 && states * 2 >= filled.length ? [column] : []
  })
  if (wide.length === 0) throw new ConfigTableRefused('flags_no_state')
  const said = rows.flatMap(({ number, cells }) => {
    // the one day of a row is of no environment in particular, unless there is only one: it is left out, and counted
    const days = wide.length === 1 ? day(cells) : ''
    if (wide.length > 1 && since >= 0 && cells[since] !== '') unread++
    return wide.map((column): Said => ({ number, flag: cells[flag]!, environment: columns[column]!, ...stateOfWord(cells[column]!), since: days }))
  })
  return { said, format: 'columns', unread }
}

// ── JSON ─────────────────────────────────────────────────────────────────────

const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const objectsOf = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? value.filter(isObject) : [])
const textOf = (value: Json | undefined): string => (typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '')
const listOf = (value: Json | undefined): Json[] => (Array.isArray(value) ? value : [])

/** A field of an entry whose name says what `is` says; null when it has none. */
function field(entry: JsonObject, is: (name: string) => boolean): { name: string; value: Json } | null {
  const name = Object.keys(entry).find(is)
  return name === undefined ? null : { name, value: entry[name]! }
}
const isEnvironments = oneOf('environments', 'environment', 'envs', 'env', 'states', 'umgebungen', 'stages')

class JsonFlags {
  readonly said: Said[] = []
  unread = 0
  private number = 0

  /** `environments`: the fields of flags that are environments, of a file that writes them beside the name. */
  constructor(private readonly environments: ReadonlySet<string> = new Set()) {}

  add(flag: string, environment: string | null, of: { state: FlagState; detail: string }, since: string): void {
    this.said.push({ number: this.number, flag, environment, ...of, since })
  }
  next(): void {
    this.number++
  }

  /** A state, or an object with one and its day. */
  one(flag: string, environment: string | null, value: Json): void {
    if (!isObject(value)) {
      this.add(flag, environment, stateOfWord(textOf(value)), '')
      return
    }
    const [state, rule, since] = [field(value, isState), field(value, isRule), field(value, isSince)]
    let share = field(value, isShare)
    // `{"rollout": {"percentage": 20}}`
    if (share && isObject(share.value)) share = field(share.value, isShare) ?? share
    const rules = rule === null ? null : typeof rule.value === 'string' ? rule.value : Array.isArray(rule.value) ? (rule.value.length > 0 ? `${rule.value.length} rules` : '') : isObject(rule.value) && Object.keys(rule.value).length > 0 ? 'a rule' : ''
    const text = since === null ? '' : textOf(since.value)
    const day = text === '' ? '' : dayOfWord(text)
    if (day === null) this.unread++
    const said = together(state === null ? null : textOf(state.value), share === null || share.value === null ? null : textOf(share.value) || 'a share that does not read', rules)
    const more = said.state.state === 'on' ? moreOf(value) : null
    this.add(flag, environment, more === null ? said : { state: { state: 'unknown' }, detail: `on, and the file says more of it under ${more}` }, day ?? '')
  }

  /** One flag: its state, or its states by environment. */
  flag(name: string, value: Json): void {
    this.next()
    if (!isObject(value)) return this.one(name, null, value)
    const environments = field(value, isEnvironments)
    if (environments && isObject(environments.value)) {
      for (const [environment, state] of Object.entries(environments.value)) this.one(name, environment, state)
      return
    }
    if (environments && Array.isArray(environments.value)) {
      for (const entry of objectsOf(environments.value)) this.one(name, textOf((field(entry, isEnvironment) ?? field(entry, oneOf('name', 'key')))?.value) || null, entry)
      return
    }
    if (field(value, isState) || field(value, isShare)) return this.one(name, textOf(environments?.value) || textOf(field(value, isEnvironment)?.value) || null, value)
    // `{"production": true, "staging": false}`
    const states = Object.entries(value).filter(([key]) => this.environments.has(key))
    if (states.length === 0) return this.one(name, null, value)
    for (const [environment, state] of states) this.one(name, environment, state)
  }
}

/** Fields that hold more than a word and say nothing of who gets a flag. */
const isAside = (name: string) => isAbout(name) || isSince(name) || name.startsWith('_') || /(?:by|owner|maintainers?|author|links?|metadata|contacts?)$/i.test(name)
/** A list or an object beside the state, such as `strategies`: who gets the flag is said there. */
const moreOf = (entry: JsonObject): string | null =>
  Object.entries(entry).find(([name, value]) => typeof value === 'object' && value !== null && Object.keys(value).length > 0 && !isAside(name) && !isState(name) && !isShare(name) && !isRule(name) && !isEnvironments(name))?.[0] ?? null

/** The fields of these flags that are environments: called like one, or with a state in most of them, as the columns of a table. */
function environmentFields(flags: readonly Json[]): Set<string> {
  const states = new Map<string, boolean[]>()
  for (const [name, value] of flags.filter(isObject).flatMap(Object.entries<Json>)) {
    if (isAside(name) || FLAG_HEADINGS.includes(plain(name)) || value === null || value === '') continue
    const said = isObject(value) ? field(value, isState) !== null || field(value, isShare) !== null : !Array.isArray(value) && stateOfWord(textOf(value)).state.state !== 'unknown'
    states.set(name, [...(states.get(name) ?? []), said])
  }
  return new Set([...states].filter(([name, said]) => isCustomersEnvironment(name) || STAGES.test(name) || said.filter(Boolean).length * 2 >= said.length).map(([name]) => name))
}

const flagName = (entry: JsonObject): string => {
  const names = Object.keys(entry)
  const at = flagColumn(names)
  return at < 0 ? '' : textOf(entry[names[at]!])
}

function fromJson(json: Json): { said: Said[]; format: ConfigFlagsFormat; unread: number } {
  let out = new JsonFlags()
  const done = (format: ConfigFlagsFormat) => ({ said: out.said, format, unread: out.unread })
  if (isObject(json) && Array.isArray(json.features) && Array.isArray(json.featureEnvironments)) {
    unleash(json, out)
    return done('unleash')
  }
  const items = isObject(json) ? objectsOf(json.items) : []
  if (items.some((item) => typeof item.key === 'string' && isObject(item.environments) && Object.values(item.environments).some((e) => isObject(e) && typeof e.on === 'boolean'))) {
    launchDarkly(items, out)
    return done('launchdarkly')
  }
  const definitions = isObject(json) && isObject(json.flags) ? Object.entries(json.flags) : []
  if (definitions.length > 0 && definitions.every(([, flag]) => isObject(flag) && isObject(flag.variants) && /^(?:EN|DIS)ABLED$/.test(textOf(flag.state)))) {
    flagd(definitions as Array<[string, JsonObject]>, out)
    return done('flagd')
  }
  // the list itself, or the one that the file wraps
  const wrapped = isObject(json) ? field(json, oneOf('flags', 'features', 'feature flags', 'toggles', 'items', 'data')) : null
  const all = wrapped && typeof wrapped.value === 'object' && wrapped.value !== null ? wrapped.value : json
  if (Array.isArray(all)) {
    const entries = objectsOf(all)
    if (entries.length === 0) throw new ConfigTableRefused('empty')
    if (entries.every((entry) => flagName(entry) === '')) throw new ConfigTableRefused('flags_no_name')
    out = new JsonFlags(environmentFields(entries))
    for (const entry of entries) out.flag(flagName(entry), entry)
  } else if (isObject(all)) {
    const entries = Object.entries(all)
    if (entries.length === 0) throw new ConfigTableRefused('empty')
    if (entries.every(([name, value]) => isObject(value) && (isCustomersEnvironment(name) || STAGES.test(name)))) {
      // `{"production": {"new-pricing": true}}`
      for (const [environment, flags] of entries) {
        for (const [name, value] of Object.entries(flags as JsonObject)) {
          out.next()
          out.one(name, environment, value)
        }
      }
    } else {
      out = new JsonFlags(environmentFields(Object.values(all)))
      for (const [name, value] of entries) out.flag(name, value)
    }
  } else throw new ConfigTableRefused('flags_no_name')
  if (out.said.every((s) => s.state.state === 'unknown')) throw new ConfigTableRefused('flags_no_state')
  return done('json')
}
const STAGES = /^(?:dev|development|test|testing|qa|uat|int|integration|stage|staging|pre-?prod(?:uction)?|sandbox|demo|local|abnahme|entwicklung)(?:[-_ ].*)?$/i

/**
 * Unleash (`/api/admin/features-batch/export`): a flag that is on in an environment is on for whom one of its strategies
 * says; those that are disabled do not count.
 */
function unleash(json: JsonObject, out: JsonFlags): void {
  const strategies = Map.groupBy(objectsOf(json.featureStrategies), (s) => textOf(s.featureName))
  for (const entry of objectsOf(json.featureEnvironments)) {
    out.next()
    const flag = textOf(entry.featureName) || textOf(entry.name)
    const environment = textOf(entry.environment) || null
    const own = (strategies.get(flag) ?? []).filter((s) => s.environment === undefined || s.environment === null || textOf(s.environment) === environment)
    const active = own.filter((s) => s.disabled !== true)
    const forAll = (s: JsonObject) => listOf(s.constraints).length === 0 && listOf(s.segments).length === 0
    const shares = active.filter((s) => /^(?:default|flexibleRollout|gradualRollout\w*)$/.test(textOf(s.name)) && forAll(s)).map((s) => {
      if (textOf(s.name) === 'default') return 100
      const parameters = isObject(s.parameters) ? s.parameters : {}
      return percentOf(textOf(parameters.rollout) || textOf(parameters.percentage))
    })
    let state: { state: FlagState; detail: string }
    if (entry.enabled !== true) state = { state: { state: entry.enabled === false ? 'off' : 'unknown' }, detail: '' }
    else if (shares.includes(100) || own.length === 0) state = { state: { state: 'on' }, detail: '' }
    else if (active.length === 0) state = { state: { state: 'unknown' }, detail: 'on, but each of its strategies is disabled' }
    else if (active.length === 1 && shares.length === 1) state = shares[0] === null ? { state: { state: 'unknown' }, detail: 'a rollout without a share' } : { state: shareOf(shares[0]!), detail: '' }
    else state = { state: { state: 'rule' }, detail: `strategies: ${[...new Set(active.map((s) => textOf(s.name)))].join(', ')}` }
    out.add(flag, environment, state, '')
  }
}

/**
 * LaunchDarkly (`GET /api/v2/flags/:project`): off is the variation that everybody gets then; on is that of the fallthrough,
 * unless targets or rules come first. Only the values true and false are on and off.
 */
function launchDarkly(items: readonly JsonObject[], out: JsonFlags): void {
  for (const item of items) {
    out.next()
    const variations = objectsOf(item.variations)
    const valueAt = (at: Json | undefined) => (typeof at === 'number' ? variations[at]?.value : undefined)
    const serves = (at: Json | undefined): { state: FlagState; detail: string } => {
      const value = valueAt(at)
      if (typeof value === 'boolean') return { state: { state: value ? 'on' : 'off' }, detail: '' }
      const variation = typeof at === 'number' ? variations[at] : undefined
      return { state: { state: 'unknown' }, detail: variation ? `everybody gets the variation ${textOf(variation.name) || textOf(variation.value) || String(at)}` : '' }
    }
    for (const [environment, of] of Object.entries(isObject(item.environments) ? item.environments : {})) {
      if (!isObject(of)) continue
      const summary = isObject(of._summary) && isObject(of._summary.variations) ? Object.entries(of._summary.variations).filter((v): v is [string, JsonObject] => isObject(v[1])) : []
      const summed = (is: string) => summary.find(([, v]) => v[is] === true)?.[0]
      const some = (name: string) => listOf(of[name]).length > 0
      const chosen = some('rules') || some('prerequisites') || [...objectsOf(of.targets), ...objectsOf(of.contextTargets)].some((t) => listOf(t.values).length > 0) || summary.some(([, v]) => ['rules', 'targets', 'contextTargets'].some((k) => Number(v[k]) > 0))
      const fallthrough = isObject(of.fallthrough) ? of.fallthrough : null
      const rollout = fallthrough && isObject(fallthrough.rollout) ? objectsOf(fallthrough.rollout.variations).map((v) => ({ at: v.variation, weight: Number(v.weight) })) : summary.filter(([, v]) => typeof v.rollout === 'number').map(([at, v]) => ({ at: Number(at) as Json, weight: Number(v.rollout) }))
      let state: { state: FlagState; detail: string }
      if (of.on !== true) {
        const off = serves(typeof of.offVariation === 'number' ? of.offVariation : summed('isOff') === undefined ? undefined : Number(summed('isOff')))
        state = of.on === false ? (off.state.state === 'unknown' ? { state: { state: 'off' }, detail: off.detail } : off) : { state: { state: 'unknown' }, detail: '' }
      } else if (chosen) state = { state: { state: 'rule' }, detail: 'targets or rules choose who gets it' }
      else if (rollout.length > 0) {
        const total = rollout.reduce((sum, v) => sum + v.weight, 0)
        const known = total > 0 && rollout.every((v) => typeof valueAt(v.at) === 'boolean')
        state = known ? { state: shareOf((rollout.reduce((sum, v) => sum + (valueAt(v.at) === true ? v.weight : 0), 0) / total) * 100), detail: '' } : { state: { state: 'unknown' }, detail: 'a share of the customers for each of its variations' }
      } else {
        const at = typeof fallthrough?.variation === 'number' ? fallthrough.variation : summed('isFallthrough') === undefined ? undefined : Number(summed('isFallthrough'))
        state = at === undefined ? { state: { state: 'unknown' }, detail: 'on, but the file does not say for whom' } : serves(at)
      }
      const changed = textOf(of.lastModified)
      const since = changed === '' ? '' : dayOfWord(changed)
      if (since === null) out.unread++
      out.add(textOf(item.key), environment, state, since ?? '')
    }
  }
}

/**
 * flagd (https://flagd.dev/reference/flag-definitions/): `state` only says whether the definition counts. What everybody gets
 * is the default variant, unless `targeting` chooses; without one, and for a disabled flag, it is what the code asks for.
 * Of the values only true and false are on and off, and 0 or nothing under the name `off` is off.
 */
function flagd(flags: ReadonlyArray<[string, JsonObject]>, out: JsonFlags): void {
  for (const [name, flag] of flags) {
    out.next()
    const variants = flag.variants as JsonObject
    const serves = (variant: string): { state: FlagState; detail: string } => {
      const value = Object.hasOwn(variants, variant) ? variants[variant] : undefined
      if (typeof value === 'boolean') return { state: { state: value ? 'on' : 'off' }, detail: '' }
      if ((value === 0 || value === '') && OFF.test(variant)) return { state: { state: 'off' }, detail: '' }
      return { state: { state: 'unknown' }, detail: `everybody gets the variant ${variant}` }
    }
    const targeting = isObject(flag.targeting) && Object.keys(flag.targeting).length > 0 ? flag.targeting : null
    let state: { state: FlagState; detail: string }
    if (flag.state === 'DISABLED') state = { state: { state: 'unknown' }, detail: 'disabled: the default in the code holds' }
    else if (targeting) state = shareOfVariants(targeting, variants) ?? { state: { state: 'rule' }, detail: 'targeting chooses who gets it' }
    else if (typeof flag.defaultVariant !== 'string') state = { state: { state: 'unknown' }, detail: 'no default variant: the default in the code holds' }
    else state = serves(flag.defaultVariant)
    out.add(name, null, state, '')
  }
}

/** `{"fractional": [["on", 20], ["off", 80]]}`, with or without what tells the customers apart before it; null for other rules. */
function shareOfVariants(targeting: JsonObject, variants: JsonObject): { state: FlagState; detail: string } | null {
  if (Object.keys(targeting).length !== 1 || !Array.isArray(targeting.fractional)) return null
  const parts = targeting.fractional.filter((part): part is Json[] => Array.isArray(part))
  // without a weight each part counts one
  const weights = parts.map(([variant, weight]) => ({ value: typeof variant === 'string' ? variants[variant] : undefined, weight: weight === undefined ? 1 : Number(weight) }))
  const total = weights.reduce((sum, part) => sum + part.weight, 0)
  if (!(total > 0) || weights.some((part) => typeof part.value !== 'boolean')) return null
  return { state: shareOf((weights.reduce((sum, part) => sum + (part.value === true ? part.weight : 0), 0) / total) * 100), detail: '' }
}

// ── the file ─────────────────────────────────────────────────────────────────

const short = (text: string, max: number) => {
  const chars = Array.from(oneLine(text))
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('')
}

export interface FlagFileOptions {
  sheet?: string | undefined
  /** The environment of a file that names none. */
  environment?: string | undefined
  now: Date
}

/** Reads a file of flags; throws `ConfigTableRefused` for one that says no state of a flag. */
export function readFlagFile(bytes: Uint8Array, { sheet, environment, now }: FlagFileOptions): FlagFile {
  if (bytes.length > L.fileBytes) throw new ConfigTableRefused('too_large')
  let json: Json | undefined
  let table: ReadTable | null = null
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    let text = ''
    try {
      text = decodeText(bytes).text.replace(/^\ufeff/, '').trimStart()
    } catch {
      // as `readTableFile` says it
    }
    if (/^[[{]/.test(text)) {
      try {
        json = JSON.parse(text) as Json
      } catch {
        throw new ConfigTableRefused('unreadable')
      }
    }
  }
  if (json === undefined) table = readTableFile(bytes, sheet, undefined, (headings) => headings.length > 1 && flagColumn(headings) >= 0)
  const { said, format, unread } = table ? fromTable(table) : fromJson(json!)

  const latest = new Date(now.getTime() + DAY_MS).toISOString().slice(0, 10)
  let unreadDays = unread
  const rows: Array<{ number: number; cells: string[] }> = []
  const seen = new Map<string, { number: number; cells: string[] }>()
  const twice = new Set<number>()
  let needsEnvironment = false
  for (const one of said) {
    const flag = oneLine(one.flag)
    // a line without a name says nothing of a flag
    if (flag === '') continue
    if (Array.from(flag).length > L.flagChars) throw new ConfigTableRefused('cell_too_long', { row: one.number, column: FLAG_COLUMNS[0], max: L.flagChars })
    const named = oneLine(one.environment ?? '')
    if (Array.from(named).length > L.environmentChars) throw new ConfigTableRefused('cell_too_long', { row: one.number, column: FLAG_COLUMNS[1], max: L.environmentChars })
    if (named === '') needsEnvironment = true
    const since = one.since > latest ? '' : one.since
    if (since !== one.since) unreadDays++
    const cells = [flag, named || (environment ?? ''), flagCell(one.state), since, short(one.detail, DETAIL_CHARS)]
    const id = JSON.stringify([cells[0], cells[1]])
    const before = seen.get(id)
    if (before) {
      // the same said again is once enough
      if (before.cells[2] !== cells[2]) twice.add(before.number).add(one.number)
      continue
    }
    const row = { number: one.number, cells }
    seen.set(id, row)
    rows.push(row)
  }
  if (twice.size > 0) throw new ConfigTableRefused('key_not_unique', { rows: [...twice].slice(0, 10) })
  if (rows.length === 0) throw new ConfigTableRefused(said.length > 0 ? 'flags_no_name' : 'no_rows')
  if (rows.length > L.rows) throw new ConfigTableRefused('too_many_rows', { count: rows.length, max: L.rows })

  const environments = [...new Set(rows.map((row) => row.cells[1]!))].filter((name) => name !== '')
  if (environments.length > L.environments) throw new ConfigTableRefused('flags_environments', { count: environments.length, max: L.environments })
  const customers = environments.filter(isCustomersEnvironment)
  const states = { on: 0, off: 0, share: 0, rule: 0, unknown: 0 }
  for (const row of rows) states[row.cells[2]!.endsWith('%') ? 'share' : (row.cells[2] as 'on')]++
  return {
    table: { sheets: table?.sheets ?? [], sheet: table?.sheet ?? null, columns: [...FLAG_COLUMNS], rows },
    facts: { format, flags: new Set(rows.map((row) => row.cells[0])).size, environments, needsEnvironment, live: customers.length > 0 ? customers : environments.length === 1 ? environments : [], states, unreadDays },
  }
}
