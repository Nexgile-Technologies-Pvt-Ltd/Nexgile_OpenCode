/** KB-3: the first line of a file's row on the Knowledge page: its name, what is said beside it, and **Rename** with its small form for people who may change files. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { nameOf, nameParts } from './name-model'
import { useOpened, type Opened } from '../../shell/opened'
import { useRowForm } from './useRowForm'

export interface FileNameProps {
  file: Pick<KnowledgeFile, 'name' | 'kind'>
  busy: boolean
  /** Beside the name: its state, and that it is a note. */
  children?: ReactNode
  /** Saves the new name; answers why it failed, or null. Absent for people who may not change it. `seen`: the name it had when the form was opened. */
  onRename?(name: string, seen: Opened<{ name: string }>): Promise<string | null>
}

export function FileName({ file, busy, children, onRename }: FileNameProps) {
  const { t } = useTranslation()
  const { open, setOpen, error, setError, change, save } = useRowForm<{ name: string; seen: Opened<{ name: string }> }>(busy, onRename && (({ name, seen }) => onRename(name, seen)))
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="min-w-0 break-all font-medium" data-knowledge-name="">{file.name}</span>
        {children}
        {onRename && !open && (
          <button
            ref={change}
            type="button"
            className="inline-flex min-h-6 items-center rounded-sm text-label-sm underline underline-offset-2 disabled:opacity-60"
            disabled={busy}
            aria-label={t('specs.knowledge.rename.openOf', { name: file.name })}
            onClick={() => {
              setError(null)
              setOpen(true)
            }}
            data-knowledge-rename=""
          >
            {t('specs.knowledge.rename.open')}
          </button>
        )}
      </div>
      {onRename && open && (
        <FileNameForm
          file={file}
          busy={busy}
          error={error}
          onCancel={() => setOpen(false)}
          onSave={(name, seen) => {
            if (name === null) setError(t('specs.knowledge.rename.nameInvalid'))
            else if (name === seen.opened.name) setOpen(false)
            else void save({ name, seen })
          }}
        />
      )}
    </>
  )
}

export interface FileNameFormProps {
  file: Pick<KnowledgeFile, 'name' | 'kind'>
  busy: boolean
  error: string | null
  /** The new name; null for one that no file can have. */
  onSave(name: string | null, seen: Opened<{ name: string }>): void
  onCancel(): void
}

export function FileNameForm({ file, busy, error, onSave, onCancel }: FileNameFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { stem, ending } = nameParts(file)
  const seen = useOpened({ name: file.name })
  const [typed, setTyped] = useState(stem)
  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-border p-3 text-label-sm"
      aria-label={t('specs.knowledge.rename.openOf', { name: file.name })}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy) onSave(nameOf(typed, ending), seen)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onCancel()
      }}
      data-knowledge-rename-form=""
    >
      <TextField
        id={`${id}-name`}
        label={t('specs.knowledge.rename.label')}
        value={typed}
        maxLength={255}
        autoFocus
        onChange={(event) => setTyped(event.target.value)}
        error={error}
        {...(ending ? { hint: t('specs.knowledge.rename.ending', { ending }) } : {})}
        data-knowledge-rename-text=""
      />
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={busy || typed.trim() === ''} data-knowledge-rename-save="">
          {busy ? t('specs.knowledge.rename.saving') : t('specs.knowledge.rename.save')}
        </PrimaryButton>
      </div>
    </form>
  )
}
