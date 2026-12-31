/** The words of the repairs in groups (SCN-3): what one start repairs, whose entries it closes, and where each pull request of it stands. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { RepairBatch, RepairBatchPiece, RepairGroup, RepairGroupPackage } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { shortName } from '../repositories'
import { kindWord } from './words'

const counted = (t: TFunction, key: string, count: number): string => t(key, { count, number: formatNumber(count) })

const placesWords = (t: TFunction, repositories: ReadonlyArray<{ fullName: string }>): string =>
  repositories.length === 1 ? shortName(repositories[0]!.fullName) : counted(t, 'web.security.batch.repositories', repositories.length)
const ruleName = (t: TFunction, { kind, rule }: Pick<RepairGroup, 'kind' | 'rule'>): string => (kind === 'other' && rule ? written(rule) : kindWord(t, kind ?? 'other'))

/** "Raise 4 packages in 3 repositories", or "One rule in 31 files: string in a query". */
export function groupWords(t: TFunction, group: Pick<RepairGroup, 'what' | 'kind' | 'rule' | 'size' | 'repositories' | 'packages'>): string {
  if (group.what === 'rule') return t('web.security.batch.rule', { places: counted(t, 'web.security.batch.files', group.size), name: ruleName(t, group) })
  return t('web.security.batch.raise', { packages: group.size === 1 && group.packages[0] ? written(group.packages[0].name) : counted(t, 'web.security.batch.packages', group.size), repositories: placesWords(t, group.repositories) })
}

/** The same of one that was started: it knows its pull requests, not the files. */
export function batchWords(t: TFunction, batch: Pick<RepairBatch, 'what' | 'kind' | 'rule' | 'pieces'>): string {
  const { pieces } = batch
  if (batch.what === 'rule') return t('web.security.batch.rule', { places: counted(t, 'web.security.batch.places', pieces.reduce((n, { findings }) => n + findings, 0)), name: ruleName(t, batch) })
  const names = [...new Set(pieces.flatMap(({ packages }) => packages.map(({ name }) => name)))]
  const repositories = [...new Map(pieces.map(({ repository }) => [repository.id, repository])).values()]
  return t('web.security.batch.raise', { packages: names.length === 1 ? written(names[0]!) : counted(t, 'web.security.batch.packages', names.length), repositories: placesWords(t, repositories) })
}

/** "closes 27 entries of Snyk and 9 of GitHub". */
export function closesWords(t: TFunction, closes: RepairGroup['closes']): string {
  const list = closes.map(({ kind, name, entries }, n) => {
    const of = name !== '' && name !== kind ? written(name) : t(`web.security.batch.by.${kind}`)
    return t(n === 0 ? 'web.security.batch.entriesOf' : 'web.security.batch.andOf', { count: entries, number: formatNumber(entries), of })
  })
  return list.length === 0 ? '' : t('web.security.batch.closes', { list: formatList(list) })
}

/** `4.17.15 → 4.17.21`; without the version that is there when no scanner says it. */
export const raiseWords = ({ from, to }: { from: readonly string[]; to: string | null }): string => [from.map((one) => written(one)).join(', '), to && written(to)].filter(Boolean).join(' → ')

export const STEP_KEYS: Readonly<Record<RepairGroupPackage['step'], string>> = {
  small: 'web.security.batch.step.small', medium: 'web.security.batch.step.medium', large: 'web.security.batch.step.large', unknown: 'web.security.batch.step.unknown',
}
export const PIECE_KEYS: Readonly<Record<RepairBatchPiece['state'], string>> = {
  waiting: 'web.security.batch.piece.waiting', working: 'web.security.batch.piece.working', asks: 'web.security.batch.piece.asks', no_workspace: 'web.security.batch.piece.noWorkspace', tests_fail: 'web.security.batch.piece.testsFail', ready: 'web.security.batch.piece.ready',
  merged: 'web.security.batch.piece.merged', closed: 'web.security.batch.piece.closed', no_change: 'web.security.batch.piece.noChange', left_out: 'web.security.batch.piece.leftOut',
}
export const LEFT_OUT_KEYS: Readonly<Record<NonNullable<RepairBatchPiece['why']>, string>> = {
  no_right: 'web.security.batch.leftOut.noRight', no_repository: 'web.security.batch.leftOut.noRepository', not_open: 'web.security.batch.leftOut.notOpen',
  limit: 'web.security.batch.leftOut.limit', refused: 'web.security.batch.leftOut.refused', stopped: 'web.security.batch.leftOut.stopped', failing: 'web.security.batch.leftOut.failing',
}
const HELD_KEYS: Readonly<Record<NonNullable<RepairBatch['heldBy']>, string>> = { open: 'web.security.batch.held.open', limit: 'web.security.batch.held.limit', refused: 'web.security.batch.held.refused' }

/** Where a start stands as a whole, and why the next pull request does not begin now. */
export function progressWords(t: TFunction, { pieces, heldBy, endedAt }: Pick<RepairBatch, 'pieces' | 'heldBy' | 'endedAt'>): string {
  const merged = pieces.filter(({ state }) => state === 'merged').length
  const says = t('web.security.batch.progress', { count: pieces.length, number: formatNumber(pieces.length), merged: formatNumber(merged) })
  return heldBy && !endedAt ? `${says} ${t(HELD_KEYS[heldBy])}` : says
}
