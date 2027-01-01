/**
 * The map of a system as a list (MAP-2): the same boxes in the same order with the same words and arrows as the picture, made from the
 * same `ShownMap`. It comes first on a phone, and is one press away everywhere.
 */
import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, ChevronUp, CircleAlert, Layers, Sparkles, SquareKanban } from 'lucide-react'
import { ShellLink } from '../components/parts'
import { openSheet } from '../components/sheet-address'
import { boxSheet } from './map-address'
import { KIND_ICONS } from './kind-icons'
import { openWords } from './map-feature-words'
import { hasOpen, type FeatureLook } from './map-features'
import { tiesOf, type ShownItem, type ShownMap } from './map-model'
import { lookedUp, workBeside, workWords } from './map-states'
import { boxWords, KIND_KEYS } from './map-words'

export interface MapListProps {
  map: ShownMap
  label: string
  current: string | null
  focus: { box: string; round: number } | null
  isOpen(id: string): boolean | null
  onPress(id: string, from: Element): void
  /** What stands under the open part: its text, its code and its work. */
  open: ReactNode
  /** The page of a work item. */
  itemHref(key: string): string
  /** DGN-4: the feature that the person looks at, whose parts stay strong, and what a press on one does; null is the list of all of a part. */
  look?: FeatureLook | null
  onFeature?(feature: string | null, box: string, from: Element): void
}

export function MapList({ map, label, current, focus, isOpen, onPress, open, itemHref, look = null, onFeature }: MapListProps) {
  const list = useRef<HTMLOListElement>(null)
  const focused = useRef(0)
  useEffect(() => {
    if (!focus || focused.current === focus.round) return
    const row = list.current?.querySelector<HTMLElement>(`[data-map-row="${CSS.escape(focus.box)}"]`)
    if (!row) return
    focused.current = focus.round
    row.focus({ preventScroll: true })
    row.scrollIntoView({ block: 'nearest' })
  }, [focus, map])
  const rowOf = (item: ShownItem): ReactNode => (
    <li key={item.id} data-strong={look ? look.strong.has(item.id) : undefined}>
      <Row map={map} item={item} isOpen={isOpen(item.id)} isCurrent={current === item.id} onPress={onPress} />
      {onFeature && item.is === 'box' && <RowFeatures item={item} look={look?.id ?? null} onFeature={onFeature} />}
      <RowWork item={item} itemHref={itemHref} />
      {item.is === 'box' && item.inside && (
        <>
          {open}
          {item.inside.length > 0 && <ol>{item.inside.map(rowOf)}</ol>}
        </>
      )}
    </li>
  )
  return <ol ref={list} className="map-list" aria-label={label} data-design-map-list={map.items.length}>{map.items.map(rowOf)}</ol>
}

