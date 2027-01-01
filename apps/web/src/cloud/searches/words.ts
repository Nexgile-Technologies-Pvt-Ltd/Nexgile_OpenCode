/** The words of the searches (SCN-2, SCN-5) that more than one part of the page says: each kind has its own where another would say something wrong. */
import type { TFunction } from 'i18next'
import type { CodeSearch, CodeSearchKind, CodeSearchNotRead, CodeSearchRow, CodeSearchSettings, CodeSearchStage, CodeSearchStageRow, CodeSearchStatus, CodeSearchTrigger } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { activeLanguage, formatList, formatNumber, formatPercent } from '../../format'
import { formatDuration } from '../../settings/usage-format'
import { countedWords } from '../security/words'
import type { OneKind } from './use-searches'

/** What a search looks for: its name in the list, and what it is called with a repository. */
export const KIND_KEYS: Readonly<Record<CodeSearchKind, { name: string; inRepository: string }>> = {
  weaknesses: { name: 'web.searches.kind.weaknesses', inRepository: 'web.searches.kind.weaknessesIn' },
  slow_places: { name: 'web.searches.kind.slowPlaces', inRepository: 'web.searches.kind.slowPlacesIn' },
  unused_code: { name: 'web.searches.kind.unusedCode', inRepository: 'web.searches.kind.unusedCodeIn' },
  missing_tests: { name: 'web.searches.kind.missingTests', inRepository: 'web.searches.kind.missingTestsIn' },
  barriers: { name: 'web.searches.kind.barriers', inRepository: 'web.searches.kind.barriersIn' },
}
/** A program lists all of this code each time, so that nobody chooses what is read. */
export const isAlwaysAll = (search: CodeSearchKind): boolean => search === 'unused_code'

const STAGE_KEYS: Readonly<Record<CodeSearchStage, string>> = {
  understand: 'web.searches.stage.understand', decide: 'web.searches.stage.decide', follow: 'web.searches.stage.follow', disprove: 'web.searches.stage.disprove', write: 'web.searches.stage.write',
  count_work: 'web.searches.stage.countWork', decide_busy: 'web.searches.stage.decideBusy', follow_work: 'web.searches.stage.followWork',
  ask_graph: 'web.searches.stage.askGraph', seek_users: 'web.searches.stage.seekUsers',
  match_tests: 'web.searches.stage.matchTests', decide_untested: 'web.searches.stage.decideUntested', read_behaviour: 'web.searches.stage.readBehaviour',
  list_pages: 'web.searches.stage.listPages', decide_pages: 'web.searches.stage.decidePages', walk_pages: 'web.searches.stage.walkPages',
}
/** Stages that say one number: how many things a program listed, or how many of them matter most. */
const COUNT_KEYS: Readonly<Partial<Record<CodeSearchStage, string>>> = {
  understand: 'web.searches.stage.ways', list_pages: 'web.searches.stage.pages', ask_graph: 'web.searches.stage.pieces', count_work: 'web.searches.stage.places', match_tests: 'web.searches.stage.places',
  decide: 'web.searches.stage.places', decide_busy: 'web.searches.stage.places', decide_untested: 'web.searches.stage.places', decide_pages: 'web.searches.stage.places', write: 'web.searches.stage.holds',
}
/** Here what is still to be checked comes from the stage before. */
const CHECKS: ReadonlySet<CodeSearchStage> = new Set(['disprove', 'seek_users'])
export const stageWords = (t: TFunction, { stage }: Pick<CodeSearchStageRow, 'stage'>): string => t(STAGE_KEYS[stage])

const counted = (t: TFunction, key: string, count: number) => t(key, { count, number: formatNumber(count) })
/** What stands behind a stage: "32 ways in", "61 of 140", "18 wait". */
export function stageNumbers(t: TFunction, { stage, state, done, total }: CodeSearchStageRow): string | null {
  if (done === null) return null
  const key = COUNT_KEYS[stage]
  if (key) return counted(t, key, done)
  if (state === 'waits') return CHECKS.has(stage) && total ? counted(t, 'web.searches.stage.wait', total) : null
  return total === null ? null : t('web.searches.stage.of', { done: formatNumber(done), total: formatNumber(total) })
}

