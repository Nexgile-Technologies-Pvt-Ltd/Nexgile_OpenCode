/**
 * The map of a system as a list (MAP-2): the same boxes in the same order with the same words and arrows as the picture, made from the
 * same `ShownMap`. It comes first on a phone, and is one press away everywhere.
 */
import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, ChevronUp, Layers } from 'lucide-react'
import { KIND_ICONS } from './kind-icons'
import { tiesOf, type ShownItem, type ShownMap } from './map-model'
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
}

export function MapList({ map, label, current, focus, isOpen, onPress, open }: MapListProps) {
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
    <li key={item.id}>
      <Row map={map} item={item} isOpen={isOpen(item.id)} isCurrent={current === item.id} onPress={onPress} />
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
  const { name, line, state } = boxWords(t, item)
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
        {line !== null && <span dir="auto">{line}</span>}
        <span className="map-row-facts">
          {item.is === 'box' && <span>{t(KIND_KEYS[item.box.kind])}</span>}
          {state && <span className="map-row-state" data-state={state.is}>{state.words}</span>}
        </span>
        {arrows('to', ties.to, 'specs.designMap.list.to')}
        {arrows('from', ties.from, 'specs.designMap.list.from')}
      </span>
      <Sign aria-hidden="true" className="map-row-sign rtl:-scale-x-100" />
    </button>
  )
}
