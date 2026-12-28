/** KNW-6: what stands at a file that came of a meeting by itself: from where, when the meeting was, and who said that everybody in it knows. */
import { useTranslation } from 'react-i18next'
import type { KnowledgeFile } from '@nexgile/platform-client'
import { formatDateTimeRange } from '../../../format'
import { formatShortDateTime } from '../../../settings/format'
import { placeOfKind } from './model'

export function FileMeeting({ file, locale, person }: { file: Pick<KnowledgeFile, 'meeting'>; locale: string; person(userId: string | null): string }) {
  const { t } = useTranslation()
  const m = file.meeting
  if (!m) return null
  return (
    <p className="text-label-sm text-foreground/70 wrap-anywhere" data-knowledge-meeting-of={m.kind}>
      {t('specs.knowledge.arrivals.file.from', { place: placeOfKind(m.kind), when: formatDateTimeRange(m.startedAt, m.endedAt) })}{' '}
      {t(m.outsideKnew ? 'specs.knowledge.arrivals.file.agreedOutside' : 'specs.knowledge.arrivals.file.agreed', { person: person(m.agreedBy), when: formatShortDateTime(m.agreedAt, locale) ?? '' })}
    </p>
  )
}
