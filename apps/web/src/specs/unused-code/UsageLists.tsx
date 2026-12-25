/** What production called, as lists that a person imported (DBR-8): each with its period, and how many of its names are in the repository that is shown. */
import { useTranslation } from 'react-i18next'
import { UNUSED_CODE_LIMITS, type UsageList } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { dayWords } from '../config-tables/model'
import { LIST_KIND_KEYS } from './model'

export interface UsageListsProps {
  lists: readonly UsageList[]
  mayImport: boolean
  /** The name of the list that this person just imported. */
  said: string | null
  onImport(): void
  onRemove(list: UsageList): void
}

/**
 * How much of a list is about this repository. Of a coverage file only what names unused code is counted: the page does not
 * know of the rest whether it is in the repository.
 */
function matchedWords(t: ReturnType<typeof useTranslation>['t'], kind: UsageList['kind'], matched: number): string {
  if (kind === 'coverage') return matched === 0 ? t('specs.unusedCode.lists.noUnused') : t('specs.unusedCode.lists.unused', { count: matched, names: formatNumber(matched) })
  return matched === 0 ? t('specs.unusedCode.lists.noMatch') : t('specs.unusedCode.lists.matched', { count: matched, names: formatNumber(matched) })
}

/** Which services of the repository a list is about, and that it says nothing of the others. */
function serviceWords(t: ReturnType<typeof useTranslation>['t'], { known, knownTotal, others }: NonNullable<UsageList['services']>): string {
  if (knownTotal === 0) return t('specs.unusedCode.lists.servicesUnclear')
  const names = known.map((folder) => folder || t('specs.unusedCode.lists.rootService'))
  const more = knownTotal - known.length
  if (more > 0) names.push(t('specs.unusedCode.lists.moreServices', { count: more, more: formatNumber(more) }))
  return t('specs.unusedCode.lists.services', { count: others, others: formatNumber(others), names: formatList(names) })
}

export function UsageLists({ lists, mayImport, said, onImport, onRemove }: UsageListsProps) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="usage-lists" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} data-usage-lists={lists.length}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-3xl">
          <h2 id="usage-lists" className="text-label-lg font-semibold">{t('specs.unusedCode.lists.title')}</h2>
          <p className="text-label-sm text-foreground/70">{t('specs.unusedCode.lists.intro')}</p>
        </div>
        {mayImport && <SecondaryButton onClick={onImport} data-usage-import="">{t('specs.unusedCode.lists.import')}</SecondaryButton>}
      </div>
      <p role="status" className="text-label-sm empty:hidden" data-usage-imported={said ?? undefined}>{said && t('specs.unusedCode.lists.imported', { list: said })}</p>
      {lists.length === 0 ? (
        <p className="text-label-sm" data-usage-none="">{t(mayImport ? 'specs.unusedCode.lists.none' : 'specs.unusedCode.lists.noneReader')}</p>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
          {lists.map((list) => (
            <li key={list.id} className="flex min-w-0 flex-col gap-2 p-3 text-label-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4" data-usage-list={list.name} data-usage-short={list.short ? '' : undefined}>
              <div className="flex min-w-0 flex-col gap-0.5">
                <h3 className="font-medium wrap-anywhere"><bdi>{list.name}</bdi></h3>
                <p className="text-foreground/80">
                  {t(LIST_KIND_KEYS[list.kind])} {t('specs.unusedCode.lists.period', { from: dayWords(list.from), to: dayWords(list.to) })}
                </p>
                {list.short && <p className="font-medium">{t('specs.unusedCode.lists.short', { months: UNUSED_CODE_LIMITS.wholeYearMonths })}</p>}
                <p className="text-foreground/70">
                  {t('specs.unusedCode.lists.names', { count: list.entries, names: formatNumber(list.entries), called: formatNumber(list.seen) })}
                  {list.matched !== null && <span data-usage-matched={list.matched}> {matchedWords(t, list.kind, list.matched)}</span>}
                </p>
                {list.services && <p className="wrap-anywhere" data-usage-services={list.services.knownTotal}>{serviceWords(t, list.services)}</p>}
                <p className="text-foreground/70">{list.importedBy?.name ? t('specs.unusedCode.lists.importedBy', { when: formatDateTime(list.importedAt), name: list.importedBy.name }) : t('specs.unusedCode.lists.importedAt', { when: formatDateTime(list.importedAt) })}</p>
              </div>
              {mayImport && <SecondaryButton className="shrink-0 self-start" onClick={() => onRemove(list)} aria-label={t('specs.unusedCode.lists.removeOf', { list: list.name })} data-usage-remove={list.name}>{t('specs.unusedCode.lists.remove')}</SecondaryButton>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
