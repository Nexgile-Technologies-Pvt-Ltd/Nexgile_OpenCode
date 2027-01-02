/** The form of a shared text (#1771), for a new one and for the next version of one. What is typed stays in the tab until it is sent. */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_PROJECT_LIMITS, STUDIO_TEXT_LIMITS as L } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { TextField } from '../../pages/page-parts'
import { FIELD, LABEL, WordsField } from '../release/parts'
import { missingIn, type Fields, type FIELDS } from './fields'

export interface TextFormProps {
  value: Fields
  onChange(next: Fields): void
  /** With what is complete. */
  onSend(fields: Fields): void
  busy: boolean
  /** A new version says what is new in it. */
  hasNote: boolean
  /** What stands there is the newest version: after a new sign-in it is not called unsaved (`shell/kept-typing.ts`). */
  isStored?: boolean
  /** The buttons, and why the last press did nothing. */
  children: ReactNode
}

export function TextForm({ value, onChange, onSend, busy, hasNote, isStored = false, children }: TextFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [missing, setMissing] = useState<ReadonlyArray<(typeof FIELDS)[number]>>([])
  // The first field that is missing, in the order of the form
  useEffect(() => {
    if (missing.length > 0) document.getElementById(id)?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [missing, id])
  const set = (field: keyof Fields) => (text: string) => {
    setMissing([])
    onChange({ ...value, [field]: text })
  }
  const left = L.text - value.body.length
  return (
    <form
      id={id} noValidate className="flex min-w-0 flex-col gap-4" data-text-form="" data-is-stored={isStored ? '' : undefined}
      onSubmit={(event) => {
        event.preventDefault()
        if (busy) return
        const without = missingIn(value)
        setMissing(without)
        if (without.length === 0) onSend({ ...value, title: value.title.replaceAll(/\s+/g, ' ').trim(), description: value.description.trim(), note: value.note.replaceAll(/\s+/g, ' ').trim() })
      }}
    >
      <TextField
        id={`${id}-title`} label={t('studio.texts.form.title')} hint={t('studio.texts.form.titleHint')} value={value.title} maxLength={STUDIO_PROJECT_LIMITS.title} dir="auto" autoComplete="off" disabled={busy}
        error={missing.includes('title') ? t('studio.texts.form.titleMissing') : null} onChange={(event) => set('title')(event.target.value)}
      />
      <WordsField name="text-description" label={t('studio.texts.form.when')} hint={t('studio.texts.form.whenHint')} value={value.description} maxLength={L.description} isMissing={missing.includes('description')} disabled={busy} onChange={set('description')} />
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-body`} className={LABEL}>{t('studio.texts.form.body')}</label>
        <p id={`${id}-body-hint`} className="text-label-sm text-secondary">{t('studio.texts.form.bodyHint')}</p>
        <textarea
          id={`${id}-body`} rows={16} dir="auto" value={value.body} maxLength={L.text} disabled={busy} aria-required="true" aria-invalid={missing.includes('body') || undefined}
          aria-describedby={`${id}-body-hint${missing.includes('body') ? ` ${id}-body-missing` : ''}`} onChange={(event) => set('body')(event.target.value)} className={`${FIELD} w-full resize-y py-2 font-mono text-label-sm`} data-text-body=""
        />
        {missing.includes('body') && <p id={`${id}-body-missing`} className="text-label-sm text-destructive">{t('studio.texts.form.bodyMissing')}</p>}
        {left < L.text / 10 && <p className="text-label-sm text-secondary" data-text-left={left}>{t('studio.texts.form.left', { count: left, number: formatNumber(left) })}</p>}
      </div>
      {hasNote && <TextField id={`${id}-note`} label={t('studio.texts.form.note')} hint={t('studio.texts.form.noteHint')} value={value.note} maxLength={STUDIO_PROJECT_LIMITS.message} dir="auto" autoComplete="off" disabled={busy} onChange={(event) => set('note')(event.target.value)} />}
      {children}
    </form>
  )
}
