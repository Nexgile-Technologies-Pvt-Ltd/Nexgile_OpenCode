/** "Backups and restore" on the page of a hosted Runtime (RDY-7): how new the copies are, how far back they reach, whether the last one that was tried is whole, and the way back to a moment. */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import { STUDIO_HOSTED_COPIES as C, type StudioHostedCopies, type StudioHostedRestore } from '@nexgile/platform-client'
import { useDrawnEachMinute } from '../../../shell/use-now'
import { formatDate, formatDateTime, formatNumber, formatPercent, formatRelative } from '../../../format'
import { DangerButton, Notice, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, SaidHere } from '../../changes/parts'
import { CARD, SECTION_TITLE } from '../../layout'
import { studioHostedCopiesPath } from '../../paths'
import { TAG } from '../TrialCard'
import { More, Row, Rows } from './parts'
import { farOf, foundWords, reachOf, RESTORE_PROBLEMS, triedOf } from './words'

export type RestoreStep = 'ask' | 'yes' | 'no' | 'drop' | 'use'
export interface BackupsCardProps {
  copies: StudioHostedCopies
  orgSlug: string
  /** An Owner, while the Runtime works. */
  mayAsk: boolean
  /** An Owner. */
  mayOrder: boolean
  onStep(step: RestoreStep): void
}

/** The one that is under way, or that ended in the last days: what it is, and what somebody can do about it now. */
function Restore({ one, mayOrder, onStep }: { one: StudioHostedRestore; mayOrder: boolean; onStep(step: RestoreStep): void }) {
  const { t } = useTranslation()
  const { state, kind, moment, askedBy, reason, answeredBy, endedBy, endedAt, until, address, problem, found, mayAnswer } = one
  const nobody = t('studio.changes.maker.nobody')
  const when = moment ? formatDateTime(moment) : t('studio.hosted.copies.newest')
  const far = farOf(one)
  const ended = endedAt ? formatDateTime(endedAt) : ''
  const [what, more] = ((): [string, ReactNode] => {
    if (kind === 'lost') return state === 'done' ? [t('studio.hosted.copies.lost.done', { moment: when, time: ended }), null] : [t('studio.hosted.copies.lost.now'), null]
    switch (state) {
      case 'asked': return [t('studio.hosted.copies.asked', { name: askedBy?.name || nobody, moment: when }), mayAnswer ? t('studio.hosted.copies.askedYou', { time: formatDateTime(until!) }) : t('studio.hosted.copies.askedOthers', { time: formatDateTime(until!) })]
      case 'making': return [t('studio.hosted.copies.making', { moment: when }), far === null ? t('studio.hosted.copies.goesOn') : t('studio.hosted.copies.far', { percent: formatPercent(far) })]
      case 'ready': return [t('studio.hosted.copies.ready', { moment: when }), t('studio.hosted.copies.readyUntil', { time: formatDateTime(until!) })]
      case 'using': return [t('studio.hosted.copies.using', { moment: when }), t('studio.hosted.copies.usingWaits')]
      case 'done': return [t('studio.hosted.copies.done', { moment: when, time: ended }), found?.doneSince ? t('studio.hosted.copies.doneSince', { count: found.doneSince, formatted: formatNumber(found.doneSince) }) : t('studio.hosted.copies.compare')]
      case 'failed': return [t('studio.hosted.copies.failed', { moment: when, time: ended }), problem ? t(RESTORE_PROBLEMS[problem]) : null]
      case 'refused': return [t('studio.hosted.copies.refusedBy', { name: endedBy?.name || nobody, moment: when, time: ended }), null]
      case 'withdrawn': return [t('studio.hosted.copies.withdrawn', { moment: when, time: ended }), null]
      case 'expired': return [t('studio.hosted.copies.expired', { moment: when, time: ended }), null]
      case 'thrown': return [t(endedBy ? 'studio.hosted.copies.thrown' : 'studio.hosted.copies.thrownOver', { moment: when, time: ended }), null]
    }
  })()
  const isOpen = state === 'asked' || state === 'making' || state === 'ready'
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-sunken p-3" data-hosted-restore={state} data-restore-kind={kind}>
      <SaidHere>
        <p dir="auto" className="font-medium wrap-anywhere">{what}</p>
        {more && <p className="text-label-sm text-secondary wrap-anywhere">{more}</p>}
      </SaidHere>
      {state === 'making' && far !== null && (
        <div role="progressbar" aria-label={t('studio.hosted.copies.progress')} aria-valuenow={far} aria-valuemin={0} aria-valuemax={100} className="h-1.5 w-full overflow-hidden rounded-full bg-background">
          <div className="h-full rounded-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${far}%` }} />
        </div>
      )}
      {reason && kind === 'asked' && <p dir="auto" className="text-label-sm whitespace-pre-line wrap-anywhere" data-hosted-reason="">{t('studio.hosted.copies.why', { reason })}</p>}
      {state === 'ready' && <p className="text-label-sm text-secondary">{t('studio.hosted.copies.readyIs')}{answeredBy ? ` ${t('studio.hosted.copies.yesBy', { name: answeredBy.name || nobody })}` : ''}</p>}
      {isOpen && (mayAnswer || mayOrder || (state === 'ready' && address)) && (
        <div role="group" aria-label={t('studio.hosted.copies.restore')} className="flex min-w-0 flex-wrap gap-2">
          {state === 'asked' && mayAnswer && (
            <>
              <PrimaryButton onClick={() => onStep('yes')} className="min-h-10" data-hosted-action="restore-yes">{t('studio.hosted.copies.yes')}</PrimaryButton>
              <SecondaryButton onClick={() => onStep('no')} className="min-h-10" data-hosted-action="restore-no">{t('studio.hosted.copies.no')}</SecondaryButton>
            </>
          )}
          {state === 'ready' && address && (
            <a href={address} target="_blank" rel="noopener" className={`${SECONDARY_BUTTON_CLASS} min-h-10 gap-2`} data-hosted-action="restore-look"><ExternalLink aria-hidden="true" className="size-4" />{t('studio.hosted.copies.look')}<span className="sr-only"> {t('studio.trial.newTab')}</span></a>
          )}
          {state === 'ready' && mayOrder && <DangerButton onClick={() => onStep('use')} className="min-h-10" data-hosted-action="restore-use">{t('studio.hosted.copies.use')}</DangerButton>}
          {mayOrder && <SecondaryButton onClick={() => onStep('drop')} className="min-h-10" data-hosted-action="restore-drop">{t(state === 'asked' ? 'studio.hosted.copies.takeBack' : state === 'making' ? 'studio.hosted.copies.stop' : 'studio.hosted.copies.throwAway')}</SecondaryButton>}
        </div>
      )}
    </div>
  )
}

