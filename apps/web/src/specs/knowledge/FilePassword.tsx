/**
 * DRD-13: the password of a PDF or an Office file that needs one to open, under its row on the Knowledge page. People who
 * may change files enter it here (`specs.knowledge.unlock`). It is sent once, and leaves the page's memory with the form;
 * the file is then read with it, and stays locked where it is stored.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_PASSWORD_MAX_CHARS, type KnowledgeFile } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'

export interface FilePasswordProps {
  file: Pick<KnowledgeFile, 'name'>
  busy: boolean
  /** Sends the password; answers why it was not taken, or null once the file is being read with it. */
  onSend(password: string): Promise<string | null>
}

export function FilePassword({ file, busy, onSend }: FilePasswordProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ask = useRef<HTMLButtonElement>(null)
  if (!open) {
    return (
      <div>
        <SecondaryButton
          ref={ask}
          disabled={busy}
          aria-label={t('specs.knowledge.password.enterOf', { name: file.name })}
          onClick={() => {
            setError(null)
            setOpen(true)
          }}
          data-knowledge-password-ask=""
        >
          {t('specs.knowledge.password.enter')}
        </SecondaryButton>
      </div>
    )
  }
  return (
    <FilePasswordForm
      file={file}
      busy={busy}
      error={error}
      onCancel={() => {
        setOpen(false)
        // the button is there again after the render
        setTimeout(() => ask.current?.focus(), 0)
      }}
      onSend={(password) => {
        setError(null)
        // taken: the row says the file is being read, and this form is gone with the reason
        void onSend(password).then(setError)
      }}
    />
  )
}

export interface FilePasswordFormProps {
  file: Pick<KnowledgeFile, 'name'>
  busy: boolean
  error: string | null
  onSend(password: string): void
  onCancel(): void
}

export function FilePasswordForm({ file, busy, error, onSend, onCancel }: FilePasswordFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [password, setPassword] = useState('')
  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-border p-3 text-label-sm"
      aria-label={t('specs.knowledge.password.enterOf', { name: file.name })}
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && password !== '') onSend(password)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onCancel()
      }}
      data-knowledge-password-form=""
    >
      <label htmlFor={`${id}-password`} className="font-medium">{t('specs.knowledge.password.label')}</label>
      <input
        id={`${id}-password`}
        type="password"
        className={`h-9 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${error ? 'border-destructive' : 'border-border'}`}
        value={password}
        maxLength={KNOWLEDGE_PASSWORD_MAX_CHARS}
        onChange={(event) => setPassword(event.target.value)}
        // the file's password, not the person's: no browser or password manager keeps or fills it
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        data-1p-ignore=""
        data-lpignore="true"
        autoFocus
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
        data-knowledge-password=""
      />
      <p id={`${id}-hint`} className="text-foreground/60">{t('specs.knowledge.password.hint')}</p>
      {error && <p id={`${id}-error`} role="alert" className="text-destructive" data-knowledge-password-error="">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={busy || password === ''} data-knowledge-password-send="">
          {busy ? t('specs.knowledge.password.sending') : t('specs.knowledge.password.send')}
        </PrimaryButton>
      </div>
    </form>
  )
}
