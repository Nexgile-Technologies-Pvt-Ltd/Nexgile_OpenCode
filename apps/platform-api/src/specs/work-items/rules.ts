/**
 * The pure rules of work items (SPC-10 step 6): which statuses a program may set, what Blocked needs, which fields a
 * change touches, how history values are recorded, and the colour a new label gets. No database here; the service
 * (service.ts) and its tests call them.
 *
 * Agents, automations, MCP clients and API tokens (every source but `person`) may set In progress, In review and
 * Blocked, and move a Blocked item back to In progress. Done needs a merged pull request linked to the item; Canceled,
 * Backlog and Ready are for people only (403 `needs_person`). Blocked needs a reason from everyone
 * (422 `blocked_reason_required`): an agent that cannot go on says why, and a person clears it in one click.
 */
import { WORK_ITEM_LIMITS, type WorkItemField, type WorkItemStatus } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { SpecsSource } from '../authz.ts'

/** The statuses a program may move an item to (Done only with a merged pull request). */
export const PROGRAM_STATUSES: readonly WorkItemStatus[] = ['in_progress', 'in_review', 'blocked']

/** Statuses that count as open work (member removal unassigns these). */
export const OPEN_STATUSES: readonly WorkItemStatus[] = ['backlog', 'ready', 'blocked', 'in_progress', 'in_review']

export const isProgram = (source: SpecsSource): boolean => source !== 'person'

/**
 * Why a status change is refused, or null when it is allowed: 403 `needs_person` for a program asking for what only a
 * person may set, 422 `blocked_reason_required` for Blocked without a reason.
 */
export function statusRefusal(input: { source: SpecsSource; from: WorkItemStatus; to: WorkItemStatus; blockedReason: string | null; hasMergedPullRequest: boolean }): ApiError | null {
  const { source, from, to } = input
  if (from === to) return null
  if (isProgram(source)) {
    const allowed = PROGRAM_STATUSES.includes(to) || (to === 'done' && input.hasMergedPullRequest)
    if (!allowed) {
      const why = to === 'done' ? 'Done needs a merged pull request linked to the item, or a person.' : 'Only a person can set this status.'
      return new ApiError('needs_person', why, { details: { status: to } })
    }
  }
  if (to === 'blocked' && !input.blockedReason?.trim()) return new ApiError('blocked_reason_required')
  return null
}

/** A section's history value: the field is recorded, its text is not (descriptions are customer content). */
const TEXT_FIELDS: ReadonlySet<WorkItemField> = new Set(['purpose', 'acceptance', 'outOfScope'])

/** A section of the description, whose earlier text is kept beside the history (`old_words`) and never sent with it. */
export const isSection = (field: WorkItemField): boolean => TEXT_FIELDS.has(field)

/** What a history event keeps of a value (null for description sections; long text cut to 2,000 characters). */
export function historyValue(field: WorkItemField, value: unknown): unknown {
  if (TEXT_FIELDS.has(field)) return null
  if (value === undefined) return null
  return typeof value === 'string' ? historyText(value) : value
}

/** The first 2,000 characters of a long text, and never half of an emoji. */
export const historyText = (text: string): string => (text.length > 2000 ? `${text.slice(0, 2000).toWellFormed().replace(/\uFFFD$/, '')}…` : text)

const bytes = (text: string) => Buffer.byteLength(text)

/**
 * A section that the platform wrote itself, from a request, a theme or a finding, in the room that a section has: what is too long ends with "…". What
 * a person or a program sends for it is refused by the route's schema before.
 */
export function sectionThatFits(text: string): string {
  if (bytes(text) <= WORK_ITEM_LIMITS.sectionBytes) return text
  const start = Buffer.from(text).subarray(0, WORK_ITEM_LIMITS.sectionBytes - bytes('…')).toString()
  // the last character may have lost some of its bytes
  return `${start.replace(/\uFFFD+$/, '').trimEnd()}…`
}

export const isTooLongForSection = (text: string | null | undefined): boolean => Boolean(text) && bytes(text as string) > WORK_ITEM_LIMITS.sectionBytes
/** WLK-6: what is wrong with these lines of a Done when together, in words that follow its name; null: nothing. */
export function tooMuchDoneWhen(lines: readonly string[]): string | null {
  if (lines.length > WORK_ITEM_LIMITS.acceptanceLines) return `would have more than ${WORK_ITEM_LIMITS.acceptanceLines} lines`
  return isTooLongForSection(lines.join('\n')) ? `would be longer than ${WORK_ITEM_LIMITS.sectionBytes} bytes` : null
}
/** Of these lines, by their place, those that a Done when has not yet: small and large letters, spaces and a full stop make no other line. */
export function newDoneWhen(there: readonly string[], lines: readonly string[]): number[] {
  const same = (line: string) => line.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').replace(/[.\s]+$/, '')
  const known = new Set(there.map(same))
  return lines.flatMap((line, n) => {
    const words = same(line)
    if (known.has(words)) return []
    known.add(words)
    return [n]
  })
}

/** Equal as stored: arrays element by element, everything else by value. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i]))
  return (a ?? null) === (b ?? null)
}

/** Label colours, in the order new labels of a project take them. */
export const LABEL_COLOURS = ['#2563eb', '#16a34a', '#dc2626', '#9333ea', '#ea580c', '#0891b2', '#ca8a04', '#db2777', '#4b5563', '#65a30d', '#7c3aed', '#0d9488'] as const

/** The colour of a project's `n`th label (0-based). */
export function labelColour(n: number): string {
  return LABEL_COLOURS[((n % LABEL_COLOURS.length) + LABEL_COLOURS.length) % LABEL_COLOURS.length] as string
}

/** Length in characters as PostgreSQL's `length()` counts them. */
export const chars = (text: string): number => [...text].length

/** The limits a service context may lower (tests); the defaults are SPC-10's. */
export interface WorkItemLimits {
  itemsPerProject: number
  dependenciesPerItem: number
  linksPerItem: number
  labelsPerProject: number
}

export const DEFAULT_WORK_ITEM_LIMITS: WorkItemLimits = Object.freeze({
  itemsPerProject: WORK_ITEM_LIMITS.itemsPerProject,
  dependenciesPerItem: WORK_ITEM_LIMITS.dependenciesPerItem,
  linksPerItem: WORK_ITEM_LIMITS.linksPerItem,
  labelsPerProject: WORK_ITEM_LIMITS.labelsPerProject,
})

/** `limit_reached` names: `details.limit`. */
export type WorkItemLimitName = 'work_items_per_project' | 'dependencies_per_item' | 'links_per_item' | 'external_links_per_item' | 'context_links_per_item' | 'labels_per_project' | 'rows_per_export'

/** A Postgres text[] literal of ids already checked against `RequirementId` (letters, digits, `.`, `_`, `:` and `-`). */
export function textArray(values: readonly string[]): string {
  for (const v of values) if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/.test(v)) throw new TypeError('work_items: not a criterion id')
  return `{${values.map((v) => `"${v}"`).join(',')}}`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A Postgres uuid[] literal (Bun binds a JS array as comma text). */
export function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('work_items: not an id')
  return `{${ids.join(',')}}`
}

export const isUuid = (value: string): boolean => UUID.test(value)
