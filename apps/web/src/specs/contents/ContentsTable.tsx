/**
 * DOC-7: the contents of the specification, as numbered rows: folders with what is in them, then what is in no folder. A tree grid (ARIA):
 * the rows take the focus one at a time, and `partKey` of model.ts says what a key does. A row, or all that are chosen, moves by dragging
 * it, by Alt with an arrow, and by **Move to…** in its menu, which works without a mouse and on a phone. Every move is said in the status
 * line above the rows, and a refused one says why, also while the dragged row is over a place where it cannot go.
 *
 * The page owns the data and the dialogs; this file owns the focus, what is open and the drag.
 */
import { memo, useEffect, useId, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { useTranslation } from 'react-i18next'
import { BookOpen, Bot, ChevronDown, ChevronRight, Compass, Ellipsis, FileDown, FileText, Folder, FolderInput, FolderMinus, FolderOpen, FolderPlus, GripVertical, Palette, Pencil, Plus, Split, Trash2, type LucideIcon } from 'lucide-react'
import { SPEC_CONTENTS_LIMITS, type ContentsEntry, type MoveContentsBody, type SpecFolder } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { nameProps } from '../../shell/display'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../components/parts'
import { focusMenuButton, menuRow } from '../components/SpecMenu'
import { phaseWords, TYPE_KEYS } from '../phase'
import type { SpecsProblem } from '../specs-errors'
import { arrowMove, dropOn, entryOf, entryOfKey, partHref, partKey, refusalKey, totalsOf, zoneAt, type ContentsTotals, type PartItem, type PartMove, type PartRow, type PartZone } from './model'

/** Hovering a closed folder this long while dragging opens it. */
const OPEN_ON_HOVER_MS = 700

export type RowAction = 'newSpec' | 'newFolder' | 'rename' | 'move' | 'takeOut' | 'delete' | 'read' | 'divide' | 'review' | 'downloadOne' | 'downloadFile'

export interface ContentsTableProps {
  folders: readonly SpecFolder[]
  items: readonly PartItem[]
  rows: readonly PartRow[]
  orgSlug: string
  projectKey: string
  mayEdit: boolean
  mayCreate: boolean
  /** The agent is offered: divide a spec, look through a folder. */
  mayAsk: boolean
  /** A folder can be downloaded: as one file, and `files` as Word or PDF too. */
  mayDownload: 'none' | 'one' | 'files'
  /** No numbers and no totals: the person sees a part of the project. */
  partial: boolean
  now: number
  selected: ReadonlySet<string>
  onSelected(next: ReadonlySet<string>): void
  onToggle(folderId: string, open: boolean): void
  onAction(action: RowAction, row: PartRow): void
  onMove(body: MoveContentsBody): Promise<SpecsProblem | null>
}

export const DOCUMENT_ICONS: Record<'product' | 'steering' | 'system_design', LucideIcon> = { product: BookOpen, steering: Compass, system_design: Palette }
export const DOCUMENT_KIND_KEYS = { product: 'specs.contents.kind.product', steering: 'specs.contents.kind.steering', system_design: 'specs.contents.kind.design' } as const

export function PartIcon({ row, className = 'size-4 shrink-0' }: { row: Pick<PartRow, 'folder' | 'item' | 'expanded'>; className?: string }) {
  const Icon = row.folder ? (row.expanded ? FolderOpen : Folder) : row.item!.document ? DOCUMENT_ICONS[row.item!.document.kind] : FileText
  return <Icon aria-hidden="true" className={`${className} ${row.folder ? 'text-accent' : 'text-muted-foreground'}`} />
}

/** The share that is done, as a thin bar with its words beside it. */
export function DoneBar({ done, total, words }: { done: number; total: number; words: string }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span aria-hidden="true" className="h-1.5 w-14 overflow-hidden rounded-full bg-foreground/10">
        <span className="block h-full rounded-full bg-accent-solid" style={{ width: `${total > 0 ? Math.round((done / total) * 100) : 0}%` }} />
      </span>
      {words}
    </span>
  )
}

