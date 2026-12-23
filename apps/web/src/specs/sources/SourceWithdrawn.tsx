/**
 * TRC-3: a requirement's source in a file that was withdrawn: since when and why, and the question whether the place still
 * holds, for as long as nobody has answered it. What was quoted stands below it as it was.
 */
import { useTranslation } from 'react-i18next'
import type { RequirementSource } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { WithdrawnReason } from '../knowledge/FileWithdrawn'

export function SourceWithdrawn({ withdrawn }: { withdrawn: NonNullable<RequirementSource['withdrawn']> }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-source-withdrawn={withdrawn.toCheck ? 'to_check' : 'said'}>
      <p className="font-medium">{t(withdrawn.toCheck ? 'specs.sources.withdrawn.ask' : 'specs.sources.withdrawn.said', { date: formatDate(withdrawn.at) })}</p>
      <p><WithdrawnReason mark={withdrawn} /></p>
      {withdrawn.note && <p className="min-w-0 whitespace-pre-line wrap-anywhere" dir="auto" data-source-withdrawn-note="">{withdrawn.note}</p>}
    </div>
  )
}
