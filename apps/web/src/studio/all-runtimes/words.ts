/** The words and small sums of the page over all Runtimes (OBS-5). */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_ALL_RUNTIMES_LIMITS as L, type StudioAllRuntimes, type StudioAreaLine, type StudioNumberWhy } from '@nexgile/platform-client'
import { activeLanguage, formatNumber, numberFormat } from '../../format'
import { ownerWords } from '../agents/register/registry-words'

export const WHY: Readonly<Record<StudioNumberWhy, string>> = { not_known: 'studio.allRuntimes.why.not_known', kept_back: 'studio.allRuntimes.why.kept_back' }
export const BUDGET_WORDS = { month: 'studio.allRuntimes.budget.month', week: 'studio.allRuntimes.budget.week', day: 'studio.allRuntimes.budget.day' } as const

export const lineKey = ({ runtime, area }: Pick<StudioAreaLine, 'runtime' | 'area'>): string => `${runtime.id} ${area ?? ''}`
export const placeWords = (t: TFunction, { runtime, area }: { runtime: { name: string }; area: string | null }): string =>
  area === null ? written(runtime.name) : t('studio.allRuntimes.place', { runtime: written(runtime.name), area: written(area) })

/** The Console adds up the cost of so many days at most; of a longer time it shows the months. */
export const CONSOLE_DAYS = 90
/** A page of an area in the Console of a Runtime: `https://agents.example.com/areas/finance/runs?state=waiting`. */
export const consolePath = (console: string, area: string, page: string): string => `${console.replace(/\/+$/, '')}/areas/${encodeURIComponent(area)}/${page}`

/** In a hundred. Null: nothing was done. */
export const shareOf = (part: number, all: number): number | null => (all > 0 ? (part / all) * 100 : null)
const SIGNED = { maximumFractionDigits: 1, signDisplay: 'exceptZero' } as const
export const percentWords = (percent: number): string => numberFormat(activeLanguage(), { style: 'percent', maximumFractionDigits: 1 }).format(percent / 100)

export interface Change {
  words: string
  /** Which way it went, for whoever does not see the sign: `same` when it is nothing with one digit after the point. */
  way: 'more' | 'less' | 'same'
}
const wayOf = (value: number): Change['way'] => (Math.abs(value) < 0.05 ? 'same' : value > 0 ? 'more' : 'less')

/** "+12 %": what is known of now against before. Null: nothing was there before, so it cannot be compared. */
export function changeOf(now: number, before: number | undefined): Change | null {
  if (before === undefined || before === 0) return null
  const value = ((now - before) / before) * 100
  return { words: numberFormat(activeLanguage(), { style: 'percent', ...SIGNED }).format(value / 100), way: wayOf(value) }
}
/** "−0.3": the share of the failed runs in points. */
export function pointsOf(now: { runs: number; failed: number }, before: { runs: number; failed: number } | null): Change | null {
  const [last, first] = [shareOf(now.failed, now.runs), before && shareOf(before.failed, before.runs)]
  if (last === null || first === null) return null
  return { words: numberFormat(activeLanguage(), SIGNED).format(last - first), way: wayOf(last - first) }
}

export const hasManyFailed = ({ runs, failed }: Pick<StudioAreaLine, 'runs' | 'failed'>): boolean => runs.value !== null && failed.value !== null && (shareOf(failed.value, runs.value) ?? 0) > L.manyFailed
export const isPoor = ({ quality }: Pick<StudioAreaLine, 'quality'>): boolean => quality.value !== null && Number(quality.value) < L.lowQuality

export const ownersWords = (t: TFunction, { owners, moreOwners }: Pick<StudioAreaLine, 'owners' | 'moreOwners'>): string =>
  [...owners.map((owner) => ownerWords(t, owner)), ...(moreOwners > 0 ? [t('studio.agents.more', { count: moreOwners, number: formatNumber(moreOwners) })] : [])].join(', ')

const folded = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
/** The lines whose names have all of these words: the Runtime, the area, the unit and who answers. */
export function linesWith(lines: readonly StudioAreaLine[], search: string): readonly StudioAreaLine[] {
  const words = folded(search).split(/\s+/).filter(Boolean)
  if (words.length === 0) return lines
  return lines.filter(({ runtime, area, unit, owners }) => {
    const text = folded([runtime.name, area ?? '', unit?.name ?? '', ...owners.map(({ name }) => name ?? '')].join('\n'))
    return words.every((word) => text.includes(word))
  })
}

/** Whether a line has a number that is not there, for the note that says what these words mean. */
export const lacks = (lines: StudioAllRuntimes['lines'], why: StudioNumberWhy): boolean =>
  lines.some(({ agents, runs, failed, costUsd, quality, waiting, budget }) => [agents, runs, failed, costUsd, quality, waiting, budget].some((one) => one.why === why))
