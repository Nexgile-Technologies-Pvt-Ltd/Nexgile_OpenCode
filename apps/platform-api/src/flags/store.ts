/**
 * The stored rules of feature flags (OPS-16 step 2): `feature_flags` and `feature_flag_changes`, global tables the
 * request role has no grant on (packages/db/migrations/GLOBAL_TABLES.md). Every instance reads them through
 * `Db.system('flags')` (`dbFlagSource`); operators change them through `bun run admin flags …` (`changeFlag`), which
 * writes the rules, a `feature_flag_changes` row with the operator and the reason, and the audit event
 * `admin.flag_changed` in one transaction, then announces the change on the `feature_flags` channel so every
 * instance reads it at once instead of at its next 10 s read.
 */
import type { Db, Tx } from '@nexgile/db'
import { flagDefinition } from './registry.ts'
import { FlagRulesSchema, readFlagRules, type FlagChoice, type FlagRules, type FlagRulesSource } from './flags.ts'
import type { AuditSink } from '../audit/sink.ts'
import { TRY_CODE } from '../specs/connection-tries/code.ts'
import { newestProofs, placesOf } from '../specs/connection-tries/proofs.ts'

/** The LISTEN/NOTIFY channel of flag changes (the payload is the key; it is only a hint to read again). */
export const FLAGS_CHANNEL = 'feature_flags'

/** How long `feature_flag_changes` rows are kept (security logs: a year). */
export const FLAG_CHANGES_RETENTION_DAYS = 365

/** The flag rows of the database, for `FlagService`. */
export function dbFlagSource(db: Db): FlagRulesSource {
  return {
    async load() {
      const rows = await db.system('flags', (tx) => tx.named('flags.load')<{ key: string; rules: unknown }>`select key, rules from feature_flags`, { name: 'flags.load' })
      return new Map(rows.map((r) => [r.key, r.rules]))
    },
    async withoutAi() {
      const rows = await db.system('flags', (tx) => tx.named('flags.without_ai')<{ org_id: string }>`select org_id from org_ai_policies where not uses_ai`, { name: 'flags.without_ai' })
      return new Set(rows.map((r) => r.org_id))
    },
    async choices() {
      const rows = await db.system('flags', (tx) => tx.named('flags.choices')<{ part: string; org_id: string; is_on: boolean | null; from_start: boolean }>`
        select part, org_id, is_on, from_start from org_studio_parts where is_on is not null or from_start`, { name: 'flags.choices' })
      const choices = new Map<string, Map<string, FlagChoice>>()
      for (const { part, org_id, is_on, from_start } of rows) {
        const key = `studio.gaps.${part}`
        const of = choices.get(key) ?? new Map<string, FlagChoice>()
        choices.set(key, of.set(org_id, { isOn: is_on, fromStart: from_start }))
      }
      return choices
    },
    async listen(onChange) {
      const sub = await db.listen(FLAGS_CHANNEL, () => onChange(), { onListen: () => onChange() })
      return () => sub.unlisten()
    },
  }
}

export interface StoredFlag {
  key: string
  rules: FlagRules
  updatedAt: Date
  updatedBy: string
}

export interface FlagChange {
  id: string
  key: string
  before: FlagRules | null
  after: FlagRules
  changedBy: string
  reason: string
  changedAt: Date
}

/** Stored rules, without what only a later version knows. Rules that cannot be read at all are an error here. */
export const rulesIn = (stored: unknown): FlagRules => readFlagRules(stored).rules ?? FlagRulesSchema.parse(stored)
/** What only a later version knows, to be put back when this one changes the rules: that version may be on its way again. */
const beyond = (stored: unknown): Record<string, unknown> => Object.fromEntries(Object.entries((stored ?? {}) as Record<string, unknown>).filter(([field]) => !(field in FlagRulesSchema.shape)))

/** Every stored row (the operator's `flags list`). */
export async function listStoredFlags(db: Db): Promise<StoredFlag[]> {
  const rows = await db.system(
    'flags',
    (tx) => tx.named('flags.list')<{ key: string; rules: unknown; updated_at: Date; updated_by: string }>`select key, rules, updated_at, updated_by from feature_flags order by key`,
    { name: 'flags.list' },
  )
  return rows.map((r) => ({ key: r.key, rules: rulesIn(r.rules), updatedAt: new Date(r.updated_at), updatedBy: r.updated_by }))
}

