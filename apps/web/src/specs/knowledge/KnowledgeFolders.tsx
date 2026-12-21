/**
 * KB-2: the knowledge folders beside the file list (KnowledgePanel.tsx).
 *
 * - `FolderTree`: an ARIA tree (`role="tree"`, each row a `treeitem` with `aria-level`, `aria-posinset`, `aria-setsize`,
 *   `aria-expanded` and `aria-selected`, one row in the tab order at a time) whose root is **All files**, always open. The
 *   arrows, Home and End move through it (`folderTreeKey`), Enter or Space shows a folder's files. People who may change
 *   files drop a file's row on a folder to file it there (on **All files**: out of its folder), and a folder on another
 *   folder to move it there.
 * - `FolderActions`: New folder (in the folder shown, or at the top), and for the folder shown Rename, Move… and Delete,
 *   each inline (no browser dialog); the Move form lists only the places the folder may go.
 * - `MoveToFolder`: a file's Move… form (the keyboard's way to file it): a list of the folders and **No folder**.
 *
 * The panel owns the folders and every request; a refusal comes back as words to show.
 */
import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_FOLDER_MAX_DEPTH, KNOWLEDGE_FOLDER_NAME_MAX_CHARS, type KnowledgeFolder } from '@nexgile/platform-client'
import { ChevronDown, ChevronRight, Files, Folder, FolderOpen, FolderPlus } from 'lucide-react'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ancestorsOf, DRAG_FILE, DRAG_FOLDER, folderMoveRefusal, folderMoveTargets, folderNameKey, folderPath, FOLDER_REFUSAL_KEYS, folderTreeKey, mayAddFolderUnder, orderFolders, visibleFolderRows } from './folders-model'

/** What a request of the panel answered: done, or refused with words to show. */
export type FolderOutcome = { ok: true } | { ok: false; message: string }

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
}

