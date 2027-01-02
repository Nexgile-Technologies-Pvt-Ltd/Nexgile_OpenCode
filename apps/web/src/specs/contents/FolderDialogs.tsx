/**
 * DOC-7: the dialogs of the specification's folders: a new one (or a new name and line for one that is there), where chosen parts go, and
 * deleting a folder, which deletes nothing in it. The rules' refusals show in the dialog, under the name where they are about the name.
 */
import { useId, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Folder, FolderPlus } from 'lucide-react'
import { SPEC_CONTENTS_LIMITS, type ContentsEntry, type SpecFolder } from '@nexgile/platform-client'
import { sameFolderName, type ContentsItem } from '@nexgile/spec-model/spec-contents'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { FoundSaid } from '../components/FoundSaid'
import { ListSearch, SEARCH_IN_WINDOW } from '../components/ListSearch'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged, CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { SPECS_AREA, SPECS_FIELD, SPECS_LABEL } from '../components/specs-styles'
import { checkedMove, contentsKey, folderChoices, pathNames } from './model'
import type { ContentsActions } from './useContents'
import { useSending } from './useSending'
import { holdsWords } from '../../shell/find-words'
import { useOpened } from '../../shell/opened'

export interface FolderDialogProps {
  folders: readonly SpecFolder[]
  actions: Pick<ContentsActions, 'addFolder' | 'changeFolder'>
  /** The folder to change; without it a new one is made in `parentId`. */
  folder?: SpecFolder
  parentId?: string | null
  /** What goes into the new folder at once. */
  entries?: readonly ContentsEntry[]
  onClose(): void
  onDone(folderId: string): void
}

