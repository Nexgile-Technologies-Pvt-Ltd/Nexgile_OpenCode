/** The words of the scanners of an organisation (SCN-3): what each one is called, when it was read, and what is wrong with it. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { CodeFindingEntry, FindingSource, FindingSourceKind, FindingSourceProblem } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'

export const SCANNER_KEYS: Readonly<Record<FindingSourceKind, { name: string; about: string }>> = {
  github: { name: 'web.security.scanners.kind.github', about: 'web.security.scanners.kind.githubAbout' }, gitlab: { name: 'web.security.scanners.kind.gitlab', about: 'web.security.scanners.kind.gitlabAbout' },
  sonarqube: { name: 'web.security.scanners.kind.sonarqube', about: 'web.security.scanners.kind.sonarqubeAbout' }, snyk: { name: 'web.security.scanners.kind.snyk', about: 'web.security.scanners.kind.snykAbout' },
  pipeline: { name: 'web.security.scanners.kind.pipeline', about: 'web.security.scanners.kind.pipelineAbout' },
}
export const PROBLEM_KEYS: Readonly<Record<FindingSourceProblem, string>> = {
  key_refused: 'web.security.scanners.problem.keyRefused', no_right: 'web.security.scanners.problem.noRight', not_there: 'web.security.scanners.problem.notThere', wait: 'web.security.scanners.problem.wait',
  away: 'web.security.scanners.problem.away', odd_answer: 'web.security.scanners.problem.oddAnswer', address_refused: 'web.security.scanners.problem.addressRefused', not_switched_on: 'web.security.scanners.problem.notSwitchedOn',
  connection_gone: 'web.security.scanners.problem.connectionGone', too_many: 'web.security.scanners.problem.tooMany', no_file: 'web.security.scanners.problem.noFile', file_unreadable: 'web.security.scanners.problem.fileUnreadable',
  not_taken: 'web.security.scanners.problem.notTaken',
}
/** `not_taken` and what a newer version of the platform says. */
export const problemWord = (t: TFunction, problem: string): string => t(PROBLEM_KEYS[problem as FindingSourceProblem] ?? PROBLEM_KEYS.not_taken)

/** Its projects are the repositories themselves: nobody has to say where they belong. */
export const isByRepository = (kind: FindingSourceKind): boolean => kind === 'github' || kind === 'gitlab' || kind === 'pipeline'
export const hasKeyOfItsOwn = (kind: FindingSourceKind): kind is 'sonarqube' | 'snyk' => kind === 'sonarqube' || kind === 'snyk'

/** "Read on 31 Dec, 09:20": when the list was as the scanner said last. */
export function readWords(t: TFunction, { isPaused, isReading, lastReadAt }: Pick<FindingSource, 'isPaused' | 'isReading' | 'lastReadAt'>): string {
  const last = lastReadAt ? t('web.security.scanners.read', { time: formatDateTime(lastReadAt) }) : t('web.security.scanners.neverRead')
  if (isPaused) return `${t('web.security.scanners.paused')} ${last}`
  return isReading ? `${t('web.security.scanners.reading')} ${lastReadAt ? last : ''}`.trim() : last
}

const counted = (t: TFunction, key: string, count: number): string => t(key, { count, number: formatNumber(count) })
/** "12 projects, 47 open entries". */
export const holdsWords = (t: TFunction, { projects, open }: Pick<FindingSource, 'projects' | 'open'>): string =>
  [projects.on === projects.all ? counted(t, 'web.security.scanners.projects', projects.all) : t('web.security.scanners.projectsOf', { count: projects.all, on: formatNumber(projects.on), number: formatNumber(projects.all) }), counted(t, 'web.security.scanners.open', open)].join(' · ')

/** Where it is read from: `sonar.example.com`, and the organisation there. */
export function whereWords({ kind, address, account, result }: Pick<FindingSource, 'kind' | 'address' | 'account' | 'result'>): string {
  if (kind === 'pipeline') return result ? written(result) : ''
  const host = address && URL.canParse(address) ? new URL(address).host : address
  return [host, account].flatMap((one) => (one ? [written(one)] : [])).join(' · ')
}

const THERE_KEYS: Readonly<Record<CodeFindingEntry['state'], string>> = {
  open: 'web.security.entry.open', fixed: 'web.security.entry.fixed', not_a_problem: 'web.security.entry.notAProblem', accepted: 'web.security.entry.accepted', gone: 'web.security.entry.gone',
}
/** How an entry stands at its scanner, and whether what was said here arrived there. */
export const entryWords = (t: TFunction, { state, isWaiting, refused }: Pick<CodeFindingEntry, 'state' | 'isWaiting' | 'refused'>): string =>
  [t(THERE_KEYS[state]), refused ? t('web.security.entry.refused', { why: problemWord(t, refused) }) : isWaiting ? t('web.security.entry.waiting') : null].filter(Boolean).join(' ')
