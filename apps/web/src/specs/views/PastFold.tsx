/** The one line that stands for the work from before in the lists, on the board and on the roadmap (PAS-2): how much there is, and the way to show and fold it. */
import { useTranslation } from 'react-i18next'
import { History } from 'lucide-react'
import type { ViewFilters } from './model/query-url'

/** `count`: so many of them match the other filters; null while they are counted. */
export function PastFold({ count, shows, onChange }: { count: number | null; shows: ViewFilters['fromPast']; onChange(shows: ViewFilters['fromPast']): void }) {
  const { t } = useTranslation()
  if (count === null || (count === 0 && shows !== 'only')) return null
  return (
    <p className="flex min-w-0" data-past-fold={shows ?? 'folded'} data-past-count={count}>
      <button
        type="button"
        className="-ms-2 inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-start text-label-sm text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11"
        onClick={() => onChange(shows ? undefined : 'with')}
        data-past-toggle=""
      >
        <History aria-hidden="true" className="size-4 shrink-0" />
        <span>{t(shows === 'only' ? 'specs.views.past.only' : shows ? 'specs.views.past.hide' : 'specs.views.past.show', { count })}</span>
      </button>
    </p>
  )
}
