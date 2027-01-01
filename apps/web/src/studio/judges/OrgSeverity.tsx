/** What the organisation says about how bad the findings of a judge of the program are (EVA-2). A project gets it with the judge, may be stricter, and never looser. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { rangesOf } from '@nexgile/agent-spec/judges'
import type { JudgeSeverity } from '@nexgile/agent-spec/schema'
import type { StudioJudge, StudioJudgeInfo } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { reasonOf } from '../../shell/errors'
import type { StudioClient } from '../home-store'
import { focusLater, type TakeFocus } from '../meanwhile'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { useSeen } from '../seen'
import { Refused } from './parts'
import { markWords, saysTheSame, severityProblem } from './severity-fields'
import { SeverityMark } from './Severity'
import { SeverityInput } from './SeverityInput'
import { judgesProblem } from './words'

interface Props {
  client: StudioClient
  orgId: string
  judge: StudioJudgeInfo
  severity: StudioJudge['severity']
  /** Whoever writes the rules of the organisation says this too. */
  mayRule: boolean
  onSaved(isBack: boolean): void
  /** Somebody was faster. */
  onStale(): void
}

export function OrgSeverity({ client, orgId, judge, severity: { now, ready, isOwn, changedBy, changedAt }, mayRule, onSaved, onStale }: Props) {
  const { t } = useTranslation()
  const id = useId()
  const { counts } = judge
  const [draft, setDraft] = useState<JudgeSeverity | null>(null)
  const { busy, error, run } = useStep(undefined, judgesProblem)
  const button = useRef<HTMLButtonElement>(null)
  const fields = useRef<HTMLFormElement>(null)
  const moving = useRef<TakeFocus | null>(null)
  const isOpen = draft !== null
  const [was, orTold] = useSeen(now, JSON.stringify, isOpen)
  useEffect(() => {
    moving.current?.(isOpen ? (fields.current?.querySelector<HTMLElement>('select, input') ?? null) : button.current)
    moving.current = null
  }, [isOpen])
  if (now === null) return null
  const open = (to: JudgeSeverity | null) => {
    moving.current = focusLater()
    setDraft(to)
  }
  const save = (severity: JudgeSeverity | null) => run('severity', async () => {
    try {
      await orTold(client.call('studio.judges.severity', { params: { orgId, judgeId: judge.id as Parameters<typeof client.call<'studio.judges.severity'>>[1]['params']['judgeId'] }, body: { severity, was: was! } }))
      open(null)
      onSaved(severity === null)
    } catch (caught) {
      if (reasonOf(caught) === 'newer_severity') onStale()
      throw caught
    }
  })
  const problem = draft && severityProblem(t, draft, counts)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border px-3 py-3" data-org-severity={isOwn ? 'own' : 'ready'}>
      <h3 id={id} className="font-semibold">{t('studio.judges.severity.title')}</h3>
      {!isOpen && (
        <ul role="list" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
          {rangesOf(now as JudgeSeverity, counts).map((range) => <li key={range.severity} className="flex items-center gap-2 tabular-nums">{markWords(t, counts, range)} <SeverityMark severity={range.severity} /></li>)}
        </ul>
      )}
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{isOwn && changedAt ? t('studio.judges.severity.changedBy', { name: nameOr(t, changedBy), time: formatDateTime(changedAt) }) : t('studio.judges.severity.ofProgram')} {t('studio.judges.severity.forAll')}</p>
      {draft && (
        <form ref={fields} noValidate className="flex min-w-0 flex-col gap-3" onSubmit={(event) => { event.preventDefault(); if (busy !== null || problem) return; if (saysTheSame(draft, now, counts)) open(null); else void save(draft) }}>
          <SeverityInput id={`${id}-org`} title={judge.title} scale={counts} value={draft} onChange={(next) => { if (next) setDraft(next) }} mayBeUnsaid={false} problem={problem} disabled={busy !== null} />
          <p className="text-label-sm text-secondary">{t('studio.judges.severity.keepsProjects')}</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <PrimaryButton type="submit" aria-disabled={busy !== null || undefined} data-save-org-severity="">{t(busy ? 'studio.judges.saving' : 'studio.judges.severity.save')}</PrimaryButton>
            <SecondaryButton type="button" aria-disabled={busy !== null || undefined} onClick={() => { if (busy === null) open(null) }}>{t('common.cancel')}</SecondaryButton>
          </div>
        </form>
      )}
      <Refused error={error} />
      {!isOpen && mayRule && (
        <div className="flex min-w-0 flex-wrap gap-2">
          <SecondaryButton ref={button} aria-disabled={busy !== null || undefined} onClick={() => { if (busy === null) open(now as JudgeSeverity) }} data-change-org-severity="">{t('studio.judges.severity.changeForAll')}</SecondaryButton>
          {isOwn && ready && <SecondaryButton aria-disabled={busy !== null || undefined} onClick={() => { if (busy === null) void save(null) }} data-ready-severity="">{t('studio.judges.severity.takeReady')}</SecondaryButton>}
        </div>
      )}
    </section>
  )
}
