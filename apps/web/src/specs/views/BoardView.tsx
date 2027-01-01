/**
 * The board (SPC-11 step 4): a column per value of a field (status by default; priority, type, assignee or phase),
 * optional swimlanes (assignee, spec or phase), cards in the project's order. A card dropped into another column takes
 * that column's value and its place between its new neighbours (`move`); dropped on Blocked it first asks why, on
 * Canceled it first asks to confirm (its task line leaves tasks.md). **Move to…** on every card does the same from the
 * keyboard: the column, and the place (top, bottom, or after a chosen card).
 *
 * Each column shows the group's count and reads 50 cards at a time, the next as its end scrolls into view (or with
 * **Load more**). Done and Canceled are folded until opened. The board scrolls sideways inside its own region.
 *
 * A move is sent with the card's version as the person saw it when they picked it up (or opened **Move to…**): when
 * someone else moved the card meanwhile and the live update came during the drag, the drop is refused (409) and the
 * card goes where the other move put it, with the message, instead of overwriting that move (AC14).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DndContext,
  DragOverlay,
  pointerWithin,
  rectIntersection,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import type { MoveWorkItemBody, WorkItemListItem } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useBoardSensors } from '../components/board-pointer'
import { sheetName } from '../components/sheet-address'
import { itemSheet } from '../items/ItemLink'
import { ITEM_TYPE_KEYS, PRIORITY_KEYS, setInJira, STATUS_KEYS } from '../items/model'
import { CardFace } from './BoardCard'
import { BoardColumnBox, MoreCards } from './BoardColumn'
import type { TableLookups } from './cells'
import {
  boardColumns,
  dropIndex,
  dropNeeds,
  fieldChange,
  indexOfPlace,
  lanesOf,
  mayMoveTo,
  shownOf,
  valueOf,
  type BoardColumn,
  type BoardField,
  type Lane,
  type MovePlace,
} from './model/board-model'
import type { Lanes } from './model/query-url'
import { NONE, type Section } from './model/sections'
import type { MoveTarget } from './model/table-store'
import { isStatusId, statusChoices } from '../items/statuses'
import { SetInJira } from '../items/ticket'
import type { ProjectPerson } from '../project-people'
import { useShownInSight } from './use-shown-in-sight'

export interface BoardViewProps {
  label: string
  orgSlug: string
  field: BoardField
  lanes: Lanes | null
  sections: readonly Section[]
  lookups: TableLookups
  movable: boolean
  saving: ReadonlySet<string>
  /** The folded columns (an empty column has no section to carry it). */
  folded: ReadonlySet<string>
  /** A column to bring into sight, once: when it is named or another one is. */
  inSight?: string | null
  onToggleColumn(id: string): void
  onLoadMore(sectionId: string): void
  /** `item.version` is the version the person saw: at the pickup of a drag, or when "Move to…" opened. */
  onMove(item: WorkItemListItem, to: MoveTarget, change: Partial<MoveWorkItemBody>, shown: Partial<WorkItemListItem>): void
  /** WRK-1: a card opens its item beside the board; `shown` is the key of the one that is open. */
  shown?: string | null
}

/** The words of a column's value (a person's or phase's name, or the fixed values' own words). */
export function useColumnName(field: BoardField, people?: readonly Pick<ProjectPerson, 'userId'>[]): (c: Pick<BoardColumn, 'value' | 'name'>) => string {
  const { t } = useTranslation()
  return (c) => {
    if (field === 'assignee' || field === 'phase') return valueName(t, field, c, people)
    if (c.value === null) return ''
    // WI-4: a column of the project's own status carries its name
    if (field === 'status') return isStatusId(c.value) ? (c.name ?? '') : t(STATUS_KEYS[c.value as keyof typeof STATUS_KEYS])
    if (field === 'priority') return t(PRIORITY_KEYS[c.value as keyof typeof PRIORITY_KEYS])
    return t(ITEM_TYPE_KEYS[c.value as keyof typeof ITEM_TYPE_KEYS])
  }
}

/**
 * A person's, phase's or spec's words, as the table's groups give them: its name, "No …", or that it is gone. A person
 * without a name who is among `people`, those of the project, has not left: their account has no name yet.
 */
