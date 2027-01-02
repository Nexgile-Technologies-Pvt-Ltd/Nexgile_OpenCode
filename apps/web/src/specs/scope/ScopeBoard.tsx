/**
 * The columns of the Scope board (SCP-11): not sorted yet, must, should, could and not now, each with its requirements
 * in the order in which they are taken and the sum of their days. The cut line stands in the column where it falls;
 * below it is what does not fit. Requirements without an effort stand apart at the end of their column, because nobody
 * knows what they take.
 *
 * A pointer drags a card into another column. **Move to…** on every card does the same with the keyboard alone, and
 * **Change** opens its value, effort, who said so and what it needs.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DndContext, DragOverlay, pointerWithin, rectIntersection, useDraggable, useDroppable, type Announcements, type CollisionDetection } from '@dnd-kit/core'
import type { ScopeImportance } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useWhole } from '../../printing'
import { useKeptMost } from '../../shell/kept-place'
import { useBoardSensors } from '../components/board-pointer'
import { ShellLink } from '../components/parts'
import { BADGE } from '../standards/parts'
import { COLUMN_KEYS, columnFound, daysText, effortText, importanceOf, requirementName, titleWords, type ScopeCard, type ScopeColumnId, type ScopeColumnView, type ScopeName } from './model'

/** Cards a column shows at first, and how many more each press adds. */
export const CARDS_SHOWN = 50

export interface ScopeColumnsProps {
  columns: readonly ScopeColumnView[]
  /** How a requirement is called, by its key. */
  names: ReadonlyMap<string, ScopeName>
  /** The cards with the words that are looked for, by key; null or left out: all. */
  found?: ReadonlySet<string> | null
  editable: boolean
  /** Those whose change is on its way. */
  saving: ReadonlySet<string>
  hrefOf(card: ScopeCard): string
  onMove(card: ScopeCard, importance: ScopeImportance | null): void
  onMoveTo(card: ScopeCard): void
  onChange(card: ScopeCard): void
}

const columnUnder: CollisionDetection = (args) => {
  const hits = pointerWithin(args)
  return hits.length > 0 ? hits : rectIntersection(args)
}

const STATE_LOOKS = {
  also: { key: 'specs.scope.card.also', look: 'border-info/50 bg-info-tint' },
  out: { key: 'specs.scope.card.out', look: 'border-destructive/40 bg-destructive/10' },
} as const

