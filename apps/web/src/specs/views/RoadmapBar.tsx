/**
 * A bar of the roadmap (SPC-11 step 5): an item from its start day to its due day. A pointer drags the bar (both
 * dates) or one of its edges (one date), and in phase lanes up or down into another phase; a click opens its dates.
 * With the keyboard: the bar takes the focus, Alt+Left and Alt+Right move it by a day (Shift+Alt by a week), Enter
 * opens the dates to type them.
 */
import type { KeyboardEvent, PointerEvent, ReactElement } from 'react'
import type { WorkItemListItem } from '@nexgile/platform-client'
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
  onOpen(item: WorkItemListItem): void
}

// a bar is one element and its words, made by a plain function (no component of its own): hundreds are drawn and
// redrawn while the chart scrolls, inside tiles that are components. Its edges are found from where the pointer is.
export function roadmapBar(props: RoadmapBarProps): ReactElement {
  const { item, editable } = props
  const partOf = (e: PointerEvent<HTMLButtonElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return partAt(e.clientX - box.left, box.width)
  }
  return (
    <button
      key={item.id}
      type="button"
      className={`absolute h-[24px] overflow-hidden text-ellipsis whitespace-nowrap rounded-sm border px-2 text-left text-caption leading-[22px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 ${
        item.status === 'done' || item.status === 'canceled' ? 'border-border bg-foreground/10 text-foreground' : 'border-accent-solid bg-accent-solid text-on-accent'
      } ${props.moving ? 'opacity-80 shadow-elev-2' : ''} ${editable ? 'cursor-grab touch-none' : ''}`}
      style={{ left: props.x, top: props.y, width: Math.max(props.width, 6) }}
      aria-label={props.label}
      aria-keyshortcuts={editable ? 'Alt+ArrowLeft Alt+ArrowRight Shift+Alt+ArrowLeft Shift+Alt+ArrowRight' : undefined}
      aria-busy={props.saving || undefined}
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
          ? (e: KeyboardEvent<HTMLButtonElement>) => {
              if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return
              e.preventDefault()
              props.onKeyMove(item, (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 7 : 1))
            }
          : undefined
      }
      onClick={() => props.onOpen(item)}
      data-roadmap-bar={item.key}
      data-start={props.start}
      data-end={props.end}
      data-status={item.status}
    >
      {`${item.key} ${item.title ?? ''}`}
    </button>
  )
}
