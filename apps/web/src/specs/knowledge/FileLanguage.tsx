/**
 * LNG-2: the language a file is searched in, under its row on the Knowledge page: the languages found in its text, or
 * the one a person chose. People who may change files correct it here (`specs.knowledge.update`); "As found" goes back
 * to the languages found. The names of the languages are the browser's, in the language of the app.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_LANGUAGES, type KnowledgeFile, type KnowledgeLanguage } from '@nexgile/platform-client'
import { formatLanguageName, formatList } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useOpened, type Opened } from '../../shell/opened'
import { useFocusWhenFree } from './useRowForm'

/** "German and English"; null when no language was found. */
function foundNames(languages: readonly KnowledgeLanguage[], locale: string): string | null {
  return languages.length === 0 ? null : formatList(languages.map((l) => formatLanguageName(l, { locale })), { locale })
}

/** The language that a person had said when the form was opened. */
export type SeenLanguage = Opened<{ language: KnowledgeLanguage | null }>

export interface FileLanguageProps {
  file: Pick<KnowledgeFile, 'name' | 'languages' | 'language'>
  locale: string
  busy: boolean
  /** Saves the choice (null: as found); answers why it failed, or null. Absent for people who may not change files. */
  onChange?(language: KnowledgeLanguage | null, seen: SeenLanguage): Promise<string | null>
}

export function FileLanguage({ file, locale, busy, onChange }: FileLanguageProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const change = useRef<HTMLButtonElement>(null)
  const found = foundNames(file.languages, locale)
  const focusChange = useFocusWhenFree(busy, () => change.current)
  const close = () => {
    setOpen(false)
    focusChange()
  }
  const shown = file.language
    ? t('specs.knowledge.language.chosen', { language: formatLanguageName(file.language, { locale }) })
    : found
      ? t('specs.knowledge.language.found', { language: found })
      : t('specs.knowledge.language.unknown')
  return (
    <div className="flex flex-col gap-2 text-label-sm" data-knowledge-language={file.language ?? file.languages.join(' ')}>
      <p className="flex flex-wrap items-center gap-x-2 text-foreground/70">
        <span data-knowledge-language-shown="">{shown}</span>
        {onChange && !open && (
          <button
            ref={change}
            type="button"
            className="rounded-sm underline underline-offset-2 disabled:opacity-60"
            disabled={busy}
            aria-label={t('specs.knowledge.language.changeOf', { name: file.name })}
            onClick={() => {
              setError(null)
              setOpen(true)
            }}
            data-knowledge-language-change=""
          >
            {t('specs.knowledge.language.change')}
          </button>
        )}
      </p>
      {onChange && open && (
        <FileLanguageForm
          file={file}
          locale={locale}
          busy={busy}
          error={error}
          onCancel={close}
          onSave={(language, seen) => {
            if (language === seen.opened.language) return close()
            void onChange(language, seen).then((problem) => {
              if (problem) setError(problem)
              else close()
            })
          }}
        />
      )}
    </div>
  )
}

export interface FileLanguageFormProps {
  file: Pick<KnowledgeFile, 'name' | 'languages' | 'language'>
  locale: string
  busy: boolean
  error: string | null
  onSave(language: KnowledgeLanguage | null, seen: SeenLanguage): void
  onCancel(): void
}

export function FileLanguageForm({ file, locale, busy, error, onSave, onCancel }: FileLanguageFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const seen: SeenLanguage = useOpened({ language: file.language })
  const [choice, setChoice] = useState<KnowledgeLanguage | ''>(file.language ?? '')
  const found = foundNames(file.languages, locale)
  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-border p-3"
      aria-label={t('specs.knowledge.language.changeOf', { name: file.name })}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy) onSave(choice === '' ? null : choice, seen)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onCancel()
      }}
      data-knowledge-language-form=""
    >
      <label htmlFor={`${id}-language`} className="font-medium">{t('specs.knowledge.language.label')}</label>
      <select
        id={`${id}-language`}
        className="h-9 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
        value={choice}
        onChange={(event) => setChoice(event.target.value as KnowledgeLanguage | '')}
        autoFocus
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
        data-knowledge-language-choice=""
      >
        <option value="">{found ? t('specs.knowledge.language.asFound', { language: found }) : t('specs.knowledge.language.asFoundNone')}</option>
        {KNOWLEDGE_LANGUAGES.map((l) => (
          <option key={l} value={l}>{formatLanguageName(l, { locale })}</option>
        ))}
      </select>
      <p id={`${id}-hint`} className="text-foreground/65">{t('specs.knowledge.language.hint')}</p>
      {error && <p id={`${id}-error`} role="alert" className="text-destructive" data-knowledge-language-error="">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={busy} data-knowledge-language-save="">
          {busy ? t('specs.knowledge.language.saving') : t('specs.knowledge.language.save')}
        </PrimaryButton>
      </div>
    </form>
  )
}
