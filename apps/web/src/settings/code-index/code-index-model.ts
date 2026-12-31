/** WIS-1: the rules and words of the card "Index of your code" (`CodeIndexPanel.tsx`), without React (docs/cloud/code-index-on-the-platform.md). */
import { HOSTED_CODE_STATES, type HostedCodeError, type HostedCodeFilter, type HostedCodeIndex, type HostedCodeSettings, type HostedCodeStep } from '@nexgile/platform-client'
import { formatNumber, formatRelative } from '../../format'
import { codeOf, detailNumber } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import type { Mark } from '../signing/signing-model'

export type Translate = (key: string, values?: Record<string, string | number>) => string

const STEPS: Record<HostedCodeStep, string> = {
  place: 'web.settings.git.codeIndex.step.place',
  starting: 'web.settings.git.codeIndex.step.starting',
  cloning: 'web.settings.git.codeIndex.step.cloning',
  indexing: 'web.settings.git.codeIndex.step.indexing',
  writing: 'web.settings.git.codeIndex.step.writing',
  storing: 'web.settings.git.codeIndex.step.storing',
}

/** Why it failed, in a few words for the pill, and what follows from it. */
export const ERRORS: Record<HostedCodeError, { short: string; hint: string }> = {
  unknown_repository: { short: 'web.settings.git.codeIndex.error.unknownRepository', hint: 'web.settings.git.codeIndex.error.unknownRepositoryHint' },
  fetch_failed: { short: 'web.settings.git.codeIndex.error.fetchFailed', hint: 'web.settings.git.codeIndex.error.fetchFailedHint' },
  auth_failed: { short: 'web.settings.git.codeIndex.error.authFailed', hint: 'web.settings.git.codeIndex.error.authFailedHint' },
  not_found: { short: 'web.settings.git.codeIndex.error.notFound', hint: 'web.settings.git.codeIndex.error.notFoundHint' },
  too_large: { short: 'web.settings.git.codeIndex.error.tooLarge', hint: 'web.settings.git.codeIndex.error.tooLargeHint' },
  empty: { short: 'web.settings.git.codeIndex.error.empty', hint: 'web.settings.git.codeIndex.error.emptyHint' },
  commit_not_found: { short: 'web.settings.git.codeIndex.error.commitNotFound', hint: 'web.settings.git.codeIndex.error.commitNotFoundHint' },
  index_failed: { short: 'web.settings.git.codeIndex.error.indexFailed', hint: 'web.settings.git.codeIndex.error.indexFailedHint' },
  low_disk: { short: 'web.settings.git.codeIndex.error.lowDisk', hint: 'web.settings.git.codeIndex.error.lowDiskHint' },
  memory: { short: 'web.settings.git.codeIndex.error.memory', hint: 'web.settings.git.codeIndex.error.memoryHint' },
  not_available: { short: 'web.settings.git.codeIndex.error.notAvailable', hint: 'web.settings.git.codeIndex.error.notAvailableHint' },
  kept_out: { short: 'web.settings.git.codeIndex.error.keptOut', hint: 'web.settings.git.codeIndex.error.keptOutHint' },
  machine_failed: { short: 'web.settings.git.codeIndex.error.machineFailed', hint: 'web.settings.git.codeIndex.error.machineFailedHint' },
  machine_lost: { short: 'web.settings.git.codeIndex.error.machineLost', hint: 'web.settings.git.codeIndex.error.machineLostHint' },
  runner_too_old: { short: 'web.settings.git.codeIndex.error.runnerTooOld', hint: 'web.settings.git.codeIndex.error.runnerTooOldHint' },
  not_stored: { short: 'web.settings.git.codeIndex.error.notStored', hint: 'web.settings.git.codeIndex.error.notStoredHint' },
}
/** Nothing went wrong with these. */
const NO_FAULT: ReadonlySet<HostedCodeError> = new Set(['empty', 'kept_out'])

/** How it stands with a repository, beside the commit; null: it is ready, and the commit says it all. */
export function markOf(row: Pick<HostedCodeIndex, 'state' | 'step' | 'error'>, t: Translate): Mark | null {
  switch (row.state) {
    case 'ready': return null
    case 'failed': {
      const error = row.error ?? 'index_failed'
      return { tone: NO_FAULT.has(error) ? 'open' : 'bad', text: t(ERRORS[error].short) }
    }
    case 'working': return { tone: 'open', text: t(STEPS[row.step ?? 'starting']) }
    case 'waiting': return { tone: 'open', text: t(row.step === 'place' ? STEPS.place : 'web.settings.git.codeIndex.state.waiting') }
    case 'over_limit': return { tone: 'open', text: t('web.settings.git.codeIndex.state.overLimit') }
    case 'off': return { tone: 'open', text: t('web.settings.git.codeIndex.state.off') }
  }
}

