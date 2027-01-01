/** The words that the list and the page of pull requests share. */
import type { TFunction } from 'i18next'
import type { PullRequestAuthor, PullRequestCheck, PullRequestEntry, PullRequestFile, PullRequestPageAnswer, PullRequestPlace, PullRequestQuiet, PullRequestSort, PullRequestView } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { apart } from '../../shell/display'
import { shortName } from '../repositories'
import type { Step } from './reading'

export const VIEW_KEYS: Readonly<Record<PullRequestView, string>> = { open: 'web.pullRequests.view.open', waits: 'web.pullRequests.view.waits', mine: 'web.pullRequests.view.mine', agents: 'web.pullRequests.view.agents' }
export const SORT_KEYS: Readonly<Record<PullRequestSort, string>> = { changed: 'web.pullRequests.sort.changed', age: 'web.pullRequests.sort.age', size: 'web.pullRequests.sort.size' }
export const STATE_KEYS: Readonly<Record<PullRequestEntry['state'], string>> = { open: 'web.pullRequests.state.open', draft: 'web.pullRequests.state.draft', merged: 'web.pullRequests.state.merged', closed: 'web.pullRequests.state.closed' }
export const CHECKS_KEYS: Readonly<Record<PullRequestEntry['checks'], string>> = { none: 'web.pullRequests.checks.none', pending: 'web.pullRequests.checks.pending', failing: 'web.pullRequests.checks.failing', passing: 'web.pullRequests.checks.passing' }
export const REVIEW_KEYS: Readonly<Record<PullRequestEntry['review'], string>> = {
  none: 'web.pullRequests.review.none', review_required: 'web.pullRequests.review.required', approved: 'web.pullRequests.review.approved', changes_requested: 'web.pullRequests.review.changes',
}
export const CHECK_KEYS: Readonly<Record<PullRequestCheck['state'], string>> = { passed: 'web.pullRequests.check.passed', failed: 'web.pullRequests.check.failed', pending: 'web.pullRequests.check.pending', skipped: 'web.pullRequests.check.skipped' }
export const REVIEWER_KEYS: Readonly<Record<PullRequestPageAnswer['reviewers'][number]['state'], string>> = {
  asked: 'web.pullRequests.reviewer.asked', approved: 'web.pullRequests.reviewer.approved', changes_requested: 'web.pullRequests.reviewer.changes', commented: 'web.pullRequests.reviewer.commented',
}
export const QUIET_KEYS: Readonly<Record<PullRequestQuiet, string>> = {
  lock: 'web.pullRequests.quiet.lock', generated: 'web.pullRequests.quiet.generated', binary: 'web.pullRequests.quiet.binary', renamed: 'web.pullRequests.quiet.renamed', spaces: 'web.pullRequests.quiet.spaces',
}
const STATUS_KEYS: Partial<Record<PullRequestFile['status'], string>> = { added: 'web.pullRequests.file.added', removed: 'web.pullRequests.file.removed', copied: 'web.pullRequests.file.copied', renamed: 'web.pullRequests.file.renamed' }

/** A name as somebody chose it: nothing that no eye sees, and set apart from the words around it. */
export const nameOf = (name: string): string => apart(written(name))

export function authorWord(t: TFunction, { name, isMe, agent }: PullRequestAuthor): string {
  if (agent) return agent.forName ? t('web.pullRequests.by.agentFor', { name: nameOf(agent.forName) }) : t('web.pullRequests.by.agent')
  if (isMe) return t('web.pullRequests.by.me')
  return name ? t('web.pullRequests.by.name', { name: nameOf(name) }) : t('web.pullRequests.by.nobody')
}

/** `#214`: the sign for a number that every one of the hosts knows. */
export const numberWord = (provider: PullRequestEntry['repository']['provider'], number: number): string => `${provider === 'gitlab' || provider === 'azure_devops' ? '!' : '#'}${number}`

/** `total.ts:42–43` */
export const placeWord = (name: string, { from, to }: Pick<PullRequestPlace, 'from' | 'to'>): string => `${written(name)}:${from}${to > from ? `–${to}` : ''}`

/** What a step is called: as the model named it, or by what is in it. */
export function stepWord(t: TFunction, { name, kind, folder }: Step): string {
  if (name) return written(name)
  switch (kind) {
    case 'data': return t('web.pullRequests.step.data')
    case 'code': return folder ? t('web.pullRequests.step.codeIn', { folder: nameOf(shortName(folder)) }) : t('web.pullRequests.step.code')
    case 'settings': return t('web.pullRequests.step.settings')
    case 'pictures': return t('web.pullRequests.step.pictures')
    case 'words': return t('web.pullRequests.step.words')
    case 'tests': return t('web.pullRequests.step.tests')
    case 'quiet': return t('web.pullRequests.step.quiet')
  }
}

export const filesWord = (t: TFunction, count: number): string => t('web.pullRequests.files', { count, number: formatNumber(count) })

/** What happened to the whole file, or null when only its lines changed. */
export function statusWord(t: TFunction, { status, previousPath }: Pick<PullRequestFile, 'status' | 'previousPath'>): string | null {
  const key = STATUS_KEYS[status]
  return key ? t(key, { path: nameOf(previousPath ?? '') }) : null
}

/** The size as somebody hears it. */
export const sizeWords = (t: TFunction, { additions, deletions }: { additions: number | null; deletions: number | null }): string =>
  [additions !== null && t('web.pullRequests.size.added', { count: additions, number: formatNumber(additions) }), deletions !== null && t('web.pullRequests.size.removed', { count: deletions, number: formatNumber(deletions) })].filter(Boolean).join(', ')
