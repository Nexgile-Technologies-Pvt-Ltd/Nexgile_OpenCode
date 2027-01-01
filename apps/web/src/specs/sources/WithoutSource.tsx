/**
 * TRC-7: at the top of the Sources tab of a requirements document whose project wants a source for every requirement:
 * how many have one, and on a press those without, each with the way to its place in the text and **Add source** for
 * people who may. An entry goes as soon as a source stands on the requirement or on one of its criteria.
 */
import { useTranslation } from 'react-i18next'
import type { RequirementPlaces } from '@nexgile/spec-model/source-coverage'
import { SecondaryButton } from '../../pages/page-parts'
import { useKeptMost } from '../../shell/kept-place'
import type { Coverage } from './coverage'
import { placeName } from './model'

/** Entries shown at first, and with each press on Show more. */
const STEP = 50

export interface WithoutSourceProps {
  coverage: Coverage
  /** Those without a source are listed. */
  open: boolean
  onOpen(open: boolean): void
  onPlace(anchor: string): void
  /** Null for people who may not add sources here. */
  onAdd: ((anchor: string) => void) | null
}

export function WithoutSource({ coverage, open, onOpen, onPlace, onAdd }: WithoutSourceProps) {
  const { t } = useTranslation()
  const [limit, setLimit] = useKeptMost('without-source', STEP)
  const { requirements, missing } = coverage
  if (requirements === 0) return null
  const listed = open && missing.length > 0
  const name = (r: RequirementPlaces) => placeName({ id: r.id, kind: 'requirement', text: r.title, ...(/~\d+$/.test(r.id) ? { repeated: true as const } : {}) }, t)
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md bg-info/10 px-2 py-2 text-label-sm" data-source-coverage={`${requirements - missing.length}/${requirements}`}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 basis-40 font-medium">
          {missing.length === 0 ? t('specs.sources.without.all') : t('specs.sources.without.counts', { count: requirements, withSource: requirements - missing.length })}
        </p>
        {missing.length > 0 && (
          <SecondaryButton className="h-8 px-3 text-label-sm" aria-pressed={listed} onClick={() => onOpen(!open)} data-sources-without-toggle="">
            {t('specs.sources.without.only')}
          </SecondaryButton>
        )}
      </div>
      {listed && (
        <>
          <ul className="flex min-w-0 flex-col divide-y divide-border" aria-label={t('specs.sources.without.title')} data-sources-without={missing.length}>
            {missing.slice(0, limit).map((r) => (
              <li key={r.id} className="flex min-w-0 flex-wrap items-start gap-2 py-1.5" data-without-source={r.id}>
                <button type="button" className="min-w-0 flex-1 basis-40 rounded px-1 py-0.5 text-left wrap-anywhere hover:bg-foreground/[0.06]" onClick={() => onPlace(r.id)} data-without-place="">
                  <span className="font-medium">{name(r)}</span> <span dir="auto" className="text-foreground/70">{r.title}</span>
                </button>
                {onAdd && (
                  <SecondaryButton className="h-7 px-2 text-label-sm" onClick={() => onAdd(r.id)} aria-label={t('specs.sources.without.addTo', { place: name(r) })} data-without-add="">
                    {t('specs.sources.add.action')}
                  </SecondaryButton>
                )}
              </li>
            ))}
          </ul>
          {missing.length > limit && (
            <SecondaryButton className="h-8 w-fit px-3 text-label-sm" onClick={() => setLimit(limit + STEP)} data-without-more="">
              {t('specs.sourcesToCheck.more')}
            </SecondaryButton>
          )}
        </>
      )}
    </div>
  )
}
