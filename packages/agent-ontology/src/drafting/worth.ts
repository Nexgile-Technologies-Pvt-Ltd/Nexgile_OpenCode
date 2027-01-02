/**
 * DRF-1 (#2446): which tables of a source belong in the map of a company, as far as their names and columns say it.
 *
 * A database is full of tables that are no thing of the business: an export that somebody made once, sums that a program works out each night, who may see what, what a program keeps for
 * itself. They are left out with the reason, and a person, or the agent that looks at them, can take one in all the same. A table to which others lead is never left out for its name.
 */
import { aboutOf } from '../across/words.ts'
import { type ColumnDescription, placeOf, type TableDescription } from '../from-sql/describe.ts'
import type { NoObject } from '../from-sql/objects.ts'

/**
 * `old`: an old copy, an export, a test. `ready_made`: sums for each month or day that come out of other tables. `rights`: who may see or do what. `by_itself`: a program keeps it for itself.
 * `same_as`: it holds the same things as another table of this source, which fits better (`instead`).
 */
export type NotWorth = 'old' | 'ready_made' | 'rights' | 'by_itself' | 'same_as'
export type WhyLeftOut = NotWorth | NoObject | 'no_right' | 'too_slow' | 'gone' | 'failed'
export interface LeftOut {
  /** `dbo.CUST_ALL` */
  table: string
  why: WhyLeftOut
  /** The table that says the same rightly. */
  instead?: string
}

const words = (...all: string[]): RegExp => new RegExp(`(?:^|[^a-z])(?:${all.join('|')})(?:$|[^a-z])`, 'i')
/** `orderMonth` and `ORDER_MONTH` are two words each. */
const apart = (name: string): string => name.replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1_$2')
const PERIOD = words('month', 'months', 'monat', 'monate', 'year', 'jahr', 'week', 'woche', 'kw', 'quarter', 'quartal', 'period', 'periode', 'yyyymm', 'mois', 'annee', 'mes', 'anno', 'mese', 'fiscal_?year', 'gjahr', 'spmon')
/** In the name of a table: something was added up in it. */
const ADDED_UP = words('monthly', 'daily', 'weekly', 'yearly', 'quarterly', 'annual', 'month', 'monat', 'monatlich', 'taeglich', 'jaehrlich', 'summary', 'summaries', 'sum', 'totals?', 'aggregates?', 'aggregated', 'agg', 'stats?', 'statistics?', 'statistik(?:en)?', 'reports?', 'reporting', 'berichte?', 'auswertung(?:en)?', 'kpis?', 'cube', 'rollup', 'dashboard', 'mart')
/** Somebody decided these numbers, so no other table has them: a target for each month, a rate for each day. */
const DECIDED = words('targets?', 'plan', 'plans', 'planned', 'plan_?wert', 'budgets?', 'goals?', 'forecasts?', 'quotas?', 'soll', 'ziele?', 'zielwert', 'vorgaben?', 'prognosen?', 'rates?', 'kurse?', 'wechselkurse?', 'exchange', 'fx', 'prices?', 'preise?', 'tarife?', 'tariffs?', 'zins(?:en)?', 'calendar', 'kalender', 'objectifs?', 'presupuestos?')
const LOGIN = words('e_?mail', 'mail', 'smtp_addr', 'user', 'users', 'user_?id', 'user_?name', 'login', 'logon', 'uname', 'bname', 'benutzer', 'benutzername', 'account_?name', 'role', 'role_?id', 'rolle', 'group_?id', 'principal', 'grantee', 'sid')
const RIGHTS = words('access', 'permissions?', 'rights?', 'grants?', 'privileges?', 'acl', 'acls', 'authori[sz]ations?', 'berechtigung(?:en)?', 'rechte?', 'sichtbarkeit', 'visibility', 'may_see', 'sees?', 'sieht', 'darf', 'scopes?', 'entitlements?')
/** Tables of a program about itself. The whole name has to say it: a call log of a sales team is a thing of the business. */
const BY_ITSELF = /^(?:sessions?|user_sessions|jobs?|failed_jobs|job_batches|job_runs|cron_\w+|queues?|outbox|inbox_events|event_store|dead_letters?|cache|caches|cache_locks|locks?|personal_access_tokens|access_tokens|refresh_tokens|password_resets?(?:_tokens)?|oauth_\w+|api_keys?|tokens?|feature_flags?|settings|config|configs|configurations?|parameters?|audit(?:_logs?|_trail|_events|s)?|\w+_audit(?:_logs?)?|(?:error|access|sync|import|export|job|debug|etl|load|request|api|webhook|mail|email|system|change)_?logs?|changelogs?|etl_\w+|stg_\w+|staging_\w+|dbt_\w+|ab_test_\w+|webhooks?|notifications_queue|sequences?|number_ranges?|nriv)$/i

