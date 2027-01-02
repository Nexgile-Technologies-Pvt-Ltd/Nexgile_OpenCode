/** KNW-1: the windows of the Knowledge page that ask for a name, and the question before the copy of a source's file is deleted. The others are in `PageWindows.tsx`. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_FOLDER_NAME_MAX_CHARS, knowledgeNameProblem, type KnowledgeFile, type KnowledgeFolder } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf } from '../../shell/errors'
import { useOpened } from '../../shell/opened'
import { SpecsProblemNotice } from '../components/parts'
import { useSending } from '../contents/useSending'
import { changedTo } from '../meanwhile'
import type { SpecsProblem } from '../specs-errors'
import { folderNameKey, folderPath } from './folders-model'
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

/** Where it goes, and that nobody else sees it there. */
function whereWords(t: (key: string, values?: Record<string, unknown>) => string, path: readonly string[], onlyYou: string | null): string | undefined {
  const words = [...(path.length === 0 ? [] : [t('specs.knowledge.tree.goesIn', { folder: path.join(' / ') })]), ...(onlyYou ? [t(onlyYou)] : [])]
  return words.length === 0 ? undefined : words.join(' ')
}

/** The names of a folder: without `folder` it is a new one in `parentId`. */
export function KnowledgeFolderDialog({ folders, folder, parentId, isPrivate = false, save, onClose }: { folders: readonly KnowledgeFolder[]; folder?: { name: string }; parentId: string | null; isPrivate?: boolean; /** `into`: the name of the folder that it goes in. `was`: the name that the person saw, for another one. */ save(name: string, into: string | undefined, was: { name: string }): Promise<SpecsProblem | void>; onClose(): void }) {
  const { t } = useTranslation()
  const opened = useOpened({ name: folder?.name ?? '' })
  // that folder may be deleted while the name is typed
  const [path] = useState(() => folderPath(folders, parentId))
  return (
    <NameDialog
      name="knowledge-folder"
      title={folder ? t('specs.knowledge.folders.renameOf', { name: folder.name }) : t('specs.knowledge.folders.new')}
      label={t('specs.knowledge.folders.name')}
      hint={folder ? undefined : whereWords(t, path, isPrivate ? 'specs.knowledge.private.folderOnlyForYou' : null)}
      initial={folder?.name ?? ''}
      saveLabel={t(folder ? 'specs.knowledge.folders.save' : 'specs.knowledge.folders.create')}
      check={(typed) => (folderNameKey(typed.trim()) === null ? typed.trim() : null)}
      invalid={(typed) => t(folderNameKey(typed.trim()) ?? '', { max: KNOWLEDGE_FOLDER_NAME_MAX_CHARS })}
      save={(name) => opened.send((was) => save(name, path.at(-1), was))}
      onClose={onClose}
    />
  )
}

/** The name of a new page. `path`: what it goes below, from the top. */
export function PageDialog({ path, isPrivate = false, save, onClose }: { path: readonly string[]; isPrivate?: boolean; save(name: string): Promise<SpecsProblem | void>; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <NameDialog
      name="knowledge-note"
      title={t('specs.knowledge.tree.add.page')}
      label={t('specs.knowledge.notes.name')}
      hint={whereWords(t, path, isPrivate ? 'specs.knowledge.private.goesOnlyToYou' : null)}
      saveLabel={t('specs.knowledge.tree.writeNote')}
      check={(typed) => (knowledgeNameProblem(typed.trim()) === null ? typed.trim() : null)}
      invalid={() => t('specs.knowledge.pages.nameInvalid')}
      save={save}
      onClose={onClose}
    />
  )
}

export function FileNameDialog({ file, save, onClose }: { file: Pick<KnowledgeFile, 'name' | 'kind'>; save(name: string, was: { name: string }): Promise<SpecsProblem | void>; onClose(): void }) {
  const { t } = useTranslation()
  // the name that stood here when the dialog opened: saving it unchanged never takes back what somebody else called the file meanwhile
  const { opened, heard } = useOpened({ name: file.name })
  const [{ stem, ending }] = useState(() => nameParts(file))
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
        if (name === opened.name) return
        try {
          return await save(name, opened)
        } catch (error) {
          if (!heard(error)) throw error
          return { ...changedTo(error, 'name')!, field: 'name' }
        }
      }}
      onClose={onClose}
    />
  )
}

/** Before something is gone at once: what a source brought, which stays there, or what was deleted before. */
export function DeleteForGoodDialog({ title, text, remove, onErase, onClose }: { title: string; text?: string; remove(): Promise<void>; onErase?: (() => void) | undefined; onClose(): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useSending(knowledgeProblem)
  return (
    <SettingsDialog
      name="knowledge-delete"
      title={title}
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
      {text && <p className="text-label-sm">{text}</p>}
      <EraseOffer busy={busy} onErase={onErase} />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** The way to a deletion that somebody has a right to. */
export function EraseOffer({ busy, onErase }: { busy: boolean; onErase: (() => void) | undefined }) {
  const { t } = useTranslation()
  if (!onErase) return null
  return (
    <p className="text-label-sm" data-knowledge-erase-offer="">
      <span className="text-foreground/70">{t('specs.knowledge.removal.legal.offer')}</span>{' '}
      <button type="button" disabled={busy} className="inline-flex min-h-6 items-center rounded font-medium text-destructive underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={onErase} data-knowledge-erase="">
        {t('specs.knowledge.removal.legal.open')}
      </button>
    </p>
  )
}
