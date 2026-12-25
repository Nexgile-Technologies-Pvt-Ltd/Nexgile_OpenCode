/** The words for a release, without React (STU-8). */
import type { TFunction } from 'i18next'
import type { StudioRelease } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'

/** "refund 1.4.0" */
export const nameOf = ({ package: name, version }: Pick<StudioRelease, 'package' | 'version'>): string => `${name} ${version}`

/** An account that is gone, or one that has no name. */
export const nameOr = (t: TFunction, person: { name: string | null } | null): string => person?.name ?? t('studio.releases.somebody')

/** The last thing that happened, with who did it and when: "Olivia Owner approved it on 25 December 2026, 14:05." */
export function stateWords(t: TFunction, { state, asked, reviewed, published, takenBack }: StudioRelease): string {
  const words = (key: string, said: { by: { name: string | null } | null; at: string } | null) => t(key, { name: nameOr(t, said?.by ?? null), time: formatDateTime((said ?? asked).at) })
  switch (state) {
    case 'asked': return words('studio.releases.happened.asked', asked)
    // without a second person: for tests
    case 'approved': return reviewed ? words('studio.releases.happened.approved', reviewed) : words('studio.releases.happened.asked', asked)
    case 'published': return words('studio.releases.happened.published', published)
    case 'taken_back': return words('studio.releases.happened.takenBack', takenBack)
    case 'refused': return words('studio.releases.happened.refused', reviewed)
    case 'withdrawn': return t('studio.releases.happened.withdrawn')
  }
}
