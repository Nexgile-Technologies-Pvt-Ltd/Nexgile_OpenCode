/**
 * The page of environments (MCH-3, docs/cloud/environments.md), apart from React so that it can be tested alone: what the table says of each
 * environment, the rows of a build with their times, what was understood of its files, and the words of a refusal.
 */
import {
  ENVIRONMENT_BUILD_PHASES, environmentName, isActiveBuild,
  type EnvironmentComparison, type EnvironmentBuildCause, type EnvironmentBuildDetails, type EnvironmentBuildFailure, type EnvironmentBuildView, type EnvironmentReading, type EnvironmentView,
} from '@nexgile/platform-client'
import { dateTimeFormat, formatList, numberFormat, relativeTimeFormat, relativeTimeTo, startSentence } from '../../format'
import { codeOf, detailNumber, detailsOf, detailString, reasonOf } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { formatDuration } from '../usage-format'

export { environmentName }

/** The environment that the address names. */
export const SHOW_ENVIRONMENT = 'environment'
/** And which of its versions; without it the newest one is shown. */
export const SHOW_VERSION = 'version'

export const versionIn = (text: string | null): number | null => (text !== null && /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null)

/** How often the page reads again: a build that runs moves on every few seconds. */
export const ACTIVE_REFRESH_MS = 3_000
export const IDLE_REFRESH_MS = 30_000

type Said = { key: string; values?: Record<string, string | number> }

/** The last part of `owner/name`, which is what people call it. */
const shortRepository = (fullName: string): string => fullName.split('/').at(-1) || fullName

/** The whole names below it, unless they say the same. */
export const repositoriesLine = (e: Pick<EnvironmentView, 'repositories' | 'folder'>): string => e.repositories.map(r => r.fullName).join(', ') + (e.folder ? ` · ${e.folder}` : '')

export type Tone = 'good' | 'bad' | 'busy' | 'quiet'
/** The colours of a pill. */
export const TONES: Record<Tone, string> = {
  good: 'bg-success-tint text-success',
  bad: 'bg-destructive-tint text-destructive',
  busy: 'bg-info-tint text-info',
  quiet: 'bg-fill-selected text-secondary',
}

/** The state in a few words, as the table's pill says it. */
export function stateOf(e: Pick<EnvironmentView, 'latest' | 'used' | 'repositories'>): Said & { tone: Tone } {
  const { latest, used } = e
  if (latest && isActiveBuild(latest.state)) return { tone: 'busy', ...activeWords(latest) }
  if (e.repositories.some(r => r.removed)) return { tone: 'bad', key: 'web.settings.environments.state.removed' }
  if (!latest) return { tone: 'quiet', key: 'web.settings.environments.state.none' }
  if (latest.state === 'good') return { tone: 'good', key: 'web.settings.environments.state.good' }
  const failed = latest.state === 'failed'
  const values = { number: latest.number, ...(used ? { used: used.number } : {}) }
  const key = `web.settings.environments.state.${failed ? 'failed' : 'stopped'}${used ? 'Stays' : ''}`
  return { tone: failed ? 'bad' : 'quiet', key, values }
}

/** What a build does now. */
export function activeWords(b: Pick<EnvironmentBuildView, 'state' | 'stopping' | 'waitsFor' | 'phase' | 'progress'>): Said {
  if (b.stopping) return { key: 'web.settings.environments.state.stopping' }
  if (b.state === 'waiting') return { key: b.waitsFor === 'host' ? 'web.settings.environments.state.waitsForHost' : 'web.settings.environments.state.waiting' }
  if (b.state === 'starting') return { key: 'web.settings.environments.state.starting' }
  if (b.state === 'copying') return { key: 'web.settings.environments.state.copying' }
  if (b.phase === 'searching' || b.phase === 'sealing') return { key: 'web.settings.environments.state.searching' }
  if (b.progress && b.progress.step > 0) return { key: 'web.settings.environments.state.step', values: { step: b.progress.step, of: b.progress.of } }
  return { key: 'web.settings.environments.state.building' }
}

/** "3 min, 12 sec" in the person's language; from an hour on without the seconds. */
export function tookText(seconds: number, locale: string): string {
  const whole = Math.max(0, Math.round(seconds))
  if (whole < 60 || whole >= 3_600) return whole === 0 ? unit(0, 'second', locale) : formatDuration(whole, locale)
  const rest = whole % 60
  return rest === 0 ? unit(whole / 60, 'minute', locale) : `${unit(Math.floor(whole / 60), 'minute', locale)} ${unit(rest, 'second', locale)}`
}
const unit = (value: number, name: string, locale: string): string => numberFormat(locale, { style: 'unit', unit: name, unitDisplay: 'short', maximumFractionDigits: 0 }).format(value)

