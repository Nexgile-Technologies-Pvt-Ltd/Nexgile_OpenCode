/** The words of the findings (SCN-1), as the file for a spreadsheet and the messages have them. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { CodeFinding, CodeFindingEvent, CodeFindingFoundBy, CodeFindingNumbers, CodeFindingRow, CodeFindingSeverity, CodeFindingState } from '@nexgile/platform-client'
import { i18n } from '@nexgile/shared/i18n'
import { formatDay, formatList, formatNumber } from '../../format'

export const severityWord = (t: TFunction, severity: CodeFindingSeverity): string => t(`web.security.severity.${severity}`)
export const stateWord = (t: TFunction, state: CodeFindingState): string => t(`web.security.state.${state}`)

/** A newer search can bring a word of its own: it is shown as it is. */
const orItself = (t: TFunction, key: string, word: string): string => (i18n.exists(key) ? t(key) : written(word.replaceAll('_', ' ')))
export const kindWord = (t: TFunction, kind: string): string => orItself(t, `web.security.kind.${kind}`, kind)
export const areaWord = (t: TFunction, area: string): string => orItself(t, `web.security.area.${area}`, area)

/** "SonarQube", "Our own scan" or "Review of #207". */
export function foundByWord(t: TFunction, { kind, name, ref }: CodeFindingFoundBy): string {
  const own = kind === 'review' && ref ? t('web.security.source.reviewOf', { ref: written(ref) }) : t(`web.security.source.${kind}`)
  const isNamed = name !== '' && name !== kind
  return isNamed ? [written(name), kind === 'review' ? null : ref && written(ref)].filter(Boolean).join(' ') : own
}
export const foundByWords = (t: TFunction, by: readonly CodeFindingFoundBy[]): string => formatList(by.map((one) => foundByWord(t, one)), { style: 'narrow' })

/** `src/orders.ts:41`, or the package with its version. */
export const placeWords = ({ path, startLine, dependency }: Pick<CodeFindingRow, 'path' | 'startLine' | 'dependency'>): string | null =>
  dependency ? written(`${dependency.name} ${dependency.version}`) : path && written(startLine ? `${path}:${startLine}` : path)

export const cweWords = (cwe: readonly number[]): string => cwe.map((number) => `CWE-${number}`).join(', ')

export function stateWords(t: TFunction, { state, acceptedUntil, pullRequest }: Pick<CodeFindingRow, 'state' | 'acceptedUntil' | 'pullRequest'>): string {
  if (state === 'accepted' && acceptedUntil) return t('web.security.acceptedUntil', { day: formatDay(acceptedUntil) })
  return state === 'in_repair' && pullRequest ? t('web.security.inRepairWith', { number: pullRequest.number }) : stateWord(t, state)
}

/** Where the repair of an agent stands. */
export function repairWords(t: TFunction, { thread, pullRequest, isUnfinished, ended, branch }: NonNullable<CodeFinding['repair']>): string {
  if (ended === 'merged') return t('web.security.repair.stands.merged', { branch: written(branch) })
  if (ended === 'closed') return t('web.security.repair.stands.closed')
  if (ended === 'no_change') return t(thread?.state === 'failed' ? 'web.security.repair.stands.failed' : thread?.state === 'stopped' ? 'web.security.repair.stands.stopped' : 'web.security.repair.stands.noChange')
  if (thread?.state === 'needs_you') return t('web.security.repair.stands.asks')
  if (thread?.state === 'working') return t('web.security.repair.stands.works')
  if (thread?.state === 'queued' || thread?.state === 'starting') return t('web.security.repair.stands.begins')
  if (isUnfinished) return t('web.security.repair.stands.unfinished')
  return t(pullRequest ? 'web.security.repair.stands.waits' : thread ? 'web.security.repair.stands.done' : 'web.security.repair.stands.over')
}

/** "2 less than last week". */
export function weekWords(t: TFunction, { open, weekAgo }: Pick<CodeFindingNumbers, 'open' | 'weekAgo'>): string {
  const more = open.critical + open.high - weekAgo.critical - weekAgo.high
  return more === 0 ? t('web.security.numbers.sameAsLastWeek') : t(more > 0 ? 'web.security.numbers.more' : 'web.security.numbers.less', { count: Math.abs(more), number: formatNumber(Math.abs(more)) })
}

/** "half of them within 3 days". */
export function untilRepairedWords(t: TFunction, hours: number | null): string {
  if (hours === null) return t('web.security.numbers.noneRepaired')
  if (hours < 1) return t('web.security.numbers.withinHour')
  const count = hours < 48 ? Math.ceil(hours) : Math.ceil(hours / 24)
  return t(hours < 48 ? 'web.security.numbers.withinHours' : 'web.security.numbers.withinDays', { count, number: formatNumber(count) })
}

const nameOf = (t: TFunction, person: { displayName: string | null } | null): string => (person?.displayName ? written(person.displayName) : t('web.security.somebody'))

/** One line of the history. */
export function eventWords(t: TFunction, event: CodeFindingEvent): string {
  const { what, to, because, source, branch, commit, fromPath, toPath, until } = event
  const by = event.by && nameOf(t, event.by)
  const at = { branch: written(branch ?? ''), commit: (commit ?? '').slice(0, 8) }
  switch (what) {
    case 'opened':
      return t(commit ? 'web.security.history.openedAt' : 'web.security.history.opened', { source: source ? foundByWord(t, source) : t('web.security.somebody'), ...at })
    case 'seen_by':
      return t('web.security.history.seenBy', { source: source ? foundByWord(t, source) : t('web.security.somebody') })
    case 'moved':
      return fromPath && toPath && fromPath !== toPath ? t('web.security.history.movedFile', { from: written(fromPath), to: written(toPath) }) : t('web.security.history.moved', { line: event.line === null ? '' : formatNumber(event.line) })
    case 'severity':
      return t(by ? 'web.security.history.severityBy' : 'web.security.history.severity', { by, severity: severityWord(t, to as CodeFindingSeverity) })
    case 'assignee':
      return event.assignee
        ? t(event.by?.userId === event.assignee.userId ? 'web.security.history.tookIt' : by ? 'web.security.history.assignedBy' : 'web.security.history.assigned', { by, name: nameOf(t, event.assignee) })
        : t(by ? 'web.security.history.letGoBy' : 'web.security.history.letGo', { by })
    case 'repair':
      return t('web.security.history.repair', { by: by ?? t('web.security.somebody') })
    case 'state': {
      const state = until ? t('web.security.acceptedUntil', { day: formatDay(until) }) : stateWord(t, to as CodeFindingState)
      if (by) return t('web.security.history.stateBy', { by, state })
      const why = { seen: 'web.security.history.because.seen', not_seen: 'web.security.history.because.notSeen', merged: 'web.security.history.because.merged', branch: 'web.security.history.because.branch', accepted_over: 'web.security.history.because.acceptedOver', repair_ended: 'web.security.history.because.repairEnded', repair_goes_on: 'web.security.history.because.repairGoesOn', said_there: 'web.security.history.because.saidThere', taken_out: 'web.security.history.because.takenOut' }
      return because ? t(why[because], { state, source: source ? foundByWord(t, source) : t('web.security.source.scanner'), ...at }) : t('web.security.history.state', { state })
    }
  }
}