export const STATUS_KEYS: Readonly<Record<CodeSearchStatus, string>> = {
  queued: 'web.searches.status.queued', running: 'web.searches.status.running', stopping: 'web.searches.status.stopping', stopped: 'web.searches.status.stopped', completed: 'web.searches.status.completed', failed: 'web.searches.status.failed',
}
export const timeWords = (seconds: number): string => formatDuration(seconds, activeLanguage())
/** "Works, 14 min", "Done, 48 min". */
export function statusWords(t: TFunction, { status, workedSeconds }: Pick<CodeSearchRow, 'status' | 'workedSeconds'>): string {
  const word = t(STATUS_KEYS[status])
  return workedSeconds >= 1 && (status === 'running' || status === 'completed') ? t('web.searches.status.withTime', { status: word, time: timeWords(workedSeconds) }) : word
}

const TRIGGER_KEYS: Readonly<Record<Exclude<CodeSearchTrigger, 'person'>, string>> = { token: 'web.searches.by.program', night: 'web.searches.by.night', month: 'web.searches.by.month', version: 'web.searches.by.version' }
export const byWords = (t: TFunction, { trigger, requestedBy }: Pick<CodeSearchRow, 'trigger' | 'requestedBy'>): string =>
  trigger !== 'person' ? t(TRIGGER_KEYS[trigger]) : requestedBy?.displayName ? t('web.searches.by.person', { name: written(requestedBy.displayName) }) : t('web.searches.by.somebody')

export const SCOPE_KEYS = { all: 'web.searches.scope.all', changed: 'web.searches.scope.changed' } as const

/** `main at 3f2a1bc9`. */
export const whereWords = (t: TFunction, { branch, commit }: Pick<CodeSearchRow, 'branch' | 'commit'>): string =>
  commit ? t('web.searches.where', { branch: written(branch), commit: commit.slice(0, 8) }) : written(branch)

export const isPlanned = ({ atNight, eachMonth, beforeVersion }: Pick<CodeSearchSettings, 'atNight' | 'eachMonth' | 'beforeVersion'>): boolean => atNight || eachMonth || beforeVersion
/** "each night what changed, each month all". */
export function plannedWords(t: TFunction, settings: Pick<CodeSearchSettings, 'atNight' | 'eachMonth' | 'beforeVersion' | 'versionBranches'>, search: CodeSearchKind = 'weaknesses'): string {
  // one that looks at everything each time says no more by the month when it comes each night
  if (isAlwaysAll(search) && isPlanned(settings)) return t(settings.atNight ? 'web.searches.planned.nightAll' : 'web.searches.planned.monthAll')
  const parts = [settings.atNight && t('web.searches.planned.night'), settings.eachMonth && t('web.searches.planned.month'), settings.beforeVersion && t('web.searches.planned.version', { branches: written(settings.versionBranches) })].filter((part) => part !== false)
  return parts.length > 0 ? formatList(parts, { style: 'narrow' }) : t('web.searches.planned.never')
}

const NOT_READ_KEYS: Readonly<Record<CodeSearchNotRead, string>> = {
  limit: 'web.searches.notRead.limit', part_limit: 'web.searches.notRead.partLimit', no_answer: 'web.searches.notRead.noAnswer', timeout: 'web.searches.notRead.timeout', too_much: 'web.searches.notRead.tooMuch', too_many_files: 'web.searches.notRead.tooManyFiles', not_finished: 'web.searches.notRead.notFinished',
}
export const notReadKey = ({ why }: Pick<CodeSearch['notReadParts'][number], 'why'>): string => NOT_READ_KEYS[why]
const LEFT_OUT_KEYS: Readonly<Record<CodeSearch['leftOut'][number]['why'], string>> = {
  library: 'web.searches.leftOut.library', generated: 'web.searches.leftOut.generated', test: 'web.searches.leftOut.test', ignored: 'web.searches.leftOut.ignored', too_large: 'web.searches.leftOut.tooLarge', not_read: 'web.searches.leftOut.notRead',
}
export const leftOutWords = (t: TFunction, { why, files }: Pick<CodeSearch['leftOut'][number], 'why' | 'files'>): string => counted(t, LEFT_OUT_KEYS[why], files)

