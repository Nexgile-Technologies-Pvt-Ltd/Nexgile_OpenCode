/**
 * KB-2: the knowledge folders beside the file list (KnowledgePanel.tsx).
 *
 * - `FolderTree`: an ARIA tree (`role="tree"`, each row a `treeitem` with `aria-level`, `aria-posinset`, `aria-setsize`,
 *   `aria-expanded` and `aria-selected`, one row in the tab order at a time) whose root is **All files**, always open. The
 *   arrows, Home and End move through it (`folderTreeKey`), Enter or Space shows a folder's files. People who may change
 *   files drop a file's row on a folder to file it there (on **All files**: out of its folder), and a folder on another
 *   folder to move it there.
 * - `FolderActions`: New folder (in the folder shown, or at the top), and for the folder shown Rename, Move… and Delete.
 *   The Move form lists only the places the folder may go.
 * - `MoveToFolder`: a file's Move… form (the keyboard's way to file it): a list of the folders and **No folder**.
 *
 * The panel owns the folders and every request; a refusal comes back as words to show.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_FOLDER_MAX_DEPTH, KNOWLEDGE_FOLDER_NAME_MAX_CHARS, type KnowledgeFolder } from '@nexgile/platform-client'
import { ChevronDown, ChevronRight, Files, Folder, FolderOpen, FolderOutput, FolderPlus, Pencil, Trash2 } from 'lucide-react'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { dropSecondClick } from '../../settings/components/second-click'
import { textScale } from '../components/text-scale'
import { useBeforePaint } from '../components/before-paint'
import { ancestorsOf, DRAG_FILE, DRAG_FOLDER, folderMoveRefusal, folderMoveTargets, folderNameKey, folderPath, FOLDER_REFUSAL_KEYS, folderTreeKey, mayAddFolderUnder, orderFolders, visibleFolderRows } from './folders-model'

/** What a request of the panel answered: done, or refused with words to show. */
/** `now`: what somebody else has called the folder since the form was opened. */
export type FolderOutcome = { ok: true } | { ok: false; message: string; now?: string }

export interface FolderTreeProps {
  folders: readonly KnowledgeFolder[]
  /** The folder whose files show; null for All files. */
  selected: string | null
  onSelect(folderId: string | null): void
  /** Drops are taken (people who may change files). */
  canManage: boolean
  onDropFile(fileId: string, folderId: string | null): void
  onDropFolder(folderId: string, parentId: string | null): void
  /** A refused drop, in words (the panel says it in its live region). */
  onRefused(message: string): void
  /** A folder just made or moved: its parents open once, so it shows (a new object each time). */
  reveal?: { folderId: string } | null
  renderActions?: (folder: KnowledgeFolder) => ReactNode
}

