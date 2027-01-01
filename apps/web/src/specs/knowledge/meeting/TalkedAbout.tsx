/**
 * KNW-4: something that a meeting only talked about. What nobody decided is soon forgotten, so who may write in the project can keep it as an
 * open point (REG-1): its question, the words that were said, and the minute. When it is one already, the same press leads to it.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type MeetingPoint } from '@nexgile/platform-client'
import { clockOf } from '@nexgile/file-readers/transcript-text'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink, SpecsProblemNotice } from '../../components/parts'
import { pointProblem } from '../../open-points/model'
import { openPointPath } from '../../paths'
import type { SpecsProblem } from '../../specs-errors'
import { LINK, MinuteButton } from './card-parts'
import { openPointOf, type PageAddress } from './model'
import type { MeetingAt, MeetingClient } from './store'

interface TalkedAboutProps {
  point: MeetingPoint
  at: MeetingAt
  address: PageAddress
  client: MeetingClient
  /** The name of the file, which the point says it comes from; null when not everybody can open it. */
  file: string | null
  /** The person may write in the project, and open points are on. */
  mayKeep: boolean
  hasRecording: boolean
  onShow(second: number): void
}

export function TalkedAbout({ point, at, address, client, file, mayKeep, hasRecording, onShow }: TalkedAboutProps) {
  const { t } = useTranslation()
  const [isBusy, setBusy] = useState(false)
  const [kept, setKept] = useState<number | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const isDropped = point.state === 'dropped'

  const keep = async () => {
    setBusy(true)
    setProblem(null)
    try {
      const { orgId, projectId } = at
      setKept((await client.call('specs.openPoints.create', { params: { orgId, projectId }, body: openPointOf(t, point, file) }, { idempotencyKey: createIdempotencyKey() })).point.number)
    } catch (error) {
      const refused = pointProblem(error)
      if (refused.exists) setKept(refused.exists)
      else setProblem(refused)
    }
    setBusy(false)
  }

  return (
    <li className="flex min-w-0 flex-col items-start gap-1 text-label-sm" data-meeting-talked-about={point.state}>
      <div className="flex w-full min-w-0 items-start gap-2">
        <p className="min-w-0 flex-1 wrap-anywhere">
          <span dir="auto">{point.short}</span>
          {isDropped && <span className="text-foreground/70"> {point.droppedSecond === null ? t('specs.knowledge.meeting.dropped') : t('specs.knowledge.meeting.droppedAt', { time: clockOf(point.droppedSecond) })}</span>}
        </p>
        {point.second !== null && <MinuteButton second={point.second} hasRecording={hasRecording} onShow={onShow} />}
      </div>
      {mayKeep && !isDropped && kept === null && (
        <SecondaryButton onClick={() => void keep()} disabled={isBusy} aria-label={t('specs.knowledge.meeting.keepOpenOf', { what: point.short })} data-meeting-keep-open="">
          {t(isBusy ? 'specs.knowledge.meeting.keepingOpen' : 'specs.knowledge.meeting.keepOpen')}
        </SecondaryButton>
      )}
      <p role="status" data-press-result="" className="empty:hidden" data-meeting-kept={kept ?? undefined}>
        {kept !== null && <>{t('specs.knowledge.meeting.keptOpen')} <ShellLink href={openPointPath(address.orgSlug, address.projectKey, kept)} className={LINK} data-meeting-open-point="">{t('specs.knowledge.meeting.openPoint', { number: kept })}</ShellLink></>}
      </p>
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void keep()} />}
    </li>
  )
}