const HOLDS_KEYS: Readonly<Record<CodeSearchKind, string>> = {
  weaknesses: 'web.searches.result.holds', slow_places: 'web.searches.result.holdsSlow', unused_code: 'web.searches.result.holdsUnused', missing_tests: 'web.searches.result.holdsUntested', barriers: 'web.searches.result.holdsBarriers',
}
/** What came out, in one sentence for each number that is not nothing. */
export function resultWords(t: TFunction, { search, counts }: Pick<CodeSearchRow, 'search' | 'counts'>): string[] {
  const line = (key: string, count: number) => (count > 0 ? [counted(t, key, count)] : [])
  const isUnused = search === 'unused_code'
  return [
    counts.holds > 0 ? counted(t, HOLDS_KEYS[search], counts.holds) : t(isUnused ? 'web.searches.result.nothingUnused' : 'web.searches.result.nothing'),
    ...line('web.searches.result.added', counts.added), ...line('web.searches.result.back', counts.back), ...line('web.searches.result.quiet', counts.quiet), ...line('web.searches.result.gone', counts.gone),
    ...line(isUnused ? 'web.searches.result.hasUsers' : 'web.searches.result.disproved', counts.disproved), ...line(isUnused ? 'web.searches.result.usersNotSought' : 'web.searches.result.unchecked', counts.unchecked),
  ]
}

/** "found 9, the worst: about 214 questions for one page"; null: no search of this kind came to its end yet. */
export function foundWords(t: TFunction, { search, open, latest }: Pick<OneKind, 'search' | 'open' | 'latest'>): string | null {
  if (!open) return null
  const { findings, files, worst, lines, coverage } = open
  const [number, count] = [formatNumber(findings), findings]
  const found = count === 0 ? t('web.searches.found.nothing') : t('web.searches.found.count', { number })
  if (search === 'missing_tests') {
    const tests = coverage ? t('web.searches.found.coverage', { percent: formatPercent(coverage.percent) }) : latest?.tests?.files === 0 ? t('web.searches.found.noTests') : null
    return tests === null ? found : formatList([found, tests], { style: 'narrow' })
  }
  if (count === 0) return found
  if (search === 'slow_places') return worst ? t('web.searches.found.worst', { number, amount: countedWords(t, worst) }) : found
  if (search === 'unused_code') return lines ? t('web.searches.found.lines', { number, count: lines, lines: formatNumber(lines) }) : found
  return search === 'barriers' && files > 0 ? t('web.searches.found.files', { number, count: files, files: formatNumber(files) }) : found
}

const NAMES_SHOWN = 6
/** Languages of this repository of which a program of this search knows nothing; null: it knows all of them. */
export function unknownWords(t: TFunction, { search, unknownLanguages: names }: Pick<CodeSearch, 'search' | 'unknownLanguages'>): string | null {
  if (names.length === 0) return null
  const [shown, more] = [names.slice(0, NAMES_SHOWN).map((name) => written(name)), names.length - NAMES_SHOWN]
  const languages = formatList(more > 0 ? [...shown, counted(t, 'web.searches.unknown.more', more)] : shown)
  return t(search === 'unused_code' ? 'web.searches.unknown.unused' : 'web.searches.unknown.marks', { languages })
}

/** What tests the repository has, and what its own coverage file says of them. */
export function testsWords(t: TFunction, tests: NonNullable<CodeSearch['tests']>): string {
  if (tests.files === 0) return t('web.searches.tests.none')
  const { coverage } = tests
  return `${counted(t, 'web.searches.tests.files', tests.files)} ${coverage ? t('web.searches.tests.coverage', { percent: formatPercent(coverage.percent), file: written(coverage.file) }) : t('web.searches.tests.noCoverage')}`
}
