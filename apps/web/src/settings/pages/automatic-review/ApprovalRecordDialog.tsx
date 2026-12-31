/** One entry in full (PRQ-9): the rule as it was then, the commit, the size, the findings, the checks, and what people did. An approval that stands is taken back from here. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ApprovalRecord, SpecsRepositoryProvider } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { DangerButton, SecondaryButton } from '../../../pages/page-parts'
import { apart } from '../../../shell/display'
import { hostNameKey } from '../../../shell/git-host-name'
import { SettingsDialog } from '../../components/SettingsDialog'
import { formatShortDateTime } from '../../format'
import { RecordState } from './ApprovalRecordsCard'
import { RuleWords } from './ApprovalsCard'
import { CHECK_STATE_KEYS, decidedWords, requestWords, whyWords } from './approval-model'
import { HostLink } from './parts'

function Row({ name, label, children }: { name: string; label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-x-4 gap-y-0.5 py-2 text-label-sm sm:grid-cols-[11rem_minmax(0,1fr)]" data-approval-row={name}>
      <dt className="text-secondary">{label}</dt>
      <dd className="flex min-w-0 flex-col items-start gap-0.5 wrap-anywhere">{children}</dd>
    </div>
  )
}

export function ApprovalRecordDialog({ record: r, onTakeBack, onClose }: { record: ApprovalRecord; onTakeBack(): void; onClose(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name="review-approval-record"
      wide="lg"
      title={r.title === null || r.title.trim() === '' ? t('web.settings.review.approvals.record.noTitle') : apart(r.title)}
      onClose={onClose}
      actions={
        <>
          {r.mayTakeBack && <DangerButton onClick={onTakeBack} className="me-auto" data-approval-take-back="">{t('web.settings.review.approvals.record.takeBack')}</DangerButton>}
          <SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>
        </>
      }
    >
      <ApprovalRecordBody record={r} />
    </SettingsDialog>
  )
}

/** Exported for tests. */
export function ApprovalRecordBody({ record: r }: { record: ApprovalRecord }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const host = t(hostNameKey(r.repository.provider as SpecsRepositoryProvider))
  const number = (n: number) => formatNumber(n, { locale })
  const at = (when: string) => formatShortDateTime(when, locale) ?? ''
  const why = whyWords(r, host, locale, t)
  const request = requestWords(r, t)
  const names = (list: readonly string[]) => list.map((n) => apart(n)).join(', ')
  return (
    <>
      <div className="flex min-w-0 flex-col items-start gap-1.5 text-label-sm">
        <RecordState state={r.state} />
        <HostLink url={r.url} label={request} name="approval">{request}</HostLink>
      </div>
      <dl className="flex min-w-0 flex-col divide-y divide-border border-y border-border">
        {why && <Row name="why" label={t('web.settings.review.approvals.record.why')}>{why}</Row>}
        {r.hostSays && <Row name="host" label={t('web.settings.review.approvals.record.hostSays', { host })}><span dir="auto">{r.hostSays}</span></Row>}
        <Row name="rule" label={t('web.settings.review.approvals.record.rule')}>
          {r.rule === null ? t('web.settings.review.approvals.record.ruleNone') : (
            <>
              <RuleWords rule={r.rule} locale={locale} isWhole />
              {r.rule.authors.length > 0 && <span className="text-secondary">{t('web.settings.review.approvals.record.ruleAuthors', { names: names(r.rule.authors) })}</span>}
              {r.rule.checks.length > 0 && <span className="text-secondary">{t('web.settings.review.approvals.record.ruleChecks', { names: names(r.rule.checks) })}</span>}
              <span className="text-secondary">{t('web.settings.review.approvals.record.rulePerDay', { number: number(r.rule.maxPerDay) })}</span>
            </>
          )}
        </Row>
        <Row name="commit" label={t('web.settings.review.approvals.record.commit')}><code className="font-mono text-caption">{r.commit}</code></Row>
        <Row name="size" label={t('web.settings.review.approvals.record.size')}>
          {r.lines === null || r.files === null ? t('web.settings.review.approvals.record.sizeUnknown') : `${t('web.settings.review.approvals.record.lines', { count: r.lines, number: number(r.lines) })} ${t('web.settings.review.approvals.record.files', { count: r.files, number: number(r.files) })}`}
        </Row>
        <Row name="findings" label={t('web.settings.review.approvals.record.findings')}>
          {r.findings === null ? t('web.settings.review.approvals.record.findingsUnknown')
          : Object.values(r.findings).every((n) => n === 0) ? t('web.settings.review.approvals.record.findingsNone')
          : t('web.settings.review.approvals.record.findingsOf', { must: number(r.findings.must), should: number(r.findings.should), note: number(r.findings.note), solved: number(r.findings.solved), closed: number(r.findings.closed) })}
        </Row>
        <Row name="checks" label={t('web.settings.review.approvals.record.checks')}>
          {r.checks === null || r.checks.length === 0 ? t('web.settings.review.approvals.record.checksNone') : (
            <ul className="flex min-w-0 flex-col gap-0.5">
              {r.checks.map((c, i) => <li key={`${i}:${c.name}`} className={c.state === 'failed' ? 'text-destructive' : ''}>{t('web.settings.review.approvals.record.checkOf', { name: apart(c.name), state: t(CHECK_STATE_KEYS[c.state]) })}</li>)}
            </ul>
          )}
        </Row>
        <Row name="looked" label={t('web.settings.review.approvals.record.since')}>{at(r.createdAt)}</Row>
        {r.givenAt && <Row name="given" label={t(r.state === 'would' ? 'web.settings.review.approvals.record.wouldAt' : 'web.settings.review.approvals.record.approvedAt')}>{at(r.givenAt)}</Row>}
        {r.takenAt && <Row name="taken" label={t('web.settings.review.approvals.record.takenAt')}>{r.takenBy ? t('web.settings.review.approvals.record.takenBy', { at: at(r.takenAt), name: apart(r.takenBy.name) }) : at(r.takenAt)}</Row>}
        <Row name="people" label={t('web.settings.review.approvals.record.people')}>{decidedWords(r, t) ?? t('web.settings.review.approvals.decided.none')}</Row>
      </dl>
    </>
  )
}
