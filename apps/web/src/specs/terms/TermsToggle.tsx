/**
 * **Terms** beside the modes while a person reads a document of a project with agreed terms (DSI-4): whether the terms
 * are underlined with their meaning. A pressed button is on; the choice is kept in this browser.
 */
import { useTranslation } from 'react-i18next'
import { BookA } from 'lucide-react'

export function TermsToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      aria-pressed={on}
      title={t(on ? 'specs.terms.reading.hide' : 'specs.terms.reading.show')}
      onClick={() => onChange(!on)}
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-label-sm ${on ? 'border-accent bg-accent-tint text-accent' : 'border-border hover:bg-foreground/[0.06]'}`}
      data-terms-toggle={on ? 'on' : 'off'}
    >
      <BookA aria-hidden="true" className="size-3.5" />
      {t('specs.terms.reading.toggle')}
    </button>
  )
}