/** The newest changes of one flag (or of all), newest first. */
export async function flagHistory(db: Db, key: string | null, limit = 20): Promise<FlagChange[]> {
  const n = Math.max(1, Math.min(200, Math.trunc(limit)))
  const rows = await db.system(
    'flags',
    (tx) =>
      key === null
        ? tx.named('flags.history')<ChangeRow>`select id, key, before, after, changed_by, reason, changed_at from feature_flag_changes order by changed_at desc, id desc limit ${n}`
        : tx.named('flags.history')<ChangeRow>`select id, key, before, after, changed_by, reason, changed_at from feature_flag_changes where key = ${key} order by changed_at desc, id desc limit ${n}`,
    { name: 'flags.history' },
  )
  return rows.map(toChange)
}

interface ChangeRow {
  id: string
  key: string
  before: unknown
  after: unknown
  changed_by: string
  reason: string
  changed_at: Date
}

function toChange(r: ChangeRow): FlagChange {
  return {
    id: r.id,
    key: r.key,
    before: r.before === null ? null : rulesIn(r.before),
    after: rulesIn(r.after),
    changedBy: r.changed_by,
    reason: r.reason,
    changedAt: new Date(r.changed_at),
  }
}

/** A change that cannot be made: an unknown key, rules that do not parse, no reason or no operator. */
export class FlagChangeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FlagChangeError'
  }
}

export interface FlagChangeOptions {
  audit: AuditSink
  /** Who changes it: the operator's email (`--operator`). */
  operator: string
  /** Why (`--reason`): required. */
  reason: string
  now?: () => Date
  /** What is written with the change, in its transaction. */
  also?: (tx: Tx, before: FlagRules | null, after: FlagRules) => Promise<void>
}

export interface FlagChangeResult {
  changed: boolean
  before: FlagRules | null
  after: FlagRules
  /** The `feature_flag_changes` row, when something changed. */
  changeId: string | null
}

const MAX_REASON = 1000

/** Which systems of a connection changed, and for whom they are on now. */
function placesChanged(before: FlagRules | null, after: FlagRules): { places?: string[]; places_everybody?: boolean; places_orgs?: number } {
  const [was, is] = [before?.places ?? {}, after.places ?? {}]
  const places = [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((place) => JSON.stringify(was[place]) !== JSON.stringify(is[place])).sort()
  if (places.length === 0) return {}
  const now = places.flatMap((place) => is[place] ?? [])
  return { places, places_everybody: now.some((rule) => rule.everybody !== undefined), places_orgs: now.reduce((n, rule) => n + Object.keys(rule.orgs ?? {}).length, 0) }
}

/** The rules let in a share of all organisations that they did not let in before. */
const opensAll = (before: FlagRules | null, after: FlagRules): boolean =>
  (after.percent ?? 0) > (before?.percent ?? 0) || ((after.percent ?? 0) > 0 && JSON.stringify(after.environments) !== JSON.stringify(before?.environments))

/**
 * SWI-2: a connection to another system is switched on for everybody only with a proof of the code that runs, wherever it is switched on. The
 * whole switch, for a share of all organisations, needs one of each system behind it. For single organisations it needs none, and neither does
 * a switch that goes back to what it was before it was killed.
 */
async function requireProofs(tx: Tx, key: string, before: FlagRules | null, after: FlagRules): Promise<void> {
  const all = placesOf(key)
  if (all.length === 0) return
  const opened = opensAll(before, after) ? all : all.filter((place) => after.places?.[place]?.everybody !== undefined && before?.places?.[place]?.everybody === undefined)
  if (opened.length === 0) return
  const proofs = await newestProofs(tx)
  const untried = opened.filter((place) => proofs.get(place)?.codeVersion !== TRY_CODE[place].version)
  if (untried.length > 0) throw new FlagChangeError(`nobody tried ${untried.join(', ')} with a real account as the code is now, so ${key} cannot be on for everybody (docs/specs/connection-tries.md). It can be on for single organisations (--allow-org)`)
}

/** The top-level rule fields that differ. */
export function changedRuleFields(before: FlagRules | null, after: FlagRules): Array<keyof FlagRules> {
  const a = (before ?? {}) as Record<string, unknown>
  const b = after as Record<string, unknown>
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])] as Array<keyof FlagRules>
  return keys.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort()
}

