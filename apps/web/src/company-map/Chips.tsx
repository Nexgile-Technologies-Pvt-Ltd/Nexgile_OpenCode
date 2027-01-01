/** Small signs of an entry of the company map (CMP-4). Each says its word: nothing is said by colour alone. */
import { Calculator } from 'lucide-react'
import { formatList, formatNumber } from '../format'
import { entryName, kindWord } from '../studio/ontology/entry-words'
import type { MapItem } from '../studio/ontology/map-entry'
import { waits } from '../studio/ontology/map-store'
import { useMapText } from '../studio/ontology/map-text'
import { KIND_ICON } from '../studio/ontology/parts'
import { useSourceName } from './sources'

export const CHIP = 'inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-label-sm font-medium whitespace-nowrap'

/** "To decide" for everything that waits for a yes or a no. An outdated entry waits too, and that it does not count any more is what people have to know of it. */
export function StateChip({ item }: { item: Pick<MapItem, 'state' | 'leaving' | 'proposed'> }) {
  const t = useMapText()
  const { state } = item
  // it counts as before, and somebody wants it out
  const isLeaving = state === 'approved' && item.leaving === true
  const tone = state === 'approved' && !waits(item) ? 'bg-success-tint text-success' : state === 'outdated' ? 'bg-destructive-tint text-destructive' : state === 'removed' ? 'bg-sunken text-secondary' : 'bg-info-tint text-info'
  return <span className={`${CHIP} ${tone}`} data-map-state={state}>{isLeaving ? t('companyMap.state.leaving') : waits(item) && state !== 'outdated' ? t('companyMap.state.toDecide') : t(`studio.map.state.${state}`)}</span>
}

/** What a row of the list says below the name: what it is, and where it comes from. */
export function useRowWords(): (item: Pick<MapItem, 'kind' | 'sources'>) => string {
  const t = useMapText()
  const nameOf = useSourceName()
  return ({ kind, sources }) => {
    const names = [...new Set(sources.map(nameOf))]
    if (names.length === 0) return kindWord(t, kind)
    return names.length > 2 ? t('companyMap.row.sources', { kind: kindWord(t, kind), count: names.length, number: formatNumber(names.length) }) : t('companyMap.row.source', { kind: kindWord(t, kind), sources: formatList(names) })
  }
}

export function Row({ item, isWithOthers }: { item: MapItem; isWithOthers: boolean }) {
  const t = useMapText()
  const words = useRowWords()
  const Icon = KIND_ICON[item.kind] ?? Calculator
  return (
    <span className="flex min-w-0 items-start gap-2.5">
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-sunken text-secondary"><Icon aria-hidden="true" className="size-4" /></span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span dir="auto" className="text-label font-semibold wrap-anywhere">{entryName(item)}</span>
        <span dir="auto" className="text-label-sm text-secondary wrap-anywhere">{words(item)}{item.counts && waits(item) && <> · {t(item.state === 'approved' && item.leaving ? 'companyMap.row.leaving' : 'companyMap.row.change')}</>}{item.risk === 'high' && waits(item) && <> · <span className="font-medium whitespace-nowrap text-destructive">{t('studio.map.risk.high')}</span></>}</span>
        {isWithOthers && <span className="text-label-sm text-secondary">{t('companyMap.row.youDid')}</span>}
      </span>
      <StateChip item={item} />
    </span>
  )
}