/** The table's "Took": how long the newest build was, or at which step it ended. */
export function tookOf(e: Pick<EnvironmentView, 'latest' | 'used'>): { seconds: number } | { step: number } | null {
  const { latest, used } = e
  if (!latest || isActiveBuild(latest.state)) return null
  if (latest.state === 'failed') return latest.progress && latest.progress.step > 0 ? { step: latest.progress.step } : null
  const of = latest.state === 'good' ? latest : used
  return of && of.seconds !== null ? { seconds: of.seconds } : null
}

/** "1:52", "1:02:03": times below each other are compared at a glance. */
export function clock(ms: number): string {
  const whole = Math.max(0, Math.round(ms / 1000))
  const [hours, minutes, seconds] = [Math.floor(whole / 3_600), Math.floor((whole % 3_600) / 60), whole % 60]
  const two = (n: number) => String(n).padStart(2, '0')
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`
}

/** "Today, 2:10", "Yesterday, 2:10", then "3 days ago". The days are those of the calendar. */
export function builtText(iso: string, now: number, locale: string, timeZone?: string): string {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return ''
  const zone = timeZone ? { timeZone } : {}
  const day = (time: number) => dateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...zone }).format(time)
  const back = Math.round((Date.parse(day(now)) - Date.parse(day(at))) / 86_400_000)
  if (back > 1 || back < 0) return startSentence(relativeTimeTo(at, now, locale), locale)
  return `${startSentence(relativeTimeFormat(locale).format(back === 0 ? 0 : -1, 'day'), locale)}, ${dateTimeFormat(locale, { timeStyle: 'short', ...zone }).format(at)}`
}

/** Why a build ran, for the list of versions and the line below its title. */
export function causeWords(b: Pick<EnvironmentBuildView, 'cause' | 'causePath' | 'askedBy'>): Said {
  if (b.cause === 'person') return b.askedBy?.displayName ? { key: 'web.settings.environments.cause.person', values: { name: b.askedBy.displayName } } : { key: 'web.settings.environments.cause.somebody' }
  if (b.causePath && (b.cause === 'lock_file' || b.cause === 'watched' || b.cause === 'description')) return { key: 'web.settings.environments.cause.file', values: { path: b.causePath.split('/').at(-1)! } }
  return { key: CAUSE_KEYS[b.cause] }
}
const CAUSE_KEYS: Readonly<Record<Exclude<EnvironmentBuildCause, 'person'>, string>> = {
  added: 'web.settings.environments.cause.added',
  nightly: 'web.settings.environments.cause.nightly',
  description: 'web.settings.environments.cause.description',
  lock_file: 'web.settings.environments.cause.lockFile',
  watched: 'web.settings.environments.cause.watched',
  pushed: 'web.settings.environments.cause.pushed',
  retry: 'web.settings.environments.cause.retry',
}

export type RowState = 'done' | 'running' | 'waiting' | 'failed' | 'notReached'
export type RowKind = 'machine' | 'clone' | 'read' | 'step' | 'check' | 'search' | 'copy'
export interface BuildRow {
  key: string
  kind: RowKind
  state: RowState
  /** What it runs; only of a step and the check. */
  label?: string
  /** Where it runs, when that is not the first repository's described folder. */
  place?: string
  ms: number | null
  exitCode?: number
  /** Which step it is, for its lines in the log. */
  step?: number
}

/** Which of the rows a failure belongs to. The steps say theirs themselves. */
const FAILED_AT: Partial<Record<EnvironmentBuildFailure, RowKind>> = {
  machine: 'machine', limit: 'machine', own_machines_only: 'machine', old_image: 'machine', repository: 'clone', description: 'read', secret_missing: 'read', secret_too_short: 'read',
  secret_on_disk: 'search', search_failed: 'search', copy: 'copy',
}
type Phase = (typeof ENVIRONMENT_BUILD_PHASES)[number]
const PHASE_ROWS: Readonly<Record<Phase, RowKind>> = { cloning: 'clone', reading: 'read', steps: 'step', check: 'check', searching: 'search', sealing: 'search' }

/**
 * What a build does, one row after the other, each with its time. Reading the files and copying the disk take no time worth a row: they show while
 * they run, and when the build ended with them.
 */
export function buildRows(build: EnvironmentBuildView, details: EnvironmentBuildDetails): BuildRow[] {
  const { times, steps } = details
  const isOver = !isActiveBuild(build.state)
  const phaseAt = build.phase ? ENVIRONMENT_BUILD_PHASES.indexOf(build.phase) : -1
  const isPast = (phase: Phase) => build.state === 'good' || build.state === 'copying' || (isOver ? times[phase] !== undefined : phaseAt > ENVIRONMENT_BUILD_PHASES.indexOf(phase))
  const brokenStep = steps.findIndex(s => s.state === 'failed' || s.state === 'timeout')
  const failedAt = build.state !== 'failed' || !build.failure || brokenStep >= 0 ? null : FAILED_AT[build.failure] ?? lastPhaseRow(details)
  const state = (kind: RowKind, phase: Phase | null, isDone: boolean, isRunning: boolean): RowState => {
    if (failedAt === kind) return 'failed'
    if (isOver && phase !== null && brokenStep >= 0 && ENVIRONMENT_BUILD_PHASES.indexOf(phase) > ENVIRONMENT_BUILD_PHASES.indexOf('check')) return 'notReached'
    if (isDone) return 'done'
    return isRunning ? 'running' : isOver ? 'notReached' : 'waiting'
  }
  const machineCame = details.machineMs !== null || build.state === 'good' || build.state === 'copying' || times.cloning !== undefined
  const searched = times.searching === undefined && times.sealing === undefined ? null : (times.searching ?? 0) + (times.sealing ?? 0)
  const rows: BuildRow[] = [
    { key: 'machine', kind: 'machine', state: state('machine', null, machineCame, build.state === 'starting'), ms: details.machineMs },
    { key: 'clone', kind: 'clone', state: state('clone', 'cloning', isPast('cloning'), build.phase === 'cloning'), ms: times.cloning ?? null },
  ]
  const read = state('read', 'reading', isPast('reading'), build.phase === 'reading')
  if (read === 'failed' || read === 'running') rows.push({ key: 'read', kind: 'read', state: read, ms: null })
  const first = steps[0]
  steps.forEach((s, i) => rows.push({
    key: `step-${i}`, kind: s.kind, label: s.label, step: i, ms: s.ms ?? null, ...(s.exitCode === undefined ? {} : { exitCode: s.exitCode }),
    ...(first && s.repository !== first.repository ? { place: shortRepository(s.repository) + (s.folder ? `/${s.folder}` : '') } : first && s.folder !== first.folder && s.folder ? { place: s.folder } : {}),
    state: s.state === 'done' ? 'done' : s.state === 'failed' || s.state === 'timeout' ? 'failed' : s.state === 'running' && !isOver ? 'running' : isOver ? 'notReached' : 'waiting',
  }))
  rows.push({ key: 'search', kind: 'search', state: state('search', 'searching', build.state === 'good' || build.state === 'copying', build.phase === 'searching' || build.phase === 'sealing'), ms: searched })
  const copy = state('copy', null, build.state === 'good', build.state === 'copying')
  if (copy === 'failed' || copy === 'running') rows.push({ key: 'copy', kind: 'copy', state: copy, ms: null })
  return rows
}

/** Where a build was when it ended with something that can come anywhere, such as a full disk: the last phase that took time. */
function lastPhaseRow({ times, steps }: EnvironmentBuildDetails): RowKind {
  const last = ENVIRONMENT_BUILD_PHASES.findLast(phase => times[phase] !== undefined)
  if (!last) return 'machine'
  const row = PHASE_ROWS[last]
  // a phase of the steps without a step that broke: there was none, or its state was lost
  return row === 'step' || row === 'check' ? (steps.length > 0 ? 'search' : 'read') : row
}

/** The first line of a command of many lines; the rest is in the title. */
export function firstLine(label: string): string {
  const [line = '', ...rest] = label.trim().split('\n')
  return rest.length > 0 ? `${line} …` : line
}

/** The words of a failure by its code. What the machine said about it stands below. */
export const failureKey = (failure: EnvironmentBuildFailure): string => `web.settings.environments.failure.${failure}`

/** What was not understood and what is not used, each field once, in the order of the files. */
export function notesOf(reading: Pick<EnvironmentReading, 'notes'>): { notUnderstood: string[]; notUsed: Array<{ field: string; file: string; code: string | null; detail: string | null }> } {
  const seen = new Set<string>()
  const notUsed: Array<{ field: string; file: string; code: string | null; detail: string | null }> = []
  for (const n of reading.notes) {
    if (n.state !== 'not_used' || seen.has(`${n.file} ${n.field}`)) continue
    seen.add(`${n.file} ${n.field}`)
    notUsed.push({ field: n.field, file: n.file, code: n.code ?? null, detail: n.detail ?? null })
  }
  return { notUnderstood: [...new Set(reading.notes.filter(n => n.state === 'not_understood').map(n => n.field))], notUsed }
}
export const NOTE_CODES = ['our_image', 'each_start', 'not_a_person', 'one_machine', 'editor', 'there_already', 'needs_name'] as const
export const noteKey = (code: string | null): string => `web.settings.environments.note.${(NOTE_CODES as readonly (string | null)[]).includes(code) ? code : 'other'}`

/** What the files gave to every command: "3 variables, 1 secret": names, never a value. */
export function givesOf(reading: EnvironmentReading, locale: string): Array<{ key: string; text: string }> {
  const list = (items: readonly string[]) => formatList(items, { locale })
  return [
    { key: 'packages', items: [...reading.packages, ...reading.features] },
    { key: 'variables', items: reading.variables },
    { key: 'secrets', items: reading.secrets },
    { key: 'ports', items: reading.ports.map(p => (p.label ? `${p.port} (${p.label})` : String(p.port))) },
  ].filter(one => one.items.length > 0).map(one => ({ key: one.key, text: list(one.items) }))
}

/** Which of the answers' environments shows: the one of the address, else the first of the list. */
export const chosenOf = (items: readonly EnvironmentView[], asked: string | null): EnvironmentView | null => items.find(e => e.id === asked) ?? items[0] ?? null

/** So many rows of the table at first, and so many more at each press: what is chosen stands below it. Fewer have no search either. */
export const LISTED_AT_FIRST = 10
export const LISTED_MORE = 25

/** The rows of the table: the first ones and the chosen one; all of them while somebody searches, which the table does itself. */
export const listedOf = (items: readonly EnvironmentView[], shown: number, chosen: EnvironmentView | null, isSearching: boolean): readonly EnvironmentView[] =>
  isSearching || items.length <= shown ? items : items.filter((e, index) => index < shown || e.id === chosen?.id)

/** Whether this environment is meant by what somebody typed: its name, its repositories or its folder. */
export const isFound = (e: EnvironmentView, text: string): boolean => {
  const all = `${environmentName(e)}\n${repositoriesLine(e)}`.toLowerCase()
  return text.toLowerCase().split(/\s+/).every(word => all.includes(word))
}

export interface EnvironmentProblemWords extends SettingsProblem {
  /** What is wrong in the description, line by line, as the platform read it. */
  lines?: string[]
  /** Somebody added it already: this one. */
  there?: string
}

const REASONS: Readonly<Record<string, string>> = {
  not_supported: 'web.settings.environments.notSupported',
  repository_removed: 'web.settings.environments.problem.repositoryRemoved',
  exists: 'web.settings.environments.problem.exists',
  too_many: 'web.settings.environments.problem.tooMany',
  already_building: 'web.settings.environments.problem.alreadyBuilding',
  not_building: 'web.settings.environments.problem.notBuilding',
  described_by_repository: 'web.settings.environments.problem.describedByRepository',
  not_good: 'web.settings.environments.problem.notGood',
  copy_gone: 'web.settings.environments.problem.copyGone',
  no_build: 'web.settings.environments.problem.noBuild',
  still_building: 'web.settings.environments.problem.stillBuilding',
}
const NUMBERED: ReadonlySet<string> = new Set(['not_good', 'copy_gone', 'no_build', 'still_building'])

/** The words of a refusal of the routes of environments. */
export function environmentProblem(error: unknown): EnvironmentProblemWords {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REASONS, reason)) {
    const there = detailString(error, 'environmentId')
    return { key: REASONS[reason]!, ...(reason === 'too_many' ? { values: { count: detailNumber(error, 'max') ?? 0 } } : {}), ...(NUMBERED.has(reason) ? { values: { number: detailNumber(error, 'number') ?? 0 } } : {}), ...(there ? { there } : {}) }
  }
  if (codeOf(error) === 'version_conflict') return { key: 'web.settings.environments.problem.changedMeanwhile' }
  const problem = settingsProblem(error)
  if (codeOf(error) !== 'validation_failed') return problem
  const lines = issuesOf(error).filter(issue => issue.path.startsWith('body.description') || issue.path === 'description').map(issue => issue.message)
  return lines.length > 0 ? { key: 'web.settings.environments.problem.description', lines } : problem
}

function issuesOf(error: unknown): Array<{ path: string; message: string }> {
  const details = (error as { details?: unknown } | null)?.details
  if (!Array.isArray(details)) return []
  return details.flatMap(one => (one && typeof one === 'object' && typeof one.message === 'string' ? [{ path: String(one.path ?? ''), message: one.message.slice(0, 1_000) as string }] : []))
}

/** Whether something of it moves on by itself in the next seconds. */
export const runsNow = (e: Pick<EnvironmentView, 'latest'>): boolean => e.latest !== null && isActiveBuild(e.latest.state)

export type LogLine = { step: number | null; text: string }

/** The log as one text: whenever another step prints, a line of its own says which. `step`: only the lines of that one. */
export function logText(lines: readonly LogLine[], steps: ReadonlyArray<{ label: string }>, step: number | null): string {
  if (step !== null) return lines.filter(line => line.step === step).map(line => line.text).join('\n')
  const out: string[] = []
  let of: number | null = null
  for (const line of lines) {
    if (line.step !== of && line.step !== null) out.push(`${out.length > 0 ? '\n' : ''}── ${firstLine(steps[line.step]?.label ?? '')}`)
    if (line.step === null && of !== null) out.push('')
    of = line.step
    out.push(line.text)
  }
  return out.join('\n')
}

/** Why a folder cannot be described, as the platform sees it (`CreateEnvironmentBody`). Slashes around it are taken off there. */
export function folderFault(typed: string): string | null {
  const folder = typed.trim().replace(/^(?:\.?\/)+|\/+$/g, '')
  if (folder === '') return null
  return folder.includes('\\') || /[\n\r\t]/.test(folder) || folder.split('/').some(part => part === '' || part === '.' || part === '..') ? 'web.settings.environments.folderFault' : null
}

/** What the text of several repositories begins with. */
export const EXAMPLE_DESCRIPTION = `repositories: [owner/first, owner/second]
steps:
  - npm ci
  - run: npm ci
    repository: owner/second
check: npm test
secrets: []
`

// ---- one version against another (MCH-4) ----

/** The version to compare one with: the good one before it, as far as the list is read. */
export const goodBefore = (builds: readonly Pick<EnvironmentBuildView, 'number' | 'state'>[], number: number): number | null =>
  builds.reduce<number | null>((found, b) => (b.state === 'good' && b.number < number && (found === null || b.number > found) ? b.number : found), null)

/** "6.0.1 → 6.0.3"; one that came or went beside others has only one side. */
export const versionsText = ({ from, to }: { from: readonly string[]; to: readonly string[] }): string => [from.join(', '), to.join(', ')].filter(Boolean).join(' → ')

const FIRST_NAMED = 3

/** The parts of "vite 6.0.1 → 6.0.3, 12 packages more, +18 MB": what the project itself asks for by its name, the rest by its number. */
export function comparisonParts({ from, to, files, packages }: EnvironmentComparison, bytesText: (bytes: number) => string): Said[] {
  const parts: Said[] = files.length > 0 ? [{ key: 'web.settings.environments.compare.descriptionChanged' }] : []
  if (packages) {
    const { changed, counts } = packages
    const named = changed.filter(p => p.isDirect && p.from.length > 0 && p.to.length > 0).slice(0, FIRST_NAMED)
    for (const p of named) parts.push({ key: 'web.settings.environments.compare.package', values: { name: p.name, from: p.from.join(', '), to: p.to.join(', ') } })
    const rest = counts.changed - named.length
    if (rest > 0) parts.push({ key: named.length > 0 ? 'web.settings.environments.compare.othersChanged' : 'web.settings.environments.compare.changed', values: { count: rest } })
    if (counts.added > 0) parts.push({ key: 'web.settings.environments.compare.more', values: { count: counts.added } })
    if (counts.removed > 0) parts.push({ key: 'web.settings.environments.compare.fewer', values: { count: counts.removed } })
    if (counts.changed + counts.added + counts.removed === 0) parts.push({ key: 'web.settings.environments.compare.samePackages' })
  }
  if (from.bytes !== null && to.bytes !== null && from.bytes !== to.bytes) {
    const size = to.bytes - from.bytes
    parts.push({ key: size > 0 ? 'web.settings.environments.compare.larger' : 'web.settings.environments.compare.smaller', values: { size: bytesText(Math.abs(size)) } })
  }
  return parts
}