/**
 * Change the rules of `key`: `update` gets the stored rules (null: none) and returns the new ones. Under an advisory
 * lock of the key, in one transaction: the rules, the `feature_flag_changes` row and `admin.flag_changed`. Nothing is
 * written when the rules come out the same. A missing reason or operator is refused before anything is read. SWI-2: so is
 * switching a connection on for everybody that nobody tried with a real account (`requireProofs`).
 */
export async function changeFlag(db: Db, key: string, update: (before: FlagRules | null) => FlagRules, o: FlagChangeOptions): Promise<FlagChangeResult> {
  return db.system('flags', (tx) => changeFlagIn(tx, key, update, o), { name: 'flags.change' })
}

/** The same in a transaction of the caller, which writes something else with it. */
export async function changeFlagIn(tx: Tx, key: string, update: (before: FlagRules | null) => FlagRules, o: FlagChangeOptions): Promise<FlagChangeResult> {
  const def = flagDefinition(key)
  if (!def) throw new FlagChangeError(`unknown flag "${key.slice(0, 100)}"`)
  const reason = o.reason.trim()
  if (!reason) throw new FlagChangeError('a change needs a reason (--reason "<text>")')
  if (reason.length > MAX_REASON) throw new FlagChangeError(`the reason is longer than ${MAX_REASON} characters`)
  const operator = o.operator.trim()
  if (!operator || operator.length > 320) throw new FlagChangeError('a change needs the operator (--operator <email>)')
  const at = (o.now ?? (() => new Date()))()
  await tx.named('flags.lock')`select pg_advisory_xact_lock(hashtextextended(${`feature_flag:${key}`}, 0))`
  const rows = await tx.named('flags.get_for_update')<{ rules: unknown }>`select rules from feature_flags where key = ${key} for update`
  const before = rows[0] ? rulesIn(rows[0].rules) : null
  const parsed = FlagRulesSchema.safeParse(update(before))
  if (!parsed.success) throw new FlagChangeError(`the new rules of ${key} are not valid: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(rules)'}: ${i.message}`).join('; ')}`)
  const after = parsed.data
  const fields = changedRuleFields(before, after)
  if (before && fields.length === 0) return { changed: false, before, after, changeId: null }
  await requireProofs(tx, key, before, after)
  await tx.named('flags.put')`
    insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ ...beyond(rows[0]?.rules), ...after }}::jsonb, ${at}, ${operator})
    on conflict (key) do update set rules = excluded.rules, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
  const changeId = Bun.randomUUIDv7()
  await tx.named('flags.change')`
    insert into feature_flag_changes (id, key, before, after, changed_by, reason, changed_at)
    values (${changeId}, ${key}, ${before as Record<string, unknown> | null}::jsonb, ${after as Record<string, unknown>}::jsonb, ${operator}, ${reason}, ${at})`
  await o.audit.record(
    {
      action: 'admin.flag_changed',
      orgId: null,
      actor: { type: 'operator', id: operator },
      target: { type: 'feature_flag', id: key },
      outcome: 'success',
      details: {
        flag: key,
        change_id: changeId,
        kill_switch: def.killSwitch,
        enabled: after.enabled,
        changed_fields: fields,
        ...(after.percent !== undefined ? { percent: after.percent } : {}),
        deny_orgs: after.denyOrgs?.length ?? 0,
        allow_orgs: after.allowOrgs?.length ?? 0,
        allow_users: after.allowUsers?.length ?? 0,
        ...placesChanged(before, after),
        ...(after.open && { open_everybody: after.open.everybody === true || after.open.environments !== undefined, open_orgs: after.open.orgs?.length ?? 0 }),
        reason: reason.slice(0, 200),
      },
    },
    tx,
  )
  await o.also?.(tx, before, after)
  // Sent on commit: every instance reads the rules again now.
  await tx.named('flags.notify')`select pg_notify(${FLAGS_CHANNEL}, ${key})`
  return { changed: true, before, after, changeId }
}

/** Deletes `feature_flag_changes` rows older than a year (the daily `flags.changes_cleanup` job). Returns how many. */
export async function deleteOldFlagChanges(db: Db, now: Date): Promise<number> {
  const before = new Date(now.getTime() - FLAG_CHANGES_RETENTION_DAYS * 86_400_000)
  const rows = await db.system('flags', (tx) => tx.named('flags.changes_cleanup')<{ n: number }>`
    with gone as (delete from feature_flag_changes where changed_at < ${before} returning 1) select count(*)::int as n from gone`, { name: 'flags.changes_cleanup' })
  return rows[0]?.n ?? 0
}
