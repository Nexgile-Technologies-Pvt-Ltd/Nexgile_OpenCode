/** What somebody writes to the administrators who are asked to let them in. */
import { useTranslation } from 'react-i18next'
import { JOIN_REQUEST_NOTE_MAX } from '@nexgile/platform-client'

export function NoteField({ id, value, onChange, readOnly }: { id: string; value: string; onChange(value: string): void; readOnly: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium text-foreground">{t('web.firstRun.ask.note')}</label>
      <textarea
        id={id}
        name="note"
        rows={2}
        maxLength={JOIN_REQUEST_NOTE_MAX}
        value={value}
        readOnly={readOnly}
        placeholder={t('web.firstRun.ask.noteExample')}
        onChange={event => onChange(event.target.value)}
        className="min-h-16 resize-y rounded-md border border-border bg-background px-3 py-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
      />
    </div>
  )
}