export function FolderDialog({ folders, actions, folder, parentId = null, entries = [], onClose, onDone }: FolderDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  // what the person changed is told from what stood here when the dialog opened: what somebody else changed meanwhile stays
  const { opened, theirs, heard } = useOpened({ name: folder?.name ?? '', description: folder?.description ?? null })
  const [name, setName] = useState(folder?.name ?? '')
  const [description, setDescription] = useState(folder?.description ?? '')
  const [touched, setTouched] = useState(false)
  const { busy, problem, run, clear } = useSending()
  const trimmed = name.trim()
  const beside = folders.filter((f) => f.parentId === (folder ? folder.parentId : parentId) && f.id !== folder?.id)
  const fault = trimmed === '' ? 'specs.contents.folder.nameRequired' : beside.some((f) => sameFolderName(f.name, trimmed)) ? 'specs.contents.refused.nameTaken' : null
  const nameError = touched && fault ? t(fault) : problem?.field === 'name' ? t(problem.key, problem.values) : null
  const path = pathNames(folders, folder ? folder.parentId : parentId)

  function submit(event?: FormEvent) {
    event?.preventDefault()
    setTouched(true)
    if (fault) return
    const text = description.trim()
    let made = folder?.id ?? ''
    void run(async () => {
      if (folder) {
        const body = { ...(trimmed !== opened.name ? { name: trimmed } : {}), ...(text !== (opened.description ?? '') ? { description: text || null } : {}) }
        if (Object.keys(body).length > 0) {
          try {
            await actions.changeFolder(folder.id, { ...body, was: opened })
          } catch (error) {
            if (heard(error)) return CHANGED_MEANWHILE
            throw error
          }
        }
      } else made = await actions.addFolder({ name: trimmed, ...(text ? { description: text } : {}), parentId, ...(entries.length > 0 ? { entries: [...entries] } : {}) })
    }, () => onDone(made))
  }

  return (
    <SettingsDialog
      name="spec-folder"
      title={t(folder ? 'specs.contents.folder.editTitle' : 'specs.contents.folder.newTitle')}
      description={folder ? undefined : entries.length > 0 ? t('specs.contents.folder.withEntries', { count: entries.length }) : path.length > 0 ? t('specs.contents.folder.in', { path: path.join(' / ') }) : t('specs.contents.folder.atTop')}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-folder-save="">{t(folder ? 'specs.contents.folder.save' : 'specs.contents.folder.create')}</PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className={SPECS_LABEL}>{t('specs.contents.folder.name')}</label>
        <input
          id={`${id}-name`}
          name="name"
          autoFocus
          autoComplete="off"
          maxLength={SPEC_CONTENTS_LIMITS.nameChars}
          value={name}
          disabled={busy}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? `${id}-name-error` : undefined}
          onChange={(event) => {
            setName(event.target.value)
            if (problem) clear()
          }}
          className={SPECS_FIELD}
        />
        {nameError && <p id={`${id}-name-error`} className="text-label-sm text-destructive">{nameError}</p>}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-description`} className={SPECS_LABEL}>{t('specs.contents.folder.description')}</label>
        <textarea
          id={`${id}-description`}
          name="description"
          rows={2}
          maxLength={SPEC_CONTENTS_LIMITS.descriptionChars}
          value={description}
          disabled={busy}
          aria-describedby={`${id}-description-hint`}
          onChange={(event) => setDescription(event.target.value)}
          className={SPECS_AREA}
        />
        <p id={`${id}-description-hint`} className="text-label-sm text-foreground/70">{t('specs.contents.folder.descriptionHint')}</p>
      </div>
      <SpecsProblemNotice problem={problem && problem.field !== 'name' ? problem : null} />
      {theirs && <BothChanged fields={[theirs.name !== undefined && [t('specs.contents.folder.name'), theirs.name], theirs.description !== undefined && [t('specs.contents.folder.description'), theirs.description ?? '']]} />}
    </SettingsDialog>
  )
}

export interface MoveDialogProps {
  folders: readonly SpecFolder[]
  items: readonly ContentsItem[]
  entries: readonly ContentsEntry[]
  partial: boolean
  actions: Pick<ContentsActions, 'move'>
  onClose(): void
  /** Asks for a new folder with the chosen parts in it. */
  onNewFolder?(): void
  onDone(): void
}

/** Where the chosen parts go: every folder in the order of the index, and none. A folder where they cannot go says why. */
export function MoveDialog({ folders, items, entries, partial, actions, onClose, onNewFolder, onDone }: MoveDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const first = entries[0]!
  const at = first.kind === 'folder' ? (folders.find((f) => f.id === first.id)?.parentId ?? null) : (items.find((i) => contentsKey(i) === contentsKey(first))?.folderId ?? null)
  const [to, setTo] = useState<string | null | undefined>(undefined)
  const [filter, setFilter] = useState('')
  const { busy, problem, run } = useSending()
  const onlyFolders = entries.every((e) => e.kind === 'folder')
  const choices = useMemo(() => folderChoices(folders, items).map((choice) => {
    const move = checkedMove(folders, items, { entries: [...entries], to: choice.id })
    return { ...choice, refused: move.ok ? null : move.reason }
  }), [folders, items, entries])
  const words = filter.trim()
  const shown = words ? choices.filter((c) => holdsWords(words, c.number, ...pathNames(folders, c.id))) : choices
  const title = entries.length === 1 ? (first.kind === 'folder' ? folders.find((f) => f.id === first.id)?.name : items.find((i) => contentsKey(i) === contentsKey(first))?.title) ?? '' : ''

  const option = (value: string | null, label: string, level: number, note: string | null, disabled: boolean) => (
    <label key={value ?? 'none'} className={`flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-label-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${disabled ? 'opacity-50' : 'cursor-pointer hover:bg-fill-hover'} ${to === value ? 'bg-accent-tint' : ''}`} style={{ paddingInlineStart: `${(level - 1) * 1.25 + 0.5}rem` }}>
      <input type="radio" name={`${id}-to`} checked={to === value} disabled={disabled || busy} onChange={() => setTo(value)} data-move-to={value ?? 'none'} />
      {value !== null && <Folder aria-hidden="true" className="size-4 shrink-0 text-accent" />}
      <span className="min-w-0 wrap-anywhere">{label}</span>
      {note && <span className="shrink-0 text-muted-foreground">{note}</span>}
    </label>
  )

  return (
    <SettingsDialog
      name="move-parts"
      title={title ? t('specs.contents.move.titleOne', { title }) : t('specs.contents.move.title', { count: entries.length })}
      description={t('specs.contents.move.intro')}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        if (to !== undefined) void run(() => actions.move({ entries: [...entries], to }), onDone)
      }}
      actions={
        <>
          {onNewFolder && (
            <SecondaryButton className="mr-auto gap-2" onClick={onNewFolder} disabled={busy} data-move-new-folder="">
              <FolderPlus aria-hidden="true" className="size-4 shrink-0" />
              {t('specs.contents.move.newFolder')}
            </SecondaryButton>
          )}
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || to === undefined} aria-disabled={busy || to === undefined} data-move-save="">{t('specs.contents.move.save')}</PrimaryButton>
        </>
      }
    >
      {choices.length > 8 && (
        <div className={SEARCH_IN_WINDOW}>
          <ListSearch aria-label={t('specs.contents.move.filter')} placeholder={t('specs.contents.move.filter')} value={filter} maxLength={120} onChange={(event) => setFilter(event.target.value)} />
        </div>
      )}
      <FoundSaid isFiltered={Boolean(words)} words={words && shown.length === 0 ? t('specs.contents.move.noMatch') : t('specs.contents.move.found', { count: shown.length })} />
      <fieldset className="flex min-w-0 flex-col gap-0.5" data-move-choices={shown.length}>
        <legend className="sr-only">{t('specs.contents.move.where')}</legend>
        {!words && option(null, t(onlyFolders ? 'specs.contents.move.top' : 'specs.contents.move.none'), 1, at === null ? t('specs.contents.move.here') : null, onlyFolders ? !checkedMove(folders, items, { entries: [...entries], to: null }).ok : false)}
        {shown.map((c) => option(c.id, partial ? c.name : `${c.number} ${c.name}`, words ? 1 : c.level, c.id === at ? t('specs.contents.move.here') : c.refused === 'too_deep' ? t('specs.contents.move.tooDeep') : c.refused === 'name_taken' ? t('specs.contents.move.nameTaken') : null, c.refused !== null))}
        {words && shown.length === 0 && <p className="text-label-sm text-muted-foreground">{t('specs.contents.move.noMatch')}</p>}
      </fieldset>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function DeleteFolderDialog({ folder, folders, items, actions, onClose, onDone }: { folder: SpecFolder; folders: readonly SpecFolder[]; items: readonly ContentsItem[]; actions: Pick<ContentsActions, 'deleteFolder'>; onClose(): void; onDone(): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useSending()
  const inside = folders.filter((f) => f.parentId === folder.id).length + items.filter((i) => i.folderId === folder.id).length
  const above = pathNames(folders, folder.parentId).at(-1)
  return (
    <SettingsDialog
      name="delete-folder"
      title={t('specs.contents.delete.title', { title: folder.name })}
      description={inside === 0 ? t('specs.contents.delete.empty') : above ? t('specs.contents.delete.movesUp', { count: inside, folder: above }) : t('specs.contents.delete.movesOut', { count: inside })}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void run(() => actions.deleteFolder(folder.id), onDone)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-folder-delete="">{t('specs.contents.delete.confirm')}</DangerButton>
        </>
      }
    >
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
