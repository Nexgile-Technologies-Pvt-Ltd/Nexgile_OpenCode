/**
 * REG-3: what a knowledge file is, on its row: a draft, valid or replaced, and who says so.
 *
 * - `StateBadge` is the badge, also beside a search hit and a requirement's source.
 * - `FileState` shows it with the reason: the words the file itself has for it ("Looks like a draft", which counts only
 *   once a person confirms it with one click), the source's word, or the person who said it and of which version.
 * - A person who may change files sets it by hand (`StateForm`), names the file that counts instead, and takes back what
 *   was said. The badge "Replaced by …" with its own way back is REG-2's (`SimilarFiles.tsx`).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeFile, KnowledgeStateBody, KnowledgeStateMark } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { FOUND_MORE } from '../components/FoundMore'
import { badgeOf, markOf, namedFile, reasonOf, STATE_CHOICES } from './state-model'
import { rowLine, useFocusWhenFree } from './useRowForm'

export function StateBadge({ mark }: { mark: KnowledgeStateMark }) {
  const { t } = useTranslation()
  const { key, look } = badgeOf(mark)
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${look}`} data-knowledge-state={mark.likely ? `likely-${mark.state}` : mark.state}>
      {t(key)}
    </span>
  )
}

const LINK = 'rounded-sm underline underline-offset-2 disabled:opacity-60'

/** `isMore`: others have the name too. */
export interface FilesFound { files: ReadonlyArray<{ id: string; name: string }>; isMore: boolean }
/** The files by a part of their name. `inPlaceOf`: only those that a person may name as the one that counts instead of this one. */
export type FindFiles = (name: string, inPlaceOf?: string) => Promise<FilesFound>

export interface FileStateProps {
  file: Pick<KnowledgeFile, 'id' | 'name' | 'documentState' | 'replacedBy'>
  busy: boolean
  /** Saves it; answers why that failed, or null. Absent for people who may not change files, and while this is switched off. */
  onSet?(body: KnowledgeStateBody): Promise<string | null>
  findFiles?: FindFiles
}

export function FileState({ file, busy, onSet, findFiles }: FileStateProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = useRef<HTMLButtonElement>(null)
  const said = useRef<HTMLParagraphElement>(null)
  /** After a click the button is gone: the focus goes to what the row says now. */
  const [answered, setAnswered] = useState(false)
  useEffect(() => {
    if (!answered) return
    setAnswered(false)
    // the row may say nothing any more, after "undo"
    ;(said.current?.textContent ? said.current : change.current)?.focus()
  }, [answered])
  const focusChange = useFocusWhenFree(busy, () => change.current)
  const id = useId()
  const state = file.documentState
  // "Replaced by" another file has its own line
  const mark = file.replacedBy ? null : markOf(state)
  const reason = file.replacedBy ? null : reasonOf(file, t('specs.knowledge.someone'))
  if (!mark && !reason && !onSet) return null

  const close = () => {
    setOpen(false)
    focusChange()
  }
  const save = async (body: KnowledgeStateBody, done: () => void) => {
    if (!onSet || busy) return
    setError(null)
    const problem = await onSet(body)
    if (problem) setError(problem)
    else done()
  }
  const answer = (body: KnowledgeStateBody) => void save(body, () => setAnswered(true))

  return (
    <div className={rowLine(open || !!mark || !!reason || !!error)} data-knowledge-file-state={state.found ? `likely-${state.found.state}` : state.state}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p ref={said} id={`${id}-said`} tabIndex={-1} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 outline-none empty:hidden">
          {mark && <StateBadge mark={mark} />}
          {reason && <span className="min-w-0 break-words text-foreground/70" data-knowledge-state-reason="">{t(reason.key, reason.values)}</span>}
        </p>
        {onSet && !open && state.found && (
          <span role="group" aria-labelledby={`${id}-said`} className="flex flex-wrap gap-x-3 gap-y-1">
            <button type="button" className={LINK} disabled={busy} onClick={() => answer({ state: state.found!.state })} data-knowledge-state-yes="">
              {t(state.found.state === 'draft' ? 'specs.knowledge.state.yesDraft' : 'specs.knowledge.state.yesReplaced')}
            </button>
            <button type="button" className={LINK} disabled={busy} onClick={() => answer({ state: 'unknown' })} data-knowledge-state-no="">
              {t(state.found.state === 'draft' ? 'specs.knowledge.state.noDraft' : 'specs.knowledge.state.noReplaced')}
            </button>
          </span>
        )}
        {onSet && !open && state.by === 'person' && !file.replacedBy && (
          <button type="button" className={LINK} disabled={busy} aria-label={t('specs.knowledge.state.undoOf', { name: file.name })} onClick={() => answer({ state: null })} data-knowledge-state-undo="">
            {t('specs.knowledge.state.undo')}
          </button>
        )}
        {onSet && !open && (
          <button
            ref={change}
            type="button"
            className={LINK}
            disabled={busy}
            aria-label={t('specs.knowledge.actionOf', { action: t(mark || reason || file.replacedBy ? 'specs.knowledge.state.change' : 'specs.knowledge.state.mark'), name: file.name })}
            onClick={() => {
              setError(null)
              setOpen(true)
            }}
            data-knowledge-state-change=""
          >
            {t(mark || reason || file.replacedBy ? 'specs.knowledge.state.change' : 'specs.knowledge.state.mark')}
          </button>
        )}
      </div>
      {error && !open && <p role="alert" className="text-destructive" data-knowledge-state-error="">{error}</p>}
      {onSet && open && <StateForm file={file} busy={busy} error={error} {...(findFiles ? { findFiles } : {})} onCancel={close} onSave={(body) => void save(body, close)} />}
    </div>
  )
}

