/** What the standards' pages share (DSI-2): a rule in one line, its badges, and an exception with its buttons. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StandardException, StandardRuleRef } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { formatDate } from '../../settings/format'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { designHref, EXCEPTION_STATE_KEYS, LEVEL_KEYS, ownerWords } from './model'

export const BADGE = 'inline-flex w-fit shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm'

export function LevelBadge({ level }: { level: StandardRuleRef['level'] }) {
  const { t } = useTranslation()
  return <span className={`${BADGE} ${level === 'must' ? 'border-destructive/50 bg-destructive/10' : 'border-border bg-foreground/[0.04]'}`} data-standard-level={level}>{t(LEVEL_KEYS[level])}</span>
}

/** The number, the level and the words of a rule, with the file it is in (left out where the file's own list shows it). */
export function RuleLine({ rule, inFile = false, children }: { rule: StandardRuleRef; inFile?: boolean; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="text-label-sm font-semibold" data-standard-number={rule.number}>{t('specs.standards.rule.numbered', { number: rule.number })}</span>
        <LevelBadge level={rule.level} />
        {!inFile && <span className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere" {...nameProps(rule.standard, 60)} />}
        {children}
      </div>
      <p className="text-label-sm wrap-anywhere" dir="auto">{rule.text}</p>
    </div>
  )
}

/** The last day of an exception in the reader's words; days are UTC days everywhere. */
export function useDay(): (day: string) => string {
  const { i18n } = useTranslation()
  return (day) => formatDate(`${day}T12:00:00Z`, i18n.language, 'UTC') ?? day
}

export interface ExceptionCardProps {
  orgSlug: string
  exception: StandardException
  busy: boolean
  /** The page names the project of each (the organisation's page). */
  showProject?: boolean
  onDecide(exception: StandardException, approve: boolean): void
  onWithdraw(exception: StandardException): void
}

export function ExceptionCard({ orgSlug, exception: e, busy, showProject = false, onDecide, onWithdraw }: ExceptionCardProps) {
  const { t } = useTranslation()
  const day = useDay()
  const person = (p: StandardException['requestedBy']) => p?.displayName ?? t('specs.members.unnamed')
  // who decides about a request rejects it: taking it back beside that would say the same twice
  const decides = e.mayDecide && e.state === 'requested'
  const about = e.document ? e.document.title : t('specs.standards.exception.everyDesign')
  const aboutWords = showProject ? t('specs.standards.exception.aboutIn', { about, project: e.project.name }) : about
  // who decides reads the design first
  const href = e.document && designHref(orgSlug, e.project.key, e.document)
  return (
    <li className="flex min-w-0 flex-col gap-2 p-3 sm:p-4" data-standard-exception={e.id} data-exception-state={e.state}>
      <RuleLine rule={e.rule} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm">
        <span className={`${BADGE} ${e.state === 'approved' ? 'border-success/40 text-success' : e.state === 'requested' ? 'border-info/50 bg-info-tint' : 'border-border bg-foreground/[0.04]'}`}>{t(EXCEPTION_STATE_KEYS[e.state])}</span>
        {href ? <ShellLink href={href} className="min-w-0 underline underline-offset-2 wrap-anywhere" data-exception-design="">{aboutWords}</ShellLink> : <span className="min-w-0 wrap-anywhere">{aboutWords}</span>}
        <span className={e.endsSoon ? 'font-semibold' : ''} data-exception-until={e.until}>{t(e.state === 'ended' ? 'specs.standards.exception.ended' : 'specs.standards.exception.until', { day: day(e.until) })}</span>
      </div>
      <p className="text-label-sm wrap-anywhere" dir="auto">{e.reason}</p>
      <p className="text-label-sm text-foreground/70">
        {t('specs.standards.exception.askedBy', { name: person(e.requestedBy) })}{' '}
        {e.state === 'requested' && !e.mayDecide && t('specs.standards.exception.waitsFor', { name: ownerWords(e.rule.owner, t) })}
        {e.decidedAt && (e.state === 'approved' || e.state === 'ended') && t('specs.standards.exception.approvedBy', { name: person(e.decidedBy) })}
        {e.decidedAt && e.state === 'rejected' && t('specs.standards.exception.rejectedBy', { name: person(e.decidedBy) })}
      </p>
      {e.note && <p className="border-s-2 border-border ps-3 text-label-sm wrap-anywhere" dir="auto">{e.note}</p>}
      {(e.mayDecide || e.mayWithdraw) && (e.state === 'requested' || e.state === 'approved') && (
        <div className="flex flex-wrap gap-2">
          {decides && (
            <>
              <SecondaryButton disabled={busy} onClick={() => onDecide(e, true)} aria-label={t('specs.standards.exception.approveOf', { number: e.rule.number, about })} data-exception-approve="">{t('specs.standards.exception.approve')}</SecondaryButton>
              <SecondaryButton disabled={busy} onClick={() => onDecide(e, false)} aria-label={t('specs.standards.exception.rejectOf', { number: e.rule.number, about })} data-exception-reject="">{t('specs.standards.exception.reject')}</SecondaryButton>
            </>
          )}
          {e.mayWithdraw && !decides && (
            <SecondaryButton disabled={busy} onClick={() => onWithdraw(e)} aria-label={t(e.state === 'approved' ? 'specs.standards.exception.endOf' : 'specs.standards.exception.withdrawOf', { number: e.rule.number, about })} data-exception-withdraw="">
              {t(e.state === 'approved' ? 'specs.standards.exception.end' : 'specs.standards.exception.withdraw')}
            </SecondaryButton>
          )}
        </div>
      )}
    </li>
  )
}