function MenuItem({ icon: Icon, children, onSelect, danger = false }: { icon: LucideIcon; children: ReactNode; onSelect(): void; danger?: boolean }) {
  return (
    <Menu.Item
      className={`${menuRow} ${danger ? 'text-destructive data-[highlighted]:bg-destructive/10 data-[highlighted]:text-destructive' : ''}`}
      onSelect={(event) => {
        focusMenuButton(event)
        onSelect()
      }}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {children}
    </Menu.Item>
  )
}

function RowMenu({ row, tabStop, mayEdit, mayCreate, mayAsk, mayDownload, onAction }: { row: PartRow; tabStop: boolean; mayEdit: boolean; mayCreate: boolean; mayAsk: boolean; mayDownload: ContentsTableProps['mayDownload']; onAction(action: RowAction): void }) {
  const { t } = useTranslation()
  if (!mayEdit && !row.folder) return null
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:bg-accent-tint data-[state=open]:text-accent"
        aria-label={t('specs.contents.row.menu', { title: row.title })}
        tabIndex={tabStop ? 0 : -1}
        data-part-menu=""
      >
        <Ellipsis aria-hidden="true" className="size-4" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={4} collisionPadding={12} data-specs-segments="spacious" className="z-dropdown w-max max-w-[calc(100vw-1.5rem)] min-w-48 border border-border bg-background shadow-elev-2">
          {row.folder && <MenuItem icon={BookOpen} onSelect={() => onAction('read')}>{t('specs.contents.row.read')}</MenuItem>}
          {row.folder && mayCreate && <MenuItem icon={Plus} onSelect={() => onAction('newSpec')}>{t('specs.contents.row.newSpec')}</MenuItem>}
          {row.folder && mayEdit && row.level < SPEC_CONTENTS_LIMITS.depth && <MenuItem icon={FolderPlus} onSelect={() => onAction('newFolder')}>{t('specs.contents.row.newFolder')}</MenuItem>}
          {row.folder && mayEdit && <MenuItem icon={Pencil} onSelect={() => onAction('rename')}>{t('specs.contents.row.rename')}</MenuItem>}
          {mayEdit && <MenuItem icon={FolderInput} onSelect={() => onAction('move')}>{t('specs.contents.row.move')}</MenuItem>}
          {mayEdit && row.item && row.number !== '' && <MenuItem icon={FolderMinus} onSelect={() => onAction('takeOut')}>{t('specs.contents.row.takeOut')}</MenuItem>}
          {row.item?.spec && mayEdit && mayCreate && mayAsk && <MenuItem icon={Split} onSelect={() => onAction('divide')}>{t('specs.contents.row.divide')}</MenuItem>}
          {row.folder && mayEdit && mayAsk && <MenuItem icon={Bot} onSelect={() => onAction('review')}>{t('specs.contents.row.review')}</MenuItem>}
          {row.folder && mayDownload !== 'none' && <MenuItem icon={FileDown} onSelect={() => onAction('downloadOne')}>{t('specs.repo.combined.button')}</MenuItem>}
          {row.folder && mayDownload === 'files' && <MenuItem icon={FileText} onSelect={() => onAction('downloadFile')}>{t('specs.docFiles.action')}</MenuItem>}
          {row.folder && mayEdit && <MenuItem icon={Trash2} danger onSelect={() => onAction('delete')}>{t('specs.contents.row.delete')}</MenuItem>}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

interface RowProps {
  row: PartRow
  href: string | null
  totals: ContentsTotals | undefined
  mayEdit: boolean
  mayCreate: boolean
  mayAsk: boolean
  mayDownload: ContentsTableProps['mayDownload']
  partial: boolean
  updated: string
  tabStop: boolean
  chosen: boolean
  drop: PartZone | null
  on: RowHandlers
}

interface RowHandlers {
  ref(key: string, el: HTMLTableRowElement | null): void
  focus(key: string): void
  select(key: string, range: boolean): void
  toggle(row: PartRow): void
  action(action: RowAction, row: PartRow): void
  dragStart(event: DragEvent<HTMLTableRowElement>, row: PartRow): void
  dragOver(event: DragEvent<HTMLTableRowElement>, row: PartRow): void
  dragLeave(event: DragEvent<HTMLTableRowElement>, row: PartRow): void
  drop(event: DragEvent<HTMLTableRowElement>, row: PartRow): void
  dragEnd(): void
}

const CELL = 'px-3 py-2 align-middle'
const DROP_CLASS: Record<PartZone, string> = { before: 'border-t-2 border-t-accent', after: 'border-b-2 border-b-accent', inside: 'bg-accent-tint outline-2 -outline-offset-2 outline-accent' }

const Row = memo(function Row({ row, href, totals, mayEdit, mayCreate, mayAsk, mayDownload, partial, updated, tabStop, chosen, drop, on }: RowProps) {
  const { t } = useTranslation()
  const { folder, item } = row
  const spec = item?.spec
  const words = spec ? phaseWords(spec) : null
  const state = spec ? (spec.finished ? t('specs.contents.finished') : t(words!.key, words!.values)) : item?.document ? t(DOCUMENT_KIND_KEYS[item.document.kind]) : ''
  const work = folder ? (totals ? { done: totals.done, total: totals.items } : null) : (spec?.workItems ?? null)
  const count = !folder || !totals || partial ? '' : totals.specs === 0 && totals.documents > 0 ? t('specs.contents.count.documents', { count: totals.documents }) : totals.specs === 0 ? t('specs.contents.row.empty') : t('specs.contents.row.specs', { count: totals.specs })
  const progress = folder && totals && totals.specs > 0 && !partial ? t('specs.contents.row.finishedOf', { done: totals.finished, count: totals.specs }) : ''
  return (
    <tr
      ref={(el) => on.ref(row.key, el)}
      role="row"
      aria-level={row.level}
      aria-posinset={row.posinset}
      aria-setsize={row.setsize}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      aria-selected={mayEdit ? chosen : undefined}
      tabIndex={tabStop ? 0 : -1}
      draggable={mayEdit}
      onFocus={(event) => {
        if (event.target === event.currentTarget) on.focus(row.key)
      }}
      onDragStart={(event) => on.dragStart(event, row)}
      onDragOver={(event) => on.dragOver(event, row)}
      onDragLeave={(event) => on.dragLeave(event, row)}
      onDrop={(event) => on.drop(event, row)}
      onDragEnd={on.dragEnd}
      className={`group border-t border-border outline-none first:border-t-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${chosen ? 'bg-accent-tint' : folder ? 'bg-foreground/[0.02]' : ''} ${row.onTheWay ? 'text-foreground/70' : ''} ${drop ? DROP_CLASS[drop] : 'hover:bg-fill-hover'}`}
      data-part={row.key}
      data-part-number={row.number}
      data-spec-row={spec?.slug}
      data-folder-row={folder?.name}
      data-document-row={item?.document?.name}
      data-level={row.level}
      data-drop={drop ?? undefined}
    >
      <td role="gridcell" className="w-full min-w-0 py-2 pr-3 pl-2 align-middle">
        <div className="flex min-w-0 items-center gap-1.5" style={{ paddingInlineStart: `calc(var(--contents-step) * ${row.level - 1})` }}>
          {mayEdit && (
            <span className="flex shrink-0 items-center">
              <GripVertical aria-hidden="true" className="hidden size-4 cursor-grab text-foreground/0 group-hover:text-muted-foreground md:block" />
              <input
                type="checkbox"
                tabIndex={tabStop ? 0 : -1}
                checked={chosen}
                aria-label={t('specs.contents.row.select', { title: row.title })}
                onChange={() => {}}
                onClick={(event) => on.select(row.key, event.shiftKey)}
                className="size-4 shrink-0 accent-[var(--accent)]"
                data-part-select=""
              />
            </span>
          )}
          {folder ? (
            <button
              type="button"
              tabIndex={-1}
              aria-label={t(row.expanded ? 'specs.contents.row.close' : 'specs.contents.row.open', { title: row.title })}
              disabled={!row.hasChildren}
              onClick={() => on.toggle(row)}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground enabled:hover:bg-accent-tint enabled:hover:text-accent disabled:opacity-30"
              data-folder-toggle={row.expanded ? 'open' : 'closed'}
            >
              {row.expanded ? <ChevronDown aria-hidden="true" className="size-4" /> : <ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" />}
            </button>
          ) : <span aria-hidden="true" className="w-1 shrink-0" />}
          <PartIcon row={row} />
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex min-w-0 items-baseline gap-2">
              {row.number !== '' && !partial && <span className="shrink-0 font-mono text-label-sm text-muted-foreground" data-number="">{row.number}</span>}
              {href ? (
                <ShellLink href={href} tabIndex={-1} draggable={false} className="min-w-0 wrap-anywhere font-medium underline-offset-2 hover:text-accent hover:underline" data-spec-link={spec ? '' : undefined}>
                  <span {...nameProps(row.title, 120)} />
                </ShellLink>
              ) : (
                <button type="button" tabIndex={-1} onClick={() => on.toggle(row)} className="min-w-0 text-left font-semibold wrap-anywhere">
                  <span {...nameProps(row.title, 120)} />
                </button>
              )}
              {spec?.type === 'bugfix' && <span className="shrink-0 rounded-full border border-border px-1.5 text-label-sm text-muted-foreground">{t(TYPE_KEYS.bugfix)}</span>}
            </div>
            {folder?.description && <p className="line-clamp-2 text-label-sm text-muted-foreground">{folder.description}</p>}
            <p className="text-label-sm text-muted-foreground lg:hidden">{folder ? progress || count : state}</p>
          </div>
        </div>
      </td>
      <td role="gridcell" className={`${CELL} hidden whitespace-nowrap text-muted-foreground lg:table-cell`} data-part-state="">
        {folder ? (progress || count) : spec ? <span className={spec.finished ? 'text-success' : ''}>{state}</span> : state}
      </td>
      <td role="gridcell" className={`${CELL} hidden text-muted-foreground xl:table-cell`}>
        {work && work.total > 0 && !partial ? <DoneBar done={work.done} total={work.total} words={t('specs.contents.row.items', { done: work.done, count: work.total })} /> : null}
      </td>
      <td role="gridcell" className={`${CELL} hidden whitespace-nowrap text-muted-foreground md:table-cell`}>{updated}</td>
      <td role="gridcell" className="py-1 pr-2 text-right align-middle"><RowMenu row={row} tabStop={tabStop} mayEdit={mayEdit} mayCreate={mayCreate} mayAsk={mayAsk} mayDownload={totals && totals.specs + totals.documents > 0 ? mayDownload : 'none'} onAction={(action) => on.action(action, row)} /></td>
    </tr>
  )
})

export function ContentsTable({ folders, items, rows, orgSlug, projectKey, mayEdit, mayCreate, mayAsk, mayDownload, partial, now, selected, onSelected, onToggle, onAction, onMove }: ContentsTableProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const helpId = useId()
  const totals = useMemo(() => totalsOf(folders, items), [folders, items])
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const [said, setSaid] = useState<{ text: string; refused: boolean }>({ text: '', refused: false })
  const [drop, setDrop] = useState<{ key: string; zone: PartZone } | null>(null)
  const [overLoose, setOverLoose] = useState(false)
  const dragging = useRef<ContentsEntry[] | null>(null)
  const refusedAt = useRef('')
  const hover = useRef<{ key: string; timer: ReturnType<typeof setTimeout> } | null>(null)
  const elements = useRef(new Map<string, HTMLTableRowElement>())
  const wantFocus = useRef(false)
  const lastChosen = useRef<string | null>(null)
  const stop = focusKey !== null && rows.some((r) => r.key === focusKey) ? focusKey : (rows[0]?.key ?? null)

  useEffect(() => {
    if (!wantFocus.current || stop === null) return
    wantFocus.current = false
    elements.current.get(stop)?.focus()
  })
  useEffect(() => () => {
    if (hover.current) clearTimeout(hover.current.timer)
  }, [])

  const say = (text: string, refused = false) => setSaid((prev) => ({ text: prev.text === text ? `${text}\u00a0` : text, refused }))
  const titleOf = (key: string | null) => {
    if (key === null) return ''
    const { kind, id } = entryOfKey(key)
    return kind === 'folder' ? (folders.find((f) => f.id === id)?.name ?? '') : (items.find((i) => i.kind === kind && i.id === id)?.title ?? '')
  }
  const refuse = (move: Extract<PartMove, { ok: false }>) => say(t(refusalKey(move.reason), { title: titleOf(move.key), max: SPEC_CONTENTS_LIMITS.depth }), true)

  async function run(move: PartMove | null) {
    if (!move) return
    if (!move.ok) return refuse(move)
    const { body } = move
    const title = body.entries.length === 1 ? titleOf(`${body.entries[0]!.kind}:${body.entries[0]!.id}`) : ''
    const where = body.to === null ? null : (folders.find((f) => f.id === body.to)?.name ?? '')
    const what = title || t('specs.contents.moved.count', { count: body.entries.length })
    say(where !== null ? t('specs.contents.moved.into', { title: what, folder: where }) : body.entries.every((e) => e.kind === 'folder') ? t('specs.contents.moved.top', { title: what }) : t('specs.contents.moved.out', { title: what }))
    const problem = await onMove(body)
    if (problem && !problem.silent) say(t(problem.key, { title: what, ...problem.values }), true)
  }

  function clearHover() {
    if (hover.current) clearTimeout(hover.current.timer)
    hover.current = null
  }

  function select(key: string, range: boolean) {
    const next = new Set(selected)
    const from = range && lastChosen.current ? rows.findIndex((r) => r.key === lastChosen.current) : -1
    const to = rows.findIndex((r) => r.key === key)
    if (from >= 0 && to >= 0) for (const r of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(r.key)
    else if (!next.delete(key)) next.add(key)
    lastChosen.current = key
    onSelected(next)
  }

  const current: RowHandlers = {
    ref(key, el) {
      if (el) elements.current.set(key, el)
      else elements.current.delete(key)
    },
    focus: (key) => setFocusKey(key),
    select,
    toggle: (row) => row.folder && row.hasChildren && onToggle(row.folder.id, !row.expanded),
    action: onAction,
    dragStart(event, row) {
      if (!mayEdit) return
      dragging.current = selected.has(row.key) ? rows.filter((r) => selected.has(r.key)).map(entryOf) : [entryOf(row)]
      refusedAt.current = ''
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', row.title)
    },
    dragOver(event, row) {
      const dragged = dragging.current
      if (!dragged) return
      const rect = event.currentTarget.getBoundingClientRect()
      const zone = zoneAt(row, dragged, event.clientY - rect.top, rect.height)
      if (hover.current?.key !== row.key) {
        clearHover()
        if (row.folder && row.hasChildren && !row.expanded) hover.current = { key: row.key, timer: setTimeout(() => onToggle(row.folder!.id, true), OPEN_ON_HOVER_MS) }
      }
      const move = dropOn(folders, items, dragged, row, zone)
      if (!move || !move.ok) {
        if (drop) setDrop(null)
        const at = `${row.key}:${zone}`
        if (move && refusedAt.current !== at) {
          refusedAt.current = at
          refuse(move)
        }
        return
      }
      refusedAt.current = ''
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      if (row.number === '') {
        if (!overLoose) setOverLoose(true)
        if (drop) setDrop(null)
      } else if (drop?.key !== row.key || drop.zone !== zone) setDrop({ key: row.key, zone })
    },
    dragLeave(event, row) {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
      if (drop?.key === row.key) setDrop(null)
      if (row.number === '') setOverLoose(false)
      clearHover()
    },
    drop(event, row) {
      const dragged = dragging.current
      const rect = event.currentTarget.getBoundingClientRect()
      const zone = dragged ? zoneAt(row, dragged, event.clientY - rect.top, rect.height) : null
      current.dragEnd()
      if (!dragged || !zone) return
      event.preventDefault()
      void run(dropOn(folders, items, dragged, row, zone))
    },
    dragEnd() {
      dragging.current = null
      clearHover()
      setDrop(null)
      setOverLoose(false)
    },
  }
  // the rows are many: they are drawn again only when something of their own changed, so what they call stays the same
  const handlers = useRef(current)
  handlers.current = current
  const on = useMemo((): RowHandlers => ({
    ref: (key, el) => handlers.current.ref(key, el),
    focus: (key) => handlers.current.focus(key),
    select: (key, range) => handlers.current.select(key, range),
    toggle: (row) => handlers.current.toggle(row),
    action: (action, row) => handlers.current.action(action, row),
    dragStart: (event, row) => handlers.current.dragStart(event, row),
    dragOver: (event, row) => handlers.current.dragOver(event, row),
    dragLeave: (event, row) => handlers.current.dragLeave(event, row),
    drop: (event, row) => handlers.current.drop(event, row),
    dragEnd: () => handlers.current.dragEnd(),
  }), [])

  function onKeyDown(event: KeyboardEvent<HTMLTableElement>) {
    if (stop === null) return
    // a key in the row's own controls is theirs, but for the arrows that leave the row
    if (event.target !== elements.current.get(stop)) return
    const result = partKey(rows, stop, event, mayEdit)
    if (!result) return
    event.preventDefault()
    if (result.type === 'focus') {
      wantFocus.current = true
      setFocusKey(result.key)
    } else if (result.type === 'toggle') onToggle(result.folderId, result.open)
    else if (result.type === 'open') navigateShell(partHref(orgSlug, projectKey, result.row.item!))
    else if (result.type === 'select') select(result.key, false)
    else {
      wantFocus.current = true
      void run(arrowMove(folders, items, rows, stop, result.arrow))
    }
  }

  const looseAt = rows.findIndex((r) => r.number === '')
  const inFolders = looseAt < 0 ? rows : rows.slice(0, looseAt)
  const loose = looseAt < 0 ? [] : rows.slice(looseAt)
  const draw = (row: PartRow) => {
    const updatedAt = row.item?.spec?.updatedAt ?? row.item?.document?.updatedAt
    return (
      <Row
        key={row.key}
        row={row}
        href={row.item ? partHref(orgSlug, projectKey, row.item) : null}
        totals={row.folder ? totals.get(row.folder.id) : undefined}
        mayEdit={mayEdit}
        mayCreate={mayCreate}
        mayAsk={mayAsk}
        mayDownload={mayDownload}
        partial={partial}
        updated={updatedAt ? (relativeTime(updatedAt, now, locale) ?? '') : ''}
        tabStop={row.key === stop}
        chosen={selected.has(row.key)}
        drop={drop?.key === row.key ? drop.zone : null}
        on={on}
      />
    )
  }
  const head = 'px-3 py-2 text-left text-label-sm font-medium text-foreground/70'
  return (
    <div className="flex min-w-0 flex-col gap-2" data-contents="">
      <p role="status" className={said.text === '' ? 'sr-only' : `text-label-sm ${said.refused ? 'text-destructive' : 'text-foreground/70'}`} data-contents-said={said.refused ? 'refused' : 'moved'}>{said.text}</p>
      <div className="overflow-hidden rounded-xl border border-border bg-raised shadow-lift-1">
        <table role="treegrid" aria-label={t('specs.contents.label')} aria-describedby={helpId} aria-multiselectable={mayEdit || undefined} className="w-full border-collapse text-label-sm [--contents-step:0.5rem] sm:[--contents-step:1.25rem]" onKeyDown={onKeyDown} data-contents-rows={rows.length}>
          <thead className="border-b border-border bg-sunken max-md:sr-only">
            <tr role="row">
              <th role="columnheader" scope="col" className={head}>{t('specs.contents.column.part')}</th>
              <th role="columnheader" scope="col" className={`${head} hidden lg:table-cell`}>{t('specs.contents.column.state')}</th>
              <th role="columnheader" scope="col" className={`${head} hidden xl:table-cell`}>{t('specs.contents.column.items')}</th>
              <th role="columnheader" scope="col" className={`${head} hidden md:table-cell`}>{t('specs.contents.column.updated')}</th>
              <th role="columnheader" scope="col" className={head}><span className="sr-only">{t('specs.contents.column.actions')}</span></th>
            </tr>
          </thead>
          <tbody role="rowgroup">{inFolders.map((row) => draw(row))}</tbody>
          {loose.length > 0 && (
            <tbody role="rowgroup" className={`border-t-2 border-border ${overLoose ? 'bg-accent-tint' : ''}`} data-contents-loose={loose.length}>
              {inFolders.length > 0 && (
                <tr role="row"><th role="rowheader" scope="rowgroup" colSpan={5} className="bg-sunken px-3 py-2 text-left font-medium text-muted-foreground">{t('specs.contents.loose', { count: loose[0]!.setsize })}</th></tr>
              )}
              {loose.map((row) => draw(row))}
            </tbody>
          )}
        </table>
      </div>
      <p id={helpId} className="text-label-sm text-muted-foreground max-md:sr-only">{t(mayEdit ? 'specs.contents.helpMove' : 'specs.contents.help')}</p>
    </div>
  )
}