const ROW = 'flex min-h-9 min-w-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function FolderTree({ folders, selected, onSelect, canManage, onDropFile, onDropFolder, onRefused, reveal = null, renderActions }: FolderTreeProps) {
  const { t } = useTranslation()
  const treeId = useId()
  const [hovered, setHovered] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(selected ? ancestorsOf(folders, selected) : []))
  const [focused, setFocused] = useState<string | null>(selected)
  const [dropOn, setDropOn] = useState<string | null | undefined>(undefined)
  const rowRefs = useRef(new Map<string, HTMLLIElement>())
  const moveFocus = useRef(false)
  const rows = useMemo(() => visibleFolderRows(folders, expanded), [folders, expanded])

  // The folder shown, and a folder just made or moved, are reachable: their parents open when they are shown (or once
  // their folder is listed), and only then, so a parent can still be closed afterwards.
  const opened = useRef<{ selected: string | null; reveal: { folderId: string } | null }>({ selected: null, reveal: null })
  useEffect(() => {
    const listed = (id: string) => folders.some((f) => f.id === id)
    const open: string[] = []
    if (selected !== opened.current.selected && (selected === null || listed(selected))) {
      opened.current.selected = selected
      if (selected) open.push(...ancestorsOf(folders, selected))
    }
    if (reveal !== opened.current.reveal && (reveal === null || listed(reveal.folderId))) {
      opened.current.reveal = reveal
      if (reveal) open.push(...ancestorsOf(folders, reveal.folderId))
    }
    if (open.length > 0) setExpanded((e) => (open.every((id) => e.has(id)) ? e : new Set([...e, ...open])))
  }, [selected, reveal, folders])

  // a folder deleted or moved out of view gives the focus back to All files
  const focusShown = focused === null || rows.some((r) => r.folder.id === focused) ? focused : null
  // Before the page is painted: a later effect of an older drawing would take a key that was pressed just after it for its own
  useBeforePaint(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    rowRefs.current.get(focusShown ?? '')?.focus()
  }, [focusShown, rows])

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.target instanceof HTMLButtonElement || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelect(focusShown)
      return
    }
    const next = folderTreeKey(event.key, rows, focusShown)
    if (!next) return
    event.preventDefault()
    if (next.expand) setExpanded((e) => new Set([...e, next.expand!]))
    if (next.collapse) setExpanded((e) => new Set([...e].filter((id) => id !== next.collapse)))
    moveFocus.current = true
    setFocused(next.focus)
  }

  function toggle(id: string) {
    setExpanded((e) => (e.has(id) ? new Set([...e].filter((x) => x !== id)) : new Set([...e, id])))
  }

  /** What is dragged: a file or a folder of this page, or nothing to take. */
  function dragged(event: DragEvent): 'file' | 'folder' | null {
    if (!canManage) return null
    const types = [...event.dataTransfer.types]
    return types.includes(DRAG_FILE) ? 'file' : types.includes(DRAG_FOLDER) ? 'folder' : null
  }

  const dropProps = (target: string | null) => ({
    onDragOver(event: DragEvent) {
      if (!dragged(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      if (dropOn !== target) setDropOn(target)
    },
    onDragLeave() {
      setDropOn((d) => (d === target ? undefined : d))
    },
    onDrop(event: DragEvent) {
      const kind = dragged(event)
      setDropOn(undefined)
      if (!kind) return
      event.preventDefault()
      if (kind === 'file') {
        const fileId = event.dataTransfer.getData(DRAG_FILE)
        if (fileId) onDropFile(fileId, target)
        return
      }
      const folderId = event.dataTransfer.getData(DRAG_FOLDER)
      if (!folderId) return
      const refusal = folderMoveRefusal(folders, folderId, target)
      if (refusal === 'same') return
      if (refusal) return onRefused(t(FOLDER_REFUSAL_KEYS[refusal], { max: KNOWLEDGE_FOLDER_MAX_DEPTH }))
      onDropFolder(folderId, target)
    },
  })

  const rowClass = (id: string | null) =>
    `${ROW} ${selected === id ? 'border-accent/20 bg-accent-tint font-medium text-accent' : 'border-transparent hover:bg-fill-hover'} ${dropOn === id ? 'ring-2 ring-accent' : ''}`

  return (
    <ul role="tree" aria-label={t('specs.knowledge.folders.tree')} className="flex flex-col gap-0.5" onKeyDown={onKeyDown} data-knowledge-folder-tree="">
      <li
        role="treeitem"
        aria-level={1}
        aria-posinset={1}
        aria-setsize={1}
        aria-selected={selected === null}
        aria-expanded={true}
        tabIndex={focusShown === null ? 0 : -1}
        ref={(el) => {
          if (el) rowRefs.current.set('', el)
          else rowRefs.current.delete('')
        }}
        className={rowClass(null)}
        onClick={() => {
          setFocused(null)
          onSelect(null)
        }}
        onFocus={() => setFocused(null)}
        {...dropProps(null)}
        data-knowledge-folder-all=""
        data-knowledge-drop-target={dropOn === null ? '' : undefined}
      >
        <Files aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 break-words">{t('specs.knowledge.folders.all')}</span>
      </li>
      {rows.map((row) => {
        const f = row.folder
        const isActive = selected === f.id || hovered === f.id
        const actions = (isActive || focusShown === f.id) && renderActions?.(f)
        const selectedLabelId = `${treeId}-${f.id}`
        const count = t('specs.knowledge.folders.fileCount', { count: f.fileCount })
        const FolderIcon = row.expanded || selected === f.id ? FolderOpen : Folder
        return (
          <li
            key={f.id}
            role="treeitem"
            aria-labelledby={actions ? `${selectedLabelId}-name ${selectedLabelId}-count` : undefined}
            aria-level={row.level + 1}
            aria-posinset={row.posinset}
            aria-setsize={row.setsize}
            aria-selected={selected === f.id}
            {...(row.hasChildren ? { 'aria-expanded': row.expanded } : {})}
            tabIndex={focusShown === f.id ? 0 : -1}
            ref={(el) => {
              if (el) rowRefs.current.set(f.id, el)
              else rowRefs.current.delete(f.id)
            }}
            className={`group/folder ${rowClass(f.id)}`}
            onPointerEnter={renderActions ? (event) => {
              if (event.pointerType !== 'touch') setHovered(f.id)
            } : undefined}
            onPointerLeave={renderActions ? () => setHovered(null) : undefined}
            style={{ paddingInlineStart: `min(${0.5 + row.level * 0.75}rem, 24%)` }}
            onClick={() => {
              setFocused(f.id)
              onSelect(f.id)
            }}
            onFocus={() => setFocused(f.id)}
            draggable={canManage}
            onDragStart={(event) => {
              event.dataTransfer.setData(DRAG_FOLDER, f.id)
              event.dataTransfer.effectAllowed = 'move'
            }}
            {...dropProps(f.id)}
            data-knowledge-folder={f.id}
            data-knowledge-drop-target={dropOn === f.id ? '' : undefined}
          >
            <span
              aria-hidden="true"
              className={`inline-flex w-4 shrink-0 justify-center text-foreground/65 ${row.hasChildren ? '' : 'invisible'}`}
              onClick={(event) => {
                event.stopPropagation()
                toggle(f.id)
              }}
            >
              {row.expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4 rtl:rotate-180" />}
            </span>
            <FolderIcon aria-hidden="true" className="size-4 shrink-0" />
            <span id={actions ? `${selectedLabelId}-name` : undefined} className={`min-w-0 flex-1 ${actions ? 'truncate' : 'break-words'}`} title={actions ? f.name : undefined} data-knowledge-folder-name="">
              {f.name}
            </span>
            <span id={actions ? `${selectedLabelId}-count` : undefined} className={`max-w-[35%] text-end text-label-sm text-muted-foreground tabular-nums ${actions ? 'min-w-0 truncate' : 'shrink-0 break-words'}`} title={actions ? count : undefined} data-knowledge-folder-count="">
              {count}
            </span>
            {actions && (
              <span className={`shrink-0 items-center gap-0.5 ${isActive ? 'flex' : 'hidden group-focus-visible/folder:flex has-focus-visible:flex has-[.folder-action-open]:flex'}`}>
                {actions}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** A folder's place in words: its path, or the top. */
function placeWords(folders: readonly KnowledgeFolder[], id: string | null, top: string): string {
  return id === null ? top : folderPath(folders, id).join(' / ')
}

export interface FolderActionsProps {
  folders: readonly KnowledgeFolder[]
  /** The folder shown and parent for new folders, or null for All files. */
  selected: string | null
  onCreate(name: string, parentId: string | null): Promise<FolderOutcome>
  onRename(folderId: string, name: string, was: { name: string }): Promise<FolderOutcome>
  onMove(folderId: string, parentId: string | null): Promise<FolderOutcome>
  onDelete(folderId: string): Promise<FolderOutcome>
  renderTree?(renderActions: NonNullable<FolderTreeProps['renderActions']>, newFolderButton: ReactNode): ReactNode
}

type FolderForm = 'new' | 'rename' | 'move' | 'delete'

/** The form that is open, the folder it is about (null: the top), and the folder that was shown when it was opened. */
interface OpenForm {
  form: FolderForm
  about: string | null
  shown: string | null
}

/** Whether a form stays with the folder `selected`: another folder shown starts them again, but the form of that folder. */
function staysWith(opened: OpenForm, selected: string | null): boolean {
  return opened.shown === selected || (opened.form !== 'new' && opened.about === selected)
}

// Align the form with the entire row, even when the trigger is the first of three icons.
function positionFolderForm(panel: HTMLElement, trigger: HTMLButtonElement) {
  const row = trigger.closest('[data-knowledge-folder]') ?? trigger
  const bounds = row.getBoundingClientRect()
  const container = trigger.closest('[data-knowledge-folders]')?.getBoundingClientRect() ?? bounds
  const gap = 6
  const width = Math.min(row === trigger ? container.width - 32 : bounds.width, 304 * textScale(), window.innerWidth - 16)
  const alignedLeft = row === trigger ? bounds.right - width : bounds.left
  const left = Math.max(8, container.left + 8, Math.min(alignedLeft, window.innerWidth - width - 8))
  panel.style.width = `${width}px`
  panel.style.left = `${left}px`
  const below = window.innerHeight - bounds.bottom - gap - 8
  const above = bounds.top - gap - 8
  const placeAbove = panel.scrollHeight + 2 > below && above > below
  panel.style.maxHeight = `${Math.max(0, placeAbove ? above : below)}px`
  panel.style.top = `${placeAbove ? bounds.top - gap - panel.offsetHeight : bounds.bottom + gap}px`
}

/** New folder and the row actions for people who may change files. */
export function FolderActions({ folders, selected, onCreate, onRename, onMove, onDelete, renderTree }: FolderActionsProps) {
  const { t } = useTranslation()
  const id = useId()
  const [opened, setOpened] = useState<OpenForm | null>(null)
  const [name, setName] = useState('')
  /** The name of the folder as the person saw it. */
  const [was, setWas] = useState('')
  const [to, setTo] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const popover = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  // decided with each drawing and not after it: a form of the folder before must not take the next click for its own
  const open = opened && staysWith(opened, selected) ? opened.form : null
  const actionId = opened?.about ?? null
  const selectedFolder = folders.find((f) => f.id === selected) ?? null
  const folder = open && open !== 'new' ? folders.find((f) => f.id === actionId) : selectedFolder
  const top = t('specs.knowledge.folders.top')
  const canAdd = mayAddFolderUnder(folders, selectedFolder?.id ?? null)
  const targets = useMemo(() => (folder ? folderMoveTargets(folders, folder.id) : []), [folders, folder])

  // another folder shown: its forms start again, also when the folder before is shown once more
  useEffect(() => {
    if (open) return
    popover.current?.hidePopover()
    setOpened((now) => (now && !staysWith(now, selected) ? null : now))
  }, [open, selected])

  useLayoutEffect(() => {
    const panel = popover.current
    const trigger = triggerRef.current
    if (!open || !panel || !trigger) return
    const position = () => positionFolderForm(panel, trigger)
    const dismiss = () => {
      if (!panel.matches(':popover-open')) setOpened(null)
    }
    panel.addEventListener('toggle', dismiss)
    panel.showPopover()
    position()
    panel.querySelector<HTMLElement>('input, select, [data-folder-cancel]')?.focus({ preventScroll: true })
    const observer = new ResizeObserver(position)
    observer.observe(panel)
    observer.observe(trigger.closest('[data-knowledge-folder]') ?? trigger)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      panel.removeEventListener('toggle', dismiss)
      observer.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open, actionId])

  function show(which: FolderForm, trigger: HTMLButtonElement, target = selectedFolder) {
    if (open === which && triggerRef.current === trigger && (!renderTree || popover.current?.matches(':popover-open'))) {
      close()
      return
    }
    triggerRef.current = trigger
    setError(null)
    setOpened({ form: which, about: target?.id ?? null, shown: selected })
    if (which === 'new') setName('')
    if (which === 'rename') {
      setName(target?.name ?? '')
      setWas(target?.name ?? '')
    }
    if (which === 'move') setTo('')
  }

  function close() {
    popover.current?.hidePopover()
    if (renderTree) triggerRef.current?.focus({ preventScroll: true })
    setOpened(null)
  }

  async function run(request: () => Promise<FolderOutcome>) {
    if (busy) return
    setBusy(true)
    try {
      const outcome = await request()
      if (outcome.ok) {
        close()
        setError(null)
      } else {
        setError(outcome.message)
        if (outcome.now !== undefined) {
          dropSecondClick(window)
          setWas(outcome.now)
        }
      }
    } finally {
      setBusy(false)
    }
  }

  function submitName(event: FormEvent) {
    event.preventDefault()
    const clean = name.trim()
    const problem = folderNameKey(clean)
    if (problem) return setError(t(problem, { max: KNOWLEDGE_FOLDER_NAME_MAX_CHARS }))
    if (open === 'new') void run(() => onCreate(clean, folder?.id ?? null))
    else if (folder) void run(() => onRename(folder.id, clean, { name: was }))
  }

  function submitMove(event: FormEvent) {
    event.preventDefault()
    if (!folder || to === '') return setError(t('specs.knowledge.folders.chooseWhere'))
    void run(() => onMove(folder.id, to === 'top' ? null : to))
  }

  const errorLine = error && (
    <p id={`${id}-error`} role="alert" className="text-label-sm text-destructive wrap-anywhere" data-knowledge-folder-error="">
      {error}
    </p>
  )
  const formClass = renderTree ? 'flex flex-col gap-2' : 'flex flex-col gap-2 rounded-md border border-border p-3'
  const formId = `${id}-${renderTree ? 'popover' : 'form'}`

  const renderActions = (folder: KnowledgeFolder) => ([
    { action: 'rename', label: t('specs.knowledge.folders.renameOf', { name: folder.name }), text: t('specs.knowledge.folders.rename'), Icon: Pencil, disabled: false },
    { action: 'move', label: t('specs.knowledge.folders.moveOf', { name: folder.name }), text: t('specs.knowledge.folders.move'), Icon: FolderOutput, disabled: folder.parentId === null && !folders.some((other) => folderMoveRefusal(folders, folder.id, other.id) === null) },
    { action: 'delete', label: t('specs.knowledge.folders.deleteOf', { name: folder.name }), text: t('specs.knowledge.folders.delete'), Icon: Trash2, disabled: false },
  ] as const).map(({ action, label, text, Icon, disabled }) => {
    const Button = action === 'delete' ? DangerButton : SecondaryButton
    const expanded = open === action && actionId === folder.id
    return (
      <Button
        key={action}
        className={renderTree ? `size-6 !p-0 focus-visible:ring-offset-0 ${expanded ? 'folder-action-open' : ''}` : undefined}
        title={renderTree ? label : undefined}
        aria-label={label}
        aria-haspopup={renderTree ? 'dialog' : undefined}
        aria-expanded={expanded}
        aria-controls={formId}
        disabled={disabled}
        data-knowledge-folder-rename={action === 'rename' ? '' : undefined}
        data-knowledge-folder-move={action === 'move' ? '' : undefined}
        data-knowledge-folder-delete={action === 'delete' ? '' : undefined}
        onClick={(event) => {
          event.stopPropagation()
          event.preventDefault()
          show(action, event.currentTarget, folder)
        }}
      >
        {renderTree ? <Icon aria-hidden="true" className="size-3.5" /> : text}
      </Button>
    )
  })

  const depthHint = !canAdd && <p className="text-label-sm text-foreground/65">{t('specs.knowledge.folders.errors.tooDeep', { max: KNOWLEDGE_FOLDER_MAX_DEPTH })}</p>
  const newLabel = t(folder && !renderTree ? 'specs.knowledge.folders.newIn' : 'specs.knowledge.folders.new')
  const newFolderButton = (
    <SecondaryButton className="min-h-9 gap-2 !px-3 text-label-sm" onClick={(event) => {
      event.preventDefault()
      show('new', event.currentTarget)
    }} aria-haspopup={renderTree ? 'dialog' : undefined} aria-expanded={open === 'new'} aria-controls={formId} disabled={!canAdd} data-knowledge-folder-new="">
      <FolderPlus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      {newLabel}
    </SecondaryButton>
  )
  const forms = (
    <>
      {(open === 'new' || open === 'rename') && (
        <form id={renderTree ? undefined : formId} className={formClass} onSubmit={submitName} data-knowledge-folder-form={open}>
          <TextField
            id={`${id}-name`}
            label={open === 'new' ? (folder ? t('specs.knowledge.folders.nameIn', { folder: folder.name }) : t('specs.knowledge.folders.name')) : t('specs.knowledge.folders.newName')}
            value={name}
            maxLength={KNOWLEDGE_FOLDER_NAME_MAX_CHARS}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                close()
              }
            }}
            autoFocus={!renderTree}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            data-knowledge-folder-name-input=""
          />
          {errorLine}
          <div className="flex flex-wrap justify-end gap-2">
            <SecondaryButton onClick={close} disabled={busy}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={busy} data-knowledge-folder-save="">
              {busy ? t('specs.knowledge.folders.saving') : open === 'new' ? t('specs.knowledge.folders.create') : t('specs.knowledge.folders.save')}
            </PrimaryButton>
          </div>
        </form>
      )}
      {open === 'move' && folder && (
        <form id={renderTree ? undefined : formId} className={formClass} onSubmit={submitMove} data-knowledge-folder-form="move">
          <label htmlFor={`${id}-to`} className="text-label-sm font-medium">
            {t('specs.knowledge.folders.moveTo', { name: folder.name })}
          </label>
          <select
            id={`${id}-to`}
            className="h-9 min-w-0 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            autoFocus={!renderTree}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            data-knowledge-folder-move-to=""
          >
            <option value="">{t('specs.knowledge.folders.choose')}</option>
            {targets.map((target) => (
              <option key={target ?? 'top'} value={target ?? 'top'}>
                {placeWords(folders, target, top)}
              </option>
            ))}
          </select>
          {errorLine}
          <div className="flex flex-wrap justify-end gap-2">
            <SecondaryButton onClick={close} disabled={busy}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={busy} data-knowledge-folder-move-save="">
              {busy ? t('specs.knowledge.folders.moving') : t('specs.knowledge.folders.moveButton')}
            </PrimaryButton>
          </div>
        </form>
      )}
      {open === 'delete' && folder && (
        <div id={renderTree ? undefined : formId} role="group" aria-label={t('specs.knowledge.folders.deleteConfirm', { name: folder.name })} className={formClass} data-knowledge-folder-form="delete">
          <p className="text-label-sm">{t('specs.knowledge.folders.deleteConfirm', { name: folder.name })}</p>
          {errorLine}
          <div className="flex flex-wrap justify-end gap-2">
            <SecondaryButton onClick={close} data-folder-cancel="" disabled={busy}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
            <DangerButton onClick={() => void run(() => onDelete(folder.id))} disabled={busy} data-knowledge-folder-delete-confirm="">
              {busy ? t('specs.knowledge.folders.deleting') : t('specs.knowledge.deleteYes')}
            </DangerButton>
          </div>
        </div>
      )}
    </>
  )

  if (!renderTree) return (
    <div className="flex flex-col gap-2" data-knowledge-folder-actions="">
      <div className="flex flex-wrap gap-2">{newFolderButton}{selectedFolder && renderActions(selectedFolder)}</div>
      {depthHint}
      {forms}
    </div>
  )

  const actionLabel = open && open !== 'new' ? t(`specs.knowledge.folders.${open}`) : newLabel
  return (
    <>
      {renderTree(renderActions, newFolderButton)}
      {depthHint && <div className="shrink-0 px-4 pb-2 sm:px-6">{depthHint}</div>}
      <div
        id={formId}
        ref={popover}
        popover="auto"
        role="dialog"
        aria-label={actionLabel}
        className="fixed inset-auto m-0 overflow-auto rounded-lg border border-border bg-raised p-3 text-foreground shadow-elev-2 [overflow-wrap:anywhere]"
      >
        {forms}
      </div>
    </>
  )
}

export interface MoveToFolderProps {
  folders: readonly KnowledgeFolder[]
  fileName: string
  /** The folder the file is in now. */
  current: string | null
  busy: boolean
  error: string | null
  onMove(folderId: string | null): void
  onCancel(): void
}

/** A file's Move… form: every folder, and No folder, but the one it is in. */
export function MoveToFolder({ folders, fileName, current, busy, error, onMove, onCancel }: MoveToFolderProps) {
  const { t } = useTranslation()
  const id = useId()
  const [to, setTo] = useState('')
  const [missing, setMissing] = useState(false)
  const options = useMemo(() => [null, ...orderFolders(folders).map((f) => f.id)].filter((target) => target !== current), [folders, current])
  const shown = missing ? t('specs.knowledge.folders.chooseWhere') : error
  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (to === '') return setMissing(true)
        onMove(to === 'none' ? null : to)
      }}
      aria-label={t('specs.knowledge.folders.fileMoveOf', { name: fileName })}
      data-knowledge-file-move-form=""
    >
      <label htmlFor={`${id}-to`} className="text-label-sm font-medium">
        {t('specs.knowledge.folders.fileMoveTo', { name: fileName })}
      </label>
      <select
        id={`${id}-to`}
        className="h-9 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
        value={to}
        onChange={(e) => {
          setTo(e.target.value)
          setMissing(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            onCancel()
          }
        }}
        autoFocus
        aria-invalid={shown ? true : undefined}
        aria-describedby={shown ? `${id}-error` : undefined}
        data-knowledge-file-move-to=""
      >
        <option value="">{t('specs.knowledge.folders.choose')}</option>
        {options.map((target) => (
          <option key={target ?? 'none'} value={target ?? 'none'}>
            {target === null ? t('specs.knowledge.folders.noFolder') : folderPath(folders, target).join(' / ')}
          </option>
        ))}
      </select>
      {shown && (
        <p id={`${id}-error`} role="alert" className="text-label-sm text-destructive wrap-anywhere" data-knowledge-file-move-error="">
          {shown}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={onCancel} disabled={busy}>
          {t('specs.knowledge.cancel')}
        </SecondaryButton>
        <PrimaryButton type="submit" disabled={busy} data-knowledge-file-move-save="">
          {busy ? t('specs.knowledge.folders.moving') : t('specs.knowledge.folders.moveButton')}
        </PrimaryButton>
      </div>
    </form>
  )
}
