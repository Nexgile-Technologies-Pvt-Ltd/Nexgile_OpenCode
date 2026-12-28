/** What was decided about a theme, and what the agent said it is, the newest first (FDB-2): who, when and why. */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Gavel, Sparkles } from 'lucide-react'
import type { ThemeAnswerGiven, ThemeVerdict } from '@nexgile/platform-client'
import { formatDateTime } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { SkeletonRows } from '../../components/parts'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { feedbackProblem, type FeedbackProblem } from '../model'
import { FeedbackProblemNotice } from '../parts'
import { verdictKey } from './model'
import { DecisionLine, personWords } from './WhatNext'

type Entry = { at: string; id: string } & ({ given: ThemeAnswerGiven; verdict?: undefined } | { verdict: ThemeVerdict; given?: undefined })

/** Both in one line of time, the newest first; two of the same moment stay in their order. */
export function historyOf(answers: readonly ThemeAnswerGiven[], verdicts: readonly ThemeVerdict[]): Entry[] {
  return [...answers.map((given): Entry => ({ at: given.decidedAt, id: given.id, given })), ...verdicts.map((verdict): Entry => ({ at: verdict.madeAt, id: verdict.id, verdict }))].sort((a, b) => b.at.localeCompare(a.at))
}

export function HistoryList({ entries, orgSlug, projectKey }: { entries: readonly Entry[]; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  if (entries.length === 0) return <p className="text-label-sm text-secondary">{t('specs.feedback.desk.history.none')}</p>
  return (
    <ol className="flex min-w-0 flex-col divide-y divide-border" data-desk-history={entries.length}>
      {entries.map(({ id, at, given, verdict }) => (
        <li key={id} className="flex min-w-0 gap-3 py-3 text-label-sm" data-desk-history-row={given ? given.answer : verdict!.verdict}>
          {given ? <Gavel aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" /> : <Sparkles aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" />}
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            {given ? <p><DecisionLine given={given} orgSlug={orgSlug} projectKey={projectKey} /></p> : <p className="wrap-anywhere"><span className="font-semibold">{t(verdictKey(verdict!))}:</span> <span dir="auto">{verdict!.sentence}</span></p>}
            {given?.reason && <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">{given.reason}</p>}
            {given?.returned && <p className="text-secondary">{t('specs.feedback.desk.history.returned')}</p>}
            <p className="text-secondary">{given ? t('specs.feedback.desk.decision.by', { name: personWords(given, t), when: formatDateTime(at) }) : t(verdict!.source === 'rule' ? 'specs.feedback.desk.history.byRule' : 'specs.feedback.desk.history.byAgent', { when: formatDateTime(at) })}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}

export function ThemeHistory({ orgId, themeId, orgSlug, projectKey, client, onClose }: { orgId: string; themeId: string; orgSlug: string; projectKey: string; client: SpecsClient; onClose(): void }) {
  const { t } = useTranslation()
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const read = useCallback(() => {
    setProblem(null)
    const params = { orgId, themeId }
    Promise.all([client.call('specs.themeAnswers.list', { params }), client.call('specs.themeVerdicts.list', { params })]).then(
      ([answers, verdicts]) => setEntries(historyOf(answers.items, verdicts.items)),
      (error: unknown) => setProblem(feedbackProblem(error)),
    )
  }, [client, orgId, themeId])
  useEffect(read, [read])
  return (
    <SettingsDialog title={t('specs.feedback.desk.history.title')} name="theme-history" wide scrollBody onClose={onClose} actions={<SecondaryButton type="button" onClick={onClose}>{t('specs.feedback.desk.history.close')}</SecondaryButton>}>
      {problem ? <FeedbackProblemNotice problem={problem} onRetry={read} /> : entries ? <HistoryList entries={entries} orgSlug={orgSlug} projectKey={projectKey} /> : <SkeletonRows rows={3} label={t('specs.feedback.desk.history.loading')} />}
    </SettingsDialog>
  )
}