/** What a card says, also under the pointer while it is dragged. */
export function CardFace({ card, names, href }: { card: ScopeCard; names: ScopeColumnsProps['names']; href: string | null }) {
  const { t } = useTranslation()
  const { requirement: r, state } = card
  const own = names.get(r.key)
  const name = own?.name ?? requirementName(r.anchor, t)
  const effort = effortText(r.effort, r.days, t, formatNumber)
  const title = titleWords(r.title)
  const facts = [r.value === null ? null : t('specs.scope.value', { value: r.value }), effort].filter(Boolean).join(' · ')
  // a requirement of another document says which: the card's own document stands above its name
  const beside = (key: string) => {
    const it = names.get(key)
    return it?.spec === own?.spec ? it?.name : it?.full
  }
  const needs = r.needs.map((k) => beside(k) ?? k.slice(k.indexOf(' ') + 1))
  const look = state === 'also' || state === 'out' ? STATE_LOOKS[state] : null
  return (
    <>
      <div className="flex min-w-0 flex-col gap-0.5">
        {own?.spec && <span className="truncate text-caption text-foreground/70" dir="auto">{own.spec}</span>}
        <span className="min-w-0 text-label-sm wrap-anywhere">
          {href ? <ShellLink href={href} className="rounded-sm font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-description={own?.spec || undefined} data-scope-link="">{name}</ShellLink> : <span className="font-medium">{name}</span>}
          {title && <>: <span dir="auto">{title}</span></>}
        </span>
      </div>
      {facts && <p className="text-label-sm text-foreground/70" data-scope-facts="">{facts}</p>}
      {r.saidBy && <p className="text-label-sm text-foreground/70 wrap-anywhere" data-scope-said-by="">{t('specs.scope.card.saidBy')} <span dir="auto">{r.saidBy}</span></p>}
      {needs.length > 0 && <p className="text-label-sm text-foreground/70 wrap-anywhere" data-scope-needs={needs.length}>{t('specs.scope.card.needs', { list: needs.join(', ') })}</p>}
      {(look || card.returns || (r.importance === 'not_now' && r.openItems > 0)) && (
        <div className="flex min-w-0 flex-wrap gap-1">
          {look && <span className={`${BADGE} ${look.look}`} data-scope-state={state}>{t(look.key)}</span>}
          {card.returns && card.neededBy && <span className={`${BADGE} border-info/50 bg-info-tint`} data-scope-returns="">{t('specs.scope.card.returns', { name: beside(card.neededBy) ?? '' })}</span>}
          {r.importance === 'not_now' && r.openItems > 0 && <span className={`${BADGE} border-info/50 bg-info-tint`} data-scope-open-items={r.openItems}>{t('specs.scope.card.openItems', { count: r.openItems })}</span>}
        </div>
      )}
    </>
  )
}

function Card({ card, column, props }: { card: ScopeCard; column: ScopeColumnId; props: ScopeColumnsProps }) {
  const { t } = useTranslation()
  const { requirement: r } = card
  const isSaving = props.saving.has(r.key)
  const drag = useDraggable({ id: r.key, data: { column }, disabled: !props.editable || isSaving })
  const called = props.names.get(r.key)?.full ?? r.anchor
  return (
    <li
      ref={drag.setNodeRef}
      // the pointer drags the card; the keyboard has its two buttons, so the card itself is no stop
      {...(props.editable ? drag.listeners : {})}
      tabIndex={-1}
      aria-busy={isSaving || undefined}
      className={`flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-background p-2.5 outline-none focus-visible:ring-2 focus-visible:ring-accent ${drag.isDragging ? 'opacity-40' : ''} ${isSaving ? 'opacity-60' : ''} ${props.editable ? 'cursor-grab touch-manipulation [-webkit-touch-callout:none]' : ''}`}
      data-scope-card={r.anchor}
      data-scope-key={r.key}
      data-scope-card-state={card.state ?? ''}
    >
      <CardFace card={card} names={props.names} href={props.hrefOf(card)} />
      {props.editable && (
        <div className="flex flex-wrap gap-1.5" data-print-hide="">
          <SecondaryButton disabled={isSaving} onClick={() => props.onMoveTo(card)} aria-label={t('specs.scope.card.moveOf', { name: called })} data-scope-move="">{t('specs.scope.card.move')}</SecondaryButton>
          <SecondaryButton disabled={isSaving} onClick={() => props.onChange(card)} aria-label={t('specs.scope.card.changeOf', { name: called })} data-scope-change="">{t('specs.scope.card.change')}</SecondaryButton>
        </div>
      )}
    </li>
  )
}

function Line({ children, name }: { children: ReactNode; name: string }) {
  return (
    <p className="flex min-w-0 items-center gap-2 py-1 text-caption font-medium" data-scope-line={name}>
      <span aria-hidden="true" className="h-0.5 min-w-3 flex-1 bg-destructive/60" />
      <span className="min-w-0">{children}</span>
      <span aria-hidden="true" className="h-0.5 min-w-3 flex-1 bg-destructive/60" />
    </p>
  )
}

function Column({ column, props }: { column: ScopeColumnView; props: ScopeColumnsProps }) {
  const { t } = useTranslation()
  const drop = useDroppable({ id: `column:${column.id}`, data: { column: column.id }, disabled: !props.editable })
  const [asked, setShown] = useKeptMost(`scope-${column.id}`, CARDS_SHOWN)
  const shown = useWhole() ? Infinity : asked
  const count = column.cards.length + column.apart.length
  const name = t(COLUMN_KEYS[column.id])
  const seen = columnFound(column, props.found ?? null)
  const foundCount = seen.cards.length + seen.apart.length
  const above = seen.cards.slice(0, Math.min(seen.above, shown))
  const below = seen.cards.slice(seen.above, Math.max(seen.above, shown))
  const apart = seen.apart.slice(0, Math.max(0, shown - seen.cards.length))
  const rest = foundCount - above.length - below.length - apart.length
  const list = (cards: readonly ScopeCard[], label: string, part: string) =>
    cards.length > 0 && (
      <ul className="flex min-w-0 flex-col gap-2" aria-label={label} data-scope-part={part}>
        {cards.map((card) => <Card key={card.requirement.key} card={card} column={column.id} props={props} />)}
      </ul>
    )
  return (
    <section className="flex w-72 shrink-0 flex-col gap-2 print:w-[calc((100%-1.5rem)/3)]" aria-labelledby={`scope-column-${column.id}`} data-scope-column={column.id} data-scope-count={count} data-scope-found={props.found ? foundCount : undefined}>
      <header className="flex min-w-0 flex-col px-1">
        <h3 id={`scope-column-${column.id}`} className="text-label-sm font-semibold">
          {name} <span className="font-normal text-foreground/70">{props.found && count > 0 ? t('specs.scope.column.found', { n: formatNumber(foundCount), all: formatNumber(count) }) : t('specs.scope.column.count', { count })}</span>
        </h3>
        <p className="text-caption text-foreground/70" data-scope-days={column.days}>{t('specs.scope.days', { count: column.days, days: daysText(column.days, formatNumber) })}</p>
      </header>
      <div ref={drop.setNodeRef} className={`flex min-h-24 min-w-0 flex-1 flex-col gap-2 rounded-md p-1.5 ${drop.isOver ? 'bg-accent-tint' : 'bg-foreground/[0.03]'}`}>
        {foundCount === 0 && <p className="px-1 py-2 text-caption text-foreground/70">{t(count === 0 ? 'specs.scope.column.empty' : 'specs.search.inList.none')}</p>}
        {list(above, name, 'cards')}
        {seen.above < seen.cards.length && <Line name={column.id}>{t('specs.scope.line')}</Line>}
        {list(below, t('specs.scope.belowOf', { column: name }), 'below')}
        {apart.length > 0 && <p className="px-1 pt-1 text-caption font-medium" data-scope-apart={seen.apart.length}>{t('specs.scope.apart', { count: seen.apart.length })}</p>}
        {list(apart, t('specs.scope.apartOf', { column: name }), 'apart')}
        {rest > 0 && <SecondaryButton onClick={() => setShown(asked + CARDS_SHOWN)} data-scope-more={rest}>{t('specs.scope.column.more', { count: rest })}</SecondaryButton>}
      </div>
    </section>
  )
}

export function ScopeColumns(props: ScopeColumnsProps) {
  const { t } = useTranslation()
  const [dragged, setDragged] = useState<ScopeCard | null>(null)
  const region = useRef<HTMLDivElement>(null)
  const sensors = useBoardSensors()
  const cards = new Map(props.columns.flatMap((c) => [...c.cards, ...c.apart].map((card) => [card.requirement.key, card] as const)))
  const nameOf = (id: string | number) => props.names.get(String(id))?.full ?? ''
  const columnName = (data: Record<string, unknown> | undefined) => (data?.column ? t(COLUMN_KEYS[data.column as ScopeColumnId]) : '')
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('specs.scope.drag.picked', { name: nameOf(active.id) }),
    onDragOver: ({ active, over }) => (over ? t('specs.scope.drag.over', { name: nameOf(active.id), column: columnName(over.data.current) }) : undefined),
    onDragEnd: ({ active, over }) => (over ? t('specs.scope.drag.dropped', { name: nameOf(active.id), column: columnName(over.data.current) }) : t('specs.scope.drag.canceled', { name: nameOf(active.id) })),
    onDragCancel: ({ active }) => t('specs.scope.drag.canceled', { name: nameOf(active.id) }),
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={columnUnder}
      onDragStart={({ active }) => setDragged(cards.get(String(active.id)) ?? null)}
      onDragCancel={() => setDragged(null)}
      onDragEnd={({ active, over }) => {
        setDragged(null)
        const card = cards.get(String(active.id))
        const to = over?.data.current?.column as ScopeColumnId | undefined
        if (card && to && importanceOf(to) !== card.requirement.importance) props.onMove(card, importanceOf(to))
      }}
      accessibility={{ announcements, screenReaderInstructions: { draggable: t('specs.scope.drag.hint') } }}
    >
      {/* the region scrolls sideways, so the keyboard has to reach it */}
      <div ref={region} data-keeps-place="scope" role="region" tabIndex={0} aria-label={t('specs.scope.columns')} className="overflow-x-auto rounded-md pb-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-scope-columns="">
        {/* every column is as high as the highest: a card is let go anywhere in it, also under the last card of a short one */}
        <div className="flex w-max items-stretch gap-3 print:w-auto print:flex-wrap">
          {props.columns.map((column) => <Column key={column.id} column={column} props={props} />)}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {dragged && (
          <div className="flex w-72 cursor-grabbing flex-col gap-1.5 rounded-md border border-accent bg-background p-2.5 shadow-elev-2" data-scope-overlay="">
            <CardFace card={dragged} names={props.names} href={null} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  )
}
