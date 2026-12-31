/** "Updates" on the page of a hosted Runtime (RDY-7): which version it has, when the next one may come, what became of the last one, and the hours that the customer chose. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioHostedCopies } from '@nexgile/platform-client'
import { formatDateTime } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { SaidHere } from '../../changes/parts'
import { CARD, SECTION_TITLE } from '../../layout'
import { TAG } from '../TrialCard'
import { WAITS } from '../trial-words'
import { More, Row, Rows } from './parts'
import { awayWords, updateWords, windowWords } from './words'

export interface UpdatesCardProps {
  copies: StudioHostedCopies
  /** An Owner or an Admin. */
  mayChoose: boolean
  /** An Owner, while the Runtime works. */
  mayHurry: boolean
  onWindow(): void
  onNow(): void
}

export function UpdatesCard({ copies, mayChoose, mayHurry, onWindow, onNow }: UpdatesCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const { version, newest, window: hours, update, lastUpdate } = copies
  // one that somebody wants now is under way for them, also in the seconds before it begins
  const isAnnounced = update?.state === 'announced' && (update.askedBy === null || Date.parse(update.beginsAt) > serverNow())
  // one that closes a hole does not wait for the hours
  const next = isAnnounced ? update.beginsAt : hours.nextAt
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-updates={update?.state ?? 'none'}>
      <h2 id={id} tabIndex={-1} className={SECTION_TITLE}>{t('studio.hosted.updates.title')}</h2>
      <Rows>
        <Row name="version" label={t('studio.hosted.updates.version')}>
          {version === null ? t('studio.hosted.updates.unknown') : newest ? t('studio.hosted.updates.newest', { version, newest }) : t('studio.hosted.updates.isNewest', { version })}
        </Row>
        <Row name="window" label={t('studio.hosted.updates.next')}>
          <time dateTime={next}>{windowWords(t, next, hours.timeZone)}</time>
          {isAnnounced && (
            <>
              <span className={`${TAG} ${WAITS}`} data-hosted-comes={update.to}>{t(update.isSecurity ? 'studio.hosted.updates.closesHole' : 'studio.hosted.updates.comes', { version: update.to })}</span>
              <More>{update.awayMs === null ? t('studio.hosted.updates.pause') : t('studio.hosted.updates.away', { time: awayWords(update.awayMs) })}</More>
            </>
          )}
        </Row>
        <Row name="lastUpdate" label={t('studio.hosted.updates.last')}>
          {lastUpdate ? (
            <>
              <span data-hosted-last-update={lastUpdate.state}>{t('studio.hosted.updates.lastLine', { version: lastUpdate.to, what: updateWords(t, lastUpdate) })}</span>
              {lastUpdate.endedAt && <More>{formatDateTime(lastUpdate.endedAt)}{lastUpdate.state === 'failed' || lastUpdate.state === 'back' ? `. ${t('studio.hosted.updates.weKnow')}` : ''}</More>}
            </>
          ) : t('studio.hosted.updates.lastNone')}
        </Row>
      </Rows>
      <SaidHere>{update && !isAnnounced && <p className="font-medium" data-hosted-update-now={update.state}>{t(update.state === 'changing' ? 'studio.hosted.updates.changing' : 'studio.hosted.updates.checking', { version: update.to })}</p>}</SaidHere>
      {(mayChoose || (mayHurry && isAnnounced)) && (
        <div role="group" aria-label={t('studio.hosted.updates.title')} className="flex min-w-0 flex-wrap gap-2">
          {mayChoose && <SecondaryButton onClick={onWindow} className="min-h-10" data-hosted-action="window">{t('studio.hosted.updates.choose')}</SecondaryButton>}
          {mayHurry && isAnnounced && <SecondaryButton onClick={onNow} className="min-h-10" data-hosted-action="update-now">{t('studio.hosted.updates.now')}</SecondaryButton>}
        </div>
      )}
    </section>
  )
}
