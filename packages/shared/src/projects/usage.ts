/**
 * A project's usage and cost limit (PRJ-10, issue #212).
 *
 * - **Spend** is the sum of the project's sessions' cost (`tokenUsage.costUsd`, the same
 *   number each session shows), so the Usage section and the limit always agree with the
 *   sessions themselves.
 * - **By model and by day** come from the project's usage ledger,
 *   `projects/{slug}/usage.jsonl`: one line per finished turn of a session in the project
 *   (its cost, tokens and model). Spend from before the ledger existed is counted in the
 *   total and by session, and reported as not broken down.
 * - **Cost limit** (`ProjectConfig.costLimitUsd`): once the spend reaches it, no new turn
 *   starts in the project's sessions and its scheduled tasks do not run, each with a
 *   message saying why; a turn already running finishes. Raising or removing the limit
 *   lets work go on. As in the Coding Agent, spend is read after each turn, so the turn
 *   that reaches the limit can take the spend past it.
 *
 * Pure and browser-safe (subpath `@nexgile/shared/projects/usage`); the ledger's reads and
 * writes are in `usage-ledger.ts`.
 */

/** The highest cost limit the Usage section accepts, in US dollars. */
export const PROJECT_COST_LIMIT_MAX_USD = 1_000_000

/** One finished turn of a session in the project, as the ledger records it. */
export interface ProjectUsageRecord {
  /** When the turn finished (ms). */
  ts: number
  sessionId: string
  /** The session's name at the time, for a session deleted since. */
  sessionName?: string
  /** The model the turn was sent to, when known. */
  model?: string
  /** What the turn added to the session's cost. */
  costUsd: number
  inputTokens: number
  outputTokens: number
}

/** A session of the project, as the summary needs it. */
export interface ProjectUsageSession {
  id: string
  name?: string
  costUsd: number
  outputTokens: number
  isArchived?: boolean
}

export interface ProjectUsageRow {
  /** Session id, model id ('' when not recorded), or day (YYYY-MM-DD, local time). */
  key: string
  /** Session name, for the by-session rows. */
  label?: string
  costUsd: number
  inputTokens: number
  outputTokens: number
  /** Turns counted (ledger rows only). */
  turns: number
}

export interface ProjectUsageSummary {
  /** The project's spend: the sum of its sessions' cost. */
  spentUsd: number
  /** The limit, when one is set. */
  limitUsd?: number
  /** Spend reaches the limit: new turns and scheduled runs are refused. */
  reached: boolean
  /** Tokens and turns from the ledger. */
  inputTokens: number
  outputTokens: number
  turns: number
  /** The earliest ledger record (ms), when there is one. */
  since?: number
  /** Sessions that used a model, the most expensive first. */
  bySession: ProjectUsageRow[]
  /** Ledger spend per model, the most expensive first. */
  byModel: ProjectUsageRow[]
  /** Ledger spend per day, newest first. */
  byDay: ProjectUsageRow[]
  /** Spend counted in the total that the ledger does not break down (from before it existed). */
  notBrokenDownUsd: number
}

/** The day of a time, YYYY-MM-DD in local time. */
export function usageDay(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Spend reaches the limit (no limit = never). */
export function isCostLimitReached(spentUsd: number, limitUsd: number | undefined | null): boolean {
  return typeof limitUsd === 'number' && limitUsd > 0 && spentUsd >= limitUsd
}

/** Why a cost limit cannot be saved, or null when it can (null/undefined = no limit). */
export function costLimitProblem(value: unknown): 'not-a-number' | 'not-positive' | 'too-high' | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'not-a-number'
  if (value <= 0) return 'not-positive'
  if (value > PROJECT_COST_LIMIT_MAX_USD) return 'too-high'
  return null
}

/** Throws when a cost limit cannot be saved (the storage layer's check). */
export function assertValidCostLimit(value: unknown): void {
  const problem = costLimitProblem(value)
  if (problem === 'too-high') throw new Error(`The cost limit can be at most ${formatUsd(PROJECT_COST_LIMIT_MAX_USD)}.`)
  if (problem) throw new Error('Enter an amount of dollars above 0, such as 25.')
}

