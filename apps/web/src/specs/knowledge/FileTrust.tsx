/**
 * SRC-16: how much a file counts when another one says something else: Approved, Working material or Conversation.
 *
 * - `TrustBadge` is the badge, also beside a search hit and a requirement's source. Working material is what a file is
 *   without anybody's word, so rows and hits leave that badge out.
 * - `FileTrust` is a file's line: the badge, who said so, and that an approval ended because the text changed since. Who may
 *   change files gives another level; Approved, and more than the source has, only an Owner or Admin gives.
 * - `SourceTrust` is the line of a source, whose files have its level. Only an Owner or Admin changes it.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_TRUST_LEVELS, type KnowledgeFile, type KnowledgeSource, type KnowledgeTrustLevel } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { choicesOf, chosenOf, LEVELS, levelToSend, mayChange, whyOf, type LevelChoice } from './trust-model'
import { rowLine, useFocusWhenFree } from './useRowForm'

const LINK = 'rounded-sm underline underline-offset-2 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function TrustBadge({ level }: { level: KnowledgeTrustLevel }) {
  const { t } = useTranslation()
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${LEVELS[level].look}`} data-knowledge-trust={level}>
      {t(LEVELS[level].name)}
    </span>
  )
}

/** Opens the form in place of the button, and gives the focus back when it closes. */
function useForm(busy: boolean) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const focusButton = useFocusWhenFree(busy, () => button.current)
  return {
    open,
    error,
    button,
    ask() {
      setError(null)
      setOpen(true)
    },
    close() {
      setOpen(false)
      focusButton()
    },
    /** The form stays when that fails, with the reason if there is one. */
    async save(call: () => Promise<{ saved: boolean; problem?: string | null }>) {
      if (busy) return
      setError(null)
      const { saved, problem = null } = await call()
      if (!saved) return setError(problem)
      setOpen(false)
      focusButton()
    },
  }
}

export interface FileTrustProps {
  file: Pick<KnowledgeFile, 'name' | 'trust' | 'source'>
  busy: boolean
  locale: string
  /** An Owner or Admin of the organisation: they give Approved. */
  isAdmin: boolean
  /** Saves it; answers why that failed, or null. Absent for people who may not change files. */
  onSet?(level: KnowledgeTrustLevel | null): Promise<string | null>
}

export function FileTrust({ file, busy, locale, isAdmin, onSet }: FileTrustProps) {
  const { t } = useTranslation()
  const form = useForm(busy)
  const { trust } = file
  const why = whyOf(file)
  const change = onSet && mayChange(file, isAdmin) ? onSet : undefined
  if (!trust || (!why && !change)) return null
  return (
    <div className={rowLine(form.open || !!why || !!form.error)} data-knowledge-file-trust={trust.level}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {why && <TrustBadge level={trust.level} />}
        {why && (
          <span className="min-w-0 break-words text-foreground/70" data-knowledge-trust-why="">
            {t(why.key, { name: why.name ?? t('specs.knowledge.someone'), date: why.at ? formatDate(why.at, { locale }) : '' })}
          </span>
        )}
        {change && !form.open && (
          <button ref={form.button} type="button" className={LINK} disabled={busy} aria-label={why ? t('specs.knowledge.trust.changeOf', { name: file.name }) : t('specs.knowledge.actionOf', { action: t('specs.knowledge.trust.set'), name: file.name })} onClick={form.ask} data-knowledge-trust-change="">
            {t(why ? 'specs.knowledge.trust.change' : 'specs.knowledge.trust.set')}
          </button>
        )}
      </div>
      {change && form.open && (
        <TrustForm
          name={file.name}
          choices={choicesOf(file, isAdmin)}
          chosen={chosenOf(file)}
          sourceLevel={trust.sourceLevel}
          hint={t('specs.knowledge.trust.hint')}
          busy={busy}
          error={form.error}
          onCancel={form.close}
          onSave={(level) =>
            void form.save(async () => {
              const problem = await change(levelToSend(file, level))
              return { saved: problem === null, problem }
            })
          }
        />
      )}
    </div>
  )
}

