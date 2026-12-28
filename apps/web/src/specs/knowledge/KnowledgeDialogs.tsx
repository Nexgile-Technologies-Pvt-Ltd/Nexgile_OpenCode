/** KNW-1: the windows of the Knowledge page: a name for a folder, a note or a file, another place for one, and the question before something is deleted. */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Folder } from 'lucide-react'
import { KNOWLEDGE_FOLDER_NAME_MAX_CHARS, knowledgeNameProblem, type KnowledgeFile, type KnowledgeFolder, type KnowledgeTreeItem, type PlatformClient } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf } from '../../shell/errors'
import { ListSearch } from '../components/ListSearch'
import { SpecsProblemNotice } from '../components/parts'
import { useSending } from '../contents/useSending'
import type { SpecsProblem } from '../specs-errors'
import { folderNameKey, folderPath, placesFor } from './folders-model'
import { knowledgeProblem } from './model'
import { nameOf, nameParts } from './name-model'

/** A name that was refused stands at the field, everything else below it. */
const isAboutName = (error: unknown): boolean => codeOf(error) === 'name_taken' || codeOf(error) === 'validation_failed'
const problemOf = (error: unknown): SpecsProblem => ({ ...knowledgeProblem(error), ...(isAboutName(error) ? { field: 'name' } : {}) })

export interface NameDialogProps {
  name: string
  title: string
  label: string
  /** Where it goes, or what stays of the name. */
  hint?: string | undefined
  initial?: string
  saveLabel: string
  /** The name as it is sent; null: nothing can be called so, and `invalid` says why. */
  check(typed: string): string | null
  invalid(typed: string): string
  save(name: string): Promise<SpecsProblem | null | void>
  onClose(): void
}

/** Asks for one name. The field keeps what was typed when the server refuses it. */
export function NameDialog({ name, title, label, hint, initial = '', saveLabel, check, invalid, save, onClose }: NameDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState(initial)
  const [isTouched, setTouched] = useState(false)
  const { busy, problem, run, clear } = useSending(problemOf)
  const checked = check(typed)
  const error = isTouched && checked === null ? invalid(typed) : problem?.field === 'name' ? t(problem.key, problem.values) : null
  return (
    <SettingsDialog
      name={name}
      title={title}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (checked !== null) void run(() => save(checked), onClose)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} data-knowledge-name-save="">{busy ? t('specs.knowledge.folders.saving') : saveLabel}</PrimaryButton>
        </>
      }
    >
      <TextField
        id={`${id}-name`}
        label={label}
        value={typed}
        maxLength={255}
        autoFocus
        autoComplete="off"
        error={error}
        {...(hint ? { hint } : {})}
        onChange={(event) => {
          setTyped(event.target.value)
          if (problem) clear()
        }}
        data-knowledge-name=""
      />
      <SpecsProblemNotice problem={problem?.field === 'name' ? null : problem} />
    </SettingsDialog>
  )
}