const ROW = 'flex min-h-9 min-w-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function FolderTree({ folders, selected, onSelect, canManage, onDropFile, onDropFolder, onRefused, reveal = null }: FolderTreeProps) {
  const { t } = useTranslation()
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
  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    rowRefs.current.get(focusShown ?? '')?.focus()
  }, [focusShown, rows])

  function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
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
        const FolderIcon = row.expanded || selected === f.id ? FolderOpen : Folder
        return (
          <li
            key={f.id}
            role="treeitem"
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
            className={rowClass(f.id)}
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
              className={`inline-flex w-4 shrink-0 justify-center text-foreground/60 ${row.hasChildren ? '' : 'invisible'}`}
              onClick={(event) => {
                event.stopPropagation()
                toggle(f.id)
              }}
            >
              {row.expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4 rtl:rotate-180" />}
            </span>
            <FolderIcon aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 break-words" data-knowledge-folder-name="">
              {f.name}
            </span>
            <span className="max-w-[35%] shrink-0 break-words text-end text-label-xs text-muted-foreground tabular-nums" data-knowledge-folder-count="">
              {t('specs.knowledge.folders.fileCount', { count: f.fileCount })}
            </span>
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
  /** The folder shown, which Rename, Move and Delete act on; null for All files. */
  selected: string | null
  onCreate(name: string, parentId: string | null): Promise<FolderOutcome>
  onRename(folderId: string, name: string): Promise<FolderOutcome>
  onMove(folderId: string, parentId: string | null): Promise<FolderOutcome>
  onDelete(folderId: string): Promise<FolderOutcome>
}

type Open = null | 'new' | 'rename' | 'move' | 'delete'

/** New folder, and Rename, Move… and Delete for the folder shown (people who may change files). */
export function FolderActions({ folders, selected, onCreate, onRename, onMove, onDelete }: FolderActionsProps) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState<Open>(null)
  const [name, setName] = useState('')
  const [to, setTo] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const folder = selected === null ? null : (folders.find((f) => f.id === selected) ?? null)
  const top = t('specs.knowledge.folders.top')
  const canAdd = mayAddFolderUnder(folders, folder?.id ?? null)
  const targets = useMemo(() => (folder ? folderMoveTargets(folders, folder.id) : []), [folders, folder])

  // another folder shown: its forms start again
  useEffect(() => {
    setOpen(null)
    setError(null)
  }, [selected])

  function show(which: Open) {
    setError(null)
    setOpen((o) => (o === which ? null : which))
    if (which === 'new') setName('')
    if (which === 'rename') setName(folder?.name ?? '')
    if (which === 'move') setTo('')
  }

  async function run(request: () => Promise<FolderOutcome>) {
    if (busy) return
    setBusy(true)
    try {
      const outcome = await request()
      if (outcome.ok) {
        setOpen(null)
        setError(null)
      } else {
        setError(outcome.message)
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
    else if (folder) void run(() => onRename(folder.id, clean))
  }

  function submitMove(event: FormEvent) {
    event.preventDefault()
    if (!folder || to === '') return setError(t('specs.knowledge.folders.chooseWhere'))
    void run(() => onMove(folder.id, to === 'top' ? null : to))
  }

  const errorLine = error && (
    <p id={`${id}-error`} role="alert" className="text-label-sm text-destructive" data-knowledge-folder-error="">
      {error}
    </p>
  )

  return (
    <div className="flex flex-col gap-2" data-knowledge-folder-actions="">
      <div className="flex flex-wrap gap-2">
        <SecondaryButton className="min-h-9 gap-2 !px-3 text-label-sm" onClick={() => show('new')} aria-expanded={open === 'new'} aria-controls={`${id}-form`} disabled={!canAdd} data-knowledge-folder-new="">
          <FolderPlus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {folder ? t('specs.knowledge.folders.newIn') : t('specs.knowledge.folders.new')}
        </SecondaryButton>
        {folder && (
          <>
            <SecondaryButton onClick={() => show('rename')} aria-expanded={open === 'rename'} aria-controls={`${id}-form`} aria-label={t('specs.knowledge.folders.renameOf', { name: folder.name })} data-knowledge-folder-rename="">
              {t('specs.knowledge.folders.rename')}
            </SecondaryButton>
            <SecondaryButton onClick={() => show('move')} aria-expanded={open === 'move'} aria-controls={`${id}-form`} aria-label={t('specs.knowledge.folders.moveOf', { name: folder.name })} disabled={targets.length === 0} data-knowledge-folder-move="">
              {t('specs.knowledge.folders.move')}
            </SecondaryButton>
            <DangerButton onClick={() => show('delete')} aria-expanded={open === 'delete'} aria-controls={`${id}-form`} aria-label={t('specs.knowledge.folders.deleteOf', { name: folder.name })} data-knowledge-folder-delete="">
              {t('specs.knowledge.folders.delete')}
            </DangerButton>
          </>
        )}
      </div>
      {!canAdd && <p className="text-label-sm text-foreground/60">{t('specs.knowledge.folders.errors.tooDeep', { max: KNOWLEDGE_FOLDER_MAX_DEPTH })}</p>}
      {(open === 'new' || open === 'rename') && (
        <form id={`${id}-form`} className="flex flex-col gap-2 rounded-md border border-border p-3" onSubmit={submitName} data-knowledge-folder-form={open}>
          <TextField
            id={`${id}-name`}
            label={open === 'new' ? (folder ? t('specs.knowledge.folders.nameIn', { folder: folder.name }) : t('specs.knowledge.folders.name')) : t('specs.knowledge.folders.newName')}
            value={name}
            maxLength={KNOWLEDGE_FOLDER_NAME_MAX_CHARS}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                setOpen(null)
              }
            }}
            autoFocus
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            data-knowledge-folder-name-input=""
          />
          {errorLine}
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} data-knowledge-folder-save="">
              {busy ? t('specs.knowledge.folders.saving') : open === 'new' ? t('specs.knowledge.folders.create') : t('specs.knowledge.folders.save')}
            </PrimaryButton>
            <SecondaryButton onClick={() => setOpen(null)} disabled={busy}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
          </div>
        </form>
      )}
      {open === 'move' && folder && (
        <form id={`${id}-form`} className="flex flex-col gap-2 rounded-md border border-border p-3" onSubmit={submitMove} data-knowledge-folder-form="move">
          <label htmlFor={`${id}-to`} className="text-label-sm font-medium">
            {t('specs.knowledge.folders.moveTo', { name: folder.name })}
          </label>
          <select
            id={`${id}-to`}
            className="h-9 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            autoFocus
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
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} data-knowledge-folder-move-save="">
              {busy ? t('specs.knowledge.folders.moving') : t('specs.knowledge.folders.moveButton')}
            </PrimaryButton>
            <SecondaryButton onClick={() => setOpen(null)} disabled={busy}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
          </div>
        </form>
      )}
      {open === 'delete' && folder && (
        <div id={`${id}-form`} role="group" aria-label={t('specs.knowledge.folders.deleteConfirm', { name: folder.name })} className="flex flex-col gap-2 rounded-md border border-border p-3" data-knowledge-folder-form="delete">
          <p className="text-label-sm">{t('specs.knowledge.folders.deleteConfirm', { name: folder.name })}</p>
          {errorLine}
          <div className="flex flex-wrap gap-2">
            <DangerButton onClick={() => void run(() => onDelete(folder.id))} disabled={busy} data-knowledge-folder-delete-confirm="">
              {busy ? t('specs.knowledge.folders.deleting') : t('specs.knowledge.deleteYes')}
            </DangerButton>
            <SecondaryButton onClick={() => setOpen(null)} disabled={busy}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
          </div>
        </div>
      )}
    </div>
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
        <p id={`${id}-error`} role="alert" className="text-label-sm text-destructive" data-knowledge-file-move-error="">
          {shown}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-knowledge-file-move-save="">
          {busy ? t('specs.knowledge.folders.moving') : t('specs.knowledge.folders.moveButton')}
        </PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>
          {t('specs.knowledge.cancel')}
        </SecondaryButton>
      </div>
    </form>
  )
}
