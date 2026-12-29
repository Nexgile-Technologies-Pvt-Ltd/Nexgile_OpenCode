/** What other organisations gave, below the own projects and those of Nexgile (LIB-4). The search and the filters of the page hold for it too; the service looks. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_GIVEN_LIMITS } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { LoadingRows } from '../../../shell/LoadingState'
import { MoreButton, Problem } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { SECTION_TITLE } from '../../layout'
import { GRID, ProjectCard } from '../ProjectCard'
import { givenOnShelf } from '../shelf'
import type { GivenShelf } from './use-given'

export function OthersShelf({ client, shelf, orgSlug, mayUse, isFiltered }: { client: StudioClient; shelf: GivenShelf; orgSlug: string; mayUse: boolean; isFiltered: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { projects, found, isNear, error, reading, hasMore, more, again } = shelf
  const left = Math.min(STUDIO_GIVEN_LIMITS.page, found - (projects?.length ?? 0))
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3" data-store-shelf="others" data-count={found} aria-busy={reading || undefined}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 id={id} className={SECTION_TITLE}>{t('studio.store.from.others')}</h2>
        <p className="max-w-5xl text-label-sm text-secondary">{t('studio.gift.shelf.about')}</p>
      </div>
      {isNear && <p className="text-label-sm" data-store-near="others">{t('studio.store.find.near')}</p>}
      {projects && projects.length > 0 && <ul role="list" aria-labelledby={id} className={GRID}>{projects.map((given) => <ProjectCard key={`${given.id} ${given.number}`} client={client} one={givenOnShelf(given)} orgSlug={orgSlug} mayUse={mayUse} />)}</ul>}
      {projects?.length === 0 && error === null && <p className="text-label-sm" data-others-none="">{isFiltered ? t('studio.gift.shelf.noneFound') : t('studio.gift.shelf.none')}</p>}
      {!projects && error === null && <LoadingRows label={t('studio.gift.shelf.loading')} />}
      {error !== null && <Problem error={error} onRetry={again} />}
      {hasMore && error === null && <MoreButton reading={reading} onMore={more} className="self-center" data-others-more="">{t('studio.store.find.more', { count: left, number: formatNumber(left) })}</MoreButton>}
    </section>
  )
}
