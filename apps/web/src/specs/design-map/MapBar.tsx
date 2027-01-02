/**
 * The bar over the map (MAP-2): where the person is ("Whole system / Checkout service"), the switch Map, List, Text, **Update from the
 * code**, and what can be taken away. It measures itself: what has no room keeps its picture, and in a narrow bar **Update from the
 * code** goes into the menu. On a phone the switch is in the menu too, so that the name of the page can be read.
 */
import { useContext, useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { ArrowLeft, Check, Download, Ellipsis, FileText, Image, List, Map as MapIcon, Printer, Sparkles, type LucideIcon } from 'lucide-react'
import { WaitsBeside } from '../../shell/LoadingState'
import { useScrollableMenu } from '../../shell/menu-scroll'
import { menuRow } from '../components/SpecMenu'
import { ShellLink } from '../components/parts'
import { WordTipButton } from '../components/WordTip'
import { PlaceWordContext } from '../help/place-word'
import { MAP_VIEWS, type MapViewName } from './map-address'

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect
const VIEWS: Readonly<Record<MapViewName, { icon: LucideIcon; key: string }>> = {
  map: { icon: MapIcon, key: 'specs.designMap.view.map' },
  list: { icon: List, key: 'specs.designMap.view.list' },
  text: { icon: FileText, key: 'specs.designMap.view.text' },
}
/** In rem: from here on there is room for the words of the switch, of the button, for the button itself, for the switch beside the name, and for who made the map. */
const ROOM = { words: 32, update: 46, button: 28, switch: 22, made: 40 } as const

export interface MapBarProps {
  /** Is given the heading once it is drawn. */
  heading: Ref<HTMLHeadingElement>
  /** The open part. */
  part: { name: string; back: string; onBack(): void } | null
  view: MapViewName
  onView(view: MapViewName): void
  /** Null for somebody who may not suggest. */
  onUpdate: (() => void) | null
  isUpdating: boolean
  /** Null when there is no picture. */
  onPicture: (() => void) | null
  /** Of the whole system: that a run made this map, with the way to it (DGN-1), and how many features stand on it (DGN-4). */
  made: { words: string; href: string | null } | null
  /** The map is on its way, and with it the menu. */
  waits: boolean
}

export function MapBar({ heading, part, view, onView, onUpdate, isUpdating, onPicture, made, waits }: MapBarProps) {
  const { t } = useTranslation()
  const word = useContext(PlaceWordContext)
  const bar = useRef<HTMLElement>(null)
  const [room, setRoom] = useState(60)
  useBeforePaint(() => {
    const element = bar.current
    if (!element) return
    const measure = () => setRoom(element.clientWidth / (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const hasButton = onUpdate !== null && room >= ROOM.button
  const isNarrow = room < ROOM.words
  const hasSwitch = room >= ROOM.switch
  const update = t('specs.designMap.fromCode.update')
  return (
    <header ref={bar} className="map-bar" data-page-bar="" data-map-bar="" data-narrow={isNarrow ? '' : undefined}>
      {part && (
        <>
          <ShellLink
            href={part.back}
            className="map-back"
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
              event.preventDefault()
              part.onBack()
            }}
            {...(isNarrow ? { 'aria-label': t('specs.designMap.whole'), title: t('specs.designMap.whole') } : {})}
            data-map-back=""
          >
            {isNarrow ? <ArrowLeft aria-hidden="true" /> : t('specs.designMap.whole')}
          </ShellLink>
          {!isNarrow && <span aria-hidden="true" className="map-slash">/</span>}
        </>
      )}
      <h1 ref={heading} tabIndex={-1} dir="auto" title={part?.name} data-names-page="">{part?.name ?? t('specs.designMap.whole')}</h1>
      {made && room >= ROOM.made && (made.href === null ? <span className="map-made" title={made.words} data-map-made="">{made.words}</span> : <ShellLink href={made.href} className="map-made" title={made.words} data-map-made="">{made.words}</ShellLink>)}
      {word && <WordTipButton tip={word.tip} question={word.words.question} inBar="map-bar-button map-bar-word" />}
      {waits && <WaitsBeside />}
      <div className="map-bar-end" data-print-hide="">
        {hasSwitch && (
          <div className="map-switch" role="group" aria-label={t('specs.designMap.view.label')}>
            {MAP_VIEWS.map((one) => {
              const { icon: Icon, key } = VIEWS[one]
              return (
                <button key={one} type="button" aria-pressed={view === one} aria-label={t(key)} title={isNarrow ? t(key) : undefined} onClick={() => onView(one)} data-map-view={one}>
                  {isNarrow ? <Icon aria-hidden="true" /> : t(key)}
                </button>
              )
            })}
          </div>
        )}
        {hasButton && (
          <button type="button" className="map-bar-button" aria-disabled={isUpdating} aria-label={update} title={room < ROOM.update ? update : undefined} onClick={onUpdate} data-map-update="">
            <Sparkles aria-hidden="true" />
            {room >= ROOM.update && update}
          </button>
        )}
        {(!hasSwitch || onPicture || (onUpdate && !hasButton)) && <BarMenu view={hasSwitch ? null : view} onView={onView} onPicture={onPicture} onUpdate={hasButton ? null : onUpdate} />}
      </div>
    </header>
  )
}

/** What can be taken away, and what has no room in the bar: the switch (`view` is what is shown now) and **Update from the code**. */
function BarMenu({ view, onView, onPicture, onUpdate }: { view: MapViewName | null; onView(view: MapViewName): void; onPicture: (() => void) | null; onUpdate: (() => void) | null }) {
  const { t } = useTranslation()
  const menu = useScrollableMenu()
  const isMore = view !== null || onUpdate !== null
  const words = t(isMore ? 'specs.pageBar.more' : 'specs.designMap.take.label')
  const entry = (id: string, Icon: LucideIcon, label: string, run: () => void) => (
    <Menu.Item className={`${menuRow} pointer-coarse:min-h-11`} onSelect={run} data-map-take={id}>
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {label}
    </Menu.Item>
  )
  return (
    <Menu.Root {...menu.root}>
      <Menu.Trigger ref={menu.trigger} className="map-bar-button" aria-label={words} title={words} data-map-take-button="">
        {isMore ? <Ellipsis aria-hidden="true" /> : <Download aria-hidden="true" />}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content {...menu.content} align="end" sideOffset={4} collisionPadding={8} data-specs-segments="spacious" className="z-dropdown w-max max-w-[calc(100vw-1rem)] min-w-48 border border-border bg-background shadow-elev-2">
          {view !== null && (
            <Menu.RadioGroup value={view} onValueChange={(next) => onView(next as MapViewName)} aria-label={t('specs.designMap.view.label')} className="mb-1 border-b border-border pb-1">
              {MAP_VIEWS.map((one) => {
                const { icon: Icon, key } = VIEWS[one]
                return (
                  <Menu.RadioItem key={one} value={one} className={`${menuRow} pointer-coarse:min-h-11`} data-map-view={one}>
                    <Icon aria-hidden="true" className="size-4 shrink-0" />
                    <span className="flex-1">{t(key)}</span>
                    <Menu.ItemIndicator><Check aria-hidden="true" className="size-4 shrink-0" /></Menu.ItemIndicator>
                  </Menu.RadioItem>
                )
              })}
            </Menu.RadioGroup>
          )}
          {onUpdate && entry('update', Sparkles, t('specs.designMap.fromCode.update'), onUpdate)}
          {onPicture && entry('picture', Image, t('specs.designMap.take.picture'), onPicture)}
          {/* the browser prints what is there when the menu has gone */}
          {onPicture && entry('print', Printer, t('specs.designMap.take.print'), () => setTimeout(() => window.print()))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