export function valueName(t: (key: string) => string, field: 'assignee' | 'phase' | 'spec', v: { value: string | null; name: string | null }, people: readonly Pick<ProjectPerson, 'userId'>[] = []): string {
  if (field === 'assignee') return v.value === null ? t('specs.workItems.unassigned') : v.name ?? t(people.some((p) => p.userId === v.value) ? 'specs.members.unnamed' : 'specs.workItems.formerMember')
  if (field === 'phase') return v.value === null ? t('specs.views.groups.noPhase') : v.name ?? t('specs.views.phaseUnknown')
  return v.value === null ? t('specs.views.noSpec') : v.name ?? t('specs.views.specUnknown')
}

/** Cards first (the one under the pointer), else the column under it. */
const cardsFirst: CollisionDetection = (args) => {
  const hits = pointerWithin(args)
  const card = hits.find((h) => String(h.id).startsWith('over:'))
  if (card) return [card]
  return hits.length > 0 ? hits : rectIntersection(args)
}

/** A drop or a "Move to…" waiting for the reason (Blocked) or the confirmation (Canceled). */
interface Pending {
  item: WorkItemListItem
  to: MoveTarget
  change: Partial<MoveWorkItemBody>
  needs: 'reason' | 'confirm'
}

export function BoardView(props: BoardViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const { field, lanes, sections, lookups, shown = null } = props
  const nameOf = useColumnName(field, lookups.people)
  const statusList = lookups.statuses
  const statuses = useMemo(() => statusChoices(statusList, t, { order: 'board' }), [statusList, t])
  const columns = useMemo(() => boardColumns(field, sections, lookups.phases, statuses), [field, sections, lookups.phases, statuses])
  const allItems = useMemo(() => sections.flatMap((s) => (s.collapsed ? [] : s.items)), [sections])
  const laneList = useMemo<Lane[]>(() => (lanes ? lanesOf(allItems, lanes, { phases: lookups.phases, specs: lookups.specs }) : [{ id: NONE, value: null, name: null }]), [allItems, lanes, lookups.phases, lookups.specs])
  const laneName = (lane: Lane): string => (lanes ? valueName(t, lanes, lane, lookups.people) : '')
  const inLane = (items: readonly WorkItemListItem[], lane: Lane) => (lanes ? items.filter((i) => (valueOf(i, lanes) ?? NONE) === lane.id) : items)
  const findItem = (itemId: string) => allItems.find((i) => i.id === itemId) ?? null
  const columnOf = (itemId: string) => columns.find((c) => c.section?.items.some((i) => i.id === itemId)) ?? null

  const [draggingId, setDraggingId] = useState<string | null>(null)
  // the card's version at the pickup: the drop is sent with it, whatever a live update brought during the drag
  const picked = useRef<{ id: string; version: number } | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [reason, setReason] = useState('')
  const [moving, setMoving] = useState<WorkItemListItem | null>(null)
  // JSY-2: the card that was dropped on another value of a field that its ticket in Jira sets; it stays where it was
  const [refused, setRefused] = useState<WorkItemListItem | null>(null)
  // after "Move to…" the card is in another column (a new button): the focus follows it there once it is there, or
  // stays with it where it is when the move is not saved
  const [follow, setFollow] = useState<{ id: string; key: string; columnId: string } | null>(null)
  const regionRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!follow || pending) return
    const root = regionRef.current
    const button = `[data-move-to="${CSS.escape(follow.key)}"]`
    const there = root?.querySelector<HTMLElement>(`[data-board-column="${CSS.escape(follow.columnId)}"] ${button}`)
    const found = there ?? (props.saving.has(follow.id) ? null : root?.querySelector<HTMLElement>(button))
    if (!found) return
    found.focus()
    setFollow(null)
  }, [follow, pending, props.sections, props.saving])
  const { inSight = null } = props
  const isInSightThere = columns.some((c) => c.id === inSight)
  useEffect(() => {
    const root = regionRef.current
    const column = inSight === null ? null : root?.querySelector<HTMLElement>(`[data-board-column="${CSS.escape(inSight)}"]`)
    if (!root || !column) return
    // sideways only: the page itself stays where it is
    const [box, view] = [column.getBoundingClientRect(), root.getBoundingClientRect()]
    if (box.left < view.left) root.scrollLeft += box.left - view.left
    else if (box.right > view.right) root.scrollLeft += box.right - view.right
  }, [inSight, isInSightThere])
  useShownInSight(regionRef, shown === null ? null : sheetName(itemSheet(shown)), allItems.some((i) => i.key === shown))
  const sensors = useBoardSensors()

  const target = (column: BoardColumn, index: number): MoveTarget => ({ sectionId: column.id, value: column.value, name: column.name, index })
  const send = (item: WorkItemListItem, to: MoveTarget, change: Partial<MoveWorkItemBody>) => {
    props.onMove(item, to, change, shownOf(change, { assigneeName: field === 'assignee' ? (lookups.people.find((p) => p.userId === to.value)?.displayName ?? null) : null, status: statuses.find((s) => s.value === to.value) ?? null }))
  }
  /** A move to a column (asks first where it must), or a new place in the same column. */
  const request = (item: WorkItemListItem, column: BoardColumn, index: number) => {
    const from = columnOf(item.id)
    const across = from?.id !== column.id
    if (across && !mayMoveTo(item, field, column.value, statuses)) return setRefused(item)
    setRefused(null)
    const change = across ? fieldChange(field, column.value) : {}
    const needs = across ? dropNeeds(field, column.value, statuses) : null
    if (needs) {
      setReason('')
      setPending({ item, to: target(column, index), change, needs })
      return
    }
    if (!across && from?.section) {
      const now = from.section.items.findIndex((i) => i.id === item.id)
      if (now === index) return
    }
    send(item, target(column, index), change)
  }

  const onDragStart = (event: DragStartEvent) => {
    const itemId = String(event.active.data.current?.itemId ?? '')
    setDraggingId(itemId)
    setRefused(null)
    const item = findItem(itemId)
    picked.current = item ? { id: item.id, version: item.version } : null
  }

  const onDragEnd = (event: DragEndEvent) => {
    setDraggingId(null)
    const now = findItem(String(event.active.data.current?.itemId ?? ''))
    const seen = picked.current
    picked.current = null
    const item = now && seen?.id === now.id ? { ...now, version: seen.version } : now
    const over = event.over
    if (!item || !over) return
    let column: BoardColumn | null = null
    let laneId: string | null = null
    let index = 0
    if (String(over.id).startsWith('over:')) {
      const overId = String(over.data.current?.itemId ?? '')
      const overItem = findItem(overId)
      column = columnOf(overId)
      if (!column || !overItem) return
      laneId = lanes ? (valueOf(overItem, lanes) ?? NONE) : NONE
      const moved = event.active.rect.current.translated
      const lowerHalf = moved ? moved.top + moved.height / 2 > over.rect.top + over.rect.height / 2 : false
      index = dropIndex(column.section?.items ?? [], item.id, overId, lowerHalf)
    } else {
      column = columns.find((c) => c.id === over.data.current?.columnId) ?? null
      laneId = String(over.data.current?.laneId ?? NONE)
      if (!column) return
      const lane = laneList.find((l) => l.id === laneId)
      const mine = lane ? inLane(column.section?.items ?? [], lane).filter((i) => i.id !== item.id) : []
      const last = mine[mine.length - 1]
      index = last ? dropIndex(column.section?.items ?? [], item.id, last.id, true) : dropIndex(column.section?.items ?? [], item.id, null, false)
    }
    // a move changes one field: a card stays in its own lane
    if (lanes && laneId !== (valueOf(item, lanes) ?? NONE)) return
    request(item, column, index)
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) => t('specs.views.board.announce.picked', { key: findItem(String(active.data.current?.itemId ?? ''))?.key ?? '' }),
    onDragOver: ({ active, over }) => (over ? t('specs.views.board.announce.over', { key: findItem(String(active.data.current?.itemId ?? ''))?.key ?? '' }) : undefined),
    onDragEnd: ({ active, over }) => t(over ? 'specs.views.board.announce.dropped' : 'specs.views.board.announce.canceled', { key: findItem(String(active.data.current?.itemId ?? ''))?.key ?? '' }),
    onDragCancel: ({ active }) => t('specs.views.board.announce.canceled', { key: findItem(String(active.data.current?.itemId ?? ''))?.key ?? '' }),
  }
  const dragged = draggingId ? findItem(draggingId) : null

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={cardsFirst}
      onDragStart={onDragStart}
      onDragCancel={() => {
        setDraggingId(null)
        picked.current = null
      }}
      onDragEnd={onDragEnd}
      accessibility={{ announcements, screenReaderInstructions: { draggable: t('specs.views.board.dragHint') } }}
    >
      {refused && (
        <div className="pb-3" data-board-refused={refused.key}>
          <Notice>{refused.key}: {field !== 'type' && <SetInJira item={refused} field={field} inline />}</Notice>
        </div>
      )}
      <div ref={regionRef} data-keeps-place="board" className="overflow-x-auto pb-2" data-board-region="" aria-label={props.label} role="region">
        <div className="flex w-max flex-col gap-3 print:w-auto">
          {laneList.map((lane, laneIndex) => (
            <div key={lane.id} className="flex flex-col gap-2" data-board-lane={lanes ? lane.id : undefined}>
              {lanes && (
                <h3 className="sticky left-0 w-fit text-label-sm font-semibold" id={`${id}-lane-${laneIndex}`}>
                  {laneName(lane)} <span className="font-normal text-foreground/70">{t('specs.views.board.laneCount', { count: columns.reduce((n, c) => n + inLane(c.section?.items ?? [], lane).length, 0) })}</span>
                </h3>
              )}
              {/* every column is as high as the highest: a card is let go anywhere in it, also under the last card of a short one */}
              <div className="flex items-stretch gap-3 print:flex-wrap">
                {columns.map((column) => (
                  <BoardColumnBox
                    key={column.id}
                    column={column}
                    folded={column.section?.collapsed ?? props.folded.has(column.id)}
                    name={nameOf(column)}
                    head={laneIndex === 0}
                    headingId={`${id}-col-${column.id}-${laneIndex}`}
                    lane={lane}
                    laneName={lanes ? laneName(lane) : null}
                    items={inLane(column.section?.items ?? [], lane)}
                    orgSlug={props.orgSlug}
                    movable={props.movable}
                    saving={props.saving}
                    draggingId={draggingId}
                    onToggle={props.onToggleColumn}
                    onMoveTo={setMoving}
                    onLoadMore={props.onLoadMore}
                    shown={shown}
                  />
                ))}
              </div>
            </div>
          ))}
          {lanes && (
            <div className="flex items-start gap-3">
              {columns.map((c) =>
                c.section && !(c.section.collapsed ?? props.folded.has(c.id)) ? (
                  <div key={c.id} className="w-72 shrink-0">{!c.section.complete && <MoreCards section={c.section} onLoadMore={props.onLoadMore} />}</div>
                ) : (
                  <div key={c.id} className="w-12 shrink-0" />
                ),
              )}
            </div>
          )}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {dragged ? (
          <div className="flex w-72 cursor-grabbing flex-col gap-1.5 rounded-md border border-accent bg-background p-2.5 shadow-elev-2" data-drag-overlay="">
            <CardFace item={dragged} orgSlug={props.orgSlug} isCopy />
          </div>
        ) : null}
      </DragOverlay>
      {moving && (
        <MoveToDialog
          item={moving}
          field={field}
          lanes={lanes}
          columns={columns.filter((c) => c.id === columnOf(moving.id)?.id || mayMoveTo(moving, field, c.value, statuses))}
          nameOf={nameOf}
          inLane={inLane}
          laneList={laneList}
          onClose={() => setMoving(null)}
          onMove={(column, place) => {
            const item = moving
            setMoving(null)
            setFollow({ id: item.id, key: item.key, columnId: column.id })
            const lane = laneList.find((l) => l.id === (lanes ? (valueOf(item, lanes) ?? NONE) : NONE))
            const cards = column.section?.items ?? []
            const mine = lane ? inLane(cards, lane) : cards
            // the place among the lane's cards, as an index among the column's
            const laneIndex = indexOfPlace(mine, item.id, place)
            const others = mine.filter((i) => i.id !== item.id)
            const index = laneIndex >= others.length ? (others.length > 0 ? dropIndex(cards, item.id, others[others.length - 1]!.id, true) : dropIndex(cards, item.id, null, false)) : dropIndex(cards, item.id, others[laneIndex]!.id, false)
            request(item, column, index)
          }}
        />
      )}
      {pending && (
        <SettingsDialog
          title={pending.needs === 'reason' ? t('specs.views.blockTitle', { key: pending.item.key }) : t('specs.views.board.cancelTitle', { key: pending.item.key })}
          name={pending.needs === 'reason' ? 'block-item' : 'cancel-item'}
          onClose={() => setPending(null)}
          onSubmit={() => {
            if (pending.needs === 'reason') {
              const why = reason.trim()
              if (!why) return
              send(pending.item, pending.to, { ...pending.change, blockedReason: why })
            } else send(pending.item, pending.to, pending.change)
            setPending(null)
          }}
          actions={
            <>
              <SecondaryButton onClick={() => setPending(null)}>{t('specs.views.cancel')}</SecondaryButton>
              {pending.needs === 'reason' ? (
                <PrimaryButton type="submit" disabled={!reason.trim()} data-block-submit="">{t('specs.workItems.page.setBlocked')}</PrimaryButton>
              ) : (
                <PrimaryButton type="submit" data-cancel-confirm="">{t('specs.views.board.cancelConfirm')}</PrimaryButton>
              )}
            </>
          }
        >
          {pending.needs === 'reason' ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t('specs.workItems.page.blockedReason')}</label>
              <textarea id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} required rows={3} className="rounded-md border border-border bg-background px-3 py-2 text-label-sm" data-block-reason="" />
            </div>
          ) : (
            <p className="text-label-sm" data-cancel-note="">{t(pending.item.taskRef && !pending.item.detachedAt ? 'specs.views.board.cancelNoteTask' : 'specs.views.board.cancelNote', { key: pending.item.key })}</p>
          )}
        </SettingsDialog>
      )}
    </DndContext>
  )
}