/** What there is to know beside state and commit, a sentence each. */
export function notesOf(row: HostedCodeIndex, now: number, t: Translate): string[] {
  const { index, state } = row
  const notes: string[] = []
  if (state === 'failed') {
    notes.push(t(ERRORS[row.error ?? 'index_failed'].hint))
    if (index) notes.push(t('web.settings.git.codeIndex.note.stillSearched'))
    // a time that has just passed: it is taken up in a moment
    if (row.againAt) notes.push(t('web.settings.git.codeIndex.note.again', { time: formatRelative(Math.max(Date.parse(row.againAt), now), now) }))
  }
  if (index && row.isBehind && (state === 'waiting' || state === 'working')) notes.push(t('web.settings.git.codeIndex.note.behind'))
  if (index && index.files < index.filesTotal) notes.push(t('web.settings.git.codeIndex.note.partly', { number: formatNumber(index.files), total: formatNumber(index.filesTotal) }))
  if (index && !index.hasGraph && state !== 'working') notes.push(t(row.graphError === 'not_available' ? 'web.settings.git.codeIndex.note.graphOff' : 'web.settings.git.codeIndex.note.noGraph'))
  return notes
}

export const FILTERS: Record<HostedCodeFilter, string> = {
  wanted: 'web.settings.git.codeIndex.show.wanted',
  ready: 'web.settings.git.codeIndex.show.ready',
  working: 'web.settings.git.codeIndex.show.working',
  waiting: 'web.settings.git.codeIndex.show.waiting',
  failed: 'web.settings.git.codeIndex.show.failed',
  over_limit: 'web.settings.git.codeIndex.show.overLimit',
  off: 'web.settings.git.codeIndex.show.off',
}

export function countOf(counts: HostedCodeSettings['counts'], filter: HostedCodeFilter): number {
  return filter === 'wanted' ? HOSTED_CODE_STATES.reduce((sum, state) => sum + (state === 'off' ? 0 : (counts[state] ?? 0)), 0) : (counts[filter] ?? 0)
}
export const totalOf = (counts: HostedCodeSettings['counts']): number => HOSTED_CODE_STATES.reduce((sum, state) => sum + (counts[state] ?? 0), 0)

/** What the list can be narrowed to: only the states that there are, and the one that is chosen. */
export function filtersOf(counts: HostedCodeSettings['counts'], chosen: HostedCodeFilter): HostedCodeFilter[] {
  return (['wanted', 'ready', 'working', 'waiting', 'failed', 'over_limit', 'off'] as const).filter((one) => one === 'wanted' || one === chosen || countOf(counts, one) > 0)
}

/** So often the card is read again: quickly only while something is built. */
export const rereadMs = (settings: HostedCodeSettings | undefined): number => (settings && settings.counts.working + settings.counts.waiting > 0 ? 5_000 : 60_000)

/** Whether it has something that "Remove" takes away: an index, or the wish for one. */
export const isRemovable = ({ state, index }: Pick<HostedCodeIndex, 'state' | 'index'>): boolean => state !== 'off' || index !== null

export function codeIndexProblem(error: unknown): SettingsProblem {
  if (codeOf(error) !== 'quota_exceeded') return settingsProblem(error)
  const max = detailNumber(error, 'limit')
  return max === undefined ? settingsProblem(error) : { key: 'web.settings.git.codeIndex.limitReached', values: { number: formatNumber(max), count: max }, usageLink: true }
}

/**
 * Asks for one repository after the other and stops at the first refusal, which would meet the others too, such as a full plan. One that is gone meanwhile
 * is passed over. Answers those that are done.
 */
export async function askEach(ids: readonly string[], ask: (id: string) => Promise<void>, onDone: (done: number) => void): Promise<{ done: string[]; error: unknown }> {
  const done: string[] = []
  for (const [i, id] of ids.entries()) {
    try {
      await ask(id)
      done.push(id)
    } catch (error) {
      if (codeOf(error) !== 'not_found') return { done, error }
    }
    onDone(i + 1)
  }
  return { done, error: null }
}