/** The names of a folder: without `folder` it is a new one in `parentId`. */
export function KnowledgeFolderDialog({ folders, folder, parentId, save, onClose }: { folders: readonly KnowledgeFolder[]; folder?: { name: string }; parentId: string | null; save(name: string): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const path = folderPath(folders, parentId).join(' / ')
  return (
    <NameDialog
      name="knowledge-folder"
      title={folder ? t('specs.knowledge.folders.renameOf', { name: folder.name }) : t('specs.knowledge.folders.new')}
      label={t('specs.knowledge.folders.name')}
      hint={!folder && path !== '' ? t('specs.knowledge.tree.goesIn', { folder: path }) : undefined}
      initial={folder?.name ?? ''}
      saveLabel={t(folder ? 'specs.knowledge.folders.save' : 'specs.knowledge.folders.create')}
      check={(typed) => (folderNameKey(typed.trim()) === null ? typed.trim() : null)}
      invalid={(typed) => t(folderNameKey(typed.trim()) ?? '', { max: KNOWLEDGE_FOLDER_NAME_MAX_CHARS })}
      save={save}
      onClose={onClose}
    />
  )
}

export function NoteDialog({ folders, folderId, save, onClose }: { folders: readonly KnowledgeFolder[]; folderId: string | null; save(name: string): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const path = folderPath(folders, folderId).join(' / ')
  return (
    <NameDialog
      name="knowledge-note"
      title={t('specs.knowledge.notes.new')}
      label={t('specs.knowledge.notes.name')}
      hint={path === '' ? undefined : t('specs.knowledge.tree.goesIn', { folder: path })}
      saveLabel={t('specs.knowledge.tree.writeNote')}
      check={(typed) => (knowledgeNameProblem(typed.trim()) === null ? typed.trim() : null)}
      invalid={() => t('specs.knowledge.notes.nameInvalid')}
      save={save}
      onClose={onClose}
    />
  )
}

export function FileNameDialog({ file, save, onClose }: { file: Pick<KnowledgeFile, 'name' | 'kind'>; save(name: string): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const { stem, ending } = nameParts(file)
  return (
    <NameDialog
      name="knowledge-rename"
      title={t('specs.knowledge.rename.openOf', { name: file.name })}
      label={t('specs.knowledge.rename.label')}
      hint={ending ? t('specs.knowledge.rename.ending', { ending }) : undefined}
      initial={stem}
      saveLabel={t('specs.knowledge.rename.save')}
      check={(typed) => nameOf(typed, ending)}
      invalid={() => t('specs.knowledge.rename.nameInvalid')}
      save={async (name) => {
        if (name !== file.name) await save(name)
      }}
      onClose={onClose}
    />
  )
}

/** Another folder for a file or a folder. */
export function MoveKnowledgeDialog({ folders, item, from, move, onClose }: { folders: readonly KnowledgeFolder[]; item: KnowledgeTreeItem; from: string | null; move(to: string | null): Promise<unknown>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [to, setTo] = useState<string | null | undefined>(undefined)
  const [filter, setFilter] = useState('')
  const { busy, problem, run } = useSending(knowledgeProblem)
  const places = useMemo(() => placesFor(folders, item.folderId), [folders, item.folderId])
  const words = filter.trim().toLowerCase()
  const shown = words === '' ? places : places.filter(({ folder }) => folderPath(folders, folder.id).join(' ').toLowerCase().includes(words))
  const option = (value: string | null, label: string, level: number, note: string | null) => (
    <label key={value ?? 'top'} className={`flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-label-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${note ? 'opacity-60' : 'hover:bg-hover'}`} style={{ paddingInlineStart: `${level * 0.75}rem` }}>
      <input type="radio" name={`${id}-to`} checked={to === value} disabled={note !== null || busy} onChange={() => setTo(value)} data-knowledge-move-to={value ?? 'top'} />
      {value !== null && <Folder aria-hidden="true" className="size-4 shrink-0 text-accent" />}
      <span className="min-w-0 wrap-anywhere">{label}</span>
      {note && <span className="shrink-0 text-muted-foreground">{note}</span>}
    </label>
  )
  const here = t('specs.knowledge.tree.isHere')
  return (
    <SettingsDialog
      name="knowledge-move"
      title={t('specs.knowledge.folders.fileMoveOf', { name: item.name })}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        if (to === undefined) return
        void run(async () => {
          const refused = await move(to)
          if (refused) throw refused
        }, onClose)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || to === undefined} data-knowledge-move-save="">{t(busy ? 'specs.knowledge.folders.moving' : 'specs.knowledge.folders.moveButton')}</PrimaryButton>
        </>
      }
    >
      {places.length > 8 && <ListSearch aria-label={t('specs.knowledge.tree.findFolder')} placeholder={t('specs.knowledge.tree.findFolder')} value={filter} maxLength={120} onChange={(event) => setFilter(event.target.value)} />}
      <fieldset className="flex min-w-0 flex-col gap-0.5" data-knowledge-move-places={shown.length}>
        <legend className="sr-only">{t('specs.knowledge.folders.chooseWhere')}</legend>
        {words === '' && option(null, t('specs.knowledge.folders.top'), 1, from === null ? here : null)}
        {shown.map(({ folder, level, isDeep }) => option(folder.id, words === '' ? folder.name : folderPath(folders, folder.id).join(' / '), words === '' ? level : 1, folder.id === from ? here : isDeep ? t('specs.knowledge.tree.isTooDeep') : null))}
        {words !== '' && shown.length === 0 && <p className="text-label-sm text-muted-foreground">{t('specs.knowledge.tree.nothingFound')}</p>}
      </fieldset>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function DeleteKnowledgeDialog({ name, what, remove, onErase, onClose }: { name: string; what: 'file' | 'folder'; remove(): Promise<void>; onErase?: (() => void) | undefined; onClose(): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useSending(knowledgeProblem)
  return (
    <SettingsDialog
      name="knowledge-delete"
      title={t(what === 'file' ? 'specs.knowledge.deleteConfirm' : 'specs.knowledge.folders.deleteConfirm', { name })}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void run(remove, onClose)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} data-knowledge-delete-confirm="">{t(busy ? 'specs.knowledge.folders.deleting' : 'specs.knowledge.deleteYes')}</DangerButton>
        </>
      }
    >
      {onErase && (
        <p className="text-label-sm" data-knowledge-erase-offer="">
          <span className="text-foreground/70">{t('specs.knowledge.removal.legal.offer')}</span>{' '}
          <button type="button" disabled={busy} className="inline-flex min-h-6 items-center rounded font-medium text-destructive underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={onErase} data-knowledge-erase="">
            {t('specs.knowledge.removal.legal.open')}
          </button>
        </p>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
