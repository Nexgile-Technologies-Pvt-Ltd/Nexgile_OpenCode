/** RUL-5: who is asked, and about which features. The agent writes the questions; nobody is told before they are sent. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExpertInterview, RuleCheckAreas, StartExpertInterviewBody } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { Loaded } from '../../settings/components/use-loaded'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { interviewProblem } from './model'
import { PersonField } from './PersonField'

export interface StartFormProps {
  data: RuleCheckAreas
  expertId: string
  /** The features; none: all of them. */
  picked: ReadonlySet<string>
  every: boolean
  busy: boolean
  onExpert(id: string): void
  onEvery(every: boolean): void
  onPicked(picked: ReadonlySet<string>): void
}

export function StartForm({ data, expertId, picked, every, busy, onExpert, onEvery, onPicked }: StartFormProps) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PersonField label={t('specs.expertInterviews.start.who')} people={data.people} value={expertId} busy={busy} onChange={onExpert} />
      <fieldset className="flex min-w-0 flex-col gap-2 text-label-sm">
        <legend className="mb-1.5 font-medium">{t('specs.expertInterviews.start.about')}</legend>
        {([true, false] as const).map((all) => (
          <label key={String(all)} className="flex min-w-0 items-start gap-2">
            <input type="radio" name="expert-about" className="mt-0.5 shrink-0" checked={every === all} disabled={busy} onChange={() => onEvery(all)} data-expert-every={String(all)} />
            <span className="min-w-0 wrap-anywhere">{t(all ? 'specs.expertInterviews.start.every' : 'specs.expertInterviews.start.some')}</span>
          </label>
        ))}
        {!every && (
          <ul role="list" className="ms-5 flex max-h-60 min-w-0 flex-col gap-1.5 overflow-y-auto rounded-md border border-border p-2" aria-label={t('specs.expertInterviews.start.features')}>
            {data.areas.map((a) => (
              <li key={a.feature.id} style={{ paddingInlineStart: `${Math.min(a.level - 1, 4) * 0.75}rem` }}>
                <label className="flex min-w-0 items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 shrink-0"
                    checked={picked.has(a.feature.id)}
                    disabled={busy}
                    onChange={(event) => {
                      const next = new Set(picked)
                      if (event.target.checked) next.add(a.feature.id)
                      else next.delete(a.feature.id)
                      onPicked(next)
                    }}
                    data-expert-feature={a.feature.id}
                  />
                  <span className="min-w-0 wrap-anywhere" dir="auto">{a.feature.title}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>
    </div>
  )
}

export function StartInterviewDialog({ areas, onRetry, onStart, onClose, onStarted }: { areas: Loaded<RuleCheckAreas>; onRetry(): void; onStart(body: StartExpertInterviewBody): Promise<ExpertInterview>; onClose(): void; onStarted(interview: ExpertInterview): void }) {
  const { t } = useTranslation()
  const [expertId, setExpertId] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [every, setEvery] = useState(true)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const ready = expertId !== '' && (every || picked.size > 0)

  async function submit() {
    if (busy || !ready) return
    setBusy(true)
    setProblem(null)
    try {
      onStarted(await onStart({ expertId, ...(every ? {} : { documentIds: [...picked] }) }))
    } catch (error) {
      setProblem(interviewProblem(error))
      setBusy(false)
    }
  }
  return (
    <SettingsDialog
      name="start-interview"
      title={t('specs.expertInterviews.start.title')}
      description={<p>{t('specs.expertInterviews.start.intro')}</p>}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !ready} aria-disabled={busy || !ready} data-expert-start="">{t(busy ? 'specs.expertInterviews.start.busy' : 'specs.expertInterviews.start.submit')}</PrimaryButton>
        </>
      }
    >
      {areas.status === 'loading' && <SkeletonRows rows={2} label={t('specs.ruleChecks.send.loading')} />}
      {areas.status === 'error' && <SpecsProblemNotice problem={interviewProblem(areas.error)} onRetry={onRetry} />}
      {areas.status === 'ready' && <StartForm data={areas.data} expertId={expertId} picked={picked} every={every} busy={busy} onExpert={setExpertId} onEvery={setEvery} onPicked={setPicked} />}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
