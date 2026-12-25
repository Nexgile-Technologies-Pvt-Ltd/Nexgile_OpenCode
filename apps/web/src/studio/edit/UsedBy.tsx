/** The places of a project that use something, each once: the step, or the file. */
import { useTranslation } from 'react-i18next'
import type { PlaceOfUse } from '@nexgile/agent-spec/edit'
import { eachOnce } from './uses'

/** The most places that are named. */
const MOST = 12

export function UsedBy({ uses }: { uses: readonly PlaceOfUse[] }) {
  const { t } = useTranslation()
  const places = eachOnce(uses)
  return (
    <ul role="list" className="flex max-h-60 min-w-0 flex-col gap-1 overflow-auto text-label-sm" data-used-by={places.length}>
      {places.slice(0, MOST).map(({ file, step }) => (
        <li key={`${file}\n${step?.id ?? ''}`} className="min-w-0 wrap-anywhere">
          {step && <span dir="auto" className="block font-medium">{step.title || step.id}</span>}
          <span dir="ltr" className="block font-mono text-secondary">{file}</span>
        </li>
      ))}
      {places.length > MOST && <li>{t('studio.code.findings.more', { count: places.length - MOST })}</li>}
    </ul>
  )
}
