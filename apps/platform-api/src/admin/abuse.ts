/**
 * `bun run admin abuse list [--org <slug>] [--since <24h|90m|7d|ISO time>] [--limit <n>]` (OPS-13 step 8): the abuse
 * detector's signals, newest first, across every organisation (the system task `abuse.list`) or one. Each line is the
 * time, the rule, what was done, the organisation's slug, the workspace and the evidence (host names, ports, counts),
 * never command text. Reading writes nothing, so it needs neither `--reason` nor `--operator`.
 */
import type { Db } from '@nexgile/db'
import { orgIdForSlug } from '../beta/allowlist.ts'

export const ABUSE_LIST_DEFAULT_LIMIT = 100
export const ABUSE_LIST_MAX_LIMIT = 1000
/** `--since` as a duration back from now (`24h`) or a time (`2026-11-30T12:00:00Z`). */
export type AbuseSince = { minutes: number } | { at: string }

export interface AbuseListOptions {
  org: string | null
  since: AbuseSince
  limit: number
}

export interface AbuseSignalRow {
  id: string
  createdAt: Date
  orgId: string
  orgSlug: string | null
  workspaceId: string
  rule: string
  action: string
  details: Record<string, unknown>
}

/** No organisation has the slug. */
export class AbuseListOrgNotFound extends Error {
  override readonly name = 'AbuseListOrgNotFound'
}

const UNITS: Record<string, number> = { m: 1, h: 60, d: 1440 }

/** Parse `--since`: `<n>m`, `<n>h` or `<n>d` (up to a year), or an ISO time; null when it is neither. */
export function parseSince(text: string): AbuseSince | null {
  const m = /^(\d{1,6})([mhd])$/.exec(text.trim())
  if (m) {
    const minutes = Number(m[1]) * UNITS[m[2]!]!
    return minutes >= 1 && minutes <= 366 * 1440 ? { minutes } : null
  }
  if (!/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/.test(text.trim())) return null
  const at = new Date(text.trim())
  return Number.isNaN(at.getTime()) ? null : { at: at.toISOString() }
}

export function sinceDate(since: AbuseSince, now: number): Date {
  return 'at' in since ? new Date(since.at) : new Date(now - since.minutes * 60_000)
}

export async function listAbuseSignals(db: Db, options: AbuseListOptions, now: number = Date.now()): Promise<AbuseSignalRow[]> {
  const since = sinceDate(options.since, now)
  return db.system(
    'abuse.list',
    async (tx) => {
      let orgId: string | null = null
      if (options.org !== null) {
        orgId = await orgIdForSlug(tx, options.org)
        if (!orgId) throw new AbuseListOrgNotFound(`no organisation has the slug "${options.org.slice(0, 63)}"`)
      }
      const rows = await tx.named('abuse.list')<{ id: string; created_at: Date; org_id: string; slug: string | null; workspace_id: string; rule: string; action: string; details: Record<string, unknown> }>`
        select a.id, a.created_at, a.org_id, s.slug, a.workspace_id, a.rule, a.action, a.details
        from abuse_signals a
        left join lateral (select slug from org_slugs where org_id = a.org_id and released_at is null limit 1) s on true
        where a.created_at >= ${since} and (${orgId}::uuid is null or a.org_id = ${orgId}::uuid)
        order by a.created_at desc, a.id desc
        limit ${options.limit}`
      return rows.map((r) => ({ id: r.id, createdAt: new Date(r.created_at), orgId: r.org_id, orgSlug: r.slug, workspaceId: r.workspace_id, rule: r.rule, action: r.action, details: r.details }))
    },
    { name: 'abuse.list' },
  )
}

/** `key=value` of a signal's details: numbers, booleans, short strings, and lists joined with commas. */
export function evidence(details: Record<string, unknown>): string {
  const parts: string[] = []
  for (const [key, value] of Object.entries(details)) {
    if (Array.isArray(value)) parts.push(`${key}=${value.slice(0, 10).map(String).join(',')}${value.length > 10 ? ',…' : ''}`)
    else if (typeof value === 'number' || typeof value === 'boolean') parts.push(`${key}=${value}`)
    else if (typeof value === 'string') parts.push(`${key}=${value.slice(0, 80)}`)
  }
  return parts.join(' ')
}

/** One line per signal, newest first, and a closing count. */
export function formatAbuseSignals(rows: readonly AbuseSignalRow[], options: AbuseListOptions, now: number = Date.now()): string[] {
  const since = sinceDate(options.since, now).toISOString()
  if (rows.length === 0) return [`no abuse signals since ${since}${options.org ? ` for ${options.org}` : ''}`]
  const lines = rows.map((r) => [r.createdAt.toISOString(), r.rule, r.action, r.orgSlug ?? r.orgId, r.workspaceId, r.id, evidence(r.details)].join('  '))
  lines.push(`${rows.length} signal${rows.length === 1 ? '' : 's'} since ${since}${rows.length === options.limit ? ` (the newest ${options.limit}; --limit shows more)` : ''}`)
  return lines
}