export interface StateFormProps {
  file: FileStateProps['file']
  busy: boolean
  error: string | null
  findFiles?: FindFiles
  onSave(body: KnowledgeStateBody): void
  onCancel(): void
}

const FIND_AFTER_MS = 250

export function StateForm({ file, busy, error, findFiles, onSave, onCancel }: StateFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { documentState: state } = file
  const [choice, setChoice] = useState(state.found?.state ?? state.state)
  const [query, setQuery] = useState('')
  /** `failed`: nobody knows whether there is one. */
  const [found, setFound] = useState<FilesFound | 'failed' | null>(null)
  const [by, setBy] = useState<{ id: string; name: string } | null>(file.replacedBy)
  const [toChoose, setToChoose] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const asks = choice === 'replaced' && findFiles !== undefined

  useEffect(() => {
    const name = query.trim()
    if (!asks || !findFiles || name === '') {
      setFound(null)
      return
    }
    let stopped = false
    const timer = setTimeout(() => {
      void findFiles(name, file.id).then(
        (answer) => !stopped && setFound(answer),
        () => !stopped && setFound('failed'),
      )
    }, FIND_AFTER_MS)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [asks, findFiles, query, file.id])

  return (
    <form
      className="flex flex-col gap-3 rounded-md border border-border p-3"
      aria-label={t('specs.knowledge.state.changeOf', { name: file.name })}
      onSubmit={(event) => {
        event.preventDefault()
        if (busy) return
        const other = asks ? namedFile(by, query, found === 'failed' ? null : found && found.files) : null
        if (other === 'choose') {
          setToChoose(true)
          search.current?.focus()
          return
        }
        onSave({ state: choice, ...(other ? { replacedBy: other.id } : {}) })
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onCancel()
      }}
      data-knowledge-state-form=""
    >
      <fieldset className="flex flex-col gap-1.5" aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}>
        <legend className="mb-1 font-medium">{t('specs.knowledge.state.label')}</legend>
        {STATE_CHOICES.map(({ state: value, key }) => (
          <label key={value} className="flex items-start gap-2">
            <input type="radio" name={`${id}-state`} className="mt-0.5 shrink-0" value={value} checked={choice === value} autoFocus={choice === value} disabled={busy} onChange={() => setChoice(value)} data-knowledge-state-choice={value} />
            <span className="min-w-0 break-words">{t(key)}</span>
          </label>
        ))}
      </fieldset>
      {asks && (
        <div className="flex flex-col gap-1.5" data-knowledge-state-by="">
          {by && (
            <p className="flex flex-wrap items-center gap-x-2">
              <span className="min-w-0 break-words" data-knowledge-state-by-chosen={by.id}>{t('specs.knowledge.copies.replacedBy', { name: by.name })}</span>
              <button type="button" className={LINK} disabled={busy} onClick={() => setBy(null)} data-knowledge-state-by-clear="">{t('specs.knowledge.state.by.clear')}</button>
            </p>
          )}
          <label htmlFor={`${id}-by`} className="font-medium">{t(by ? 'specs.knowledge.state.by.another' : 'specs.knowledge.state.by.label')}</label>
          <input
            ref={search}
            id={`${id}-by`}
            type="search"
            value={query}
            disabled={busy}
            maxLength={255}
            autoComplete="off"
            aria-describedby={`${toChoose ? `${id}-by-choose ` : ''}${id}-by-found`}
            {...(toChoose ? { 'aria-invalid': true } : {})}
            onChange={(event) => {
              setQuery(event.target.value)
              setToChoose(false)
            }}
            // the file is chosen from the list; Enter must not save without it
            onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}
            className="h-9 rounded-md border border-border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-knowledge-state-by-query=""
          />
          {toChoose && <p id={`${id}-by-choose`} role="alert" className="text-destructive" data-knowledge-state-by-missing="">{t('specs.knowledge.state.by.choose')}</p>}
          <p id={`${id}-by-found`} role="status" className="text-foreground/70">
            {found === null ? t('specs.knowledge.state.by.hint') : found === 'failed' ? t('specs.project.notRead.search') : found.isMore ? t(found.files.length === 0 ? 'specs.sources.add.nothingYet' : FOUND_MORE, { count: found.files.length }) : t('specs.knowledge.state.by.found', { count: found.files.length })}
          </p>
          {found && found !== 'failed' && found.files.length > 0 && (
            <ul className="flex flex-col gap-1">
              {found.files.map((f) => (
                <li key={f.id} className="flex min-h-6 min-w-0 items-center">
                  <button
                    type="button"
                    className={`${LINK} break-all text-left`}
                    disabled={busy}
                    onClick={() => {
                      setBy(f)
                      setQuery('')
                      setToChoose(false)
                    }}
                    data-knowledge-state-by-choice={f.id}
                  >
                    {f.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <p id={`${id}-hint`} className="text-foreground/70">{t('specs.knowledge.state.hint')}</p>
      {error && <p id={`${id}-error`} role="alert" className="text-destructive" data-knowledge-state-error="">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={busy} data-knowledge-state-save="">{t('specs.knowledge.state.save')}</PrimaryButton>
      </div>
    </form>
  )
}
