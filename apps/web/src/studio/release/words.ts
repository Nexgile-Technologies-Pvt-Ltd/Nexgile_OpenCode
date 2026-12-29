/** The words for a release, without React (STU-8). */
import type { TFunction } from 'i18next'
import type { StudioRelease, StudioReleaseNeed, StudioReleaseState } from '@nexgile/platform-client'
import { activeLanguage, formatDateTime, formatNumber, numberFormat } from '../../format'
import { whoWords, type Who } from '../who'

/** "refund 1.4.0" */
export const nameOf = ({ package: name, version }: Pick<StudioRelease, 'package' | 'version'>): string => `${name} ${version}`

/** Who it was, with the token through which they did it. */
export const nameOr = (t: TFunction, person: Who | null): string => whoWords(t, person, t('studio.releases.somebody'))

/** "97.6%", as the report itself says it. */
export const percentWords = (percent: number): string => numberFormat(activeLanguage(), { style: 'percent', maximumFractionDigits: 1 }).format(percent / 100)

/** What Runtimes have under this name came from another project, and this one takes its place. Null: it came from here, or there is nothing. */
export function elsewhereWords(t: TFunction, needs: readonly StudioReleaseNeed[], name: string): string | null {
  const from = needs.find((need) => need.code === 'number')?.elsewhere
  if (!from) return null
  // a project that is shut to the person, and not one that is gone
  if (from.shut) return t('studio.releases.need.number.elsewhereShut', { name, version: from.version })
  return from.project === null ? t('studio.releases.need.number.elsewhereGone', { name, version: from.version }) : t('studio.releases.need.number.elsewhere', { name, version: from.version, project: from.project })
}

/** What a person just did, and the state of the release up to which these words are true. */
export interface Said { words: string; holds?: StudioReleaseState }

/** A release goes through these from left to right, and never back. */
const WAY: readonly StudioReleaseState[] = ['asked', 'approved', 'refused', 'withdrawn', 'published', 'replaced', 'taken_back']

/** Somebody took the release further, so "it waits for a second person" is not true any more. */
export const isOver = ({ holds }: Said, state: StudioReleaseState): boolean => holds !== undefined && WAY.indexOf(state) > WAY.indexOf(holds)

/** How long a run takes, to compare it with another: "0.9 s", "12 s", "4.5 min". */
export function timeWords(t: TFunction, ms: number): string {
  const seconds = ms / 1000
  if (seconds >= 119.5) return t('studio.releases.report.team.minutes', { number: formatNumber(Math.round(seconds / 6) / 10) })
  return t('studio.releases.report.team.seconds', { number: formatNumber(seconds < 9.95 ? Math.round(seconds * 10) / 10 : Math.round(seconds)) })
}

/** The last thing that happened, with who did it and when: "Olivia Owner approved it on 25 December 2026, 14:05." */
export function stateWords(t: TFunction, { state, asked, reviewed, published, takenBack }: StudioRelease): string {
  const words = (key: string, said: { by: Who | null; at: string } | null) => t(key, { name: nameOr(t, said?.by ?? null), time: formatDateTime((said ?? asked).at) })
  switch (state) {
    case 'asked': return words('studio.releases.happened.asked', asked)
    // without a second person: for tests
    case 'approved': return reviewed ? words('studio.releases.happened.approved', reviewed) : words('studio.releases.happened.asked', asked)
    case 'published': return words('studio.releases.happened.published', published)
    case 'taken_back': return words('studio.releases.happened.takenBack', takenBack)
    case 'refused': return words('studio.releases.happened.refused', reviewed)
    case 'replaced': return t('studio.releases.happened.replaced')
    case 'withdrawn': return t('studio.releases.happened.withdrawn')
  }
}