/** US dollars as the Usage section and the refusals write them: cents, or 4 places below a cent. */
export function formatUsd(usd: number): string {
  const places = usd > 0 && usd < 0.01 ? 4 : 2
  return `$${usd.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places })}`
}

/** The message a refused turn or scheduled run shows. */
export function costLimitRefusal(projectName: string, spentUsd: number, limitUsd: number): string {
  return `The workstream "${projectName}" has reached its ${formatUsd(limitUsd)} cost limit (${formatUsd(spentUsd)} spent), ` +
    'so no new turn or scheduled task runs in it. Raise or remove the limit in the workstream\'s Settings → Usage to go on.'
}

function addTo(rows: Map<string, ProjectUsageRow>, key: string, r: ProjectUsageRecord, label?: string): void {
  const row = rows.get(key) ?? { key, ...(label ? { label } : {}), costUsd: 0, inputTokens: 0, outputTokens: 0, turns: 0 }
  row.costUsd += r.costUsd
  row.inputTokens += r.inputTokens
  row.outputTokens += r.outputTokens
  row.turns += 1
  rows.set(key, row)
}

const usedTokens = (row: { inputTokens: number; outputTokens: number } | undefined): boolean => !!row && row.inputTokens + row.outputTokens > 0

/**
 * Whether what was used has no known price: tokens, and a cost of nothing. A model at an address of one's own (an
 * OpenAI-compatible one, a gateway) is in no price list. "$0.00" would read as free, and no cost limit can stop it.
 */
export function hasNoPrice(row: { costUsd: number; inputTokens: number; outputTokens: number }): boolean {
  return row.costUsd === 0 && usedTokens(row)
}

/** The Usage section's numbers, from the project's sessions and its ledger. */
export function summarizeProjectUsage(input: {
  sessions: readonly ProjectUsageSession[]
  records: readonly ProjectUsageRecord[]
  limitUsd?: number | null
}): ProjectUsageSummary {
  const { sessions, records } = input
  const limitUsd = typeof input.limitUsd === 'number' && input.limitUsd > 0 ? input.limitUsd : undefined
  const spentUsd = sessions.reduce((sum, s) => sum + (Number.isFinite(s.costUsd) ? s.costUsd : 0), 0)

  // Tokens per session from the ledger (sessions themselves keep output tokens only).
  const ledgerBySession = new Map<string, ProjectUsageRow>()
  const byModel = new Map<string, ProjectUsageRow>()
  const byDay = new Map<string, ProjectUsageRow>()
  let inputTokens = 0
  let outputTokens = 0
  let ledgerUsd = 0
  let since: number | undefined
  for (const r of records) {
    addTo(ledgerBySession, r.sessionId, r, r.sessionName)
    addTo(byModel, r.model ?? '', r)
    addTo(byDay, usageDay(r.ts), r)
    inputTokens += r.inputTokens
    outputTokens += r.outputTokens
    ledgerUsd += r.costUsd
    since = since === undefined ? r.ts : Math.min(since, r.ts)
  }

  const bySession: ProjectUsageRow[] = sessions
    .filter(s => s.costUsd > 0 || usedTokens(ledgerBySession.get(s.id)))
    .map(s => {
      const ledger = ledgerBySession.get(s.id)
      return {
        key: s.id,
        label: s.name ?? ledger?.label,
        costUsd: s.costUsd,
        inputTokens: ledger?.inputTokens ?? 0,
        outputTokens: Math.max(s.outputTokens, ledger?.outputTokens ?? 0),
        turns: ledger?.turns ?? 0,
      }
    })
    .sort((a, b) => b.costUsd - a.costUsd)

  const byCost = (a: ProjectUsageRow, b: ProjectUsageRow) => b.costUsd - a.costUsd
  return {
    spentUsd,
    ...(limitUsd !== undefined ? { limitUsd } : {}),
    reached: isCostLimitReached(spentUsd, limitUsd),
    inputTokens,
    outputTokens,
    turns: records.length,
    ...(since !== undefined ? { since } : {}),
    bySession,
    byModel: [...byModel.values()].sort(byCost),
    byDay: [...byDay.values()].sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0)),
    // Half a cent of rounding between the two counts is not worth a line.
    notBrokenDownUsd: spentUsd - ledgerUsd > 0.005 ? spentUsd - ledgerUsd : 0,
  }
}