/** People call their own things so too: the repairs of a workshop are its jobs, a school gives sessions, a laboratory has parameters, and a quality manager writes down audits. */
const OF_PEOPLE_TOO = /^(?:sessions?|jobs?|queues?|locks?|sequences?|tokens?|configurations?|parameters?|audits?)$/i
const whole = (...all: string[]): RegExp => new RegExp(`^(?:${all.join('|')})$`, 'i')
/** One such column says that a program works with the rows. */
const OF_A_PROGRAM = whole('payload', '(?:max_)?attempts?(?:_count)?', '(?:max_)?retries', 'retry_\\w+', 'retries_\\w+', 'reserved_(?:at|by|until)', 'available_at', 'run_at', 'locked_(?:at|by|until)', 'lock_\\w+', 'last_error', 'error_(?:message|text|trace)', 'exception', 'stack_?trace', 'queue', 'queue_(?:name|id)', 'user_agent', 'ip', 'ip_address', 'remote_addr(?:ess)?',
  'session_(?:id|key|data|token)', 'sid', 'sess', 'csrf(?:_token)?', 'token', 'token_(?:hash|type|value)', '(?:access|refresh)_token', 'last_activity', 'invocation_data', 'job_(?:class|data|args)', 'class_name', '(?:correlation|trace|request|process)_id', 'idempotency_key', 'singleton_key', 'cron', 'cron_\\w+', '(?:next|last)_run(?:_\\w+)?', 'heartbeat(?:_at)?', 'pid',
  'next_?val(?:ue)?', 'seq_?name', 'sequence_(?:name|owner)', 'increment(?:_by)?', 'last_number', 'cache_size', '(?:old|new)_(?:values?|data|rows?)', 'table_name', 'entity_type', 'auditable_(?:id|type)')
/** Two of these say it. One alone can be a word of people: an offer of a job expires, and a complaint has somebody who is its handler. */
const PERHAPS_OF_A_PROGRAM = whole('expires?(?:_at|_on)?', 'expiry', 'expiration', 'ttl', 'handler', 'worker(?:_id)?', 'host(?:name)?', 'failed_at', 'error', 'data', 'context', 'progress', 'timeout', 'schedule', 'scheduled_at', 'command', 'level', 'duration_ms', 'input', 'output', 'args', 'arguments', 'params', 'options', 'tags', 'metadata')
/** A list of names with a value beside each, and nothing that says whose they are. */
const [A_NAME, A_VALUE, BESIDE] = [whole('name', 'key', 'code', '(?:param|parameter|config|configuration|setting|sequence)(?:_?(?:name|key|code))?', 'schluessel', 'bezeichnung'), whole('value', 'val', 'wert', '(?:current|last|config|setting|param|parameter)_?value'), whole('id', 'type', 'data_type', 'typ', 'unit', 'description', 'comment', 'notes?', 'beschreibung', 'is_\\w+', '(?:created|updated|changed|modified)_?\\w*')]
const NEXT_TO_NOTHING = 10
/** `service.jobs(machine_no, customer_no, cost, done_on)` is a list of repairs, and `jobs(queue, payload, attempts)` the one of a program. Without much in it nobody can say, and little is lost. */
function isOfAProgram({ name, columns, rows }: TableDescription): boolean {
  if (!OF_PEOPLE_TOO.test(name)) return true
  const names = columns.map((column) => apart(column.name).toLowerCase())
  const rest = names.filter((one) => !BESIDE.test(one))
  return (rows.count !== null && rows.count < NEXT_TO_NOTHING) || rest.length < 2 || names.some((one) => OF_A_PROGRAM.test(one)) || names.filter((one) => PERHAPS_OF_A_PROGRAM.test(one)).length > 1
    || (rest.some((one) => A_VALUE.test(one)) && rest.every((one) => A_NAME.test(one) || A_VALUE.test(one)))
}

