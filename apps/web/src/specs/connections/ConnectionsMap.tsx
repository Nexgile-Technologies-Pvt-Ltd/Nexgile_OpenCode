/**
 * The map of connections (LNK-2): boxes at the places of `map-layout.ts` with the lines behind them. A box is a button; one of them is in
 * the order of the Tab key, and the arrow keys go along the lines from there. What is not proved has an orange border, a dashed line and a
 * word. The list beside it (`ConnectionsList.tsx`) holds the same things.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { ConnectionKind, OpenConnectionNode } from '@nexgile/platform-client'
import { groupId, groupWords, isUnproved, KINDS_KEYS, lineWords, titleOf, wholeTitle, type ShownConnections, type ShownGroup, type WordsAt } from './connections-model'
import { KIND_ICONS } from './kind-icons'
import { isMapKey, layoutMap, linePath, nextBox, type PlacedBox } from './map-layout'

export interface ConnectionsMapProps {
  shown: ShownConnections
  /** What there is for the map, in pixels. */
  width: number
  words: WordsAt
  /** The box that gets the focus: the person came back from it. */
  focus: string | null
  onOpen(node: OpenConnectionNode): void
  onUnfold(kind: ConnectionKind): void
  /** It is drawn. */
  onShown?(): void
}

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

export function ConnectionsMap({ shown, width, words, focus, onOpen, onUnfold, onShown }: ConnectionsMapProps) {
  const { t } = words
  const id = useId()
  const layout = useMemo(() => layoutMap({ things: shown.things, ties: shown.ties, start: shown.start.ref, width }), [shown.things, shown.ties, shown.start.ref, width])
  const nodes = useMemo(() => new Map([shown.start, ...shown.groups.flatMap((g) => g.nodes)].map((node) => [node.ref, node])), [shown])
  const [held, setHeld] = useState<string | null>(focus)
  /** The box whose lines are drawn stronger: under the pointer, or with the focus. */
  const [near, setNear] = useState<string | null>(null)
  const current = held !== null && layout.boxes.some((b) => b.id === held) ? held : shown.start.ref
  const canvas = useRef<HTMLDivElement>(null)
  const boxOf = (box: string) => canvas.current?.querySelector<HTMLElement>(`[data-map-box="${CSS.escape(box)}"]`) ?? null

  useEffect(() => {
    if (focus === null) return
    const box = boxOf(focus)
    box?.focus({ preventScroll: true })
    box?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [focus])
  const isShown = useRef(false)
  useBeforePaint(() => {
    if (isShown.current) return
    isShown.current = true
    onShown?.()
  })

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!isMapKey(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    // from the box that has the focus: a key that is held down can come before the map is drawn again
    const next = nextBox(layout, (event.target as HTMLElement).dataset.mapBox ?? current, event.key)
    if (next === null) return
    setHeld(next)
    const box = boxOf(next)
    box?.focus({ preventScroll: true })
    box?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  return (
    <div className="connections-map" role="group" aria-label={t('specs.connections.map.label', { count: shown.count })} aria-describedby={`${id}-keys`} onKeyDown={onKeyDown} data-connections-map={shown.count}>
      <p id={`${id}-keys`} className="sr-only">{t('specs.connections.map.keys')}</p>
      {/* the columns are the same in every language */}
      <div ref={canvas} dir="ltr" className="connections-canvas" style={{ width: layout.width, height: layout.height }}>
        <svg aria-hidden="true" width={layout.width} height={layout.height} className="connections-lines">
          {layout.lines.map((line, i) => (
            <path key={`${line.from} ${line.to}`} d={linePath(line.points)} data-map-line={`${line.from} ${line.to}`} data-unproved={shown.ties[i]?.isUnproved ? '' : undefined} data-near={near !== null && (line.from === near || line.to === near) ? '' : undefined} />
          ))}
        </svg>
        {layout.boxes.map((box) => {
          const node = nodes.get(box.id)
          const group = node ? undefined : shown.groups.find((g) => groupId(g.kind) === box.id)
          const shared = {
            tabIndex: box.id === current ? 0 : -1,
            onFocus: () => {
              setHeld(box.id)
              setNear(box.id)
            },
            onBlur: () => setNear(null),
            onPointerEnter: () => setNear(box.id),
            onPointerLeave: () => setNear(null),
          }
          if (node) return <Box key={box.id} box={box} node={node} isStart={box.id === shown.start.ref} words={words} onOpen={() => onOpen(node)} {...shared} />
          return group ? <GroupBox key={box.id} box={box} group={group} words={words} onUnfold={() => onUnfold(group.kind)} {...shared} /> : null
        })}
      </div>
    </div>
  )
}

interface BoxProps {
  box: PlacedBox
  words: WordsAt
  tabIndex: number
  onFocus(): void
  onBlur(): void
  onPointerEnter(): void
  onPointerLeave(): void
}
const placeOfBox = ({ x, y, width, height }: PlacedBox) => ({ left: x, top: y, width, height })

function Box({ box, node, isStart, words, onOpen, ...rest }: BoxProps & { node: OpenConnectionNode; isStart: boolean; onOpen(): void }) {
  const Icon = KIND_ICONS[node.kind]
  const [line, title, whole] = [lineWords(node, words), titleOf(node), wholeTitle(node)]
  return (
    <button
      type="button"
      {...rest}
      onClick={onOpen}
      className="connections-box"
      style={placeOfBox(box)}
      title={`${line}\n${whole}`}
      aria-label={`${line}: ${whole}`}
      aria-current={isStart ? 'true' : undefined}
      data-map-box={box.id}
      data-map-kind={node.kind}
      data-unproved={isUnproved(node) ? '' : undefined}
    >
      <span className="connections-box-line">
        <Icon aria-hidden="true" />
        {/* the blank keeps the two lines apart for who reads them as one */}
        <span>{line} </span>
      </span>
      <span className="connections-box-title" dir="auto">{title}</span>
    </button>
  )
}

function GroupBox({ box, group, words, onUnfold, ...rest }: BoxProps & { group: ShownGroup; onUnfold(): void }) {
  const Icon = KIND_ICONS[group.kind]
  const Fold = group.isOpen ? ChevronDown : ChevronRight
  const said = groupWords(group, words)
  return (
    <button
      type="button"
      {...rest}
      onClick={onUnfold}
      aria-expanded={group.isOpen === true}
      className="connections-box connections-group"
      style={placeOfBox(box)}
      title={said}
      data-map-box={box.id}
      data-map-kind={group.kind}
      data-map-group={group.count}
      data-unproved={group.isUnproved ? '' : undefined}
    >
      {/* the second line names the kind again, with the number: that is enough to be read out */}
      <span className="connections-box-line" aria-hidden="true">
        <Icon />
        <span>{words.t(KINDS_KEYS[group.kind])}</span>
        <Fold className="ms-auto rtl:rotate-180" />
      </span>
      <span className="connections-box-title">{said}</span>
    </button>
  )
}

/** For the sheet: what the map says of itself while it is not there. */
export function useWords(now: number): WordsAt {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return useMemo(() => ({ t, locale, now }), [t, locale, now])
}