export interface SourceTrustProps {
  source: Pick<KnowledgeSource, 'name' | 'trust'>
  busy: boolean
  /** Saves it; answers whether that worked (the row says why not). Absent for everybody but the Owners and Admins of the organisation. */
  onSet?(level: KnowledgeTrustLevel): Promise<boolean>
}

export function SourceTrust({ source, busy, onSet }: SourceTrustProps) {
  const { t } = useTranslation()
  const form = useForm(busy)
  if (!source.trust) return null
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-knowledge-source-trust={source.trust}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span>{t('specs.knowledge.trust.ofSource')}</span>
        <TrustBadge level={source.trust} />
        <span className="min-w-0 break-words text-foreground/70">{t(LEVELS[source.trust].about)}</span>
        {onSet && !form.open && (
          <button ref={form.button} type="button" className={LINK} disabled={busy} aria-label={t('specs.knowledge.trust.changeOf', { name: source.name })} onClick={form.ask} data-knowledge-trust-change="">
            {t('specs.knowledge.trust.change')}
          </button>
        )}
      </p>
      {onSet && form.open && (
        <TrustForm
          name={source.name}
          choices={KNOWLEDGE_TRUST_LEVELS.map((level) => ({ level, locked: false }))}
          chosen={source.trust}
          hint={t('specs.knowledge.trust.sourceHint')}
          busy={busy}
          error={form.error}
          onCancel={form.close}
          onSave={(level) => void form.save(async () => ({ saved: level !== null && (await onSet(level)) }))}
        />
      )}
    </div>
  )
}

interface TrustFormProps {
  name: string
  choices: readonly LevelChoice[]
  chosen: KnowledgeTrustLevel | null
  sourceLevel?: KnowledgeTrustLevel
  hint: string
  busy: boolean
  error: string | null
  onSave(level: KnowledgeTrustLevel | null): void
  onCancel(): void
}

export function TrustForm({ name, choices, chosen, sourceLevel = 'working', hint, busy, error, onSave, onCancel }: TrustFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [choice, setChoice] = useState(chosen)
  const box = useRef<HTMLFormElement>(null)
  // the chosen level can be one that this person may not give
  useEffect(() => {
    ;(box.current?.querySelector<HTMLElement>('input:checked:enabled') ?? box.current?.querySelector<HTMLElement>('input:enabled'))?.focus()
  }, [])
  const isLocked = choices.some((c) => c.locked)
  return (
    <form
      ref={box}
      className="flex flex-col gap-3 rounded-md border border-border p-3"
      aria-label={t('specs.knowledge.trust.changeOf', { name })}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy) onSave(choice)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onCancel()
      }}
      data-knowledge-trust-form=""
    >
      <fieldset className="flex flex-col gap-1.5" aria-describedby={`${id}-hint${isLocked ? ` ${id}-locked` : ''}${error ? ` ${id}-error` : ''}`}>
        <legend className="mb-1 font-medium">{t('specs.knowledge.trust.label')}</legend>
        {choices.map(({ level, locked }) => (
          <label key={level ?? 'source'} className={`flex items-start gap-2 ${locked ? 'text-foreground/70' : ''}`}>
            <input type="radio" name={`${id}-level`} className="mt-0.5 shrink-0" value={level ?? ''} checked={choice === level} disabled={busy || locked} onChange={() => setChoice(level)} data-knowledge-trust-choice={level ?? 'source'} />
            <span className="min-w-0 break-words">{level ? t(LEVELS[level].choose) : t('specs.knowledge.trust.choose.source', { level: t(LEVELS[sourceLevel].name) })}</span>
          </label>
        ))}
      </fieldset>
      {isLocked && <p id={`${id}-locked`} className="text-foreground/70" data-knowledge-trust-locked="">{t('specs.knowledge.trust.locked')}</p>}
      <p id={`${id}-hint`} className="text-foreground/70">{hint}</p>
      {error && <p id={`${id}-error`} role="alert" className="text-destructive" data-knowledge-trust-error="">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={busy} data-knowledge-trust-save="">{t('specs.knowledge.trust.save')}</PrimaryButton>
      </div>
    </form>
  )
}
