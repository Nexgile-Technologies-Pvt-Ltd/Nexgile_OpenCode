/**
 * Code that is probably never used (DBR-8, docs/specs/unused-code.md) without React: the page's address, the form of an import,
 * and the words for what is known of a piece of code. The platform checks every import again.
 */
import {
  UNUSED_CODE_LIMITS,
  UNUSED_CODE_VIEWS,
  USAGE_LIST_KINDS,
  type CheckedUsageList,
  type ImportUsageListBody,
  type UnusedCodeItem,
  type UnusedCodeReason,
  type UnusedCodeView,
  type UsageListFile,
  type UsageListKind,
  type UsageListRefusal,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { codeOf, detailNumber, detailsOf, detailString, reasonOf } from '../../shell/errors'
import { usesProblem } from '../code-uses/model'
import { dayWords, FileGone, type Words } from '../config-tables/model'
import type { SpecsProblem } from '../specs-errors'
import { TABLE_FILE_KEYS } from '../table-file'

const L = UNUSED_CODE_LIMITS
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

// ── the address ──────────────────────────────────────────────────────────────

export interface UnusedSearch {
  /** The connection's id; null: the project's first one. */
  repository: string | null
  /** Null: the first one that holds something. */
  view: UnusedCodeView | null
  /** What is looked for in it. */
  words: string
}
export function unusedSearchOf(search: string): UnusedSearch {
  const q = new URLSearchParams(search)
  const [repository, view] = [q.get('repository'), q.get('view')]
  return { repository: repository && UUID.test(repository) ? repository.toLowerCase() : null, view: UNUSED_CODE_VIEWS.find((v) => v === view) ?? null, words: q.get('q')?.slice(0, L.searchChars) ?? '' }
}

/** What opens without a choice: before the first list nothing is confirmed, so that is where the code is. */
export const firstView = (counts: Readonly<Record<UnusedCodeView, number>>): UnusedCodeView => (counts.probably_unused === 0 && counts.candidate > 0 ? 'candidate' : 'probably_unused')

// ── the period ───────────────────────────────────────────────────────────────

const dayOf = (at: Date) => at.toISOString().slice(0, 10)

/** As the platform counts it: the days from the first to the last, both of them counted, are less than 13 months. */
export function isShortPeriod(from: string, to: string): boolean {
  const [year, month, date] = from.split('-').map(Number) as [number, number, number]
  const whole = new Date(Date.UTC(year, month + L.wholeYearMonths, 0))
  whole.setUTCDate(Math.min(date, whole.getUTCDate()))
  return dayOf(new Date(Date.parse(to) + 24 * 3_600_000)) < dayOf(whole)
}

// ── an import ────────────────────────────────────────────────────────────────

/** What a file chooser offers; what a file really is, the platform finds out. */
export const USAGE_ACCEPT = '.csv,.tsv,.txt,.xlsx,.info,.lcov,.xml,text/csv,text/tab-separated-values,text/xml,application/xml,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export interface ListForm {
  name: string
  /** '' while the person has to say it. */
  kind: UsageListKind | ''
  from: string
  to: string
}
export type ListField = keyof ListForm
export type ListFaults = Partial<Record<ListField, Words>>

export const CALL_KINDS = USAGE_LIST_KINDS.filter((kind) => kind !== 'coverage')

/**
 * The form of a file that was just read: what the file says itself. What the person wrote already stays, but the kind goes with the
 * file. What the file `before` it had filled in is not theirs: it goes with that file.
 */
export function formOfFile(checked: CheckedUsageList, written: ListForm, before: CheckedUsageList | null = null): ListForm {
  const own = (field: 'kind' | 'from' | 'to'): boolean => written[field] !== '' && written[field] !== before?.[field]
  const kind = own('kind') && written.kind !== 'coverage' ? written.kind : ''
  return {
    name: written.name,
    kind: checked.format === 'table' ? (checked.kind ?? kind) : 'coverage',
    from: own('from') ? written.from : (checked.from ?? ''),
    to: own('to') ? written.to : (checked.to ?? ''),
  }
}

/** What is missing or wrong, in the order of the form. `today` where the person is. */
export function listFaults(form: ListForm, today: string): ListFaults {
  const faults: ListFaults = {}
  if (form.name.trim() === '') faults.name = { key: 'specs.unusedCode.import.nameMissing' }
  if (form.kind === '') faults.kind = { key: 'specs.unusedCode.import.kindMissing' }
  if (form.from === '') faults.from = { key: 'specs.unusedCode.import.fromMissing' }
  if (form.to === '') faults.to = { key: 'specs.unusedCode.import.toMissing' }
  else if (form.to > today) faults.to = { key: 'specs.unusedCode.refused.future' }
  else if (form.from !== '' && form.to < form.from) faults.to = { key: 'specs.unusedCode.refused.period' }
  return faults
}

export const listBodyOf = (file: UsageListFile, checked: CheckedUsageList, form: ListForm): ImportUsageListBody => ({
  file,
  ...(checked.sheet === null ? {} : { sheet: checked.sheet }),
  name: form.name.trim(),
  kind: form.kind as UsageListKind,
  from: form.from,
  to: form.to,
})

// ── words ────────────────────────────────────────────────────────────────────