/** What people write at a table that nobody should ask any more. `Replaces the deprecated table X` says it of another one. */
const GIVEN_UP = /^\W*(?:deprecated|obsolete|unused|veraltet|obsolet|obsol[eè]te|obsoleto)\b|\b(?:do not|don't|never) use\b|\bno longer (?:used|maintained|filled|updated|in use)\b|\bnicht mehr (?:verwenden|verwendet|benutzen|benutzt|gepflegt|nutzen|genutzt|gef[uü]llt)\b|\bne plus utiliser\b|\bno usar\b/i

const isAmount = ({ name, kind, counted }: ColumnDescription): boolean => (kind === 'integer' || kind === 'decimal') && !counted && !/(?:^|[_ ])(?:id|no|nr|num|number|code|key|nummer)$/i.test(apart(name)) && !PERIOD.test(apart(name))
const isPeriod = ({ name, kind }: ColumnDescription): boolean => kind === 'date' || kind === 'moment' || PERIOD.test(apart(name))
/** A day, or the month, with numbers beside it and little else: how each other table would look after somebody added it up. */
function isReadyMade({ name, kind, comment, columns }: TableDescription): boolean {
  const [periods, amounts] = [columns.filter(isPeriod), columns.filter(isAmount)]
  const rest = columns.length - new Set([...periods, ...amounts]).size
  if (periods.length === 0 || amounts.length === 0 || rest > 2 || (periods.length > 2 && amounts.length < periods.length)) return false
  if (!columns.some((column) => PERIOD.test(apart(column.name))) && kind !== 'view' && !ADDED_UP.test(apart(name))) return false
  if ([name, comment ?? '', ...amounts.map((column) => column.name)].some((said) => DECIDED.test(apart(said)))) return false
  return kind === 'view' || ADDED_UP.test(apart(name))
}

/** Two or three columns, one of them a person who signs in, and nothing that says more: a list of who may see what. */
function isListOfRights({ name, comment, columns, primaryKey }: TableDescription): boolean {
  const real = columns.filter(({ kind, name: column }) => kind !== 'moment' && !/^(?:id|created_\w+|updated_\w+|granted_\w+|valid_\w+)$/i.test(column))
  if (real.length < 2 || real.length > 3 || !real.some((column) => LOGIN.test(apart(column.name)))) return false
  const isTold = [name, comment ?? ''].some((said) => RIGHTS.test(apart(said)))
  const isAllKey = primaryKey !== null && primaryKey.length >= 2 && real.every((column) => primaryKey.includes(column.name))
  // `newsletter(email, topic)` has words of people in it, and a list of rights has codes
  const isCoded = real.every((column) => LOGIN.test(apart(column.name)) || column.kind === 'integer' || column.kind === 'uuid' || (column.maxLength !== undefined && column.maxLength <= 20))
  return isTold || (isAllKey && isCoded)
}

/** Why a table is no thing of the business, or null. `isNamed`: other tables lead to it. */
export function whyNotWorth(table: TableDescription, isNamed: boolean): Exclude<NotWorth, 'same_as'> | null {
  if (isNamed) return null
  if (BY_ITSELF.test(table.name) && isOfAProgram(table)) return 'by_itself'
  if (aboutOf(table.name, table.comment).notReal !== null || GIVEN_UP.test(table.comment ?? '')) return 'old'
  if (isReadyMade(table)) return 'ready_made'
  return isListOfRights(table) ? 'rights' : null
}

/** So many tables others lead to it, by what the database declares and by what was found in the values. */
export function namedBy(tables: readonly TableDescription[], links: ReadonlyArray<{ from: { schema: string; name: string }; to: { schema: string; name: string } }>): Map<string, number> {
  const named = new Map<string, Set<string>>()
  const add = (from: { schema: string; name: string }, to: { schema: string; name: string }) => { const [one, other] = [placeOf(from), placeOf(to)]; if (one !== other) named.set(other, (named.get(other) ?? new Set()).add(one)) }
  for (const table of tables) for (const { to } of table.foreignKeys) add(table, to)
  for (const { from, to } of links) add(from, to)
  return new Map([...named].map(([place, from]) => [place, from.size]))
}

/** The tables to begin with when a source has more than can be looked at: those to which others lead, that a comment or a word explains, and that have rows. */
export function inOrder(tables: readonly TableDescription[]): TableDescription[] {
  const named = namedBy(tables, [])
  const worth = (table: TableDescription): number => {
    const about = aboutOf(table.name, table.comment)
    return 2 * Math.min(5, named.get(placeOf(table)) ?? 0) + (about.things.length > 0 ? 4 : 0) + (about.parts.length > 0 ? -1 : 0) + (table.comment === undefined ? 0 : 2) + (table.rows.count === 0 ? -6 : Math.log10(1 + (table.rows.count ?? 0)) / 3)
      + Math.min(2, table.foreignKeys.length) - (table.kind === 'view' ? 1 : 0) - (whyNotWorth(table, (named.get(placeOf(table)) ?? 0) > 0) === null ? 0 : 20)
  }
  const weighed = new Map(tables.map((table) => [table, worth(table)]))
  return [...tables].sort((a, b) => weighed.get(b)! - weighed.get(a)! || (placeOf(a) < placeOf(b) ? -1 : 1))
}
