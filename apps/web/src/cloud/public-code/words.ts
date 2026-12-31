/** The words of the check of public code (SCN-7) that more than one part of the pages says. The file for the legal department has the same ones. */
import type { TFunction } from 'i18next'
import type { LicenceKind, PublicCodeAction, PublicCodeCheck, PublicCodeHit, PublicCodeOverview, PublicCodeState, PublicCodeWhy } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDate, formatNumber } from '../../format'

export const OUTCOME_KEYS: Readonly<Record<PublicCodeCheck['outcome'], string>> = {
  free: 'web.publicCode.outcome.free', noted: 'web.publicCode.outcome.noted', rewrite: 'web.publicCode.outcome.rewrite', held: 'web.publicCode.outcome.held',
}
export const STATE_KEYS: Readonly<Record<PublicCodeState, string>> = { checked: 'web.publicCode.state.checked', partly: 'web.publicCode.state.partly', not_checked: 'web.publicCode.state.not_checked' }
export const WHY_KEYS: Readonly<Record<PublicCodeWhy, string>> = {
  no_set: 'web.publicCode.why.no_set', set_unreadable: 'web.publicCode.why.set_unreadable', service_away: 'web.publicCode.why.service_away', service_refused: 'web.publicCode.why.service_refused', too_large: 'web.publicCode.why.too_large',
}
export const ACTION_KEYS: Readonly<Record<PublicCodeAction, string>> = { nothing: 'web.publicCode.action.nothing', note: 'web.publicCode.action.note', rewrite: 'web.publicCode.action.rewrite' }
export const KIND_KEYS: Readonly<Record<LicenceKind, { name: string; about: string }>> = {
  permissive: { name: 'web.publicCode.kind.permissive', about: 'web.publicCode.kind.permissiveAbout' },
  weak: { name: 'web.publicCode.kind.weak', about: 'web.publicCode.kind.weakAbout' },
  strong: { name: 'web.publicCode.kind.strong', about: 'web.publicCode.kind.strongAbout' },
  unknown: { name: 'web.publicCode.kind.unknown', about: 'web.publicCode.kind.unknownAbout' },
}

export const fileName = (path: string): string => written(path.split('/').at(-1) || path)
export const linesOf = ({ from, to }: Pick<PublicCodeHit, 'from' | 'to'>): number => Math.max(1, to - from + 1)
export const projectWords = ({ name, version }: PublicCodeHit['project']): string => written([name, version].filter(Boolean).join(' '))
export const counted = (t: TFunction, key: string, count: number, more: Record<string, string> = {}): string => t(key, { count, number: formatNumber(count), ...more })

/** What the organisation reads first: what has to be written anew, then what a pull request names, then the longest. */
const WEIGHT: Readonly<Record<PublicCodeAction, number>> = { rewrite: 0, note: 1, nothing: 2 }
export const byWeight = (hits: readonly PublicCodeHit[]): PublicCodeHit[] => [...hits].sort((a, b) => WEIGHT[a.action] - WEIGHT[b.action] || linesOf(b) - linesOf(a))

/** "Checked against our own set. Nothing was sent away." It says what this check asked, not what is set now. */
export function againstWords(t: TFunction, { state, comparedWith: { set, service }, whys }: Pick<PublicCodeCheck, 'state' | 'comparedWith' | 'whys'>): string {
  const host = service === null ? null : written(service)
  if (state === 'not_checked') return t(host === null ? 'web.publicCode.against.nothing' : 'web.publicCode.against.askedInVain', { host: host ?? '' })
  if (host === null) return t('web.publicCode.against.set')
  const isAnswered = !whys.includes('service_away') && !whys.includes('service_refused')
  return t(set === null ? 'web.publicCode.against.service' : isAnswered ? 'web.publicCode.against.both' : 'web.publicCode.against.setNoAnswer', { host })
}

export const setWords = (t: TFunction, set: NonNullable<PublicCodeOverview['set']>): string =>
  counted(t, 'web.publicCode.set.of', set.projects, { files: formatNumber(set.files), day: formatDate(set.made) })
