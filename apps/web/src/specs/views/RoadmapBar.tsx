/**
 * A bar of the roadmap (SPC-11 step 5): an item from its start day to its due day. A pointer drags the bar (both
 * dates) or one of its edges (one date), and in phase lanes up or down into another phase; a click opens its dates.
 * With the keyboard: the bar takes the focus, Alt+Left and Alt+Right move it by a day (Shift+Alt by a week), Enter
 * opens the dates to type them.
 * WRK-1: the bar is a link (`href`), and a click or Enter opens the item beside the roadmap, where its dates
 * are too.
 */
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactElement } from 'react'
import type { WorkItemListItem } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { sheetName } from '../components/sheet-address'
import { itemSheet } from '../items/ItemLink'
import { setInJira } from '../items/model'
import { partAt, type BarPart } from './model/roadmap-layout'

export type { BarPart }

export interface RoadmapBarProps {
  item: WorkItemListItem
  start: string
  end: string
  x: number
  y: number
  width: number
  /** Its words for a screen reader (key, title, status and dates), made by the chart once per item. */
  label: string
  editable: boolean
  saving: boolean
  /** Drawn where a drag or a key press has it, before it is saved. */
  moving: boolean
  onPointerDown(item: WorkItemListItem, part: BarPart, event: PointerEvent<HTMLElement>): void
  onKeyMove(item: WorkItemListItem, days: number): void
  onOpen(item: WorkItemListItem, event: MouseEvent): void
  /** The item's page: the bar is a link that opens it beside the roadmap. Without it, it is a button that opens the dates. */
  href?: string
  /** It is the one that is open. */
  isShown?: boolean
  /**
   * The item whose bar had the focus when the keys moved it (the chart sets it). A move can carry the bar into another
   * tile, which draws a new element for it and drops the focused one; the new one takes the focus back, so the next
   * Alt+arrow still reaches it.
   */
  refocus?: { current: string | null }
}

// a bar is one element and its words, made by a plain function (no component of its own): hundreds are drawn and
// redrawn while the chart scrolls, inside tiles that are components. Its edges are found from where the pointer is.
export function roadmapBar(props: RoadmapBarProps): ReactElement {
  const { item } = props
  // JSY-2: a move changes both dates, and Jira sets one of them; the start can be typed in
  const editable = props.editable && !setInJira(item, 'dueDate')
  const partOf = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return partAt(e.clientX - box.left, box.width)
  }
  const Bar = props.href === undefined ? 'button' : 'a'
  return (
    <Bar
      key={item.id}
      {...(props.href === undefined
        ? { type: 'button' as const }
        : // The browser's own dragging of links would take the place of the chart's
          { href: props.href, draggable: false, 'data-sheet-link': sheetName(itemSheet(item.key)), 'aria-current': props.isShown ? ('true' as const) : undefined })}
      className={`pointer-events-auto absolute h-[24px] overflow-hidden text-ellipsis whitespace-nowrap rounded-sm border px-2 text-left text-caption leading-[22px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 ${
        item.status === 'done' || item.status === 'canceled' ? `border-border bg-foreground/10 text-foreground ${item.fromPast ? 'border-dashed' : ''}` : 'border-accent-solid bg-accent-solid text-on-accent'
      } ${props.isShown ? 'ring-2 ring-accent ring-offset-1 ring-offset-background' : ''} ${props.moving ? 'opacity-80 shadow-elev-2' : ''} ${editable ? 'cursor-grab touch-manipulation [-webkit-touch-callout:none]' : ''}`}
      style={{ left: props.x, top: props.y, width: Math.max(props.width, 6) }}
      aria-label={props.label}
      aria-keyshortcuts={editable ? 'Alt+ArrowLeft Alt+ArrowRight Shift+Alt+ArrowLeft Shift+Alt+ArrowRight' : undefined}
      aria-busy={props.saving || undefined}
      ref={
        props.refocus
          ? (el: HTMLElement | null) => {
              // only while the focus is nowhere (its old element was just dropped): never taken from another control
              if (el && props.refocus?.current === item.id && isFocusLost()) el.focus({ preventScroll: true })
            }
          : undefined
      }
      onBlur={
        props.refocus
          ? (e) => {
              // the focus went to something else: the bar no longer takes it back
              if (e.relatedTarget && props.refocus?.current === item.id) props.refocus.current = null
            }
          : undefined
      }
      onPointerDown={editable ? (e) => props.onPointerDown(item, partOf(e), e) : undefined}
      onPointerMove={
        editable
          ? (e) => {
              if (e.buttons) return
              e.currentTarget.style.cursor = partOf(e) === 'both' ? '' : 'ew-resize'
            }
          : undefined
      }
      onKeyDown={
        editable
          ? (e: KeyboardEvent<HTMLElement>) => {
              if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
              e.preventDefault()
              props.onKeyMove(item, (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 7 : 1))
            }
          : undefined
      }
      onClick={(e: MouseEvent) => props.onOpen(item, e)}
      data-roadmap-bar={item.key}
      data-start={props.start}
      data-end={props.end}
      data-status={item.status}
      data-from-past={item.fromPast ? '' : undefined}
    >
      {`${item.key} ${item.title ?? ''}`}
    </Bar>
  )
}
