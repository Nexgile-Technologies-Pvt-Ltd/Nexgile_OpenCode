import * as React from 'react'
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

/** A text field with Save: saved only when it changed and has no problem. */
export function TextSetting({ label, hint, saved, placeholder, multiline, rows, problem, counter, onSave, testId, inputMode }: {
  label: string
  hint?: React.ReactNode
  saved: string
  placeholder?: string
  multiline?: boolean
  rows?: number
  problem?: (text: string) => string | undefined
  counter?: (text: string) => string
  onSave: (text: string) => Promise<boolean>
  testId: string
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']
}) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState(saved)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setText(saved) }, [saved])
  const error = problem?.(text)
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined
  const changed = text !== saved
  const commit = async () => {
    if (!changed || error || busy) return
    setBusy(true)
    try {
      await onSave(text)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-1.5 px-3.5 py-3" data-testid={testId}>
      <label htmlFor={id} className="block text-label font-medium text-foreground">{label}</label>
      {multiline ? (
        <Textarea id={id} value={text} rows={rows ?? 3} placeholder={placeholder} onChange={(e) => setText(e.target.value)} aria-invalid={!!error} aria-describedby={describedBy} className="resize-y" />
      ) : (
        <Input
          id={id}
          value={text}
          placeholder={placeholder}
          inputMode={inputMode}
          onChange={(e) => setText(e.target.value)}
          enterKeyHint="done"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void commit() } }}
          aria-invalid={!!error}
          aria-describedby={describedBy}
        />
      )}
      {hint && <div id={`${id}-hint`} className="text-label-sm text-tertiary">{hint}</div>}
      {counter?.(text) && <div className="break-words text-label-sm text-tertiary">{counter(text)}</div>}
      {error && <div id={`${id}-error`} className="text-label-sm text-destructive" role="alert">{error}</div>}
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" disabled={!changed || !!error || busy} onClick={() => { void commit() }}>
          {busy ? t('common.saving') : t('projectSettings.field.save')}
        </Button>
        {changed && (
          <>
            <Button size="sm" variant="ghost" onClick={() => setText(saved)}>{t('projectSettings.field.discard')}</Button>
            <span className="text-label-sm text-tertiary">{t('projectSettings.field.unsaved')}</span>
          </>
        )}
      </div>
    </div>
  )
}
