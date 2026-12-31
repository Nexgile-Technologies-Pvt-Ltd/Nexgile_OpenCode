/**
 * The map of connections (LNK-2): boxes at the places of `map-layout.ts` with the lines behind them. A box is a button; one of them is in
 * the order of the Tab key, and the arrow keys go along the lines from there. What is not proved has an orange border, a dashed line and a
 * word. The list beside it (`ConnectionsList.tsx`) holds the same things.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, Plus } from 'lucide-react'
import type { ConnectionKind, OpenConnectionNode } from '@nexgile/platform-client'
import { inLetters } from '../components/text-scale'
import { GAP_KEYS, gapId, groupId, groupWords, isUnproved, KINDS_KEYS, lineWords, placeNumberOf, spokenTitle, titleOf, wholeTitle, type Gap, type ShownConnections, type ShownGroup, type WordsAt } from './connections-model'
import { KIND_ICONS } from './kind-icons'
import { isMapKey, layoutMap, linePath, nextBox, type PlacedBox } from './map-layout'

export interface ConnectionsMapProps {
  shown: ShownConnections
  /** What there is for the map, in pixels at letters of 16. */
  width: number
  words: WordsAt
  /** The box that gets the focus: the person came back from it. */
  focus: string | null
  onOpen(node: OpenConnectionNode): void
  onUnfold(kind: ConnectionKind): void
  gaps: GapsAt
  /** It is drawn. */
  onShown?(): void
}

/** Leads to what fills a gap; `from` is the box that was pressed. */
export type Maker = (from: HTMLElement) => void
/** What makes the things that are missing. */
export interface GapsAt {
  /** Null where this person may not make it. */
  makerOf(gap: Gap): Maker | null
  /** The one that was pressed and is on its way. */
  busy: Gap | null
}

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

export function ConnectionsMap({ shown, width, words, focus, onOpen, onUnfold, gaps, onShown }: ConnectionsMapProps) {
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

  const standing = useRef(current)
  standing.current = current
  // the name of the sheet has the focus when it opens: an arrow key leads from there into the map, past the buttons between them
  useEffect(() => {
    const sheet = canvas.current?.closest('[data-side-sheet]')
    const intoMap = (event: Event) => {
      const { key, target, altKey, ctrlKey, metaKey, shiftKey } = event as globalThis.KeyboardEvent
      if (!isMapKey(key) || altKey || ctrlKey || metaKey || shiftKey || !(target as Element).matches('[data-sheet-title]')) return
      event.preventDefault()
      boxOf(standing.current)?.focus()
    }
    sheet?.addEventListener('keydown', intoMap)
    return () => sheet?.removeEventListener('keydown', intoMap)
  }, [])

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
      <div ref={canvas} dir="ltr" className="connections-canvas" style={{ width: inLetters(layout.width), height: inLetters(layout.height) }}>
        <svg aria-hidden="true" viewBox={`0 0 ${layout.width} ${layout.height}`} style={{ width: inLetters(layout.width), height: inLetters(layout.height) }} className="connections-lines">
          {layout.lines.map((line, i) => (
            <path key={`${line.from} ${line.to}`} d={linePath(line.points)} data-map-line={`${line.from} ${line.to}`} data-unproved={shown.ties[i]?.isUnproved ? '' : undefined} data-near={near !== null && (line.from === near || line.to === near) ? '' : undefined} />
          ))}
        </svg>
        {layout.boxes.map((box) => {
          const node = nodes.get(box.id)
          const gap = shown.gaps.find((one) => gapId(one) === box.id)
          const group = node || gap ? undefined : shown.groups.find((g) => groupId(g.kind) === box.id)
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
          if (gap) return <GapBox key={box.id} box={box} gap={gap} words={words} onMake={gaps.makerOf(gap)} isBusy={gaps.busy === gap} {...shared} />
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
const placeOfBox = ({ x, y, width, height }: PlacedBox) => ({ left: inLetters(x), top: inLetters(y), width: inLetters(width), height: inLetters(height) })

function Box({ box, node, isStart, words, onOpen, ...rest }: BoxProps & { node: OpenConnectionNode; isStart: boolean; onOpen(): void }) {
  const Icon = KIND_ICONS[node.kind]
  const [line, title, number] = [lineWords(node, words), titleOf(node), placeNumberOf(node)]
  return (
    <button
      type="button"
      {...rest}
      onClick={onOpen}
      className="connections-box"
      style={placeOfBox(box)}
      title={`${line}\n${wholeTitle(node)}`}
      aria-label={`${line}: ${spokenTitle(node)}`}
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
      {number === null ? <span className="connections-box-title" dir="auto">{title}</span> : (
        <span className="connections-box-title connections-box-place" dir="auto"><span>{title.slice(0, -number.length)}</span><span>{number}</span></span>
      )}
    </button>
  )
}

/** What is missing, as a dashed box that leads to making it. Where the person may not, it only says that it is missing. */
function GapBox({ box, gap, words, onMake, isBusy, ...rest }: BoxProps & { gap: Gap; onMake: Maker | null; isBusy: boolean }) {
  const Icon = KIND_ICONS[gap]
  const [missing, make] = [words.t(GAP_KEYS[gap].missing), words.t(GAP_KEYS[gap].make)]
  const shared = { ...rest, className: 'connections-box connections-gap', style: placeOfBox(box), 'data-map-box': box.id, 'data-map-gap': gap }
  const line = (
    <span className="connections-box-line">
      <Icon aria-hidden="true" />
      <span>{missing} </span>
    </span>
  )
  if (!onMake) return <div role="note" aria-label={missing} {...shared}>{line}</div>
  return (
    <button type="button" {...shared} onClick={(event) => onMake(event.currentTarget)} aria-busy={isBusy || undefined} aria-label={words.t('specs.connections.box', { kind: missing, fact: make })}>
      {line}
      <span className="connections-box-title connections-gap-make"><Plus aria-hidden="true" />{make}</span>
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