/** "Move to…": the column and the place, with the keyboard alone. Blocked and Canceled ask first, as a drop does. */
function MoveToDialog(props: {
  item: WorkItemListItem
  field: BoardField
  lanes: Lanes | null
  columns: readonly BoardColumn[]
  laneList: readonly Lane[]
  nameOf(c: BoardColumn): string
  inLane(items: readonly WorkItemListItem[], lane: Lane): readonly WorkItemListItem[]
  onClose(): void
  onMove(column: BoardColumn, place: MovePlace): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const { item, columns } = props
  const home = columns.find((c) => c.section?.items.some((i) => i.id === item.id)) ?? columns[0]!
  const [columnId, setColumnId] = useState(home.id)
  const [place, setPlace] = useState('bottom')
  const column = columns.find((c) => c.id === columnId) ?? home
  const lane = props.laneList.find((l) => l.id === (props.lanes ? (valueOf(item, props.lanes) ?? NONE) : NONE))
  const cards = (lane ? props.inLane(column.section?.items ?? [], lane) : (column.section?.items ?? [])).filter((i) => i.id !== item.id)
  return (
    <SettingsDialog
      title={t('specs.views.board.moveTitle', { key: item.key })}
      name="move-item"
      onClose={props.onClose}
      onSubmit={() => props.onMove(column, place === 'top' ? { at: 'top' } : place === 'bottom' ? { at: 'bottom' } : { at: 'after', key: place.slice('after:'.length) })}
      actions={
        <>
          <SecondaryButton onClick={props.onClose}>{t('specs.views.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" data-move-submit="">{t('specs.views.board.move')}</PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-column`} className="text-label-sm font-medium">{t('specs.views.board.moveColumn')}</label>
          <select
            id={`${id}-column`}
            value={columnId}
            onChange={(e) => {
              setColumnId(e.target.value)
              setPlace('bottom')
            }}
            className="rounded-md border border-border bg-background px-3 py-1.5 text-label-sm"
            data-move-column=""
          >
            {columns.map((c) => (
              <option key={c.id} value={c.id}>
                {props.nameOf(c)}
              </option>
            ))}
          </select>
          {props.field !== 'type' && setInJira(item, props.field) && <SetInJira item={item} field={props.field} />}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-place`} className="text-label-sm font-medium">{t('specs.views.board.movePlace')}</label>
          <select id={`${id}-place`} value={place} onChange={(e) => setPlace(e.target.value)} className="rounded-md border border-border bg-background px-3 py-1.5 text-label-sm" data-move-place="">
            <option value="top">{t('specs.views.board.placeTop')}</option>
            <option value="bottom">{t('specs.views.board.placeBottom')}</option>
            {cards.map((c) => (
              <option key={c.id} value={`after:${c.key}`}>
                {t('specs.views.board.placeAfter', { key: c.key, title: c.title ?? '' })}
              </option>
            ))}
          </select>
        </div>
      </div>
    </SettingsDialog>
  )
}
