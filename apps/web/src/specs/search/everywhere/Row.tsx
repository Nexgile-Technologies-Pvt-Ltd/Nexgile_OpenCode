/** EAS-5: one result in the list: what it is, where the words are, how old it is, and the words themselves. */
import { memo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SearchEverywhereItem } from '@nexgile/platform-client'
import { Check } from 'lucide-react'
import { CodeTodayNote } from '../../components/CodeTodayNote'
import { KeyBadge } from '../../components/parts'
import { OnlyYouSign } from '../../knowledge/private/OnlyYouSign'
import { cellWords } from '../../places/model'
import { useVersionTimes } from '../../versions/parts'
import { Snippet } from '../Snippet'
import { dayOf, iconOf, itemKeyOf, kindOf, placeOf, programmeOf, projectOf, titleOf, urlOf } from './model'

const BADGE = 'inline-flex min-w-0 max-w-full items-center rounded-md px-1.5 py-0.5 text-label-sm wrap-anywhere'

export interface RowProps {
  item: SearchEverywhereItem
  orgSlug: string
  /** What tells it from another one of its name. */
  tell: string | undefined
  /** The key of its project is shown: more than one is searched. */
  withProject: boolean
  /** RPL-7: the name of the place whose state is shown. */
  inPlace: string | null
  /** The passage of the chosen result stands beside the list, which is one stop of the Tab key then. */
  isBeside: boolean
  isChosen: boolean
  onChoose(item: SearchEverywhereItem): void
  onOpen(item: SearchEverywhereItem): void
}

export const Row = memo(function Row({ item, orgSlug, tell, withProject, inPlace, isBeside, isChosen, onChoose, onOpen }: RowProps) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const Icon = iconOf(item.tab)
  const key = itemKeyOf(item)
  const project = projectOf(item)
  const programme = programmeOf(item)
  const hit = item.kind === 'passage' ? item.hit : null
  const where = placeOf(item)
  return (
    // Its line chooses it for the panel beside the list, its name opens it: the keyboard has both, by the focus and by Enter
    <li
      className={`flex min-w-0 gap-3 border-s-2 px-4 py-3 sm:px-5 ${isBeside ? 'cursor-pointer' : ''} ${isBeside && isChosen ? 'border-s-accent bg-accent-tint/50' : 'border-s-transparent hover:bg-fill-hover/50'}`}
      onClick={isBeside ? () => onChoose(item) : undefined}
      data-search-result={item.tab ?? 'project'}
      data-search-chosen={isBeside && isChosen ? '' : undefined}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <a
            href={urlOf(item)}
            tabIndex={isBeside && !isChosen ? -1 : undefined}
            className="min-w-0 rounded-sm py-0.5 text-label font-semibold wrap-anywhere underline-offset-4 hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            onFocus={() => onChoose(item)}
            onClick={(event) => {
              if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
              event.preventDefault()
              onOpen(item)
            }}
            dir="auto"
            data-search-result-link=""
          >
            {key && <><span className="font-mono text-label-sm font-medium">{key}</span>{' '}</>}
            {titleOf(t, item, tell)}
          </a>
          <span className={`${BADGE} bg-sunken`} data-search-kind="">{t(kindOf(item))}</span>
          {withProject && project.key && <KeyBadge projectKey={project.key} />}
          {item.kind === 'knowledge' && item.projectKey === null && <span className={`${BADGE} bg-sunken`}>{t('specs.knowledge.search.orgFile')}</span>}
          {programme && <span className={`${BADGE} bg-accent-tint text-accent`} data-search-programme="">{programme}</span>}
          {item.kind === 'knowledge' && item.hit.private && <OnlyYouSign />}
          {'past' in item && item.past && <span className={`${BADGE} bg-info-tint text-info`} data-search-past="">{t(pastOf(item))}</span>}
          {hit?.objectType === 'comment' && hit.anchor.resolved && (
            <span className={`${BADGE} gap-1 bg-sunken text-muted-foreground`} data-search-resolved=""><Check aria-hidden="true" className="size-3 shrink-0" />{t('specs.search.result.resolved')}</span>
          )}
          <span className="min-w-0 text-label-sm text-muted-foreground wrap-anywhere sm:ms-auto" data-search-where="">
            {where && <span dir="auto">{where}, </span>}
            {dayOf(t, item)}
          </span>
        </div>
        {inPlace !== null && hit?.place && <p className="min-w-0 text-label-sm font-medium wrap-anywhere" data-search-in-place={hit.place.state}>{t('specs.search.result.inPlace', { place: inPlace, state: cellWords(hit.place, t, day) })}</p>}
        {item.kind === 'named' ? <Said>{t('specs.search.all.byName')}</Said> : <Snippet snippet={item.kind === 'passage' ? item.hit.snippet : item.snippet} escapes={item.kind === 'passage'} className="line-clamp-3" />}
        {!isBeside && hit && <TodayOfCode hit={hit} orgSlug={orgSlug} />}
      </div>
    </li>
  )
})

const Said = ({ children }: { children: ReactNode }) => <p className="text-label-sm text-muted-foreground">{children}</p>

/** Why it counts no more, as far as the kind says it: the panel names the file that holds instead, or since when. */
const pastOf = (item: SearchEverywhereItem): string =>
  item.kind === 'knowledge' ? (item.hit.replacedBy ? 'specs.search.all.pastReplaced' : item.hit.withdrawn ? 'specs.search.all.pastWithdrawn' : 'specs.search.all.past') : 'specs.search.all.past'

/** The rules in the words shown that the code does not follow today. */
export function TodayOfCode({ hit, orgSlug }: { hit: Extract<SearchEverywhereItem, { kind: 'passage' }>['hit']; orgSlug: string }) {
  return hit.codeToday?.map(({ place, known }) => (
    <div key={place} className="flex min-w-0 flex-col gap-1 text-label-sm" data-search-code-today={place}>
      <span className="min-w-0 font-medium wrap-anywhere" dir="auto">{place}</span>
      <CodeTodayNote today={known} at={{ orgSlug, projectKey: hit.projectKey }} />
    </div>
  ))
}