export function BackupsCard({ copies, orgSlug, mayAsk, mayOrder, onStep }: BackupsCardProps) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const id = useId()
  const { hasPlace, copiedUntil, problem, days, tried, restore } = copies
  const isUnderWay = restore !== null && restore.endedAt === null
  const oldest = days.at(-1)
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-backups={hasPlace ? (problem ?? 'good') : 'none'}>
      <h2 id={id} tabIndex={-1} className={SECTION_TITLE}>{t('studio.hosted.copies.title')}</h2>
      {!hasPlace ? <p>{t('studio.hosted.copies.noPlace')}</p> : (
        <>
          {problem && <Notice><span data-hosted-copies-problem={problem}>{t(problem === 'full' ? 'studio.hosted.copies.full' : 'studio.hosted.copies.away')}</span></Notice>}
          <Rows>
            <Row name="last" label={t('studio.hosted.copies.last')}>
              {copiedUntil ? <time dateTime={copiedUntil}>{formatRelative(copiedUntil)} <span className="text-secondary">({formatDateTime(copiedUntil)})</span></time> : t('studio.hosted.copies.lastNone')}
            </Row>
            <Row name="moments" label={t('studio.hosted.copies.moments.label')}>
              <span>{reachOf(t, copies, C.everyMomentDays)}</span>
              {oldest && days.length > C.everyMomentDays && <More>{t('studio.hosted.copies.days', { date: formatDate(oldest.at) })}</More>}
            </Row>
            <Row name="tried" label={t('studio.hosted.copies.tried.label')}>
              {tried ? (
                <>
                  <time dateTime={tried.askedAt}>{formatDate(tried.askedAt)}</time>
                  <span className={`${TAG} ${triedOf(tried).look}`} data-hosted-tried={tried.state}>{t(triedOf(tried).word)}</span>
                  {tried.found && <More>{foundWords(t, tried)}</More>}
                  {tried.state === 'failed' && <More>{tried.problem ? t(RESTORE_PROBLEMS[tried.problem]) : null} {t('studio.hosted.copies.tried.weKnow')}</More>}
                </>
              ) : t('studio.hosted.copies.tried.none')}
            </Row>
          </Rows>
          {restore && <Restore one={restore} mayOrder={mayOrder} onStep={onStep} />}
          {mayAsk && !isUnderWay && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <SecondaryButton onClick={() => onStep('ask')} disabled={copies.moments.length + days.length === 0} className="min-h-10" data-hosted-action="restore">{t('studio.hosted.copies.ask')}</SecondaryButton>
              <span className="text-label-sm text-secondary">{t('studio.hosted.copies.second')}</span>
            </div>
          )}
          <ShellLink href={studioHostedCopiesPath(orgSlug)} className={`${LINK} self-start`} data-hosted-link="copies">{t('studio.hosted.copies.all')}</ShellLink>
        </>
      )}
    </section>
  )
}
