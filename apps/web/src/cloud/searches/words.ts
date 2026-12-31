/** The words of the searches (SCN-2) that more than one part of the page says. */
import type { TFunction } from 'i18next'
import type { CodeSearch, CodeSearchKind, CodeSearchNotRead, CodeSearchRow, CodeSearchSettings, CodeSearchStageRow, CodeSearchStatus, CodeSearchTrigger } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { activeLanguage, formatList, formatNumber } from '../../format'
import { formatDuration } from '../../settings/usage-format'

/** What a search looks for: its name in the list, and what it is called with a repository. */
export const KIND_KEYS: Readonly<Record<CodeSearchKind, { name: string; inRepository: string }>> = {
  weaknesses: { name: 'web.searches.kind.weaknesses', inRepository: 'web.searches.kind.weaknessesIn' },
}

const STAGE_KEYS: Readonly<Record<CodeSearchStageRow['stage'], string>> = {
  understand: 'web.searches.stage.understand', decide: 'web.searches.stage.decide', follow: 'web.searches.stage.follow', disprove: 'web.searches.stage.disprove', write: 'web.searches.stage.write',
}
export const stageWords = (t: TFunction, { stage }: Pick<CodeSearchStageRow, 'stage'>): string => t(STAGE_KEYS[stage])

const counted = (t: TFunction, key: string, count: number) => t(key, { count, number: formatNumber(count) })
/** What stands behind a stage: "32 ways in", "61 of 140", "18 wait". */
export function stageNumbers(t: TFunction, { stage, state, done, total }: CodeSearchStageRow): string | null {
  if (done === null) return null
  switch (stage) {
    case 'understand': return counted(t, 'web.searches.stage.ways', done)
    case 'decide': return counted(t, 'web.searches.stage.places', done)
    case 'write': return counted(t, 'web.searches.stage.holds', done)
    default:
      if (state === 'waits') return stage === 'disprove' && total ? counted(t, 'web.searches.stage.wait', total) : null
      return total === null ? null : t('web.searches.stage.of', { done: formatNumber(done), total: formatNumber(total) })
  }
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
export function plannedWords(t: TFunction, settings: Pick<CodeSearchSettings, 'atNight' | 'eachMonth' | 'beforeVersion' | 'versionBranches'>): string {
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

/** What came out, in one sentence for each number that is not nothing. */
export function resultWords(t: TFunction, { counts }: Pick<CodeSearchRow, 'counts'>): string[] {
  const line = (key: string, count: number) => (count > 0 ? [counted(t, key, count)] : [])
  return [
    counts.holds > 0 ? counted(t, 'web.searches.result.holds', counts.holds) : t('web.searches.result.nothing'),
    ...line('web.searches.result.added', counts.added), ...line('web.searches.result.back', counts.back), ...line('web.searches.result.quiet', counts.quiet), ...line('web.searches.result.gone', counts.gone),
    ...line('web.searches.result.disproved', counts.disproved), ...line('web.searches.result.unchecked', counts.unchecked),
  ]
}
