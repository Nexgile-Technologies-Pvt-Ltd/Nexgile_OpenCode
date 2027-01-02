/** The words of what a project takes from the company map and gives to it (CMP-5, docs/agents/from-company-map.md), without React. */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_SHARED_KINDS, type CompanyMapVersionMark, type StudioMapCopy, type StudioMapProject, type StudioSharedKey, type StudioSharedKind, type StudioTakeEffect } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber } from '../../format'
import { codeOf, detailNumber, detailString, reasonOf, statusOf } from '../../shell/errors'
import { studioProblem, type StudioProblem } from '../studio-errors'

/** A button of these parts that stands outside a dialog: on a touch screen it is as high as a thumb. */
export const TOUCH = 'pointer-coarse:min-h-11'

export const counted = (count: number) => ({ count, number: formatNumber(count) })
export const nameOfKey = ({ kind, id }: StudioSharedKey): string => `${kind}/${id}`
export const sameKeys = (one: StudioSharedKey, other: StudioSharedKey): boolean => one.kind === other.kind && one.id === other.id

/** A version has a number for whoever sees all of them, and its moment for everybody else: each text about one has two wordings. The page of the map has words of its own, which Studio does not load. */
const versionOf = ({ number, at }: CompanyMapVersionMark) => ({ version: number === null ? formatDateTime(at) : formatNumber(number) })
/** In the middle of a sentence. */
export const versionInText = (t: TFunction, mark: CompanyMapVersionMark): string => t(mark.number === null ? 'studio.companyMap.versionInTextOfTime' : 'studio.companyMap.versionInText', versionOf(mark))
/** The page of an entry in the map. */
export const pageInMap = (slug: string, key: StudioSharedKey): string => `/o/${encodeURIComponent(slug)}/map/entries?${new URLSearchParams({ entry: nameOfKey(key) })}`
export const copyOfWords = (t: TFunction, mark: CompanyMapVersionMark): string => t(mark.number === null ? 'studio.companyMap.copyOfTime' : 'studio.companyMap.copyOf', versionOf(mark))
export const takeWords = (t: TFunction, mark: CompanyMapVersionMark): string => t(mark.number === null ? 'studio.companyMap.takeOfTime' : 'studio.companyMap.takeVersion', versionOf(mark))

export type OfKind = Readonly<Partial<Record<StudioSharedKind, number>>>
export const kindsOf = (copies: readonly Pick<StudioMapCopy, 'kind'>[]): OfKind => Object.fromEntries(STUDIO_SHARED_KINDS.map((kind) => [kind, copies.filter((one) => one.kind === kind).length]))
export const totalOf = (of: OfKind): number => Object.values(of).reduce((sum, count) => sum + count, 0)
/** "1 number and 2 tables". Empty: nothing. */
export const kindsInWords = (t: TFunction, of: OfKind): string => formatList(STUDIO_SHARED_KINDS.flatMap((kind) => (of[kind] ? [t(`studio.companyMap.count.${kind}`, counted(of[kind]))] : [])))
/** "Version 32 is there: 1 number changed." */
export const newerWords = (t: TFunction, map: CompanyMapVersionMark, newer: StudioMapProject['newer'] | OfKind): string =>
  t(map.number === null ? 'studio.companyMap.newerOfTime' : 'studio.companyMap.newer', { ...versionOf(map), what: kindsInWords(t, newer), ...counted(totalOf(newer)) })

/** How many tests would say something else, in one or two sentences. Empty: the project has no test that asks. */
export function testWords(t: TFunction, { count, otherCount, unsureCount }: StudioTakeEffect['tests']): string {
  if (count === 0) return ''
  return [
    ...(otherCount > 0 ? [t('studio.companyMap.tests.other', counted(otherCount))] : []),
    ...(unsureCount > 0 ? [t('studio.companyMap.tests.unsure', counted(unsureCount))] : []),
    ...(otherCount + unsureCount === 0 ? [t('studio.companyMap.tests.same', counted(count))] : []),
  ].join(' ')
}

const someOf = (t: TFunction, titles: readonly string[]): string =>
  formatList([...titles.slice(0, 3).map((title) => written(title)), ...(titles.length > 3 ? [t('studio.companyMap.message.more', counted(titles.length - 3))] : [])])

/** What is said before somebody takes a thing that they see only a part of. Null: they see all of what comes in. */
export function inPartWords(t: TFunction, entries: ReadonlyArray<Pick<StudioTakeEffect['entries'][number], 'title' | 'becomes' | 'inPart'>>): string | null {
  const titles = entries.flatMap(({ title, becomes, inPart }) => (inPart && becomes !== 'same' && becomes !== 'kept' ? [title] : []))
  return titles.length === 0 ? null : t('studio.companyMap.inPart', { names: someOf(t, titles) })
}

/** What the new version of the project is called: after what somebody took. */
export function messageWords(t: TFunction, map: CompanyMapVersionMark | null, titles: readonly string[], isNewer: boolean): string {
  const names = someOf(t, titles)
  return isNewer && map?.number != null ? t('studio.companyMap.message.newer', { version: formatNumber(map.number), names }) : t('studio.companyMap.message.taken', { names })
}

export interface MapProblem extends StudioProblem {
  isRefusal?: true
}
const REASONS: Readonly<Record<string, string>> = {
  newer_version: 'studio.companyMap.refused.newerVersion', newer_map: 'studio.companyMap.refused.newerMap', same_place_changed: 'studio.companyMap.refused.samePlace', broken_file: 'studio.companyMap.refused.broken',
  not_given: 'studio.companyMap.refused.notGiven', too_long: 'studio.companyMap.refused.tooLong',
}
const LIMITS: Readonly<Record<string, string>> = { studio_package_entries: 'studio.companyMap.refused.packageFull', company_map_entries: 'studio.companyMap.refused.mapFull' }
/** Reasons after which the page looks again: what the person saw is not so any more. */
export const isOld = (error: unknown): boolean => ['newer_version', 'newer_map', 'same_place_changed', 'not_given'].includes(reasonOf(error) ?? '')
export function companyMapProblem(_t: TFunction | null, error: unknown): MapProblem {
  const reason = REASONS[reasonOf(error) ?? '']
  if (reason) return { key: reason, isRefusal: true }
  const limit = codeOf(error) === 'limit_reached' ? LIMITS[detailString(error, 'limit') ?? ''] : undefined
  if (limit) return { key: limit, values: { max: formatNumber(detailNumber(error, 'max') ?? 0) }, isRefusal: true }
  if (codeOf(error) === 'not_found' || statusOf(error) === 404) return { key: 'studio.companyMap.refused.gone', isRefusal: true }
  return studioProblem(error)
}
