/**
 * The graph on a screen on which the whole map is too small to be pressed (GRF-4): one thing in the middle, above it what leads to it, below it what it leads to. Every box is a real
 * button that a thumb can hit, and grows with its words. It answers to the same handle as the picture, so that the page leads somebody here in the same way.
 */
import { type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, RotateCw } from 'lucide-react'
import type { Graph, GraphBox, GraphLine } from '@nexgile/agent-ontology/graph'
import type { MapMark } from '@nexgile/agent-picture/map'
import { type Direction, nextIn, type Point } from '@nexgile/agent-picture/stage'
import { useMoreLines } from '@nexgile/ui/page-search'
import { SecondaryButton } from '../../pages/page-parts'
import { hueColour } from './areas'
import { aroundOf, type Neighbour } from './around'
import type { Looker } from './lookers'
import type { PictureHandle } from './MapPicture'
import { underOf } from './picture'
import { Face } from './WhoLooks'
import { among, KIND_ICON, nameOf, type Names, stateWord, wordOf } from './words'

export interface AroundViewProps {
  handle?: Ref<PictureHandle>
  graph: Graph
  middle: string
  /** The entry that is open: the middle, or one of the links. */
  chosen: string | null
  names: Names | undefined
  hues: ReadonlyMap<string, number>
  /** What this person has changed, and nobody else sees yet. */
  mine: ReadonlySet<string>
  faces: ReadonlyMap<string, readonly Looker[]>
  /** The page scrolls, and not the part with the boxes. */
  isInScrollingPage: boolean
  /** What a screen reader says of a box: its name first, which is seen too. */
  labelOf(key: string): string
  /** What stands between two boxes, as a sentence, and its state. */
  tipOf(mark: MapMark): string[]
  onChoose(key: string): void
  onMenu?: (mark: MapMark, at: Point) => void
  onKeys?: () => void
}
/** So many on each side at once. The others come with a press. */
const MOST = 24
/** Below so many of the letters' sizes there is no room for two beside each other. */
const TWO = 19
/** Where a branch meets its box, and how long a line is between two rows, and between a row and the middle. */
const [JOINT, GAP, NEAR] = ['1.375rem', '0.75rem', '1.25rem']
const ARROWS: Readonly<Record<string, Direction>> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }
type Look = 'plain' | 'draft' | 'outdated'
const lookOf = ({ state, entry }: Pick<GraphLine, 'state' | 'entry'>): Look => (state === 'outdated' ? 'outdated' : state !== 'approved' || entry?.leaving ? 'draft' : 'plain')
const BORDER: Readonly<Record<Look, string>> = { plain: 'border-solid border-[var(--border-control)]', draft: 'border-dashed border-[var(--info-solid)]', outdated: 'border-dotted border-[var(--destructive-solid)]' }
const PRESS = 'min-h-11 w-full min-w-0 rounded-[inherit] px-2.5 sm:px-3 py-2 text-start outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset'