function Row({ map, item, isOpen, isCurrent, onPress }: { map: ShownMap; item: ShownItem; isOpen: boolean | null; isCurrent: boolean; onPress: MapListProps['onPress'] }) {
  const { t } = useTranslation()
  const { about } = map
  const { name, called, line, state, mark } = boxWords(t, item, about)
  const looked = item.is === 'box' ? lookedUp(t, item.box, about) : null
  const ties = tiesOf(map, item.id)
  const Icon = item.is === 'group' ? Layers : KIND_ICONS[item.box.kind]
  const Sign = isOpen === null ? ChevronRight : isOpen ? ChevronUp : ChevronDown
  const arrows = (is: 'to' | 'from', list: typeof ties.to, key: string) => list.length > 0 && (
    <span className="map-row-arrows" data-ties={is}>{t(key)} {list.map(({ item: other, word }, i) => (
      <span key={other.id} data-map-row-arrow={other.id}>{i > 0 && ', '}<bdi>{boxWords(t, other).name}</bdi>{word !== null && <> (<bdi>{word}</bdi>)</>}</span>
    ))}</span>
  )
  return (
    <button type="button" className="map-row" aria-expanded={isOpen ?? undefined} aria-current={isCurrent ? 'true' : undefined} onClick={(event) => event.detail < 2 && onPress(item.id, event.currentTarget)} data-map-row={item.id} data-state={state?.is} data-shape={item.is === 'group' ? 'group' : item.box.kind}>
      <Icon aria-hidden="true" className="map-row-icon" />
      <span className="map-row-words">
        <span className="map-row-name" dir="auto">{name}</span>
        {called !== null && <span className="map-row-called" dir="ltr">{called}</span>}
        {line !== null && <span dir="auto">{line}</span>}
        <span className="map-row-facts">
          {/* without a line, what kind of part it is stands in its place */}
          {item.is === 'box' && item.box.line !== null && <span>{t(KIND_KEYS[item.box.kind])}</span>}
          {state && <span className="map-row-state" data-state={state.is}>{state.words}</span>}
          {looked && <span>{looked}</span>}
          {mark !== null && <span className="map-row-mark" data-map-mark=""><CircleAlert aria-hidden="true" />{mark}</span>}
        </span>
        {arrows('to', ties.to, 'specs.designMap.list.to')}
        {arrows('from', ties.from, 'specs.designMap.list.from')}
      </span>
      <Sign aria-hidden="true" className="map-row-sign rtl:-scale-x-100" />
    </button>
  )
}

/** So many features under a row before the rest is folded. */
const FEATURES = 6
/** The features that live on it, under its row, each a button of its own (DGN-4). */
function RowFeatures({ item, look, onFeature }: { item: ShownItem; look: string | null; onFeature: NonNullable<MapListProps['onFeature']> }) {
  const { t } = useTranslation()
  const { features } = item
  if (features.length === 0) return null
  const at = features.findIndex((f) => f.id === look)
  const shown = features.length <= FEATURES + 1 ? features : at < FEATURES ? features.slice(0, FEATURES) : [features[at]!, ...features.slice(0, FEATURES - 1)]
  const more = features.length - shown.length
  return (
    <ul className="map-row-features" data-map-row-features={item.id}>
      {shown.map((f) => (
        <li key={f.id}>
          <button type="button" className="map-feature-chip" aria-pressed={look === f.id} onClick={(event) => onFeature(f.id, item.id, event.currentTarget)} data-open={hasOpen(f) ? '' : undefined} data-map-feature={f.id}>
            <bdi>{f.title}</bdi>{hasOpen(f) && <span className="sr-only">, {openWords(t, f)}</span>}
          </button>
        </li>
      ))}
      {more > 0 && <li><button type="button" className="map-feature-chip" data-more="" onClick={(event) => onFeature(null, item.id, event.currentTarget)} data-map-feature="more">{t('specs.designMap.features.more', { count: more })}</button></li>}
    </ul>
  )
}

/** The items that somebody works on, under the row of the box, each a link of its own. */
function RowWork({ item, itemHref }: { item: ShownItem; itemHref: MapListProps['itemHref'] }) {
  const { t } = useTranslation()
  const { work, count } = workBeside(item)
  if (work.length === 0) return null
  const more = count - work.length
  return (
    <ul className="map-row-work" data-map-row-work={item.id}>
      {work.map((w) => {
        const Icon = w.run === null ? SquareKanban : Sparkles
        return (
          <li key={w.id}>
            <ShellLink href={itemHref(w.key)} data-map-work={w.key}>
              <Icon aria-hidden="true" />
              <span>{t('specs.designMap.work.open', { item: w.key, at: workWords(t, w), title: w.title })}</span>
            </ShellLink>
          </li>
        )
      })}
      {more > 0 && <li><button type="button" onClick={(event) => openSheet(boxSheet(item.id, 'work'), { from: event.currentTarget })} data-map-work-more={more}>{t('specs.designMap.work.more', { count: more })}</button></li>}
    </ul>
  )
}
