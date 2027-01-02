/**
 * A column of the board (SPC-11 step 4) in one lane: its header (the value's words and the group's count, with the fold
 * button on the first lane), and its cards, where a card can be dropped. Folded (Done and Canceled at first) it is a
 * narrow strip with its name and count. Without swimlanes the column scrolls on its own and reads its next 50 cards as
 * its end comes into view.
 */
import { formatNumber } from '../../format'
import { SPECS_LINK } from '../components/specs-styles'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useDroppable } from '@dnd-kit/core'
import type { WorkItemListItem } from '@nexgile/platform-client'
import { BoardCard } from './BoardCard'
import type { BoardColumn, Lane } from './model/board-model'
import type { Section } from './model/sections'

export interface BoardColumnBoxProps {
  column: BoardColumn
  folded: boolean
  /** The value's words. */
  name: string
  /** The first lane carries the visible header and the fold button. */
  head: boolean
  headingId: string
  lane: Lane
  /** The lane's words, with swimlanes. */
  laneName: string | null
  items: readonly WorkItemListItem[]
  orgSlug: string
  movable: boolean
  saving: ReadonlySet<string>
  draggingId: string | null
  onToggle(columnId: string): void
  onMoveTo(item: WorkItemListItem): void
  onLoadMore(sectionId: string): void
  /** WRK-1: a card opens its item beside the board; `shown` is the key of the one that is open. */
  shown?: string | null
}

export function BoardColumnBox(props: BoardColumnBoxProps) {
  const { t } = useTranslation()
  const { column, name, head } = props
  if (props.folded) {
    return (
      <section className="flex w-12 shrink-0 flex-col items-center gap-2 self-start rounded-md border border-border py-2" data-board-column={column.id} data-folded="" aria-label={name}>
        {head && (
          <button type="button" onClick={() => props.onToggle(column.id)} aria-expanded={false} aria-label={t('specs.views.board.openColumn', { name })} className="rounded-sm px-1 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-column-toggle={column.id}>
            ▸
          </button>
        )}
        <span className="text-caption text-foreground/70 [writing-mode:vertical-rl]">
          {name} · <span data-column-count={column.count}>{formatNumber(column.count)}</span>
        </span>
      </section>
    )
  }
  return (
    <section className="flex w-72 shrink-0 flex-col gap-2 print:w-[calc((100%-1.5rem)/3)]" data-board-column={column.id} aria-labelledby={props.headingId}>
      <header className={`flex items-center justify-between gap-2 px-1 ${head ? '' : 'sr-only print:not-sr-only'}`}>
        <h4 id={props.headingId} className="min-w-0 truncate text-label-sm font-semibold">
          {name} <span className="font-normal text-foreground/70" data-column-count={column.count}>{t('specs.views.board.count', { count: column.count })}</span>
        </h4>
        {head && (
          <button type="button" onClick={() => props.onToggle(column.id)} aria-expanded={true} aria-label={t('specs.views.board.foldColumn', { name })} className="rounded-sm px-1 text-label-sm text-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-column-toggle={column.id}>
            ▾
          </button>
        )}
      </header>
      <LaneCell {...props} scroll={props.laneName === null} label={props.laneName === null ? name : t('specs.views.board.cellLabel', { column: name, lane: props.laneName })} />
    </section>
  )
}

function LaneCell(props: BoardColumnBoxProps & { scroll: boolean; label: string }) {
  const { t } = useTranslation()
  const { column, lane, items } = props
  const drop = useDroppable({ id: `cell:${column.id}|${lane.id}`, data: { columnId: column.id, laneId: lane.id }, disabled: !props.movable })
  const section = column.section
  return (
    <div
      ref={drop.setNodeRef}
      className={`flex min-h-16 flex-1 flex-col gap-2 rounded-md p-1.5 ${drop.isOver ? 'bg-accent-tint' : 'bg-foreground/[0.03]'} ${props.scroll ? 'max-h-[65vh] overflow-y-auto' : ''}`}
      data-keeps-place={props.scroll ? `column.${column.id}` : undefined}
      data-column-cards={column.id}
      data-lane-cards={lane.id}
    >
      {items.length > 0 && (
        // only the cards are in the list (a list holds list items and nothing else)
        <div role="list" aria-label={props.label} className="flex flex-col gap-2">
          {items.map((item) => (
            <div role="listitem" key={item.id}>
              <BoardCard item={item} orgSlug={props.orgSlug} movable={props.movable} saving={props.saving.has(item.id)} dragging={props.draggingId === item.id} onMoveTo={props.onMoveTo} isShown={props.shown === item.key} />
            </div>
          ))}
        </div>
      )}
      {props.scroll && section && !section.complete && <MoreCards section={section} onLoadMore={props.onLoadMore} />}
      {items.length === 0 && (!section || section.complete) && (
        <p className="px-1 py-2 text-caption text-foreground/65">{t('specs.views.board.emptyColumn')}</p>
      )}
      {/* In a lane, the column's cards that are not read yet may belong here */}
      {items.length === 0 && !props.scroll && section && !section.complete && (
        <p className="px-1 py-2 text-caption text-foreground/65" data-lane-cell-so-far="">{t('specs.views.board.emptySoFar')}</p>
      )}
    </div>
  )
}

/** The end of a column with more cards: reads them when it scrolls into view; Load more (and Try again) by hand. */
export function MoreCards({ section, onLoadMore }: { section: Section; onLoadMore(sectionId: string): void }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const latest = useRef(onLoadMore)
  latest.current = onLoadMore
  const status = section.status
  useEffect(() => {
    const el = ref.current
    if (!el || status !== 'idle' || typeof IntersectionObserver === 'undefined') return
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) latest.current(section.id)
    })
    seen.observe(el)
    return () => seen.disconnect()
  }, [section.id, status])
  return (
    <div ref={ref} className="flex items-center gap-2 px-1 py-1 text-caption text-foreground/70" data-more-cards={section.id}>
      {status === 'loading' && <span>{t('specs.views.loadingMore')}</span>}
      {status !== 'loading' && (
        <button type="button" onClick={() => onLoadMore(section.id)} className={SPECS_LINK} data-load-more-cards={section.id}>
          {status === 'error' ? t('specs.views.tryAgain') : section.count === null ? t('specs.views.board.loadMoreUnknown') : t('specs.views.board.loadMore', { count: Math.max(0, section.count - section.items.length) })}
        </button>
      )}
    </div>
  )
}