export const LIST_KIND_KEYS: Readonly<Record<UsageListKind, string>> = {
  routes: 'specs.unusedCode.kind.routes',
  programs: 'specs.unusedCode.kind.programs',
  routines: 'specs.unusedCode.kind.routines',
  coverage: 'specs.unusedCode.kind.coverage',
}
export const VIEW_KEYS: Readonly<Record<UnusedCodeView, { name: string; help: string; none: string }>> = {
  probably_unused: { name: 'specs.unusedCode.view.probablyUnused', help: 'specs.unusedCode.view.probablyUnusedHelp', none: 'specs.unusedCode.none.probablyUnused' },
  candidate: { name: 'specs.unusedCode.view.candidate', help: 'specs.unusedCode.view.candidateHelp', none: 'specs.unusedCode.none.candidate' },
  not_seen: { name: 'specs.unusedCode.view.notSeen', help: 'specs.unusedCode.view.notSeenHelp', none: 'specs.unusedCode.none.notSeen' },
  used: { name: 'specs.unusedCode.view.used', help: 'specs.unusedCode.view.usedHelp', none: 'specs.unusedCode.none.used' },
  kept: { name: 'specs.unusedCode.view.kept', help: 'specs.unusedCode.view.keptHelp', none: 'specs.unusedCode.none.kept' },
}
const WHY_KEYS: Readonly<Record<UnusedCodeReason, string>> = {
  nothing_uses: 'specs.unusedCode.why.nothingUses',
  open_unused: 'specs.unusedCode.why.openUnused',
  only_unused: 'specs.unusedCode.why.onlyUnused',
  only_tests: 'specs.unusedCode.why.onlyTests',
  file_alone: 'specs.unusedCode.why.fileAlone',
  never_sent: 'specs.unusedCode.why.neverSent',
  started_outside: 'specs.unusedCode.why.startedOutside',
}

/** What is known of a piece of code, a sentence each: why nothing in the code uses it, and what the lists say. */
export function knownWords({ why, by, seen, notSeen }: Pick<UnusedCodeItem, 'why' | 'by' | 'seen' | 'notSeen'>): Words[] {
  const words: Words[] = []
  if (why) words.push(why === 'only_unused' && by === null ? { key: 'specs.unusedCode.why.onlyUnusedUnnamed' } : { key: WHY_KEYS[why], ...(by === null ? {} : { values: { name: by } }) })
  if (seen) words.push({ key: 'specs.unusedCode.said.seen', values: { count: seen.calls, calls: formatNumber(seen.calls), list: seen.list } })
  if (notSeen) words.push({ key: notSeen.short ? 'specs.unusedCode.said.notSeenShort' : 'specs.unusedCode.said.notSeen', values: { from: dayWords(notSeen.from), to: dayWords(notSeen.to), months: L.wholeYearMonths } })
  return words
}

const REFUSED: Readonly<Record<UsageListRefusal, string>> = {
  unreadable: 'specs.unusedCode.refused.unreadable',
  old_excel: 'specs.unusedCode.refused.oldExcel',
  locked: TABLE_FILE_KEYS.locked,
  no_sheet: 'specs.unusedCode.refused.noSheet',
  empty: 'specs.tableFile.empty',
  too_large: 'specs.unusedCode.refused.tooLarge',
  too_many_names: 'specs.unusedCode.refused.tooManyNames',
  no_name: 'specs.unusedCode.refused.noName',
  no_calls: 'specs.unusedCode.refused.noCalls',
  calls_unread: 'specs.unusedCode.refused.callsUnread',
  other_kind: 'specs.unusedCode.refused.otherKind',
  period: 'specs.unusedCode.refused.period',
  future: 'specs.unusedCode.refused.future',
}
export const tooLarge = (): SpecsProblem => ({ key: REFUSED.too_large, values: { megabytes: formatNumber(L.fileBytes / 1024 / 1024) } })

/** The words for a file or an import that was refused, and for everything else that can stand in the way. */
export function unusedProblem(error: unknown): SpecsProblem {
  if (error instanceof FileGone) return { key: 'specs.project.errors.fileGone' }
  const code = codeOf(error)
  if (code === 'usage_list_refused') {
    const reason = detailString(error, 'reason')
    const rows = detailsOf(error).rows
    return {
      key: reason && Object.hasOwn(REFUSED, reason) ? REFUSED[reason as UsageListRefusal] : 'specs.unusedCode.errors.refused',
      values: { count: formatNumber(detailNumber(error, 'count') ?? 0), max: formatNumber(detailNumber(error, 'max') ?? 0), rows: Array.isArray(rows) ? rows.map((row) => formatNumber(Number(row))).join(', ') : '', megabytes: formatNumber(L.fileBytes / 1024 / 1024) },
    }
  }
  if (code === 'payload_too_large') return tooLarge()
  if (code === 'limit_reached') return detailString(error, 'limit') === 'unused_code_kept' ? { key: 'specs.unusedCode.errors.keptLimit', values: { max: formatNumber(detailNumber(error, 'max') ?? L.kept) } } : { key: 'specs.unusedCode.errors.listLimit', values: { max: formatNumber(detailNumber(error, 'max') ?? L.lists) } }
  if (code === 'feature_disabled' && detailString(error, 'flag') === 'specs.unused_code') return { key: 'specs.unusedCode.off' }
  if (reasonOf(error) === 'repository_not_read') return { key: 'specs.unusedCode.machine.notRead' }
  return usesProblem(error)
}