export default function AroundView({ handle, graph, middle, chosen, names, hues, mine, faces, isInScrollingPage, labelOf, tipOf, onChoose, onMenu, onKeys }: AroundViewProps) {
  const { t } = useTranslation()
  const help = useId()
  const room = useRef<HTMLDivElement>(null)
  const center = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState<1 | 2>(2)
  const [at, setAt] = useState<string | null>(null)
  const [said, setSaid] = useState('')
  const [most, setMost] = useMoreLines(MOST)
  const around = useMemo(() => aroundOf(graph, middle), [graph, middle])
  useLayoutEffect(() => setMost(MOST), [middle, setMost])
  useLayoutEffect(() => {
    const { current: own } = room
    if (!own) return
    const measure = (): void => setColumns(own.clientWidth / parseFloat(getComputedStyle(document.documentElement).fontSize) < TWO ? 1 : 2)
    measure()
    const sees = new ResizeObserver(measure)
    sees.observe(own)
    return () => sees.disconnect()
  }, [])
  const isOpen = chosen !== null
  // the middle is in the middle, also when an entry has just been opened below it
  useLayoutEffect(() => {
    const [own, one] = [room.current, center.current]
    if (own && one && !isInScrollingPage) own.scrollTop = one.offsetTop - (own.clientHeight - one.offsetHeight) / 2
  }, [middle, isOpen, columns, isInScrollingPage])

  const stopsIn = (): HTMLElement[] => [...(room.current?.querySelectorAll<HTMLElement>('[data-stop]') ?? [])]
  const stopOf = (key: string): HTMLElement | undefined => stopsIn().find(({ dataset }) => dataset.stop === key)
  const toStop = (key: string): void => (stopOf(key) ?? stopOf(middle))?.focus()
  useImperativeHandle(handle, () => ({
    closer: () => undefined, showAll: () => undefined, goTo: () => undefined, goToWay: () => undefined, bring: () => undefined,
    focus: toStop,
    nextTo: (key, except) => [middle, ...(around?.above ?? []).map(({ box }) => box.key), ...(around?.below ?? []).map(({ box }) => box.key)].find((other) => other !== key && !except.includes(other)) ?? null,
    svg: () => null, png: () => Promise.resolve(null), isWhole: () => true,
  }))

  if (!around) return null
  const { above, below, loops } = around
  const first = at !== null && [middle, ...[...above, ...below].flatMap(({ box, links }) => [box.key, ...links.map(({ key }) => key)]), ...loops.map(({ key }) => key)].includes(at) ? at : middle

  const onKey = (event: KeyboardEvent): void => {
    const direction = ARROWS[event.key]
    const target = event.target as HTMLElement
    if (!direction || target.dataset.stop === undefined || event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    const spotOf = (one: HTMLElement): Point => { const { left, top, width, height } = one.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 } }
    const next = nextIn(direction, spotOf(target), stopsIn().filter((one) => one !== target).map((one) => ({ place: one.dataset.stop!, spot: spotOf(one) })))
    if (next === null) return
    const line = graph.lines.find(({ from, to, kind }) => kind !== 'link' && ((from === next && to === middle) || (from === middle && to === next)))
    setSaid(line ? (tipOf({ is: 'line', key: line.key })[0] ?? '') : '')
    stopOf(next)?.focus()
  }
  const stop = (key: string, mark: MapMark) => ({
    type: 'button' as const, 'data-stop': key, tabIndex: key === first ? 0 : -1, ...(key === chosen && { 'aria-current': 'true' as const }),
    onFocus: ({ currentTarget }: { currentTarget: HTMLElement }) => { setAt(key); if (currentTarget.matches(':focus-visible')) onKeys?.() },
    onClick: () => onChoose(key),
    onContextMenu: (event: MouseEvent) => { if (!onMenu || event.shiftKey) return; event.preventDefault(); onMenu(mark, { x: event.clientX, y: event.clientY }) },
  })

  /** A link is an entry too: it is opened by its word. The arrow goes to the one of which the word speaks. */
  const linkOf = (line: GraphLine, goes: 'up' | 'down' | 'round'): ReactNode => {
    const Arrow = goes === 'up' ? ArrowUp : goes === 'down' ? ArrowDown : RotateCw
    const look = lookOf(line)
    const [sentence = '', state = ''] = tipOf({ is: 'line', key: line.key })
    return (
      <button key={line.key} {...stop(line.key, { is: 'line', key: line.key })} className={`${PRESS} flex items-start gap-1.5 text-label-sm ${line.key === chosen ? 'font-medium text-accent' : 'text-secondary'}`} data-around-link={goes}>
        <Arrow aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        <span className="sr-only">{`${sentence}, ${t('companyMap.kind.link')}, ${state}`}</span>
        <span aria-hidden="true" dir="auto" className="min-w-0 wrap-anywhere">{wordOf(line)}{look !== 'plain' && ` (${stateWord(t, line.state, line.entry)})`}</span>
      </button>
    )
  }
  const inBox = (box: GraphBox, isMiddle: boolean): ReactNode => {
    const Icon = KIND_ICON[box.kind]
    const hue = hueColour(hues.get(box.entry.area ?? ''))
    const people = faces.get(box.key) ?? []
    const isMine = mine.has(box.key)
    return (
      <button {...stop(box.key, { is: 'box', key: box.key })} className={`${PRESS} flex items-start gap-1.5 sm:gap-2`}>
        {hue && <span aria-hidden="true" className="my-0.5 w-1 shrink-0 self-stretch rounded-full forced-color-adjust-none" style={{ background: hue }} />}
        <span className="min-w-0 flex-1">
          <span dir="auto" className={`flex items-start gap-1.5 wrap-anywhere ${isMiddle ? 'text-label-lg font-semibold' : 'text-label font-semibold'}`}><Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" /><span className="min-w-0">{nameOf(box.entry)}</span><span className="sr-only">{labelOf(box.key).slice(among(nameOf(box.entry)).length)}</span></span>
          <span aria-hidden="true" dir="auto" className="block text-label-sm text-secondary wrap-anywhere">{underOf(t, box, names)}{(box.state !== 'approved' || box.entry.leaving) && `, ${stateWord(t, box.state, box.entry)}`}{isMine && `, ${t('companyMap.graph.around.mine')}`}</span>
        </span>
        {people.length > 0 && <span className="flex shrink-0 gap-0.5" data-faces-at={box.key}>{people.slice(0, 2).map((person) => <Face key={person.id} person={person} className="size-6" />)}</span>}
      </button>
    )
  }
  const frame = (box: GraphBox): string => `min-w-0 rounded-xl border-[1.5px] bg-raised shadow-lift-1 ${BORDER[lookOf(box)]}`

  const side = (all: readonly Neighbour[], is: 'above' | 'below'): ReactNode => {
    const shown = all.slice(0, most)
    const isOdd = columns === 2 && shown.length % 2 === 1
    const rows = Math.ceil(shown.length / columns)
    return shown.length > 0 && (
      <div className={`grid gap-x-8 gap-y-3 ${columns === 2 ? 'grid-cols-2' : 'grid-cols-1 ps-8'} ${is === 'above' ? 'pb-5' : 'pt-5'}`} data-around={is}>
        {shown.map(({ box, links }, i) => {
          const isAlone = isOdd && i === (is === 'above' ? 0 : shown.length - 1)
          const slot = is === 'above' && isOdd ? i + 1 : i
          const [row, column] = columns === 1 ? [i, 0] : isAlone ? [is === 'above' ? 0 : rows - 1, 0] : [Math.floor(slot / 2), slot % 2]
          const isFar = row === (is === 'above' ? 0 : rows - 1)
          const long = `-${row === (is === 'above' ? rows - 1 : 0) ? NEAR : GAP}`
          const stem: CSSProperties = {
            insetInlineStart: columns === 1 ? 'calc(-1rem - 0.75px)' : isAlone ? 'calc(50% - 0.75px)' : 'calc(100% + 1rem - 0.75px)',
            ...(is === 'above' ? { top: isFar ? (isAlone ? '100%' : JOINT) : 0, bottom: long } : { top: long, bottom: isFar ? (isAlone ? '100%' : `calc(100% - ${JOINT})`) : 0 }),
          }
          const look = links.length > 0 && links.every((line) => lookOf(line) !== 'plain') ? lookOf(links[0]!) : 'plain'
          const thin = links.length === 0 ? 'opacity-70' : ''
          return (
            <div key={box.key} className={`relative min-w-0 ${isAlone ? 'col-span-2 w-60 max-w-full justify-self-center' : ''}`} data-around-box={box.key}>
              {(columns === 1 || column === 0) && <span aria-hidden="true" className={`pointer-events-none absolute border-s-[1.5px] ${isAlone ? `${BORDER[look]} ${thin}` : BORDER.plain}`} style={stem} />}
              {!isAlone && <span aria-hidden="true" className={`pointer-events-none absolute w-4 border-t-[1.5px] ${BORDER[look]} ${thin}`} style={{ top: JOINT, ...(columns === 1 ? { insetInlineStart: '-1rem' } : column === 0 ? { insetInlineStart: '100%' } : { insetInlineEnd: '100%' }) }} data-branch={look} />}
              <div className={`relative flex h-full flex-col ${frame(box)}`}>
                {inBox(box, false)}
                {links.map((line) => linkOf(line, (line.to === middle) === (is === 'above') ? 'down' : 'up'))}
              </div>
            </div>
          )
        })}
      </div>
    )
  }
  const rest = Math.max(above.length - most, 0) + Math.max(below.length - most, 0)
  return (
    <div
      ref={room} role="application" aria-label={t('companyMap.graph.around.label', { title: nameOf(around.middle.entry) })} aria-describedby={help} onKeyDown={onKey}
      className={`relative min-w-0 rounded-xl border border-border bg-sunken p-3 ${isInScrollingPage ? '' : 'min-h-0 flex-1 overflow-y-auto overscroll-contain'}`} data-map-around={middle}
    >
      <div className="flex min-h-full min-w-0 flex-col justify-center">
        {side(above, 'above')}
        <div ref={center} className={`relative flex max-w-full flex-col ${columns === 2 ? 'w-64 self-center' : ''} ${frame(around.middle)} outline-2 outline-accent`} data-around-middle="">
          {inBox(around.middle, true)}
          {loops.map((line) => linkOf(line, 'round'))}
        </div>
        {side(below, 'below')}
        {above.length + below.length + loops.length === 0 && <p className="pt-4 text-center text-label-sm text-secondary" data-around-nothing="">{t('companyMap.graph.around.nothing')}</p>}
        {rest > 0 && <div className="flex justify-center pt-4"><SecondaryButton onClick={() => setMost(most + MOST)} data-around-more={rest}>{t('companyMap.graph.list.more', { count: rest })}</SecondaryButton></div>}
      </div>
      <p id={help} className="sr-only">{t('companyMap.graph.around.help')}</p>
      <p role="status" className="sr-only">{said}</p>
    </div>
  )
}
